# Changelog

All notable changes to this project are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [Semantic Versioning](https://semver.org/).

## [1.0.1] - 2026-12-15

### Security
- The panel can no longer be read by the page it runs on. Before, a page could set a test attribute and read
  the panel, including stored snapshots of other databases. Only the end-to-end test build can open it now.
- Removed an unused option of the panel's DOM helper that could insert raw HTML.

### Added
- Continuous integration and automated releases, Dependabot, issue forms, security policy and contributing guide.

## [1.0.0] - 2026-12-15

First release.

### Added
- Data Health: duplicate detection for any model, side-by-side comparison, contact merge through Odoo's wizard
  with a backup, reversible merge for other models, data quality score and fixes.
- Bulk Edit with a before/after preview and undo.
- Access Inspector: record access explained by access rights and record rules; pasted errors; who has access;
  user comparison.
- Database Diff: configuration snapshots (26 areas), comparisons, Excel report.
- Import & Export: CSV/Excel import with mapping, typo-tolerant matching, Odoo dry run and undo; templates;
  exports; printed reports as Excel.
- Find: visual domain builder with live counts.
- ORM Console with the user's own rights.
- Change Journal with conflict-aware undo.
