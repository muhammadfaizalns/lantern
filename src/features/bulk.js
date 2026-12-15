/* Bulk Edit: pick records, describe changes, preview every change, apply, undo. */
(() => {
  "use strict";
  const NS = globalThis.Lantern;
  const { h, clear, button, badge, callout } = NS.ui;
  const MAX = 20000;

  async function render(el, app, params = {}) {
    const state = {
      model: params.model || app.model() || "res.partner",
      scope: params.domain ? "domain" : null,
      domainText: params.domain ? NS.domain.print(params.domain) : "",
      ops: [],
      fields: null,
      plan: null,
      records: null,
    };
    const head = h("div", { class: "stack" });
    const opsBox = h("div");
    const out = h("div");
    el.append(head, opsBox, out);

    async function loadModel() {
      clear(head);
      clear(opsBox);
      clear(out);
      head.append(NS.ui.spinner());
      try {
        state.fields = await app.client.fieldsGet(state.model);
      } catch (e) {
        clear(head);
        head.append(callout("deny", e.message));
        return;
      }
      const canWrite = await app.client.canDo(state.model, "write");
      state.ops = params.field && state.fields[params.field] ? [newOp(params.field)] : [newOp(null)];
      params.field = null;
      drawHead(canWrite);
      drawOps();
    }

    function scopeOptions() {
      const sc = app.scope();
      const opts = [];
      if (sc && sc.model === state.model) {
        if (sc.ids) opts.push(["selection", `Selected records (${sc.ids.length})`]);
        opts.push(["search", "Current search in Odoo"]);
      }
      opts.push(["all", "All records"], ["domain", "Records matching a domain…"]);
      if (!state.scope || !opts.some((o) => o[0] === state.scope)) state.scope = opts[0][0];
      return opts;
    }

    function scopeDomain() {
      const sc = app.scope();
      if (state.scope === "selection" && sc && sc.ids) return [["id", "in", sc.ids]];
      if (state.scope === "search" && sc) return sc.domain || (sc.ids ? [["id", "in", sc.ids]] : []);
      if (state.scope === "domain") return NS.domain.parse(state.domainText, { uid: app.client.uid });
      return [];
    }

    const countEl = h("span", { class: "muted small" });
    let countTimer = null;
    function recount() {
      clearTimeout(countTimer);
      countTimer = setTimeout(async () => {
        try {
          const n = await app.client.searchCount(state.model, scopeDomain());
          countEl.textContent = `${n.toLocaleString()} record${n === 1 ? "" : "s"}`;
          countEl.className = "small";
        } catch (e) {
          countEl.textContent = e.message;
          countEl.className = "bad-text small";
        }
      }, 250);
    }

    function drawHead(canWrite) {
      clear(head);
      const domainBox = NS.ui.textarea(state.domainText, (v) => ((state.domainText = v), recount()), { rows: 3, placeholder: "[('customer_rank', '>', 0), ('country_id.code', '=', 'AU')]", style: { minHeight: "64px" } });
      domainBox.hidden = state.scope !== "domain";
      head.append(
        NS.ui.field("Model", NS.ui.modelPicker(app, state.model, (m) => ((state.model = m), loadModel()))),
        NS.ui.field(
          h("span", "Records ", countEl),
          h("div", { class: "stack", style: { gap: "6px" } }, NS.ui.select(scopeOptions(), state.scope, (v) => ((state.scope = v), (domainBox.hidden = v !== "domain"), recount())), domainBox),
        ),
      );
      if (!canWrite) head.append(callout("deny", "You don't have the right to edit these records."));
      recount();
    }

    function newOp(field) {
      const f = field && state.fields[field];
      const ops = f ? NS.bulk.OPS_BY_TYPE[f.type] || ["set"] : ["set"];
      return { field, op: ops[0], value: undefined, ids: [], labels: {}, onlyEmpty: false };
    }

    function drawOps() {
      clear(opsBox);
      opsBox.append(h("h4", "Changes"));
      state.ops.forEach((op, i) => opsBox.append(opLine(op, i)));
      opsBox.append(
        h(
          "div",
          { class: "row" },
          button("Add a change", { small: true, icon: "plus", onClick: () => (state.ops.push(newOp(null)), drawOps()) }),
          h("span", { class: "grow" }),
          button("Preview changes", { variant: "primary", icon: "play", onClick: preview }),
        ),
      );
    }

    function opLine(op, i) {
      const fields = state.fields;
      const f = op.field && fields[op.field];
      const fieldSel = NS.ui.fieldPicker(fields, op.field, (v) => {
        Object.assign(op, newOp(v));
        drawOps();
      }, { filter: (x, n) => NS.schema.editable(fields, n) && NS.bulk.OPS_BY_TYPE[x.type], placeholder: "Field…" });
      const opSel = f ? NS.ui.select((NS.bulk.OPS_BY_TYPE[f.type] || []).map((o) => [o, NS.bulk.OP_LABELS[o]]), op.op, (v) => ((op.op = v), (op.value = undefined), drawOps())) : NS.ui.select([["", "Pick a field first"]], "", null, { disabled: true });
      const valueEd = f ? valueEditor(op, f) : h("span");
      const extra = h("div", { class: "extra" });
      if (f && !["clear", "toggle", "add", "remove"].includes(op.op)) extra.append(NS.ui.checkbox("Only where empty", op.onlyEmpty, (v) => (op.onlyEmpty = v)));
      if (f && op.op === "replace") {
        extra.append(NS.ui.checkbox("Regular expression", op.regex, (v) => (op.regex = v)), NS.ui.checkbox("Ignore case", op.ignoreCase, (v) => (op.ignoreCase = v)));
      }
      if (f && (op.op === "prefix" || op.op === "suffix")) extra.append(NS.ui.checkbox("Also on empty values", op.includeEmpty, (v) => (op.includeEmpty = v)));
      if (f && f.required && op.op === "clear") extra.append(h("span", { class: "warn-text small" }, "This field is required: Odoo will refuse to clear it."));
      return h(
        "div",
        { class: "opline" },
        fieldSel,
        opSel,
        valueEd,
        button("", { small: true, variant: "ghost", icon: "trash", ariaLabel: "Remove change", onClick: () => (state.ops.splice(i, 1), state.ops.length || state.ops.push(newOp(null)), drawOps()) }),
        extra.childNodes.length ? extra : null,
      );
    }

    function valueEditor(op, f) {
      const set = (v) => (op.value = v);
      switch (op.op) {
        case "clear":
        case "toggle":
        case "trim":
          return h("span", { class: "muted small", style: { alignSelf: "center" } }, "no value needed");
        case "case":
          op.value = op.value || "title";
          return NS.ui.select([["title", "Title Case"], ["upper", "UPPERCASE"], ["lower", "lowercase"], ["sentence", "Sentence case"]], op.value, set);
        case "replace":
          return h("div", { class: "stack", style: { gap: "4px" } }, NS.ui.input(op.find, (v) => (op.find = v), { placeholder: "Find" }), NS.ui.input(op.replace, (v) => (op.replace = v), { placeholder: "Replace with" }));
        case "copy":
          return NS.ui.fieldPicker(state.fields, op.source, (v) => (op.source = v), { filter: (x, n) => n !== op.field && (x.type === f.type || f.type === "char"), placeholder: "Copy from…" });
        case "add":
        case "remove":
        case "multiply":
        case "percent":
        case "round":
        case "shift":
          if (f.type === "many2many") return m2mEditor(op, f);
          return NS.ui.input(op.amount, (v) => (op.amount = v === "" ? undefined : Number(v)), { type: "number", step: "any", placeholder: { add: "Amount", multiply: "Factor", percent: "e.g. 10 or -5", round: "Digits", shift: "Days, e.g. 7 or -30" }[op.op] });
        default:
          break;
      }
      // set
      switch (f.type) {
        case "boolean":
          if (op.value === undefined) op.value = true;
          return NS.ui.select([["1", "Yes"], ["0", "No"]], op.value ? "1" : "0", (v) => (op.value = v === "1"));
        case "selection":
          if (op.value === undefined && f.selection.length) op.value = f.selection[0][0];
          return NS.ui.select(f.selection.map(([k, l]) => [k, l]), op.value, set);
        case "integer":
        case "float":
        case "monetary":
          return NS.ui.input(op.value, (v) => (op.value = v === "" ? false : Number(v)), { type: "number", step: "any" });
        case "date":
          return NS.ui.input(op.value, (v) => (op.value = v || false), { type: "date" });
        case "datetime":
          return NS.ui.input(op.value ? String(op.value).replace(" ", "T").slice(0, 16) : "", (v) => (op.value = v ? v.replace("T", " ") + ":00" : false), { type: "datetime-local" });
        case "many2one":
          return NS.ui.recordPicker(app, f.relation, op.value, (id, it) => {
            op.value = id;
            if (it) op.labels[id] = it.label;
          }, { placeholder: `Search ${f.string}…` });
        case "many2many":
          return m2mEditor(op, f);
        case "text":
        case "html":
          return NS.ui.textarea(op.value, set, { rows: 2, style: { minHeight: "32px" } });
        default:
          return NS.ui.input(op.value, set);
      }
    }

    function m2mEditor(op, f) {
      const chips = h("div", { class: "row", style: { gap: "4px" } });
      function drawChips() {
        clear(chips);
        for (const id of op.ids) chips.append(h("span", { class: "chip" }, op.labels[id] || `#${id}`, button("", { small: true, variant: "ghost", icon: "close", ariaLabel: "Remove", onClick: () => ((op.ids = op.ids.filter((x) => x !== id)), drawChips()) })));
      }
      drawChips();
      const picker = NS.ui.recordPicker(app, f.relation, null, (id, it) => {
        if (!op.ids.includes(id)) op.ids.push(id);
        if (it) op.labels[id] = it.label;
        drawChips();
        picker.setValue(null);
      }, { placeholder: `Add ${f.string}…` });
      return h("div", { class: "stack", style: { gap: "4px" } }, picker, chips);
    }

    async function preview() {
      clear(out);
      const ops = state.ops.filter((o) => o.field && o.op);
      if (!ops.length) return out.append(callout("warn", "Choose a field and what to do with it."));
      for (const o of ops) {
        if (o.op === "copy" && !o.source) return out.append(callout("warn", `Pick the field to copy into ${state.fields[o.field].string}.`));
        if (o.op === "replace" && !o.find) return out.append(callout("warn", "Type the text to find."));
        if (["add", "multiply", "percent", "shift", "round"].includes(o.op) && state.fields[o.field].type !== "many2many" && (o.amount === undefined || Number.isNaN(o.amount))) return out.append(callout("warn", `Enter a number for "${NS.bulk.OP_LABELS[o.op]}".`));
      }
      let domain;
      try {
        domain = scopeDomain();
      } catch (e) {
        return out.append(callout("deny", `Domain: ${e.message}`));
      }
      const prog = NS.ui.progress();
      out.append(prog.el);
      try {
        const need = [...new Set(["display_name", ...ops.map((o) => o.field), ...ops.filter((o) => o.source).map((o) => o.source)])];
        const { records, total, truncated } = await app.client.searchReadAll(state.model, domain, need, { max: MAX, onProgress: (n, c) => prog.set(n, c, "Reading records") });
        const plan = NS.bulk.plan(records, state.fields, ops);
        state.plan = plan;
        state.records = new Map(records.map((r) => [r.id, r]));
        state.opsUsed = ops;
        prog.hide();
        await drawPreview(plan, records.length, total, truncated);
      } catch (e) {
        prog.hide();
        out.append(callout("deny", e.message));
      }
    }

    async function names(plan) {
      // display names for many2one/many2many ids in the preview
      const byRel = {};
      for (const p of plan.slice(0, 300)) {
        for (const side of [p.before, p.after]) {
          for (const [k, v] of Object.entries(side)) {
            const f = state.fields[k];
            if (!f || !f.relation) continue;
            byRel[f.relation] = byRel[f.relation] || new Set();
            const ids = f.type === "many2many" ? (Array.isArray(v) && Array.isArray(v[0]) ? v[0][2] : []) : v ? [v] : [];
            ids.forEach((id) => byRel[f.relation].add(id));
          }
        }
      }
      const out = {};
      for (const [rel, ids] of Object.entries(byRel)) {
        out[rel] = {};
        const list = [...ids].slice(0, 2000);
        if (list.length) for (const r of await app.client.read(rel, list, ["display_name"]).catch(() => [])) out[rel][r.id] = r.display_name;
      }
      return out;
    }

    function show(f, v, nm) {
      if (f.type === "many2many") {
        const ids = Array.isArray(v) && Array.isArray(v[0]) ? v[0][2] : [];
        return ids.map((id) => (nm[f.relation] || {})[id] || `#${id}`).join(", ") || "empty";
      }
      if (f.type === "many2one") return v ? (nm[f.relation] || {})[v] || `#${v}` : "empty";
      const s = NS.schema.display(f, v);
      return s === "" ? "empty" : s;
    }

    async function drawPreview(plan, read, total, truncated) {
      clear(out);
      const nm = await names(plan);
      const unchanged = read - plan.length;
      out.append(
        h("h4", "Preview"),
        h(
          "div",
          { class: "grid3" },
          h("div", { class: "stat" }, h("div", { class: "n" }, plan.length.toLocaleString()), h("div", { class: "l" }, "records will change")),
          h("div", { class: "stat" }, h("div", { class: "n" }, unchanged.toLocaleString()), h("div", { class: "l" }, "already right / skipped")),
          h("div", { class: "stat" }, h("div", { class: "n" }, plan.reduce((s, p) => s + Object.keys(p.after).length, 0).toLocaleString()), h("div", { class: "l" }, "field changes")),
        ),
      );
      if (truncated) out.append(callout("warn", `Only the first ${MAX.toLocaleString()} of ${total.toLocaleString()} records are included. Run it again after this batch for the rest.`));
      if (!plan.length) {
        out.append(callout("ok", "Nothing to change: every record already has these values."));
        return;
      }
      const rows = [];
      for (const p of plan) for (const k of Object.keys(p.after)) rows.push({ id: p.id, field: k, before: p.before[k], after: p.after[k] });
      out.append(
        NS.ui.table(
          [
            { label: "Record", render: (r) => h("button", { class: "link", onClick: () => app.open(state.model, { ids: [r.id], form: true }) }, (state.records.get(r.id) || {}).display_name || `#${r.id}`) },
            { label: "Field", render: (r) => state.fields[r.field].string },
            { label: "Before", render: (r) => h("span", { class: "before" }, show(state.fields[r.field], r.before, nm)) },
            { label: "After", render: (r) => h("span", { class: "after" }, show(state.fields[r.field], r.after, nm)) },
          ],
          rows,
          { limit: 100 },
        ),
        h(
          "div",
          { class: "row", style: { marginTop: "10px" } },
          button("Download preview", { small: true, icon: "download", onClick: () => exportPreview(rows, nm) }),
          h("span", { class: "grow" }),
          button(`Apply to ${NS.plural(plan.length, "record")}`, { variant: "primary", icon: "check", onClick: () => applyPlan(plan) }),
        ),
      );
    }

    async function exportPreview(rows, nm) {
      const data = [["ID", "Record", "Field", "Before", "After"], ...rows.map((r) => [r.id, (state.records.get(r.id) || {}).display_name, state.fields[r.field].string, show(state.fields[r.field], r.before, nm), show(state.fields[r.field], r.after, nm)])];
      NS.ui.download(await NS.xlsx.write([{ name: "Preview", rows: data }]), `Bulk edit preview ${state.model}.xlsx`, NS.ui.XLSX_MIME);
    }

    async function applyPlan(plan) {
      const ok = await app.confirm({
        title: `Change ${NS.plural(plan.length, "record")}?`,
        body: h("div", h("p", `Database `, h("strong", app.client.db), `, model `, h("strong", state.model), "."), h("p", { class: "muted" }, "Every change is recorded in the journal, so you can undo it later.")),
        confirmLabel: "Apply changes",
      });
      if (!ok) return;
      clear(out);
      const prog = NS.ui.progress();
      const stop = new AbortController();
      out.append(prog.el, button("Stop", { small: true, icon: "stop", onClick: () => stop.abort() }));
      const res = await NS.bulk.apply(app.client, state.model, plan, { onProgress: (d, t) => prog.set(d, t, "Writing"), signal: stop.signal });
      prog.hide();
      clear(out);
      const fieldsMeta = {};
      for (const o of state.opsUsed) fieldsMeta[o.field] = { type: state.fields[o.field].type, relation: state.fields[o.field].relation };
      const label = state.opsUsed.map((o) => `${state.fields[o.field].string}: ${NS.bulk.OP_LABELS[o.op].toLowerCase()}`).join(", ");
      let entry = null;
      if (res.done.length) entry = await app.journal.add({ kind: "bulk", title: `${label} on ${res.done.length} ${state.model}`, model: state.model, count: res.done.length, ops: [{ type: "write", model: state.model, fields: fieldsMeta, changes: res.done }], errors: res.errors });
      out.append(callout(res.errors.length ? "warn" : "ok", h("div", h("strong", `${res.done.length.toLocaleString()} record${res.done.length === 1 ? "" : "s"} changed.`), res.stopped ? " Stopped before the end." : "", res.errors.length ? ` ${res.errors.length} refused by Odoo:` : "")));
      if (res.errors.length) {
        out.append(NS.ui.table([{ label: "Record", render: (r) => (state.records.get(r.id) || {}).display_name || `#${r.id}` }, { label: "Odoo said", key: "message" }], res.errors, { limit: 30 }));
      }
      out.append(h("div", { class: "row" }, entry ? button("Undo", { icon: "undo", onClick: () => app.go("journal", { focus: entry.id }) }) : null, button("Reload the Odoo view", { icon: "play", onClick: () => app.bridge("reload").catch(() => {}) })));
      app.bridge("reload").catch(() => {});
    }

    await loadModel();
    return { onContext: () => recount() };
  }

  (NS.features = NS.features || []).push({ id: "bulk", label: "Bulk Edit", icon: "bulk", order: 20, render });
})();
