# Security policy

## Supported versions

Security fixes go into the latest release. Please update before reporting.

| Version | Supported |
|---|---|
| 1.x | Yes |

## Reporting a vulnerability

Please **don't open a public issue** for security problems.

Report it privately through GitHub: on this repository, open **Security → Report a vulnerability**. Include:

- what an attacker could do, and what they need (for example, a malicious page, or an Odoo user with some rights);
- steps to reproduce, with the browser, its version, and the Odoo version;
- a proof of concept if you have one.

You'll get an answer within 7 days. Once a fix is released you'll be credited in the release notes, unless
you'd rather not be.

## What Lantern trusts, and what it doesn't

Lantern runs only in a tab where the user opens it, with that tab's Odoo session. Reports about these are
especially welcome:

- data from one Odoo database or site reaching another (snapshots and settings are stored in the browser);
- a page making Lantern act without the user's click or confirmation (writes, merges, imports, console calls);
- record data shown in the panel being interpreted as HTML or script;
- the console or any feature doing something the user's own Odoo rights wouldn't allow.

Out of scope: problems that need a compromised browser or operating system, and Odoo's own access rules
(report those to Odoo S.A.).
