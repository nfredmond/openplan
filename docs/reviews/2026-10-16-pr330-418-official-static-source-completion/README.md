# Read the report before using these cached sources

This packet is preparation only. [REPORT.md](REPORT.md) records the recovered
sources and limits. [AMENDMENT.md](AMENDMENT.md) gives the parent a source-backed
amendment brief. Construction remains blocked on exact Auth and CLI runner source.

Public files contain sanitized provenance, hashes and synthetic control evidence.
Original static source copies remain under the new private 0700 root
`/home/nathaniel/.local/state/openplan/pr330-418-official-static-source-completion-20261016`.
Its final captures are `pg-06`, `auth-03` and `storage-04`. Files are 0600.

- `source-manifest.json` binds 321 source files, image metadata and layer custody.
- `storage-order.json` records the cached official loader's 61 ordered entries.
- `cli-limit.json` explains why the installed Go binary cannot supply official
  CLI source provenance.
- `controls.json` records synthetic controls, a harmless survivor, named faults
  and restoration. They establish no native operating acceptance.
- `evidence.json` binds final files, prior provenance, preserved trials and limits.
- `SHA256SUMS` records the sanitized packet file hashes.

`collect.py` accepts component, immutable cached image ID and new trial name.
It requires the specifically owned cgroup described in the report and acquires
the shared compiler lock. It invokes read-only image inspection and streaming
save only. It exclusively creates trial output, never overwrites a capture,
and retains no tar archive. Reading this README does not authorize another stream.

`check_controls.py` runs only synthetic archive/source controls and creates a
new private control directory. It opens no Docker socket, network or database.
It mutates in-memory collector copies and owned fixture files. It does not alter
the preserved image sources or any controller. The one pure official Storage
files-loader invocation is separately recorded in evidence.json and executes
no SQL.
