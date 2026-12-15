<p align="center"><img src="store/icon-512.png" width="96" alt=""></p>

<h1 align="center">Lantern: Power Tools for Odoo</h1>

<p align="center">
One browser extension for the jobs Odoo makes hard: cleaning duplicates, changing hundreds of records safely,
working out why someone can't see a record, checking what changed between two databases, and getting data in
and out of spreadsheets.<br>
Works on Odoo 16 to 20, Community and Enterprise, self-hosted, Odoo.sh and Odoo Online. Nothing to install on the server.
</p>

<p align="center"><img src="docs/screenshots/home.png" width="380" alt="Lantern panel open next to the Odoo contacts list"></p>

---

## Why

Most Odoo admins and power users end up juggling a handful of single-purpose tools and Python scripts for
the same recurring problems. Those tools rarely tell you what they're about to do and can't take anything back.
Lantern is built around three promises:

- **See before you change.** Every bulk change, merge and import shows a preview of the exact records and
  values first, and imports can be fully checked by Odoo and rolled back before anything is saved.
- **Undo.** Every change Lantern makes goes into a change journal with the previous values. Undo checks
  first whether someone has edited those records since, and leaves their edits alone unless you say otherwise.
- **Your rights, your session.** Lantern talks to Odoo with the session of the tab you're in. It can't do
  anything you couldn't do in Odoo yourself, and nothing is sent anywhere else.

## Features

### Data Health: duplicates and data quality
<img src="docs/screenshots/duplicates.png" width="320" align="right" alt="Duplicate groups with a side-by-side comparison">

- Finds duplicates in **any model**: contacts, products, leads, vendors, anything with a name.
- Fuzzy matching that understands business data: legal suffixes (`Pty Ltd`, `GmbH`, `S.A.`), typos,
  phonetic spelling, e-mail aliases (`john.smith+news@gmail.com`), phone numbers in national and international
  formats, tax IDs, product codes and websites.
- Explains every match ("Same e-mail · Name 96% similar") and warns about risky ones (different VAT numbers,
  colleagues sharing one mailbox).
- Side-by-side comparison: pick which record to keep and, field by field, which value wins.
- Shows how many documents link to each record before you merge.
- **Contacts** merge through Odoo's own merge wizard (with a full backup in the journal).
  **Every other model** uses a reversible merge: links are moved to the kept record, duplicates are archived,
  never deleted, and the whole merge can be undone.
- Mark false positives as "Not duplicates" so they never come back.
- **Data quality**: completeness per field and a health score. It flags invalid e-mails, bad phone numbers and
  placeholder values ("n/a", "test", "-"), with one-click fixes (undoable) for extra spaces, upper-case e-mails,
  ALL-CAPS or lower-case names and websites without `https://`.

### Bulk Edit with undo
<img src="docs/screenshots/bulk-edit.png" width="320" align="right" alt="Bulk edit preview">

- Change any field on the current selection, the current search, a domain or all records.
- Operations by field type: set, clear, find & replace (with regex), prefix/suffix, change case, trim, copy from
  another field, add/multiply/percent/round numbers, shift dates, toggle, add/remove tags, "only where empty".
- A preview table of every record, before and after, that you can download.
- Applies in batches with progress and a stop button; a record that fails doesn't stop the rest.
- One click to undo the whole change from the journal.

<br clear="right">

### Access Inspector
<img src="docs/screenshots/access-inspector.png" width="320" align="right" alt="Access Inspector explaining a record rule">

- **"Why can't this user see this record?"**: pick a user and a record and get a plain answer that names the
  access right and the record rule that grant or block it, the domain the rule applies for that user, and
  whether the record matches.
- Handles global and group rules, inherited models and multi-company exactly the way Odoo combines them,
  including the unified access rules of Odoo 20.
- **Paste an access error** from a user's screen and get the same explanation.
- **Who has access** to a model, and which menus a user can see.
- **Compare two users** side by side: groups, rights and rules.

<br clear="right">

### Database Diff
<img src="docs/screenshots/database-diff.png" width="320" align="right" alt="Database diff between a snapshot and the live database">

- Takes a snapshot of a database's configuration: modules, system parameters, companies, users and their groups,
  access rights, record rules, custom fields and models, views, server actions, automations, scheduled actions,
  mail servers, sequences, mail templates, reports, languages, currencies, taxes, journals, fiscal positions,
  payment terms, warehouses and pricelists (26 sections).
- Compares two snapshots, or a snapshot with the live database: production against staging, or before
  against after an upgrade.
- Line-by-line diffs for views and code; a filter; an Excel report for sign-off.
- Passwords and keys are fingerprinted, never stored. Snapshots can be exported and imported as files.

<br clear="right">

### Import & Export
<img src="docs/screenshots/import-review.png" width="320" align="right" alt="Import review resolving typos">

- Import CSV and Excel (`.xlsx`) files, or paste from a spreadsheet.
- Maps columns automatically by field name, label, synonyms and content, and remembers your mappings.
- Understands real-world values: `1.234,56`, `(120)`, `31/12/2025`, `yes`/`no`, selection labels.
- **Resolves related records** by external ID, name, e-mail, code, VAT or ID, and suggests matches for typos
  ("Frnace" → France). Accept, pick another, create the missing ones or leave them empty, value by value or all at once.
