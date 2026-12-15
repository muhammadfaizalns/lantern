/* Lantern background: injects (or toggles) the panel in the active tab when the toolbar
 * button or the keyboard shortcut is used. It relies on activeTab, so Lantern has no
 * standing access to any site: nothing runs on a page until you open it there.
 */
const api = globalThis.browser || globalThis.chrome;

const CORE = [
  "src/core/ns.js",
  "src/core/py.js",
  "src/core/domain.js",
  "src/core/text.js",
  "src/core/zip.js",
  "src/core/xlsx.js",
  "src/core/csv.js",
  "src/core/rpc.js",
  "src/core/schema.js",
  "src/core/store.js",
  "src/core/journal.js",
  "src/core/engines/dedupe.js",
  "src/core/engines/bulk.js",
  "src/core/engines/access.js",
  "src/core/engines/diff.js",
  "src/core/engines/importer.js",
  "src/core/engines/report.js",
  "src/panel/ui.js",
  "src/panel/css.js",
  "src/features/home.js",
  "src/features/health.js",
  "src/features/bulk.js",
  "src/features/access.js",
  "src/features/diff.js",
  "src/features/find.js",
  "src/features/data.js",
  "src/features/console.js",
  "src/features/journal.js",
  "src/panel/shell.js",
];

function badge(tabId, text, title) {
  api.action.setBadgeBackgroundColor({ tabId, color: "#b42318" });
  api.action.setBadgeText({ tabId, text });
  if (title) api.action.setTitle({ tabId, title });
}

async function toggle(tab) {
  if (!tab || tab.id === undefined) return;
  const target = { tabId: tab.id };
  try {
    const [probe] = await api.scripting.executeScript({
      target,
      func: () => {
        if (window.__lantern && typeof window.__lantern.toggle === "function") {
          window.__lantern.toggle();
          return "toggled";
        }
        return "fresh";
      },
    });
    if (probe && probe.result === "toggled") return;
    // The page bridge runs in Odoo's own JS world to read the current view and drive it.
    await api.scripting.executeScript({ target, files: ["src/page/bridge.js"], world: "MAIN" });
    await api.scripting.executeScript({ target, files: CORE });
    api.action.setBadgeText({ tabId: tab.id, text: "" });
  } catch (e) {
    // chrome://, about:, the web stores and PDF viewers can't be scripted.
    badge(tab.id, "!", `Lantern can't run on this page: ${e && e.message ? e.message : e}`);
  }
}

api.action.onClicked.addListener(toggle);
