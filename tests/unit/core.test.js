/* Unit tests for the pure modules: node --test tests/unit */
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const SRC = path.join(__dirname, "..", "..", "src");
for (const f of ["core/ns.js", "core/py.js", "core/domain.js", "core/text.js", "core/zip.js", "core/xlsx.js", "core/csv.js", "core/schema.js", "core/store.js", "core/journal.js", "core/engines/dedupe.js", "core/engines/bulk.js", "core/engines/access.js", "core/engines/diff.js", "core/engines/importer.js"]) {
  require(path.join(SRC, f));
}
const L = globalThis.Lantern;

/* ---------------- py ---------------- */

test("py parses literals, calls and kwargs", () => {
  const t = L.py.parse("res.partner.search_read([('is_company', '=', True)], ['name'], limit=5)");
  assert.equal(t.t, "call");
  assert.equal(t.fn.name, "search_read");
  assert.equal(t.kwargs.limit.v, 5);
  assert.deepEqual(L.py.literal("[('a', 'in', [1, 2]), '|', ('b', '!=', None)]"), [["a", "in", [1, 2]], "|", ["b", "!=", null]]);
  assert.deepEqual(L.py.literal("{'lang': 'fr_FR', 'x': (1,)}"), { lang: "fr_FR", x: [1] });
  assert.equal(L.py.literal("-3.5e2"), -350);
  assert.equal(L.py.literal("'it\\'s' \"ok\""), "it'sok");
  assert.equal(L.py.literal("r'\\d+'"), "\\d+");
});

test("py reports syntax errors with a position", () => {
  assert.throws(() => L.py.parse("foo(1, 2"), (e) => e.name === "PySyntaxError" && e.pos >= 0);
  assert.throws(() => L.py.parse("[1, 2"), /Expected/);
});

test("py evaluates names, attributes and conditionals", () => {
  const user = { id: 7, __getattr__: (n) => (n === "id" ? 7 : n === "company_ids" ? { ids: [1, 3] } : undefined) };
  const v = L.py.evaluate(L.py.parse("[('user_id', '=', user.id), ('company_id', 'in', company_ids)]"), { user, company_ids: [1, 2] });
  assert.deepEqual(v, [["user_id", "=", 7], ["company_id", "in", [1, 2]]]);
  assert.equal(L.py.literal("1 if 2 > 1 else 0"), 1);
  assert.equal(L.py.literal("not []"), true);
  assert.deepEqual(L.py.literal("[1] + [2]"), [1, 2]);
});

test("py repr round-trips", () => {
  assert.equal(L.py.repr([1, "a", null, true, { k: "it's" }]), `[1, 'a', None, True, {'k': "it's"}]`);
});

test("namePaths finds user attribute chains", () => {
  const paths = L.py.namePaths(L.py.parse("['|', ('partner_id', '=', user.partner_id.id), ('company_id', 'in', user.company_ids.ids)]"));
  assert.deepEqual(paths, [["user", "partner_id", "id"], ["user", "company_ids", "ids"]]);
});

/* ---------------- domain ---------------- */

test("domain parse/print/tree round-trip", () => {
  const d = L.domain.parse("['|', ('state', '=', 'sale'), ('amount_total', '>', 100), ('partner_id.country_id.code', '=', 'BE')]");
  assert.equal(d.length, 4);
  const tree = L.domain.toTree(d);
  assert.equal(tree.type, "and");
  assert.equal(tree.children[0].type, "or");
  assert.deepEqual(L.domain.fromTree(tree), d);
  assert.match(L.domain.print(d), /\('state', '=', 'sale'\)/);
});

test("domain combine and normalize", () => {
  assert.deepEqual(L.domain.normalize([["a", "=", 1], ["b", "=", 2]]), ["&", ["a", "=", 1], ["b", "=", 2]]);
  assert.deepEqual(L.domain.and([["a", "=", 1]], [["b", "=", 2]]), ["&", ["a", "=", 1], ["b", "=", 2]]);
  assert.deepEqual(L.domain.or([["a", "=", 1]], [["b", "=", 2]]), ["|", ["a", "=", 1], ["b", "=", 2]]);
});

