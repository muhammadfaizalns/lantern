/* Lantern namespace. Every module attaches itself to globalThis.Lantern so the same files
 * run as content scripts (no bundler) and under Node for the unit tests.
 */
(() => {
  "use strict";
  const NS = (globalThis.Lantern = globalThis.Lantern || {});
  NS.version = "1.0.0";

  NS.chunk = (arr, size) => {
    const out = [];
    for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
    return out;
  };

  /** Run `fn` over items with at most `limit` promises in flight; keeps order. */
  NS.pool = async (items, limit, fn, signal) => {
    const out = new Array(items.length);
    let next = 0;
    async function worker() {
      while (next < items.length) {
        if (signal && signal.aborted) throw Object.assign(new Error("Stopped"), { aborted: true });
        const i = next++;
        out[i] = await fn(items[i], i);
      }
    }
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
    return out;
  };

  NS.uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  NS.plural = (n, one, many) => `${n.toLocaleString()} ${n === 1 ? one : many || one + "s"}`;

  NS.deepEqual = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  if (typeof module !== "undefined") module.exports = NS;
})();
