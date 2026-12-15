/* Lantern page bridge.
 *
 * Runs in the page's own JS world (world: "MAIN") so it can read the Odoo web client's state:
 * the current model, record, search domain and list selection, and drive it: add a filter to
 * the search, open records in a list, reload the view. The panel (isolated world) talks to it
 * with DOM events carrying JSON strings:
 *
 *   panel  -> "lantern:req" {id, cmd, args}
 *   bridge -> "lantern:res" {id, ok, result | error}
 *   bridge -> "lantern:changed" {}   (navigation or selection changed)
 */
(() => {
  "use strict";
  if (window.__lanternBridge) return;
  window.__lanternBridge = true;

  function owlRoot() {
    const dbg = window.odoo && window.odoo.__WOWL_DEBUG__;
    return dbg && dbg.root;
  }

  function children(node) {
    const ch = node && node.children;
    if (!ch) return [];
    return ch instanceof Map ? [...ch.values()] : Object.values(ch);
  }

  function* walk() {
    const root = owlRoot();
    if (!root || !root.__owl__) return;
    const queue = [root.__owl__];
    const seen = new Set();
    while (queue.length) {
      const node = queue.shift();
      if (!node || seen.has(node)) continue;
      seen.add(node);
      yield node;
      queue.push(...children(node));
    }
  }

  function services() {
    const root = owlRoot();
    return (root && root.env && root.env.services) || {};
  }

  function mainSearchModel() {
    for (const node of walk()) {
      const env = node.component && node.component.env;
      if (env && env.searchModel && !env.inDialog && env.searchModel.resModel && env.config) return env.searchModel;
    }
    return null;
  }

  function mainModel() {
    for (const node of walk()) {
      const c = node.component;
      if (!c || !c.env || c.env.inDialog) continue;
      if (c.model && c.model.root && (c.model.root.resModel || c.model.root.resId !== undefined) && c.props && c.props.resModel) return { comp: c, root: c.model.root };
    }
    return null;
  }

  function safeDomain(sm) {
    try {
      const d = sm.domain;
      return Array.isArray(d) ? JSON.parse(JSON.stringify(d)) : null;
    } catch {
      return null;
    }
  }

  function urlContext() {
    const u = new URL(location.href);
    const hash = new URLSearchParams(u.hash.replace(/^#/, ""));
    if (hash.get("model")) return { resModel: hash.get("model"), resId: Number(hash.get("id")) || null, viewType: hash.get("view_type") || null };
    // /odoo/<action>/<id> or /odoo/<model>/<id> (17.2+)
    const parts = u.pathname.split("/").filter(Boolean);
    if (parts[0] === "odoo") {
      const last = parts[parts.length - 1];
      const prev = parts[parts.length - 2];
      if (/^\d+$/.test(last) && prev && prev.includes(".")) return { resModel: prev, resId: Number(last), viewType: "form" };
      if (/^\d+$/.test(last)) return { resModel: null, resId: Number(last), viewType: "form" };
    }
    return { resModel: null, resId: null, viewType: null };
  }

  function context() {
    const out = { resModel: null, resId: null, viewType: null, domain: null, context: {}, selection: null, actionName: null, odoo: !!window.odoo, version: null };
    try {
      const info = window.odoo && window.odoo.info;
      out.version = info && (info.server_version || info.server_version_info && info.server_version_info.join("."));
    } catch {
      /* ignore */
    }
    try {
      const action = services().action;
      const ctrl = action && action.currentController;
      if (ctrl) {
        out.resModel = (ctrl.props && ctrl.props.resModel) || (ctrl.action && ctrl.action.res_model) || null;
        out.resId = (ctrl.props && ctrl.props.resId) || null;
        out.viewType = (ctrl.view && ctrl.view.type) || null;
        out.actionName = (ctrl.action && (ctrl.displayName || ctrl.action.name)) || null;
        out.context = JSON.parse(JSON.stringify((ctrl.action && ctrl.action.context) || {}));
        out.actionId = (ctrl.action && ctrl.action.id) || null;
      }
    } catch {
      /* ignore */
    }
    const sm = mainSearchModel();
    if (sm) {
      out.resModel = out.resModel || sm.resModel;
      out.domain = safeDomain(sm);
    }
    const m = mainModel();
    if (m) {
      const root = m.root;
      if (root.resId) out.resId = root.resId;
      if (Array.isArray(root.selection)) {
        out.selection = {
          ids: root.selection.map((r) => r.resId).filter(Boolean),
          domainSelected: !!root.isDomainSelected,
          total: root.count || (root.records ? root.records.length : 0),
        };
      }
    }
    if (!out.resModel) Object.assign(out, Object.fromEntries(Object.entries(urlContext()).filter(([, v]) => v !== null)));
    return out;
  }

  async function applyDomain({ domain, description }) {
    const sm = mainSearchModel();
    if (!sm) throw new Error("No search bar on this page. Open a list view first.");
    if (typeof sm.splitAndAddDomain === "function") {
      sm.splitAndAddDomain(domain, description);
      return true;
    }
    if (typeof sm.createNewFilters === "function") {
      sm.createNewFilters([{ description: description || "Lantern filter", domain, type: "filter" }]);
      return true;
    }
    throw new Error("This Odoo version's search can't be driven from Lantern.");
  }

  async function openRecords({ model, domain = null, ids = null, name = "Records", viewType = "list", context: ctx = {} }) {
    const action = services().action;
    if (!action) {
      location.href = `/odoo/action-?model=${model}`;
      return false;
    }
    const dom = ids ? [["id", "in", ids]] : domain || [];
    const views = ids && ids.length === 1 && viewType === "form" ? [[false, "form"]] : [[false, "list"], [false, "form"]];
    await action.doAction({
      type: "ir.actions.act_window",
      name,
      res_model: model,
      domain: dom,
      res_id: ids && ids.length === 1 && viewType === "form" ? ids[0] : undefined,
      views,
      target: "current",
      context: { active_test: false, ...ctx },
    });
    return true;
  }

  async function reload() {
    const m = mainModel();
    if (m && m.comp && m.comp.model && typeof m.comp.model.load === "function") {
      await m.comp.model.load();
      return true;
    }
    const action = services().action;
    if (action && typeof action.switchView === "function" && action.currentController) {
      const ctrl = action.currentController;
      await action.switchView(ctrl.view.type, { resId: ctrl.props.resId });
      return true;
    }
    location.reload();
    return true;
  }

  const handlers = { context, applyDomain, openRecords, reload };

  document.addEventListener("lantern:req", async (ev) => {
    let msg;
    try {
      msg = JSON.parse(ev.detail);
    } catch {
      return;
    }
    const reply = (payload) => document.dispatchEvent(new CustomEvent("lantern:res", { detail: JSON.stringify({ id: msg.id, ...payload }) }));
    const fn = handlers[msg.cmd];
    if (!fn) return reply({ ok: false, error: `Unknown command ${msg.cmd}` });
    try {
      reply({ ok: true, result: await fn(msg.args || {}) });
    } catch (e) {
      reply({ ok: false, error: String((e && e.message) || e) });
    }
  });

  // tell the panel when the user navigates or the selection changes
  let last = "";
  setInterval(() => {
    let sig;
    try {
      const c = context();
      sig = JSON.stringify([c.resModel, c.resId, c.viewType, c.selection && c.selection.ids.length, c.selection && c.selection.domainSelected, location.href]);
    } catch {
      return;
    }
    if (sig !== last) {
      last = sig;
      document.dispatchEvent(new CustomEvent("lantern:changed", { detail: "{}" }));
    }
  }, 700);
})();
