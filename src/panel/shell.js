/* Lantern panel shell: host element + closed shadow root, navigation, page context,
 * toasts, confirmations, settings. Features register themselves in Lantern.features.
 */
(() => {
  "use strict";
  const NS = globalThis.Lantern;
  if (window.__lantern) {
    window.__lantern.toggle();
    return;
  }
  const { h, clear, icon, button } = NS.ui;

  const host = document.createElement("lantern-panel");
  host.style.all = "initial";
  document.documentElement.append(host);
  // closed in normal use; e2e tests set data-lantern-test on <html> so Playwright can reach it
  // Closed, so the page can't read the panel (it shows snapshots of other databases too). Only the
  // end-to-end test build, the one with host permissions, opens it, and only when the test asks.
  const testBuild = !!(chrome.runtime.getManifest().host_permissions || []).length;
  const shadow = host.attachShadow({ mode: testBuild && document.documentElement.dataset.lanternTest === "1" ? "open" : "closed" });
  const style = document.createElement("style");
  style.textContent = NS.css;
  shadow.append(style);
  const root = h("div", { class: "root" });
  shadow.append(root);

  /* ---------- bridge to the page world ---------- */
  let reqSeq = 0;
  const pending = new Map();
  document.addEventListener("lantern:res", (ev) => {
    let msg;
    try {
      msg = JSON.parse(ev.detail);
    } catch {
      return;
    }
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    msg.ok ? p.resolve(msg.result) : p.reject(new Error(msg.error));
  });
  function bridge(cmd, args = {}) {
    return new Promise((resolve, reject) => {
      const id = ++reqSeq;
      pending.set(id, { resolve, reject });
      document.dispatchEvent(new CustomEvent("lantern:req", { detail: JSON.stringify({ id, cmd, args }) }));
      setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          reject(new Error("The page didn't answer (is this an Odoo page?)."));
        }
      }, 8000);
    });
  }

  /* ---------- app ---------- */
  const client = NS.rpc.createClient();
  const app = {
    client,
    schemaApi: NS.schema.createClient(client),
    bridge,
    ctx: {},
    store: null,
    globalStore: NS.store.global,
    journal: null,
    settings: { theme: "auto", width: 560, confirmWrites: true },
    features: (NS.features || []).slice().sort((a, b) => a.order - b.order),
    listeners: new Set(),
  };
  NS.app = app;

  const toasts = h("div", { class: "toasts", "aria-live": "polite" });
  app.toast = (text, { kind = "info", action = null, timeout = 5000 } = {}) => {
    const el = h("div", { class: ["toast", kind === "bad" && "bad"], role: kind === "bad" ? "alert" : "status" }, h("div", { class: "grow" }, text), action ? button(action.label, { small: true, onClick: () => (action.fn(), el.remove()) }) : null, button("", { variant: "ghost", icon: "close", small: true, ariaLabel: "Dismiss", onClick: () => el.remove() }));
    toasts.append(el);
    if (timeout) setTimeout(() => el.remove(), timeout + (action ? 5000 : 0));
  };

  app.confirm = ({ title, body, confirmLabel = "Continue", danger = false, cancelLabel = "Cancel" }) =>
    new Promise((resolve) => {
      const back = h(
        "div",
        { class: "modal-back", role: "dialog", "aria-modal": "true" },
        h(
          "div",
          { class: "modal" },
          h("h3", title),
          typeof body === "string" ? h("p", body) : body,
          h(
            "div",
            { class: "actions" },
            button(cancelLabel, { onClick: () => done(false) }),
            button(confirmLabel, { variant: danger ? "danger" : "primary", onClick: () => done(true) }),
          ),
        ),
      );
      function done(v) {
        back.remove();
        resolve(v);
      }
      back.addEventListener("keydown", (e) => e.key === "Escape" && done(false));
      panelMain.append(back);
      back.querySelector(".btn-primary, .btn-danger").focus();
    });

  app.error = (e, prefix = "") => {
    const msg = (e && (e.title && e.title !== e.message ? `${e.title}: ${e.message}` : e.message)) || String(e);
    app.toast(prefix + msg, { kind: "bad", timeout: 9000 });
  };

  app.onContext = (fn) => {
    app.listeners.add(fn);
    return () => app.listeners.delete(fn);
  };

  app.model = () => app.ctx.resModel || null;

  /** Records the user is looking at: selection, else the current search, else the record. */
  app.scope = () => {
    const c = app.ctx;
    if (!c.resModel) return null;
    if (c.selection && c.selection.ids.length && !c.selection.domainSelected) return { model: c.resModel, ids: c.selection.ids, label: `${c.selection.ids.length} selected` };
    if (c.viewType === "form" && c.resId) return { model: c.resModel, ids: [c.resId], label: "this record" };
    return { model: c.resModel, domain: c.domain || [], label: c.selection && c.selection.domainSelected ? "all matching records" : "the current search" };
  };

  app.open = (model, { ids = null, domain = null, name = null, form = false } = {}) =>
    bridge("openRecords", { model, ids, domain, name: name || "Lantern", viewType: form ? "form" : "list" }).catch((e) => app.error(e));

  /* ---------- layout ---------- */
  const title = h("h2", "Lantern");
  const ctxBox = h("div", { class: "ctx" });
  const body = h("div", { class: "body", tabindex: "-1" });
  const foot = h("div", { class: "foot" });
  const rail = h("nav", { class: "rail", "aria-label": "Lantern tools" });
  const panelMain = h("div", { class: "main", style: { position: "relative" } }, h("div", { class: "top" }, title, ctxBox, button("", { variant: "ghost", icon: "min", ariaLabel: "Collapse (Esc)", title: "Collapse (Esc)", onClick: () => collapse() }), button("", { variant: "ghost", icon: "close", ariaLabel: "Close Lantern", title: "Close", onClick: () => destroy() })), body, foot);
  const resizer = h("div", { class: "resizer", title: "Drag to resize" });
  const panel = h("aside", { class: "panel", role: "complementary", "aria-label": "Lantern" }, resizer, panelMain, rail);
  panel.style.flexDirection = "row";
  // rail on the right edge of the panel reads like Odoo's own chatter; keep it on the left
  panel.insertBefore(rail, panelMain);
  const fab = h("button", { class: "fab", hidden: true, title: "Open Lantern (Alt+Shift+L)", "aria-label": "Open Lantern", onClick: () => expand() }, icon("lantern", 22));
  root.append(panel, fab, toasts);

  let current = null;
  let currentId = null;
  let currentParams = {};

  function renderRail() {
    clear(rail);
    rail.append(h("div", { class: "rail-logo", title: "Lantern" }, icon("lantern", 20)));
    for (const f of app.features) {
      if (f.hidden) continue;
      rail.append(
        h(
          "button",
          { class: ["rail-btn", f.id === currentId && "active"], "aria-label": f.label, "aria-current": f.id === currentId ? "page" : null, onClick: () => go(f.id) },
          icon(f.icon, 19),
          h("span", { class: "tip" }, f.label),
        ),
      );
      if (f.separatorAfter) rail.append(h("div", { style: { height: "1px", width: "28px", background: "var(--line)", margin: "6px 0" } }));
    }
    rail.append(h("div", { class: "rail-spacer" }));
    rail.append(h("button", { class: "rail-btn", "aria-label": "Theme", onClick: cycleTheme }, icon("sparkle", 18), h("span", { class: "tip" }, `Theme: ${app.settings.theme}`)));
  }

  function renderCtx() {
    clear(ctxBox);
    const c = app.ctx;
    if (c.resModel) ctxBox.append(h("span", { class: "chip brand", title: `Current model: ${c.resModel}` }, c.resModel));
    if (c.selection && c.selection.ids.length) ctxBox.append(h("span", { class: "chip", title: "Selected in the list" }, `${c.selection.domainSelected ? "All" : c.selection.ids.length} selected`));
    else if (c.viewType === "form" && c.resId) ctxBox.append(h("span", { class: "chip" }, `#${c.resId}`));
  }

  async function go(id, params = {}) {
    const f = app.features.find((x) => x.id === id) || app.features[0];
    if (current && current.destroy) {
      try {
        current.destroy();
      } catch {
        /* ignore */
      }
    }
    currentId = f.id;
    currentParams = params;
    title.textContent = f.label;
    renderRail();
    clear(body);
    body.scrollTop = 0;
    try {
      current = (await f.render(body, app, params)) || null;
    } catch (e) {
      body.append(NS.ui.callout("deny", [h("strong", "Something went wrong. "), e.message || String(e)]));
      console.error("[Lantern]", e);
    }
    app.settings.last = f.id;
    saveSettings();
  }
  app.go = go;

  async function refreshContext() {
    try {
      app.ctx = await bridge("context");
    } catch {
      app.ctx = {};
    }
    renderCtx();
    for (const fn of app.listeners) {
      try {
        fn(app.ctx);
      } catch (e) {
        console.error(e);
      }
    }
    if (current && current.onContext) current.onContext(app.ctx);
  }
  let ctxTimer = null;
  document.addEventListener("lantern:changed", () => {
    clearTimeout(ctxTimer);
    ctxTimer = setTimeout(refreshContext, 150);
  });
  app.refreshContext = refreshContext;

  /* ---------- settings, theme, size ---------- */
  async function loadSettings() {
    const s = await NS.store.global.get("settings", {});
    Object.assign(app.settings, s || {});
  }
  function saveSettings() {
    NS.store.global.set("settings", app.settings);
  }
  function applyTheme() {
    const t = app.settings.theme;
    const odooDark = /dark/.test(document.cookie.match(/color_scheme=([^;]+)/)?.[1] || "");
    const dark = t === "dark" || (t === "auto" && (odooDark || matchMedia("(prefers-color-scheme: dark)").matches));
    root.classList.toggle("dark", dark);
  }
  function cycleTheme() {
    app.settings.theme = { auto: "light", light: "dark", dark: "auto" }[app.settings.theme] || "auto";
    applyTheme();
    saveSettings();
    renderRail();
  }
  function applyWidth() {
    panel.style.setProperty("--w", `${Math.max(420, Math.min(app.settings.width || 560, window.innerWidth))}px`);
  }
  resizer.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    resizer.setPointerCapture(e.pointerId);
    const move = (ev) => {
      app.settings.width = Math.round(window.innerWidth - ev.clientX);
      applyWidth();
    };
    const up = () => {
      resizer.removeEventListener("pointermove", move);
      resizer.removeEventListener("pointerup", up);
      saveSettings();
    };
    resizer.addEventListener("pointermove", move);
    resizer.addEventListener("pointerup", up);
  });

  function collapse() {
    panel.hidden = true;
    fab.hidden = false;
  }
  function expand() {
    panel.hidden = false;
    fab.hidden = true;
    refreshContext();
  }
  function toggle() {
    if (panel.hidden) expand();
    else collapse();
  }
  function destroy() {
    if (current && current.destroy) current.destroy();
    host.remove();
    delete window.__lantern;
  }
  panel.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !e.defaultPrevented && !shadow.activeElement?.closest?.(".modal-back, .combo")) collapse();
  });

  window.__lantern = { toggle, destroy, app };

  /* ---------- start ---------- */
  (async () => {
    await loadSettings();
    applyTheme();
    applyWidth();
    renderRail();
    body.append(NS.ui.spinner("Connecting to Odoo…"));
    try {
      await client.connect();
    } catch (e) {
      clear(body);
      body.append(NS.ui.empty("Lantern needs an Odoo page", e.message || String(e)));
      return;
    }
    const scope = `${location.origin}|${client.db}`;
    app.store = NS.store.scoped(scope);
    app.journal = NS.journal.createJournal(app.store);
    foot.append(
      h("span", { class: "db", title: `${location.origin} — database ${client.db}` }, `${client.db}`),
      h("span", `Odoo ${client.session.server_version || client.version}`),
      h("span", { class: "grow" }),
      h("span", client.session.username || client.session.name || ""),
      client.isAdmin ? NS.ui.badge("admin", "brand") : null,
    );
    await refreshContext();
    go(app.settings.last && app.features.some((f) => f.id === app.settings.last) ? app.settings.last : "home");
  })();
})();
