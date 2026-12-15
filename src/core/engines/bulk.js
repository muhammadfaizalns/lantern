/* Bulk edit: field operations, local preview of every change, grouped writes, journal.
 *
 * An operation: {field, op, value?, find?, replace?, regex?, ignoreCase?, amount?, ids?, source?,
 *                onlyEmpty?}
 * Operations by type:
 *   any:       set, clear, copy (from another field)
 *   char/text: replace, prefix, suffix, case (upper|lower|title|sentence), trim
 *   numbers:   add, multiply, percent (+/- %), round (digits)
 *   date(time):shift (days, may be negative)
 *   many2many: add, remove (ids), set
 *   boolean:   toggle
 */
(() => {
  "use strict";
  const NS = (globalThis.Lantern = globalThis.Lantern || {});
  const schema = () => NS.schema;

  const OPS_BY_TYPE = {
    char: ["set", "clear", "replace", "prefix", "suffix", "case", "trim", "copy"],
    text: ["set", "clear", "replace", "prefix", "suffix", "trim", "copy"],
    html: ["set", "clear", "replace"],
    integer: ["set", "clear", "add", "multiply", "percent", "copy"],
    float: ["set", "clear", "add", "multiply", "percent", "round", "copy"],
    monetary: ["set", "clear", "add", "multiply", "percent", "round", "copy"],
    date: ["set", "clear", "shift", "copy"],
    datetime: ["set", "clear", "shift", "copy"],
    boolean: ["set", "toggle"],
    selection: ["set", "clear", "copy"],
    many2one: ["set", "clear", "copy"],
    many2many: ["add", "remove", "set", "clear"],
  };

  const OP_LABELS = {
    set: "Set to",
    clear: "Clear",
    replace: "Find & replace",
    prefix: "Add prefix",
    suffix: "Add suffix",
    case: "Change case",
    trim: "Trim spaces",
    copy: "Copy from field",
    add: "Add",
    multiply: "Multiply by",
    percent: "Change by %",
    round: "Round to",
    shift: "Shift by days",
    toggle: "Toggle",
    remove: "Remove",
  };

  const isEmpty = (v) => v === false || v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);

  function titleCase(s) {
    return s.toLowerCase().replace(/(^|[\s\-/(])(\p{L})/gu, (_, a, b) => a + b.toUpperCase());
  }

  function shiftDate(v, days, withTime) {
    const m = /^(\d{4})-(\d{2})-(\d{2})(.*)$/.exec(v);
    if (!m) return v;
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + Number(days)));
    const iso = d.toISOString().slice(0, 10);
    return withTime ? iso + m[4] : iso;
  }

  /** New write-value for one record, or undefined when nothing changes. */
  function compute(field, op, current, record = {}, allFields = {}) {
    const S = schema();
    const cur = S.comparable(field, current);
    if (op.onlyEmpty && !isEmpty(cur) && op.op !== "add" && op.op !== "remove") return undefined;
    let next;
    switch (op.op) {
      case "set":
        if (field.type === "many2many") next = [[6, 0, (op.ids || []).slice().sort((a, b) => a - b)]];
        else next = op.value === undefined ? false : op.value;
        break;
      case "clear":
        next = field.type === "many2many" ? [[6, 0, []]] : field.type === "boolean" ? false : false;
        break;
      case "toggle":
        next = !cur;
        break;
      case "copy": {
        const src = allFields[op.source];
        if (!src) return undefined;
        next = S.toWrite(src, record[op.source]);
        if (field.type !== src.type && field.type === "char") next = S.display(src, record[op.source]) || false;
        break;
      }
      case "replace": {
        if (typeof cur !== "string" || !op.find) return undefined;
        let re;
        try {
          re = op.regex ? new RegExp(op.find, op.ignoreCase ? "gi" : "g") : new RegExp(op.find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), op.ignoreCase ? "gi" : "g");
        } catch {
          return undefined;
        }
        next = cur.replace(re, op.replace || "");
        break;
      }
      case "prefix":
        if (isEmpty(cur) && !op.includeEmpty) return undefined;
        next = (cur || "").startsWith(op.value || "") ? cur : (op.value || "") + (cur || "");
        break;
      case "suffix":
        if (isEmpty(cur) && !op.includeEmpty) return undefined;
        next = (cur || "").endsWith(op.value || "") ? cur : (cur || "") + (op.value || "");
        break;
      case "case":
        if (typeof cur !== "string") return undefined;
        next = op.value === "upper" ? cur.toUpperCase() : op.value === "lower" ? cur.toLowerCase() : op.value === "title" ? titleCase(cur) : cur.charAt(0).toUpperCase() + cur.slice(1).toLowerCase();
        break;
      case "trim":
        if (typeof cur !== "string") return undefined;
        next = field.type === "text" ? cur.replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").trim() : cur.replace(/\s+/g, " ").trim();
        if (next === "") next = false;
        break;
      case "add":
        if (field.type === "many2many") {
          const ids = new Set(cur);
          (op.ids || []).forEach((id) => ids.add(id));
          next = [[6, 0, [...ids].sort((a, b) => a - b)]];
        } else next = (Number(cur) || 0) + Number(op.amount || 0);
        break;
      case "remove": {
        const drop = new Set(op.ids || []);
        next = [[6, 0, cur.filter((id) => !drop.has(id))]];
        break;
      }
      case "multiply":
        if (isEmpty(cur) && cur !== 0) return undefined;
        next = Number(cur) * Number(op.amount);
        break;
      case "percent":
        if (isEmpty(cur) && cur !== 0) return undefined;
        next = Number(cur) * (1 + Number(op.amount) / 100);
        break;
      case "round": {
        if (typeof cur !== "number") return undefined;
        const f = 10 ** Number(op.amount || 0);
        next = Math.round(cur * f) / f;
        break;
      }
      case "shift":
        if (!cur) return undefined;
        next = shiftDate(cur, op.amount || 0, field.type === "datetime");
        break;
      default:
        return undefined;
    }
    if (field.type === "integer" && typeof next === "number") next = Math.round(next);
    if ((field.type === "float" || field.type === "monetary") && typeof next === "number") next = Math.round(next * 1e6) / 1e6;
    const nextCmp = field.type === "many2many" ? next[0][2] : next;
    if (JSON.stringify(nextCmp === "" ? false : nextCmp) === JSON.stringify(cur === "" ? false : cur)) return undefined;
    return next;
  }

  /** records (read values) + ops -> [{id, before:{f: writeValue}, after:{f: writeValue}}] */
  function plan(records, fields, ops) {
    const S = schema();
    const out = [];
    for (const r of records) {
      const before = {};
      const after = {};
      for (const op of ops) {
        const f = fields[op.field];
        if (!f) continue;
        const cur = op.field in after ? fromWrite(f, after[op.field]) : r[op.field];
        const next = compute(f, op, cur, r, fields);
        if (next === undefined) continue;
        if (!(op.field in before)) before[op.field] = S.toWrite(f, r[op.field]);
        after[op.field] = next;
      }
      // drop fields that came back to their original value after several ops
      for (const k of Object.keys(after)) if (JSON.stringify(after[k]) === JSON.stringify(before[k])) {
        delete after[k];
        delete before[k];
      }
      if (Object.keys(after).length) out.push({ id: r.id, before, after });
    }
    return out;
  }

  /** write-value -> read-like value (to chain several ops on one field) */
  function fromWrite(field, v) {
    if (field.type === "many2many" && Array.isArray(v) && Array.isArray(v[0])) return v[0][2];
    return v;
  }

  /**
   * Write the planned changes, grouping records that get identical values. Failed groups are
   * retried record by record, so one locked record doesn't block the others.
   */
  async function apply(client, model, changes, { batch = 200, onProgress = null, signal = null, context = {} } = {}) {
    const groups = new Map();
    for (const c of changes) {
      const sig = JSON.stringify(c.after);
      if (!groups.has(sig)) groups.set(sig, []);
      groups.get(sig).push(c);
    }
    const done = [];
    const errors = [];
    let n = 0;
    for (const cs of groups.values()) {
      for (const part of NS.chunk(cs, batch)) {
        if (signal && signal.aborted) return { done, errors, stopped: true };
        try {
          await client.write(model, part.map((c) => c.id), part[0].after, { context });
          done.push(...part);
        } catch (e) {
          if (part.length === 1) errors.push({ id: part[0].id, message: e.message });
          else {
            for (const c of part) {
              try {
                await client.write(model, [c.id], c.after, { context });
                done.push(c);
              } catch (e2) {
                errors.push({ id: c.id, message: e2.message });
              }
            }
          }
        }
        n += part.length;
        if (onProgress) onProgress(n, changes.length);
      }
    }
    return { done, errors, stopped: false };
  }

  NS.bulk = { OPS_BY_TYPE, OP_LABELS, compute, plan, apply, isEmpty };
  if (typeof module !== "undefined") module.exports = NS.bulk;
})();
