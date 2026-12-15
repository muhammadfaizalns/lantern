/* ORM Console: Odoo calls in Python syntax, run with your own session and rights. */
(() => {
  "use strict";
  const NS = globalThis.Lantern;
  const { h, clear, button, badge, callout } = NS.ui;
  const py = NS.py;

  const REFUSED = new Set(["sudo", "with_user"]);
  const COMMANDS = { create: (v) => [0, 0, v], update: (id, v) => [1, id, v], delete: (id) => [2, id, 0], unlink: (id) => [3, id, 0], link: (id) => [4, id, 0], clear: () => [5, 0, 0], set: (ids) => [6, 0, ids] };

  const EXAMPLES = [
    "res.users.browse(uid).read(['name', 'login', 'company_id'])",
    "res.partner.search_read([('is_company', '=', True)], ['name', 'email', 'country_id'], limit=10)",
    "GROUPED",
    "res.partner.search_count([('customer_rank', '>', 0)])",
    "res.partner.fields_get(['name', 'email'], attributes=['string', 'type', 'required'])",
    "res.partner.browse(_).read(['display_name'])",
    "res.partner.with_context(lang='fr_FR').browse([1]).read(['name'])",
    "PARAM",
  ];

  // Grouped totals: formatted_read_group from Odoo 19 on (Odoo 20 changed what read_group returns).
  function examplesFor(version) {
    const grouped = version >= 19
      ? "env['sale.order'].formatted_read_group([('state', '=', 'sale')], ['partner_id'], ['amount_total:sum'])"
      : "env['sale.order'].read_group([('state', '=', 'sale')], ['amount_total:sum'], ['partner_id'], lazy=False)";
    // Odoo 20 replaced get_param/set_param with typed getters and setters
    const param = version >= 20 ? "ir.config_parameter.get_str('web.base.url')" : "ir.config_parameter.get_param('web.base.url')";
    return EXAMPLES.map((e) => (e === "GROUPED" ? grouped : e === "PARAM" ? param : e));
  }

  class ConsoleError extends Error {}

  /**
   * Compile a parsed expression into a call plan:
   * [{model, method, ids|null, args, kwargs, context, idsFrom: planIndex|null}]
   */
  function compile(src, scope) {
    const tree = py.parse(src);
    const steps = [];
    const env = {
      ...scope,
      True: true,
      False: false,
      None: null,
      Command: Object.fromEntries(Object.entries(COMMANDS).map(([k, f]) => [k, (args) => f(...args)])),
    };
    function lit(n) {
      return py.evaluate(n, env);
    }
    function modelPath(n) {
      if (n.t === "name") return n.id;
      if (n.t === "attr") {
        const base = modelPath(n.obj);
        return base === null ? null : `${base}.${n.name}`;
      }
      return null;
    }
    // receiver -> {model, ids, context}
    function receiver(n) {
      if (n.t === "index" && n.obj.t === "name" && n.obj.id === "env") return { model: lit(n.key), ids: null, context: {} };
      const path = modelPath(n);
      if (path) return { model: path, ids: null, context: {} };
      if (n.t === "call" && n.fn.t === "attr") {
        const name = n.fn.name;
        const r = receiver(n.fn.obj);
        if (REFUSED.has(name)) throw new ConsoleError(`${name}() isn't available: Lantern runs every call as you, with your access rights.`);
        if (name === "browse") {
          const v = n.args.length ? lit(n.args[0]) : [];
          return { ...r, ids: Array.isArray(v) ? v.flat() : v === null || v === false ? [] : [v] };
        }
        if (name === "with_context") {
          const ctx = n.args.length ? lit(n.args[0]) : {};
          const kw = Object.fromEntries(Object.entries(n.kwargs).map(([k, v]) => [k, lit(v)]));
          return { ...r, context: { ...r.context, ...ctx, ...kw } };
        }
        if (name === "with_company") {
          const c = lit(n.args[0]);
          return { ...r, context: { ...r.context, allowed_company_ids: [c] } };
        }
        // any other call: run it first, its result (ids) becomes the recordset
        const idx = plan(n);
        return { model: steps[idx].model, ids: null, idsFrom: idx, context: steps[idx].context };
      }
      throw new ConsoleError("Start with a model (res.partner.…) or env['model'].");
    }
    function plan(n) {
      if (n.t !== "call" || n.fn.t !== "attr") throw new ConsoleError("Write a call such as res.partner.search_read([...], ['name']).");
      const method = n.fn.name;
      if (REFUSED.has(method)) throw new ConsoleError(`${method}() isn't available: Lantern runs every call as you, with your access rights.`);
      if (method === "browse" || method === "with_context" || method === "with_company") {
        const r = receiver(n);
        steps.push({ model: r.model, method: "__records__", ids: r.ids, idsFrom: r.idsFrom ?? null, args: [], kwargs: {}, context: r.context });
        return steps.length - 1;
      }
      const r = receiver(n.fn.obj);
      const args = n.args.map(lit);
      const kwargs = Object.fromEntries(Object.entries(n.kwargs).map(([k, v]) => [k, lit(v)]));
      const ctx = { ...r.context, ...(kwargs.context || {}) };
      delete kwargs.context;
      steps.push({ model: r.model, method, ids: r.ids, idsFrom: r.idsFrom ?? null, args, kwargs, context: ctx });
      return steps.length - 1;
    }
    plan(tree);
    return steps;
  }

  function toIds(result) {
    if (Array.isArray(result)) return result.map((x) => (x && typeof x === "object" && "id" in x ? x.id : Array.isArray(x) ? x[0] : x)).filter((x) => typeof x === "number");
    if (typeof result === "number") return [result];
    return [];
  }

  async function render(el, app) {
    const S = { text: (await app.store.get("console.draft", "")) || examplesFor(app.client.version)[0], view: "table", last: [], history: (await app.store.get("console.history", [])) || [], hIndex: -1, models: null };
    const editor = NS.ui.textarea(S.text, (v) => ((S.text = v), app.store.set("console.draft", v)), { rows: 4, spellcheck: "false", "aria-label": "Python expression", style: { minHeight: "88px" } });
    const hint = h("div", { class: "muted small" });
    const suggest = h("div", { class: "row", style: { gap: "4px", minHeight: "0" } });
    const out = h("div");
    let histEl;
    const examples = NS.ui.select([["", "Examples…"], ...examplesFor(app.client.version).map((e) => [e, e.length > 60 ? e.slice(0, 57) + "…" : e])], "", (v) => v && ((editor.value = v), (S.text = v), editor.focus()), { style: { width: "auto", maxWidth: "190px" } });
    el.append(
      editor,
      suggest,
      h("div", { class: "row", style: { margin: "8px 0" } }, button("Run", { variant: "primary", icon: "play", onClick: run }), h("span", { class: "muted small" }, h("span", { class: "kbd" }, "Enter"), " run · ", h("span", { class: "kbd" }, "Shift+Enter"), " new line · ", h("span", { class: "kbd" }, "Tab"), " complete · ", h("span", { class: "kbd" }, "Alt+↑↓"), " history"), h("span", { class: "grow" }), examples),
      hint,
      out,
      historyBox(),
    );

    function depth(text) {
      let d = 0;
      let q = null;
      for (const c of text) {
        if (q) {
          if (c === q) q = null;
          continue;
        }
        if (c === "'" || c === '"') q = c;
        else if ("([{".includes(c)) d++;
        else if (")]}".includes(c)) d--;
      }
      return d;
    }

    editor.addEventListener("keydown", async (e) => {
      if (e.key === "Enter" && !e.shiftKey && (e.ctrlKey || e.metaKey || depth(editor.value.slice(0, editor.selectionStart)) <= 0)) {
        e.preventDefault();
        run();
      } else if (e.key === "Tab") {
        e.preventDefault();
        await complete(true);
      } else if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        e.preventDefault();
        if (!S.history.length) return;
        S.hIndex = Math.max(-1, Math.min(S.history.length - 1, S.hIndex + (e.key === "ArrowUp" ? 1 : -1)));
        editor.value = S.hIndex < 0 ? S.text : S.history[S.hIndex].text;
      }
    });
    editor.addEventListener("input", () => complete(false));

    const METHODS = ["search_read", "search", "search_count", "read", "write", "create", "unlink", "browse", "name_search", "fields_get", "read_group", "formatted_read_group", "default_get", "copy", "with_context", "with_company", "action_archive", "action_unarchive", "check_access_rights", "has_access", "get_param", "set_param", "get_str", "get_bool", "get_int", "get_float", "set_str", "set_bool", "set_int", "set_float"].filter(
      (m) => !(app.client.version >= 20 && ["check_access_rights", "get_param", "set_param"].includes(m)) && !(app.client.version < 20 && /^[gs]et_(str|bool|int|float)$/.test(m)) && !(app.client.version < 18 && m === "has_access") && !(app.client.version < 19 && m === "formatted_read_group"),
    );

    async function complete(apply) {
      clear(suggest);
      const pos = editor.selectionStart;
      const before = editor.value.slice(0, pos);
      const m = /([A-Za-z_][\w.]*)$/.exec(before);
      if (!m) return;
      const word = m[1];
      if (!S.models) S.models = (await app.schemaApi.listModels()).map((x) => x.model);
      let items;
      const dot = word.lastIndexOf(".");
      const isModelPrefix = S.models.some((x) => x.startsWith(word));
      if (isModelPrefix) items = S.models.filter((x) => x.startsWith(word)).slice(0, 12);
      else if (dot > 0 && S.models.includes(word.slice(0, dot))) items = METHODS.filter((x) => x.startsWith(word.slice(dot + 1))).map((x) => `${word.slice(0, dot)}.${x}`);
      else return;
      if (!items.length) return;
      const put = (val) => {
        editor.value = before.slice(0, before.length - word.length) + val + editor.value.slice(pos);
        const p = before.length - word.length + val.length;
        editor.setSelectionRange(p, p);
        S.text = editor.value;
        clear(suggest);
        editor.focus();
      };
      if (apply) {
        if (items.length === 1) return put(items[0]);
        let common = items[0];
        for (const it of items) while (!it.startsWith(common)) common = common.slice(0, -1);
        if (common.length > word.length) return put(common);
      }
      if (word.length >= 2) for (const it of items.slice(0, 8)) suggest.append(button(it, { small: true, variant: "ghost", onClick: () => put(it) }));
    }

    async function run() {
      const text = editor.value.trim();
      if (!text) return;
      clear(out);
      clear(hint);
      let steps;
      try {
        steps = compile(text, { uid: app.client.uid, _: S.last[0], __: S.last[1] });
      } catch (e) {
        out.append(callout("deny", h("div", h("strong", e.name === "PySyntaxError" ? "Syntax error: " : ""), e.message, e.pos !== undefined ? h("pre", { class: "code", style: { marginTop: "6px" } }, `${text.split("\n").join("\n")}\n${" ".repeat(Math.max(0, posInLine(text, e.pos)))}^`) : null)));
        return;
      }
      // confirmation for anything that may write
      const writes = steps.filter((s) => s.method !== "__records__" && !NS.rpc.isReadMethod(s.method) && !["get_param", "get_str", "get_bool", "get_int", "get_float", "name_search", "check_access_rights", "has_access", "get_views", "default_get"].includes(s.method));
      if (writes.length && app.settings.confirmWrites !== false) {
        const s = writes[0];
        const n = s.ids ? s.ids.length : s.idsFrom !== null ? "the" : null;
        const ok = await app.confirm({
          title: `Run ${s.method} on ${s.model}?`,
          body: h("div", h("p", `This may change data on database `, h("strong", app.client.db), n ? ` (${n} record${n === 1 ? "" : "s"}).` : "."), h("pre", { class: "code" }, text)),
          confirmLabel: "Run it",
          danger: /unlink|write|create/.test(s.method),
        });
        if (!ok) return;
      }
      out.append(NS.ui.spinner("Running…"));
      const t0 = performance.now();
      let result;
      try {
        const results = [];
        for (const s of steps) {
          let ids = s.ids;
          if (s.idsFrom !== null) ids = toIds(results[s.idsFrom]);
          if (s.method === "__records__") {
            results.push(ids || []);
            continue;
          }
          const args = ids !== null && ids !== undefined ? [ids, ...s.args] : s.args;
          results.push(await app.client.call(s.model, s.method, args, s.kwargs, { context: s.context }));
        }
        result = results[results.length - 1];
        const ms = Math.round(performance.now() - t0);
        S.last = [result, S.last[0]];
        pushHistory(text, true, ms);
        clear(out);
        showResult(result, ms, steps[steps.length - 1]);
      } catch (e) {
        pushHistory(text, false, Math.round(performance.now() - t0));
        clear(out);
        out.append(callout("deny", h("div", h("strong", `${e.title || "Error"}: `), e.message)));
        if (e.debug) out.append(NS.ui.details("Server traceback", h("pre", { class: "code" }, e.debug)));
      }
    }

    function posInLine(text, pos) {
      const before = text.slice(0, pos);
      return pos - (before.lastIndexOf("\n") + 1) + (text.split("\n").length > 1 ? 0 : 0);
    }

    async function pushHistory(text, ok, ms) {
      S.history = [{ text, ok, ms, ts: Date.now() }, ...S.history.filter((x) => x.text !== text)].slice(0, 200);
      S.hIndex = -1;
      await app.store.set("console.history", S.history);
      drawHistory();
    }

    function showResult(result, ms, step) {
      const isRecords = Array.isArray(result) && result.length && result.every((x) => x && typeof x === "object" && !Array.isArray(x));
      const views = [
        ...(isRecords ? [["table", "Table"]] : []),
        ["json", "JSON"],
        ["python", "Python"],
      ];
      if (!views.some((v) => v[0] === S.view)) S.view = views[0][0];
      const body = h("div");
      const summary = Array.isArray(result) ? `${result.length} item${result.length === 1 ? "" : "s"}` : typeof result;
      out.append(
        h(
          "div",
          { class: "row", style: { margin: "6px 0" } },
          badge(`${ms} ms`, "neutral"),
          badge(summary, "info"),
          h("span", { class: "grow" }),
          NS.ui.segmented(views, S.view, (v) => ((S.view = v), drawBody())),
          button("", { small: true, variant: "ghost", icon: "copy", ariaLabel: "Copy", title: "Copy the result", onClick: async () => (await NS.ui.copy(S.view === "python" ? py.repr(result, { indent: 4 }) : JSON.stringify(result, null, 2))) && app.toast("Copied.") }),
          button("Script", { small: true, variant: "ghost", icon: "file", title: "Copy as a Python XML-RPC script", onClick: async () => (await NS.ui.copy(script(step))) && app.toast("Python script copied.") }),
          isRecords && step && step.model ? button("", { small: true, variant: "ghost", icon: "external", ariaLabel: "Open in Odoo", title: "Open these records in Odoo", onClick: () => app.open(step.model, { ids: toIds(result), name: "Console result" }) }) : null,
        ),
        body,
      );
      function drawBody() {
        clear(body);
        if (S.view === "table" && isRecords) {
          const cols = [...new Set(result.flatMap((r) => Object.keys(r)))].slice(0, 30);
          body.append(NS.ui.table(cols.map((c) => ({ label: c, render: (r) => cellOf(r[c]) })), result, { limit: 100 }));
        } else if (S.view === "python") body.append(h("pre", { class: "code result-json" }, py.repr(result, { indent: 4 })));
        else body.append(h("pre", { class: "code result-json" }, JSON.stringify(result, null, 2)));
      }
      drawBody();
    }

    function cellOf(v) {
      if (v === false || v === null || v === undefined) return h("span", { class: "muted" }, String(v === undefined ? "" : py.repr(v)));
      if (Array.isArray(v) && v.length === 2 && typeof v[0] === "number" && typeof v[1] === "string") return h("span", v[1], h("span", { class: "muted small" }, ` #${v[0]}`));
      if (typeof v === "object") return h("span", { class: "mono small" }, JSON.stringify(v).slice(0, 120));
      return String(v).slice(0, 300);
    }

    function script(step) {
      if (!step) return "";
      const args = step.ids ? [step.ids, ...step.args] : step.args;
      const kw = { ...step.kwargs, ...(Object.keys(step.context || {}).length ? { context: step.context } : {}) };
      return `import xmlrpc.client

url = "${location.origin}"
db = "${app.client.db}"
username = "YOUR_LOGIN"
password = "YOUR_API_KEY"

uid = xmlrpc.client.ServerProxy(f"{url}/xmlrpc/2/common").authenticate(db, username, password, {})
models = xmlrpc.client.ServerProxy(f"{url}/xmlrpc/2/object", allow_none=True)
result = models.execute_kw(db, uid, password, ${py.repr(step.model)}, ${py.repr(step.method === "__records__" ? "read" : step.method)}, ${py.repr(args)}, ${py.repr(kw)})
print(result)
`;
    }

    function historyBox() {
      histEl = h("div");
      drawHistory();
      return histEl;
    }
    function drawHistory() {
      if (!histEl) return;
      clear(histEl);
      if (!S.history.length) return;
      const list = h("div", { style: { maxHeight: "30vh", overflow: "auto" } });
      let q = "";
      const draw = () => {
        clear(list);
        for (const it of S.history.filter((x) => !q || x.text.toLowerCase().includes(q)).slice(0, 60))
          list.append(h("div", { class: "hist-item", onClick: () => ((editor.value = it.text), (S.text = it.text), editor.focus()) }, h("span", { class: it.ok ? "ok-text" : "bad-text" }, it.ok ? "✓" : "✕"), h("span", { class: "mono small grow", style: { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, it.text), h("span", { class: "muted small" }, `${it.ms} ms`)));
      };
      draw();
      histEl.append(NS.ui.details(`History (${S.history.length})`, h("div", { class: "stack", style: { gap: "6px" } }, NS.ui.input("", (v) => ((q = v.toLowerCase()), draw()), { placeholder: "Search history…" }), list)));
    }

    setTimeout(() => editor.focus(), 50);
  }

  (NS.features = NS.features || []).push({ id: "console", label: "ORM Console", icon: "console", order: 70, render, compile });
})();
