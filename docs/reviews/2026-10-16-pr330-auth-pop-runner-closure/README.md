# Auth Pop runner source closure

Implementation/source collection from clean b83123e2, preparation only.

- [REPORT.md](REPORT.md) records provenance, renderer/order/history/transaction
  semantics, conditional 77-version expectation and remaining boundaries.
- [AMENDMENT.md](AMENDMENT.md) gives ROOT exact inputs for its later custom runner.
- [source-integrity.json](source-integrity.json) pins 27 Pop files to Git blobs,
  SHA-256 hashes and immutable source links.
- [module-integrity.json](module-integrity.json) binds the module archive and both
  h1 checksums. No archive is retained.
- [auth-inputs.json](auth-inputs.json) lists 70 exact input versions, Namespace
  action counts, source/rendered hashes and the conditional installed set.
- [controls-final.json](controls-final.json), [deadline-controls.json](deadline-controls.json)
  [behavior-controls.json](behavior-controls.json), [preservation-final.json](preservation-final.json)
  and [controls.json](controls.json) record pure mutation controls and their limits.
- [evidence.json](evidence.json) records preservation, resources and private seals.
- collect.py, closure.py and derive_auth.py collect and derive bounded source
  inputs. The check scripts use own private mutation copies. They are one-shot
  evidence collectors; existing receipt/control directories refuse overwrite.
- [SHA256SUMS](SHA256SUMS) seals every other file in this directory.

Private source bodies, 70 rendered SQL inputs, extracted existing-table DDL,
receipts, failed control trials and custody inventories stay under
`/home/nathaniel/.local/state/openplan/pr330-auth-pop-runner-closure-20261016`,
with directories 0700 and files 0600. No existing packet changes.

No SQL, DB, Docker container, service, source binary, install, build, browser,
provider/account write, push, PR, release or nested delegation occurs.
No source profile or native acceptance is produced. Exact Fizz fallback DDL is
outside the initialized-history path and remains unavailable if that scope is
later selected. ROOT owns amendment, independent review and execution admission.
