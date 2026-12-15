/* CSV/TSV: encoding and separator detection, RFC 4180 parsing, writing. */
(() => {
  "use strict";
  const NS = (globalThis.Lantern = globalThis.Lantern || {});

  /** bytes -> string, detecting UTF-8 (with/without BOM), UTF-16 and Windows-1252. */
  function decode(bytes) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (b[0] === 0xff && b[1] === 0xfe) return { text: new TextDecoder("utf-16le").decode(b.subarray(2)), encoding: "UTF-16LE" };
    if (b[0] === 0xfe && b[1] === 0xff) return { text: new TextDecoder("utf-16be").decode(b.subarray(2)), encoding: "UTF-16BE" };
    if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return { text: new TextDecoder("utf-8").decode(b.subarray(3)), encoding: "UTF-8" };
    try {
      return { text: new TextDecoder("utf-8", { fatal: true }).decode(b), encoding: "UTF-8" };
    } catch {
      return { text: new TextDecoder("windows-1252").decode(b), encoding: "Windows-1252" };
    }
  }

  function sniffSeparator(text) {
    const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 20);
    let best = ",";
    let bestScore = -1;
    for (const sep of [",", ";", "\t", "|"]) {
      const counts = lines.map((l) => splitLine(l, sep).length);
      if (!counts.length || counts[0] < 2) continue;
      const same = counts.filter((c) => c === counts[0]).length;
      const score = same * 10 + counts[0];
      if (score > bestScore) {
        best = sep;
        bestScore = score;
      }
    }
    return best;
  }

  function splitLine(line, sep) {
    return parse(line, sep)[0] || [];
  }

  /** RFC 4180 parse; quoted fields may contain separators and newlines. */
  function parse(text, sep = ",") {
    const rows = [];
    let row = [];
    let field = "";
    let q = false;
    let i = 0;
    const n = text.length;
    while (i < n) {
      const c = text[i];
      if (q) {
        if (c === '"') {
          if (text[i + 1] === '"') {
            field += '"';
            i += 2;
            continue;
          }
          q = false;
          i++;
          continue;
        }
        field += c;
        i++;
        continue;
      }
      if (c === '"' && field === "") {
        q = true;
        i++;
        continue;
      }
      if (c === sep) {
        row.push(field);
        field = "";
        i++;
        continue;
      }
      if (c === "\r" || c === "\n") {
        row.push(field);
        rows.push(row);
        row = [];
        field = "";
        if (c === "\r" && text[i + 1] === "\n") i++;
        i++;
        continue;
      }
      field += c;
      i++;
    }
    if (field !== "" || row.length) {
      row.push(field);
      rows.push(row);
    }
    return rows.filter((r) => r.some((x) => x !== ""));
  }

  function read(bytes) {
    const { text, encoding } = decode(bytes);
    const separator = sniffSeparator(text);
    return { rows: parse(text, separator), encoding, separator };
  }

  function write(rows, sep = ",") {
    const cell = (v) => {
      if (v === null || v === undefined || v === false) return "";
      const s = String(v);
      return /[",\n\r;\t]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
    };
    return "﻿" + rows.map((r) => r.map(cell).join(sep)).join("\r\n") + "\r\n";
  }

  NS.csv = { decode, parse, read, write, sniffSeparator };
  if (typeof module !== "undefined") module.exports = NS.csv;
})();
