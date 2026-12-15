/* Persistent storage per Odoo database (chrome.storage.local), with an in-memory
 * fallback so the same code runs in tests.
 */
(() => {
  "use strict";
  const NS = (globalThis.Lantern = globalThis.Lantern || {});

  const ext = (globalThis.browser && globalThis.browser.storage) || (globalThis.chrome && globalThis.chrome.storage) || null;
  const memory = new Map();

  const backend = ext && ext.local
    ? {
        get: (k) => new Promise((res) => ext.local.get(k, (o) => res(o ? o[k] : undefined))).catch(() => undefined),
        set: (k, v) => new Promise((res) => ext.local.set({ [k]: v }, () => res())),
        remove: (k) => new Promise((res) => ext.local.remove(k, () => res())),
        keys: () => new Promise((res) => ext.local.get(null, (o) => res(Object.keys(o || {})))),
      }
    : {
        get: async (k) => (memory.has(k) ? JSON.parse(memory.get(k)) : undefined),
        set: async (k, v) => void memory.set(k, JSON.stringify(v)),
        remove: async (k) => void memory.delete(k),
        keys: async () => [...memory.keys()],
      };

  function scoped(scope) {
    const prefix = `lantern|${scope}|`;
    return {
      get: async (k, dflt = undefined) => {
        const v = await backend.get(prefix + k);
        return v === undefined ? dflt : v;
      },
      set: (k, v) => backend.set(prefix + k, v),
      remove: (k) => backend.remove(prefix + k),
      keys: async () => (await backend.keys()).filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length)),
    };
  }

  NS.store = { scoped, global: scoped("global"), backend };
  if (typeof module !== "undefined") module.exports = NS.store;
})();
