# Store listing

Text for the Chrome Web Store, Microsoft Edge Add-ons and Firefox Add-ons.

## Name
Lantern – Power Tools for Odoo

## Summary (132 characters max)
Merge duplicates, bulk edit with undo, explain access rights, diff databases and import spreadsheets in Odoo.

## Category
Productivity (Chrome, Edge) · Other / Productivity (Firefox)

## Description

Lantern puts the tools Odoo admins and power users keep reaching for into one panel next to Odoo, and every
change it makes can be previewed first and undone afterwards.

DATA HEALTH
• Find duplicates in any model: contacts, products, leads, vendors…
• Matching that understands business data: legal suffixes, typos, e-mail aliases, phone formats, tax IDs, codes
• See why records match, compare them side by side, choose what to keep, field by field
• Merge contacts with Odoo's own merge, or any other model with a reversible merge
• Data quality score: flags bad e-mails, phones and placeholders, fixes spacing and capitalisation in one click

BULK EDIT WITH UNDO
• Change any field on a selection, a search or a domain
• Find & replace, prefix, change case, add to numbers, shift dates, add or remove tags
• Preview every record before and after; undo the whole change in one click

ACCESS INSPECTOR
• "Why can't this user see this record?", answered with the exact access right and record rule
• Paste an access error and get it explained
• Who has access to a model; compare two users

DATABASE DIFF
• Snapshot a database's configuration: modules, settings, users and groups, rules, views, automations, taxes and more
• Compare production with staging, or before and after an upgrade; Excel report for sign-off

IMPORT & EXPORT
• Import CSV and Excel with automatic column mapping and typo-tolerant matching of related records
• Check the whole import with Odoo first; undo it afterwards
• Excel templates with drop-downs; exports; any printed report as an Excel workbook

FIND AND ORM CONSOLE
• Visual filter builder with live counts, and "why is this record in my results?"
• Run Odoo calls in Python syntax with your own access rights

PRIVATE BY DESIGN
Lantern uses your existing Odoo session and only talks to your Odoo server. No account, no server, no tracking.
It works on Odoo 16 to 19, Community and Enterprise, self-hosted, Odoo.sh and Odoo Online.

Odoo is a trademark of Odoo S.A. Lantern is an independent project and is not affiliated with or endorsed by Odoo S.A.

## Single purpose (Chrome)
Lantern adds an administration and data-management panel to Odoo pages the user opens it on.

## Permission justifications (Chrome)
- activeTab: open the panel in the Odoo tab where the user clicks the toolbar icon or presses the shortcut.
- scripting: inject the panel into that tab after the user's click.
- storage: keep the user's change journal (for undo), configuration snapshots and settings on their computer.
- unlimitedStorage: snapshots and undo backups of large databases can exceed the default quota.

## Data usage (Chrome)
Does not collect or transmit any user data. Not sold, not used for anything unrelated to the item's purpose.

## Privacy policy URL
Link to PRIVACY.md in the GitHub repository.

## Assets
- Icon: `store/icon-512.png` (resize to 128×128 for Chrome)
- Screenshots (1280×800): `store/screenshot-1-duplicates.png` … `store/screenshot-5-import-review.png`
