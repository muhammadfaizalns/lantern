/* Find: visual domain builder with live counts, value facets, and "why is this record (not)
 * in my results?". Filters can be pushed into Odoo's own search bar.
 */
(() => {
  "use strict";
  const NS = globalThis.Lantern;
  const { h, clear, button, badge, callout } = NS.ui;
  const D = NS.domain;

  async function render(el, app, params = {}) {
    const state = { model: params.model || app.model() || "res.partner", tree: { type: "and", children: [] }, fields: null, text: "", explainId: null };
    const top = h("div", { class: "stack" });
    const builder = h("div");
    const codeBox = h("div");
    const facetBox = h("div");
    const explainBox = h("div");
    el.append(top, builder, codeBox, facetBox, explainBox);
    const relCache = {};

    async function relFields(model) {
      if (!relCache[model]) relCache[model] = await app.client.fieldsGet(model);
      return relCache[model];
    }

    async function loadModel() {
      clear(top);
      top.append(NS.ui.spinner());
      try {
        state.fields = await relFields(state.model);
      } catch (e) {
        clear(top);
        top.append(callout("deny", e.message));
        return;
      }
      // start from the current Odoo search when on that model
      if (app.ctx.resModel === state.model && app.ctx.domain && app.ctx.domain.length && !state.tree.children.length) {
        try {
          state.tree = D.toTree(app.ctx.domain);
          if (state.tree.type === "leaf" || state.tree.type === "not") state.tree = { type: "and", children: [state.tree] };
        } catch {
          /* keep empty */
        }
      }
      clear(top);
      top.append(NS.ui.field("Model", NS.ui.modelPicker(app, state.model, (m) => ((state.model = m), (state.tree = { type: "and", children: [] }), loadModel()))));
      drawAll();
    }

    /** The tree as an Odoo domain ("between" becomes >= and <=, empty conditions are skipped). */
    function domain() {
      const expand = (n) => {
        if (n.type === "leaf") {
          if (!n.path) return null;
          if (n.op === "between") {
            const leaves = D.leavesFor(n.path, "between", n.value).map(([p, o, v]) => ({ type: "leaf", path: p, op: o, value: v }));
            return leaves.length ? { type: "and", children: leaves } : null;
          }
          return n;
        }
        if (n.type === "not") {
          const c = expand(n.child);
          return c ? { type: "not", child: c } : null;
        }
        return { type: n.type, children: n.children.map(expand).filter(Boolean) };
      };
      return D.fromTree(expand(state.tree));
    }

    function drawAll() {
      drawBuilder();
      drawCode();
      drawFacets();
      drawExplain();
    }

    /* ---------- builder ---------- */
    function drawBuilder() {
      clear(builder);
      builder.append(h("h4", "Conditions"), groupView(state.tree, null));
      refreshCounts();
    }

    const countEls = new Map();
    function groupView(node, parent) {
      const box = h("div", { class: parent ? "tree" : "" });
      box.append(
        h(
          "div",
          { class: "tree-head" },
          NS.ui.segmented(
            [
              ["and", "All of"],
              ["or", "Any of"],
            ],
            node.type,
            (v) => ((node.type = v), drawAll()),
          ),
          h("span", { class: "grow" }),
          button("Condition", { small: true, icon: "plus", onClick: () => (node.children.push({ type: "leaf", path: "", op: "=", value: "" }), drawAll()) }),
          button("Group", { small: true, icon: "plus", onClick: () => (node.children.push({ type: node.type === "and" ? "or" : "and", children: [{ type: "leaf", path: "", op: "=", value: "" }] }), drawAll()) }),
          parent ? button("", { small: true, variant: "ghost", icon: "trash", ariaLabel: "Remove group", onClick: () => (parent.children.splice(parent.children.indexOf(node), 1), drawAll()) }) : null,
        ),
      );
      if (!node.children.length && !parent) box.append(h("p", { class: "muted small" }, "No condition: every record matches. Add one, or click a value below."));
      for (const ch of node.children) {
        if (ch.type === "leaf") box.append(leafView(ch, node));
        else if (ch.type === "not") box.append(h("div", { class: "tree" }, h("div", { class: "muted small" }, "NOT"), ch.child.type === "leaf" ? leafView(ch.child, { children: [] }) : groupView(ch.child, node)));
        else box.append(groupView(ch, node));
      }
      return box;
    }

    function leafView(leaf, parent) {
      const row = h("div", { class: "leaf" });
      const countEl = h("span", { class: "muted small", style: { minWidth: "48px", textAlign: "right" } }, "");
      countEls.set(leaf, countEl);
      (async () => {
        const [head, ...rest] = String(leaf.path).split(".");
        const f = state.fields[head];
        let fieldMeta = f;
        let label = f ? f.string : leaf.path;
        if (f && rest.length && f.relation) {
          try {
            const rf = await relFields(f.relation);
            fieldMeta = rf[rest[0]] || null;
            label = `${f.string} › ${fieldMeta ? fieldMeta.string : rest.join(".")}`;
          } catch {
            fieldMeta = null;
          }
        }
        const fp = NS.ui.combo({
          items: NS.schema.sortedFields(state.fields, (x) => x.searchable !== false).map((n) => ({ value: n, label: state.fields[n].string || n, hint: `${n} · ${state.fields[n].type}` })),
          value: leaf.path,
          placeholder: "Field…",
          allowFree: true,
          onChange: (v) => {
            leaf.path = v;
            const mf = state.fields[v];
            const ops = mf ? D.OPS[mf.type] || ["="] : ["="];
            leaf.op = ops[0] === "between" ? "=" : ops[0];
            leaf.value = mf && mf.type === "boolean" ? true : "";
            drawAll();
          },
        });
        fp.querySelector("input").value = label || "";
        fp.title = leaf.path;
        const sub =
          f && f.relation && f.type === "many2one"
            ? button("", {
                small: true,
                variant: "ghost",
                icon: "chevron",
                ariaLabel: "Field of the related record",
                title: `Use a field of ${f.string}`,
                onClick: async () => {
                  const rf = await relFields(f.relation);
                  const pick = NS.ui.fieldPicker(rf, null, (v) => ((leaf.path = `${head}.${v}`), (leaf.op = "="), (leaf.value = ""), drawAll()), { filter: (x) => x.searchable !== false });
                  row.replaceChild(h("div", { class: "row nowrap" }, pick), row.firstChild);
                  pick.focus();
                },
              })
            : null;
        const type = fieldMeta ? fieldMeta.type : "char";
        const uiOp = toUiOp(leaf);
        const ops = D.OPS[type] || ["=", "!="];
        const opSel = NS.ui.select(ops.map((o) => [o, D.OP_LABELS[o] || o]), uiOp, (v) => {
          const vals = { set: [leaf.path, "!=", false], "not set": [leaf.path, "=", false], "is true": [leaf.path, "=", true], "is false": [leaf.path, "=", false] };
          if (vals[v]) [leaf.path, leaf.op, leaf.value] = vals[v];
          else if (v === "between") {
            leaf.op = "between";
            leaf.value = [null, null];
          } else {
            leaf.op = v;
            if (["in", "not in"].includes(v) && !Array.isArray(leaf.value)) leaf.value = leaf.value === "" || leaf.value === false ? [] : [leaf.value];
            if (!["in", "not in"].includes(v) && Array.isArray(leaf.value)) leaf.value = leaf.value[0] || "";
          }
          drawAll();
        });
        const valEd = valueEditor(leaf, fieldMeta, uiOp);
        clear(row);
        row.append(h("div", { class: "row nowrap" }, h("div", { class: "grow" }, fp), sub), opSel, valEd, countEl, button("", { small: true, variant: "ghost", icon: "trash", ariaLabel: "Remove condition", onClick: () => (parent.children.splice(parent.children.indexOf(leaf), 1), drawAll()) }));
        refreshCounts();
      })();
      return row;
    }

    function toUiOp(leaf) {
      if (leaf.op === "between") return "between";
      if (leaf.op === "!=" && leaf.value === false) return "set";
      if (leaf.op === "=" && leaf.value === false) return "not set";
      if (leaf.op === "=" && leaf.value === true) return "is true";
      return leaf.op;
    }

    function valueEditor(leaf, f, uiOp) {
      if (["set", "not set", "is true", "is false"].includes(uiOp)) return h("span");
      const type = f ? f.type : "char";
      const changed = () => {
        drawCode();
        refreshCounts();
      };
      if (uiOp === "between") {
        const t = type === "date" ? "date" : type === "datetime" ? "datetime-local" : "number";
        const [a, b] = Array.isArray(leaf.value) ? leaf.value : [null, null];
        const conv = (v) => (v === "" ? null : t === "number" ? Number(v) : t === "datetime-local" ? v.replace("T", " ") + ":00" : v);
        const wrap = h("div", { class: "stack", style: { gap: "4px" } }, h("div", { class: "row nowrap" }, NS.ui.input(a, (v) => ((leaf.value = [conv(v), leaf.value[1]]), changed()), { type: t }), NS.ui.input(b, (v) => ((leaf.value = [leaf.value[0], conv(v)]), changed()), { type: t })));
        if (type === "date" || type === "datetime") {
          wrap.append(
            NS.ui.select([["", "Preset…"], ...D.DATE_PRESETS], "", (k) => {
              const r = D.datePreset(k);
              if (r) {
                leaf.value = type === "datetime" ? [`${r[0]} 00:00:00`, `${r[1]} 23:59:59`] : r;
                drawAll();
              }
            }),
          );
        }
        return wrap;
      }
      if (type === "selection") {
        if (["in", "not in"].includes(leaf.op)) return multiSelect(leaf, f.selection, changed);
        return NS.ui.select([["", "—"], ...f.selection], leaf.value, (v) => ((leaf.value = v), changed()));
      }
      if (f && f.relation && ["in", "not in", "=", "!=", "child_of"].includes(leaf.op) && !String(leaf.path).includes(".")) {
        const ids = Array.isArray(leaf.value) ? leaf.value : leaf.value ? [leaf.value] : [];
        const chips = h("div", { class: "row", style: { gap: "4px" } });
        const labels = {};
        async function drawChips() {
          clear(chips);
          const missing = ids.filter((id) => typeof id === "number" && !labels[id]);
          if (missing.length) for (const r of await app.client.read(f.relation, missing, ["display_name"]).catch(() => [])) labels[r.id] = r.display_name;
          for (const id of ids) chips.append(h("span", { class: "chip" }, labels[id] || String(id), button("", { small: true, variant: "ghost", icon: "close", ariaLabel: "Remove", onClick: () => (ids.splice(ids.indexOf(id), 1), commit()) })));
        }
        function commit() {
          leaf.value = ["in", "not in"].includes(leaf.op) ? ids.slice() : ids[0] || false;
          drawChips();
          changed();
        }
        const pick = NS.ui.recordPicker(app, f.relation, null, (id, it) => {
          if (["=", "!=", "child_of"].includes(leaf.op)) ids.length = 0;
          if (!ids.includes(id)) ids.push(id);
          if (it) labels[id] = it.label;
          pick.setValue(null);
          commit();
        });
        drawChips();
        return h("div", { class: "stack", style: { gap: "4px" } }, pick, chips);
      }
      const t = type === "date" ? "date" : type === "datetime" ? "datetime-local" : ["integer", "float", "monetary"].includes(type) ? "number" : "text";
      const shown = t === "datetime-local" && leaf.value ? String(leaf.value).replace(" ", "T").slice(0, 16) : Array.isArray(leaf.value) ? leaf.value.join(", ") : leaf.value;
      return NS.ui.input(shown, (v) => {
        if (["in", "not in"].includes(leaf.op)) leaf.value = v.split(",").map((x) => x.trim()).filter(Boolean).map((x) => (t === "number" ? Number(x) : x));
        else leaf.value = t === "number" ? (v === "" ? false : Number(v)) : t === "datetime-local" ? (v ? v.replace("T", " ") + ":00" : false) : v;
        changed();
      }, { type: t, step: t === "number" ? "any" : null });
    }

    function multiSelect(leaf, options, changed) {
      const vals = new Set(Array.isArray(leaf.value) ? leaf.value : []);
      return h(
        "div",
        { class: "row", style: { gap: "4px" } },
        options.map(([k, l]) =>
          NS.ui.checkbox(l, vals.has(k), (on) => {
            on ? vals.add(k) : vals.delete(k);
            leaf.value = [...vals];
            changed();
          }),
        ),
      );
    }

    /* ---------- counts ---------- */
    const totalEl = h("strong");
    let countTimer = null;
    function refreshCounts() {
      clearTimeout(countTimer);
      countTimer = setTimeout(async () => {
        let dom;
        try {
          dom = domain();
        } catch {
          return;
        }
        app.client
          .searchCount(state.model, dom)
          .then((n) => (totalEl.textContent = n.toLocaleString()))
          .catch((e) => (totalEl.textContent = `error: ${e.message}`));
        for (const [leaf, el] of countEls) {
          if (!el.isConnected || !leaf.path) continue;
          const leaves = D.leavesFor(leaf.path, toUiOp(leaf), leaf.value);
          const d = toUiOp(leaf) === "between" ? leaves : [[leaf.path, leaf.op, leaf.value]];
          if (!d.length) continue;
          app.client
            .searchCount(state.model, d)
            .then((n) => {
              el.textContent = n.toLocaleString();
              el.title = "Records matching this condition alone";
              el.className = "small";
            })
            .catch(() => {
              el.textContent = "!";
              el.title = "Odoo can't evaluate this condition";
              el.className = "bad-text small";
            });
        }
      }, 300);
    }

    /* ---------- code ---------- */
    function drawCode() {
      clear(codeBox);
      let text = "";
      try {
        text = D.print(domain());
      } catch (e) {
        text = `# ${e.message}`;
      }
      const ta = NS.ui.textarea(text, (v) => (state.text = v), { rows: 4, spellcheck: "false", "aria-label": "Domain" });
      const err = h("div", { class: "bad-text small" });
      const applyText = () => {
        try {
          const d = D.parse(ta.value, { uid: app.client.uid });
          state.tree = D.toTree(d);
          if (state.tree.type === "leaf" || state.tree.type === "not") state.tree = { type: "and", children: [state.tree] };
          drawAll();
        } catch (e) {
          err.textContent = e.message + (e.pos !== undefined ? ` (at ${e.pos})` : "");
        }
      };
      codeBox.append(
        h("h4", h("span", { class: "row" }, "Domain ", h("span", { class: "muted small" }, "· ", totalEl, " records"))),
        ta,
        err,
        h(
          "div",
          { class: "row", style: { marginTop: "6px" } },
          button("Update conditions from text", { small: true, onClick: applyText }),
          button("Copy", { small: true, icon: "copy", onClick: async () => (await NS.ui.copy(D.print(domain()))) && app.toast("Domain copied.") }),
          h("span", { class: "grow" }),
          button("Open as a list", { small: true, icon: "external", onClick: () => app.open(state.model, { domain: domain(), name: "Lantern search" }) }),
          app.ctx.resModel === state.model ? button("Add to Odoo search", { small: true, variant: "primary", icon: "filter", onClick: pushToOdoo }) : null,
        ),
      );
      refreshCounts();
    }

    async function pushToOdoo() {
      try {
        await app.bridge("applyDomain", { domain: D.print(domain(), { multiline: false }), description: "Lantern filter" });
        app.toast("Added to the search bar. Remove it there like any filter.");
      } catch (e) {
        app.error(e);
      }
    }

    /* ---------- facets ---------- */
    let facetField = null;
    function drawFacets() {
      clear(facetBox);
      const groupable = (f, n) => f.store !== false && ["selection", "many2one", "boolean", "char"].includes(f.type) && f.groupable !== false && !/^(create_|write_|message_|activity_)/.test(n);
      if (!facetField) facetField = ["state", "stage_id", "country_id", "categ_id", "user_id", "company_id", "type"].find((n) => state.fields[n] && groupable(state.fields[n], n)) || null;
      const list = h("div", { class: "stack", style: { gap: "4px" } });
      facetBox.append(h("h4", "Values"), h("div", { class: "row nowrap" }, h("div", { class: "grow" }, NS.ui.fieldPicker(state.fields, facetField, (v) => ((facetField = v), drawFacets()), { filter: groupable, placeholder: "Count records by…" }))), list);
      if (!facetField) return;
      list.append(NS.ui.spinner());
      app.client
        .readGroup(state.model, domain(), [facetField], { limit: 40, orderby: "__count desc" })
        .then((rows) => {
          clear(list);
          const f = state.fields[facetField];
          const max = Math.max(1, ...rows.map((r) => r.__count));
          rows.sort((a, b) => b.__count - a.__count);
          for (const r of rows.slice(0, 25)) {
            const raw = r[facetField];
            const val = Array.isArray(raw) ? raw[0] : raw;
            const label = Array.isArray(raw) ? raw[1] : f.type === "selection" ? (f.selection.find((s) => s[0] === raw) || [raw, raw])[1] : raw === false ? "Not set" : String(raw);
            list.append(
              h(
                "button",
                { class: "hist-item", style: { border: 0, background: "transparent", width: "100%", font: "inherit", color: "inherit", textAlign: "left" }, onClick: () => (state.tree.children.push({ type: "leaf", path: facetField, op: "=", value: val === undefined ? false : val }), drawAll()) },
                h("span", { class: "grow" }, label),
                h("div", { class: "meter", style: { width: "90px" } }, h("div", { style: { width: `${Math.round((r.__count / max) * 100)}%` } })),
                h("span", { class: "small", style: { minWidth: "48px", textAlign: "right" } }, r.__count.toLocaleString()),
              ),
            );
          }
          if (!rows.length) list.append(h("div", { class: "muted small" }, "No record."));
        })
        .catch((e) => {
          clear(list);
          list.append(h("div", { class: "muted small" }, e.message));
        });
    }

    /* ---------- explain ---------- */
    function drawExplain() {
      clear(explainBox);
      const out = h("div");
      const pick = NS.ui.recordPicker(app, state.model, state.explainId, (id) => ((state.explainId = id), run()), { placeholder: "Pick a record…" });
      explainBox.append(h("h4", "Why is a record in (or out of) these results?"), h("div", { class: "row nowrap" }, h("div", { class: "grow" }, pick), app.ctx.resModel === state.model && app.ctx.resId ? button("This record", { small: true, onClick: () => ((state.explainId = app.ctx.resId), run()) }) : null), out);
      async function run() {
        clear(out);
        if (!state.explainId) return;
        out.append(NS.ui.spinner());
        const id = state.explainId;
        try {
          const leaves = [];
          (function collect(n) {
            if (n.type === "leaf") leaves.push(n);
            else if (n.type === "not") collect(n.child);
            else n.children.forEach(collect);
          })(state.tree);
          const ctxActive = { active_test: false };
          const exists = await app.client.searchCount(state.model, [["id", "=", id]], { context: ctxActive });
          const activeOk = await app.client.searchCount(state.model, [["id", "=", id]]);
          const inAll = await app.client.searchCount(state.model, D.and([["id", "=", id]], domain()));
          const heads = [...new Set(leaves.map((l) => String(l.path).split(".")[0]).filter((p) => state.fields[p]))];
          const [rec] = heads.length ? await app.client.read(state.model, [id], heads, { context: ctxActive }) : [{}];
          const rows = await NS.pool(leaves, 4, async (l) => {
            const d = toUiOp(l) === "between" ? D.leavesFor(l.path, "between", l.value) : [[l.path, l.op, l.value]];
            const ok = await app.client.searchCount(state.model, D.and([["id", "=", id]], d), { context: ctxActive }).catch(() => null);
            const head = String(l.path).split(".")[0];
            return { l, ok, value: rec && head in rec ? NS.schema.display(state.fields[head], rec[head]) : "" };
          });
          clear(out);
          if (!exists) return out.append(callout("deny", "This record doesn't exist or you can't access it (record rules)."));
          out.append(callout(inAll ? "ok" : "deny", inAll ? "It's in the results." : "It's not in the results."));
          if (!activeOk) out.append(callout("warn", "It's archived: Odoo hides archived records unless you search for them."));
          for (const r of rows) {
            const f = state.fields[String(r.l.path).split(".")[0]];
            out.append(callout(r.ok === null ? "warn" : r.ok ? "ok" : "deny", h("span", D.describeLeaf([r.l.path, r.l.op, r.l.value], f ? f.string : r.l.path, f && f.selection), h("span", { class: "muted small" }, r.value !== "" ? `  — value: ${r.value || "empty"}` : ""))));
          }
          if (!leaves.length) out.append(h("p", { class: "muted small" }, "No condition yet."));
        } catch (e) {
          clear(out);
          out.append(callout("deny", e.message));
        }
      }
      if (state.explainId) run();
    }

    await loadModel();
  }

  (NS.features = NS.features || []).push({ id: "find", label: "Find", icon: "find", order: 50, render });
})();
