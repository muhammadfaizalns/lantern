/* Change Journal: every change Lantern made, with one-click undo and conflict checks. */
(() => {
  "use strict";
  const NS = globalThis.Lantern;
  const { h, clear, button, badge, callout } = NS.ui;

  const KIND = { bulk: ["Bulk edit", "brand"], import: ["Import", "info"], merge: ["Merge", "warn"], fix: ["Fix", "ok"] };

  function kindBadge(e) {
    const [l, k] = KIND[e.kind] || [e.kind, "neutral"];
    return badge(l, k);
  }

  async function render(el, app, params = {}) {
    const list = h("div");
    el.append(h("p", { class: "muted" }, "Kept in this browser for this database. Undo restores the values a change replaced; records someone edited since are left alone unless you force it."), list);

    async function draw() {
      clear(list);
      const entries = await app.journal.list();
      if (!entries.length) {
        list.append(NS.ui.empty("No change yet", "Bulk edits, imports, merges and fixes made with Lantern appear here."));
        return;
      }
      for (const e of entries) list.append(entryView(e, params.focus === e.id));
    }

    function entryView(e, open) {
      const body = h("div", { class: "stack" });
      const status = e.status === "applied" ? badge("Applied", "ok") : e.status === "undone" ? badge("Undone", "neutral") : badge("Partly undone", "warn");
      const det = NS.ui.details(h("span", { class: "row nowrap grow" }, kindBadge(e), h("span", { class: "grow" }, e.title), status), body, open);
      const fill = () => {
        clear(body);
        body.append(h("div", { class: "muted small" }, NS.ui.fmtDate(e.ts)));
        for (const op of e.ops) {
          if (op.type === "write") body.append(h("div", `Changed ${NS.plural(op.changes.length, "record")} of ${op.model} (${Object.keys(op.fields || {}).join(", ")})`));
          if (op.type === "create") body.append(h("div", `Created ${NS.plural(op.ids.length, "record")} of ${op.model}`));
          if (op.type === "archive") body.append(h("div", `Archived ${NS.plural(op.ids.length, "record")} of ${op.model}`));
          if (op.type === "unlinked") body.append(h("div", `Deleted by Odoo's merge: ${op.records.map((r) => r.display_name || r.name || `#${r.id}`).join(", ")} (backup kept)`));
        }
        if (e.errors && e.errors.length) body.append(NS.ui.details(`${e.errors.length} problem(s) when applied`, h("div", { class: "small" }, e.errors.slice(0, 30).map((x) => h("div", `${x.model || ""}${x.id ? ` #${x.id}` : ""}: ${x.message}`)))));
        if (e.undoReport) body.append(callout("info", `Undo: ${e.undoReport.restored} restored, ${e.undoReport.deleted} deleted, ${e.undoReport.unarchived} unarchived, ${e.undoReport.skipped} skipped${e.undoReport.errors.length ? `, ${e.undoReport.errors.length} errors` : ""}.`));
        const actions = h("div", { class: "row" });
        const ids = e.ops.filter((o) => o.model === e.model && (o.changes || o.ids)).flatMap((o) => (o.changes ? o.changes.map((c) => c.id) : o.ids));
        if (ids.length) actions.append(button("Open records", { small: true, icon: "external", onClick: () => app.open(e.model, { ids: [...new Set(ids)], name: e.title }) }));
        const backup = e.ops.find((o) => o.type === "unlinked");
        if (backup) actions.append(button("Download backup", { small: true, icon: "download", onClick: () => NS.ui.download(JSON.stringify(backup.records, null, 2), `lantern-backup-${e.id}.json`, "application/json") }));
        const undoable = e.ops.some((o) => o.type !== "unlinked");
        if (e.status !== "undone" && undoable) actions.append(button("Check & undo", { small: true, variant: "primary", icon: "undo", onClick: () => undo(e, body) }));
        actions.append(h("span", { class: "grow" }), button("", { small: true, variant: "ghost", icon: "trash", ariaLabel: "Forget this entry", title: "Forget this entry (doesn't change Odoo)", onClick: async () => (await app.confirm({ title: "Forget this entry?", body: "It only removes it from the journal; Odoo isn't changed, and you won't be able to undo it any more.", confirmLabel: "Forget", danger: true })) && (await app.journal.remove(e.id), draw()) }));
        body.append(actions);
      };
      fill();
      return det;
    }

    async function undo(e, body) {
      const box = h("div");
      body.append(box);
      box.append(NS.ui.spinner("Checking whether these records changed since…"));
      let check;
      try {
        check = await app.journal.check(app.client, e);
      } catch (err) {
        clear(box);
        box.append(callout("deny", err.message));
        return;
      }
      clear(box);
      const partial = e.ops.some((o) => o.type === "unlinked");
      const bodyEl = h(
        "div",
        h("p", "Lantern will write back the previous values, delete the records this change created and unarchive what it archived."),
        check.conflicts.length ? callout("warn", `${NS.plural(new Set(check.conflicts.map((c) => c.id)).size, "record")} changed since (by someone or something else). They'll be left as they are unless you force it.`) : callout("ok", "Nothing changed since: everything can be restored."),
        check.missing.length ? callout("warn", `${NS.plural(check.missing.length, "record")} no longer exist.`) : null,
        partial ? callout("warn", "Odoo's contact merge deleted records; those can't be recreated (their data is in the backup).") : null,
      );
      const choice = await new Promise((resolve) => {
        box.append(
          bodyEl,
          h(
            "div",
            { class: "row" },
            button("Undo", { variant: "primary", icon: "undo", onClick: () => resolve("safe") }),
            check.conflicts.length ? button("Undo and overwrite newer changes", { variant: "danger", onClick: () => resolve("force") }) : null,
            button("Cancel", { onClick: () => resolve(null) }),
          ),
        );
      });
      if (!choice) {
        clear(box);
        return;
      }
      clear(box);
      const prog = NS.ui.progress();
      box.append(prog.el);
      try {
        const r = await app.journal.undo(app.client, e, { force: choice === "force", onProgress: (d, t) => prog.set(d, t, "Undoing") });
        prog.hide();
        app.toast(`Undone: ${r.restored} restored, ${r.deleted} deleted, ${r.unarchived} unarchived${r.skipped ? `, ${r.skipped} skipped` : ""}.`, { kind: r.errors.length ? "bad" : "info" });
        app.bridge("reload").catch(() => {});
        draw();
      } catch (err) {
        prog.hide();
        box.append(callout("deny", err.message));
      }
    }

    await draw();
  }

  (NS.features = NS.features || []).push({ id: "journal", label: "Change Journal", icon: "history", order: 80, render, kindBadge });
})();
