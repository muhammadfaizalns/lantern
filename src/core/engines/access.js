/* Access Inspector: why can (or can't) a user read/write/create/delete a record?
 *
 * Reproduces Odoo's checks for any user, from an administrator's session:
 *  Odoo 20 merged both into ir.access (permissions with a group, restrictions without); the same
 *  explanation is built from it, see isV20() below.
 *  1. Model access (ir.model.access): granted when any active line for the model, with no
 *     group or with one of the user's groups (implied groups included), has the permission.
 *  2. Record rules (ir.rule) for the operation: every global rule must match (AND), and when
 *     group rules apply to the user, at least one of them must match (OR). Rules are evaluated
 *     with the user's own `user`, `company_ids` and `company_id`, then checked on the record by
 *     the server, so computed and related fields behave exactly as in Odoo.
 *  3. Rules of parent models (_inherits, e.g. product.product -> product.template).
 *  4. Menus: is the model's menu visible to the user (menu and parent groups, action groups)?
 */
(() => {
  "use strict";
  const NS = (globalThis.Lantern = globalThis.Lantern || {});
  const py = () => NS.py;
  const D = () => NS.domain;

  const OPS = ["read", "write", "create", "unlink"];
  const OP_LABEL = { read: "read", write: "edit", create: "create", unlink: "delete" };

  /** Parse an Odoo access error message: model, record ids and operation. */
  function parseError(text) {
    const s = String(text || "");
    const out = { model: null, ids: [], operation: null, rules: [], userId: null, userName: null };
    const um = /(?:Sorry,\s*)?([^\n,]+?)\s*\(id=(\d+)\)/.exec(s);
    if (um) {
      out.userId = Number(um[2]);
      out.userName = um[1].replace(/^Sorry,?\s*/i, "").trim();
    }
    const recs = [...s.matchAll(/\(([a-z0-9_]+(?:\.[a-z0-9_]+)+): ?(\d+)\)/gi)];
    if (recs.length) {
      out.model = recs[0][1];
      out.ids = [...new Set(recs.filter((m) => m[1] === out.model).map((m) => Number(m[2])))];
    } else {
      const m = /\(([a-z0-9_]+(?:\.[a-z0-9_]+)+)\)/i.exec(s) || /model[: ]+['"]?([a-z0-9_]+(?:\.[a-z0-9_]+)+)/i.exec(s);
      if (m) out.model = m[1];
    }
    if (/\b(modify|write|edit|update)\b/i.test(s)) out.operation = "write";
    else if (/\b(create)\b/i.test(s)) out.operation = "create";
    else if (/\b(delete|unlink)\b/i.test(s)) out.operation = "unlink";
    else if (/\b(read|access|see)\b/i.test(s)) out.operation = "read";
    const blame = /Blame the following (?:rules|accesses):\s*([\s\S]*?)(?:\n\s*\n|If you really|Note:|$)/i.exec(s);
    if (blame) out.rules = blame[1].split("\n").map((l) => l.replace(/^[\s\-•*]+/, "").trim()).filter(Boolean);
    return out;
  }

  /** Turn evaluation proxies (records) into ids so the domain can be sent to the server. */
  function plain(v) {
    if (Array.isArray(v)) return v.map(plain);
    if (v && typeof v === "object") {
      if (v.__record) return v.ids.length === 1 ? v.ids[0] : v.ids;
      const o = {};
      for (const [k, x] of Object.entries(v)) o[k] = plain(x);
      return o;
    }
    return v;
  }

  /**
   * Build a `user` object for rule evaluation by reading exactly the attribute paths the
   * rules use (user.partner_id.id, user.company_ids.ids, user.employee_ids.department_id.id...).
   */
  async function buildRecordProxy(client, model, ids, paths) {
    const fields = await client.fieldsGet(model);
    const direct = new Set();
    const nested = new Map();
    for (const p of paths) {
      if (!p.length) continue;
      const [head, ...rest] = p;
      if (head === "id" || head === "ids") continue;
      if (!fields[head]) continue;
      direct.add(head);
      if (rest.length && fields[head].relation) {
        if (!nested.has(head)) nested.set(head, []);
        nested.get(head).push(rest);
      }
    }
    const rows = direct.size ? await client.read(model, ids, [...direct], { context: { active_test: false } }) : ids.map((id) => ({ id }));
    const byField = {};
    for (const [f, sub] of nested) {
      const relIds = [...new Set(rows.flatMap((r) => (Array.isArray(r[f]) ? (fields[f].type === "many2one" ? [r[f][0]] : r[f]) : [])))];
      byField[f] = relIds.length ? await buildRecordProxy(client, fields[f].relation, relIds, sub) : null;
    }
    const make = (subset) => {
      const rec = { __record: true, ids: subset.map((r) => r.id) };
      rec.id = rec.ids.length === 1 ? rec.ids[0] : rec.ids.length ? rec.ids[0] : false;
      rec.__getattr__ = (name) => {
        if (name === "id") return rec.id;
        if (name === "ids") return rec.ids;
        if (!fields[name]) throw new (py().PyEvalError)(`res.users has no field "${name}"`, 0);
        const f = fields[name];
        const vals = subset.map((r) => r[name]);
        if (f.relation) {
          const relIds = [...new Set(vals.flatMap((v) => (Array.isArray(v) ? (f.type === "many2one" ? [v[0]] : v) : [])))];
          const sub = byField[name];
          if (sub && sub.__pick) return sub.__pick(relIds);
          return { __record: true, ids: relIds, id: relIds[0] || false, __getattr__: (n) => (n === "id" ? relIds[0] || false : n === "ids" ? relIds : false) };
        }
        return subset.length === 1 ? vals[0] : vals;
      };
      return rec;
    };
    const all = make(rows);
    all.__pick = (wanted) => make(rows.filter((r) => wanted.includes(r.id)));
    return all;
  }

  /** Evaluate a rule's domain_force for a user. Returns {domain} or {error}. */
  function evalRule(text, env) {
    if (!text || !text.trim()) return { domain: [] };
    try {
      const tree = py().parse(text);
      const value = py().evaluate(tree, env);
      return { domain: plain(value) };
    } catch (e) {
      return { error: e.message };
    }
  }

  function ruleEnv(userProxy, companyIds, companyId) {
    const now = new Date();
    return {
      user: userProxy,
      company_ids: companyIds,
      company_id: companyId,
      time: { strftime: ([fmt]) => D().scope().context_today().strftime([fmt]) },
      str: ([x]) => String(x),
      int: ([x]) => parseInt(x, 10),
      bool: ([x]) => py().truthy(x),
      list: ([x]) => Array.from(x || []),
      set: ([x]) => [...new Set(x || [])],
      len: ([x]) => (x && x.length) || 0,
      context_today: () => D().scope().context_today(),
      __now: now,
    };
  }

  /** Odoo 20 operation letters in ir.access.operation ("crud" subsets). */
  const LETTER = { create: "c", read: "r", write: "u", unlink: "d" };

  function createInspector(client) {
    let groupFields = null;
    const groupNames = new Map();
    let v20 = null;
    const accessCache = new Map();

    /**
     * Odoo 20 replaced ir.model.access and ir.rule with ir.access: a row with a group is a
     * permission (the user's permissions are OR-ed; no domain means every record), a row without
     * a group is a restriction (all are AND-ed).
     */
    async function isV20() {
      if (v20 === null) v20 = client.version >= 20 || !!(await client.fieldsGet("ir.access").then((f) => f.operation).catch(() => false));
      return v20;
    }

    async function accessRows(model) {
      if (!accessCache.has(model)) {
        accessCache.set(model, client.searchRead("ir.access", [["model_id.model", "=", model], ["active", "=", true]], ["name", "group_id", "operation", "domain"], { order: "id" }));
      }
      return accessCache.get(model);
    }

    async function gf() {
      if (!groupFields) groupFields = await client.userGroupFields();
      return groupFields;
    }

    async function names(ids) {
      const missing = ids.filter((id) => !groupNames.has(id));
      if (missing.length) {
        const rows = await client.read("res.groups", missing, ["display_name"]);
        for (const r of rows) groupNames.set(r.id, r.display_name);
      }
      return Object.fromEntries(ids.map((id) => [id, groupNames.get(id) || `Group #${id}`]));
    }

    async function loadUser(userId) {
      const g = await gf();
      const fieldList = ["name", "login", "active", "share", "company_id", "company_ids", g.own, g.all];
      const [u] = await client.read("res.users", [userId], [...new Set(fieldList)], { context: { active_test: false } });
      if (!u) throw new Error("User not found");
      let all = u[g.all] || [];
      if (g.all === g.own) {
        // Odoo <= 18: groups_id already holds implied groups; make sure with all implied ids
        try {
          const rows = await client.read("res.groups", all, ["trans_implied_ids"]);
          all = [...new Set([...all, ...rows.flatMap((r) => r.trans_implied_ids || [])])];
        } catch {
          /* trans_implied_ids missing: groups_id is enough */
        }
      }
      return { ...u, groupIds: all, ownGroupIds: u[g.own] || [] };
    }

    async function modelInfo(model) {
      const [m] = await client.searchRead("ir.model", [["model", "=", model]], ["id", "name", "model"], { limit: 1 });
      if (!m) throw new Error(`Model ${model} not found`);
      let parents = [];
      try {
        const [x] = await client.read("ir.model", [m.id], ["inherited_model_ids"]);
        if (x && x.inherited_model_ids && x.inherited_model_ids.length) {
          const pm = await client.read("ir.model", x.inherited_model_ids, ["model", "name"]);
          const fields = await client.fieldsGet(model);
          parents = pm
            .map((p) => {
              const link = Object.keys(fields).find((n) => fields[n].type === "many2one" && fields[n].relation === p.model && fields[n].required);
              return link ? { model: p.model, name: p.name, field: link } : null;
            })
            .filter(Boolean);
        }
      } catch {
        /* older versions: no inherited_model_ids */
      }
      return { ...m, parents };
    }

    /** ACL lines for the model with, for each, whether it applies to the user. */
    async function acl(model, user, operation) {
      if (await isV20()) {
        const gids = new Set(user.groupIds);
        const lines = (await accessRows(model))
          .filter((r) => r.group_id)
          .map((r) => {
            const op = r.operation || "";
            return { id: r.id, name: r.name, group: r.group_id[1], groupId: r.group_id[0], applies: gids.has(r.group_id[0]), domain: r.domain || "", perms: { read: op.includes("r"), write: op.includes("u"), create: op.includes("c"), unlink: op.includes("d") } };
          });
        const granting = lines.filter((l) => l.applies && l.perms[operation]);
        return { lines, granted: granting.length > 0, granting, v20: true };
      }
      const rows = await client.searchRead("ir.model.access", [["model_id.model", "=", model], ["active", "=", true]], ["name", "group_id", "perm_read", "perm_write", "perm_create", "perm_unlink"]);
      const gids = new Set(user.groupIds);
      const lines = rows.map((r) => {
        const gid = Array.isArray(r.group_id) ? r.group_id[0] : null;
        const applies = !gid || gids.has(gid);
        return { id: r.id, name: r.name, group: r.group_id ? r.group_id[1] : "Everyone", groupId: gid, applies, perms: { read: r.perm_read, write: r.perm_write, create: r.perm_create, unlink: r.perm_unlink } };
      });
      const granting = lines.filter((l) => l.applies && l.perms[operation]);
      return { lines, granted: granting.length > 0, granting };
    }

    /** Record rules for model+operation, evaluated for the user. */
    async function rules(model, user, operation, { companyIds, companyId }, depth = 0) {
      const rows = (await isV20())
        ? (await accessRows(model))
            .filter((r) => (r.operation || "").includes(LETTER[operation]))
            .map((r) => ({ id: r.id, name: r.name, groups: r.group_id ? [r.group_id[0]] : [], domain_force: r.domain || "" }))
        : await client.searchRead(
            "ir.rule",
            [["model_id.model", "=", model], ["active", "=", true], [`perm_${operation}`, "=", true]],
            ["name", "groups", "domain_force", "perm_read", "perm_write", "perm_create", "perm_unlink"],
            { context: { active_test: false } },
          );
      const gids = new Set(user.groupIds);
      const allPaths = [];
      for (const r of rows) {
        try {
          for (const p of py().namePaths(py().parse(r.domain_force || "[]"))) if (p[0] === "user") allPaths.push(p.slice(1));
        } catch {
          /* reported per rule below */
        }
      }
      const userProxy = await buildRecordProxy(client, "res.users", [user.id], allPaths);
      const env = ruleEnv(userProxy, companyIds, companyId);
      const groupIds = [...new Set(rows.flatMap((r) => r.groups))];
      const gnames = groupIds.length ? await names(groupIds) : {};
      const out = [];
      for (const r of rows) {
        const isGlobal = !r.groups.length;
        const matchingGroups = r.groups.filter((g) => gids.has(g));
        const applies = isGlobal || matchingGroups.length > 0;
        const ev = applies ? evalRule(r.domain_force, env) : { domain: null };
        if (ev.domain) {
          try {
            ev.domain = await expandAccess(model, ev.domain, user, operation, { companyIds, companyId }, depth);
          } catch (e) {
            ev.error = e.message;
            ev.domain = null;
          }
        }
        out.push({
          id: r.id,
          name: r.name || `Rule #${r.id}`,
          global: isGlobal,
          groups: r.groups.map((g) => ({ id: g, name: gnames[g], member: gids.has(g) })),
          applies,
          source: r.domain_force || "[]",
          domain: ev.domain,
          error: ev.error || null,
        });
      }
      return out;
    }

    /**
     * Odoo 20 domains can say ("order_id", "access", "read"): the linked record must be readable by
     * the user. The server would judge that as whoever runs the check (the administrator here), so
     * replace it with the inspected user's own domain on the linked model, as Odoo does internally.
     */
    async function expandAccess(model, domain, user, operation, companies, depth) {
      if (!domain.some((t) => Array.isArray(t) && t[1] === "access")) return domain;
      const fields = await client.fieldsGet(model);
      const out = [];
      for (const t of domain) {
        if (!Array.isArray(t) || t[1] !== "access") {
          out.push(t);
          continue;
        }
        const relation = fields[t[0]] && fields[t[0]].relation;
        if (!relation || depth >= 3) {
          out.push([t[0], "!=", false]);
          continue;
        }
        out.push([t[0], "any", await userDomain(relation, t[2] || operation, user, companies, depth + 1)]);
      }
      return out;
    }

    /** The domain of records of `model` the user may `operation` (Odoo 20 semantics). */
    async function userDomain(model, operation, user, companies, depth) {
      const rs = await rules(model, user, operation, companies, depth);
      if (!rs.some((r) => r.applies && !r.global)) return [["id", "=", false]];
      return combine(rs);
    }

    /** Does `domain` match record `id`? Evaluated by the server, as an administrator. */
    async function matches(model, id, domain, ctx) {
      const d = ["&", ["id", "=", id], ...D().normalize(domain.length ? domain : [[1, "=", 1]])];
      return (await client.searchCount(model, d, { context: ctx })) > 0;
    }

    function combine(ruleRows) {
      const globals = ruleRows.filter((r) => r.applies && r.global && r.domain);
      const groups = ruleRows.filter((r) => r.applies && !r.global && r.domain);
      if (groups.some((r) => !r.domain.length)) return D().and(...globals.map((r) => r.domain));
      const parts = globals.map((r) => r.domain);
      if (groups.length) parts.push(D().or(...groups.map((r) => (r.domain.length ? r.domain : [[1, "=", 1]]))));
      return D().and(...parts);
    }

    function adminContext() {
      const cos = client.companies && client.companies.allowed_companies ? Object.keys(client.companies.allowed_companies).map(Number) : [];
      return { active_test: false, ...(cos.length ? { allowed_company_ids: cos } : {}) };
    }

    /**
     * Full explanation for user × model × operation × (optional) record.
     * opts.companies: "default" (the user's default company, what a fresh login sees) or "all".
     */
    async function explain({ userId, model, operation = "read", recordId = null, companies = "default" }) {
      const user = await loadUser(userId);
      const info = await modelInfo(model);
      const userCompanyIds = user.company_ids || [];
      const defaultCompany = Array.isArray(user.company_id) ? user.company_id[0] : user.company_id;
      const companyIds = companies === "all" ? userCompanyIds : [defaultCompany].filter(Boolean);
      const ctx = adminContext();
      const verdict = { user, model: info, operation, recordId, companyIds, steps: [], v20: await isV20() };

      if (!user.active) verdict.steps.push({ kind: "warn", text: `${user.name} is archived and can't log in.` });

      // 1. ACL
      const a = await acl(model, user, operation);
      verdict.acl = a;
      verdict.aclGranted = a.granted;

      // 2. Rules (own + parents)
      const chain = [{ model, name: info.name, field: null }, ...info.parents];
      verdict.ruleSets = [];
      let recordOk = true;
      let canCheckRecord = recordId != null;
      if (canCheckRecord) {
        verdict.adminSees = await matches(model, recordId, [], ctx);
        if (!verdict.adminSees) canCheckRecord = false;
      }
      for (const link of chain) {
        const rs = await rules(link.model, user, operation, { companyIds, companyId: companyIds[0] || defaultCompany });
        let targetId = recordId;
        if (link.field && recordId != null && canCheckRecord) {
          const [rec] = await client.read(model, [recordId], [link.field], { context: ctx });
          targetId = rec && Array.isArray(rec[link.field]) ? rec[link.field][0] : null;
        }
        if (canCheckRecord && targetId != null && operation !== "create") {
          await NS.pool(rs, 4, async (r) => {
            if (!r.applies || r.error || r.domain === null) return;
            try {
              r.matches = await matches(link.model, targetId, r.domain, ctx);
            } catch (e) {
              r.error = e.message;
            }
          });
        }
        const applicable = rs.filter((r) => r.applies);
        const globals = applicable.filter((r) => r.global);
        const groupRules = applicable.filter((r) => !r.global);
        let ok = null;
        if (canCheckRecord && operation !== "create") {
          const gOk = globals.every((r) => r.matches === true);
          const grOk = !groupRules.length || groupRules.some((r) => r.matches === true);
          ok = gOk && grOk;
          if (!ok) recordOk = false;
        }
        let accessible = null;
        let total = null;
        if (operation === "read" || operation === "write" || operation === "unlink") {
          try {
            const dom = combine(rs);
            const [c, t] = await Promise.all([client.searchCount(link.model, dom, { context: ctx }), client.searchCount(link.model, [], { context: ctx })]);
            accessible = c;
            total = t;
          } catch {
            /* rule domain not evaluable by the admin */
          }
        }
        verdict.ruleSets.push({ ...link, rules: rs, globals, groupRules, ok, accessible, total, combined: combine(rs) });
      }

      verdict.recordChecked = canCheckRecord && operation !== "create";
      verdict.allowed = verdict.aclGranted && (verdict.recordChecked ? recordOk : true);
      verdict.summary = summarize(verdict);
      return verdict;
    }

    function summarize(v) {
      const who = v.user.name;
      const W = v.v20
        ? { line: "permission", lines: "access rules", global: "Restriction", groupRules: "permissions", none: "No restriction limits", allow: "Access rules allow it.", need: "an access rule with this group" }
        : { line: "access line", lines: "record rules", global: "Global rule", groupRules: "group rules", none: "No record rule limits", allow: "Record rules allow it.", need: "an access line" };
      const op = OP_LABEL[v.operation];
      const lines = [];
      if (!v.aclGranted) {
        lines.push({ kind: "deny", text: `${who} has no access right to ${op} ${v.model.name} records: no ${W.line} grants "${op}" to any of their groups.` });
        const anyGroup = v.acl.lines.filter((l) => l.perms[v.operation] && !l.applies).map((l) => l.group);
        if (anyGroup.length) lines.push({ kind: "fix", text: `Adding them to one of these groups would grant it: ${[...new Set(anyGroup)].join(", ")}.` });
        else lines.push({ kind: "fix", text: `No group grants it; ${W.need} for ${v.model.model} is needed.` });
      } else {
        lines.push({ kind: "ok", text: `${v.v20 ? "Permission" : "Access right"} granted by ${v.acl.granting.map((l) => `"${l.name}" (${l.group})`).join(", ")}.` });
      }
      if (v.recordId != null && v.adminSees === false) {
        lines.push({ kind: "warn", text: `You can't see record #${v.recordId} yourself (deleted, or hidden by your own rules), so ${W.lines} weren't checked against it.` });
      }
      for (const rs of v.ruleSets) {
        const prefix = rs.field ? `${rs.name} (through ${rs.field}): ` : "";
        if (!rs.rules.some((r) => r.applies)) {
          lines.push({ kind: "ok", text: `${prefix}${W.none} ${op} on ${rs.name} for ${who}.` });
          continue;
        }
        if (v.recordChecked && rs.ok === false) {
          const failedGlobal = rs.globals.filter((r) => r.matches === false);
          for (const r of failedGlobal) lines.push({ kind: "deny", text: `${prefix}${W.global} "${r.name}" excludes this record.`, rule: r });
          if (rs.groupRules.length && !rs.groupRules.some((r) => r.matches)) {
            lines.push({ kind: "deny", text: `${prefix}None of the ${W.groupRules} that apply to ${who} matches this record: ${rs.groupRules.map((r) => `"${r.name}"`).join(", ")}.` });
          }
          const unmatchedGroupRules = [...new Map(rs.rules.filter((r) => !r.applies && !r.global).map((r) => [r.name, r])).values()];
          if (unmatchedGroupRules.length) lines.push({ kind: "fix", text: `${v.v20 ? "Permissions" : "Rules"} ${who} doesn't have (other groups): ${unmatchedGroupRules.slice(0, 6).map((r) => `"${r.name}"`).join(", ")}${unmatchedGroupRules.length > 6 ? "…" : ""}.` });
        } else if (v.recordChecked && rs.ok) {
          lines.push({ kind: "ok", text: `${prefix}${W.allow}` });
        }
        if (rs.accessible !== null) lines.push({ kind: "info", text: `${prefix}${who} can ${op} ${rs.accessible.toLocaleString()} of ${rs.total.toLocaleString()} ${rs.name} records${v.companyIds.length ? ` with ${v.companyIds.length === 1 ? "their default company" : `${v.companyIds.length} companies`} active` : ""}.` });
        for (const r of rs.rules.filter((x) => x.error)) lines.push({ kind: "warn", text: `${v.v20 ? "Access rule" : "Rule"} "${r.name}" couldn't be evaluated here: ${r.error}` });
      }
      if (!v.user.active) lines.unshift({ kind: "deny", text: `${who} is archived.` });
      return lines;
    }

    /** Menus that open the model, and whether the user sees them. */
    async function menus(model, user) {
      const actions = await client.searchRead("ir.actions.act_window", [["res_model", "=", model]], ["id", "name"], { limit: 40 });
      if (!actions.length) return [];
      const mf = await client.fieldsGet("ir.ui.menu");
      const groupsField = mf.group_ids ? "group_ids" : "groups_id";
      const af = await client.fieldsGet("ir.actions.act_window");
      const actionGroupsField = af.group_ids ? "group_ids" : af.groups_id ? "groups_id" : null;
      const actGroups = actionGroupsField ? Object.fromEntries((await client.read("ir.actions.act_window", actions.map((a) => a.id), [actionGroupsField])).map((a) => [a.id, a[actionGroupsField]])) : {};
      const out = [];
      const gids = new Set(user.groupIds);
      for (const a of actions) {
        let ms = [];
        try {
          ms = await client.searchRead("ir.ui.menu", [["action", "=", `ir.actions.act_window,${a.id}`]], ["id", "complete_name", "parent_path", groupsField], { context: { active_test: false } });
        } catch {
          continue;
        }
        for (const m of ms) {
          const pathIds = String(m.parent_path || "").split("/").filter(Boolean).map(Number);
          const chain = pathIds.length ? await client.read("ir.ui.menu", pathIds, ["name", groupsField], { context: { active_test: false } }) : [m];
          const blocked = chain.filter((c) => c[groupsField].length && !c[groupsField].some((g) => gids.has(g)));
          const ag = actGroups[a.id] || [];
          const actionBlocked = ag.length && !ag.some((g) => gids.has(g));
          const needed = [...new Set(blocked.flatMap((c) => c[groupsField]))];
          const gn = needed.length ? await names(needed) : {};
          out.push({
            menu: m.complete_name,
            action: a.name,
            visible: !blocked.length && !actionBlocked,
            blockedBy: blocked.map((c) => ({ name: c.name, groups: c[groupsField].map((g) => gn[g] || `#${g}`) })),
            actionBlocked: !!actionBlocked,
          });
        }
      }
      return out;
    }

    /** Users who can perform `operation` on `model` according to the access rights. */
    async function whoCan(model, operation, { limit = 200 } = {}) {
      const rows = (await isV20())
        ? (await accessRows(model)).filter((r) => r.group_id && (r.operation || "").includes(LETTER[operation]))
        : await client.searchRead("ir.model.access", [["model_id.model", "=", model], ["active", "=", true], [`perm_${operation}`, "=", true]], ["group_id"]);
      const g = await gf();
      const everyone = rows.some((r) => !r.group_id);
      const groupIds = [...new Set(rows.filter((r) => r.group_id).map((r) => r.group_id[0]))];
      const domain = everyone ? [] : [[g.all, "in", groupIds]];
      const total = await client.searchCount("res.users", domain);
      const users = await client.searchRead("res.users", domain, ["name", "login", "share"], { limit, order: "share, name" });
      return { everyone, groups: groupIds.length ? await names(groupIds) : {}, total, users };
    }

    /** Group difference between two users. */
    async function compareUsers(aId, bId) {
      const [a, b] = await Promise.all([loadUser(aId), loadUser(bId)]);
      const sa = new Set(a.groupIds);
      const sb = new Set(b.groupIds);
      const onlyA = a.groupIds.filter((g) => !sb.has(g));
      const onlyB = b.groupIds.filter((g) => !sa.has(g));
      const n = await names([...onlyA, ...onlyB]);
      return { a, b, onlyA: onlyA.map((id) => ({ id, name: n[id] })).sort((x, y) => x.name.localeCompare(y.name)), onlyB: onlyB.map((id) => ({ id, name: n[id] })).sort((x, y) => x.name.localeCompare(y.name)), shared: a.groupIds.filter((g) => sb.has(g)).length };
    }

    return { explain, menus, whoCan, compareUsers, loadUser, acl, rules, isV20, groupNames: names };
  }

  NS.access = { OPS, OP_LABEL, parseError, createInspector, evalRule, ruleEnv, buildRecordProxy, plain };
  if (typeof module !== "undefined") module.exports = NS.access;
})();
