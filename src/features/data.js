/* Import & Export: spreadsheets in (mapping, review, dry run, import, undo) and out
 * (typed Excel/CSV), PDF reports as Excel, and import templates.
 */
(() => {
  "use strict";
  const NS = globalThis.Lantern;
  const { h, clear, button, badge, callout } = NS.ui;
  const I = NS.importer;

  async function render(el, app, params = {}) {
    let tab = params.tab || "import";
    let model = params.model || app.model() || "res.partner";
    const tabs = h("div", { style: { marginBottom: "12px" } });
    const content = h("div");
    el.append(tabs, content);
    function drawTabs() {
      clear(tabs);
      tabs.append(
        NS.ui.segmented(
          [
            ["import", "Import"],
            ["export", "Export"],
            ["report", "Report → Excel"],
          ],
          tab,
          (v) => ((tab = v), drawTabs(), draw()),
        ),
      );
    }
    function draw() {
      clear(content);
      const set = (m) => (model = m);
      if (tab === "import") importer(content, app, model, set);
      else if (tab === "export") exporter(content, app, model, set);
      else reporter(content, app, model, set);
    }
    drawTabs();
    draw();
  }

  /* ================================================================== */
  /* Import                                                              */
  /* ================================================================== */

  async function importer(el, app, model, setModel) {
    const S = { model, fields: null, sheets: null, sheet: 0, headerRow: 0, headers: [], rows: [], mapping: [], step: "file", resolutions: {}, decisions: {}, keyMode: "create", keyField: null, batch: 500, fileName: "" };
    const box = h("div");
    el.append(box);

    async function loadFields() {
      S.fields = await app.client.fieldsGet(S.model);
    }

    function stepper() {
      const steps = [
        ["file", "File"],
        ["columns", "Columns"],
        ["review", "Review"],
        ["run", "Import"],
      ];
      const idx = steps.findIndex((s) => s[0] === S.step);
      return h(
        "div",
        { class: "row", style: { marginBottom: "12px", gap: "4px" } },
        steps.map(([id, l], i) => [badge(`${i + 1}. ${l}`, i === idx ? "brand" : i < idx ? "ok" : "neutral"), i < steps.length - 1 ? h("span", { class: "muted" }, "›") : null]),
      );
    }

    function draw() {
      clear(box);
      box.append(stepper());
      ({ file: drawFile, columns: drawColumns, review: drawReview, run: drawRun })[S.step]();
    }

    /* ---------- 1. file ---------- */
    function drawFile() {
      const drop = h("div", { class: "drop", tabindex: "0", role: "button" }, NS.ui.icon("upload", 22), h("div", { style: { marginTop: "6px", fontWeight: 600 } }, "Drop an Excel or CSV file, or click to choose"), h("div", { class: "small" }, "You can also paste cells copied from Excel or Google Sheets (Ctrl+V)."));
      drop.addEventListener("click", async () => {
        const f = await NS.ui.pickFile(".xlsx,.csv,.tsv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv");
        if (f) readFile(f);
      });
      drop.addEventListener("dragover", (e) => (e.preventDefault(), drop.classList.add("over")));
      drop.addEventListener("dragleave", () => drop.classList.remove("over"));
      drop.addEventListener("drop", (e) => {
        e.preventDefault();
        drop.classList.remove("over");
        if (e.dataTransfer.files[0]) readFile(e.dataTransfer.files[0]);
      });
      const paste = (e) => {
        const text = e.clipboardData && e.clipboardData.getData("text/plain");
        if (text && text.includes("\t")) {
          e.preventDefault();
          S.fileName = "Pasted cells";
          S.sheets = [{ name: "Pasted", rows: NS.csv.parse(text, "\t") }];
          afterRead();
        }
      };
      drop.addEventListener("paste", paste);
      box.append(
        h(
          "div",
          { class: "stack" },
          NS.ui.field("Import into", NS.ui.modelPicker(app, S.model, (m) => ((S.model = m), setModel(m)))),
          drop,
          h("div", { class: "row" }, button("Download a template", { small: true, icon: "download", onClick: template }), h("span", { class: "muted small" }, "An Excel file with the right columns, dropdowns and a help sheet.")),
        ),
      );
      setTimeout(() => drop.focus(), 50);
    }

    async function readFile(file) {
      try {
        S.fileName = file.name;
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (/\.xlsx$/i.test(file.name) || (bytes[0] === 0x50 && bytes[1] === 0x4b)) S.sheets = (await NS.xlsx.read(bytes)).sheets.filter((s) => s.rows.length);
        else {
          const r = NS.csv.read(bytes);
          S.sheets = [{ name: file.name, rows: r.rows, encoding: r.encoding, separator: r.separator }];
        }
        if (!S.sheets.length) throw new Error("The file is empty.");
        afterRead();
      } catch (e) {
        app.error(e);
      }
    }

    async function afterRead() {
      await loadFields();
      S.sheet = 0;
      prepareSheet();
    }

    async function prepareSheet() {
      const rows = S.sheets[S.sheet].rows;
      S.headerRow = I.detectHeader(rows);
      S.headers = (rows[S.headerRow] || []).map((x) => (x === null ? "" : String(x)));
      S.rows = rows.slice(S.headerRow + 1).filter((r) => r.some((c) => c !== null && c !== ""));
      const remembered = (await app.store.get(`import.map.${S.model}`, {})) || {};
      S.mapping = I.mapColumns(S.headers, S.rows.slice(0, 200), S.fields, { remembered });
      S.step = "columns";
      draw();
    }

    /* ---------- 2. columns ---------- */
    function fieldOptions() {
      const names = I.importable(S.fields);
      return [
        { value: "", label: "Don't import", hint: "" },
        { value: "id", label: "External ID", hint: "id" },
        { value: ".id", label: "Database ID", hint: ".id" },
        ...NS.schema.sortedFields(S.fields, (f, n) => names.includes(n) && f.type !== "one2many").map((n) => ({ value: n, label: S.fields[n].string || n, hint: `${n} · ${S.fields[n].type}${S.fields[n].required ? " · required" : ""}` })),
      ];
    }

    function drawColumns() {
      const opts = fieldOptions();
      const sheetSel = S.sheets.length > 1 ? NS.ui.field("Sheet", NS.ui.select(S.sheets.map((s, i) => [i, `${s.name} (${s.rows.length} rows)`]), S.sheet, (v) => ((S.sheet = Number(v)), prepareSheet()))) : null;
      const mapped = S.mapping.filter((m) => m.field);
      const missingRequired = Object.keys(S.fields).filter((n) => S.fields[n].required && !S.fields[n].default && !["id", "create_uid", "write_uid", "create_date", "write_date", "company_id", "currency_id", "active"].includes(n) && !mapped.some((m) => m.field.split("/")[0] === n));
      box.append(
        h("p", h("strong", S.fileName), h("span", { class: "muted" }, ` · ${S.rows.length.toLocaleString()} rows · ${S.headers.length} columns`)),
        sheetSel || "",
        NS.ui.table(
          [
            { label: "Column", render: (m) => h("div", h("div", { style: { fontWeight: 600 } }, m.header || h("span", { class: "muted" }, "(no header)")), h("div", { class: "muted small mono", style: { maxWidth: "160px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, S.rows.slice(0, 3).map((r) => r[m.col]).filter((x) => x !== null && x !== "").join(" · "))) },
            {
              label: "Odoo field",
              render: (m) =>
                NS.ui.combo({
                  items: opts,
                  value: m.field || "",
                  onChange: (v) => {
                    m.field = v || null;
                    m.score = v ? 1 : 0;
                    m.why = v ? "Your choice" : "";
                    m.confirmed = true;
                    draw();
                  },
                }),
            },
            { label: "", render: (m) => (m.field ? (m.confirmed ? badge(m.why || "ok", "ok") : badge(`${Math.round(m.score * 100)}% · check`, "warn", "Suggested: confirm or change")) : "") },
          ],
          S.mapping,
          { limit: 200 },
        ),
      );
      if (missingRequired.length) box.append(callout("warn", `Required fields without a column: ${missingRequired.map((n) => S.fields[n].string).join(", ")}. Odoo will refuse new records without them (updates are fine).`));
      const dup = mapped.map((m) => m.field).filter((f, i, a) => a.indexOf(f) !== i);
      if (dup.length) box.append(callout("deny", `Two columns go to the same field: ${[...new Set(dup)].join(", ")}.`));
      box.append(
        h(
          "div",
          { class: "row", style: { marginTop: "10px" } },
          button("Back", { onClick: () => ((S.step = "file"), draw()) }),
          h("span", { class: "grow" }),
          button("Confirm all suggestions", { small: true, onClick: () => (S.mapping.forEach((m) => m.field && (m.confirmed = true)), draw()) }),
          button("Next: review", { variant: "primary", disabled: !mapped.length || dup.length > 0, onClick: goReview }),
        ),
      );
    }

    async function goReview() {
      const unconfirmed = S.mapping.filter((m) => m.field && !m.confirmed);
      if (unconfirmed.length && !(await app.confirm({ title: "Use the suggested fields?", body: `${unconfirmed.map((m) => `"${m.header}" → ${S.fields[m.field.split("/")[0]] ? S.fields[m.field.split("/")[0]].string : m.field}`).join(", ")}`, confirmLabel: "Use them" }))) return;
      S.mapping.forEach((m) => m.field && (m.confirmed = true));
      const remember = {};
      for (const m of S.mapping) if (m.field && m.header) remember[m.header] = m.field;
      await app.store.set(`import.map.${S.model}`, { ...((await app.store.get(`import.map.${S.model}`, {})) || {}), ...remember });
      S.step = "review";
      S.resolutions = {};
      S.decisions = {};
      draw();
    }

    /* ---------- 3. review ---------- */
    function relCols() {
      return S.mapping.filter((m) => {
        if (!m.field || m.field === "id" || m.field === ".id") return false;
        const [base, sub] = m.field.split("/");
        const f = S.fields[base];
        return f && (f.type === "many2one" || f.type === "many2many") && !sub;
      });
    }

    function plainCols() {
      return S.mapping.filter((m) => m.field && !relCols().includes(m));
    }

    async function drawReview(useCache = false) {
      const status = h("div");
      box.append(status);
      status.append(NS.ui.spinner("Checking values and looking up related records…"));
      // value conversion problems
      const problems = [];
      for (const m of plainCols()) {
        const f = S.fields[m.field.split("/")[0]];
        if (!f || m.field === "id" || m.field === ".id") continue;
        const prof = I.profile(S.rows.map((r) => r[m.col]));
        m.profile = prof;
        const errs = new Map();
        S.rows.forEach((r, i) => {
          const res = I.convert(f, r[m.col], prof);
          if (res.error) {
            if (!errs.has(res.error)) errs.set(res.error, { rows: [], suggestion: res.suggestion });
            errs.get(res.error).rows.push(i);
          }
        });
        for (const [msg, x] of errs) problems.push({ col: m, message: msg, rows: x.rows });
        if (prof.dateOrder === "mixed" && (f.type === "date" || f.type === "datetime")) problems.push({ col: m, message: "Dates read both ways (day/month and month/day)", rows: [], warn: true });
      }
      // relational values
      for (const m of relCols()) {
        if (useCache && S.resolutions[m.col]) continue;
        const f = S.fields[m.field];
        const vals = [];
        for (const r of S.rows) {
          const v = r[m.col];
          if (v === null || v === undefined || v === "") continue;
          if (f.type === "many2many") vals.push(...I.splitList(v));
          else vals.push(String(v).trim());
        }
        try {
          S.resolutions[m.col] = await I.resolve(app.client, f.relation, vals);
        } catch (e) {
          problems.push({ col: m, message: e.message, rows: [] });
          S.resolutions[m.col] = new Map();
        }
      }
      clear(status);
      // key for updates
      const keyCandidates = S.mapping.filter((m) => m.field && (m.field === "id" || m.field === ".id" || ["char"].includes((S.fields[m.field] || {}).type)));
      if (!S.keyField && S.mapping.some((m) => m.field === "id")) {
        S.keyMode = "key";
        S.keyField = "id";
      }
      const keyBox = NS.ui.card(
        "New or existing records?",
        h(
          "div",
          { class: "stack" },
          NS.ui.select(
            [["create", "Create a new record for every row"], ...keyCandidates.map((m) => [`key:${m.field}`, `Update the record with the same ${m.field === "id" ? "External ID" : m.field === ".id" ? "Database ID" : S.fields[m.field].string}, create the others`])],
            S.keyMode === "create" ? "create" : `key:${S.keyField}`,
            (v) => {
              if (v === "create") S.keyMode = "create";
              else {
                S.keyMode = "key";
                S.keyField = v.slice(4);
              }
            },
          ),
        ),
      );
      box.append(keyBox);

      if (problems.length) {
        box.append(
          NS.ui.card(
            `Values Odoo won't accept (${problems.reduce((s, p) => s + p.rows.length, 0)} cells)`,
            h(
              "div",
              { class: "stack", style: { gap: "4px" } },
              problems.map((p) => callout(p.warn ? "warn" : "deny", h("span", h("strong", p.col.header), ": ", p.message, p.rows.length ? h("span", { class: "muted small" }, ` — rows ${p.rows.slice(0, 8).map((i) => i + S.headerRow + 2).join(", ")}${p.rows.length > 8 ? "…" : ""}`) : ""))),
              h("p", { class: "muted small" }, "These cells are left empty in the import. Fix them in the file and load it again to import them."),
            ),
          ),
        );
      }

      let conflicts = 0;
      for (const m of relCols()) {
        const res = S.resolutions[m.col];
        const f = S.fields[m.field];
        const bad = [...res.entries()].filter(([, r]) => r.status !== "ok");
        const ok = [...res.values()].filter((r) => r.status === "ok").length;
        conflicts += bad.filter(([v]) => !S.decisions[`${m.col}|${v}`]).length;
        const list = h("div", { class: "stack", style: { gap: "4px" } });
        const drawList = () => {
          clear(list);
          for (const [v, r] of bad.slice(0, 200)) list.append(conflictRow(m, f, v, r, drawList));
          if (bad.length > 200) list.append(h("p", { class: "muted small" }, `${bad.length - 200} more: use the buttons above for all of them at once.`));
        };
        drawList();
        const close = bad.filter(([, r]) => r.status === "close");
        const missing = bad.filter(([, r]) => r.status === "missing");
        box.append(
          NS.ui.card(
            h("span", m.header, " → ", f.string, " ", badge(`${ok} found`, "ok"), bad.length ? badge(`${bad.length} to check`, "warn") : null),
            bad.length
              ? h(
                  "div",
                  { class: "stack" },
                  h(
                    "div",
                    { class: "row" },
                    close.length ? button(`Accept ${close.length} close match${close.length === 1 ? "" : "es"}`, { small: true, icon: "check", onClick: () => (close.forEach(([v, r]) => (S.decisions[`${m.col}|${v}`] = { action: "use", id: r.candidates[0].id, label: r.candidates[0].name })), redrawReview()) }) : null,
                    missing.length ? button(`Create ${missing.length} missing`, { small: true, icon: "plus", onClick: () => (missing.forEach(([v]) => (S.decisions[`${m.col}|${v}`] = { action: "create" })), redrawReview()) }) : null,
                    button("Leave all unresolved empty", { small: true, onClick: () => (bad.forEach(([v]) => S.decisions[`${m.col}|${v}`] || (S.decisions[`${m.col}|${v}`] = { action: "empty" })), redrawReview()) }),
                  ),
                  list,
                )
              : h("div", { class: "muted small" }, "Every value was found."),
          ),
        );
      }
      box.append(
        h(
          "div",
          { class: "row", style: { marginTop: "10px" } },
          button("Back", { onClick: () => ((S.step = "columns"), draw()) }),
          h("span", { class: "grow" }),
          conflicts ? h("span", { class: "warn-text small" }, `${conflicts} value${conflicts === 1 ? "" : "s"} to decide (left empty if you go on)`) : null,
          button("Next: check and import", { variant: "primary", onClick: () => ((S.step = "run"), draw()) }),
        ),
      );
    }

    function redrawReview() {
      clear(box);
      box.append(stepper());
      drawReview(true);
    }

    function conflictRow(m, f, value, r, redraw) {
      const key = `${m.col}|${value}`;
      const d = S.decisions[key];
      const label = { ambiguous: "Several matches", close: "Close match", missing: "Not found" }[r.status];
      const cands = (r.candidates || []).slice(0, 4);
      const decided = d ? (d.action === "use" ? `→ ${d.label || `#${d.id}`}` : d.action === "create" ? "→ create it" : d.action === "empty" ? "→ leave empty" : "→ skip rows") : "";
      const set = (x) => {
        S.decisions[key] = x;
        redraw();
      };
      const picker = NS.ui.recordPicker(app, f.relation, null, (id, it) => set({ action: "use", id, label: it ? it.label : `#${id}` }), { placeholder: "Pick another…" });
      return h(
        "div",
        { class: "row nowrap", style: { padding: "6px 0", borderBottom: "1px solid var(--line)", alignItems: "flex-start" } },
        h("div", { style: { minWidth: "130px", maxWidth: "160px" } }, h("div", { style: { fontWeight: 600, wordBreak: "break-word" } }, value), badge(label, r.status === "missing" ? "bad" : "warn"), d ? h("div", { class: "ok-text small" }, decided) : null),
        h(
          "div",
          { class: "grow stack", style: { gap: "4px" } },
          h("div", { class: "row", style: { gap: "4px" } }, cands.map((c) => button(`${c.name}${c.score ? ` · ${Math.round(c.score * 100)}%` : ""}`, { small: true, variant: d && d.id === c.id ? "primary" : "default", onClick: () => set({ action: "use", id: c.id, label: c.name }) }))),
          h("div", { class: "row nowrap", style: { gap: "4px" } }, h("div", { class: "grow" }, picker), button("Create", { small: true, onClick: () => set({ action: "create" }) }), button("Empty", { small: true, onClick: () => set({ action: "empty" }) }), button("Skip rows", { small: true, onClick: () => set({ action: "skip" }) })),
        ),
      );
    }

    /* ---------- 4. run ---------- */
    function drawRun() {
      const out = h("div");
      const batch = NS.ui.input(S.batch, (v) => (S.batch = Math.max(1, Number(v) || 500)), { type: "number", min: "1", style: { width: "110px" } });
      box.append(
        h("p", `${S.rows.length.toLocaleString()} rows into `, h("strong", S.model), ` on database `, h("strong", app.client.db), "."),
        h(
          "div",
          { class: "row" },
          NS.ui.field("Rows per batch", batch),
          h("span", { class: "grow" }),
          button("Back", { onClick: () => ((S.step = "review"), redrawReview()) }),
          button("Check with Odoo", { icon: "check", onClick: () => run(out, true) }),
          button("Import", { variant: "primary", icon: "upload", onClick: () => run(out, false) }),
        ),
        h("p", { class: "muted small" }, "Check with Odoo runs the whole import inside Odoo and rolls it back: nothing is saved, every problem is listed with its row."),
        out,
      );
    }

    /** Build the CSV Odoo imports: relational columns become database ids. */
    async function build({ createMissing }) {
      const created = []; // {model, ids}
      // create the records the user asked for (journaled)
      for (const m of relCols()) {
        const f = S.fields[m.field];
        const res = S.resolutions[m.col];
        for (const [v] of res) {
          const d = S.decisions[`${m.col}|${v}`];
          if (d && d.action === "create" && !d.id && createMissing) {
            const [id] = await app.client.call(f.relation, "name_create", [v]).catch((e) => {
              throw new Error(`Couldn't create ${f.string} "${v}": ${e.message}`);
            });
            d.id = id;
            d.label = v;
            created.push({ model: f.relation, id });
          }
        }
      }
      const cols = S.mapping.filter((m) => m.field);
      const header = [];
      const fields = [];
      for (const m of cols) {
        if (relCols().includes(m)) fields.push(`${m.field}/.id`);
        else fields.push(m.field);
        header.push(m.header || m.field);
      }
      // update key -> database ids
      let keyIds = null;
      if (S.keyMode === "key" && S.keyField && S.keyField !== "id" && S.keyField !== ".id") {
        const m = cols.find((x) => x.field === S.keyField);
        const vals = [...new Set(S.rows.map((r) => r[m.col]).filter((x) => x !== null && x !== "").map(String))];
        keyIds = new Map();
        for (const part of NS.chunk(vals, 300)) {
          const rows = await app.client.searchRead(S.model, [[S.keyField, "in", part]], [S.keyField], { context: { active_test: false } });
          for (const r of rows) {
            const k = String(r[S.keyField]);
            keyIds.set(k, keyIds.has(k) ? -1 : r.id); // -1: several records share the key
          }
        }
        fields.push(".id");
        header.push("Database ID");
      }
      const skipped = [];
      const out = [];
      S.rows.forEach((r, i) => {
        const line = [];
        let skip = false;
        for (const m of cols) {
          const raw = r[m.col];
          if (relCols().includes(m)) {
            const f = S.fields[m.field];
            const res = S.resolutions[m.col];
            const vals = raw === null || raw === "" || raw === undefined ? [] : f.type === "many2many" ? I.splitList(raw) : [String(raw).trim()];
            const ids = [];
            for (const v of vals) {
              const hit = res.get(v);
              const d = S.decisions[`${m.col}|${v}`];
              if (d && d.action === "skip") skip = true;
              else if (d && (d.action === "use" || d.action === "create") && d.id) ids.push(d.id);
              else if (hit && hit.status === "ok") ids.push(hit.id);
            }
            line.push(ids.join(","));
          } else if (m.field === "id" || m.field === ".id") {
            line.push(raw === null || raw === undefined ? "" : String(raw));
          } else {
            const f = S.fields[m.field.split("/")[0]];
            const c = f ? I.convert(f, raw, m.profile || {}) : { value: raw };
            line.push(c.error ? "" : c.value);
          }
        }
        if (keyIds) {
          const m = cols.find((x) => x.field === S.keyField);
          const id = keyIds.get(String(r[m.col]));
          line.push(id && id > 0 ? String(id) : "");
        }
        if (skip) skipped.push(i);
        else out.push({ line, row: i });
      });
      return { fields, header, lines: out, skipped, created, keyIds };
    }

    async function run(out, dryrun) {
      clear(out);
      const prog = NS.ui.progress();
      const stop = new AbortController();
      out.append(prog.el);
      if (!dryrun) out.append(button("Stop", { small: true, icon: "stop", onClick: () => stop.abort() }));
      let built;
      try {
        built = await build({ createMissing: !dryrun });
      } catch (e) {
        out.append(callout("deny", e.message));
        return;
      }
      const { fields, header, lines, skipped, created } = built;
      const messages = [];
      const ids = [];
      // before-values of records that will be updated (for undo)
      let before = [];
      const idIdx = fields.indexOf(".id");
      const updateIds = idIdx >= 0 ? lines.map((l) => Number(l.line[idIdx])).filter(Boolean) : [];
      const writeFields = fields.filter((f) => f !== ".id" && f !== "id").map((f) => f.replace(/\/\.?id$/, ""));
      if (!dryrun && updateIds.length) {
        for (const part of NS.chunk(updateIds, 500)) before.push(...(await app.client.read(S.model, part, writeFields, { context: { active_test: false } })));
      }
      const batches = NS.chunk(lines, dryrun ? Math.max(lines.length, 1) : S.batch);
      let done = 0;
      for (const b of batches) {
        if (stop.signal.aborted) break;
        const csv = NS.csv.write([header, ...b.map((x) => x.line)]).replace(/^﻿/, "");
        try {
          const res = await I.execute(app.client, S.model, { fields, columns: header, csvText: csv, dryrun, context: app.ctx.resModel === S.model ? app.ctx.context || {} : {} });
          for (const msg of res.messages || []) {
            const rowsIn = msg.rows ? [msg.rows.from, msg.rows.to] : null;
            messages.push({ ...msg, fileRow: rowsIn ? b[rowsIn[0]] && b[rowsIn[0]].row + S.headerRow + 2 : null });
          }
          if (res.ids) ids.push(...res.ids.filter(Boolean));
        } catch (e) {
          messages.push({ type: "error", message: e.message });
        }
        done += b.length;
        prog.set(done, lines.length, dryrun ? "Checking" : "Importing");
      }
      prog.hide();
      clear(out);
      const errors = messages.filter((m) => m.type === "error");
      if (dryrun) {
        out.append(errors.length ? callout("deny", `Odoo would refuse ${NS.plural(errors.length, "problem")}. Nothing was saved.`) : callout("ok", `All ${lines.length.toLocaleString()} rows would import. Nothing was saved yet.`));
      } else {
        const createdIds = ids.filter((id) => !updateIds.includes(id));
        const ops = [];
        if (created.length) {
          const byModel = {};
          for (const c of created) (byModel[c.model] = byModel[c.model] || []).push(c.id);
          for (const [mdl, cids] of Object.entries(byModel)) ops.push({ type: "create", model: mdl, ids: cids });
        }
        if (createdIds.length) ops.push({ type: "create", model: S.model, ids: createdIds });
        if (before.length) {
          const meta = {};
          for (const f of writeFields) if (S.fields[f]) meta[f] = { type: S.fields[f].type, relation: S.fields[f].relation };
          ops.push({ type: "write", model: S.model, fields: meta, changes: await afterValues(before, meta) });
        }
        let entry = null;
        if (ops.length) entry = await app.journal.add({ kind: "import", title: `Imported ${S.fileName} into ${S.model} (${createdIds.length} new, ${before.length} updated)`, model: S.model, count: ids.length, ops, errors: errors.map((e) => ({ message: e.message })) });
        out.append(callout(errors.length ? "warn" : "ok", `${createdIds.length.toLocaleString()} created, ${before.length.toLocaleString()} updated${errors.length ? `, ${errors.length} problems` : ""}.`));
        if (entry) out.append(h("div", { class: "row" }, button("Undo this import", { icon: "undo", onClick: () => app.go("journal", { focus: entry.id }) }), ids.length ? button("Open the imported records", { icon: "external", onClick: () => app.open(S.model, { ids, name: S.fileName }) }) : null));
        app.bridge("reload").catch(() => {});
      }
      if (skipped.length) out.append(callout("info", `${NS.plural(skipped.length, "row")} skipped as you asked.`));
      if (messages.length) {
        out.append(
          NS.ui.table(
            [
              { label: "Row", render: (m) => m.fileRow || "" },
              { label: "Field", render: (m) => m.field || "" },
              { label: "Message", render: (m) => h("span", { class: m.type === "error" ? "bad-text" : "warn-text" }, m.message) },
            ],
            messages,
            { limit: 50 },
          ),
          button("Download the rows with problems", { small: true, icon: "download", onClick: () => downloadErrors(messages) }),
        );
      }
    }

    async function afterValues(before, meta) {
      const ids = before.map((b) => b.id);
      const after = [];
      for (const part of NS.chunk(ids, 500)) after.push(...(await app.client.read(S.model, part, Object.keys(meta), { context: { active_test: false } })));
      const byId = new Map(after.map((a) => [a.id, a]));
      return before.map((b) => {
        const a = byId.get(b.id) || {};
        const bv = {};
        const av = {};
        for (const f of Object.keys(meta)) {
          bv[f] = NS.schema.toWrite(meta[f], b[f]);
          av[f] = NS.schema.toWrite(meta[f], a[f]);
          if (bv[f] === undefined) {
            delete bv[f];
            delete av[f];
          }
        }
        return { id: b.id, before: bv, after: av };
      });
    }

    async function downloadErrors(messages) {
      const rows = new Set(messages.map((m) => m.fileRow).filter(Boolean));
      const data = [[...S.headers, "Problem"]];
      S.rows.forEach((r, i) => {
        const fr = i + S.headerRow + 2;
        if (rows.has(fr)) data.push([...r, messages.filter((m) => m.fileRow === fr).map((m) => m.message).join("; ")]);
      });
      NS.ui.download(await NS.xlsx.write([{ name: "Rows to fix", rows: data }]), `Rows to fix - ${S.fileName.replace(/\.\w+$/, "")}.xlsx`, NS.ui.XLSX_MIME);
    }

    /* ---------- template ---------- */
    async function template() {
      try {
        await loadFields();
        const f = S.fields;
        const names = I.importable(f);
        const required = names.filter((n) => f[n].required && !["company_id", "currency_id", "active"].includes(n));
        const common = NS.schema.sortedFields(f, (x, n) => names.includes(n) && !required.includes(n) && !["one2many", "binary", "html"].includes(x.type)).slice(0, 18);
        const cols = [...required, ...common];
        const header = cols.map((n) => f[n].string || n);
        const validations = [];
        const lists = [];
        cols.forEach((n, j) => {
          const col = NS.xlsx.colName(j);
          if (f[n].type === "selection") {
            const items = f[n].selection.map((s) => s[1]);
            lists.push({ name: f[n].string, items });
            validations.push({ range: `${col}2:${col}5000`, formula: `Lists!$${NS.xlsx.colName(lists.length - 1)}$2:$${NS.xlsx.colName(lists.length - 1)}$${items.length + 1}` });
          } else if (f[n].type === "boolean") validations.push({ range: `${col}2:${col}5000`, formula: '"Yes,No"' });
        });
        const help = [["Column", "Technical name", "Type", "Required", "What to enter"]];
        for (const n of cols) {
          const x = f[n];
          const what = {
            many2one: `The name of an existing ${x.string} (or its code, e-mail, reference…)`,
            many2many: `Names separated by commas`,
            selection: `One of: ${(x.selection || []).map((s) => s[1]).join(", ")}`,
            boolean: "Yes or No",
            date: "A date (2026-12-31 or 31/12/2026)",
            datetime: "A date and time",
            float: "A number",
            monetary: "An amount",
            integer: "A whole number",
          }[x.type] || x.help || "Text";
          help.push([x.string, n, x.type, x.required ? "Yes" : "", what]);
        }
        const listRows = [lists.map((l) => l.name)];
        const maxLen = Math.max(0, ...lists.map((l) => l.items.length));
        for (let i = 0; i < maxLen; i++) listRows.push(lists.map((l) => l.items[i] || null));
        const sheets = [
          { name: "Data", rows: [header], validations },
          { name: "Help", rows: help, widths: [24, 22, 12, 10, 70] },
        ];
        if (lists.length) sheets.push({ name: "Lists", rows: listRows });
        const bytes = await NS.xlsx.write(sheets);
        NS.ui.download(bytes, `Import template - ${S.model}.xlsx`, NS.ui.XLSX_MIME);
      } catch (e) {
        app.error(e);
      }
    }

    draw();
  }

  /* ================================================================== */
  /* Export                                                              */
  /* ================================================================== */

  async function exporter(el, app, model, setModel) {
    const S = { model, fields: null, chosen: [], scope: null, format: "xlsx", q: "" };
    const box = h("div");
    el.append(box);
    async function load() {
      clear(box);
      box.append(NS.ui.spinner());
      try {
        S.fields = await app.client.fieldsGet(S.model);
      } catch (e) {
        clear(box);
        box.append(callout("deny", e.message));
        return;
      }
      const saved = await app.store.get(`export.fields.${S.model}`, null);
      S.chosen = (saved || NS.schema.sortedFields(S.fields, (f, n) => f.store !== false && !["binary", "one2many", "html", "properties", "json"].includes(f.type) && !/^(message_|activity_|__|access_|website_message)/.test(n)).slice(0, 10)).filter((n) => S.fields[n]);
      draw();
    }
    function draw() {
      clear(box);
      const sc = app.scope();
      const scopes = [];
      if (sc && sc.model === S.model) {
        if (sc.ids) scopes.push(["selection", `Selected (${sc.ids.length})`]);
        scopes.push(["search", "Current search"]);
      }
      scopes.push(["all", "All records"]);
      if (!S.scope || !scopes.some((s) => s[0] === S.scope)) S.scope = scopes[0][0];
      const list = h("div", { style: { maxHeight: "40vh", overflow: "auto", border: "1px solid var(--line)", borderRadius: "9px", padding: "6px" } });
      const drawList = () => {
        clear(list);
        const nq = NS.text.norm(S.q);
        const all = NS.schema.sortedFields(S.fields, (f, n) => !["binary"].includes(f.type) && (!nq || NS.text.norm(`${f.string} ${n}`).includes(nq)));
        for (const n of all.slice(0, 300))
          list.append(
            h(
              "div",
              { class: "row nowrap", style: { padding: "2px 0" } },
              NS.ui.checkbox(S.fields[n].string || n, S.chosen.includes(n), (v) => {
                S.chosen = v ? [...S.chosen, n] : S.chosen.filter((x) => x !== n);
                count.textContent = `${S.chosen.length} chosen`;
              }),
              h("span", { class: "muted mono small" }, n),
            ),
          );
      };
      const count = h("span", { class: "muted small" }, `${S.chosen.length} chosen`);
      drawList();
      box.append(
        h(
          "div",
          { class: "stack" },
          NS.ui.field("Model", NS.ui.modelPicker(app, S.model, (m) => ((S.model = m), setModel(m), load()))),
          h("div", { class: "grid2" }, NS.ui.field("Records", NS.ui.select(scopes, S.scope, (v) => (S.scope = v))), NS.ui.field("Format", NS.ui.select([["xlsx", "Excel (.xlsx)"], ["csv", "CSV (UTF-8)"], ["import", "Excel, ready to re-import (with IDs)"]], S.format, (v) => (S.format = v)))),
          NS.ui.field(h("span", "Fields ", count), h("div", { class: "stack", style: { gap: "6px" } }, NS.ui.input("", (v) => ((S.q = v), drawList()), { placeholder: "Search fields…" }), list)),
          h("div", { class: "row" }, h("span", { class: "grow" }), button("Export", { variant: "primary", icon: "download", onClick: run })),
        ),
      );
    }
    async function run() {
      if (!S.chosen.length) return app.toast("Choose at least one field.");
      await app.store.set(`export.fields.${S.model}`, S.chosen);
      const sc = app.scope();
      let domain = [];
      if (S.scope === "selection" && sc && sc.ids) domain = [["id", "in", sc.ids]];
      else if (S.scope === "search" && sc) domain = sc.domain || [];
      const prog = NS.ui.progress();
      box.append(prog.el);
      try {
        const fields = S.chosen;
        const { records, truncated, total } = await app.client.searchReadAll(S.model, domain, fields, { max: 200000, onProgress: (n, c) => prog.set(n, c, "Reading") });
        let xmlids = {};
        if (S.format === "import") {
          for (const part of NS.chunk(records.map((r) => r.id), 1000)) {
            const rows = await app.client.searchRead("ir.model.data", [["model", "=", S.model], ["res_id", "in", part]], ["module", "name", "res_id"]);
            for (const r of rows) xmlids[r.res_id] = `${r.module}.${r.name}`;
          }
        }
        // names for many2many
        const m2mNames = {};
        for (const n of fields) {
          const f = S.fields[n];
          if (f.type !== "many2many" && f.type !== "one2many") continue;
          const ids = [...new Set(records.flatMap((r) => r[n] || []))];
          m2mNames[n] = {};
          for (const part of NS.chunk(ids, 1000)) for (const r of await app.client.read(f.relation, part, ["display_name"]).catch(() => [])) m2mNames[n][r.id] = r.display_name;
        }
        const header = [...(S.format === "import" ? ["id"] : []), ...fields.map((n) => (S.format === "import" ? n : S.fields[n].string || n))];
        const rows = [header];
        for (const r of records) {
          const line = S.format === "import" ? [xmlids[r.id] || `__export__.${S.model.replace(/\./g, "_")}_${r.id}`] : [];
          for (const n of fields) {
            const f = S.fields[n];
            const v = r[n];
            if (v === false || v === null || v === undefined) line.push(f.type === "boolean" ? (S.format === "csv" ? "False" : false) : null);
            else if (f.type === "many2one") line.push(v[1]);
            else if (f.type === "many2many" || f.type === "one2many") line.push(v.map((id) => m2mNames[n][id] || id).join(", "));
            else if (f.type === "selection") line.push(S.format === "import" ? v : (f.selection.find((s) => s[0] === v) || [v, v])[1]);
            else if (f.type === "date") line.push(S.format === "csv" ? v : { v, t: "date" });
            else if (f.type === "datetime") line.push(S.format === "csv" ? v : { v, t: "datetime" });
            else if (f.type === "monetary" || f.type === "float") line.push(S.format === "csv" ? v : { v, t: f.type === "monetary" ? "money" : "dec" });
            else if (f.type === "html") line.push(NS.schema.display(f, v));
            else line.push(v);
          }
          rows.push(line);
        }
        const name = `${S.model} ${NS.domain.isoDate(new Date())}`;
        if (S.format === "csv") NS.ui.download(NS.csv.write(rows), `${name}.csv`, "text/csv");
        else NS.ui.download(await NS.xlsx.write([{ name: S.model, rows }]), `${name}.xlsx`, NS.ui.XLSX_MIME);
        prog.hide();
        app.toast(`Exported ${records.length.toLocaleString()} records${truncated ? ` (first ${records.length.toLocaleString()} of ${total.toLocaleString()})` : ""}.`);
      } catch (e) {
        prog.hide();
        app.error(e);
      }
    }
    await load();
  }

  /* ================================================================== */
  /* Report -> Excel                                                     */
  /* ================================================================== */

  async function reporter(el, app, model, setModel) {
    const S = { model, reports: [], report: null };
    const box = h("div");
    el.append(box);
    async function load() {
      clear(box);
      box.append(NS.ui.spinner());
      try {
        S.reports = await app.client.searchRead("ir.actions.report", [["model", "=", S.model], ["report_type", "in", ["qweb-pdf", "qweb-html"]]], ["name", "report_name"], { order: "name" });
      } catch (e) {
        clear(box);
        box.append(callout("deny", e.message));
        return;
      }
      S.report = S.reports[0] ? S.reports[0].report_name : null;
      draw();
    }
    function draw() {
      clear(box);
      const sc = app.scope();
      const ids = sc && sc.model === S.model ? sc.ids || null : null;
      box.append(
        h(
          "div",
          { class: "stack" },
          h("p", { class: "muted" }, "Odoo renders the report exactly as for the PDF (same records, language and access rights). Lantern turns its tables into a real spreadsheet: amounts as numbers, dates as dates, one sheet per document, plus an All lines sheet."),
          NS.ui.field("Model", NS.ui.modelPicker(app, S.model, (m) => ((S.model = m), setModel(m), load()))),
          S.reports.length ? NS.ui.field("Report", NS.ui.select(S.reports.map((r) => [r.report_name, r.name]), S.report, (v) => (S.report = v))) : callout("info", "This model has no printable report."),
          ids ? h("p", `Records: ${ids.length === 1 ? "this record" : `${ids.length} selected`}.`) : callout("warn", "Open a record, or select records in a list, to print them."),
          h("div", { class: "row" }, h("span", { class: "grow" }), button("Download as Excel", { variant: "primary", icon: "download", disabled: !ids || !S.report, onClick: () => run(ids) })),
        ),
      );
    }
    async function run(ids) {
      const prog = NS.ui.progress();
      box.append(prog.el);
      prog.text("Rendering the report in Odoo…");
      try {
        const lang = (app.client.session.user_context || {}).lang || "en_US";
        const [l] = await app.client.searchRead("res.lang", [["code", "=", lang]], ["decimal_point", "thousands_sep"], { limit: 1 }).catch(() => [null]);
        const html = await NS.report.fetchHtml(location.origin, S.report, ids);
        const rep = S.reports.find((r) => r.report_name === S.report);
        const sheets = NS.report.convertHtml(html, { decimal: (l && l.decimal_point) || ".", thousands: l ? l.thousands_sep : ",", title: rep.name });
        if (sheets.length > 1) {
          const all = NS.report.allLines(sheets);
          if (all) sheets.unshift(all);
        }
        const names = await app.client.read(S.model, ids.slice(0, 1), ["display_name"]).catch(() => []);
        const base = ids.length === 1 && names[0] ? names[0].display_name : `${rep.name} (${ids.length})`;
        NS.ui.download(await NS.xlsx.write(sheets), `${base.replace(/[\\/:*?"<>|]+/g, "-")}.xlsx`, NS.ui.XLSX_MIME);
        prog.hide();
      } catch (e) {
        prog.hide();
        app.error(e);
      }
    }
    await load();
  }

  (NS.features = NS.features || []).push({ id: "data", label: "Import & Export", icon: "data", order: 60, render });
})();
