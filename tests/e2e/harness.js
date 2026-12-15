/* E2E harness: real Chromium + the unpacked extension + a real Odoo.
 *
 *   ODOO_URL=http://127.0.0.1:8069 ODOO_DB=lantern node tests/e2e/run.js
 *
 * The extension is built with host access to ODOO_URL (tools/build.py --test) so the
 * service worker can inject the panel the same way the toolbar button does.
 */
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const { chromium } = require("playwright");

const ROOT = path.resolve(__dirname, "..", "..");
const URL_ = process.env.ODOO_URL || "http://127.0.0.1:8069";
const DB = process.env.ODOO_DB || "lantern";
const LOGIN = process.env.ODOO_LOGIN || "admin";
const PASSWORD = process.env.ODOO_PASSWORD || "admin";
const OUT = path.join(__dirname, "out");

/** JSON-RPC as admin, for test setup and verification (not through the extension). */
async function rpcSession() {
  let cookie = "";
  async function route(p, params) {
    const res = await fetch(URL_ + p, { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie }, body: JSON.stringify({ jsonrpc: "2.0", method: "call", params }) });
    const sc = res.headers.get("set-cookie");
    if (sc) cookie = sc.split(";")[0];
    const data = await res.json();
    if (data.error) throw new Error(`${p}: ${data.error.data ? data.error.data.message : data.error.message}`);
    return data.result;
  }
  await route("/web/session/authenticate", { db: DB, login: LOGIN, password: PASSWORD });
  const call = (model, method, args = [], kwargs = {}) => route(`/web/dataset/call_kw/${model}/${method}`, { model, method, args, kwargs });
  const ref = async (xmlid) => {
    const [mod, name] = xmlid.split(".");
    const r = await call("ir.model.data", "search_read", [[["module", "=", mod], ["name", "=", name]]], { fields: ["res_id"] });
    return r[0] && r[0].res_id;
  };
  return { call, ref };
}

async function launch() {
  execFileSync("python3", [path.join(ROOT, "tools", "build.py"), "--test", URL_], { stdio: "ignore" });
  const ext = path.join(ROOT, "dist", "test");
  fs.mkdirSync(OUT, { recursive: true });
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), "lantern-e2e-"));
  const context = await chromium.launchPersistentContext(userDir, {
    channel: "chromium",
    headless: true,
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  });
  let [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent("serviceworker", { timeout: 15000 });
  const page = context.pages()[0] || (await context.newPage());
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && /lantern/i.test(m.text()) && errors.push(m.text()));
  await page.goto(`${URL_}/web/login?db=${DB}`);
  await page.fill("input[name=login]", LOGIN);
  await page.fill("input[name=password]", PASSWORD);
  await Promise.all([page.waitForURL(/\/odoo/), page.click("button[type=submit]")]);
  return { context, page, sw, errors };
}

/** Open (or toggle) Lantern on the current page through the service worker. */
async function openPanel(page, sw) {
  lastSw = sw;
  await page.evaluate(() => (document.documentElement.dataset.lanternTest = "1"));
  await sw.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    await toggle(tab); // eslint-disable-line no-undef
  });
  await page.locator("lantern-panel .panel").waitFor({ state: "visible", timeout: 15000 });
  await page.locator("lantern-panel .foot .db").waitFor({ timeout: 15000 });
}

function panel(page) {
  return page.locator("lantern-panel .panel");
}

let lastSw = null;

async function nav(page, label) {
  // A full page load removes the panel (the extension only runs where it was opened): open it again.
  if (lastSw && !(await page.locator("lantern-panel .panel").isVisible().catch(() => false))) await openPanel(page, lastSw);
  await panel(page).locator(`.rail-btn[aria-label="${label}"]`).click();
  await panel(page).locator(".top h2", { hasText: label }).waitFor();
}

async function shot(page, name) {
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
}

module.exports = { launch, openPanel, panel, nav, shot, rpcSession, URL_, DB, OUT };
