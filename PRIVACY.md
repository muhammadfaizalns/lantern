# Privacy policy

*Lantern – Power Tools for Odoo. Last updated: December 2026.*

Lantern does not collect, sell or share any data.

**What Lantern reads.** When you open the panel on an Odoo tab, Lantern reads that page and calls the same
Odoo server with your existing login session, the same way Odoo's own screens do. It can only see and change
what your Odoo user is allowed to see and change.

**Where data goes.** Only to the Odoo server of the tab you opened Lantern in. Lantern has no server of its
own, no analytics, no crash reporting and no third-party code.

**What is stored, and where.** In your browser's extension storage, on your computer:

- the change journal (what Lantern changed and the previous values, so you can undo), per database;
- database snapshots you choose to take (passwords and keys are reduced to a fingerprint, never stored);
- your settings, remembered column mappings, console history and similar preferences.

You can delete journal entries and snapshots in the panel, or remove everything by uninstalling the extension.

**Permissions.**

- `activeTab` and `scripting`: open the panel in the tab where you click the Lantern icon or press the shortcut.
  Lantern has no access to any website until you do.
- `storage` and `unlimitedStorage`: keep the journal, snapshots and settings described above.

**Contact.** Open an issue on the project's GitHub repository.
