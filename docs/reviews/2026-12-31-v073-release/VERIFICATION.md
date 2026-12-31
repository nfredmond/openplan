# OpenPlan 0.73.0 development release checks

**Candidate under verification, December 31, 2026 UTC.** GPT-6.3 Astra
performed these checks with synthetic records. This record covers the
tested revisions. The Git tag and hosted deployment require separate
verification of the final merge.

## Receipt entry and deployment

**Repeat the upgrade rehearsals before installation.** The earlier
exercises below included a grant that allowed deposits before older
versions retired. The revised 478 to 487 group contains 132 statements.
It leaves individual deposits and retention releases read-only. A later
grant requires the [separate window](../../ops/hosted-install-windows/20261231-planner-records/README.md#separate-window-for-deposit-entry).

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

The candidate preserves every migration from v0.72.0 and adds 57 files.
The [operator guide](../../../openplan/docs/SELF_HOSTING.md#upgrading-to-0730)
lists the maintenance steps and recovery checkpoints.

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

All three exercises used the earlier version of the nine files. None used
a production database or verified an independent agency installation.

A separate [installation rehearsal](../../ops/hosted-install-windows/20261231-planner-records/README.md)
used a network-isolated PostgreSQL 17.11 schema fixture with a synthetic
history ledger. On the nine files at `8fe962910`, the rollback trial
left 478 versions and the original catalog. The installation reached
487 and matched all 371 catalog changes. Lock times were 420 ms and
592 ms respectively. The access probes rolled back without changing
the catalog. The checks caught a missing prerequisite, a disabled
trigger, missing row security and incorrect function permissions. This
exercise does not predict locks or traffic on a populated installation.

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
