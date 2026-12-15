/* Model and field metadata helpers: model list, read<->write value conversion,
 * display formatting, field ranking, and "who references this model" discovery.
 */
(() => {
  "use strict";
  const NS = (globalThis.Lantern = globalThis.Lantern || {});

  const RELATIONAL = new Set(["many2one", "many2many", "one2many"]);
  const X2MANY = new Set(["many2many", "one2many"]);

  /** Value as returned by read() -> value accepted by write(). */
  function toWrite(field, v) {
    if (!field) return v;
    if (field.type === "many2one") return Array.isArray(v) ? v[0] : v || false;
    if (field.type === "many2many") return [[6, 0, Array.isArray(v) ? v.slice().sort((a, b) => a - b) : []]];
    if (field.type === "one2many") return undefined; // never written back wholesale
    if (v === undefined) return false;
    return v;
  }

  /** Comparable form of a read value (m2o -> id, x2m -> sorted ids). */
  function comparable(field, v) {
    if (!field) return v;
    if (field.type === "many2one") return Array.isArray(v) ? v[0] : v || false;
    if (X2MANY.has(field.type)) return Array.isArray(v) ? v.slice().sort((a, b) => a - b) : [];
    if (field.type === "float" || field.type === "monetary") return typeof v === "number" ? Math.round(v * 1e6) / 1e6 : v;
    if (v === "" ) return false;
    return v === undefined ? false : v;
  }

  function sameValue(field, a, b) {
    return JSON.stringify(comparable(field, a)) === JSON.stringify(comparable(field, b));
  }

  /** Short human text for a read value. */
  function display(field, v, names = null) {
    if (v === false || v === null || v === undefined || v === "") return field && field.type === "boolean" ? "No" : "";
    if (!field) return typeof v === "object" ? JSON.stringify(v) : String(v);
    switch (field.type) {
      case "boolean":
        return v ? "Yes" : "No";
      case "many2one":
        return Array.isArray(v) ? v[1] || `#${v[0]}` : names && names[v] ? names[v] : `#${v}`;
      case "many2many":
      case "one2many":
        if (!Array.isArray(v)) return "";
        if (names) return v.map((id) => names[id] || `#${id}`).join(", ");
        return v.length ? `${v.length} record${v.length === 1 ? "" : "s"}` : "";
      case "selection": {
        const hit = (field.selection || []).find((s) => s[0] === v);
        return hit ? hit[1] : String(v);
      }
      case "float":
      case "monetary":
        return typeof v === "number" ? v.toLocaleString(undefined, { maximumFractionDigits: 6 }) : String(v);
      case "html":
        return String(v).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      case "binary":
        return "(file)";
      default:
        return typeof v === "object" ? JSON.stringify(v) : String(v);
    }
  }

  /** Fields worth showing first (name-like, identifiers, contact data). */
  function rank(fields, name) {
    const f = fields[name];
    if (!f) return -1;
    let s = 0;
    if (name === "name" || name === "display_name") s += 100;
    if (/^(email|phone|mobile|vat|ref|default_code|barcode|code|login|website)$/.test(name)) s += 60;
    if (f.required) s += 20;
    if (f.store !== false) s += 10;
    if (f.type === "many2one" || f.type === "selection") s += 8;
    if (/^(create_|write_|__|message_|activity_|website_message|access_|rating_)/.test(name)) s -= 60;
    if (f.type === "binary" || f.type === "html" || f.type === "properties") s -= 30;
    if (f.readonly && !f.store) s -= 10;
    return s;
  }

  function sortedFields(fields, filter = () => true) {
    return Object.keys(fields)
      .filter((n) => filter(fields[n], n))
      .sort((a, b) => rank(fields, b) - rank(fields, a) || (fields[a].string || a).localeCompare(fields[b].string || b));
  }

  /** Writable, stored, user-facing fields. */
  function editable(fields, name) {
    const f = fields[name];
    if (!f) return false;
    if (f.readonly && !f.related) return false;
    if (f.store === false && !f.company_dependent) return false;
    if (["id", "create_uid", "create_date", "write_uid", "write_date", "display_name", "__last_update"].includes(name)) return false;
    if (["binary", "one2many", "properties", "properties_definition", "json", "reference", "many2one_reference"].includes(f.type)) return false;
    return true;
  }

  function createClient(client) {
    let models = null;

    async function listModels() {
      if (!models) {
        models = client
          .searchRead("ir.model", [["transient", "=", false]], ["model", "name"], { order: "model" })
          .then((rows) => rows.map((r) => ({ model: r.model, name: r.name })))
          .catch(() => []);
      }
      return models;
    }

    /** Stored many2one / many2many fields elsewhere that point to `model`. */
    async function references(model) {
      const rows = await client.searchRead(
        "ir.model.fields",
        [["relation", "=", model], ["ttype", "in", ["many2one", "many2many"]], ["store", "=", true]],
        ["name", "model", "ttype", "field_description", "model_id"],
        { order: "model, name" },
      );
      // skip transient models and Lantern-irrelevant internals
      const transient = new Set(
        (await client.searchRead("ir.model", [["transient", "=", true]], ["model"]).catch(() => [])).map((r) => r.model),
      );
      const internal = /^(ir\.|base\.|bus\.|mail\.(followers|message|notification|tracking))/;
      return rows.filter((r) => !transient.has(r.model) && (!internal.test(r.model) || r.model === "ir.attachment"));
    }

    return { listModels, references };
  }

  NS.schema = { RELATIONAL, X2MANY, toWrite, comparable, sameValue, display, rank, sortedFields, editable, createClient };
  if (typeof module !== "undefined") module.exports = NS.schema;
})();
