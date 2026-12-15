/* Database Diff UI: take/import/export snapshots and compare them (or against live). */
(() => {
  "use strict";
  const NS = globalThis.Lantern;
  const { h, clear, button, badge, callout } = NS.ui;
  const LIVE = "__live__";

  async function render(el, app) {
    const store = app.globalStore;
    const state = { a: null, b: LIVE, filter: "", onlyDiff: true, cmp: null };
    const snapBox = h("div");
    const cmpBox = h("div");
    const out = h("div");
    el.append(
      callout("info", "Snapshots record this database's configuration (modules, settings, custom fields, views, automations, access rules, users' groups, mail servers, taxes…). They stay in your browser and work across tabs: snapshot production, open staging, compare. Secrets are fingerprinted, never stored."),
      snapBox,
      cmpBox,
      out,
    );

    async function index() {
      return (await store.get("snapshots.index", [])) || [];
    }

    async function drawSnaps() {
      clear(snapBox);
      const list = await index();
      const label = NS.ui.input(`${app.client.db} ${NS.domain.isoDate(new Date())}`, null, { placeholder: "Label" });
      const sectionChecks = {};
      const sectionsBox = h(
        "div",
        { class: "grid2", style: { gap: "4px 10px" } },
        NS.diff.sectionsFor(app.client.version).map((s) => {
          sectionChecks[s.id] = true;
          return NS.ui.checkbox(s.label, true, (v) => (sectionChecks[s.id] = v));
        }),
      );
      const prog = NS.ui.progress();
      const take = async () => {
        const sections = Object.keys(sectionChecks).filter((k) => sectionChecks[k]);
        try {
          const snap = await NS.diff.take(app.client, { sections, label: label.value, onProgress: (d, t, txt) => prog.set(d, t, txt) });
          prog.hide();
          const id = await save(snap);
          // the natural next step: compare what just got recorded with the database as it changes
          state.a = id;
          state.b = LIVE;
          app.toast(`Snapshot "${snap.label}" saved.`);
          drawSnaps();
        } catch (e) {
          prog.hide();
          app.error(e);
        }
      };
      snapBox.append(
        NS.ui.card(
          "Snapshots",
          h(
            "div",
            { class: "stack" },
            list.length
              ? NS.ui.table(
                  [
                    { label: "Snapshot", render: (s) => h("div", h("div", { style: { fontWeight: 600 } }, s.label), h("div", { class: "muted small" }, `${s.db} · ${s.origin.replace(/^https?:\/\//, "")} · Odoo ${s.version || "?"}`)) },
                    { label: "Taken", render: (s) => NS.ui.fmtDate(s.takenAt) },
                    {
                      label: "",
                      render: (s) =>
                        h(
                          "span",
                          { class: "row nowrap" },
                          button("", { small: true, variant: "ghost", icon: "download", ariaLabel: "Export", title: "Export as a file", onClick: () => exportSnap(s.id) }),
                          button("", { small: true, variant: "ghost", icon: "trash", ariaLabel: "Delete", title: "Delete", onClick: () => remove(s.id) }),
                        ),
                    },
                  ],
                  list,
                  { limit: 20 },
                )
              : h("p", { class: "muted" }, "No snapshot yet."),
            NS.ui.details("Take a snapshot of this database", h("div", { class: "stack" }, NS.ui.field("Label", label), NS.ui.field("What to include", sectionsBox), prog.el, h("div", { class: "row" }, h("span", { class: "grow" }), button("Take snapshot", { variant: "primary", icon: "camera", onClick: take }))), !list.length),
            h("div", { class: "row" }, button("Import a snapshot file", { small: true, icon: "upload", onClick: importSnap })),
          ),
        ),
      );
      drawCompare(list);
    }

    async function save(snap) {
      const id = NS.uid();
      await store.set(`snapshot.${id}`, snap);
      const list = await index();
      list.unshift({ id, label: snap.label, db: snap.db, origin: snap.origin, version: snap.version, takenAt: snap.takenAt });
      await store.set("snapshots.index", list);
      return id;
    }

    async function remove(id) {
      if (!(await app.confirm({ title: "Delete this snapshot?", body: "It's only removed from this browser.", confirmLabel: "Delete", danger: true }))) return;
      await store.remove(`snapshot.${id}`);
      await store.set("snapshots.index", (await index()).filter((s) => s.id !== id));
      drawSnaps();
    }

    async function exportSnap(id) {
      const s = await store.get(`snapshot.${id}`);
      NS.ui.download(JSON.stringify(s), `lantern-snapshot-${(s.label || s.db).replace(/[^\w.-]+/g, "_")}.json`, "application/json");
    }

    async function importSnap() {
      const f = await NS.ui.pickFile(".json,application/json");
      if (!f) return;
      try {
        const snap = JSON.parse(await f.text());
        if (snap.format !== "lantern-snapshot/1") throw new Error("This isn't a Lantern snapshot file.");
        await save(snap);
        app.toast(`Imported "${snap.label}".`);
        drawSnaps();
      } catch (e) {
        app.error(e);
      }
    }

    function drawCompare(list) {
      clear(cmpBox);
      const opts = [[LIVE, `This database now (${app.client.db})`], ...list.map((s) => [s.id, `${s.label}, ${NS.ui.fmtDate(s.takenAt)}`])];
      if (!state.a || !opts.some((o) => o[0] === state.a) || (state.a === LIVE && state.b === LIVE && list[0])) state.a = list[0] ? list[0].id : LIVE;
      if (!opts.some((o) => o[0] === state.b)) state.b = LIVE;
      cmpBox.append(
        NS.ui.card(
          "Compare",
          h(
            "div",
            { class: "stack" },
            h("div", { class: "grid2" }, NS.ui.field("A (reference, e.g. production)", NS.ui.select(opts, state.a, (v) => (state.a = v))), NS.ui.field("B (to check, e.g. staging)", NS.ui.select(opts, state.b, (v) => (state.b = v)))),
            h("div", { class: "row" }, h("span", { class: "grow" }), button("Compare", { variant: "primary", icon: "diff", onClick: compare })),
          ),
        ),
      );
    }

    async function load(id, prog) {
      if (id === LIVE) return NS.diff.take(app.client, { label: `${app.client.db} (live)`, onProgress: (d, t, txt) => prog.set(d, t, `Reading live: ${txt}`) });
      return store.get(`snapshot.${id}`);
    }

    async function compare() {
      clear(out);
      if (state.a === state.b) return out.append(callout("warn", "Pick two different sides."));
      const prog = NS.ui.progress();
      out.append(prog.el);
      try {
        const a = await load(state.a, prog);
        const b = await load(state.b, prog);
        state.cmp = NS.diff.compare(a, b);
        prog.hide();
        drawResult();
      } catch (e) {
        prog.hide();
        out.append(callout("deny", e.message));
      }
    }

    function drawResult() {
      clear(out);
      const c = state.cmp;
      out.append(
        h(
          "div",
          { class: "grid3", style: { margin: "12px 0" } },
          h("div", { class: "stat" }, h("div", { class: "n" }, c.totals.removed.toLocaleString()), h("div", { class: "l" }, `only in A`)),
          h("div", { class: "stat" }, h("div", { class: "n" }, c.totals.added.toLocaleString()), h("div", { class: "l" }, `only in B`)),
          h("div", { class: "stat" }, h("div", { class: "n" }, c.totals.changed.toLocaleString()), h("div", { class: "l" }, "changed")),
        ),
        h("p", { class: "muted small" }, `A: ${c.a.label} (Odoo ${c.a.version || "?"}, ${NS.ui.fmtDate(c.a.takenAt)}) · B: ${c.b.label} (Odoo ${c.b.version || "?"}, ${NS.ui.fmtDate(c.b.takenAt)})`),
      );
      const list = h("div");
      out.append(
        h(
          "div",
          { class: "row", style: { margin: "8px 0" } },
          NS.ui.input(state.filter, (v) => ((state.filter = NS.text.norm(v)), drawSections()), { placeholder: "Filter (record, field, value)…", style: { flex: "1" } }),
          NS.ui.checkbox("Only differences", state.onlyDiff, (v) => ((state.onlyDiff = v), drawSections())),
          button("Excel report", { small: true, icon: "download", onClick: exportReport }),
        ),
        list,
      );
      function match(item) {
        if (!state.filter) return true;
        return NS.text.norm(`${item.title} ${item.key} ${JSON.stringify(item.changes || item.row || "")}`).includes(state.filter);
      }
      function drawSections() {
        clear(list);
        for (const s of c.sections) {
          const added = s.added.filter(match);
          const removed = s.removed.filter(match);
          const changed = s.changed.filter(match);
          const n = added.length + removed.length + changed.length;
          if (state.onlyDiff && !n && !(s.unavailableA || s.unavailableB)) continue;
          const summary = h(
            "span",
            { class: "row nowrap grow" },
            h("span", { class: "grow" }, s.label),
            removed.length ? badge(`${removed.length} only in A`, "bad") : null,
            added.length ? badge(`${added.length} only in B`, "ok") : null,
            changed.length ? badge(`${changed.length} changed`, "warn") : null,
            s.unavailableA && !s.unavailableB ? badge(`A: ${s.unavailableA}`, "neutral") : null,
            s.unavailableB && !s.unavailableA ? badge(`B: ${s.unavailableB}`, "neutral") : null,
            !n && !s.unavailableA && !s.unavailableB ? badge("same", "neutral") : null,
          );
          const body = h("div");
          const det = NS.ui.details(summary, body, false);
          det.addEventListener("toggle", () => {
            if (det.open && !body.firstChild) fillSection(body, s, added, removed, changed);
          });
          list.append(det);
        }
        if (!list.firstChild) list.append(callout("ok", "No difference."));
      }
      drawSections();
    }

    function fmt(v) {
      if (v === undefined || v === null || v === false) return h("span", { class: "muted" }, "empty");
      if (Array.isArray(v)) return v.join(", ") || h("span", { class: "muted" }, "(none)");
      if (typeof v === "object") return JSON.stringify(v);
      return String(v);
    }

    function fillSection(body, s, added, removed, changed) {
      const item = (cls, label, title, extra = null) => h("div", { style: { padding: "5px 0", borderBottom: "1px solid var(--line)" } }, h("div", { class: "row nowrap" }, badge(label, cls), h("span", { class: "grow" }, title)), extra);
      for (const r of removed.slice(0, 300)) body.append(item("bad", "only A", r.title));
      for (const r of added.slice(0, 300)) body.append(item("ok", "only B", r.title));
      for (const r of changed.slice(0, 300)) {
        const det = h(
          "div",
          { class: "stack", style: { gap: "6px", marginTop: "6px" } },
          r.changes.map((ch) => {
            if (ch.long) {
              const lines = NS.diff.lineDiff(ch.a, ch.b);
              return h("div", h("div", { class: "muted small" }, ch.field), h("div", { class: "code", style: { border: "1px solid var(--line)", borderRadius: "8px", maxHeight: "40vh", overflow: "auto" } }, lines.map((l) => h("div", { class: ["diffline", l.type] }, l.type === "gap" ? "⋯" : `${l.type === "add" ? "+ " : l.type === "del" ? "- " : "  "}${l.text}`))));
            }
            return h("div", { class: "kv" }, h("span", ch.field), h("span", h("span", { class: "before" }, fmt(ch.a)), "  →  ", h("span", { class: "after" }, fmt(ch.b))));
          }),
        );
        body.append(item("warn", "changed", h("span", r.title, h("span", { class: "muted small" }, `  ${r.changes.map((c) => c.field).join(", ")}`)), NS.ui.details("Details", det)));
      }
      const more = removed.length + added.length + changed.length - Math.min(300, removed.length) - Math.min(300, added.length) - Math.min(300, changed.length);
      if (more > 0) body.append(h("p", { class: "muted small" }, `${more} more: filter, or use the Excel report.`));
    }

    async function exportReport() {
      const bytes = await NS.xlsx.write(NS.diff.toSheets(state.cmp));
      NS.ui.download(bytes, `Diff ${state.cmp.a.label} vs ${state.cmp.b.label}.xlsx`.replace(/[\\/:*?"<>|]+/g, "_"), NS.ui.XLSX_MIME);
    }

    await drawSnaps();
  }

  (NS.features = NS.features || []).push({ id: "diff", label: "Database Diff", icon: "diff", order: 40, render, separatorAfter: true });
})();