- **Check with Odoo** runs the whole import inside Odoo and rolls it back, listing every problem by row.
- Imports in batches; rows with problems can be downloaded; the whole import can be undone, including records
  it created along the way.
- **Template generator**: an Excel file with the right columns, drop-downs for selections and a help sheet.
- **Export** the current list or search to Excel or CSV, or as a re-importable file with IDs.
- **Report → Excel**: turn any printed report (quotations, invoices, delivery slips) into a workbook with real
  numbers you can sum.

<br clear="right">

### Find
<img src="docs/screenshots/find.png" width="320" align="right" alt="Find builder with live counts">

- A visual filter builder for any model with live record counts per condition, sub-fields of related records,
  date presets ("last month", "this quarter") and nested any/all groups.
- Pick values from the most common values of any field.
- Shows the domain as text, keeps both in sync, and opens the result as a list or adds it to Odoo's search bar.
- **Why is a record in (or out of) these results?** Checks each condition against one record.

<br clear="right">

### ORM Console
<img src="docs/screenshots/console.png" width="320" align="right" alt="ORM console">

- Run Odoo calls in Python syntax: `env['res.partner'].search_read([('is_company', '=', True)], ['name'], limit=5)`,
  `browse()`, `with_context()`, chained calls and `Command.*`.
- Results as a table, JSON or Python; copy them or turn the call into an XML-RPC script.
- Anything that changes data asks for confirmation first. `sudo()` is refused: the console always runs as you.
- Tab completion for models, fields and methods; history with search.

<br clear="right">

### Change Journal
Every change made with Lantern, per database, with the before-values. Open the records, download a backup,
or check and undo.

## Install

**From a store:** Chrome Web Store, Microsoft Edge Add-ons and Firefox Add-ons listings are on the way.

**From a release:** download `lantern-<version>-chrome.zip` or `lantern-<version>-firefox.zip` from the
[Releases](../../releases) page.

- Chrome / Edge / Brave: unzip, open `chrome://extensions`, turn on *Developer mode*, *Load unpacked*, and pick the folder.
- Firefox: open `about:debugging#/runtime/this-firefox`, *Load Temporary Add-on*, and pick the zip.

**From source:**
```bash
python3 tools/build.py
```
This writes `dist/chrome`, `dist/firefox` and the two zip files.

## Use

Open any Odoo page and click the Lantern icon, or press **Alt+Shift+L**. The panel opens on the right and
follows what you're looking at: the model, the current search and the selected records. **Esc** collapses
it to a small button.

## Permissions and privacy

| Permission | Why |
|---|---|
| `activeTab`, `scripting` | Open the panel in the tab where you click the icon. Lantern has no access to any site until you do. |
| `storage`, `unlimitedStorage` | Keep the change journal, snapshots and your settings in your browser. |

Lantern has no server, no analytics and no tracking. It only talks to the Odoo you are logged into, with your
session. See [PRIVACY.md](PRIVACY.md).

## Development

```
src/background.js        opens the panel in the active tab
src/page/bridge.js       runs in the page: reads Odoo's current view, applies searches, opens records
src/core/                RPC client, Python and domain parser, CSV/XLSX/ZIP, journal, storage
src/core/engines/        dedupe, bulk edit, access, diff, import, report conversion (no UI)
src/panel/               shell, UI kit and styles (shadow DOM)
src/features/            one file per panel section
tests/unit/              engine tests (Node)
tests/e2e/               end-to-end tests against a real Odoo
tools/                   build and icon scripts
```

There are no runtime dependencies and no bundler: the source folder is the extension.

```bash
node --test tests/unit/core.test.js
```

The end-to-end suite runs against Odoo 19 and Odoo 20. It needs a running Odoo with demo data (Contacts, Sales, Purchase, Inventory, Invoicing)
and Playwright:

```bash
ODOO_URL=http://127.0.0.1:8069 ODOO_DB=lantern node tests/e2e/run.js
```

It drives every section of the panel in Chromium (duplicate merges with undo, bulk edit with undo, access
explanations, snapshot diffs, an import with typos and undo, exports, Find and report conversion) and checks
the results in the database.

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md) for the ground rules and how to run the tests. Please report
vulnerabilities privately, as described in [SECURITY.md](SECURITY.md). Changes are listed in [CHANGELOG.md](CHANGELOG.md).

Releases are automatic: bump `version` in `manifest.json`, add a section to `CHANGELOG.md` and merge into
`main`. CI then tests, builds, tags and publishes the Chrome and Firefox zips.
Each new release is then submitted to the Chrome Web Store, Edge Add-ons and Firefox Add-ons;
see [docs/store-publishing.md](docs/store-publishing.md) for the one time setup.
The repository's GitHub settings (branch protection, security features, merge rules) are kept in
`tools/apply-repo-settings.sh`.

## License

[MIT](LICENSE) © muhammadfaizalns
