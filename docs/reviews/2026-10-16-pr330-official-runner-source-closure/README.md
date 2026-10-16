# Runner source closure, preparation only

[REPORT.md](REPORT.md) states what was recovered and what remains unresolved.
[AMENDMENT.md](AMENDMENT.md) gives the parent sourced implementation inputs.
The exact Pop v6.1.1 implementation remains outside the current allowed
repository boundary. No controller, source-profile truth flag or admission changes.

The prior packet at `949752b66561ecefdcb64255f6954a96a6f3a3ce`, all 321 original
sources, earlier failures and first report remain byte/mode unchanged.
All new raw source and derived SQL inputs remain private under
`/home/nathaniel/.local/state/openplan/pr330-official-runner-source-closure-20261016`.
Directories are 0700; files are 0600. Public artifacts contain sanitized findings,
source provenance, hashes and synthetic control evidence.

- `public_get.py` performs bounded public official-source GETs only.
- `cached_specific.py` selects particular cached source files and whitelisted
  Auth binary metadata without executing any cached binary.
- `derive.py` checks official Git blob identities and derives empty history DDL.
- `check_controls.py` runs synthetic own-path controls, never network or services.
- `official-sources.json` binds raw public sources to immutable official commits.
- `auth-parity.json` binds all 70 SQL comparisons and static binary observations.
- `cached-sources.json` binds additional cached sources and targeted stream receipts.
- `storage-imports.json` records the application graph, package boundaries and
  startup-critical source paths.
- `controls.json`, `evidence.json` and `SHA256SUMS` bind the final packet.

No command in this README authorizes a new source stream or runtime operation.
The parent owns controller amendment, independent review, capacity/exclusion
inventory, explicit stage admission and all native acceptance.
