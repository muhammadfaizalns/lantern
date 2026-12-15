/* End-to-end suite against a real Odoo with demo data (Contacts, Sales, Purchase, Inventory,
 * Accounting). Every scenario drives the panel like a user and checks the database after.
 *
 *   NODE_PATH=$(npm root -g) ODOO_URL=http://127.0.0.1:8069 ODOO_DB=lantern node tests/e2e/run.js [filter]
 */
const path = require("node:path");
const fs = require("node:fs");
const { launch, openPanel, panel, nav, shot, rpcSession, URL_, OUT } = require("./harness");

require(path.join(__dirname, "..", "..", "src", "core", "ns.js"));
require(path.join(__dirname, "..", "..", "src", "core", "zip.js"));
require(path.join(__dirname, "..", "..", "src", "core", "xlsx.js"));
const L = globalThis.Lantern;

const only = process.argv[2] || "";
const results = [];

function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

/** Pick an item in a Lantern combo (model/field/record picker) by typing. */
async function combo(locator, text, pick = null) {
  const input = locator.locator("input.combo-input").first();
  await input.click();
  await input.fill(text);
  const item = locator.locator(".combo-item", { hasText: pick || text }).first();
  await item.waitFor({ timeout: 10000 });
  await item.dispatchEvent("mousedown");
}

/** Pick a model by its exact technical name (Odoo 20 has several models labelled "...Product..."). */
async function pickModel(p, model) {
  const box = fieldBox(p, "Model");
  const input = box.locator("input.combo-input").first();
  await input.click();
  await input.fill(model);
  const esc = model.replace(/\./g, "\\.");
  const item = box.locator(".combo-item", { has: p.page().locator(".combo-hint", { hasText: new RegExp(`^${esc}$`) }) }).first();
  await item.waitFor({ timeout: 10000 });
  await item.dispatchEvent("mousedown");
}

function fieldBox(p, label) {
  return p.locator("label.field", { has: p.page().locator(".field-label", { hasText: label }) }).first();
}

async function confirmModal(p, label) {
  const btn = p.locator(".modal .actions button", { hasText: label });
  await btn.waitFor({ timeout: 10000 });
  await btn.click();
}

/** Odoo 20 replaced set_param with typed setters. */
async function setParam(rpc, key, value) {
  try {
    return await rpc.call("ir.config_parameter", "set_param", [key, value]);
  } catch (e) {
    if (!/does not exist/.test(e.message)) throw e;
    return rpc.call("ir.config_parameter", "set_str", [key, value || ""]);
  }
}

async function cleanup(rpc) {
  const del = async (model, domain) => {
    const ids = await rpc.call(model, "search", [domain], { context: { active_test: false } });
    if (ids.length) await rpc.call(model, "unlink", [ids]).catch(async () => rpc.call(model, "write", [ids, { active: false }]).catch(() => {}));
  };
  await del("sale.order", [["client_order_ref", "=", "LANTERN-E2E"]]);
  await del("res.users", [["login", "=", "lantern_sales"]]);
  await del("res.partner", [["name", "ilike", "lantern"]]);
  await del("product.template", [["name", "ilike", "lantern"], ["name", "ilike", "widget"]]);
  await del("res.partner.category", [["name", "ilike", "lanterntag"]]);
  await setParam(rpc, "lantern.e2e", false).catch(() => {});
}

