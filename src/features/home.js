/* Home: what you can do with the page you're on, and your recent changes. */
(() => {
  "use strict";
  const NS = globalThis.Lantern;
  const { h, icon, button, badge, empty } = NS.ui;

  const TOOLS = [
    { id: "health", icon: "health", title: "Data Health", text: "Find and merge duplicates, measure completeness, fix bad e-mails, phones and spacing." },
    { id: "bulk", icon: "bulk", title: "Bulk Edit", text: "Change any field on many records with a preview of every change, and undo." },
    { id: "access", icon: "access", title: "Access Inspector", text: "Why can't a user see or edit a record? Rights, record rules and menus, explained." },
    { id: "diff", icon: "diff", title: "Database Diff", text: "Snapshot configuration and compare staging with production, or before/after an upgrade." },
    { id: "find", icon: "find", title: "Find", text: "Visual filters with live counts, and why a record is or isn't in your results." },
    { id: "data", icon: "data", title: "Import & Export", text: "Spreadsheets in and out with smart matching, dry runs, undo, and reports as Excel." },
    { id: "console", icon: "console", title: "ORM Console", text: "Run Odoo calls in Python syntax with your own access rights." },
    { id: "journal", icon: "history", title: "Change Journal", text: "Everything Lantern changed, with one-click undo." },
  ];

  async function render(el, app) {
    const c = app.ctx;
    const model = c.resModel;
    const wrap = h("div", { class: "stack" });
    el.append(wrap);

    if (model) {
      let label = model;
      try {
        const [m] = await app.client.searchRead("ir.model", [["model", "=", model]], ["name"], { limit: 1 });
        if (m) label = m.name;
      } catch {
        /* ignore */
      }
      const scope = app.scope();
      const actions = [
        button(`Find duplicate ${label}`, { icon: "merge", onClick: () => app.go("health", { model, tab: "dupes" }) }),
        button(`Bulk edit ${scope.ids ? scope.label : "these records"}`, { icon: "bulk", onClick: () => app.go("bulk", { model }) }),
        button(c.resId && c.viewType === "form" ? "Who can see this record?" : "Who can access this?", { icon: "access", onClick: () => app.go("access", { model, recordId: c.viewType === "form" ? c.resId : null }) }),
        button("Export to Excel", { icon: "download", onClick: () => app.go("data", { model, tab: "export" }) }),
        button(`Import ${label}`, { icon: "upload", onClick: () => app.go("data", { model, tab: "import" }) }),
        c.resId || (scope.ids && scope.ids.length) ? button("Print a report as Excel", { icon: "file", onClick: () => app.go("data", { model, tab: "report" }) }) : null,
        button("Data quality", { icon: "health", onClick: () => app.go("health", { model, tab: "quality" }) }),
      ];
      wrap.append(NS.ui.card(h("span", { class: "row" }, "On this page ", badge(label, "brand")), h("div", { class: "row" }, actions)));
    } else {
      wrap.append(NS.ui.callout("info", "Open a list or a form in Odoo and Lantern will suggest what to do with it."));
    }

    wrap.append(h("div", { class: "tiles" }, TOOLS.map((t) => h("button", { class: "tile", onClick: () => app.go(t.id, model ? { model } : {}) }, h("span", { class: "t" }, icon(t.icon, 18), t.title), h("span", { class: "d" }, t.text)))));

    const recent = (await app.journal.list()).slice(0, 5);
    const rc = h("div");
    if (!recent.length) rc.append(h("div", { class: "muted" }, "Nothing yet. Changes made with Lantern appear here, ready to undo."));
    for (const e of recent) {
      rc.append(
        h(
          "div",
          { class: "row nowrap", style: { padding: "6px 0", borderBottom: "1px solid var(--line)" } },
          NS.features.find((f) => f.id === "journal").kindBadge(e),
          h("div", { class: "grow" }, h("div", e.title), h("div", { class: "muted small" }, NS.ui.fmtDate(e.ts))),
          e.status === "applied" ? button("Undo", { small: true, icon: "undo", onClick: () => app.go("journal", { focus: e.id }) }) : badge(e.status === "undone" ? "Undone" : "Partly undone", "neutral"),
        ),
      );
    }
    wrap.append(NS.ui.card("Recent changes", rc, button("All", { small: true, variant: "ghost", onClick: () => app.go("journal") })));
    wrap.append(h("p", { class: "muted small" }, "Shortcut: ", h("span", { class: "kbd" }, "Alt"), " + ", h("span", { class: "kbd" }, "Shift"), " + ", h("span", { class: "kbd" }, "L"), " opens and collapses Lantern. Everything runs in your browser with your own Odoo session; nothing is sent anywhere else."));

    return {
      onContext: () => {
        NS.ui.clear(el);
        render(el, app);
      },
    };
  }

  (NS.features = NS.features || []).push({ id: "home", label: "Home", icon: "home", order: 0, render, separatorAfter: true });
})();
