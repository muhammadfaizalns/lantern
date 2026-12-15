/* Quick check: the extension loads, the panel opens on Contacts and finds its context. */
const { launch, openPanel, panel, shot, URL_ } = require("./harness");

(async () => {
  const { context, page, sw, errors } = await launch();
  try {
    await page.goto(`${URL_}/odoo/contacts`);
    await page.locator(".o_kanban_view, .o_list_view").first().waitFor();
    await openPanel(page, sw);
    await panel(page).locator(".chip.brand", { hasText: "res.partner" }).waitFor({ timeout: 10000 });
    await shot(page, "00-home");
    console.log("smoke ok", errors.length ? errors : "");
  } catch (e) {
    await shot(page, "00-smoke-failure");
    console.error("SMOKE FAILED", e.message, errors);
    process.exitCode = 1;
  } finally {
    await context.close();
  }
})();
