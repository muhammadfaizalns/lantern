/* Duplicate detection and merging.
 *
 * Detection is pure and local: records are blocked by cheap keys (same e-mail, phone, tax id,
 * code, website, name prefix, phonetic key, sorted name tokens), pairs inside each block are
 * scored from the evidence (similar names, identical identifiers, conflicting identifiers),
 * and pairs above the threshold are joined into clusters with union-find.
 *
 * Merging:
 *  - Contacts (res.partner) use Odoo's own merge wizard, which updates every reference in the
 *    database at SQL level. Its rules are checked first (max 3 per merge, no parent/child,
 *    one linked user). The wizard deletes the merged contacts, so a full backup of them is
 *    kept in the journal.
 *  - Every other model is merged reversibly: references (many2one and many2many, in every
 *    model) are moved to the record you keep, the others are archived, and all of it is
 *    journaled for one-click undo.
 */
(() => {
  "use strict";
  const NS = (globalThis.Lantern = globalThis.Lantern || {});
  const T = NS.text || (typeof require !== "undefined" ? require("../text.js") : null);

  const KINDS = ["name", "email", "phone", "vat", "code", "url", "text"];

  /** Guess which fields of a model identify a record, and how to compare them. */
  function suggestKeys(fields, model = "") {
    const keys = [];
    const has = (n, types = ["char"]) => fields[n] && types.includes(fields[n].type) && fields[n].store !== false;
    if (has("name", ["char", "text"])) keys.push({ field: "name", kind: "name" });
    else if (has("display_name")) keys.push({ field: "display_name", kind: "name" });
    for (const n of ["email", "email_normalized", "work_email", "email_from"]) if (has(n)) { keys.push({ field: n, kind: "email" }); break; }
    for (const n of ["phone", "mobile", "work_phone", "mobile_phone", "phone_sanitized"]) if (has(n)) keys.push({ field: n, kind: "phone" });
    if (has("vat")) keys.push({ field: "vat", kind: "vat" });
    for (const n of ["default_code", "barcode", "ref", "code", "company_registry", "acc_number"]) if (has(n)) keys.push({ field: n, kind: "code" });
    if (has("website")) keys.push({ field: "website", kind: "url" });
    // phone_sanitized duplicates phone/mobile
    return keys.filter((k, i, a) => !(k.field === "phone_sanitized" && a.some((x) => x.kind === "phone" && x.field !== "phone_sanitized")));
  }

  function normalizeValue(kind, v) {
    if (v === false || v === null || v === undefined) return "";
    if (Array.isArray(v)) v = v[1] || v[0];
    switch (kind) {
      case "name":
        return T.coreName(v);
      case "email":
        return T.email(v);
      case "phone":
        return T.phone(v);
      case "vat":
        return T.vat(v);
      case "code":
        return T.code(v);
      case "url":
        return T.url(v);
      default:
        return T.norm(v);
    }
  }

  function prepare(records, keys) {
    return records.map((r) => {
      const n = {};
      for (const k of keys) n[k.field] = normalizeValue(k.kind, r[k.field]);
      return { rec: r, n };
    });
  }

  function blockingKeys(p, keys) {
    const out = [];
    for (const k of keys) {
      const v = p.n[k.field];
      if (!v) continue;
      switch (k.kind) {
        case "name": {
          const toks = v.split(" ").filter(Boolean);
          if (v.length >= 3) out.push({ key: `n4:${k.field}:${v.replace(/ /g, "").slice(0, 4)}`, strong: false });
          out.push({ key: `nt:${k.field}:${toks.slice().sort().join(" ")}`, strong: false });
          if (toks[0] && toks[0].length >= 3) out.push({ key: `sx:${k.field}:${T.soundex(toks[0])}:${(toks[1] || "")[0] || ""}`, strong: false });
          const longest = toks.slice().sort((a, b) => b.length - a.length)[0];
          if (longest && longest.length >= 5) out.push({ key: `lt:${k.field}:${longest}`, strong: false });
          break;
        }
        case "email":
          out.push({ key: `e:${v}`, strong: true });
          break;
        case "phone":
          // last 7 digits: matches with and without country/area prefixes
          out.push({ key: `p:${v.slice(-7)}`, strong: true });
          break;
        default:
          out.push({ key: `${k.kind}:${k.field}:${v}`, strong: true });
      }
    }
    return out;
  }

  /** Evidence-based pair score in [0, 1] with human-readable reasons. */
  function scorePair(a, b, keys, opts = {}) {
    const reasons = [];
    let miss = 1; // product of (1 - weight) for positive evidence
    let penalty = 1;
    let nameSim = null;
    const phoneA = new Set();
    const phoneB = new Set();
    for (const k of keys) {
      const va = a.n[k.field];
      const vb = b.n[k.field];
      if (k.kind === "phone") {
        if (va) phoneA.add(va);
        if (vb) phoneB.add(vb);
        continue;
      }
      if (!va || !vb) continue;
      const label = k.label || k.field;
      switch (k.kind) {
        case "name": {
          const sim = T.nameSimilarity(va, vb);
          nameSim = nameSim === null ? sim : Math.max(nameSim, sim);
          if (sim >= 0.995) {
            miss *= 1 - 0.8;
            reasons.push({ text: `Same ${label}`, w: 0.8 });
          } else if (sim >= 0.93) {
            miss *= 1 - 0.68;
            reasons.push({ text: `${label} ${Math.round(sim * 100)}% similar`, w: 0.68 });
          } else if (sim >= 0.86) {
            miss *= 1 - 0.45;
            reasons.push({ text: `${label} ${Math.round(sim * 100)}% similar`, w: 0.45 });
          }
          break;
        }
        case "email":
          if (va === vb) {
            miss *= 1 - 0.9;
            reasons.push({ text: `Same ${label}`, w: 0.9 });
          } else {
            const da = va.split("@")[1];
            if (da === vb.split("@")[1] && !T.isFreeMail(da)) {
              miss *= 1 - 0.3;
              reasons.push({ text: `Same e-mail domain (${da})`, w: 0.3 });
            }
          }
          break;
        case "vat":
          if (va === vb) {
            miss *= 1 - 0.97;
            reasons.push({ text: `Same ${label}`, w: 0.97 });
          } else {
            penalty *= 0.15;
            reasons.push({ text: `Different ${label}`, w: -1 });
          }
          break;
        case "code":
          if (va === vb) {
            miss *= 1 - 0.95;
            reasons.push({ text: `Same ${label}`, w: 0.95 });
          } else if (opts.codeConflicts !== false) {
            penalty *= 0.2;
            reasons.push({ text: `Different ${label}`, w: -1 });
          }
          break;
        case "url":
          if (va === vb) {
            miss *= 1 - 0.6;
            reasons.push({ text: `Same website`, w: 0.6 });
          }
          break;
        default:
          if (va === vb) {
            miss *= 1 - 0.5;
            reasons.push({ text: `Same ${label}`, w: 0.5 });
          }
      }
    }
    // National numbers carry a trunk "0" that the international form drops: (02) 9999 0000 = +61 2 9999 0000.
    const samePhone = (x, y) => {
      x = x.replace(/^0+/, "");
      y = y.replace(/^0+/, "");
      return x.length >= 7 && y.length >= 7 && (x.endsWith(y) || y.endsWith(x));
    };
    for (const p of phoneA) {
      if ([...phoneB].some((q) => samePhone(p, q))) {
        miss *= 1 - 0.8;
        reasons.push({ text: "Same phone number", w: 0.8 });
        break;
      }
    }
    // Shared identifiers but clearly different names: colleagues sharing accounts@ or a switchboard.
    if (nameSim !== null && nameSim < 0.75 && reasons.some((r) => r.w > 0)) {
      penalty *= 0.3;
      reasons.push({ text: "Names differ", w: -1 });
    }
    const score = (1 - miss) * penalty;
    return { score, reasons };
  }

  class UnionFind {
    constructor() {
      this.p = new Map();
    }
    find(x) {
      if (!this.p.has(x)) this.p.set(x, x);
      let r = x;
      while (this.p.get(r) !== r) r = this.p.get(r);
      while (this.p.get(x) !== r) {
        const n = this.p.get(x);
        this.p.set(x, r);
        x = n;
      }
      return r;
    }
    union(a, b) {
      const ra = this.find(a);
      const rb = this.find(b);
      if (ra !== rb) this.p.set(ra, rb);
    }
  }

  /**
   * records: [{id, ...}], keys: [{field, kind, label?}]
   * opts: threshold (0-1), maxBlock, exclude(a, b) -> bool (e.g. parent/child contacts)
   */
  function find(records, keys, opts = {}) {
    const { threshold = 0.7, maxBlock = 250, exclude = null, onProgress = null } = opts;
    const prepared = prepare(records, keys);
    const blocks = new Map();
    for (let i = 0; i < prepared.length; i++) {
      for (const { key, strong } of blockingKeys(prepared[i], keys)) {
        if (!blocks.has(key)) blocks.set(key, { strong, items: [] });
        blocks.get(key).items.push(i);
      }
    }
    const seen = new Set();
    const pairs = [];
    let compared = 0;
    let skippedBlocks = 0;
    const consider = (i, j) => {
      const a = Math.min(i, j);
      const b = Math.max(i, j);
      const key = a * 1e7 + b;
      if (seen.has(key)) return;
      seen.add(key);
      const ra = prepared[a].rec;
      const rb = prepared[b].rec;
      if (exclude && exclude(ra, rb)) return;
      compared++;
      const { score, reasons } = scorePair(prepared[a], prepared[b], keys, opts);
      if (score >= threshold) pairs.push({ a: ra.id, b: rb.id, score, reasons });
    };
    let bi = 0;
    for (const { strong, items } of blocks.values()) {
      bi++;
      if (items.length < 2) continue;
      if (items.length > maxBlock) {
        if (!strong) {
          skippedBlocks++;
          continue;
        }
        // a strong identifier shared by many records: compare each to its neighbour only
        for (let x = 1; x < items.length; x++) consider(items[x - 1], items[x]);
        continue;
      }
      for (let x = 0; x < items.length; x++) for (let y = x + 1; y < items.length; y++) consider(items[x], items[y]);
      if (onProgress && bi % 500 === 0) onProgress(bi, blocks.size);
    }
    const uf = new UnionFind();
    for (const p of pairs) uf.union(p.a, p.b);
    const groups = new Map();
    for (const p of pairs) {
      const root = uf.find(p.a);
      if (!groups.has(root)) groups.set(root, { ids: new Set(), pairs: [] });
      const g = groups.get(root);
      g.ids.add(p.a);
      g.ids.add(p.b);
      g.pairs.push(p);
    }
    const clusters = [...groups.values()].map((g) => {
      const scores = g.pairs.map((p) => p.score);
      const reasonCount = new Map();
      for (const p of g.pairs) for (const r of p.reasons) if (r.w > 0) reasonCount.set(r.text, (reasonCount.get(r.text) || 0) + 1);
      return {
        ids: [...g.ids].sort((x, y) => x - y),
        score: Math.max(...scores),
        minScore: Math.min(...scores),
        pairs: g.pairs,
        reasons: [...reasonCount.entries()].sort((x, y) => y[1] - x[1]).map(([t]) => t),
        warnings: [...new Set(g.pairs.flatMap((p) => p.reasons.filter((r) => r.w < 0).map((r) => r.text)))],
      };
    });
    clusters.sort((x, y) => y.score - x.score || y.ids.length - x.ids.length);
    return { clusters, stats: { records: records.length, blocks: blocks.size, compared, skippedBlocks, pairs: pairs.length } };
  }

  /** Order cluster members: the best record to keep first. */
  function rankMembers(records, linkCounts = {}, fieldsToCount = null) {
    const filled = (r) => Object.entries(r).filter(([k, v]) => (!fieldsToCount || fieldsToCount.includes(k)) && v !== false && v !== null && v !== "" && !(Array.isArray(v) && !v.length)).length;
    return records.slice().sort((a, b) => {
      const la = linkCounts[a.id] || 0;
      const lb = linkCounts[b.id] || 0;
      if (la !== lb) return lb - la;
      if ((a.active !== false) !== (b.active !== false)) return a.active === false ? 1 : -1;
      const fa = filled(a);
      const fb = filled(b);
      if (fa !== fb) return fb - fa;
      return a.id - b.id;
    });
  }

  /** Partner merge preconditions (mirrors Odoo's wizard so we can explain before trying). */
  function partnerMergeProblems(records, { isAdmin }) {
    const problems = [];
    const ids = new Set(records.map((r) => r.id));
    for (const r of records) {
      const parent = Array.isArray(r.parent_id) ? r.parent_id[0] : r.parent_id;
      if (parent && ids.has(parent)) problems.push(`${r.display_name || r.name} is a contact of ${Array.isArray(r.parent_id) ? r.parent_id[1] : "another record"} in this group: Odoo can't merge a contact with its parent.`);
    }
    const users = records.filter((r) => Array.isArray(r.user_ids) && r.user_ids.length);
    if (users.length > 1) problems.push("More than one of these contacts is linked to a user; Odoo refuses to merge them.");
    if (!isAdmin) {
      const emails = new Set(records.map((r) => r.email || false));
      if (emails.size > 1) problems.push("The e-mails differ: only an administrator can merge contacts with different e-mails.");
    }
    return problems;
  }

  /* ---------------- merging (RPC) ---------------- */

  /** Count references to each record of `ids`, per (model, field). */
  /**
   * Links that make up a record rather than use it: a product's own variants and attribute lines.
   * Moving them to another record breaks Odoo's constraints and isn't what merging means.
   */
  const STRUCTURAL = {
    "product.template": ["product.product.product_tmpl_id", "product.template.attribute.line.product_tmpl_id", "product.template.attribute.value.product_tmpl_id", "product.template.attribute.exclusion.product_tmpl_id"],
    "product.product": ["product.template.attribute.exclusion.product_id", "product.value.product_id"],
  };
  async function usageRefs(client, schemaApi, model) {
    const skip = STRUCTURAL[model] || [];
    const refs = (await schemaApi.references(model)).filter((r) => !skip.includes(`${r.model}.${r.name}`));
    // Reports backed by SQL views (sale.report...) repeat links that live elsewhere and can't be
    // written: keep only models the user can edit.
    const models = [...new Set(refs.map((r) => r.model))];
    const writable = new Set();
    await NS.pool(models, 6, async (m) => {
      if (await client.canDo(m, "write")) writable.add(m);
    });
    return refs.filter((r) => writable.has(r.model));
  }

  async function referenceCounts(client, schemaApi, model, ids) {
    const refs = await usageRefs(client, schemaApi, model);
    const perRecord = Object.fromEntries(ids.map((id) => [id, 0]));
    const perField = [];
    await NS.pool(refs, 4, async (ref) => {
      try {
        const rows = await client.readGroup(ref.model, [[ref.name, "in", ids]], [ref.name], { context: { active_test: false } });
        let total = 0;
        for (const r of rows) {
          const v = r[ref.name];
          const id = Array.isArray(v) ? v[0] : v;
          if (id in perRecord) perRecord[id] += r.__count;
          total += r.__count;
        }
        if (total) perField.push({ ...ref, count: total });
      } catch {
        // no access to that model, or not groupable (many2many on old versions): count per id
        try {
          for (const id of ids) {
            const c = await client.searchCount(ref.model, [[ref.name, "in", [id]]], { context: { active_test: false } });
            perRecord[id] += c;
            if (c) {
              const hit = perField.find((p) => p.model === ref.model && p.name === ref.name);
              if (hit) hit.count += c;
              else perField.push({ ...ref, count: c });
            }
          }
        } catch {
          /* ignore models we can't read */
        }
      }
    });
    perField.sort((a, b) => b.count - a.count);
    return { perRecord, perField };
  }

  /**
   * Reversible merge for any model: move references from `dupIds` to `keepId`, optionally
   * write chosen field values on the kept record, then archive the duplicates.
   * Returns the journal ops and errors. Nothing is deleted.
   */
  async function mergeGeneric(client, schemaApi, model, keepId, dupIds, { values = null, onProgress = null, signal = null } = {}) {
    const ops = [];
    const errors = [];
    const fields = await client.fieldsGet(model);
    if (values && Object.keys(values).length) {
      const names = Object.keys(values);
      const [before] = await client.read(model, [keepId], names, { context: { active_test: false } });
      const b = {};
      for (const n of names) b[n] = NS.schema.toWrite(fields[n], before[n]);
      await client.write(model, [keepId], values);
      ops.push({ type: "write", model, fields: pick(fields, names), changes: [{ id: keepId, before: b, after: values }] });
    }
    const refs = await usageRefs(client, schemaApi, model);
    // product.template: also merge the variants (references usually point to product.product)
    const extra = [];
    if (model === "product.template") {
      const tmpls = await client.read(model, [keepId, ...dupIds], ["product_variant_ids"], { context: { active_test: false } });
      const keepVariants = tmpls.find((t) => t.id === keepId).product_variant_ids;
      if (keepVariants.length === 1) {
        const map = {};
        for (const t of tmpls) if (t.id !== keepId && t.product_variant_ids.length === 1) map[t.product_variant_ids[0]] = keepVariants[0];
        const vrefs = await usageRefs(client, schemaApi, "product.product");
        extra.push({ model: "product.product", map, refs: vrefs });
      } else errors.push({ message: "The product you keep has several variants: references to variants were not moved." });
    }
    const jobs = [{ model, map: Object.fromEntries(dupIds.map((d) => [d, keepId])), refs }, ...extra];
    let step = 0;
    const totalSteps = jobs.reduce((s, j) => s + j.refs.length, 0);
    for (const job of jobs) {
      const from = Object.keys(job.map).map(Number);
      if (!from.length) continue;
      for (const ref of job.refs) {
        if (signal && signal.aborted) throw Object.assign(new Error("Stopped"), { aborted: true });
        step++;
        if (onProgress) onProgress(step, totalSteps, `${ref.model}.${ref.name}`);
        let recs;
        try {
          recs = await client.searchRead(ref.model, [[ref.name, "in", from]], [ref.name], { context: { active_test: false } });
        } catch {
          continue; // no read access to that model
        }
        if (!recs.length) continue;
        const meta = { type: ref.ttype, relation: job.model };
        const changes = [];
        if (ref.ttype === "many2one") {
          for (const r of recs) {
            const old = Array.isArray(r[ref.name]) ? r[ref.name][0] : r[ref.name];
            if (ref.model === job.model && r.id === job.map[old]) continue; // would point to itself
            changes.push({ id: r.id, before: { [ref.name]: old }, after: { [ref.name]: job.map[old] } });
          }
          // write grouped by target
          const byTarget = new Map();
          for (const c of changes) {
            const t = c.after[ref.name];
            if (!byTarget.has(t)) byTarget.set(t, []);
            byTarget.get(t).push(c);
          }
          const ok = [];
          for (const [target, cs] of byTarget) {
            for (const part of NS.chunk(cs, 200)) {
              try {
                await client.write(ref.model, part.map((c) => c.id), { [ref.name]: target }, { context: { active_test: false } });
                ok.push(...part);
              } catch (e) {
                // retry one by one so a single locked record doesn't block the rest
                for (const c of part) {
                  try {
                    await client.write(ref.model, [c.id], { [ref.name]: target }, { context: { active_test: false } });
                    ok.push(c);
                  } catch (e2) {
                    errors.push({ model: ref.model, field: ref.name, id: c.id, message: e2.message });
                  }
                }
              }
            }
          }
          if (ok.length) ops.push({ type: "write", model: ref.model, fields: { [ref.name]: meta }, changes: ok });
        } else {
          const ok = [];
          for (const r of recs) {
            const old = (r[ref.name] || []).slice().sort((a, b) => a - b);
            const next = [...new Set(old.map((id) => job.map[id] || id))].sort((a, b) => a - b);
            if (JSON.stringify(old) === JSON.stringify(next)) continue;
            const c = { id: r.id, before: { [ref.name]: [[6, 0, old]] }, after: { [ref.name]: [[6, 0, next]] } };
            try {
              await client.write(ref.model, [r.id], c.after, { context: { active_test: false } });
              ok.push(c);
            } catch (e) {
              errors.push({ model: ref.model, field: ref.name, id: r.id, message: e.message });
            }
          }
          if (ok.length) ops.push({ type: "write", model: ref.model, fields: { [ref.name]: meta }, changes: ok });
        }
      }
    }
    if (fields.active) {
      // Archive even when a few references refused to move (a locked or invalid record on the
      // other side): the duplicates stay readable for those, and undo brings everything back.
      try {
        await client.write(model, dupIds, { active: false });
        ops.push({ type: "archive", model, ids: dupIds });
        const stuck = errors.filter((e) => e.id).length;
        if (stuck) errors.push({ model, message: `${stuck} reference${stuck === 1 ? "" : "s"} couldn't be moved and still point to the archived duplicate${dupIds.length === 1 ? "" : "s"}.`, warning: true });
      } catch (e) {
        errors.push({ model, message: `Couldn't archive the duplicates: ${e.message}` });
      }
    } else errors.push({ model, message: "This model can't be archived: the duplicates were left in place (their references now point to the record you kept)." });
    return { ops, errors };
  }

  function pick(fields, names) {
    const out = {};
    for (const n of names) out[n] = { type: fields[n].type, relation: fields[n].relation };
    return out;
  }

  /** Merge contacts with Odoo's wizard, in rounds of at most 2 duplicates + the kept contact. */
  async function mergePartners(client, keepId, dupIds, { values = null, onProgress = null } = {}) {
    const ops = [];
    const errors = [];
    const fields = await client.fieldsGet("res.partner");
    // full backup of the contacts that will be deleted
    const backupFields = Object.keys(fields).filter((n) => fields[n].store !== false && !["one2many", "binary"].includes(fields[n].type));
    const backup = await client.read("res.partner", dupIds, backupFields, { context: { active_test: false } });
    if (values && Object.keys(values).length) {
      const names = Object.keys(values);
      const [before] = await client.read("res.partner", [keepId], names, { context: { active_test: false } });
      const b = {};
      for (const n of names) b[n] = NS.schema.toWrite(fields[n], before[n]);
      await client.write("res.partner", [keepId], values);
      ops.push({ type: "write", model: "res.partner", fields: pick(fields, names), changes: [{ id: keepId, before: b, after: values }] });
    }
    const rounds = NS.chunk(dupIds, 2);
    const merged = [];
    for (let i = 0; i < rounds.length; i++) {
      if (onProgress) onProgress(i + 1, rounds.length, "Merging contacts");
      try {
        const wizard = await client.create(
          "base.partner.merge.automatic.wizard",
          { partner_ids: [[6, 0, [keepId, ...rounds[i]]]], dst_partner_id: keepId },
          { context: { active_test: false } },
        );
        const wid = Array.isArray(wizard) ? wizard[0] : wizard;
        await client.call("base.partner.merge.automatic.wizard", "action_merge", [[wid]], {});
        merged.push(...rounds[i]);
      } catch (e) {
        errors.push({ model: "res.partner", ids: rounds[i], message: e.message });
      }
    }
    if (merged.length) ops.push({ type: "unlinked", model: "res.partner", records: backup.filter((r) => merged.includes(r.id)), keepId });
    return { ops, errors };
  }

  NS.dedupe = { KINDS, suggestKeys, normalizeValue, scorePair, find, rankMembers, partnerMergeProblems, referenceCounts, mergeGeneric, mergePartners, prepare };
  if (typeof module !== "undefined") module.exports = NS.dedupe;
})();
