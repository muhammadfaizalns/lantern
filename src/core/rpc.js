/* JSON-RPC client that uses the tab's own Odoo session.
 *
 * Every call goes to /web/dataset/call_kw with the user's context (language, timezone,
 * active companies), so access rights and record rules apply exactly as in the web client.
 * Lantern never sees a password. Read calls dropped by the network are retried; writes never.
 */
(() => {
  "use strict";
  const NS = (globalThis.Lantern = globalThis.Lantern || {});

  class RpcError extends Error {
    constructor(title, message, extra = {}) {
      super(message || title);
      this.title = title;
      Object.assign(this, extra);
    }
  }

  const READ_METHODS = new Set([
    "search", "search_read", "search_count", "read", "name_search", "fields_get", "default_get",
    "get_views", "has_access", "check_access_rights", "check_access", "export_data", "read_group",
    "formatted_read_group", "web_search_read", "web_read", "web_read_group", "name_get", "search_fetch",
    "get_formview_id", "check_access_rule", "onchange",
  ]);

  const isReadMethod = (m) => READ_METHODS.has(m);

  function cookie(name) {
    if (typeof document === "undefined") return null;
    const m = document.cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`));
    return m ? decodeURIComponent(m[1]) : null;
  }

  function majorVersion(info) {
    const v = info && info.server_version_info;
    if (Array.isArray(v)) {
      const head = v[0];
      if (typeof head === "number") return head + (typeof v[1] === "number" ? v[1] / 10 : 0);
      const m = /(\d+)(?:\.(\d+))?/.exec(String(head) + "." + String(v[1] || 0));
      if (m) return Number(m[1]) + (m[2] ? Number(m[2]) / 10 : 0);
    }
    const s = info && info.server_version;
    const m = /(\d+)\.(\d+)/.exec(String(s || ""));
    return m ? Number(m[1]) + Number(m[2]) / 10 : 0;
  }

  /* global content */
  function defaultFetch() {
    if (typeof content !== "undefined" && content && typeof content.fetch === "function") return content.fetch.bind(content);
    return globalThis.fetch.bind(globalThis);
  }

  function createClient({ origin = typeof location !== "undefined" ? location.origin : "", fetchImpl = null, onCall = null } = {}) {
    const doFetch = fetchImpl || defaultFetch();
    let seq = 0;
    let session = null;
    const client = { RpcError };

    async function route(path, params = {}, signal = null) {
      if (signal && signal.aborted) throw new RpcError("Stopped", "Stopped before it finished.", { aborted: true });
      let res;
      try {
        res = await doFetch(new URL(path, origin || "http://localhost").href, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", method: "call", id: ++seq, params }),
          signal: signal || undefined,
        });
      } catch (e) {
        if (e && e.name === "AbortError") throw new RpcError("Stopped", "Stopped before it finished.", { aborted: true });
        throw new RpcError("Network error", String(e && e.message ? e.message : e), { network: true });
      }
      const text = await res.text();
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        const hint = res.status === 404 ? "This page doesn't look like an Odoo instance." : text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 300);
        throw new RpcError(`HTTP ${res.status}`, hint, { status: res.status });
      }
      if (data.error) {
        const d = data.error.data || {};
        const expired = data.error.code === 100 || /SessionExpired/.test(d.name || "");
        const name = d.name || "";
        throw new RpcError(
          expired ? "Session expired" : name.split(".").pop() || "Server error",
          expired ? "Log in to Odoo in this tab and try again." : d.message || data.error.message,
          { name, debug: d.debug, expired, accessError: /AccessError|AccessDenied/.test(name), validation: /ValidationError|UserError/.test(name) },
        );
      }
      return data.result;
    }

    function userContext() {
      const ctx = { ...((session && session.user_context) || {}) };
      const cids = cookie("cids");
      if (cids) {
        const ids = cids.split(/[-,]/).map(Number).filter((n) => Number.isInteger(n) && n > 0);
        if (ids.length) ctx.allowed_company_ids = ids;
      }
      if (!ctx.allowed_company_ids && session && session.user_companies) {
        ctx.allowed_company_ids = [session.user_companies.current_company];
      }
      return ctx;
    }

    async function connect() {
      const info = await route("/web/session/get_session_info", {});
      if (!info || !info.uid) throw new RpcError("Not logged in", "Log in to Odoo in this tab, then open Lantern again.");
      session = info;
      client.session = info;
      client.uid = info.uid;
      client.db = info.db;
      client.version = majorVersion(info);
      client.isAdmin = !!(info.is_admin || info.is_system);
      client.isSystem = !!info.is_system;
      client.companies = info.user_companies || null;
      return info;
    }

    async function call(model, method, args = [], kwargs = {}, opts = {}) {
      const { signal = null, context = {} } = opts;
      const params = {
        model,
        method,
        args,
        kwargs: { ...kwargs, context: { ...userContext(), ...(kwargs.context || {}), ...context } },
      };
      const started = Date.now();
      for (let attempt = 0; ; attempt++) {
        try {
          const result = await route(`/web/dataset/call_kw/${model}/${method}`, params, signal);
          if (onCall) onCall({ model, method, ms: Date.now() - started, ok: true });
          return result;
        } catch (e) {
          if (e.network && isReadMethod(method) && attempt < 2) {
            await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
            continue;
          }
          if (onCall) onCall({ model, method, ms: Date.now() - started, ok: false, error: e.message });
          throw e;
        }
      }
    }

    const searchRead = (model, domain = [], fields = [], { limit = 0, offset = 0, order = "", context = {}, signal = null } = {}) =>
      call(model, "search_read", [], { domain, fields, limit: limit || undefined, offset: offset || undefined, order: order || undefined }, { context, signal });

    const read = (model, ids, fields = [], opts = {}) => (ids.length ? call(model, "read", [ids, fields], {}, opts) : Promise.resolve([]));
    const searchCount = (model, domain = [], opts = {}) => call(model, "search_count", [domain], {}, opts);
    const search = (model, domain = [], { limit = 0, order = "", context = {}, signal = null } = {}) =>
      call(model, "search", [domain], { limit: limit || undefined, order: order || undefined }, { context, signal });
    const write = (model, ids, vals, opts = {}) => call(model, "write", [ids, vals], {}, opts);
    const create = (model, vals, opts = {}) => call(model, "create", [vals], {}, opts);
    const unlink = (model, ids, opts = {}) => call(model, "unlink", [ids], {}, opts);
    const nameSearch = (model, name, { domain = [], limit = 8, operator = "ilike", context = {} } = {}) =>
      call(model, "name_search", [], { name, domain, operator, limit }, { context });

    const fieldsCache = new Map();
    async function fieldsGet(model, { attributes = null, force = false } = {}) {
      const key = model;
      if (!force && fieldsCache.has(key)) return fieldsCache.get(key);
      const attrs = attributes || ["string", "type", "relation", "required", "readonly", "store", "selection", "help", "searchable", "sortable", "groupable", "aggregator", "group_operator", "related", "depends", "company_dependent", "translate", "relation_field", "name"];
      const p = call(model, "fields_get", [], { attributes: attrs }).catch((e) => {
        fieldsCache.delete(key);
        throw e;
      });
      fieldsCache.set(key, p);
      return p;
    }

    /** Grouped counts/aggregates across Odoo versions (formatted_read_group from 19 on). */
    async function readGroup(model, domain, groupby, { aggregates = ["__count"], limit = 0, orderby = "", context = {}, signal = null } = {}) {
      const gb = Array.isArray(groupby) ? groupby : [groupby];
      if (client.version >= 19) {
        try {
          const rows = await call(model, "formatted_read_group", [], { domain, groupby: gb, aggregates, limit: limit || undefined, order: orderby || undefined }, { context, signal });
          return rows.map((r) => ({ ...r, __count: r.__count }));
        } catch (e) {
          // Odoo 20 changed read_group itself, so there is nothing older to fall back to there
          if (client.version >= 20 || !/formatted_read_group|has no attribute|not found/i.test(e.message)) throw e;
        }
      }
      const fields = aggregates.filter((a) => a !== "__count");
      const rows = await call(model, "read_group", [], { domain, fields: fields.length ? fields : [gb[0].split(":")[0]], groupby: gb, lazy: false, limit: limit || undefined, orderby: orderby || undefined }, { context, signal });
      return rows.map((r) => {
        const out = { ...r, __count: r.__count !== undefined ? r.__count : r[`${gb[0].split(":")[0]}_count`] };
        for (const a of fields) if (a.includes(":")) out[a] = r[a.split(":")[0]];
        return out;
      });
    }

    /** search_read in pages ordered by id, with progress and a hard cap. */
    async function searchReadAll(model, domain, fields, { pageSize = 2000, max = 100000, onProgress = null, signal = null, context = {}, order = "id" } = {}) {
      const out = [];
      const total = await searchCount(model, domain, { context, signal });
      const cap = Math.min(total, max);
      while (out.length < cap) {
        const page = await searchRead(model, domain, fields, { limit: Math.min(pageSize, cap - out.length), offset: out.length, order, context, signal });
        if (!page.length) break;
        out.push(...page);
        if (onProgress) onProgress(out.length, cap, total);
      }
      return { records: out, total, truncated: total > cap };
    }

    /** True when the current user may run `operation` on `model` (ACL only). */
    async function canDo(model, operation) {
      try {
        if (client.version >= 18) return await call(model, "has_access", [[], operation]);
        return await call(model, "check_access_rights", [operation], { raise_exception: false });
      } catch {
        try {
          return await call(model, "check_access_rights", [operation], { raise_exception: false });
        } catch {
          return false;
        }
      }
    }

    /** Fields of res.users holding groups: (own, effective) differ between versions. */
    async function userGroupFields() {
      const f = await fieldsGet("res.users");
      if (f.group_ids && f.all_group_ids) return { own: "group_ids", all: "all_group_ids" };
      if (f.group_ids) return { own: "group_ids", all: "group_ids" };
      return { own: "groups_id", all: "groups_id" };
    }

    Object.assign(client, {
      route, connect, call, searchRead, read, searchCount, search, write, create, unlink, nameSearch, fieldsGet,
      readGroup, searchReadAll, canDo, userGroupFields, userContext, isReadMethod,
      clearCache: () => fieldsCache.clear(),
    });
    return client;
  }

  NS.rpc = { createClient, RpcError, isReadMethod, majorVersion };
  if (typeof module !== "undefined") module.exports = NS.rpc;
})();
