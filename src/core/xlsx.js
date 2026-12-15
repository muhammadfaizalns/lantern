/* .xlsx reader and writer.
 *
 * Reader: every sheet as rows of JS values (numbers, strings, booleans, ISO dates for cells
 * with a date format), shared and inline strings, merged header cells left as-is.
 * Writer: typed cells (numbers, dates, datetimes, booleans, text), bold shaded header,
 * number/currency/percent/date formats, frozen header row, autofilter, column widths,
 * list validations (dropdowns) and several sheets.
 */
(() => {
  "use strict";
  const NS = (globalThis.Lantern = globalThis.Lantern || {});
  const zip = NS.zip || (typeof require !== "undefined" ? require("./zip.js") : null);

  const esc = (s) =>
    String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      // characters XML 1.0 forbids
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");

  const unesc = (s) =>
    s
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
      .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
      .replace(/&amp;/g, "&");

  function colName(i) {
    let s = "";
    i += 1;
    while (i > 0) {
      const m = (i - 1) % 26;
      s = String.fromCharCode(65 + m) + s;
      i = Math.floor((i - 1) / 26);
    }
    return s;
  }

  function colIndex(ref) {
    const letters = /^[A-Z]+/.exec(ref)[0];
    let n = 0;
    for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
    return n - 1;
  }

  const EPOCH = Date.UTC(1899, 11, 30);
  const serialToISO = (v, withTime) => {
    const ms = EPOCH + Math.round(v * 86400000);
    const iso = new Date(ms).toISOString();
    return withTime ? iso.slice(0, 19).replace("T", " ") : iso.slice(0, 10);
  };
  const isoToSerial = (s) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(s);
    if (!m) return null;
    const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
    return (ms - EPOCH) / 86400000;
  };

  const BUILTIN_DATE_FMTS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57]);

  function attr(tag, name) {
    const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
    return m ? unesc(m[1]) : null;
  }

  function textOf(xml) {
    // concatenates <t> runs (rich text), ignoring phonetic <rPh>
    let out = "";
    const clean = xml.replace(/<rPh[\s\S]*?<\/rPh>/g, "");
    const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t\s*\/>/g;
    let m;
    while ((m = re.exec(clean))) out += m[1] ? unesc(m[1]) : "";
    return out;
  }

  /** bytes -> {sheets: [{name, rows: any[][]}]} */
  async function read(buf) {
    const files = zip.read(buf);
    const get = async (name) => (files.has(name) ? files.get(name).text() : null);
    const wb = await get("xl/workbook.xml");
    if (!wb) throw new Error("This file isn't an Excel workbook.");
    const rels = (await get("xl/_rels/workbook.xml.rels")) || "";
    const relMap = {};
    for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) relMap[attr(m[0], "Id")] = attr(m[0], "Target");
    const shared = [];
    const sst = await get("xl/sharedStrings.xml");
    if (sst) for (const m of sst.matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(textOf(m[1]));
    // styles: which cellXfs are dates
    const dateStyles = new Set();
    const styles = await get("xl/styles.xml");
    if (styles) {
      const custom = {};
      for (const m of styles.matchAll(/<numFmt\b[^>]*\/>/g)) custom[attr(m[0], "numFmtId")] = attr(m[0], "formatCode") || "";
      const xfs = /<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles);
      if (xfs) {
        let i = 0;
        for (const m of xfs[1].matchAll(/<xf\b[^>]*?(?:\/>|>[\s\S]*?<\/xf>)/g)) {
          const id = Number(attr(m[0], "numFmtId") || 0);
          const code = custom[id];
          const isDate = BUILTIN_DATE_FMTS.has(id) || (code && /(^|[^"\\])[dmyhs]/i.test(code.replace(/"[^"]*"/g, "").replace(/\[[^\]]*\]/g, "")));
          if (isDate) dateStyles.add(i);
          i++;
        }
      }
    }
    const sheets = [];
    for (const m of wb.matchAll(/<sheet\b[^>]*\/>/g)) {
      const name = attr(m[0], "name");
      const rid = attr(m[0], "r:id");
      let target = relMap[rid] || "";
      target = target.startsWith("/") ? target.slice(1) : "xl/" + target.replace(/^\.\//, "");
      const xml = await get(target);
      if (!xml) continue;
      const rows = [];
      for (const rm of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
        const r = Number(attr(rm[0], "r")) - 1;
        const row = [];
        for (const cm of rm[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
          const tag = "<c" + cm[1] + ">";
          const ref = attr(tag, "r");
          const t = attr(tag, "t");
          const s = Number(attr(tag, "s") || 0);
          const inner = cm[2] || "";
          const vm = /<v>([\s\S]*?)<\/v>/.exec(inner);
          let v = null;
          if (t === "s") v = vm ? shared[Number(vm[1])] : null;
          else if (t === "inlineStr") v = textOf(inner);
          else if (t === "str") v = vm ? unesc(vm[1]) : "";
          else if (t === "b") v = vm ? vm[1] === "1" : null;
          else if (t === "e") v = vm ? unesc(vm[1]) : null;
          else if (vm) {
            const num = Number(vm[1]);
            v = dateStyles.has(s) ? serialToISO(num, num % 1 !== 0) : num;
          }
          const ci = ref ? colIndex(ref) : row.length;
          row[ci] = v;
        }
        rows[r] = row;
      }
      // fill holes
      const width = rows.reduce((w, r) => Math.max(w, r ? r.length : 0), 0);
      const dense = [];
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i] || [];
        const out = [];
        for (let j = 0; j < width; j++) out.push(r[j] === undefined ? null : r[j]);
        dense.push(out);
      }
      sheets.push({ name, rows: dense });
    }
    return { sheets };
  }

  /* ---------------- writer ---------------- */

  // style ids (cellXfs order below)
  const S = { text: 0, header: 1, int: 2, dec: 3, date: 4, datetime: 5, pct: 6, bold: 7, money: 8, wrap: 9, title: 10, boldMoney: 11, muted: 12 };

  const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="3"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/><numFmt numFmtId="165" formatCode="yyyy-mm-dd hh:mm"/><numFmt numFmtId="166" formatCode="#,##0.00;[Red]-#,##0.00"/></numFmts>
<fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font><font><sz val="10"/><color rgb="FF667085"/><name val="Calibri"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEEF2F6"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FFD0D5DD"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="13">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="166" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

  /** A cell value can be a primitive or {v, t: 'date'|'datetime'|'money'|'pct'|'int'|'dec'|'text'|'bold'|'header'|'title'|'muted', s?: styleId} */
  function cellXml(ref, cell, strings) {
    let v = cell;
    let kind = null;
    if (cell && typeof cell === "object" && !Array.isArray(cell)) {
      v = cell.v;
      kind = cell.t || null;
    }
    if (v === null || v === undefined || v === "") {
      if (kind && S[kind] !== undefined && kind !== "text") return `<c r="${ref}" s="${S[kind]}"/>`;
      return "";
    }
    if (typeof v === "boolean") return `<c r="${ref}" t="b"><v>${v ? 1 : 0}</v></c>`;
    if (kind === "date" || kind === "datetime") {
      const serial = typeof v === "number" ? v : isoToSerial(String(v));
      if (serial !== null) return `<c r="${ref}" s="${S[kind]}"><v>${serial}</v></c>`;
    }
    if (typeof v === "number" && Number.isFinite(v)) {
      const style = kind && S[kind] !== undefined ? S[kind] : Number.isInteger(v) ? S.text : S.text;
      return `<c r="${ref}"${style ? ` s="${style}"` : ""}><v>${v}</v></c>`;
    }
    const s = String(v);
    let idx = strings.map.get(s);
    if (idx === undefined) {
      idx = strings.list.length;
      strings.list.push(s);
      strings.map.set(s, idx);
    }
    const style = kind && S[kind] !== undefined ? S[kind] : s.includes("\n") ? S.wrap : 0;
    return `<c r="${ref}" t="s"${style ? ` s="${style}"` : ""}><v>${idx}</v></c>`;
  }

  function sheetXml(sheet, strings) {
    const { rows = [], header = true, freeze = header ? 1 : 0, widths = null, filter = header, validations = [], merges = [] } = sheet;
    const nCols = rows.reduce((w, r) => Math.max(w, r.length), 0);
    const cols = [];
    for (let j = 0; j < nCols; j++) {
      let w = widths && widths[j];
      if (!w) {
        let max = 6;
        for (let i = 0; i < Math.min(rows.length, 300); i++) {
          const c = rows[i][j];
          const v = c && typeof c === "object" && !Array.isArray(c) ? c.v : c;
          if (v === null || v === undefined) continue;
          const len = String(typeof v === "number" ? v.toLocaleString("en", { maximumFractionDigits: 2 }) : v).split("\n")[0].length;
          max = Math.max(max, Math.min(len + 2, 60));
        }
        w = max;
      }
      cols.push(`<col min="${j + 1}" max="${j + 1}" width="${w}" customWidth="1"/>`);
    }
    const body = rows
      .map((r, i) => {
        const cells = r
          .map((c, j) => {
            const cellv = header && i === 0 && (c === null || typeof c !== "object") ? { v: c, t: "header" } : c;
            return cellXml(colName(j) + (i + 1), cellv, strings);
          })
          .join("");
        return `<row r="${i + 1}">${cells}</row>`;
      })
      .join("");
    const pane = freeze
      ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${freeze}" topLeftCell="A${freeze + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft"/></sheetView></sheetViews>`
      : `<sheetViews><sheetView workbookViewId="0"/></sheetViews>`;
    const af = filter && rows.length > 1 && nCols ? `<autoFilter ref="A1:${colName(nCols - 1)}${rows.length}"/>` : "";
    const mg = merges.length ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join("")}</mergeCells>` : "";
    const dv = validations.length
      ? `<dataValidations count="${validations.length}">${validations
          .map((v) => `<dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="${v.range}"><formula1>${esc(v.formula)}</formula1></dataValidation>`)
          .join("")}</dataValidations>`
      : "";
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${pane}<sheetFormatPr defaultRowHeight="15"/>${cols.length ? `<cols>${cols.join("")}</cols>` : ""}<sheetData>${body}</sheetData>${af}${mg}${dv}<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`;
  }

  function safeSheetName(name, used) {
    let base = String(name || "Sheet").replace(/[\\/?*[\]:]/g, " ").slice(0, 31).trim() || "Sheet";
    let n = base;
    let i = 2;
    while (used.has(n.toLowerCase())) n = `${base.slice(0, 28)} ${i++}`;
    used.add(n.toLowerCase());
    return n;
  }

  /** sheets: [{name, rows, header?, widths?, freeze?, filter?, validations?, merges?}] -> Uint8Array */
  async function write(sheets, { definedNames = [] } = {}) {
    const strings = { list: [], map: new Map() };
    const used = new Set();
    const named = sheets.map((s) => ({ ...s, name: safeSheetName(s.name, used) }));
    const files = [];
    named.forEach((s, i) => files.push({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s, strings) }));
    const sst = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${strings.list.length}" uniqueCount="${strings.list.length}">${strings.list
      .map((s) => `<si><t xml:space="preserve">${esc(s)}</t></si>`)
      .join("")}</sst>`;
    const hidden = (s) => (s.hidden ? ' state="hidden"' : "");
    const dn = definedNames.length ? `<definedNames>${definedNames.map((d) => `<definedName name="${esc(d.name)}">${esc(d.ref)}</definedName>`).join("")}</definedNames>` : "";
    const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${named
      .map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}"${hidden(s)} r:id="rId${i + 1}"/>`)
      .join("")}</sheets>${dn}</workbook>`;
    const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${named
      .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
      .join("")}<Relationship Id="rId${named.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId${named.length + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`;
    const types = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${named
      .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
      .join("")}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`;
    const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`;
    const core = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:creator>Lantern</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString().slice(0, 19)}Z</dcterms:created></cp:coreProperties>`;
    files.push(
      { name: "[Content_Types].xml", data: types },
      { name: "_rels/.rels", data: rootRels },
      { name: "docProps/core.xml", data: core },
      { name: "xl/workbook.xml", data: workbook },
      { name: "xl/_rels/workbook.xml.rels", data: wbRels },
      { name: "xl/styles.xml", data: STYLES_XML },
      { name: "xl/sharedStrings.xml", data: sst },
    );
    return zip.write(files);
  }

  NS.xlsx = { read, write, colName, colIndex, isoToSerial, serialToISO, S };
  if (typeof module !== "undefined") module.exports = NS.xlsx;
})();
