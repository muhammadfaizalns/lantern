# Contributing

Thanks for helping. Bug reports, Odoo version quirks, and real-world duplicate or import cases that Lantern
gets wrong are all very useful.

## Ground rules

- **No runtime dependencies and no bundler.** The `src` folder is the extension as it ships. Plain modern
  JavaScript that runs in Chrome 116+ and Firefox 128+.
- **Engines stay free of UI.** Logic goes in `src/core` (testable in Node); `src/features` only draws and wires.
- **Every write is previewed and journaled.** A feature that changes data must show what it will change first
  and add an entry to the change journal with the values needed to undo it.
- **Least privilege.** No new extension permissions without a very good reason, discussed in an issue first.
- Never render record data as HTML. Build DOM with `h()` from `src/panel/ui.js`, which only sets text and attributes.

## Set up

```bash
git clone <your fork>
cd lantern
python3 tools/build.py          # dist/chrome, dist/firefox
```

Load `dist/chrome` (or the repository folder itself) with *Load unpacked* in `chrome://extensions`.

## Tests

```bash
node --test tests/unit/core.test.js
```

The end-to-end suite needs an Odoo with demo data (Contacts, Sales, Purchase, Inventory, Invoicing) and
Playwright with Chromium:

```bash
ODOO_URL=http://127.0.0.1:8069 ODOO_DB=lantern node tests/e2e/run.js
```

Add a unit test for engine changes, and an end-to-end scenario for new user flows.

## Pull requests

- Keep them focused; describe what changes for the user and how you tested it, including the Odoo version.
- CI runs syntax checks, unit tests and the build on every pull request.
