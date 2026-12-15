/* Odoo domains: Python text <-> JSON array <-> condition tree, operators per field type
 * and the evaluation scope Odoo's web client offers (uid, context_today(), ...).
 */
(() => {
  "use strict";
  const NS = (globalThis.Lantern = globalThis.Lantern || {});
  const py = NS.py || (typeof require !== "undefined" ? require("./py.js") : null);

  const LOGIC = new Set(["&", "|", "!"]);

  const isLeaf = (x) => Array.isArray(x) && x.length === 3 && typeof x[0] === "string";
  const isTrueLeaf = (x) => isLeaf(x) && x[0] === "1" || (Array.isArray(x) && x.length === 3 && x[0] === 1 && x[2] === 1);
  const isFalseLeaf = (x) => Array.isArray(x) && x.length === 3 && x[0] === 0 && x[2] === 1;

  function pad(n) {
    return String(n).padStart(2, "0");
  }
  function isoDate(d) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  function isoDateTime(d) {
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
  }

  /** A date-ish value that supports the strftime/relativedelta idioms used in domains. */
  function pyDate(d, withTime = false) {
    const self = {
      __date: d,
      strftime: ([fmt]) =>
        fmt
          .replace(/%Y/g, d.getFullYear())
          .replace(/%m/g, pad(d.getMonth() + 1))
          .replace(/%d/g, pad(d.getDate()))
          .replace(/%H/g, pad(d.getHours()))
          .replace(/%M/g, pad(d.getMinutes()))
          .replace(/%S/g, pad(d.getSeconds())),
      isoformat: () => (withTime ? isoDateTime(d) : isoDate(d)),
      to_utc: () => self,
    };
    return self;
  }

  function relativedelta(args, kw) {
    return { __delta: kw };
  }

  function applyDelta(d, delta) {
    const r = new Date(d.getTime());
    const k = delta.__delta;
    if (k.years) r.setFullYear(r.getFullYear() + k.years);
    if (k.months) r.setMonth(r.getMonth() + k.months);
    if (k.weeks) r.setDate(r.getDate() + 7 * k.weeks);
    if (k.days) r.setDate(r.getDate() + k.days);
    if (k.hours) r.setHours(r.getHours() + k.hours);
    if (k.year) r.setFullYear(k.year);
    if (k.month) r.setMonth(k.month - 1);
    if (k.day) r.setDate(k.day);
    if (k.hour !== undefined) r.setHours(k.hour);
    if (k.minute !== undefined) r.setMinutes(k.minute);
    if (k.second !== undefined) r.setSeconds(k.second);
    return r;
  }

  /** Names available when evaluating a domain typed by the user (as in Odoo's web client). */
  function scope({ uid = null, companyIds = [], companyId = null, context = {} } = {}) {
    const now = () => new Date();
    return {
      uid,
      user_id: uid,
      company_ids: companyIds,
      company_id: companyId,
      allowed_company_ids: companyIds,
      context,
      context_today: () => pyDate(now()),
      today: isoDate(now()),
      now: isoDateTime(now()),
      relativedelta,
      datetime: {
        datetime: {
          now: () => pyDate(now(), true),
          today: () => pyDate(now(), true),
          combine: ([day, t]) => pyDate(day.__date, true),
        },
        date: { today: () => pyDate(now()) },
        time: (args) => ({ __time: args }),
        timedelta: (a, kw) => ({ __delta: kw }),
      },
      time: { strftime: ([fmt]) => pyDate(now()).strftime([fmt]) },
    };
  }

  /** Parse a domain written in Python (or JSON). Throws PySyntaxError / PyEvalError. */
  function parse(src, env = {}) {
    const text = String(src || "").trim();
    if (!text) return [];
    const sc = scope(env);
    // `date + relativedelta(...)` support: patch '+' for our date objects
    const tree = py.parse(text);
    const value = evalWithDates(tree, sc);
    if (!Array.isArray(value)) throw new py.PyEvalError("A domain is a list of conditions", 0);
    return value;
  }

  function evalWithDates(tree, sc) {
    // Rewrite bin + / - on {__date} with {__delta} before the generic evaluation.
    function rewrite(n) {
      if (!n || typeof n !== "object") return n;
      if (n.t === "bin" && (n.op === "+" || n.op === "-")) {
        const l = rewrite(n.l);
        const r = rewrite(n.r);
        return {
          t: "call",
          fn: { t: "lit", v: null },
          args: [],
          kwargs: {},
          pos: n.pos,
          __bin: { op: n.op, l, r },
        };
      }
      const out = Array.isArray(n) ? [] : {};
      for (const [k, v] of Object.entries(n)) out[k] = Array.isArray(v) ? v.map(rewrite) : v && typeof v === "object" ? rewrite(v) : v;
      return out;
    }
    function ev(n) {
      if (n && n.__bin) {
        const l = ev(n.__bin.l);
        const r = ev(n.__bin.r);
        if (l && l.__date && r && r.__delta) {
          const delta = n.__bin.op === "-" ? { __delta: Object.fromEntries(Object.entries(r.__delta).map(([k, v]) => [k, /s$/.test(k) ? -v : v])) } : r;
          return pyDate(applyDelta(l.__date, delta));
        }
        if (n.__bin.op === "+") return Array.isArray(l) && Array.isArray(r) ? l.concat(r) : l + r;
        return l - r;
      }
      if (!n || typeof n !== "object" || !n.t) return n;
      // evaluate children through ev so nested __bin nodes work
      switch (n.t) {
        case "list":
        case "tuple":
          return n.items.map(ev);
        case "call": {
          const fn = ev(n.fn);
          const kwargs = {};
          for (const k of Object.keys(n.kwargs)) kwargs[k] = ev(n.kwargs[k]);
          if (typeof fn !== "function") throw new py.PyEvalError("Not callable", n.pos);
          return fn(n.args.map(ev), kwargs, n);
        }
        case "attr": {
          const o = ev(n.obj);
          if (o == null) throw new py.PyEvalError(`Can't read "${n.name}" of None`, n.npos);
          if (!(n.name in Object(o))) throw new py.PyEvalError(`No attribute "${n.name}"`, n.npos);
          return o[n.name];
        }
        case "dict": {
          const o = {};
          for (const [k, v] of n.entries) o[String(ev(k))] = ev(v);
          return o;
        }
        case "unary":
          return n.op === "not" ? !py.truthy(ev(n.arg)) : n.op === "-" ? -ev(n.arg) : +ev(n.arg);
        default:
          return py.evaluate(n, sc);
      }
    }
    const value = ev(rewrite(tree));
    return unwrapDates(value);
  }

  function unwrapDates(v) {
    if (Array.isArray(v)) return v.map(unwrapDates);
    if (v && typeof v === "object" && v.__date) return v.isoformat();
    return v;
  }

  /** Python text of a domain; conditions print as tuples, one per line when long. */
  function print(domain, { multiline = true } = {}) {
    if (!domain || !domain.length) return "[]";
    const parts = domain.map((x) => (LOGIC.has(x) ? py.repr(x) : py.repr(x, { tuples: (a) => a === x })));
    const flat = `[${parts.join(", ")}]`;
    if (!multiline || flat.length <= 80) return flat;
    return "[\n" + parts.map((p) => "    " + p).join(",\n") + ",\n]";
  }

  /* ---------- tree ---------- */
  // tree node: {type:"and"|"or", children:[...]} | {type:"not", child} | {type:"leaf", path, op, value}

  function toTree(domain) {
    const items = (domain || []).slice();
    let i = 0;
    function one() {
      const tok = items[i++];
      if (tok === "&" || tok === "|") {
        const a = one();
        const b = one();
        return merge(tok === "&" ? "and" : "or", [a, b]);
      }
      if (tok === "!") return { type: "not", child: one() };
      if (isLeaf(tok)) return { type: "leaf", path: tok[0], op: tok[1], value: tok[2] };
      if (Array.isArray(tok) && tok.length === 3) return { type: "leaf", path: String(tok[0]), op: tok[1], value: tok[2] };
      throw new Error(`Bad domain item ${JSON.stringify(tok)}`);
    }
    function merge(type, kids) {
      const children = [];
      for (const k of kids) {
        if (k.type === type) children.push(...k.children);
        else children.push(k);
      }
      return { type, children };
    }
    const roots = [];
    while (i < items.length) roots.push(one());
    if (!roots.length) return { type: "and", children: [] };
    if (roots.length === 1) return roots[0].type === "leaf" || roots[0].type === "not" ? { type: "and", children: roots } : roots[0];
    return merge("and", roots);
  }

  /** Tree -> prefix domain. At the top level, AND is left implicit (Odoo's usual style). */
  function fromTree(node, top = true) {
    if (!node) return [];
    if (node.type === "leaf") return [[node.path, node.op, node.value]];
    if (node.type === "not") {
      const inner = fromTree(node.child, false);
      return inner.length ? ["!", ...inner] : [];
    }
    const kids = node.children.map((c) => fromTree(c, false)).filter((d) => d.length);
    if (!kids.length) return [];
    if (kids.length === 1) return kids[0];
    const out = [];
    if (!(top && node.type === "and")) {
      const op = node.type === "and" ? "&" : "|";
      for (let i = 0; i < kids.length - 1; i++) out.push(op);
    }
    for (const k of kids) out.push(...k);
    return out;
  }

  /** Combine domains with AND (each operand stays a valid prefix expression). */
  function and(...domains) {
    const parts = domains.filter((d) => d && d.length);
    if (!parts.length) return [];
    if (parts.length === 1) return parts[0];
    const out = [];
    for (let i = 0; i < parts.length - 1; i++) out.push("&");
    for (const p of parts) out.push(...normalize(p));
    return out;
  }

  function or(...domains) {
    const parts = domains.filter((d) => d && d.length);
    if (!parts.length) return [[0, "=", 1]];
    if (parts.length === 1) return parts[0];
    const out = [];
    for (let i = 0; i < parts.length - 1; i++) out.push("|");
    for (const p of parts) out.push(...normalize(p));
    return out;
  }

  /** Make the implicit top-level ANDs explicit so the domain can be nested. */
  function normalize(domain) {
    if (!domain.length) return [[1, "=", 1]];
    let expected = 1;
    const out = [];
    for (const tok of domain) {
      if (expected === 0) {
        out.unshift("&");
        expected = 1;
      }
      if (tok === "&" || tok === "|") expected += 1;
      else if (tok !== "!") expected -= 1;
      out.push(tok);
    }
    return out;
  }

  /* ---------- operators per field type ---------- */

  const OPS = {
    char: ["ilike", "not ilike", "=", "!=", "=ilike", "in", "not in", "set", "not set"],
    text: ["ilike", "not ilike", "=", "!=", "set", "not set"],
    html: ["ilike", "not ilike", "set", "not set"],
    integer: ["=", "!=", ">", ">=", "<", "<=", "between", "in", "not in", "set", "not set"],
    float: ["=", "!=", ">", ">=", "<", "<=", "between", "set", "not set"],
    monetary: ["=", "!=", ">", ">=", "<", "<=", "between", "set", "not set"],
    date: ["=", "!=", ">", ">=", "<", "<=", "between", "set", "not set"],
    datetime: ["=", ">", ">=", "<", "<=", "between", "set", "not set"],
    boolean: ["is true", "is false"],
    selection: ["=", "!=", "in", "not in", "set", "not set"],
    many2one: ["in", "not in", "=", "!=", "ilike", "not ilike", "child_of", "set", "not set"],
    many2many: ["in", "not in", "ilike", "not ilike", "set", "not set"],
    one2many: ["in", "not in", "ilike", "set", "not set"],
    many2one_reference: ["=", "!=", "set", "not set"],
    properties: ["set", "not set"],
    binary: ["set", "not set"],
    json: ["set", "not set"],
  };

  const OP_LABELS = {
    "=": "is",
    "!=": "is not",
    ilike: "contains",
    "not ilike": "does not contain",
    "=ilike": "matches (case-insensitive)",
    in: "is in",
    "not in": "is not in",
    ">": "greater than",
    ">=": "at least",
    "<": "less than",
    "<=": "at most",
    between: "between",
    set: "is set",
    "not set": "is not set",
    "is true": "is checked",
    "is false": "is unchecked",
    child_of: "is or is under",
  };

  /** UI operator + value -> domain leaves. */
  function leavesFor(path, uiOp, value) {
    switch (uiOp) {
      case "set":
        return [[path, "!=", false]];
      case "not set":
        return [[path, "=", false]];
      case "is true":
        return [[path, "=", true]];
      case "is false":
        return [[path, "=", false]];
      case "between": {
        const [a, b] = Array.isArray(value) ? value : [null, null];
        const out = [];
        if (a !== null && a !== "" && a !== undefined) out.push([path, ">=", a]);
        if (b !== null && b !== "" && b !== undefined) out.push([path, "<=", b]);
        return out;
      }
      default:
        return [[path, uiOp, value]];
    }
  }

  /** Date presets for the date filters ("this month" -> [from, to]). */
  function datePreset(key, today = new Date()) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const add = (x, days) => new Date(x.getFullYear(), x.getMonth(), x.getDate() + days);
    const som = (x) => new Date(x.getFullYear(), x.getMonth(), 1);
    const eom = (x) => new Date(x.getFullYear(), x.getMonth() + 1, 0);
    const dow = (d.getDay() + 6) % 7; // Monday = 0
    const q = Math.floor(d.getMonth() / 3);
    const r = (a, b) => [isoDate(a), isoDate(b)];
    switch (key) {
      case "today":
        return r(d, d);
      case "yesterday":
        return r(add(d, -1), add(d, -1));
      case "this_week":
        return r(add(d, -dow), add(d, 6 - dow));
      case "last_week":
        return r(add(d, -dow - 7), add(d, -dow - 1));
      case "this_month":
        return r(som(d), eom(d));
      case "last_month": {
        const p = new Date(d.getFullYear(), d.getMonth() - 1, 1);
        return r(p, eom(p));
      }
      case "this_quarter":
        return r(new Date(d.getFullYear(), q * 3, 1), new Date(d.getFullYear(), q * 3 + 3, 0));
      case "last_quarter":
        return r(new Date(d.getFullYear(), q * 3 - 3, 1), new Date(d.getFullYear(), q * 3, 0));
      case "this_year":
        return r(new Date(d.getFullYear(), 0, 1), new Date(d.getFullYear(), 11, 31));
      case "last_year":
        return r(new Date(d.getFullYear() - 1, 0, 1), new Date(d.getFullYear() - 1, 11, 31));
      case "last_30":
        return r(add(d, -29), d);
      case "last_90":
        return r(add(d, -89), d);
      default:
        return null;
    }
  }

  const DATE_PRESETS = [
    ["today", "Today"],
    ["yesterday", "Yesterday"],
    ["this_week", "This week"],
    ["last_week", "Last week"],
    ["this_month", "This month"],
    ["last_month", "Last month"],
    ["this_quarter", "This quarter"],
    ["last_quarter", "Last quarter"],
    ["this_year", "This year"],
    ["last_year", "Last year"],
    ["last_30", "Last 30 days"],
    ["last_90", "Last 90 days"],
  ];

  /** Human sentence for a leaf, given field metadata (label, selection). */
  function describeLeaf([path, op, value], fieldLabel = path, selection = null) {
    const val = (v) => {
      if (v === false || v === null) return "not set";
      if (v === true) return "checked";
      if (Array.isArray(v)) return v.map(val).join(", ");
      if (selection) {
        const hit = selection.find((s) => s[0] === v);
        if (hit) return hit[1];
      }
      return typeof v === "string" ? `"${v}"` : String(v);
    };
    if ((op === "=" || op === "!=") && value === false) return `${fieldLabel} ${op === "=" ? "is not set" : "is set"}`;
    return `${fieldLabel} ${OP_LABELS[op] || op} ${val(value)}`;
  }

  NS.domain = { parse, print, toTree, fromTree, and, or, normalize, scope, isLeaf, isTrueLeaf, isFalseLeaf, OPS, OP_LABELS, leavesFor, datePreset, DATE_PRESETS, describeLeaf, isoDate };
  if (typeof module !== "undefined") module.exports = NS.domain;
})();