test("domain evaluates context_today and relativedelta", () => {
  const d = L.domain.parse("[('date', '>=', (context_today() - relativedelta(days=7)).strftime('%Y-%m-%d')), ('user_id', '=', uid)]", { uid: 5 });
  assert.match(d[0][2], /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(d[1][2], 5);
});

test("date presets", () => {
  const [a, b] = L.domain.datePreset("this_month", new Date(2026, 1, 14));
  assert.equal(a, "2026-02-01");
  assert.equal(b, "2026-02-28");
  assert.deepEqual(L.domain.datePreset("last_quarter", new Date(2026, 4, 3)), ["2026-01-01", "2026-03-31"]);
});

/* ---------------- text ---------------- */

test("text normalisation of business identifiers", () => {
  assert.equal(L.text.coreName("The ACME Pty. Ltd."), "acme");
  assert.equal(L.text.email(" John.Smith+news@GoogleMail.com "), "johnsmith@gmail.com");
  assert.ok(L.text.phone("+61 (02) 9999-0000").endsWith(L.text.phone("2 9999 0000")));
  assert.equal(L.text.vat("be 0477.472.701"), "BE0477472701");
  assert.equal(L.text.url("https://www.Example.com/about"), "example.com");
  assert.ok(L.text.jaroWinkler("belgium", "belgum") > 0.9);
  assert.equal(L.text.nameSimilarity("john smith", "smith john"), 1);
  assert.equal(L.text.soundex("Robert"), "R163");
});

/* ---------------- dedupe ---------------- */

test("dedupe clusters typos and shared identifiers, not colleagues", () => {
  const recs = [
    { id: 1, name: "Acme Corporation", email: "info@acme.com", phone: "+1 555 0100", vat: false },
    { id: 2, name: "ACME Corp.", email: "info@acme.com", phone: false, vat: false },
    { id: 3, name: "Acme Corporaton", email: false, phone: "555-0100", vat: false },
    { id: 4, name: "Globex", email: "sales@globex.com", phone: false, vat: "US123" },
    { id: 5, name: "Globex Inc", email: false, phone: false, vat: "US999" },
    { id: 6, name: "Mary Jones", email: "accounts@initech.com", phone: false, vat: false },
    { id: 7, name: "Peter Gibbons", email: "accounts@initech.com", phone: false, vat: false },
  ];
  const keys = L.dedupe.suggestKeys({ name: { type: "char" }, email: { type: "char" }, phone: { type: "char" }, vat: { type: "char" } });
  assert.deepEqual(keys.map((k) => k.kind), ["name", "email", "phone", "vat"]);
  const { clusters } = L.dedupe.find(recs, keys, { threshold: 0.7 });
  const acme = clusters.find((c) => c.ids.includes(1));
  assert.deepEqual(acme.ids, [1, 2, 3]);
  assert.ok(!clusters.some((c) => c.ids.includes(4) && c.ids.includes(5)), "different VAT must not merge");
  assert.ok(!clusters.some((c) => c.ids.includes(6) && c.ids.includes(7)), "colleagues sharing a mailbox must not merge");
});

test("dedupe matches national and international phone formats", () => {
  const recs = [
    { id: 1, name: "Harbour Supplies", phone: "+61 2 9999 0000" },
    { id: 2, name: "Harbour Suplies", phone: "(02) 9999 0000" },
  ];
  const keys = L.dedupe.suggestKeys({ name: { type: "char" }, phone: { type: "char" } });
  const { clusters } = L.dedupe.find(recs, keys, { threshold: 0.7 });
  assert.equal(clusters.length, 1);
  assert.ok(clusters[0].reasons.includes("Same phone number"));
});

test("dedupe exclude callback and big strong blocks", () => {
  const recs = Array.from({ length: 400 }, (_, i) => ({ id: i + 1, name: `Person ${i}`, email: "same@x.org" }));
  const keys = [{ field: "name", kind: "name" }, { field: "email", kind: "email" }];
  const { stats } = L.dedupe.find(recs, keys, { threshold: 0.7, maxBlock: 100 });
  assert.ok(stats.compared < 2000, `compared ${stats.compared}`);
});

test("partner merge preconditions", () => {
  const p = L.dedupe.partnerMergeProblems(
    [
      { id: 1, name: "A", parent_id: false, user_ids: [5], email: "a@x" },
      { id: 2, name: "B", parent_id: [1, "A"], user_ids: [6], email: "b@x" },
    ],
    { isAdmin: false },
  );
  assert.equal(p.length, 3);
});

/* ---------------- bulk ---------------- */

test("bulk plan computes changes per type and skips no-ops", () => {
  const fields = {
    name: { type: "char" },
    list_price: { type: "float" },
    category_id: { type: "many2many", relation: "res.partner.category" },
    user_id: { type: "many2one", relation: "res.users" },
    date: { type: "date" },
  };
  const recs = [
    { id: 1, name: "  acme  corp ", list_price: 10, category_id: [3], user_id: [2, "Mitchell"], date: "2026-01-30" },
    { id: 2, name: "Globex", list_price: 0, category_id: [], user_id: false, date: false },
  ];
  const plan = L.bulk.plan(recs, fields, [
    { field: "name", op: "trim" },
    { field: "name", op: "case", value: "title" },
    { field: "list_price", op: "percent", amount: 10 },
    { field: "category_id", op: "add", ids: [4] },
    { field: "user_id", op: "set", value: 2 },
    { field: "date", op: "shift", amount: 3 },
  ]);
  const p1 = plan.find((p) => p.id === 1);
  assert.equal(p1.after.name, "Acme Corp");
  assert.equal(p1.before.name, "  acme  corp ");
  assert.equal(p1.after.list_price, 11);
  assert.deepEqual(p1.after.category_id, [[6, 0, [3, 4]]]);
  assert.ok(!("user_id" in p1.after), "already that value");
  assert.equal(p1.after.date, "2026-02-02");
  const p2 = plan.find((p) => p.id === 2);
  assert.equal(p2.after.user_id, 2);
  assert.ok(!("list_price" in p2.after), "0 * 1.1 = 0, no change");
  assert.ok(!("name" in p2.after));
});

test("bulk onlyEmpty and replace with regex", () => {
  const fields = { phone: { type: "char" }, ref: { type: "char" } };
  const plan = L.bulk.plan(
    [{ id: 1, phone: "555", ref: "A-001" }, { id: 2, phone: false, ref: "B-002" }],
    fields,
    [
      { field: "phone", op: "set", value: "000", onlyEmpty: true },
      { field: "ref", op: "replace", find: "^([A-Z])-", replace: "$1/", regex: true },
    ],
  );
  assert.equal(plan.length, 2);
  assert.ok(!("phone" in plan[0].after));
  assert.equal(plan[1].after.phone, "000");
  assert.equal(plan[0].after.ref, "A/001");
});

/* ---------------- journal (with a fake client) ---------------- */

function fakeClient(db) {
  return {
    async read(model, ids, fields) {
      return ids.filter((id) => db[model][id]).map((id) => ({ id, ...db[model][id] }));
    },
    async write(model, ids, vals) {
      for (const id of ids) {
        const v = { ...vals };
        for (const [k, x] of Object.entries(v)) if (Array.isArray(x) && Array.isArray(x[0]) && x[0][0] === 6) v[k] = x[0][2];
        Object.assign(db[model][id], v);
      }
      return true;
    },
    async search(model, domain) {
      const ids = domain[0][2];
      return ids.filter((id) => db[model][id]);
    },
    async unlink(model, ids) {
      for (const id of ids) delete db[model][id];
      return true;
    },
    async fieldsGet() {
      return {};
    },
  };
}

test("journal undo restores values and skips records changed since", async () => {
  const db = { "res.partner": { 1: { name: "New A" }, 2: { name: "Changed by someone" }, 3: { name: "x" } } };
  const client = fakeClient(db);
  const j = L.journal.createJournal(L.store.scoped("test"));
  const entry = await j.add({
    kind: "bulk",
    title: "Rename",
    model: "res.partner",
    ops: [
      { type: "write", model: "res.partner", fields: { name: { type: "char" } }, changes: [{ id: 1, before: { name: "Old A" }, after: { name: "New A" } }, { id: 2, before: { name: "Old B" }, after: { name: "New B" } }] },
      { type: "create", model: "res.partner", ids: [3] },
    ],
  });
  const res = await j.undo(client, entry);
  assert.equal(db["res.partner"][1].name, "Old A");
  assert.equal(db["res.partner"][2].name, "Changed by someone");
  assert.equal(res.skipped, 1);
  assert.equal(res.deleted, 1);
  assert.equal(db["res.partner"][3], undefined);
  const [saved] = await j.list();
  assert.equal(saved.status, "partial");
});

/* ---------------- access ---------------- */

test("access error parsing", () => {
  const msg = `Uh-oh! Looks like you have stumbled upon some top-secret records.

Sorry, Marc Demo (id=6) doesn't have 'write' access to:
- Sales Order, S00012 (sale.order: 12)
- Sales Order, S00013 (sale.order: 13)

Blame the following rules:
- Personal Orders

If you really, really need access, perhaps you can win over your friendly administrator with a batch of freshly baked cookies.`;
  const p = L.access.parseError(msg);
  assert.equal(p.model, "sale.order");
  assert.deepEqual(p.ids, [12, 13]);
  assert.equal(p.operation, "write");
  assert.deepEqual(p.rules, ["Personal Orders"]);
  assert.equal(p.userId, 6);
  assert.equal(p.userName, "Marc Demo");
  assert.equal(L.access.parseError("You are not allowed to access 'Contact' (res.partner) records.").model, "res.partner");
});

test("access rule evaluation with a user proxy", () => {
  const user = { __record: true, ids: [6], id: 6, __getattr__: (n) => (n === "id" ? 6 : n === "partner_id" ? { __record: true, ids: [9], id: 9, __getattr__: (m) => (m === "id" ? 9 : [9]) } : null) };
  const env = L.access.ruleEnv(user, [1, 2], 1);
  assert.deepEqual(L.access.evalRule("['|', ('user_id', '=', user.id), ('user_id', '=', False)]", env).domain, ["|", ["user_id", "=", 6], ["user_id", "=", false]]);
  assert.deepEqual(L.access.evalRule("[('company_id', 'in', company_ids + [False])]", env).domain, [["company_id", "in", [1, 2, false]]]);
  assert.deepEqual(L.access.evalRule("[('partner_id', 'child_of', user.partner_id.id)]", env).domain, [["partner_id", "child_of", 9]]);
  assert.ok(L.access.evalRule("[('x', '=', undefined_name)]", env).error);
});

/* ---------------- diff ---------------- */

test("diff compares sections by key and diffs long text", () => {
  const a = { label: "prod", sections: { settings: { rows: { "web.base.url": { key: "web.base.url", value: "https://erp.example.com" }, "x.y": { key: "x.y", value: "1" } } }, views: { rows: { "xml:base.v": { name: "v", arch_db: "<a>\n<b/>\n</a>" } } } } };
  const b = { label: "staging", sections: { settings: { rows: { "web.base.url": { key: "web.base.url", value: "https://staging.example.com" }, "z": { key: "z", value: "2" } } }, views: { rows: { "xml:base.v": { name: "v", arch_db: "<a>\n<c/>\n</a>" } } } } };
  const c = L.diff.compare(a, b);
  const s = c.sections.find((x) => x.id === "settings");
  assert.equal(s.changed.length, 1);
  assert.equal(s.removed[0].key, "x.y");
  assert.equal(s.added[0].key, "z");
  const v = c.sections.find((x) => x.id === "views");
  assert.equal(v.changed[0].changes[0].long, true);
  const ld = L.diff.lineDiff("<a>\n<b/>\n</a>", "<a>\n<c/>\n</a>");
  assert.deepEqual(ld.filter((o) => o.type !== "same").map((o) => o.type + o.text), ["del<b/>", "add<c/>"]);
  const sheets = L.diff.toSheets(c);
  assert.equal(sheets[0].name, "Summary");
});

/* ---------------- importer ---------------- */

test("importer maps headers by name, label, synonym and type", () => {
  const fields = {
    name: { type: "char", string: "Name", store: true, required: true },
    email: { type: "char", string: "Email", store: true },
    country_id: { type: "many2one", string: "Country", relation: "res.country", store: true },
    vat: { type: "char", string: "Tax ID", store: true },
    is_company: { type: "boolean", string: "Is a Company", store: true },
    zip: { type: "char", string: "Zip", store: true },
  };
  const headers = ["Company Name", "E-mail", "Country", "ABN", "Postcode", "Unrelated"];
  const rows = [["Acme", "a@acme.com", "Australia", "51 824 753 556", "2000", "?"]];
  const m = L.importer.mapColumns(headers, rows, fields);
  assert.deepEqual(m.map((x) => x.field), ["name", "email", "country_id", "vat", "zip", null]);
});

test("importer converts numbers, dates, booleans and selections", () => {
  const C = L.importer.convert;
  assert.equal(C({ type: "float" }, "1.234,56", { decimalComma: 1 }).value, "1234.56");
  assert.equal(C({ type: "float" }, "$1,234.56").value, "1234.56");
  assert.equal(C({ type: "float" }, "(12.50)").value, "-12.5");
  assert.equal(C({ type: "date" }, "03/04/2026", { dateOrder: "dmy" }).value, "2026-04-03");
  assert.equal(C({ type: "date" }, "03/04/2026", { dateOrder: "mdy" }).value, "2026-03-04");
  assert.equal(C({ type: "datetime" }, "2026-05-06 7:30").value, "2026-05-06 07:30:00");
  assert.equal(C({ type: "boolean" }, "Yes").value, "1");
  assert.ok(C({ type: "boolean" }, "maybe").error);
  const sel = { type: "selection", selection: [["draft", "Quotation"], ["sale", "Sales Order"]] };
  assert.equal(C(sel, "Sales order").value, "sale");
  assert.ok(C(sel, "Cancelled").error);
});

test("importer profile detects day-first dates", () => {
  const p = L.importer.profile(["13/01/2026", "02/03/2026", "25/12/2026"]);
  assert.equal(p.dateOrder, "dmy");
});

/* ---------------- files ---------------- */

test("csv parse with quotes, separators and BOM", () => {
  const { rows, separator } = L.csv.read(new TextEncoder().encode('﻿name;city\n"Acme; Inc";"Paris"\n"Multi\nline";x\n'));
  assert.equal(separator, ";");
  assert.deepEqual(rows, [["name", "city"], ["Acme; Inc", "Paris"], ["Multi\nline", "x"]]);
  assert.equal(L.csv.write([["a", 'b"c']]), '﻿a,"b""c"\r\n');
});

test("xlsx write then read keeps types", async () => {
  const bytes = await L.xlsx.write([
    { name: "Data", rows: [["Name", "Amount", "When", "OK"], ["Acme", 12.5, { v: "2026-03-01", t: "date" }, true], ["Ünïcode <&>", -3, null, false]] },
    { name: "Other/Sheet?", rows: [["x"]] },
  ]);
  const wb = await L.xlsx.read(bytes);
  assert.equal(wb.sheets.length, 2);
  assert.equal(wb.sheets[1].name, "Other Sheet");
  assert.deepEqual(wb.sheets[0].rows[1], ["Acme", 12.5, "2026-03-01", true]);
  assert.deepEqual(wb.sheets[0].rows[2], ["Ünïcode <&>", -3, null, false]);
});

test("access error parsing, Odoo 20 wording", () => {
  const msg = "Uh-oh! Looks like you have stumbled upon some top-secret records.\n\nSorry, Lantern Salesman (id=7) doesn't have 'write' access to:\n- Sales Order, S00040 (sale.order: 40)\n\nBlame the following accesses:\n- Personal Orders\n- Sales Order multi-company\n\nIf you really, really need access, perhaps you can win over your friendly administrator with a batch of freshly baked cookies.";
  const p = L.access.parseError(msg);
  assert.equal(p.model, "sale.order");
  assert.deepEqual(p.ids, [40]);
  assert.equal(p.operation, "write");
  assert.equal(p.userId, 7);
  assert.deepEqual(p.rules, ["Personal Orders", "Sales Order multi-company"]);
});

test("diff sections follow the Odoo version", () => {
  const ids = (v) => L.diff.sectionsFor(v).map((s) => s.id);
  assert.ok(ids(19).includes("rules") && ids(19).includes("access") && !ids(19).includes("accesses"));
  assert.ok(ids(20).includes("accesses") && !ids(20).includes("rules") && !ids(20).includes("access"));
  assert.equal(ids(undefined).length, L.diff.SECTIONS.length);
});