async function main() {
  const rpc = await rpcSession();
  await cleanup(rpc);
  const { context, page, sw, errors } = await launch();
  const p = panel(page);
  const scenario = async (name, fn) => {
    if (only && !name.toLowerCase().includes(only.toLowerCase())) return;
    const t0 = Date.now();
    try {
      await fn();
      results.push({ name, ok: true, ms: Date.now() - t0 });
      console.log(`  ✓ ${name} (${Date.now() - t0} ms)`);
    } catch (e) {
      results.push({ name, ok: false, error: e.message });
      console.log(`  ✕ ${name}: ${process.env.VERBOSE ? e.message : e.message.split("\n")[0]}`);
      await shot(page, `fail-${name.replace(/\W+/g, "_")}`);
    }
  };

  await page.goto(`${URL_}/odoo/contacts`);
  await page.locator(".o_kanban_view, .o_list_view").first().waitFor();
  await openPanel(page, sw);

  /* ---------------- console ---------------- */
  await scenario("Console reads and confirms writes", async () => {
    await nav(page, "ORM Console");
    const ed = p.locator("textarea[aria-label='Python expression']");
    await ed.fill("res.users.browse(uid).read(['name', 'login'])");
    await ed.press("Enter");
    await p.locator(".tbl td", { hasText: "admin" }).first().waitFor({ timeout: 10000 });
    await ed.fill("res.partner.search_read([('is_company', '=', True)], ['name'], limit=3)");
    await ed.press("Enter");
    await p.locator(".badge", { hasText: "3 items" }).waitFor();
    await shot(page, "10-console");
    await ed.fill("res.partner.browse([1]).write({'comment': 'x'})");
    await ed.press("Enter");
    await p.locator(".modal h3", { hasText: "Run write on res.partner" }).waitFor();
    await confirmModal(p, "Cancel");
    await ed.fill("res.partner.sudo().read(['name'])");
    await ed.press("Enter");
    await p.locator(".callout", { hasText: "runs every call as you" }).waitFor();
  });

  /* ---------------- duplicates: contacts (Odoo's merge) ---------------- */
  await scenario("Data Health finds and merges duplicate contacts", async () => {
    const a = await rpc.call("res.partner", "create", [{ name: "Lantern Dup Company", email: "dup@lantern-e2e.test", phone: "+61 2 9999 0000", is_company: true }]);
    await rpc.call("res.partner", "create", [{ name: "LANTERN DUP COMPANY PTY LTD", email: "Dup@Lantern-E2E.test", is_company: true }]);
    await rpc.call("res.partner", "create", [{ name: "Lantern Dupp Company", phone: "(02) 9999 0000", is_company: true }]);
    await nav(page, "Data Health");
    await p.locator("button", { hasText: "Find duplicates" }).click();
    const cl = p.locator(".cluster-head", { hasText: "Lantern Dup" }).first();
    await cl.waitFor({ timeout: 30000 });
    await cl.click();
    await p.locator("button", { hasText: "Merge into the kept record" }).first().waitFor({ timeout: 20000 });
    await shot(page, "20-dupes-compare");
    await p.locator("button", { hasText: "Merge into the kept record" }).first().click();
    await confirmModal(p, "Merge");
    await page.locator("lantern-panel .toast", { hasText: "Merged into" }).waitFor({ timeout: 30000 });
    const left = await rpc.call("res.partner", "search_count", [[["name", "ilike", "lantern dup"]]]);
    assert(left === 1, `expected 1 contact left, got ${left}`);
    const backup = await rpc.call("res.partner", "search_count", [[["id", "=", a]]]);
    assert(backup <= 1, "kept or merged");
  });

  /* ---------------- duplicates: products (reversible merge + undo) ---------------- */
  await scenario("Generic merge moves references, archives, and undoes", async () => {
    const keep = await rpc.call("product.template", "create", [{ name: "Lantern Widget", default_code: "LW-1", list_price: 10 }]);
    const dup = await rpc.call("product.template", "create", [{ name: "Lantern  widget", list_price: 10 }]);
    const [dupTmpl] = await rpc.call("product.template", "read", [[dup], ["product_variant_id"]]);
    const [keepTmpl] = await rpc.call("product.template", "read", [[keep], ["product_variant_id"]]);
    const partner = (await rpc.call("res.partner", "search", [[["is_company", "=", true]]], { limit: 1 }))[0];
    const so = await rpc.call("sale.order", "create", [{ partner_id: partner, client_order_ref: "LANTERN-E2E", order_line: [[0, 0, { product_id: dupTmpl.product_variant_id[0], product_uom_qty: 2 }]] }]);
    const [line] = await rpc.call("sale.order.line", "search_read", [[["order_id", "=", so]]], { fields: ["product_id"] });

    await nav(page, "Data Health");
    await pickModel(p, "product.template");
    await p.locator("button", { hasText: "Find duplicates" }).waitFor();
    await p.locator("button", { hasText: "Find duplicates" }).click();
    const cl = p.locator(".cluster-head", { hasText: "Lantern" }).first();
    await cl.waitFor({ timeout: 30000 });
    await cl.click();
    const mergeBtn = p.locator("button", { hasText: "Merge into the kept record" }).first();
    await mergeBtn.waitFor({ timeout: 20000 });
    // keep the record with the code
    const keepRadio = p.locator(".cmp thead th", { hasText: `#${keep} ` }).locator("input[type=radio]");
    if (await keepRadio.count()) await keepRadio.check();
    await mergeBtn.click();
    await confirmModal(p, "Merge");
    await page.locator("lantern-panel .toast", { hasText: /Merged into .*Lantern Widget/ }).waitFor({ timeout: 60000 });
    const [lineAfter] = await rpc.call("sale.order.line", "read", [[line.id], ["product_id"]]);
    assert(lineAfter.product_id[0] === keepTmpl.product_variant_id[0], `line should point to the kept variant, got ${JSON.stringify(lineAfter.product_id)}`);
    const [dupAfter] = await rpc.call("product.template", "read", [[dup], ["active"]], { context: { active_test: false } });
    assert(dupAfter.active === false, "duplicate archived");

    // undo from the journal
    await nav(page, "Change Journal");
    await p.locator("details.details summary", { hasText: "Merged" }).first().click();
    await p.locator("button", { hasText: "Check & undo" }).first().click();
    await p.locator(".row button", { hasText: /^Undo$/ }).first().click();
    await page.locator("lantern-panel .toast", { hasText: "Undone" }).waitFor({ timeout: 60000 });
    const [lineBack] = await rpc.call("sale.order.line", "read", [[line.id], ["product_id"]]);
    assert(lineBack.product_id[0] === dupTmpl.product_variant_id[0], "line restored to the duplicate");
    const [dupBack] = await rpc.call("product.template", "read", [[dup], ["active"]], { context: { active_test: false } });
    assert(dupBack.active === true, "duplicate unarchived");
    await shot(page, "21-journal-undo");
  });

  /* ---------------- bulk edit ---------------- */
  await scenario("Bulk edit previews, applies and undoes", async () => {
    const ids = [];
    for (const n of ["Lantern Bulk A", "Lantern Bulk B", "Lantern Bulk C"]) ids.push(await rpc.call("res.partner", "create", [{ name: n, function: n.endsWith("C") ? "Already" : false }]));
    await page.goto(`${URL_}/odoo/contacts`);
    await page.locator(".o_kanban_view, .o_list_view").first().waitFor();
    await nav(page, "Bulk Edit");
    const recordsSel = p.locator("label.field", { hasText: "Records" }).locator("select");
    await recordsSel.selectOption("domain");
    await p.locator("label.field", { hasText: "Records" }).locator("textarea").fill("[('name', 'ilike', 'Lantern Bulk')]");
    await combo(p.locator(".opline").first(), "Job Position");
    await p.locator(".opline input.input:not(.combo-input)").first().fill("Lantern Tester");
    await p.locator(".opline .check", { hasText: "Only where empty" }).locator("input").check();
    await p.locator("button", { hasText: "Preview changes" }).click();
    await p.locator(".stat .l", { hasText: "records will change" }).waitFor();
    const n = await p.locator(".stat .n").first().textContent();
    assert(n.trim() === "2", `2 records should change (one already has a value), got ${n}`);
    await shot(page, "30-bulk-preview");
    await p.locator("button", { hasText: "Apply to 2 records" }).click();
    await confirmModal(p, "Apply changes");
    await p.locator(".callout", { hasText: "2 records changed" }).waitFor({ timeout: 30000 });
    let rows = await rpc.call("res.partner", "read", [ids, ["function"]]);
    assert(rows.filter((r) => r.function === "Lantern Tester").length === 2, "written");
    await p.locator("button", { hasText: "Undo" }).first().click();
    await p.locator("button", { hasText: "Check & undo" }).first().click();
    await p.locator(".row button", { hasText: /^Undo$/ }).first().click();
    await page.locator("lantern-panel .toast", { hasText: "Undone" }).waitFor({ timeout: 30000 });
    rows = await rpc.call("res.partner", "read", [ids, ["function"]]);
    assert(rows.filter((r) => r.function === "Lantern Tester").length === 0 && rows.some((r) => r.function === "Already"), "restored");
  });

  /* ---------------- access inspector ---------------- */
  await scenario("Access Inspector explains a record rule denial", async () => {
    const gid = await rpc.ref("sales_team.group_sale_salesman");
    const fields = await rpc.call("res.users", "fields_get", [], { attributes: ["type"] });
    const gf = fields.group_ids ? "group_ids" : "groups_id";
    const uid = await rpc.call("res.users", "create", [{ name: "Lantern Salesman", login: "lantern_sales", [gf]: [[6, 0, [gid, await rpc.ref("base.group_user")]]] }]);
    const partner = (await rpc.call("res.partner", "search", [[["is_company", "=", true]]], { limit: 1 }))[0];
    const so = await rpc.call("sale.order", "create", [{ partner_id: partner, user_id: 2, client_order_ref: "LANTERN-E2E" }]);
    const [order] = await rpc.call("sale.order", "read", [[so], ["name"]]);
    await nav(page, "Access Inspector");
    await combo(fieldBox(p, "User"), "Lantern Sales", "Lantern Salesman");
    await combo(fieldBox(p, "Model"), "sale.order", "Sales Order");
    await combo(fieldBox(p, "Record"), order.name);
    await p.locator("button.btn", { hasText: /^Explain$/ }).click();
    await p.locator(".callout-deny", { hasText: "can't read this record" }).waitFor({ timeout: 30000 });
    const txt = await p.locator(".body").textContent();
    assert(/Personal Orders/.test(txt), "names the Personal Orders rule");
    await shot(page, "40-access");
    // the same user can read their own order
    await rpc.call("sale.order", "write", [[so], { user_id: uid }]);
    await p.locator("button.btn", { hasText: /^Explain$/ }).click();
    await p.locator(".callout-ok", { hasText: "can read this record" }).waitFor({ timeout: 30000 });
    // paste-an-error flow
    await p.locator(".seg-btn", { hasText: "Paste an error" }).click();
    await p.locator("textarea").fill(`Sorry, Lantern Salesman (id=${uid}) doesn't have 'write' access to:\n- Sales Order, ${order.name} (sale.order: ${so})`);
    await p.locator("button", { hasText: "Explain this error" }).click();
    await p.locator(".callout", { hasText: "operation: edit" }).waitFor();
  });

  /* ---------------- database diff ---------------- */
  await scenario("Database Diff snapshots and finds a changed parameter", async () => {
    await nav(page, "Database Diff");
    await p.locator("button", { hasText: "Take snapshot" }).click();
    await page.locator("lantern-panel .toast", { hasText: "saved" }).waitFor({ timeout: 120000 });
    await setParam(rpc, "lantern.e2e", "changed");
    await p.locator("button.btn", { hasText: /^Compare$/ }).click();
    await p.locator(".stat .l", { hasText: "only in B" }).waitFor({ timeout: 120000 });
    await p.locator("input[placeholder^='Filter (record']").fill("lantern.e2e");
    const sec = p.locator("details.details summary", { hasText: "System parameters" });
    await sec.waitFor();
    await sec.click();
    await p.locator(".details-body", { hasText: "lantern.e2e" }).first().waitFor();
    await shot(page, "50-diff");
    const dl = page.waitForEvent("download");
    await p.locator("button", { hasText: "Excel report" }).click();
    const file = await (await dl).path();
    const wb = await L.xlsx.read(fs.readFileSync(file));
    assert(wb.sheets[0].name === "Summary", "report has a summary");
  });

  /* ---------------- import ---------------- */
  await scenario("Import resolves typos, dry-runs, imports and undoes", async () => {
    await page.goto(`${URL_}/odoo/contacts`);
    await page.locator(".o_kanban_view, .o_list_view").first().waitFor();
    await nav(page, "Import & Export");
    const csv = path.join(OUT, "import.csv");
    fs.writeFileSync(csv, "Name,E-mail,Country,Tags\nLantern Import A,a@lantern-e2e.test,Frnace,LanternTag\nLantern Import B,b@lantern-e2e.test,Belgium,\n");
    const chooser = page.waitForEvent("filechooser");
    await p.locator(".drop").click();
    await (await chooser).setFiles(csv);
    await p.locator("button", { hasText: "Next: review" }).waitFor();
    await shot(page, "60-import-columns");
    await p.locator("button", { hasText: "Next: review" }).click();
    if (await p.locator(".modal").count()) await confirmModal(p, "Use them");
    await p.locator("button", { hasText: /Accept 1 close match/ }).click();
    await p.locator("button", { hasText: /Create 1 missing/ }).click();
    await shot(page, "61-import-review");
    await p.locator("button", { hasText: "Next: check and import" }).click();
    await p.locator("button", { hasText: "Check with Odoo" }).click();
    await p.locator(".callout-ok", { hasText: "would import" }).waitFor({ timeout: 30000 });
    assert((await rpc.call("res.partner", "search_count", [[["name", "ilike", "lantern import"]]])) === 0, "dry run saved nothing");
    await p.locator("button.btn", { hasText: /^Import$/ }).click();
    await p.locator(".callout", { hasText: "2 created" }).waitFor({ timeout: 30000 });
    const [a] = await rpc.call("res.partner", "search_read", [[["name", "=", "Lantern Import A"]]], { fields: ["country_id", "category_id"] });
    assert(a && a.country_id && a.country_id[1] === "France", `country resolved to France, got ${a && JSON.stringify(a.country_id)}`);
    assert(a.category_id.length === 1, "tag created and linked");
    await p.locator("button", { hasText: "Undo this import" }).click();
    await p.locator("button", { hasText: "Check & undo" }).first().click();
    await p.locator(".row button", { hasText: /^Undo$/ }).first().click();
    await page.locator("lantern-panel .toast", { hasText: "Undone" }).waitFor({ timeout: 30000 });
    assert((await rpc.call("res.partner", "search_count", [[["name", "ilike", "lantern import"]]])) === 0, "imported contacts removed");
    assert((await rpc.call("res.partner.category", "search_count", [[["name", "=", "LanternTag"]]])) === 0, "created tag removed");
  });

  /* ---------------- export ---------------- */
  await scenario("Export writes a typed Excel file", async () => {
    await nav(page, "Import & Export");
    await p.locator(".seg-btn", { hasText: "Export" }).click();
    const dl = page.waitForEvent("download");
    await p.locator("button.btn", { hasText: /^Export$/ }).click();
    const file = await (await dl).path();
    const wb = await L.xlsx.read(fs.readFileSync(file));
    assert(wb.sheets[0].rows.length > 5, `rows exported: ${wb.sheets[0].rows.length}`);
  });

  /* ---------------- find ---------------- */
  await scenario("Find builds a domain from values and explains a record", async () => {
    await nav(page, "Find");
    const val = p.locator("h4", { hasText: "Values" }).locator("xpath=following-sibling::div[2]//button").first();
    await val.waitFor({ timeout: 15000 });
    await val.click();
    await p.locator("textarea[aria-label='Domain']").waitFor();
    const d = await p.locator("textarea[aria-label='Domain']").inputValue();
    assert(/country_id/.test(d), `domain has the condition: ${d}`);
    await combo(p.locator("h4", { hasText: "Why is a record" }).locator("xpath=following-sibling::div[1]"), "Azure", "Azure Interior");
    await p.locator(".callout", { hasText: /in the results/ }).first().waitFor({ timeout: 15000 });
    await p.locator("h4", { hasText: /Domain\s*·\s*\d[\d,]* records/ }).waitFor({ timeout: 15000 });
    await shot(page, "70-find");
  });

  /* ---------------- data quality ---------------- */
  await scenario("Data quality scores and lists problems", async () => {
    await rpc.call("res.partner", "create", [{ name: "  lantern  quality  ", email: "not-an-email" }]);
    await nav(page, "Data Health");
    await p.locator(".seg-btn", { hasText: "Data quality" }).click();
    await p.locator("button", { hasText: "Check data quality" }).click();
    await p.locator(".stat .l", { hasText: "health score" }).waitFor({ timeout: 60000 });
    await p.locator("strong", { hasText: "Invalid e-mail" }).first().waitFor();
    await shot(page, "80-quality");
  });

  /* ---------------- report to excel ---------------- */
  await scenario("A sales order prints as an Excel workbook", async () => {
    const so = (await rpc.call("sale.order", "search", [[["order_line", "!=", false]]], { limit: 1 }))[0];
    await page.goto(`${URL_}/odoo/sales/${so}`);
    await page.locator(".o_form_view").first().waitFor();
    await page.waitForTimeout(1000);
    await nav(page, "Import & Export");
    await p.locator(".seg-btn", { hasText: "Report → Excel" }).click();
    const btn = p.locator("button", { hasText: "Download as Excel" });
    await btn.waitFor();
    const dl = page.waitForEvent("download");
    await btn.click();
    const file = await (await dl).path();
    const wb = await L.xlsx.read(fs.readFileSync(file));
    const flat = JSON.stringify(wb.sheets[0].rows);
    assert(wb.sheets[0].rows.length > 5, "report has rows");
    assert(wb.sheets[0].rows.some((r) => r.some((c) => typeof c === "number")), `amounts are numbers: ${flat.slice(0, 300)}`);
    fs.copyFileSync(file, path.join(OUT, "report.xlsx"));
  });

  await context.close();
  await cleanup(rpc).catch(() => {});
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} scenarios passed`);
  if (errors.length) console.log("page errors:", errors);
  if (failed.length) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
