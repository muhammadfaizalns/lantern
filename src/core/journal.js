/* Change journal: every write Lantern makes (bulk edits, imports, merges, fixes) is
 * recorded with the values it replaced, so it can be undone later, even after a reload.
 *
 * entry = {
 *   id, ts, kind: "bulk"|"import"|"merge"|"fix", title, model, status: "applied"|"undone"|"partial",
 *   ops: [
 *     {type: "write", model, fields: {name: fieldMeta}, changes: [{id, before: {...}, after: {...}}]},
 *     {type: "create", model, ids: [...]},
 *     {type: "archive", model, ids: [...]},
 *     {type: "unlinked", model, records: [...]}      // irreversible, kept as a backup
 *   ],
 *   errors: [...]
 * }
 * before/after hold values in write() form (many2one -> id, many2many -> [[6,0,ids]]).
 */
(() => {
  "use strict";
  const NS = (globalThis.Lantern = globalThis.Lantern || {});
  const MAX_ENTRIES = 200;

  function createJournal(store) {
    async function list() {
      return (await store.get("journal", [])) || [];
    }

    async function save(entries) {
      await store.set("journal", entries.slice(0, MAX_ENTRIES));
    }

    async function add(entry) {
      const entries = await list();
      const full = { id: NS.uid(), ts: Date.now(), status: "applied", errors: [], ...entry };
      entries.unshift(full);
      await save(entries);
      return full;
    }

    async function update(id, patch) {
      const entries = await list();
      const i = entries.findIndex((e) => e.id === id);
      if (i >= 0) {
        entries[i] = { ...entries[i], ...patch };
        await save(entries);
        return entries[i];
      }
      return null;
    }

    async function remove(id) {
      await save((await list()).filter((e) => e.id !== id));
    }

    /** Group record ids that get the same values, so undo writes in few calls. */
    function groupByValues(changes, key) {
      const groups = new Map();
      for (const c of changes) {
        const vals = c[key];
        const sig = JSON.stringify(vals);
        if (!groups.has(sig)) groups.set(sig, { vals, ids: [] });
        groups.get(sig).ids.push(c.id);
      }
      return [...groups.values()];
    }

    /**
     * Check which records changed since the entry was applied (someone else edited them).
     * Returns {conflicts: [{id, field, expected, actual}], missing: [ids]}.
     */
    async function check(client, entry) {
      const conflicts = [];
      const missing = [];
      for (const op of entry.ops) {
        if (op.type !== "write") continue;
        const names = Object.keys(op.fields || {});
        const ids = op.changes.map((c) => c.id);
        const current = [];
        for (const part of NS.chunk(ids, 500)) current.push(...(await client.read(op.model, part, names, { context: { active_test: false } })));
        const byId = new Map(current.map((r) => [r.id, r]));
        for (const c of op.changes) {
          const rec = byId.get(c.id);
          if (!rec) {
            missing.push(c.id);
            continue;
          }
          for (const f of Object.keys(c.after)) {
            const meta = op.fields[f];
            const now = NS.schema.toWrite(meta, rec[f]);
            if (JSON.stringify(normalizeWrite(meta, now)) !== JSON.stringify(normalizeWrite(meta, c.after[f]))) {
              conflicts.push({ model: op.model, id: c.id, field: f, expected: c.after[f], actual: now });
            }
          }
        }
      }
      return { conflicts, missing };
    }

    function normalizeWrite(meta, v) {
      if (meta && meta.type === "many2many" && Array.isArray(v) && Array.isArray(v[0]) && v[0][0] === 6) return v[0][2].slice().sort((a, b) => a - b);
      if (meta && (meta.type === "float" || meta.type === "monetary") && typeof v === "number") return Math.round(v * 1e6) / 1e6;
      if (v === "" || v === null || v === undefined) return false;
      return v;
    }

    /**
     * Undo an entry. Conflicting records (changed by someone since) are skipped unless
     * `force`; ops are reversed in the opposite order they were applied.
     */
    async function undo(client, entry, { force = false, onProgress = null, signal = null } = {}) {
      const report = { restored: 0, deleted: 0, unarchived: 0, skipped: 0, errors: [] };
      const { conflicts } = force ? { conflicts: [] } : await check(client, entry);
      const conflictIds = new Set(conflicts.map((c) => `${c.model}:${c.id}`));
      const ops = entry.ops.slice().reverse();
      let done = 0;
      const total = ops.reduce((s, op) => s + (op.changes ? op.changes.length : op.ids ? op.ids.length : 0), 0);
      for (const op of ops) {
        if (signal && signal.aborted) break;
        try {
          if (op.type === "write") {
            const changes = op.changes.filter((c) => {
              if (conflictIds.has(`${op.model}:${c.id}`)) {
                report.skipped++;
                return false;
              }
              return true;
            });
            for (const g of groupByValues(changes, "before")) {
              for (const ids of NS.chunk(g.ids, 200)) {
                try {
                  await client.write(op.model, ids, g.vals, { context: { active_test: false, tracking_disable: false } });
                  report.restored += ids.length;
                } catch (e) {
                  report.errors.push({ model: op.model, ids, message: e.message });
                }
                done += ids.length;
                if (onProgress) onProgress(done, total);
              }
            }
          } else if (op.type === "create") {
            for (const ids of NS.chunk(op.ids, 200)) {
              const existing = await client.search(op.model, [["id", "in", ids]], { context: { active_test: false } });
              if (!existing.length) continue;
              try {
                await client.unlink(op.model, existing);
                report.deleted += existing.length;
              } catch (e) {
                // records now in use elsewhere: archive them instead when possible
                const f = await client.fieldsGet(op.model);
                if (f.active) {
                  await client.write(op.model, existing, { active: false });
                  report.errors.push({ model: op.model, ids: existing, message: `Couldn't delete (${e.message}); archived instead.` });
                } else report.errors.push({ model: op.model, ids: existing, message: e.message });
              }
              done += ids.length;
              if (onProgress) onProgress(done, total);
            }
          } else if (op.type === "archive") {
            await client.write(op.model, op.ids, { active: true }, { context: { active_test: false } });
            report.unarchived += op.ids.length;
          }
        } catch (e) {
          report.errors.push({ model: op.model, message: e.message });
        }
      }
      const status = report.errors.length || report.skipped ? "partial" : "undone";
      await update(entry.id, { status, undoneAt: Date.now(), undoReport: report });
      return { ...report, conflicts };
    }

    return { list, add, update, remove, check, undo };
  }

  NS.journal = { createJournal };
  if (typeof module !== "undefined") module.exports = NS.journal;
})();
