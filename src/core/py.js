/* Python expression subset: tokenizer, parser, evaluator and repr.
 *
 * Shared by the ORM console (`res.partner.search_read([...], limit=5)`), domain editing
 * (`[('state', '=', 'sale'), '|', ...]`) and the Access Inspector, which evaluates record
 * rules (`[('company_id', 'in', company_ids)]`, `user.partner_id.id`) the way Odoo does.
 *
 * Supported: str/int/float/True/False/None, lists, tuples, dicts, names, attribute access,
 * subscripts, calls with keyword arguments, unary -/+/not, binary + - * and comparisons,
 * `a if c else b`, `and`/`or`. That covers real-world domains, rules and ORM calls.
 */
(() => {
  "use strict";
  const NS = (globalThis.Lantern = globalThis.Lantern || {});

  class PySyntaxError extends Error {
    constructor(message, pos) {
      super(message);
      this.name = "PySyntaxError";
      this.pos = pos;
    }
  }

  const PUNCT = ["**", "==", "!=", "<=", ">=", "(", ")", "[", "]", "{", "}", ",", ":", ".", "=", "+", "-", "*", "/", "%", "<", ">", "|", "&"];
  const KEYWORDS = new Set(["True", "False", "None", "and", "or", "not", "in", "if", "else", "is"]);

  function tokenize(src) {
    const toks = [];
    let i = 0;
    const n = src.length;
    while (i < n) {
      const c = src[i];
      if (c === " " || c === "\t" || c === "\r" || c === "\n" || c === "\\") {
        i++;
        continue;
      }
      if (c === "#") {
        while (i < n && src[i] !== "\n") i++;
        continue;
      }
      // string, with optional r/u/b/f prefix
      const isQ = (x) => x === "'" || x === '"';
      let pre = 0;
      if (/[rRuUbB]/.test(c)) {
        if (isQ(src[i + 1])) pre = 1;
        else if (/[rRuUbB]/.test(src[i + 1] || "") && isQ(src[i + 2])) pre = 2;
      }
      if (isQ(c) || pre) {
        const start = i;
        const raw = /r/i.test(src.slice(i, i + pre));
        i += pre;
        const q = src[i];
        const triple = src.slice(i, i + 3) === q.repeat(3);
        const qlen = triple ? 3 : 1;
        i += qlen;
        let s = "";
        for (;;) {
          if (i >= n) throw new PySyntaxError("Unterminated string", start);
          if (src.slice(i, i + qlen) === q.repeat(qlen)) {
            i += qlen;
            break;
          }
          const ch = src[i];
          if (!triple && ch === "\n") throw new PySyntaxError("Unterminated string", start);
          if (ch === "\\" && !raw) {
            const e = src[i + 1];
            const map = { n: "\n", t: "\t", r: "\r", "\\": "\\", "'": "'", '"': '"', 0: "\0" };
            if (e in map) {
              s += map[e];
              i += 2;
            } else if (e === "u" && /^[0-9a-fA-F]{4}$/.test(src.slice(i + 2, i + 6))) {
              s += String.fromCharCode(parseInt(src.slice(i + 2, i + 6), 16));
              i += 6;
            } else if (e === "x" && /^[0-9a-fA-F]{2}$/.test(src.slice(i + 2, i + 4))) {
              s += String.fromCharCode(parseInt(src.slice(i + 2, i + 4), 16));
              i += 4;
            } else if (e === "\n") {
              i += 2;
            } else {
              s += ch;
              i++;
            }
            continue;
          }
          s += ch;
          i++;
        }
        // implicit concatenation: 'a' 'b'
        const prev = toks[toks.length - 1];
        if (prev && prev.type === "str") prev.value += s;
        else toks.push({ type: "str", value: s, pos: start });
        continue;
      }
      if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(src[i + 1] || ""))) {
        const m = /^(0[xX][0-9a-fA-F_]+|(?:\d[\d_]*)?\.?\d[\d_]*(?:[eE][+-]?\d+)?)/.exec(src.slice(i));
        const text = m[0].replace(/_/g, "");
        toks.push({ type: "num", value: Number(text), pos: i });
        i += m[0].length;
        continue;
      }
      if (/[A-Za-z_]/.test(c)) {
        const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
        const w = m[0];
        toks.push({ type: KEYWORDS.has(w) ? "kw" : "name", value: w, pos: i });
        i += w.length;
        continue;
      }
      const p = PUNCT.find((x) => src.startsWith(x, i));
      if (p) {
        toks.push({ type: "op", value: p, pos: i });
        i += p.length;
        continue;
      }
      throw new PySyntaxError(`Unexpected character "${c}"`, i);
    }
    toks.push({ type: "eof", value: null, pos: n });
    return toks;
  }

  function parse(src) {
    const toks = tokenize(src);
    let k = 0;
    const peek = () => toks[k];
    const next = () => toks[k++];
    const isOp = (v) => peek().type === "op" && peek().value === v;
    const isKw = (v) => peek().type === "kw" && peek().value === v;
    function expect(v) {
      const t = next();
      if (t.type !== "op" || t.value !== v) throw new PySyntaxError(`Expected "${v}"${t.type === "eof" ? " before the end" : ` but found "${t.value}"`}`, t.pos);
      return t;
    }

    function expr() {
      const body = orExpr();
      if (isKw("if")) {
        next();
        const test = orExpr();
        if (!isKw("else")) throw new PySyntaxError('Expected "else"', peek().pos);
        next();
        const orelse = expr();
        return { t: "ifexp", test, body, orelse, pos: body.pos };
      }
      return body;
    }
    function orExpr() {
      let l = andExpr();
      while (isKw("or")) {
        next();
        l = { t: "bool", op: "or", l, r: andExpr(), pos: l.pos };
      }
      return l;
    }
    function andExpr() {
      let l = notExpr();
      while (isKw("and")) {
        next();
        l = { t: "bool", op: "and", l, r: notExpr(), pos: l.pos };
      }
      return l;
    }
    function notExpr() {
      if (isKw("not")) {
        const t = next();
        return { t: "unary", op: "not", arg: notExpr(), pos: t.pos };
      }
      return compare();
    }
    function compare() {
      let l = additive();
      for (;;) {
        let op = null;
        if (peek().type === "op" && ["==", "!=", "<", ">", "<=", ">="].includes(peek().value)) op = next().value;
        else if (isKw("in")) {
          next();
          op = "in";
        } else if (isKw("not") && toks[k + 1] && toks[k + 1].value === "in") {
          k += 2;
          op = "not in";
        } else if (isKw("is")) {
          next();
          op = "is";
          if (isKw("not")) {
            next();
            op = "is not";
          }
        }
        if (!op) return l;
        l = { t: "cmp", op, l, r: additive(), pos: l.pos };
      }
    }
    function additive() {
      let l = term();
      while (isOp("+") || isOp("-") || isOp("|") || isOp("&")) {
        const op = next().value;
        l = { t: "bin", op, l, r: term(), pos: l.pos };
      }
      return l;
    }
    function term() {
      let l = unary();
      while (isOp("*") || isOp("/") || isOp("%")) {
        const op = next().value;
        l = { t: "bin", op, l, r: unary(), pos: l.pos };
      }
      return l;
    }
    function unary() {
      if (isOp("-") || isOp("+")) {
        const t = next();
        const arg = unary();
        if (arg.t === "lit" && typeof arg.v === "number") return { t: "lit", v: t.value === "-" ? -arg.v : arg.v, pos: t.pos };
        return { t: "unary", op: t.value, arg, pos: t.pos };
      }
      return postfix();
    }
    function postfix() {
      let node = atom();
      for (;;) {
        if (isOp(".")) {
          next();
          const t = next();
          if (t.type !== "name" && t.type !== "kw") throw new PySyntaxError("Expected a name after \".\"", t.pos);
          node = { t: "attr", obj: node, name: t.value, pos: node.pos, npos: t.pos };
        } else if (isOp("(")) {
          const open = next();
          const args = [];
          const kwargs = {};
          const kwOrder = [];
          while (!isOp(")")) {
            if (peek().type === "op" && (peek().value === "*" || peek().value === "**")) throw new PySyntaxError("*args and **kwargs aren't supported", peek().pos);
            if ((peek().type === "name" || peek().type === "kw") && toks[k + 1].type === "op" && toks[k + 1].value === "=") {
              const name = next().value;
              next();
              kwargs[name] = expr();
              kwOrder.push(name);
            } else {
              if (kwOrder.length) throw new PySyntaxError("Positional argument after a keyword argument", peek().pos);
              args.push(expr());
            }
            if (!isOp(",")) break;
            next();
          }
          expect(")");
          node = { t: "call", fn: node, args, kwargs, pos: node.pos, open: open.pos };
        } else if (isOp("[")) {
          next();
          const key = expr();
          expect("]");
          node = { t: "index", obj: node, key, pos: node.pos };
        } else return node;
      }
    }
    function seq(close) {
      const items = [];
      let trailingComma = false;
      while (!isOp(close)) {
        items.push(expr());
        trailingComma = false;
        if (!isOp(",")) break;
        next();
        trailingComma = true;
      }
      expect(close);
      return { items, trailingComma };
    }
    function atom() {
      const t = next();
      if (t.type === "str" || t.type === "num") return { t: "lit", v: t.value, pos: t.pos };
      if (t.type === "kw") {
        if (t.value === "True") return { t: "lit", v: true, pos: t.pos };
        if (t.value === "False") return { t: "lit", v: false, pos: t.pos };
        if (t.value === "None") return { t: "lit", v: null, pos: t.pos };
        throw new PySyntaxError(`Unexpected "${t.value}"`, t.pos);
      }
      if (t.type === "name") return { t: "name", id: t.value, pos: t.pos };
      if (t.type === "op") {
        if (t.value === "[") return { t: "list", items: seq("]").items, pos: t.pos };
        if (t.value === "(") {
          if (isOp(")")) {
            next();
            return { t: "tuple", items: [], pos: t.pos };
          }
          const { items, trailingComma } = seq(")");
          return items.length === 1 && !trailingComma ? items[0] : { t: "tuple", items, pos: t.pos };
        }
        if (t.value === "{") {
          const entries = [];
          while (!isOp("}")) {
            const key = expr();
            expect(":");
            entries.push([key, expr()]);
            if (!isOp(",")) break;
            next();
          }
          expect("}");
          return { t: "dict", entries, pos: t.pos };
        }
      }
      if (t.type === "eof") throw new PySyntaxError("Unexpected end of input", t.pos);
      throw new PySyntaxError(`Unexpected "${t.value}"`, t.pos);
    }

    const tree = expr();
    if (peek().type !== "eof") throw new PySyntaxError(`Unexpected "${peek().value}"`, peek().pos);
    return tree;
  }

  /* ---------------- evaluation ---------------- */

  class PyEvalError extends Error {
    constructor(message, pos) {
      super(message);
      this.name = "PyEvalError";
      this.pos = pos;
    }
  }

  function truthy(v) {
    if (Array.isArray(v)) return v.length > 0;
    if (v && typeof v === "object") return Object.keys(v).length > 0;
    return !!v;
  }

  function pyEq(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
  }

  /** Evaluate a parsed tree. `scope` maps names to values; values may be JS functions
   * (called with (args, kwargs)) or objects (attribute access reads properties). */
  function evaluate(node, scope = {}) {
    const ev = (n) => evaluate(n, scope);
    switch (node.t) {
      case "lit":
        return node.v;
      case "list":
      case "tuple":
        return node.items.map(ev);
      case "dict": {
        const o = {};
        for (const [k, v] of node.entries) o[String(ev(k))] = ev(v);
        return o;
      }
      case "name":
        if (!(node.id in scope)) throw new PyEvalError(`"${node.id}" is not defined`, node.pos);
        return scope[node.id];
      case "attr": {
        const o = ev(node.obj);
        if (o == null) throw new PyEvalError(`Can't read "${node.name}" of None`, node.npos);
        if (typeof o.__getattr__ === "function") return o.__getattr__(node.name);
        if (!(node.name in Object(o))) throw new PyEvalError(`No attribute "${node.name}"`, node.npos);
        const v = o[node.name];
        return typeof v === "function" ? v.bind(o) : v;
      }
      case "index": {
        const o = ev(node.obj);
        const key = ev(node.key);
        if (o && typeof o.__getitem__ === "function") return o.__getitem__(key);
        if (Array.isArray(o) && typeof key === "number") return o[key < 0 ? o.length + key : key];
        if (o && typeof o === "object" && key in o) return o[key];
        throw new PyEvalError(`Key ${repr(key)} not found`, node.pos);
      }
      case "call": {
        const fn = ev(node.fn);
        if (typeof fn !== "function") throw new PyEvalError("Not callable", node.pos);
        const kwargs = {};
        for (const k of Object.keys(node.kwargs)) kwargs[k] = ev(node.kwargs[k]);
        return fn(node.args.map(ev), kwargs, node);
      }
      case "unary": {
        const v = ev(node.arg);
        if (node.op === "not") return !truthy(v);
        return node.op === "-" ? -v : +v;
      }
      case "bool": {
        const l = ev(node.l);
        if (node.op === "and") return truthy(l) ? ev(node.r) : l;
        return truthy(l) ? l : ev(node.r);
      }
      case "ifexp":
        return truthy(ev(node.test)) ? ev(node.body) : ev(node.orelse);
      case "bin": {
        const l = ev(node.l);
        const r = ev(node.r);
        if (node.op === "+") return Array.isArray(l) && Array.isArray(r) ? l.concat(r) : l + r;
        if (node.op === "-") return l - r;
        if (node.op === "*") return l * r;
        if (node.op === "/") return l / r;
        if (node.op === "%") return l % r;
        if (node.op === "|") return Array.isArray(l) ? [...new Set([...l, ...r])] : l | r;
        if (node.op === "&") return Array.isArray(l) ? l.filter((x) => r.includes(x)) : l & r;
        throw new PyEvalError(`Unsupported operator ${node.op}`, node.pos);
      }
      case "cmp": {
        const l = ev(node.l);
        const r = ev(node.r);
        switch (node.op) {
          case "==":
          case "is":
            return pyEq(l, r);
          case "!=":
          case "is not":
            return !pyEq(l, r);
          case "<":
            return l < r;
          case ">":
            return l > r;
          case "<=":
            return l <= r;
          case ">=":
            return l >= r;
          case "in":
            return Array.isArray(r) ? r.some((x) => pyEq(x, l)) : typeof r === "string" ? r.includes(l) : l in Object(r);
          case "not in":
            return !(Array.isArray(r) ? r.some((x) => pyEq(x, l)) : typeof r === "string" ? r.includes(l) : l in Object(r));
        }
      }
    }
    throw new PyEvalError(`Can't evaluate ${node.t}`, node.pos);
  }

  /** Parse and evaluate a pure literal (no names): domains, contexts, values. */
  function literal(src, scope = {}) {
    return evaluate(parse(src), scope);
  }

  /** Every dotted name path used in the tree, e.g. ["user", "partner_id", "id"]. */
  function namePaths(tree) {
    const out = [];
    (function walk(n) {
      if (!n || typeof n !== "object") return;
      if (n.t === "attr" || n.t === "name") {
        const path = [];
        let cur = n;
        while (cur.t === "attr") {
          path.unshift(cur.name);
          cur = cur.obj;
        }
        if (cur.t === "name") {
          path.unshift(cur.id);
          out.push(path);
          return;
        }
      }
      for (const v of Object.values(n)) {
        if (Array.isArray(v)) v.forEach((x) => (Array.isArray(x) ? x.forEach(walk) : walk(x)));
        else if (v && typeof v === "object") walk(v);
      }
    })(tree);
    return out;
  }

  /* ---------------- repr ---------------- */

  function reprStr(s) {
    const q = s.includes("'") && !s.includes('"') ? '"' : "'";
    let out = q;
    for (const ch of s) {
      if (ch === "\\") out += "\\\\";
      else if (ch === q) out += "\\" + q;
      else if (ch === "\n") out += "\\n";
      else if (ch === "\t") out += "\\t";
      else if (ch === "\r") out += "\\r";
      else out += ch;
    }
    return out + q;
  }

  /** Python repr of a JSON value. `tuples(arr)` decides which arrays print as tuples. */
  function repr(v, opts = {}) {
    const { indent = 0, tuples = null, level = 0 } = opts;
    if (v === null || v === undefined) return "None";
    if (v === true) return "True";
    if (v === false) return "False";
    if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(v);
    if (typeof v === "string") return reprStr(v);
    const pad = indent ? "\n" + " ".repeat(indent * (level + 1)) : "";
    const end = indent ? "\n" + " ".repeat(indent * level) : "";
    const sub = { indent, tuples, level: level + 1 };
    if (Array.isArray(v)) {
      const asTuple = tuples ? tuples(v) : false;
      const inner = v.map((x) => repr(x, sub));
      const flat = inner.join(", ");
      const [o, c] = asTuple ? ["(", v.length === 1 ? ",)" : ")"] : ["[", "]"];
      if (!indent || flat.length < 70) return o + flat + c;
      return o + pad + inner.join("," + pad) + end + c;
    }
    const entries = Object.entries(v).map(([k, x]) => `${reprStr(k)}: ${repr(x, sub)}`);
    const flat = entries.join(", ");
    if (!indent || flat.length < 70) return `{${flat}}`;
    return "{" + pad + entries.join("," + pad) + end + "}";
  }

  NS.py = { tokenize, parse, evaluate, literal, repr, namePaths, truthy, PySyntaxError, PyEvalError };
  if (typeof module !== "undefined") module.exports = NS.py;
})();
