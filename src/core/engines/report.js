/* Report to Excel: any Odoo PDF report (invoice, order, delivery slip...) rendered as HTML by
 * Odoo itself, then turned into a workbook: one sheet per document, tables as typed cells
 * (numbers in the user's number format, dates as dates), header blocks above the lines, and an
 * "All lines" sheet when several documents are printed together.
 */
(() => {
  "use strict";
  const NS = (globalThis.Lantern = globalThis.Lantern || {});

  /** Number parser for the user's language (decimal point and thousands separator). */
  function numberParser({ decimal = ".", thousands = "," } = {}) {
    const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return (text) => {
      let s = String(text || "").replace(/ | /g, " ").trim();
      if (!s || s.length > 40) return null;
      if (/^[A-Z]{2,}[\d/-]/.test(s) || /\d{4}-\d{2}-\d{2}/.test(s)) return null; // references, dates
      let neg = false;
      if (/^\(.*\)$/.test(s)) {
        neg = true;
        s = s.slice(1, -1);
      }
      const pct = /%$/.test(s);
      s = s.replace(/[%]/g, "");
      // currency symbols and unit words around the number
      const m = /^([^\d\-+]*?)\s*([-+\u2212]?\s*[\d][\d\s.,'\u2019]*)\s*([^\d]*)$/.exec(s);
      if (!m) return null;
      const before = m[1].trim();
      const after = m[3].trim();
      if (before.length > 4 || after.length > 12) return null;
      let num = m[2].replace(/\u2212/g, "-").replace(/\s/g, "");
      if (thousands) num = num.replace(new RegExp(escRe(thousands === " " ? " " : thousands), "g"), "");
      num = num.replace(/['\u2019]/g, "");
      if (decimal !== ".") num = num.replace(decimal, ".");
      if (!/^[-+]?\d+(\.\d+)?$/.test(num)) return null;
      let v = Number(num);
      if (neg) v = -v;
      if (pct) v /= 100;
      return { value: v, pct, unit: after && !/^[$€£¥₹]$|^[A-Z]{3}$/.test(after) ? after : "", money: /[$€£¥₹]|^[A-Z]{3}$/.test(before + after) };
    };
  }

  function cellText(el) {
    return (el.innerText !== undefined && el.innerText !== "" ? el.innerText : el.textContent || "").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
  }

  /** One HTML table -> rows of typed cells (thead rows bold). */
  function tableRows(table, parseNum) {
    const rows = [];
    let codeCols = new Set();
    const trs = [...table.querySelectorAll(":scope > thead > tr, :scope > tbody > tr, :scope > tfoot > tr, :scope > tr")];
    for (const tr of trs) {
      if (tr.closest("table") !== table) continue;
      const isHead = tr.parentElement && tr.parentElement.tagName === "THEAD";
      const strong = isHead || tr.classList.contains("o_total") || tr.classList.contains("o_subtotal") || !!tr.querySelector("strong, b") && tr.querySelectorAll("td strong, td b").length >= Math.max(1, tr.children.length / 2);
      const row = [];
      for (const td of tr.children) {
        if (!/^(TD|TH)$/.test(td.tagName)) continue;
        if (td.classList.contains("d-none") && !/d-(sm|md|lg)-table-cell/.test(td.className)) continue;
        const text = cellText(td);
        let cell = { v: text || null, t: isHead ? "header" : strong ? "bold" : "text" };
        if (!isHead && text) {
          const n = parseNum(text);
          const col = row.length;
          if (n && !codeCols.has(col) && !(/^\d{4,}$/.test(text.replace(/\s/g, "")) && !/[.,]/.test(text))) {
            cell = { v: n.value, t: n.pct ? "pct" : n.money ? (strong ? "boldMoney" : "money") : Number.isInteger(n.value) ? "int" : "dec" };
          }
        }
        const span = Number(td.getAttribute("colspan") || 1);
        row.push(cell);
        for (let k = 1; k < span; k++) row.push(null);
      }
      if (isHead) {
        // columns whose header suggests codes stay text
        codeCols = new Set(row.map((c, i) => (c && /\b(code|ref|reference|number|account|lot|serial|barcode|sku)\b/i.test(String(c.v)) ? i : -1)).filter((i) => i >= 0));
      }
      if (row.some((c) => c && c.v !== null && c.v !== "")) rows.push(row);
    }
    return rows;
  }

  /** HTML report document -> [{name, rows}] (one per printed page/document). */
  function convertHtml(html, { decimal, thousands, title = "Report" } = {}) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const parseNum = numberParser({ decimal, thousands });
    let pages = [...doc.querySelectorAll("div.page, article .page, .article .page")];
    if (!pages.length) pages = [doc.body];
    const sheets = [];
    for (const page of pages) {
      const rows = [];
      const heading = page.querySelector("h1, h2, h3");
      const name = heading ? cellText(heading).replace(/\s+/g, " ").slice(0, 60) : `${title} ${sheets.length + 1}`;
      if (heading) rows.push([{ v: cellText(heading), t: "title" }], []);
      // address and info blocks before the first table
      const firstTable = page.querySelector("table");
      const blocks = [...page.querySelectorAll("address, [name=address], #informations > div, .o_report_layout_standard .row > div, div[name] > strong")].filter(
        (el) => !el.closest("table") && (!firstTable || el.compareDocumentPosition(firstTable) & Node.DOCUMENT_POSITION_FOLLOWING),
      );
      const seen = new Set();
      for (const b of blocks) {
        const t = cellText(b);
        if (!t || seen.has(t) || t.length > 400) continue;
        seen.add(t);
        const parts = t.split("\n").map((x) => x.trim()).filter(Boolean);
        if (parts.length === 2 && parts[0].length < 40) rows.push([{ v: parts[0], t: "bold" }, parseNum(parts[1]) ? { v: parseNum(parts[1]).value, t: "money" } : parts[1]]);
        else rows.push([parts.join("\n")]);
      }
      if (rows.length) rows.push([]);
      const tables = [...page.querySelectorAll("table")].filter((t) => !t.parentElement.closest("table"));
      for (const t of tables) {
        const tr = tableRows(t, parseNum);
        if (!tr.length) continue;
        rows.push(...tr, []);
      }
      if (!tables.length) {
        for (const line of cellText(page).split("\n")) if (line.trim()) rows.push([line.trim()]);
      }
      sheets.push({ name, rows, header: false, freeze: 0, filter: false });
    }
    return sheets;
  }

  /** Combine the main line tables of several documents into one filterable sheet. */
  function allLines(sheets) {
    const out = [];
    let header = null;
    for (const s of sheets) {
      const hi = s.rows.findIndex((r) => r.length > 2 && r.every((c) => !c || c.t === "header"));
      if (hi < 0) continue;
      const h = s.rows[hi].map((c) => (c ? String(c.v || "") : ""));
      if (!header) {
        header = ["Document", ...h];
        out.push(header);
      }
      for (let i = hi + 1; i < s.rows.length; i++) {
        const r = s.rows[i];
        if (!r.length) break;
        if (r.some((c) => c && (c.t === "bold" || c.t === "boldMoney" || c.t === "header"))) continue;
        const mapped = header.slice(1).map((name) => {
          const j = h.indexOf(name);
          return j >= 0 ? r[j] || null : null;
        });
        out.push([s.name, ...mapped]);
      }
    }
    return out.length > 1 ? { name: "All lines", rows: out } : null;
  }

  async function fetchHtml(origin, reportName, ids, context = {}) {
    const url = new URL(`/report/html/${reportName}/${ids.join(",")}`, origin);
    if (Object.keys(context).length) url.searchParams.set("context", JSON.stringify(context));
    const doFetch = typeof content !== "undefined" && content && content.fetch ? content.fetch.bind(content) : fetch;
    const res = await doFetch(url.href, { credentials: "same-origin" });
    if (!res.ok) throw new Error(`Odoo answered ${res.status} for this report.`);
    return res.text();
  }

  NS.report = { numberParser, convertHtml, allLines, fetchHtml, tableRows };
  if (typeof module !== "undefined") module.exports = NS.report;
})();
