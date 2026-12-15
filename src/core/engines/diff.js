/* Database diff: configuration snapshots and their comparison.
 *
 * A snapshot is a JSON document with one section per kind of configuration. Records are
 * keyed by external id (module.name) when they have one, or by a natural key otherwise, so
 * the same record matches across databases whatever its database id. Many2one values are
 * stored as external ids or names, never as ids. Secrets (passwords, tokens, keys) are
 * replaced by a short fingerprint so a change is still detected but nothing leaks.
 *
 * Snapshots are kept in the extension's storage (shared by all tabs), so you can take one
 * on production, open staging in another tab and compare, or export it as a file.
 */
(() => {
  "use strict";
  const NS = (globalThis.Lantern = globalThis.Lantern || {});

  const SECRET_KEY = /(secret|password|passwd|token|api[_.-]?key|private|credential|client_secret|uuid)/i;

  function fingerprint(s) {
    // FNV-1a, enough to notice a change without revealing the value
    let h = 0x811c9dc5;
    const str = String(s);
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, "0");
  }

  const SECTIONS = [
    { id: "modules", label: "Installed modules", model: "ir.module.module", domain: [["state", "in", ["installed", "to upgrade", "to remove"]]], fields: ["name", "shortdesc", "latest_version", "state", "author"], key: (r) => r.name, title: (r) => `${r.shortdesc || r.name} (${r.name})`, noXmlid: true },
    { id: "settings", label: "System parameters", model: "ir.config_parameter", fields: ["key", "value"], key: (r) => r.key, title: (r) => r.key, noXmlid: true, mask: (r) => (SECRET_KEY.test(r.key) ? { ...r, value: r.value ? `•••• ${fingerprint(r.value)}` : r.value } : r), ignore: (r) => /^(database\.(create_date|enterprise_code|expiration_date|expiration_reason)|web\.base\.url\.freeze|base\.login_cooldown|iap\.|mail\.bounce\.alias|database\.uuid|database\.secret)/.test(r.key) && !/web\.base\.url$/.test(r.key) },
    { id: "companies", label: "Companies", model: "res.company", fields: ["name", "currency_id", "country_id", "parent_id", "vat", "email"], key: (r) => r.name, title: (r) => r.name, noXmlidKey: true },
    { id: "users", label: "Internal users", model: "res.users", domain: [["share", "=", false]], context: { active_test: false }, fields: ["login", "name", "active", "company_id", "company_ids", "@groups"], key: (r) => r.login, title: (r) => `${r.name} (${r.login})`, noXmlidKey: true },
    { id: "groups", label: "Groups", model: "res.groups", fields: ["name", "full_name", "@implied", "share", "comment"], title: (r) => r.full_name || r.name },
    { id: "access", label: "Access rights", until: 19, model: "ir.model.access", context: { active_test: false }, fields: ["name", "model_id", "group_id", "perm_read", "perm_write", "perm_create", "perm_unlink", "active"], key: (r) => `${r.model_id}|${r.group_id || "everyone"}|${r.name}`, title: (r) => `${r.name}: ${r.model_id} / ${r.group_id || "Everyone"}` },
    { id: "rules", label: "Record rules", until: 19, model: "ir.rule", context: { active_test: false }, fields: ["name", "model_id", "groups", "domain_force", "perm_read", "perm_write", "perm_create", "perm_unlink", "active"], key: (r) => `${r.model_id}|${r.name}`, title: (r) => `${r.name} (${r.model_id})`, long: ["domain_force"] },
    // Odoo 20 merged access rights and record rules into ir.access: an optional group (a permission)
    // or none (a restriction), the operations it covers (subset of "crud") and an optional domain.
    { id: "accesses", label: "Access rules", since: 20, model: "ir.access", context: { active_test: false }, fields: ["name", "model_id", "group_id", "operation", "domain", "active"], key: (r) => `${r.model_id}|${r.group_id || "restriction"}|${r.name}`, title: (r) => `${r.name}: ${r.model_id} / ${r.group_id || "Restriction for everyone"}` },
    { id: "custom_models", label: "Custom models", model: "ir.model", domain: [["state", "=", "manual"]], fields: ["model", "name", "transient"], key: (r) => r.model, title: (r) => `${r.name} (${r.model})`, noXmlid: true },
    { id: "custom_fields", label: "Custom fields", model: "ir.model.fields", domain: [["state", "=", "manual"]], fields: ["model", "name", "field_description", "ttype", "relation", "required", "readonly", "store", "index", "copied", "compute", "depends", "related", "selection_ids"], key: (r) => `${r.model}.${r.name}`, title: (r) => `${r.field_description} (${r.model}.${r.name})`, long: ["compute"], noXmlid: true },
    { id: "views", label: "Views", model: "ir.ui.view", context: { active_test: false }, fields: ["name", "model", "type", "inherit_id", "mode", "priority", "active", "arch_db", "key"], key: (r) => (r.key ? `key:${r.key}` : `${r.model}|${r.type}|${r.name}`), title: (r) => `${r.name} (${r.model || r.type})`, long: ["arch_db"] },
    { id: "server_actions", label: "Server actions", model: "ir.actions.server", fields: ["name", "model_id", "state", "code", "usage", "binding_model_id"], key: (r) => `${r.model_id}|${r.name}`, title: (r) => `${r.name} (${r.model_id})`, long: ["code"], domain: [["usage", "!=", "ir_cron"]] },
    { id: "automations", label: "Automation rules", model: "base.automation", context: { active_test: false }, fields: ["name", "model_id", "trigger", "active", "filter_domain", "filter_pre_domain", "trg_date_id", "trg_date_range", "trg_date_range_type", "action_server_ids"], key: (r) => `${r.model_id}|${r.name}`, title: (r) => `${r.name} (${r.model_id})`, long: ["filter_domain", "filter_pre_domain"] },
    { id: "crons", label: "Scheduled actions", model: "ir.cron", context: { active_test: false }, fields: ["cron_name", "name", "model_id", "interval_number", "interval_type", "active", "priority", "code"], key: (r) => `${r.model_id}|${r.cron_name || r.name}`, title: (r) => r.cron_name || r.name, long: ["code"] },
    { id: "mail_servers", label: "Outgoing mail servers", model: "ir.mail_server", context: { active_test: false }, fields: ["name", "smtp_host", "smtp_port", "smtp_user", "smtp_encryption", "smtp_authentication", "from_filter", "active", "sequence"], key: (r) => `${r.smtp_host}|${r.name}`, title: (r) => `${r.name} (${r.smtp_host})` },
    { id: "incoming_mail", label: "Incoming mail servers", model: "fetchmail.server", context: { active_test: false }, fields: ["name", "server", "port", "server_type", "user", "active", "state"], key: (r) => `${r.server}|${r.name}`, title: (r) => r.name },
    { id: "sequences", label: "Sequences", model: "ir.sequence", context: { active_test: false }, fields: ["name", "code", "prefix", "suffix", "padding", "implementation", "use_date_range", "company_id", "active"], key: (r) => `${r.code || r.name}|${r.company_id || ""}`, title: (r) => `${r.name}${r.code ? ` (${r.code})` : ""}` },
    { id: "mail_templates", label: "E-mail templates", model: "mail.template", context: { active_test: false }, fields: ["name", "model", "subject", "email_from", "email_to", "partner_to", "body_html", "lang", "auto_delete"], key: (r) => `${r.model}|${r.name}`, title: (r) => `${r.name} (${r.model})`, long: ["body_html"] },
    { id: "reports", label: "Reports", model: "ir.actions.report", fields: ["name", "model", "report_type", "report_name", "paperformat_id", "print_report_name", "attachment"], key: (r) => r.report_name, title: (r) => `${r.name} (${r.report_name})` },
    { id: "languages", label: "Active languages", model: "res.lang", fields: ["code", "name", "date_format", "decimal_point", "thousands_sep"], key: (r) => r.code, title: (r) => r.name, noXmlid: true },
    { id: "currencies", label: "Active currencies", model: "res.currency", fields: ["name", "symbol", "rounding", "position"], key: (r) => r.name, title: (r) => r.name, noXmlid: true },
    { id: "taxes", label: "Taxes", model: "account.tax", context: { active_test: false }, fields: ["name", "amount", "amount_type", "type_tax_use", "price_include", "include_base_amount", "company_id", "active", "tax_group_id"], key: (r) => `${r.company_id}|${r.type_tax_use}|${r.name}`, title: (r) => `${r.name} (${r.type_tax_use})` },
    { id: "journals", label: "Journals", model: "account.journal", context: { active_test: false }, fields: ["name", "code", "type", "company_id", "currency_id", "default_account_id", "active"], key: (r) => `${r.company_id}|${r.code}`, title: (r) => `${r.name} (${r.code})` },
    { id: "fiscal_positions", label: "Fiscal positions", model: "account.fiscal.position", context: { active_test: false }, fields: ["name", "company_id", "auto_apply", "country_id", "active"], key: (r) => `${r.company_id}|${r.name}`, title: (r) => r.name },
    { id: "payment_terms", label: "Payment terms", model: "account.payment.term", context: { active_test: false }, fields: ["name", "active", "note"], key: (r) => r.name, title: (r) => r.name },
    { id: "warehouses", label: "Warehouses", model: "stock.warehouse", context: { active_test: false }, fields: ["name", "code", "company_id", "reception_steps", "delivery_steps", "active"], key: (r) => `${r.company_id}|${r.code}`, title: (r) => `${r.name} (${r.code})` },
    { id: "pricelists", label: "Pricelists", model: "product.pricelist", context: { active_test: false }, fields: ["name", "currency_id", "company_id", "active"], key: (r) => `${r.company_id || ""}|${r.name}`, title: (r) => r.name },
  ];

  const ACTIVE_FILTERS = { languages: [["active", "=", true]], currencies: [["active", "=", true]] };

  /**
   * Take a snapshot. Unavailable sections (module not installed, no access) are recorded with
   * their reason instead of failing the whole snapshot.
   */
  /** Sections that exist on this Odoo version. */
  function sectionsFor(version) {
    return SECTIONS.filter((s) => !version || ((!s.since || version >= s.since) && (!s.until || version <= s.until)));
  }

  async function take(client, { sections = sectionsFor(client.version).map((s) => s.id), label = "", onProgress = null, signal = null } = {}) {
    const snap = {
      format: "lantern-snapshot/1",
      label: label || `${client.db}`,
      db: client.db,
      origin: typeof location !== "undefined" ? location.origin : "",
      version: client.session && client.session.server_version,
      takenAt: new Date().toISOString(),
      sections: {},
    };
    // id -> technical model name for ir.model many2ones
    const modelNames = {};
    for (const r of await client.searchRead("ir.model", [], ["model"])) modelNames[r.id] = r.model;
    const xmlidCache = new Map();
    async function xmlids(model, ids) {
      if (!xmlidCache.has(model)) xmlidCache.set(model, new Map());
      const cache = xmlidCache.get(model);
      const missing = ids.filter((id) => !cache.has(id));
      for (const part of NS.chunk(missing, 1000)) {
        const rows = await client.searchRead("ir.model.data", [["model", "=", model], ["res_id", "in", part]], ["module", "name", "res_id"]).catch(() => []);
        for (const id of part) cache.set(id, null);
        for (const r of rows) if (!cache.get(r.res_id) || !/^__/.test(r.module)) cache.set(r.res_id, `${r.module}.${r.name}`);
      }
      return cache;
    }
    const wanted = sectionsFor(client.version).filter((s) => sections.includes(s.id));
    let i = 0;
    for (const sec of wanted) {
      if (signal && signal.aborted) throw Object.assign(new Error("Stopped"), { aborted: true });
      i++;
      if (onProgress) onProgress(i, wanted.length, sec.label);
      try {
        const fields = await client.fieldsGet(sec.model);
        const want = sec.fields.filter((f) => f.startsWith("@") || fields[f]);
        const plainFields = want.filter((f) => !f.startsWith("@"));
        const extra = {};
        if (want.includes("@groups")) {
          const g = await client.userGroupFields();
          extra.groups = g.own;
          plainFields.push(g.own);
        }
        if (want.includes("@implied")) {
          extra.implied = "implied_ids";
          if (fields.implied_ids) plainFields.push("implied_ids");
        }
        const domain = [...(sec.domain || []), ...(ACTIVE_FILTERS[sec.id] || [])];
        const { records } = await client.searchReadAll(sec.model, domain, plainFields, { context: sec.context || {}, signal, max: 50000 });
        // related ids -> stable labels
        const relLabels = {};
        for (const f of plainFields) {
          const meta = fields[f];
          if (!meta || !meta.relation) continue;
          const ids = [...new Set(records.flatMap((r) => (Array.isArray(r[f]) ? (meta.type === "many2one" ? [r[f][0]] : r[f]) : [])))];
          if (!ids.length) continue;
          if (meta.relation === "ir.model") {
            relLabels[f] = Object.fromEntries(ids.map((id) => [id, modelNames[id] || `#${id}`]));
            continue;
          }
          const x = await xmlids(meta.relation, ids);
          const needNames = ids.filter((id) => !x.get(id));
          const names = {};
          if (needNames.length && meta.type !== "many2one") {
            for (const part of NS.chunk(needNames, 500)) for (const r of await client.read(meta.relation, part, ["display_name"]).catch(() => [])) names[r.id] = r.display_name;
          }
          relLabels[f] = Object.fromEntries(ids.map((id) => [id, x.get(id) || names[id] || null]));
          if (meta.type === "many2one") {
            for (const r of records) if (Array.isArray(r[f]) && !relLabels[f][r[f][0]]) relLabels[f][r[f][0]] = r[f][1];
          }
        }
        const ownX = sec.noXmlid ? new Map() : await xmlids(sec.model, records.map((r) => r.id));
        const rows = {};
        for (const r of records) {
          const row = {};
          for (const f of plainFields) {
            const meta = fields[f];
            let v = r[f];
            if (meta.relation) {
              if (meta.type === "many2one") v = Array.isArray(v) ? relLabels[f][v[0]] || v[1] : false;
              else v = (v || []).map((id) => (relLabels[f] && relLabels[f][id]) || `#${id}`).sort();
            }
            if (meta.type === "selection_ids") v = undefined;
            const outName = extra.groups === f ? "groups" : extra.implied === f ? "implied" : f;
            if (v !== undefined) row[outName] = v;
          }
          if (meta(fields, "arch_db") && row.arch_db) row.arch_db = String(row.arch_db).trim();
          let clean = sec.mask ? sec.mask(row) : row;
          if (sec.ignore && sec.ignore(clean)) continue;
          for (const k of Object.keys(clean)) if (SECRET_KEY.test(k) && clean[k] && k !== "key") clean[k] = `•••• ${fingerprint(clean[k])}`;
          const xid = ownX.get(r.id);
          const key = xid && !sec.noXmlidKey ? `xml:${xid}` : sec.key ? sec.key(clean) : `id:${r.id}`;
          clean = { ...clean };
          if (xid) clean.__xmlid = xid;
          let k = key;
          let n = 2;
          while (rows[k]) k = `${key}#${n++}`;
          rows[k] = clean;
        }
        snap.sections[sec.id] = { label: sec.label, model: sec.model, count: Object.keys(rows).length, rows };
      } catch (e) {
        snap.sections[sec.id] = { label: sec.label, model: sec.model, unavailable: /doesn't exist|does not exist|not found|KeyError/i.test(e.message) ? "Not installed" : e.message, rows: {} };
      }
    }
    return snap;
  }

  function meta(fields, name) {
    return !!fields[name];
  }

  /** Line diff (LCS) with context, for long text such as view architecture and code. */
  function lineDiff(a, b, context = 2) {
    const A = String(a || "").split("\n");
    const B = String(b || "").split("\n");
    const n = A.length;
    const m = B.length;
    if (n * m > 4e6) return [{ type: "note", text: `Too long to diff (${n} × ${m} lines).` }];
    const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    const ops = [];
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (A[i] === B[j]) {
        ops.push({ type: "same", text: A[i], a: i + 1, b: j + 1 });
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) ops.push({ type: "del", text: A[i++], a: i });
      else ops.push({ type: "add", text: B[j++], b: j });
    }
    while (i < n) ops.push({ type: "del", text: A[i++], a: i });
    while (j < m) ops.push({ type: "add", text: B[j++], b: j });
    // keep changes plus context
    const keep = new Array(ops.length).fill(false);
    ops.forEach((o, k) => {
      if (o.type !== "same") for (let x = Math.max(0, k - context); x <= Math.min(ops.length - 1, k + context); x++) keep[x] = true;
    });
    const out = [];
    let gap = false;
    ops.forEach((o, k) => {
      if (keep[k]) {
        out.push(o);
        gap = false;
      } else if (!gap) {
        out.push({ type: "gap" });
        gap = true;
      }
    });
    return out;
  }

  /** Compare two snapshots: per section, added / removed / changed (with field changes). */
  function compare(a, b, { ignoreFields = ["__xmlid"] } = {}) {
    const result = { a: { label: a.label, db: a.db, takenAt: a.takenAt, version: a.version }, b: { label: b.label, db: b.db, takenAt: b.takenAt, version: b.version }, sections: [], totals: { added: 0, removed: 0, changed: 0 } };
    const ids = [...new Set([...Object.keys(a.sections || {}), ...Object.keys(b.sections || {})])];
    const order = SECTIONS.map((s) => s.id);
    ids.sort((x, y) => order.indexOf(x) - order.indexOf(y));
    for (const id of ids) {
      const sa = a.sections[id] || { rows: {}, unavailable: "Not in this snapshot" };
      const sb = b.sections[id] || { rows: {}, unavailable: "Not in this snapshot" };
      const def = SECTIONS.find((s) => s.id === id) || { label: id, title: () => "" };
      const sec = { id, label: def.label || sa.label || sb.label, unavailableA: sa.unavailable || null, unavailableB: sb.unavailable || null, added: [], removed: [], changed: [], same: 0 };
      if (sa.unavailable || sb.unavailable) {
        // a section missing on one side is itself a difference worth showing, not a list of adds
        if (sa.unavailable && sb.unavailable) {
          result.sections.push(sec);
          continue;
        }
      }
      const keysA = Object.keys(sa.rows);
      const keysB = new Set(Object.keys(sb.rows));
      const title = (row, key) => {
        try {
          return def.title ? def.title(row) || key : key;
        } catch {
          return key;
        }
      };
      for (const k of keysA) {
        if (!keysB.has(k)) {
          if (!sb.unavailable) sec.removed.push({ key: k, title: title(sa.rows[k], k), row: sa.rows[k] });
          continue;
        }
        const ra = sa.rows[k];
        const rb = sb.rows[k];
        const changes = [];
        for (const f of new Set([...Object.keys(ra), ...Object.keys(rb)])) {
          if (ignoreFields.includes(f)) continue;
          const va = ra[f];
          const vb = rb[f];
          if (JSON.stringify(va === undefined ? null : va) === JSON.stringify(vb === undefined ? null : vb)) continue;
          const long = (def.long || []).includes(f) || (typeof va === "string" && va.includes("\n")) || (typeof vb === "string" && vb.includes("\n"));
          changes.push({ field: f, a: va, b: vb, long });
        }
        if (changes.length) sec.changed.push({ key: k, title: title(rb, k), changes });
        else sec.same++;
      }
      if (!sa.unavailable) for (const k of keysB) if (!(k in sa.rows)) sec.added.push({ key: k, title: title(sb.rows[k], k), row: sb.rows[k] });
      for (const list of [sec.added, sec.removed, sec.changed]) list.sort((x, y) => String(x.title).localeCompare(String(y.title)));
      result.totals.added += sec.added.length;
      result.totals.removed += sec.removed.length;
      result.totals.changed += sec.changed.length;
      result.sections.push(sec);
    }
    return result;
  }

  /** Spreadsheet rows for a comparison (one sheet per section plus a summary). */
  function toSheets(cmp) {
    const summary = [["Section", "Only in A", "Only in B", "Changed", "Same", "Note"]];
    const sheets = [];
    for (const s of cmp.sections) {
      summary.push([s.label, s.removed.length, s.added.length, s.changed.length, s.same, s.unavailableA ? `A: ${s.unavailableA}` : s.unavailableB ? `B: ${s.unavailableB}` : ""]);
      if (!s.added.length && !s.removed.length && !s.changed.length) continue;
      const rows = [["Status", "Record", "Field", `A: ${cmp.a.label}`, `B: ${cmp.b.label}`]];
      const fmt = (v) => (v === undefined || v === null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v).slice(0, 32000));
      for (const r of s.removed) rows.push(["Only in A", r.title, "", "", ""]);
      for (const r of s.added) rows.push(["Only in B", r.title, "", "", ""]);
      for (const r of s.changed) for (const c of r.changes) rows.push(["Changed", r.title, c.field, fmt(c.a), fmt(c.b)]);
      sheets.push({ name: s.label, rows, widths: [12, 50, 18, 50, 50] });
    }
    return [{ name: "Summary", rows: summary, widths: [28, 12, 12, 10, 10, 30] }, ...sheets];
  }

  NS.diff = { SECTIONS, sectionsFor, take, compare, lineDiff, toSheets, fingerprint };
  if (typeof module !== "undefined") module.exports = NS.diff;
})();
