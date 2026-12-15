/* Data Health: duplicates (find, compare, merge) and data quality (completeness and format
 * problems, with one-click fixes that go through the journal).
 */
(() => {
  "use strict";
  const NS = globalThis.Lantern;
  const { h, clear, button, badge, callout, icon } = NS.ui;
  const T = NS.text;

  const MAX_RECORDS = 50000;

  async function render(el, app, params = {}) {
    let tab = params.tab || "dupes";
    let model = params.model || app.model() || "res.partner";
    const tabs = h("div", { class: "row", style: { marginBottom: "12px" } });
    const content = h("div");
    el.append(tabs, content);
    function drawTabs() {
      clear(tabs);
      tabs.append(
        NS.ui.segmented(
          [
            ["dupes", "Duplicates"],
            ["quality", "Data quality"],
          ],
          tab,
          (v) => {
            tab = v;
            drawTabs();
            draw();
          },
        ),
      );
    }
    function draw() {
      clear(content);
      if (tab === "dupes") dupes(content, app, model, (m) => (model = m));
      else quality(content, app, model, (m) => (model = m));
    }
    drawTabs();
    draw();
  }

  /* ------------------------------------------------------------------ */
  /* Duplicates                                                           */
  /* ------------------------------------------------------------------ */

  async function dupes(el, app, model, setModel) {
    const state = { model, keys: [], threshold: 70, scope: "all", archived: false, result: null, fields: null, records: null, ignored: new Set() };
    const setup = h("div", { class: "stack" });
    const results = h("div");
    el.append(setup, results);

    async function loadModel() {
      clear(setup);
      setup.append(NS.ui.spinner());
      try {
        state.fields = await app.client.fieldsGet(state.model);
      } catch (e) {
        clear(setup);
        setup.append(callout("deny", e.message));
        return;
      }
      state.keys = NS.dedupe.suggestKeys(state.fields, state.model).map((k) => ({ ...k, on: true, label: state.fields[k.field].string || k.field }));
      state.ignored = new Set((await app.store.get(`dedupe.ignore.${state.model}`, [])) || []);
      drawSetup();
    }

    function drawSetup() {
      clear(setup);
      const picker = NS.ui.modelPicker(app, state.model, (m) => {
        state.model = m;
        setModel(m);
        state.result = null;
        clear(results);
        loadModel();
      });
      const scopeOpts = [["all", "All records"]];
      const sc = app.scope();
      if (sc && sc.model === state.model) {
        if (sc.ids) scopeOpts.push(["selection", `Selection (${sc.ids.length})`]);
        else scopeOpts.push(["search", "Current search"]);
      }
      const keyRows = h(
        "div",
        { class: "stack", style: { gap: "6px" } },
        state.keys.map((k, i) =>
          h(
            "div",
            { class: "row nowrap" },
            NS.ui.checkbox("", k.on, (v) => (k.on = v)),
            h("span", { class: "grow" }, k.label, " ", h("span", { class: "muted mono" }, k.field)),
            NS.ui.select(NS.dedupe.KINDS.map((x) => [x, { name: "Name (fuzzy)", email: "E-mail", phone: "Phone", vat: "Tax ID", code: "Code / reference", url: "Website", text: "Exact text" }[x]]), k.kind, (v) => (k.kind = v), { style: { width: "150px" } }),
            button("", { small: true, variant: "ghost", icon: "trash", ariaLabel: "Remove", onClick: () => (state.keys.splice(i, 1), drawSetup()) }),
          ),
        ),
      );
      const addKey = NS.ui.fieldPicker(
        state.fields,
        null,
        (f) => {
          if (!state.keys.some((k) => k.field === f)) state.keys.push({ field: f, kind: /mail/.test(f) ? "email" : /phone|mobile/.test(f) ? "phone" : /name/.test(f) ? "name" : "text", on: true, label: state.fields[f].string || f });
          drawSetup();
        },
        { filter: (f) => ["char", "text", "many2one", "selection", "integer"].includes(f.type) && f.store !== false, placeholder: "Add a field to compare…" },
      );
      const thr = h("input", { type: "range", min: "50", max: "95", step: "5", value: state.threshold, style: { width: "100%" }, onInput: (e) => ((state.threshold = Number(e.target.value)), (thrLabel.textContent = `${state.threshold}%`)) });
      const thrLabel = h("span", { class: "score" }, `${state.threshold}%`);
      setup.append(
        NS.ui.field("Model", picker),
        h("div", { class: "grid2" }, NS.ui.field("Records", NS.ui.select(scopeOpts, state.scope, (v) => (state.scope = v))), NS.ui.field(h("span", "Minimum match ", thrLabel), thr, "Lower finds more, with more false alarms.")),
        NS.ui.field("Compare on", h("div", { class: "stack", style: { gap: "6px" } }, keyRows, addKey)),
        h("div", { class: "row" }, NS.ui.checkbox("Include archived records", state.archived, (v) => (state.archived = v)), h("span", { class: "grow" }), button("Find duplicates", { variant: "primary", icon: "merge", onClick: run })),
      );
      if (!state.keys.length) setup.append(callout("warn", "Pick at least one field to compare."));
    }

    async function run() {
      const keys = state.keys.filter((k) => k.on);
      if (!keys.length) return app.toast("Pick at least one field to compare.");
      clear(results);
      const prog = NS.ui.progress();
      const stop = new AbortController();
      results.append(prog.el, button("Stop", { small: true, icon: "stop", onClick: () => stop.abort() }));
      try {
        let domain = [];
        const sc = app.scope();
        if (state.scope === "search" && sc) domain = sc.domain || [];
        if (state.scope === "selection" && sc && sc.ids) domain = [["id", "in", sc.ids]];
        const extra = ["display_name"];
        if (state.fields.active) extra.push("active");
        if (state.fields.parent_id && state.fields.parent_id.relation === state.model) extra.push("parent_id");
        if (state.model === "res.partner") extra.push("is_company", "commercial_partner_id");
        const fields = [...new Set([...keys.map((k) => k.field), ...extra].filter((f) => state.fields[f] || f === "display_name"))];
        const t0 = Date.now();
        const { records, total, truncated } = await app.client.searchReadAll(state.model, domain, fields, {
          max: MAX_RECORDS,
          context: state.archived ? { active_test: false } : {},
          signal: stop.signal,
          onProgress: (n, cap) => prog.set(n, cap, "Reading records"),
        });
        prog.text(`Comparing ${records.length.toLocaleString()} records…`);
        await new Promise((r) => setTimeout(r, 20));
        const exclude = (a, b) => {
          if (state.ignored.has(`${Math.min(a.id, b.id)}-${Math.max(a.id, b.id)}`)) return true;
          // a contact and its own company/parent are related, not duplicates
          const pa = a.parent_id && a.parent_id[0];
          const pb = b.parent_id && b.parent_id[0];
          if (pa === b.id || pb === a.id) return true;
          return false;
        };
        const res = NS.dedupe.find(records, keys, { threshold: state.threshold / 100, exclude });
        state.records = new Map(records.map((r) => [r.id, r]));
        state.result = { ...res, total, truncated, ms: Date.now() - t0, keys };
        prog.hide();
        drawResults();
      } catch (e) {
        clear(results);
        if (!e.aborted) results.append(callout("deny", e.message));
      }
    }

    function drawResults() {
      clear(results);
      const r = state.result;
      const inv = r.clusters.reduce((s, c) => s + c.ids.length, 0);
      results.append(
        h(
          "div",
          { class: "grid3", style: { margin: "14px 0" } },
          h("div", { class: "stat" }, h("div", { class: "n" }, r.stats.records.toLocaleString()), h("div", { class: "l" }, "records checked")),
          h("div", { class: "stat" }, h("div", { class: "n" }, r.clusters.length.toLocaleString()), h("div", { class: "l" }, "duplicate groups")),
          h("div", { class: "stat" }, h("div", { class: "n" }, (inv - r.clusters.length).toLocaleString()), h("div", { class: "l" }, "extra records")),
        ),
      );
      if (r.truncated) results.append(callout("warn", `Only the first ${MAX_RECORDS.toLocaleString()} of ${r.total.toLocaleString()} records were checked. Narrow the search to check the rest.`));
      if (r.stats.skippedBlocks) results.append(h("p", { class: "muted small" }, `${r.stats.skippedBlocks} very common name fragments were skipped to keep this fast.`));
      if (!r.clusters.length) {
        results.append(NS.ui.empty("No duplicates found", "Try lowering the minimum match or comparing on more fields."));
        return;
      }
      let filter = "";
      const list = h("div");
      const bar = h(
        "div",
        { class: "row", style: { marginBottom: "8px" } },
        NS.ui.input("", (v) => {
          filter = T.norm(v);
          drawList();
        }, { placeholder: "Filter groups…", style: { flex: "1" } }),
        button("Export", { small: true, icon: "download", onClick: exportGroups }),
      );
      results.append(bar, list);
      function drawList() {
        clear(list);
        const shown = r.clusters.filter((c) => !c.done && (!filter || c.ids.some((id) => T.norm(state.records.get(id).display_name).includes(filter))));
        for (const c of shown.slice(0, 150)) list.append(clusterView(c, drawList));
        if (shown.length > 150) list.append(h("p", { class: "muted" }, `${shown.length - 150} more groups: filter or merge some to see them.`));
        if (!shown.length) list.append(h("p", { class: "muted" }, "No group left."));
      }
      drawList();
    }

    async function exportGroups() {
      const r = state.result;
      const keys = r.keys.map((k) => k.field);
      const rows = [["Group", "Match %", "ID", "Name", ...keys.map((k) => state.fields[k].string || k), "Why"]];
      r.clusters.forEach((c, i) => {
        for (const id of c.ids) {
          const rec = state.records.get(id);
          rows.push([i + 1, Math.round(c.score * 100), id, rec.display_name, ...keys.map((k) => NS.schema.display(state.fields[k], rec[k])), c.reasons.join("; ")]);
        }
      });
      const bytes = await NS.xlsx.write([{ name: "Duplicates", rows }]);
      NS.ui.download(bytes, `Duplicates ${state.model} ${NS.domain.isoDate(new Date())}.xlsx`, NS.ui.XLSX_MIME);
    }

    function clusterView(c, redraw) {
      const names = c.ids.map((id) => state.records.get(id).display_name);
      const body = h("div", { class: "cluster-body", hidden: true });
      const pct = Math.round(c.score * 100);
      const head = h(
        "div",
        { class: "cluster-head", role: "button", tabindex: "0", "aria-expanded": "false" },
        badge(`${pct}%`, pct >= 90 ? "bad" : pct >= 75 ? "warn" : "neutral", "Match score"),
        h("div", { class: "grow" }, h("div", { style: { fontWeight: 600 } }, names.slice(0, 3).join("  ·  ") + (names.length > 3 ? `  +${names.length - 3}` : "")), h("div", { class: "muted small" }, c.reasons.slice(0, 3).join(" · "), c.warnings.length ? h("span", { class: "warn-text" }, ` · ${c.warnings.join(" · ")}`) : null)),
        badge(String(c.ids.length), "neutral"),
      );
      const toggle = () => {
        body.hidden = !body.hidden;
        head.setAttribute("aria-expanded", String(!body.hidden));
        if (!body.hidden && !body.firstChild) compare(c, body, redraw);
      };
      head.addEventListener("click", toggle);
      head.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), toggle()));
      return h("div", { class: "cluster" }, head, body);
    }

    async function compare(c, body, redraw) {
      body.append(NS.ui.spinner("Loading the records and what uses them…"));
      const fields = state.fields;
      const showFields = NS.schema.sortedFields(fields, (f, n) => f.store !== false && !["one2many", "binary", "html", "properties", "json"].includes(f.type) && !/^(create_|write_|message_|activity_|__|access_|website_message)/.test(n) && n !== "id").slice(0, 60);
      let recs;
      let counts = { perRecord: {}, perField: [] };
      try {
        recs = await app.client.read(state.model, c.ids, [...new Set([...showFields, "display_name", ...(fields.user_ids ? ["user_ids"] : [])])], { context: { active_test: false } });
        counts = await NS.dedupe.referenceCounts(app.client, app.schemaApi, state.model, c.ids);
      } catch (e) {
        clear(body);
        body.append(callout("deny", e.message));
        return;
      }
      const ranked = NS.dedupe.rankMembers(recs, counts.perRecord, showFields);
      let keep = ranked[0].id;
      const chosen = {}; // field -> record id whose value to keep
      const differing = showFields.filter((f) => new Set(recs.map((r) => JSON.stringify(NS.schema.comparable(fields[f], r[f])))).size > 1);
      const same = showFields.filter((f) => !differing.includes(f) && recs.some((r) => !NS.bulk.isEmpty(NS.schema.comparable(fields[f], r[f]))));
      const isPartner = state.model === "res.partner";

      function defaultChoice(f) {
        const k = recs.find((r) => r.id === keep);
        if (!NS.bulk.isEmpty(NS.schema.comparable(fields[f], k[f]))) return keep;
        const other = ranked.find((r) => !NS.bulk.isEmpty(NS.schema.comparable(fields[f], r[f])));
        return other ? other.id : keep;
      }

      function draw() {
        clear(body);
        const order = [recs.find((r) => r.id === keep), ...ranked.filter((r) => r.id !== keep)];
        const tbl = h(
          "table",
          { class: "cmp" },
          h(
            "thead",
            h(
              "tr",
              h("th", ""),
              order.map((r) =>
                h(
                  "th",
                  { class: r.id === keep ? "keep" : null },
                  h("label", { class: "check" }, h("input", { type: "radio", name: `keep-${c.ids[0]}`, checked: r.id === keep, onChange: () => ((keep = r.id), Object.keys(chosen).forEach((k) => delete chosen[k]), draw()) }), h("span", r.id === keep ? "Keep" : "Merge")),
                  h("div", { style: { fontWeight: 650, color: "var(--fg)" } }, r.display_name),
                  h("div", { class: "muted small" }, `#${r.id} · ${NS.plural(counts.perRecord[r.id] || 0, "link")}${r.active === false ? " · archived" : ""}`),
                  button("", { small: true, variant: "ghost", icon: "external", ariaLabel: "Open in Odoo", title: "Open in Odoo", onClick: () => app.open(state.model, { ids: [r.id], form: true }) }),
                ),
              ),
            ),
          ),
          h(
            "tbody",
            differing.map((f) => {
              const pick = chosen[f] !== undefined ? chosen[f] : defaultChoice(f);
              return h(
                "tr",
                h("th", { title: f }, fields[f].string || f),
                order.map((r) =>
                  h(
                    "td",
                    {
                      class: ["pick", pick === r.id && "chosen", "diffv"],
                      title: "Click to keep this value",
                      onClick: () => {
                        chosen[f] = r.id;
                        draw();
                      },
                    },
                    NS.schema.display(fields[f], r[f]) || h("span", { class: "muted" }, "empty"),
                  ),
                ),
              );
            }),
          ),
        );
        body.append(h("div", { style: { overflowX: "auto" } }, tbl));
        if (same.length) body.append(h("p", { class: "muted small", style: { marginTop: "6px" } }, `Identical: ${same.slice(0, 12).map((f) => fields[f].string || f).join(", ")}${same.length > 12 ? "…" : ""}`));
        if (counts.perField.length) {
          body.append(NS.ui.details(`Linked documents (${counts.perField.reduce((s, x) => s + x.count, 0).toLocaleString()})`, h("div", { class: "small" }, counts.perField.slice(0, 20).map((p) => h("div", `${p.field_description} on ${p.model} (${p.name}): ${p.count.toLocaleString()}`)))));
        }
        const problems = isPartner ? NS.dedupe.partnerMergeProblems(recs, { isAdmin: app.client.isAdmin }) : [];
        for (const p of problems) body.append(callout("warn", p));
        body.append(
          h(
            "div",
            { class: "row", style: { marginTop: "10px" } },
            button("Merge into the kept record", { variant: "primary", icon: "merge", disabled: problems.length > 0, onClick: merge }),
            button("Not duplicates", { onClick: notDup }),
            h("span", { class: "grow" }),
            h("span", { class: "muted small" }, isPartner ? "Uses Odoo's contact merge: every document is moved over." : "Reversible: references move, the others are archived."),
          ),
        );
      }

      async function notDup() {
        for (let i = 0; i < c.ids.length; i++) for (let j = i + 1; j < c.ids.length; j++) state.ignored.add(`${Math.min(c.ids[i], c.ids[j])}-${Math.max(c.ids[i], c.ids[j])}`);
        await app.store.set(`dedupe.ignore.${state.model}`, [...state.ignored]);
        c.done = true;
        redraw();
        app.toast("Got it: this group won't be proposed again.");
      }

      async function merge() {
        const dupIds = c.ids.filter((id) => id !== keep);
        const keepRec = recs.find((r) => r.id === keep);
        const values = {};
        for (const f of differing) {
          const pick = chosen[f] !== undefined ? chosen[f] : defaultChoice(f);
          if (pick !== keep) values[f] = NS.schema.toWrite(fields[f], recs.find((r) => r.id === pick)[f]);
        }
        for (const k of Object.keys(values)) if (values[k] === undefined || NS.schema.editable(fields, k) === false) delete values[k];
        const links = dupIds.reduce((s, id) => s + (counts.perRecord[id] || 0), 0);
        const ok = await app.confirm({
          title: `Merge ${dupIds.length} into "${keepRec.display_name}"?`,
          body: h(
            "div",
            h("p", `${NS.plural(links, "link")} (orders, invoices, messages…) will point to "${keepRec.display_name}".`),
            Object.keys(values).length ? h("p", `${NS.plural(Object.keys(values).length, "field")} of the kept record will take the values you picked.`) : null,
            isPartner
              ? callout("warn", "Odoo's contact merge deletes the merged contacts. Lantern keeps a full copy of them in the journal, but this merge can't be undone automatically.")
              : callout("ok", "The merged records are archived, not deleted. You can undo this merge from the journal."),
          ),
          confirmLabel: "Merge",
          danger: isPartner,
        });
        if (!ok) return;
        clear(body);
        const prog = NS.ui.progress();
        body.append(prog.el);
        try {
          const res = isPartner
            ? await NS.dedupe.mergePartners(app.client, keep, dupIds, { values, onProgress: (d, t, txt) => prog.set(d, t, txt) })
            : await NS.dedupe.mergeGeneric(app.client, app.schemaApi, state.model, keep, dupIds, { values, onProgress: (d, t, txt) => prog.set(d, t, txt) });
          const entry = res.ops.length
            ? await app.journal.add({ kind: "merge", title: `Merged ${dupIds.length} ${state.model} into ${keepRec.display_name}`, model: state.model, ops: res.ops, errors: res.errors, count: dupIds.length + 1, irreversible: isPartner })
            : null;
          prog.hide();
          const merged = isPartner || res.ops.some((o) => o.type === "archive");
          if (res.errors.length) {
            const head = merged ? `Merged, with ${NS.plural(res.errors.length, "note")}:` : `The merge stopped with ${NS.plural(res.errors.length, "problem")}:`;
            body.append(callout(merged ? "warn" : "deny", h("div", h("strong", head), res.errors.slice(0, 8).map((e) => h("div", { class: "small" }, `${e.model || ""}${e.id ? ` #${e.id}` : ""}: ${e.message}`)))));
            if (merged) c.done = true;
          } else {
            c.done = true;
            redraw();
          }
          const undo = entry && !isPartner ? { action: { label: "Undo", fn: () => app.go("journal", { focus: entry.id }) } } : {};
          if (merged) app.toast(`Merged into ${keepRec.display_name}.`, undo);
          else app.toast("The merge didn't finish: see the problems listed.", { kind: "bad", ...undo });
        } catch (e) {
          prog.hide();
          body.append(callout("deny", e.message));
        }
      }

      draw();
    }

    await loadModel();
  }

  /* ------------------------------------------------------------------ */
  /* Data quality                                                         */
  /* ------------------------------------------------------------------ */

  const CHECKS = [
    { id: "spaces", label: "Extra spaces", applies: (f) => f.type === "char", test: (v) => typeof v === "string" && v !== v.replace(/\s+/g, " ").trim(), fix: { op: "trim" }, fixLabel: "Trim spaces" },
    { id: "email", label: "Invalid e-mail", applies: (f, n) => f.type === "char" && /(^|_)email/.test(n) && !/normalized|cc|domain/.test(n), test: (v) => typeof v === "string" && v.trim() !== "" && !v.split(/[,;]/).every((x) => T.validEmail(x)) },
    { id: "email_case", label: "E-mail not in lowercase", applies: (f, n) => f.type === "char" && /(^|_)email/.test(n) && !/normalized|cc/.test(n), test: (v) => typeof v === "string" && v !== v.toLowerCase() && T.validEmail(v), fix: { op: "case", value: "lower" }, fixLabel: "Lowercase" },
    { id: "phone", label: "Phone with letters or too short", applies: (f, n) => f.type === "char" && /phone|mobile/.test(n) && !/sanitized/.test(n), test: (v) => typeof v === "string" && v.trim() !== "" && (/[a-wyz]/i.test(v.replace(/\b(ext|x)\b\.?/gi, "")) || v.replace(/\D/g, "").length < 6) },
    { id: "caps", label: "Name in ALL CAPS", applies: (f, n) => f.type === "char" && (n === "name" || n === "display_name"), test: (v) => typeof v === "string" && /[A-Z]{4}/.test(v) && v === v.toUpperCase() && /[A-Z]/.test(v) && v.length > 4, fix: { op: "case", value: "title" }, fixLabel: "Title Case" },
    { id: "lower", label: "Name all lowercase", applies: (f, n) => f.type === "char" && n === "name", test: (v) => typeof v === "string" && /[a-z]{3}/.test(v) && v === v.toLowerCase() && !/@|\d{3}/.test(v), fix: { op: "case", value: "title" }, fixLabel: "Title Case" },
    { id: "url", label: "Website without http(s)", applies: (f, n) => f.type === "char" && n === "website", test: (v) => typeof v === "string" && v.trim() !== "" && !/^https?:\/\//i.test(v.trim()), fix: { op: "prefix", value: "https://" }, fixLabel: "Add https://" },
    { id: "placeholder", label: "Placeholder values (n/a, test, -, ?)", applies: (f) => f.type === "char", test: (v) => typeof v === "string" && /^(n\/?a|na|none|null|test|tbd|tba|-+|\?+|x+|\.+|0+)$/i.test(v.trim()) },
  ];

  async function quality(el, app, model, setModel) {
    const state = { model, scope: "all", running: false };
    const top = h("div", { class: "stack" });
    const out = h("div");
    el.append(top, out);
    function drawTop() {
      clear(top);
      const scopeOpts = [["all", "All active records"]];
      const sc = app.scope();
      if (sc && sc.model === state.model) scopeOpts.push(sc.ids ? ["selection", `Selection (${sc.ids.length})`] : ["search", "Current search"]);
      top.append(
        NS.ui.field("Model", NS.ui.modelPicker(app, state.model, (m) => ((state.model = m), setModel(m), clear(out), drawTop()))),
        h("div", { class: "row" }, h("div", { class: "grow" }, NS.ui.select(scopeOpts, state.scope, (v) => (state.scope = v))), button("Check data quality", { variant: "primary", icon: "health", onClick: run })),
      );
    }
    drawTop();

    async function run() {
      clear(out);
      const prog = NS.ui.progress();
      out.append(prog.el);
      try {
        const fields = await app.client.fieldsGet(state.model);
        const sc = app.scope();
        let domain = [];
        if (state.scope === "search" && sc) domain = sc.domain || [];
        if (state.scope === "selection" && sc && sc.ids) domain = [["id", "in", sc.ids]];
        const total = await app.client.searchCount(state.model, domain);
        if (!total) {
          clear(out);
          out.append(NS.ui.empty("No records to check"));
          return;
        }
        // completeness on the most meaningful stored fields
        const candidates = NS.schema
          .sortedFields(fields, (f, n) => f.store !== false && !f.readonly && !["boolean", "binary", "one2many", "html", "properties", "json"].includes(f.type) && !/^(create_|write_|message_|activity_|__|access_|website_message|sequence$|color$)/.test(n))
          .slice(0, 40);
        const fill = [];
        let i = 0;
        await NS.pool(candidates, 6, async (n) => {
          const filled = await app.client.searchCount(state.model, NS.domain.and(domain, [[n, "!=", false]])).catch(() => null);
          prog.set(++i, candidates.length, "Measuring completeness");
          if (filled !== null) fill.push({ field: n, label: fields[n].string || n, filled, empty: total - filled, pct: filled / total, required: !!fields[n].required });
        });
        fill.sort((a, b) => a.pct - b.pct);
        // format checks on the records themselves
        const checkFields = Object.keys(fields).filter((n) => CHECKS.some((c) => c.applies(fields[n], n)) && fields[n].store !== false && !fields[n].readonly);
        const { records, truncated } = await app.client.searchReadAll(state.model, domain, ["display_name", ...checkFields], { max: 20000, onProgress: (n, cap) => prog.set(n, cap, "Reading records") });
        const issues = [];
        for (const chk of CHECKS) {
          for (const n of checkFields) {
            if (!chk.applies(fields[n], n)) continue;
            const bad = records.filter((r) => chk.test(r[n]));
            if (bad.length) issues.push({ check: chk, field: n, label: fields[n].string || n, ids: bad.map((r) => r.id), examples: bad.slice(0, 4).map((r) => r[n]) });
          }
        }
        issues.sort((a, b) => b.ids.length - a.ids.length);
        prog.hide();
        draw(fields, total, domain, fill, issues, truncated, records.length);
      } catch (e) {
        clear(out);
        out.append(callout("deny", e.message));
      }
    }

    function draw(fields, total, domain, fill, issues, truncated, readCount) {
      clear(out);
      const avg = fill.length ? fill.reduce((s, f) => s + f.pct, 0) / fill.length : 1;
      const issueRecords = new Set(issues.flatMap((i) => i.ids)).size;
      const score = Math.round(100 * (0.6 * avg + 0.4 * (1 - issueRecords / Math.max(1, readCount))));
      out.append(
        h(
          "div",
          { class: "grid3", style: { margin: "14px 0" } },
          h("div", { class: "stat" }, h("div", { class: ["n", score >= 80 ? "ok-text" : score >= 60 ? "warn-text" : "bad-text"] }, `${score}`), h("div", { class: "l" }, "health score / 100")),
          h("div", { class: "stat" }, h("div", { class: "n" }, `${Math.round(avg * 100)}%`), h("div", { class: "l" }, "average completeness")),
          h("div", { class: "stat" }, h("div", { class: "n" }, issueRecords.toLocaleString()), h("div", { class: "l" }, "records with format problems")),
        ),
      );
      if (truncated) out.append(callout("info", `Format checks ran on the first ${readCount.toLocaleString()} of ${total.toLocaleString()} records.`));

      const issueBox = h("div");
      if (!issues.length) issueBox.append(callout("ok", "No format problems found."));
      for (const it of issues) {
        issueBox.append(
          h(
            "div",
            { class: "row nowrap", style: { padding: "8px 0", borderBottom: "1px solid var(--line)" } },
            h("div", { class: "grow" }, h("div", h("strong", it.check.label), " in ", it.label, " ", badge(it.ids.length.toLocaleString(), "warn")), h("div", { class: "muted small mono", style: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, it.examples.map((x) => JSON.stringify(x)).join("  "))),
            button("Show", { small: true, icon: "external", onClick: () => app.open(state.model, { ids: it.ids, name: `${it.check.label}: ${it.label}` }) }),
            it.check.fix ? button(it.check.fixLabel, { small: true, icon: "sparkle", onClick: () => fix(it, fields) }) : null,
          ),
        );
      }
      out.append(NS.ui.card("Format problems", issueBox));

      out.append(
        NS.ui.card(
          "Completeness",
          NS.ui.table(
            [
              { label: "Field", render: (r) => h("span", r.label, r.required ? h("span", { class: "bad-text" }, " *") : null, " ", h("span", { class: "muted mono small" }, r.field)) },
              { label: "Filled", class: "num", render: (r) => `${Math.round(r.pct * 100)}%` },
              { label: "", width: "90px", render: (r) => h("div", { class: ["meter", r.pct < 0.5 ? "low" : r.pct < 0.8 ? "mid" : null] }, h("div", { style: { width: `${Math.round(r.pct * 100)}%` } })) },
              { label: "Empty", class: "num", render: (r) => r.empty.toLocaleString() },
              {
                label: "",
                render: (r) =>
                  r.empty
                    ? h(
                        "span",
                        { class: "row nowrap" },
                        button("", { small: true, variant: "ghost", icon: "external", ariaLabel: "Show empty", title: "Show the records where it's empty", onClick: () => app.open(state.model, { domain: NS.domain.and(domain, [[r.field, "=", false]]), name: `${r.label} is empty` }) }),
                        NS.schema.editable(fields, r.field) ? button("", { small: true, variant: "ghost", icon: "bulk", ariaLabel: "Fill", title: "Fill with Bulk Edit", onClick: () => app.go("bulk", { model: state.model, domain: NS.domain.and(domain, [[r.field, "=", false]]), field: r.field }) }) : null,
                      )
                    : "",
              },
            ],
            fill,
            { limit: 40 },
          ),
        ),
      );
    }

    async function fix(issue, fields) {
      const recs = await app.client.read(state.model, issue.ids, [issue.field, "display_name"]);
      const plan = NS.bulk.plan(recs, fields, [{ field: issue.field, ...issue.check.fix }]);
      if (!plan.length) return app.toast("Nothing to change.");
      const sample = plan.slice(0, 5).map((p) => h("div", { class: "small mono" }, h("span", { class: "before" }, JSON.stringify(p.before[issue.field])), " → ", h("span", { class: "after" }, JSON.stringify(p.after[issue.field]))));
      const ok = await app.confirm({ title: `${issue.check.fixLabel} on ${NS.plural(plan.length, "record")}?`, body: h("div", sample, h("p", { class: "muted small", style: { marginTop: "8px" } }, "You can undo this from the journal.")), confirmLabel: "Apply" });
      if (!ok) return;
      const res = await NS.bulk.apply(app.client, state.model, plan);
      await app.journal.add({ kind: "fix", title: `${issue.check.fixLabel}: ${issue.label} on ${res.done.length} ${state.model}`, model: state.model, count: res.done.length, ops: [{ type: "write", model: state.model, fields: { [issue.field]: { type: fields[issue.field].type } }, changes: res.done }], errors: res.errors });
      app.toast(`Fixed ${res.done.length} record${res.done.length === 1 ? "" : "s"}${res.errors.length ? `, ${res.errors.length} failed` : ""}.`, { kind: res.errors.length ? "bad" : "info" });
      run();
    }
  }

  (NS.features = NS.features || []).push({ id: "health", label: "Data Health", icon: "health", order: 10, render });
})();
