# OpenPlan 0.74.0 planner records candidate

**Candidate under verification, December 31, 2026 UTC.** GPT-6.3 Astra
performed these checks with synthetic records. This record covers the
tested revisions. The Git tag and hosted deployment require separate
verification of the final merge.

## Receipt entry and deployment

**The current nine files still need a populated restore and rehearsal.**
The [installation packet](../../ops/hosted-install-windows/20261231-planner-records/README.md#release-identity)
identifies the 487-file migration set and its postcheck. The group adds
133 statements and requires 144 checks. It revokes access to the request
cost sequence separately and keeps individual deposits and retention
releases read-only. The earlier 133-statement plan allowed entry. The
132-statement revision lacked the separate sequence revocation. Neither
plan establishes that the current set works on a restored database. A later grant requires the [separate window](../../ops/hosted-install-windows/20261231-planner-records/README.md#separate-window-for-deposit-entry).

With a synthetic PostgreSQL 17.5 fixture, the earlier grant let a signed-in
owner settle a $1,000 request with $980 deposited and $20 disallowed. The
revised permissions denied the direct call to all three application
roles. A temporary grant in a rolled-back transaction preserved the
amounts on retry. The original one-step payment worked after rollback.
The check caught an early grant, an inherited default grant and direct
table write access. It ran the receipt functions and trigger against a
minimal schema in PGlite. It did not exercise the entire database,
PostgREST or the deployment.

## Earlier upgrade rehearsals

Start from the [0.73.0 release](../2026-12-31-v073-release/VERIFICATION.md)
with all 478 migrations through 20261229050000. The [operator guide](../../../openplan/docs/SELF_HOSTING.md#upgrading-to-0740)
separates the nine new files from earlier upgrade steps. The following
exercises used previous versions of those files.

- **430 to 487.** A new local stack started with the exact SQL files from
  v0.72.0 (`6bf9f7ad8509`). The ordinary command refused the earlier award
  version and left history unchanged. After checking the full history and
  the single permitted exception, the local upgrade with `--include-all`
  applied all 57 changes. The 13 seeded rows across 11 tables and four
  file checksum fields survived. Three operational inserts passed. This
  checks file metadata only. It cannot establish that file contents restore.
- **430 to 487 in eight transactions.** A second populated 0.72.0 copy
  ran the independent upgrade files in the operator guide. The wrong
  cluster, an out-of-order file and every repeated group were refused.
  Deliberate failures before the first, second and last commits left the
  starting history and sample records for each group intact. All 13 rows
  and four checksum fields survived. Three new operational inserts passed.
  All 487 versions had statement records and no index was invalid. The
  generator reproduced the eight tested files byte for byte after the
  change to support shallow checkouts.
- **478 to 487.** A separate local stack rehearsed 133 statements from
  `15eae6c3665d` with 27 records in 12 tables. Existing draft, adopted and
  archived plans gained no invented adoption snapshot. The old and new
  award closeout calls were exercised. Rollback returned to 478. Applying
  the nine files then produced the complete 487-version history with no
  invalid indexes. All 259 tests in 12 selected database access suites passed.

None of these exercises used a production database or verified an independent
agency installation.

A separate [installation rehearsal](../../ops/hosted-install-windows/20261231-planner-records/README.md)
used a network-isolated PostgreSQL 17.11 schema fixture with a synthetic
history ledger. On the nine files at `8fe962910`, the rollback trial
left 478 versions and the original catalog. The installation reached
487 and matched all 371 catalog changes. Lock times were 420 ms and
592 ms respectively. The access probes rolled back without changing
the catalog. The checks caught a missing prerequisite, a disabled
trigger, missing row security and incorrect function permissions. This
exercise does not predict locks or traffic on a populated installation.

## Offline installer checks

On Windows at `519ed272e`, Git Bash exercised the build script with
a Docker stand-in. A failed status check, build or smoke test prevented
handoff. Substituting a different Git revision for the archive failed
the check. The legacy command returned a tag. The planner command
returned the tested image ID and verified that the tag still identified
that image. These checks did not build or run the real image.

## Workflow checks and limits

On local build `081667c96e`, an agent entered a program schedule, amended it
and recorded the two simulated decisions on desktop and at 390 pixels.
The opening printout retained its original amount and reference. The current
line and balance downloads reconciled. A viewer could retrieve both files
without edit controls. Additional exercises covered payment corrections,
withdrawals, two submittal rounds and recovery after a lost delivery response.
These earlier checks predate the final integration.

On local build `7d0549242c`, desktop and 390-pixel exercises covered
recording, correcting and withdrawing a contribution. The balance
returned to $200.00 and history retained both earlier amounts. A separate
regional plan exercise kept the current result and corrected source in
the document without private notes or reasons. A viewer could inspect
both histories at 390 pixels. These fixtures used local accounts.

The [hosted engagement exercises](../../product/capability-evidence/second-proven-job/README.md)
used synthetic comments. They leave screen reader use, sustained staff
workload, formal hearings and the comparative evaluation open. No new
calibration or validation run is part of this release. Agreement between
models cannot establish forecast accuracy.
