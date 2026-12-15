/* Importer: file -> column mapping -> value checks -> relation resolution -> Odoo import.
 *
 * The import itself goes through Odoo's own importer (base_import.import.execute_import),
 * which gives a real dry run (rolled back) with row numbers. Before that, Lantern resolves
 * every relational value itself (exact name, external id, database id, alternate keys such as
 * e-mail, VAT, code or reference, then fuzzy suggestions) and sends the database ids, so
 * nothing is silently linked to the wrong record and conflicts are decided once per value.
 */
(() => {
  "use strict";
  const NS = (globalThis.Lantern = globalThis.Lantern || {});
  const T = () => NS.text;

  const SYNONYMS = {
    name: ["name", "full name", "company", "company name", "customer", "customer name", "vendor", "supplier", "product", "product name", "title", "description"],
    email: ["email", "e-mail", "mail", "email address"],
    phone: ["phone", "telephone", "tel", "phone number", "landline", "work phone"],
    mobile: ["mobile", "cell", "cellphone", "mobile phone", "gsm"],
    street: ["street", "address", "address 1", "address line 1", "street 1"],
    street2: ["street 2", "address 2", "address line 2"],
    city: ["city", "town", "suburb"],
    zip: ["zip", "postcode", "post code", "postal code", "zip code"],
    state_id: ["state", "province", "region", "county"],
    country_id: ["country", "country name", "nation"],
    vat: ["vat", "tax id", "tax number", "abn", "gst number", "vat number", "tin", "ein"],
    website: ["website", "web", "url", "site"],
    ref: ["reference", "ref", "customer code", "account number", "internal reference"],
    default_code: ["sku", "item code", "product code", "internal reference", "part number", "article number", "code"],
    barcode: ["barcode", "ean", "upc", "gtin", "ean13"],
    list_price: ["price", "sales price", "sale price", "list price", "rrp", "unit price"],
    standard_price: ["cost", "cost price", "standard price", "purchase price", "unit cost"],
    categ_id: ["category", "product category"],
    uom_id: ["uom", "unit", "unit of measure", "units"],
    category_id: ["tags", "tag", "labels"],
    parent_id: ["parent", "parent company", "related company"],
    user_id: ["salesperson", "account manager", "owner", "responsible"],
    comment: ["notes", "note", "comments", "remarks"],
    function: ["job", "job title", "position", "role"],
    lang: ["language"],
    is_company: ["is company", "company?", "type"],
    product_qty: ["quantity", "qty"],
    quantity: ["quantity", "qty", "counted", "count"],
    partner_id: ["partner", "customer", "contact", "vendor", "supplier"],
    product_id: ["product", "item", "sku"],
    date_order: ["order date", "date"],
    active: ["active", "enabled"],
  };

  // Fields of the related model tried, in order, to recognise a value (besides its name).
  const ALT_KEYS = {
    "res.partner": ["email", "vat", "ref", "company_registry", "phone"],
    "product.product": ["default_code", "barcode"],
    "product.template": ["default_code", "barcode"],
    "res.country": ["code"],
    "res.country.state": ["code"],
    "res.currency": ["name"],
    "account.account": ["code"],
    "account.journal": ["code"],
    "account.tax": ["description"],
    "res.users": ["login", "email"],
    "uom.uom": [],
    "stock.location": ["complete_name", "barcode"],
    "stock.warehouse": ["code"],
    "res.lang": ["code", "iso_code"],
    "hr.employee": ["work_email", "barcode", "identification_id"],
  };

  /** First row with mostly text and no blanks among its first cells. */
  function detectHeader(rows) {
    for (let i = 0; i < Math.min(rows.length, 10); i++) {
      const r = rows[i] || [];
      const filled = r.filter((c) => c !== null && c !== "" && c !== undefined);
      if (filled.length >= Math.max(1, Math.ceil(r.length * 0.5)) && filled.every((c) => typeof c === "string")) return i;
    }
    return 0;
  }

  const BOOL_TRUE = new Set(["1", "true", "yes", "y", "x", "✓", "✔", "oui", "ja", "si", "sí", "on", "t"]);
  const BOOL_FALSE = new Set(["0", "false", "no", "n", "", "non", "nein", "off", "f", "-"]);

  /** Guess what a column holds (numbers and their decimal mark, dates and their order...). */
  function profile(values) {
    const vals = values.filter((v) => v !== null && v !== undefined && String(v).trim() !== "").slice(0, 500);
    const p = { count: vals.length, numeric: 0, decimalComma: 0, date: 0, dmy: 0, mdy: 0, bool: 0, email: 0, list: 0, distinct: new Set(vals.map(String)).size };
    for (const v of vals) {
      if (typeof v === "number") {
        p.numeric++;
        continue;
      }
      const s = String(v).trim();
      if (/^[-+]?(\d{1,3}([ .,'’]\d{3})*|\d+)([.,]\d+)?$/.test(s.replace(/[€$£¥₹%\s]/g, "")) || /^[-+]?\d+$/.test(s)) {
        p.numeric++;
        if (/\d,\d{1,2}$/.test(s) || /\d\.\d{3},/.test(s)) p.decimalComma++;
      }
      const dm = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/.exec(s);
      if (/^\d{4}-\d{2}-\d{2}/.test(s)) p.date++;
      else if (dm) {
        p.date++;
        if (+dm[1] > 12) p.dmy++;
        if (+dm[2] > 12) p.mdy++;
      }
      if (BOOL_TRUE.has(s.toLowerCase()) || BOOL_FALSE.has(s.toLowerCase())) p.bool++;
      if (T().validEmail(s)) p.email++;
      if (/[,;]/.test(s) && !/^\d/.test(s)) p.list++;
    }
    p.dateOrder = p.dmy && !p.mdy ? "dmy" : p.mdy && !p.dmy ? "mdy" : p.dmy || p.mdy ? "mixed" : "dmy";
    return p;
  }

  function typeFit(field, prof) {
    if (!prof.count) return 0;
    const r = (x) => x / prof.count;
    switch (field.type) {
      case "integer":
      case "float":
      case "monetary":
        return r(prof.numeric) > 0.9 ? 0.15 : r(prof.numeric) < 0.3 ? -0.3 : 0;
      case "date":
      case "datetime":
        return r(prof.date) > 0.8 ? 0.2 : -0.3;
      case "boolean":
        return r(prof.bool) > 0.9 ? 0.15 : -0.2;
      case "char":
        if (/email/.test(field.name)) return r(prof.email) > 0.7 ? 0.2 : -0.1;
        return r(prof.numeric) > 0.95 && !/code|ref|zip|phone|mobile|barcode|vat/.test(field.name) ? -0.05 : 0;
      case "selection":
        return 0;
      default:
        return 0;
    }
  }

  function importable(fields) {
    return Object.keys(fields).filter((n) => {
      const f = fields[n];
      if (["id", "create_uid", "create_date", "write_uid", "write_date", "display_name", "__last_update"].includes(n)) return false;
      if (f.type === "binary" && !/image/.test(n)) return false;
      if (["properties", "properties_definition", "json"].includes(f.type)) return false;
      if (f.readonly && !f.store) return false;
      return f.store !== false || f.company_dependent;
    });
  }

  /**
   * Map headers to fields. Returns [{col, header, field, score, why}], greedily assigning the
   * best (header, field) pairs first so two columns never map to the same field.
   */
  function mapColumns(headers, rows, fields, { remembered = {} } = {}) {
    const names = importable(fields);
    const cands = [];
    headers.forEach((h, col) => {
      const header = String(h || "").trim();
      if (!header) return;
      const prof = profile(rows.map((r) => r[col]));
      const raw = header.replace(/\/(\.?id)$/i, "");
      if (remembered[header] && (fields[remembered[header].split("/")[0]] || remembered[header] === "id")) {
        cands.push({ col, header, field: remembered[header], score: 1, why: "Your earlier choice" });
        return;
      }
      if (/^(id|external id|xml id)$/i.test(header)) {
        cands.push({ col, header, field: "id", score: 1, why: "External ID" });
        return;
      }
      if (/^(\.id|database id|db id)$/i.test(header)) {
        cands.push({ col, header, field: ".id", score: 1, why: "Database ID" });
        return;
      }
      for (const n of names) {
        const f = fields[n];
        let s = 0;
        let why = "";
        if (raw === n || raw.toLowerCase() === n) {
          s = 1;
          why = "Technical name";
        } else if (T().norm(raw) === T().norm(f.string)) {
          s = 0.97;
          why = "Field label";
        } else if ((SYNONYMS[n] || []).includes(T().norm(raw))) {
          s = 0.9;
          why = "Synonym";
        } else {
          const hs = Math.max(T().headerScore(raw, f.string || n), T().headerScore(raw, n.replace(/_id[s]?$/, "").replace(/_/g, " ")));
          const syn = Math.max(0, ...(SYNONYMS[n] || []).map((x) => T().headerScore(raw, x) * 0.95));
          s = Math.max(hs, syn) * 0.8;
          why = "Similar name";
        }
        if (s < 0.35) continue;
        s = Math.max(0, Math.min(1, s + (s < 1 ? typeFit(f, prof) : 0)));
        if (f.required) s += 0.01;
        cands.push({ col, header, field: n + (/\/\.id$/i.test(header) ? "/.id" : /\/id$/i.test(header) ? "/id" : ""), score: s, why });
      }
    });
    cands.sort((a, b) => b.score - a.score);
    const usedCols = new Set();
    const usedFields = new Set();
    const out = headers.map((h, col) => ({ col, header: String(h || ""), field: null, score: 0, why: "", suggestions: [] }));
    for (const c of cands) {
      out[c.col].suggestions.length < 5 && !out[c.col].suggestions.some((s) => s.field === c.field) && out[c.col].suggestions.push(c);
      if (usedCols.has(c.col) || usedFields.has(c.field.split("/")[0])) continue;
      if (c.score < 0.5) continue;
      usedCols.add(c.col);
      usedFields.add(c.field.split("/")[0]);
      Object.assign(out[c.col], { field: c.field, score: c.score, why: c.why, confirmed: c.score >= 0.85 });
    }
    return out;
  }

  const pad = (n) => String(n).padStart(2, "0");

  /** Raw cell -> canonical string for Odoo's CSV importer, or {error}. */
  function convert(field, raw, prof = {}, opts = {}) {
    if (raw === null || raw === undefined || (typeof raw === "string" && raw.trim() === "")) return { value: "" };
    const s = typeof raw === "string" ? raw.trim() : raw;
    switch (field.type) {
      case "integer":
      case "float":
      case "monetary": {
        if (typeof s === "number") return { value: String(field.type === "integer" ? Math.round(s) : s) };
        let t = String(s).replace(/[€$£¥₹\s ]/g, "");
        const pct = t.endsWith("%");
        t = t.replace(/%$/, "");
        const neg = /^\(.*\)$/.test(t);
        t = t.replace(/[()]/g, "");
        const comma = opts.decimalComma !== undefined ? opts.decimalComma : prof.decimalComma > 0;
        t = comma ? t.replace(/[.'’]/g, "").replace(",", ".") : t.replace(/[,'’]/g, "");
        let n = Number(t);
        if (!Number.isFinite(n)) return { error: `"${s}" isn't a number` };
        if (neg) n = -n;
        if (pct && field.type !== "integer") n = n; // keep as written (15% -> 15)
        return { value: String(field.type === "integer" ? Math.round(n) : n) };
      }
      case "boolean": {
        if (typeof s === "boolean") return { value: s ? "1" : "0" };
        if (typeof s === "number") return { value: s ? "1" : "0" };
        const l = s.toLowerCase();
        if (BOOL_TRUE.has(l)) return { value: "1" };
        if (BOOL_FALSE.has(l)) return { value: "0" };
        return { error: `"${s}" isn't yes/no` };
      }
      case "date":
      case "datetime": {
        let y;
        let m;
        let d;
        let rest = "";
        const str = String(s);
        let mm;
        if ((mm = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}:\d{2}(?::\d{2})?))?/.exec(str))) {
          [y, m, d] = [mm[1], mm[2], mm[3]];
          rest = mm[4] || "";
        } else if ((mm = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:[ T](\d{1,2}:\d{2}(?::\d{2})?))?/.exec(str))) {
          const order = opts.dateOrder || prof.dateOrder || "dmy";
          [d, m] = order === "mdy" ? [mm[2], mm[1]] : [mm[1], mm[2]];
          y = mm[3].length === 2 ? (Number(mm[3]) > 69 ? "19" : "20") + mm[3] : mm[3];
          rest = mm[4] || "";
        } else {
          const t = Date.parse(str);
          if (Number.isNaN(t)) return { error: `"${s}" isn't a date` };
          const dt = new Date(t);
          [y, m, d] = [dt.getFullYear(), dt.getMonth() + 1, dt.getDate()];
        }
        if (+m < 1 || +m > 12 || +d < 1 || +d > 31) return { error: `"${s}" isn't a valid date` };
        const date = `${y}-${pad(m)}-${pad(d)}`;
        if (field.type === "date") return { value: date };
        const parts = rest ? rest.split(":").map((x) => pad(Number(x))) : [];
        while (parts.length < 3) parts.push("00");
        const time = parts.slice(0, 3).join(":");
        return { value: `${date} ${time}` };
      }
      case "selection": {
        const sel = field.selection || [];
        const v = String(s);
        const hit = sel.find((x) => x[0] === v) || sel.find((x) => T().norm(x[1]) === T().norm(v)) || sel.find((x) => T().norm(x[0]) === T().norm(v));
        if (hit) return { value: hit[0] };
        const close = sel.map((x) => ({ x, s: T().jaroWinkler(T().norm(x[1]), T().norm(v)) })).sort((a, b) => b.s - a.s)[0];
        return { error: `"${v}" isn't one of: ${sel.map((x) => x[1]).join(", ")}`, suggestion: close && close.s > 0.85 ? close.x[0] : null };
      }
      default:
        return { value: typeof s === "number" && Number.isInteger(s) ? String(s) : String(s) };
    }
  }

  /**
   * Resolve distinct values of a relational column against the related model.
   * Returns Map(value -> {status, id?, candidates?}); status: ok | ambiguous | close | missing.
   */
  async function resolve(client, relation, values, { domain = [], context = {}, signal = null } = {}) {
    const out = new Map();
    const distinct = [...new Set(values.map((v) => String(v).trim()).filter(Boolean))];
    if (!distinct.length) return out;
    const relFields = await client.fieldsGet(relation).catch(() => ({}));
    const alt = (ALT_KEYS[relation] || []).filter((f) => relFields[f]);
    const nameField = relFields.name ? "name" : relFields.display_name ? "display_name" : null;
    const ctx = { active_test: false, ...context };
    // external ids and database ids
    const xmlLike = distinct.filter((v) => /^[a-z0-9_]+\.[a-zA-Z0-9_.-]+$/.test(v) && !/\s/.test(v));
    if (xmlLike.length) {
      const pairs = xmlLike.map((v) => v.split(/\.(.*)/s));
      const rows = await client.searchRead("ir.model.data", ["&", ["model", "=", relation], ["name", "in", pairs.map((p) => p[1])]], ["module", "name", "res_id"]).catch(() => []);
      for (const r of rows) {
        const key = `${r.module}.${r.name}`;
        if (xmlLike.includes(key)) out.set(key, { status: "ok", id: r.res_id, how: "External ID" });
      }
    }
    // exact names (case-insensitive), in chunks
    const remaining = () => distinct.filter((v) => !out.has(v));
    if (nameField) {
      for (const part of NS.chunk(remaining(), 200)) {
        if (signal && signal.aborted) break;
        const dom = [...D_or(part.map((v) => [nameField, "=ilike", v.replace(/([%_\\])/g, "\\$1")])), ...domain];
        const rows = await client.searchRead(relation, dom, [nameField, "active"].filter((f) => relFields[f]), { context: ctx, limit: part.length * 5 }).catch(() => []);
        const by = new Map();
        for (const r of rows) {
          const k = T().norm(r[nameField]);
          if (!by.has(k)) by.set(k, []);
          by.get(k).push(r);
        }
        for (const v of part) {
          const hits = by.get(T().norm(v)) || [];
          const exactCase = hits.filter((h) => String(h[nameField]).trim().toLowerCase() === v.toLowerCase());
          const use = exactCase.length ? exactCase : hits;
          if (use.length === 1) out.set(v, { status: "ok", id: use[0].id, how: "Name", archived: use[0].active === false });
          else if (use.length > 1) {
            const active = use.filter((h) => h.active !== false);
            if (active.length === 1) out.set(v, { status: "ok", id: active[0].id, how: "Name" });
            else out.set(v, { status: "ambiguous", candidates: use.slice(0, 10).map((h) => ({ id: h.id, name: h[nameField] })) });
          }
        }
      }
    }
    // alternate keys (e-mail, code, VAT...)
    for (const f of alt) {
      const rest = remaining();
      if (!rest.length) break;
      for (const part of NS.chunk(rest, 200)) {
        const dom = [...D_or(part.map((v) => [f, "=ilike", v])), ...domain];
        const rows = await client.searchRead(relation, dom, [f, nameField || "display_name"], { context: ctx, limit: part.length * 3 }).catch(() => []);
        for (const v of part) {
          const hits = rows.filter((r) => String(r[f] || "").toLowerCase() === v.toLowerCase());
          if (hits.length === 1) out.set(v, { status: "ok", id: hits[0].id, how: relFields[f].string || f });
          else if (hits.length > 1) out.set(v, { status: "ambiguous", candidates: hits.slice(0, 10).map((h) => ({ id: h.id, name: h[nameField] || h.display_name })) });
        }
      }
    }
    // numeric database ids
    const numeric = remaining().filter((v) => /^\d+$/.test(v));
    if (numeric.length) {
      const ids = await client.search(relation, [["id", "in", numeric.map(Number)]], { context: ctx }).catch(() => []);
      for (const v of numeric) if (ids.includes(Number(v))) out.set(v, { status: "ok", id: Number(v), how: "Database ID" });
    }
    // fuzzy suggestions for the rest. Small tables (countries, tags, units, categories...) are
    // loaded once and compared in full, so transposed letters ("Frnace") still match; name_search
    // only finds substrings and is the fallback for big tables.
    const left = remaining();
    if (!left.length) return out;
    const total = nameField ? await client.searchCount(relation, domain, { context: ctx }).catch(() => Infinity) : Infinity;
    if (total <= 3000) {
      const all = await client.searchRead(relation, domain, [nameField], { context: ctx, limit: 3000 }).catch(() => null);
      if (all) {
        const normed = all.map((r) => ({ id: r.id, name: r[nameField], n: T().norm(r[nameField]) }));
        for (const v of left) {
          const nv = T().norm(v);
          const cands = normed.map((r) => ({ id: r.id, name: r.name, score: T().nameSimilarity(nv, r.n) })).sort((a, b) => b.score - a.score);
          const top = cands.filter((c) => c.score >= 0.75).slice(0, 5);
          if (top.length) out.set(v, { status: "close", candidates: top });
          else out.set(v, { status: "missing", candidates: cands.slice(0, 3).filter((c) => c.score >= 0.5) });
        }
        return out;
      }
    }
    await NS.pool(left, 4, async (v) => {
      const probe = T().norm(v).split(" ").sort((a, b) => b.length - a.length)[0] || v;
      let cands = [];
      try {
        const res = await client.nameSearch(relation, probe.slice(0, Math.max(3, Math.min(probe.length, 6))), { limit: 30, domain, context: ctx });
        cands = res.map(([id, name]) => ({ id, name, score: T().nameSimilarity(T().norm(v), T().norm(name)) }));
      } catch {
        /* model without name_search access */
      }
      cands.sort((a, b) => b.score - a.score);
      const top = cands.filter((c) => c.score >= 0.75).slice(0, 5);
      if (top.length) out.set(v, { status: "close", candidates: top });
      else out.set(v, { status: "missing", candidates: cands.slice(0, 3) });
    });
    return out;
  }

  function D_or(leaves) {
    if (!leaves.length) return [[0, "=", 1]];
    const out = [];
    for (let i = 0; i < leaves.length - 1; i++) out.push("|");
    return out.concat(leaves);
  }

  /** Split a many2many cell ("Tag A, Tag B") into values. */
  function splitList(v) {
    return String(v || "")
      .split(/\s*[,;|]\s*/)
      .map((x) => x.trim())
      .filter(Boolean);
  }

  /** Run Odoo's importer on a CSV text. dryrun=true rolls everything back. */
  async function execute(client, model, { fields, columns, csvText, dryrun = true, limit = 0, skip = 0, context = {}, setEmpty = [], skipRecords = [] }) {
    // base_import keeps `file` in a non-attachment binary column. Up to Odoo 19 that column stores
    // exactly what it is given (so it needs the CSV text itself); Odoo 20 only accepts base64 and
    // decodes it. Start with what the version expects and switch if Odoo refuses.
    const asBase64 = () => {
      const bytes = new TextEncoder().encode(csvText);
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      return btoa(bin);
    };
    const upload = (file) => client.create("base_import.import", { res_model: model, file, file_name: "lantern.csv", file_type: "text/csv" }, { context });
    const b64First = client.version >= 20;
    let wid;
    try {
      wid = await upload(b64First ? asBase64() : csvText);
    } catch (e) {
      if (!/base64/i.test(e.message)) throw e;
      wid = await upload(b64First ? csvText : asBase64());
    }
    const id = Array.isArray(wid) ? wid[0] : wid;
    const options = {
      has_headers: true,
      separator: ",",
      quoting: '"',
      encoding: "utf-8",
      date_format: "%Y-%m-%d",
      datetime_format: "%Y-%m-%d %H:%M:%S",
      float_thousand_separator: "",
      float_decimal_separator: ".",
      advanced: true,
      keep_matches: false,
      limit: limit || 1000000000, // Odoo slices rows[:limit]: 0 would import nothing
      skip: skip || 0,
      import_set_empty_fields: setEmpty,
      import_skip_records: skipRecords,
      name_create_enabled_fields: {},
      fallback_values: {},
      tracking_disable: false,
    };
    const res = await client.call("base_import.import", "execute_import", [[id], fields, columns, options], { dryrun }, { context });
    return res || { ids: [], messages: [] };
  }

  NS.importer = { SYNONYMS, ALT_KEYS, detectHeader, profile, mapColumns, convert, resolve, splitList, execute, importable };
  if (typeof module !== "undefined") module.exports = NS.importer;
})();
