/* Small UI toolkit for the panel (no framework): DOM builder, icons and widgets. */
(() => {
  "use strict";
  const NS = (globalThis.Lantern = globalThis.Lantern || {});

  /** h("div", {class, style, onClick, ...attrs}, ...children) */
  function h(tag, props, ...kids) {
    const el = tag === "svg" || tag === "path" || tag === "circle" || tag === "rect" || tag === "polyline" || tag === "line" ? document.createElementNS("http://www.w3.org/2000/svg", tag) : document.createElement(tag);
    if (props && (typeof props !== "object" || props instanceof Node || Array.isArray(props))) {
      kids.unshift(props);
      props = null;
    }
    for (const [k, v] of Object.entries(props || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === "class") el.setAttribute("class", Array.isArray(v) ? v.filter(Boolean).join(" ") : v);
      else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
      else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === "value" && "value" in el) el.value = v;
      else if (k === "checked" || k === "disabled" || k === "selected" || k === "readOnly" || k === "multiple") el[k] = !!v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    append(el, kids);
    return el;
  }

  function append(el, kids) {
    for (const k of kids.flat(Infinity)) {
      if (k === null || k === undefined || k === false) continue;
      el.append(k instanceof Node ? k : document.createTextNode(String(k)));
    }
    return el;
  }

  function clear(el) {
    while (el.firstChild) el.firstChild.remove();
    return el;
  }

  // 24x24 stroke icons
  const ICONS = {
    home: "M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z",
    health: "M12 21s-7-4.5-9.5-9A5.5 5.5 0 0 1 12 6a5.5 5.5 0 0 1 9.5 6c-2.5 4.5-9.5 9-9.5 9z|M7 12h3l1.5-3 2 6 1.5-3h2",
    merge: "M6 3v6a6 6 0 0 0 6 6h0a6 6 0 0 1 6 6|M18 3v6a6 6 0 0 1-6 6|M15 18l3 3 3-3",
    bulk: "M4 20h4L19 9l-4-4L4 16z|M14 6l4 4|M3 3h7|M3 7h4",
    access: "M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z|M9 12l2 2 4-4",
    diff: "M6 3v12|M18 9v12|M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z|M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6z|M10 6h5a3 3 0 0 1 3 3|M14 18H9a3 3 0 0 1-3-3",
    find: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z|M21 21l-5-5",
    data: "M3 5h18v14H3z|M3 10h18|M3 15h18|M9 5v14",
    console: "M4 5h16v14H4z|M7 9l3 3-3 3|M12 15h5",
    history: "M3 12a9 9 0 1 0 3-6.7L3 8|M3 3v5h5|M12 7v5l3 2",
    close: "M6 6l12 12|M18 6 6 18",
    min: "M5 12h14",
    chevron: "M9 6l6 6-6 6",
    down: "M6 9l6 6 6-6",
    play: "M7 4l13 8-13 8z",
    undo: "M9 14 4 9l5-5|M4 9h11a5 5 0 0 1 0 10h-3",
    download: "M12 3v12|M7 10l5 5 5-5|M4 21h16",
    upload: "M12 21V9|M7 14l5-5 5 5|M4 3h16",
    check: "M5 12l5 5L20 7",
    alert: "M12 3 2 20h20z|M12 9v5|M12 17h.01",
    info: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z|M12 16v-5|M12 8h.01",
    external: "M14 4h6v6|M20 4l-9 9|M18 14v6H4V6h6",
    copy: "M8 8h12v12H8z|M4 16V4h12",
    plus: "M12 5v14|M5 12h14",
    trash: "M4 7h16|M9 7V4h6v3|M6 7l1 13h10l1-13",
    filter: "M3 5h18l-7 8v6l-4 2v-8z",
    sparkle: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z|M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z",
    user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z|M4 21a8 8 0 0 1 16 0",
    settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z|M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0-1.2-2.9H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 2.9-1.2V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 1.2 2.9H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
    lantern: "M9 3h6|M12 3v2|M8 7h8l1 3v7l-1 3H8l-1-3v-7z|M12 10v5|M10.5 13.5 12 15l1.5-1.5",
    camera: "M4 8h3l2-3h6l2 3h3v11H4z|M12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
    file: "M6 3h8l4 4v14H6z|M14 3v4h4",
    stop: "M6 6h12v12H6z",
  };

  function icon(name, size = 16) {
    const svg = h("svg", { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", class: "ico", "aria-hidden": "true" });
    for (const d of (ICONS[name] || ICONS.info).split("|")) svg.append(h("path", { d }));
    return svg;
  }

  function button(label, opts = {}) {
    const { variant = "default", onClick = null, icon: ic = null, disabled = false, title = null, small = false, type = "button" } = opts;
    return h(
      "button",
      { type, class: ["btn", `btn-${variant}`, small && "btn-sm", !label && "btn-icon"], onClick, disabled, title: title || (label ? null : opts.ariaLabel), "aria-label": opts.ariaLabel || null },
      ic ? icon(ic, small ? 14 : 16) : null,
      label ? h("span", label) : null,
    );
  }

  function badge(text, kind = "neutral", title = null) {
    return h("span", { class: `badge badge-${kind}`, title }, text);
  }

  function field(label, control, help = null) {
    return h("label", { class: "field" }, h("span", { class: "field-label" }, label), control, help ? h("span", { class: "field-help" }, help) : null);
  }

  function select(options, value, onChange, attrs = {}) {
    const el = h(
      "select",
      { class: "input", ...attrs, onChange: (e) => onChange && onChange(e.target.value) },
      options.map((o) => {
        const [v, l] = Array.isArray(o) ? o : [o, o];
        return h("option", { value: v, selected: String(v) === String(value) }, l);
      }),
    );
    return el;
  }

  function input(value, onInput, attrs = {}) {
    return h("input", { class: "input", value: value === null || value === undefined ? "" : value, ...attrs, onInput: (e) => onInput && onInput(e.target.value, e) });
  }

  function textarea(value, onInput, attrs = {}) {
    const el = h("textarea", { class: "input mono", ...attrs, onInput: (e) => onInput && onInput(e.target.value, e) });
    el.value = value || "";
    return el;
  }

  function checkbox(label, checked, onChange, attrs = {}) {
    return h("label", { class: "check" }, h("input", { type: "checkbox", checked, ...attrs, onChange: (e) => onChange(e.target.checked) }), h("span", label));
  }

  function segmented(options, value, onChange) {
    return h(
      "div",
      { class: "seg", role: "tablist" },
      options.map(([v, l]) => h("button", { type: "button", class: ["seg-btn", v === value && "active"], role: "tab", "aria-selected": v === value ? "true" : "false", onClick: () => onChange(v) }, l)),
    );
  }

  function spinner(text = "Loading…") {
    return h("div", { class: "loading" }, h("span", { class: "spin" }), h("span", text));
  }

  function empty(title, text = null, action = null) {
    return h("div", { class: "empty" }, icon("lantern", 28), h("div", { class: "empty-title" }, title), text ? h("div", { class: "empty-text" }, text) : null, action);
  }

  function callout(kind, content) {
    const ic = { ok: "check", deny: "close", warn: "alert", fix: "sparkle", info: "info" }[kind] || "info";
    return h("div", { class: `callout callout-${kind}` }, icon(ic, 16), h("div", { class: "callout-body" }, content));
  }

  function progress() {
    const bar = h("div", { class: "progress-bar" });
    const label = h("div", { class: "progress-label" });
    const el = h("div", { class: "progress", hidden: true }, h("div", { class: "progress-track" }, bar), label);
    return {
      el,
      set(done, total, text = "") {
        el.hidden = false;
        const pct = total ? Math.min(100, Math.round((done / total) * 100)) : 0;
        bar.style.width = `${pct}%`;
        label.textContent = `${text ? text + " · " : ""}${done.toLocaleString()} / ${total.toLocaleString()}`;
      },
      text(t) {
        el.hidden = false;
        label.textContent = t;
      },
      hide() {
        el.hidden = true;
      },
    };
  }

  /** Simple table; rows beyond `limit` are revealed with "Show more". */
  function table(columns, rows, { limit = 100, rowClass = null, onRow = null, empty: emptyText = "Nothing to show." } = {}) {
    const wrap = h("div", { class: "table-wrap" });
    let shown = limit;
    function render() {
      clear(wrap);
      if (!rows.length) {
        wrap.append(h("div", { class: "muted pad" }, emptyText));
        return;
      }
      const t = h(
        "table",
        { class: "tbl" },
        h("thead", h("tr", columns.map((c) => h("th", { class: c.class || null, style: c.width ? { width: c.width } : null, title: c.title || null }, c.label)))),
        h(
          "tbody",
          rows.slice(0, shown).map((r, i) =>
            h(
              "tr",
              { class: [rowClass ? rowClass(r) : null, onRow && "clickable"], onClick: onRow ? () => onRow(r, i) : null },
              columns.map((c) => {
                const v = c.render ? c.render(r, i) : r[c.key];
                return h("td", { class: c.class || null }, v === null || v === undefined ? "" : v);
              }),
            ),
          ),
        ),
      );
      wrap.append(t);
      if (rows.length > shown) wrap.append(h("div", { class: "more" }, button(`Show ${Math.min(limit, rows.length - shown)} more of ${(rows.length - shown).toLocaleString()}`, { small: true, onClick: () => ((shown += limit), render()) })));
    }
    render();
    return wrap;
  }

  /** Searchable dropdown: items [{value, label, hint?}] */
  function combo({ items, value = null, placeholder = "Search…", onChange, render = null, allowFree = false, loader = null }) {
    let open = false;
    let q = "";
    let list = items || [];
    let active = 0;
    const box = h("input", { class: "input combo-input", placeholder, autocomplete: "off", spellcheck: "false" });
    const menu = h("div", { class: "combo-menu", hidden: true, role: "listbox" });
    const el = h("div", { class: "combo" }, box, menu);
    const labelOf = (v) => {
      const it = list.find((i) => String(i.value) === String(v)) || (items || []).find((i) => String(i.value) === String(v));
      return it ? it.label : v === null || v === undefined ? "" : String(v);
    };
    box.value = labelOf(value);
    let timer = null;
    async function refresh() {
      if (loader) {
        list = await loader(q);
      } else {
        const nq = NS.text.norm(q);
        list = (items || []).filter((i) => !nq || NS.text.norm(`${i.label} ${i.hint || ""} ${i.value}`).includes(nq)).slice(0, 200);
      }
      active = 0;
      draw();
    }
    function draw() {
      clear(menu);
      menu.hidden = !open;
      if (!open) return;
      if (!list.length) menu.append(h("div", { class: "combo-empty" }, allowFree && q ? `Use "${q}"` : "No match"));
      list.forEach((it, i) =>
        menu.append(
          h(
            "div",
            { class: ["combo-item", i === active && "active"], role: "option", onMousedown: (e) => (e.preventDefault(), pick(it)) },
            render ? render(it) : [h("span", it.label), it.hint ? h("span", { class: "combo-hint" }, it.hint) : null],
          ),
        ),
      );
    }
    function pick(it) {
      value = it.value;
      box.value = it.label;
      open = false;
      draw();
      onChange && onChange(it.value, it);
    }
    box.addEventListener("focus", () => {
      open = true;
      q = "";
      box.select();
      refresh();
    });
    box.addEventListener("blur", () =>
      setTimeout(() => {
        open = false;
        draw();
        if (allowFree && q && box.value === q && !list.some((i) => i.label === q)) onChange && onChange(q, null);
        else box.value = labelOf(value);
      }, 120),
    );
    box.addEventListener("input", () => {
      q = box.value;
      open = true;
      clearTimeout(timer);
      timer = setTimeout(refresh, loader ? 200 : 0);
    });
    box.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") {
        active = Math.min(active + 1, list.length - 1);
        draw();
        e.preventDefault();
      } else if (e.key === "ArrowUp") {
        active = Math.max(active - 1, 0);
        draw();
        e.preventDefault();
      } else if (e.key === "Enter") {
        if (list[active]) pick(list[active]);
        else if (allowFree && q) {
          open = false;
          draw();
          onChange && onChange(q, null);
        }
        e.preventDefault();
      } else if (e.key === "Escape") {
        open = false;
        draw();
        box.blur();
      }
    });
    el.setValue = (v) => {
      value = v;
      box.value = labelOf(v);
    };
    el.focus = () => box.focus();
    return el;
  }

  function modelPicker(app, value, onChange) {
    let models = [];
    const c = combo({
      items: [],
      value,
      placeholder: "Model, e.g. Contact or res.partner",
      onChange,
      loader: async (q) => {
        if (!models.length) models = (await app.schemaApi.listModels()).map((m) => ({ value: m.model, label: m.name, hint: m.model }));
        const nq = NS.text.norm(q);
        const raw = String(q || "").trim().toLowerCase();
        // exact technical name or label first, then names starting with the text, then the rest
        const rank = (m) => (m.value === raw || NS.text.norm(m.label) === nq ? 0 : m.value.startsWith(raw) || NS.text.norm(m.label).startsWith(nq) ? 1 : 2);
        return models
          .filter((m) => !nq || NS.text.norm(`${m.label} ${m.hint}`).includes(nq))
          .map((m) => ({ m, r: rank(m) }))
          .sort((a, b) => a.r - b.r)
          .map((x) => x.m)
          .slice(0, 100);
      },
    });
    c.querySelector("input").value = value || "";
    app.schemaApi.listModels().then((ms) => {
      models = ms.map((m) => ({ value: m.model, label: m.name, hint: m.model }));
      const hit = models.find((m) => m.value === value);
      if (hit) c.querySelector("input").value = `${hit.label}`;
    });
    return c;
  }

  function fieldPicker(fields, value, onChange, { filter = () => true, placeholder = "Field…" } = {}) {
    const items = NS.schema.sortedFields(fields, filter).map((n) => ({ value: n, label: fields[n].string || n, hint: `${n} · ${fields[n].type}` }));
    return combo({ items, value, onChange, placeholder });
  }

  function recordPicker(app, model, value, onChange, { placeholder = "Search…", domain = [], multi = false } = {}) {
    return combo({
      items: [],
      value,
      placeholder,
      onChange,
      loader: async (q) => {
        try {
          const res = await app.client.nameSearch(model, q, { limit: 12, domain });
          return res.map(([id, name]) => ({ value: id, label: name, hint: `#${id}` }));
        } catch (e) {
          return [];
        }
      },
    });
  }

  function download(data, filename, mime = "application/octet-stream") {
    const blob = data instanceof Blob ? data : new Blob([data], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = h("a", { href: url, download: filename, style: { display: "none" } });
    document.body.append(a);
    a.click();
    setTimeout(() => {
      a.remove();
      URL.revokeObjectURL(url);
    }, 2000);
  }

  const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const ta = h("textarea", { style: { position: "fixed", opacity: "0" } });
      ta.value = text;
      document.body.append(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    }
  }

  function fmtDate(ts) {
    const d = new Date(ts);
    return d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  }

  function details(summary, content, open = false) {
    return h("details", { class: "details", open }, h("summary", summary), h("div", { class: "details-body" }, content));
  }

  function card(title, body, actions = null, extra = {}) {
    return h("section", { class: ["card", extra.class] }, title ? h("header", { class: "card-head" }, h("h3", title), actions ? h("div", { class: "card-actions" }, actions) : null) : null, h("div", { class: "card-body" }, body));
  }

  function pickFile(accept) {
    return new Promise((resolve) => {
      const inp = h("input", { type: "file", accept, style: { display: "none" } });
      inp.addEventListener("change", () => {
        resolve(inp.files[0] || null);
        inp.remove();
      });
      document.body.append(inp);
      inp.click();
    });
  }

  NS.ui = { h, append, clear, icon, button, badge, field, select, input, textarea, checkbox, segmented, spinner, empty, callout, progress, table, combo, modelPicker, fieldPicker, recordPicker, download, XLSX_MIME, copy, fmtDate, details, card, pickFile, ICONS };
})();
