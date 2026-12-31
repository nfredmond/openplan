# OpenPlan 0.73.0 development release checks

**Scope on December 31, 2026 UTC.** This release records the features on
main at `3a38c3090`. It adds no SQL to that revision. Sites on 0.72.0 need
the [seven upgrade steps](../../../openplan/docs/SELF_HOSTING.md#upgrading-to-0730).
The nine later migrations in development are outside this release.
Compare the final merge with the served build before tagging it.

## Upgrade from 0.72.0

The 430 migration files from `6bf9f7ad8509` are unchanged. The
[changelog](../../../CHANGELOG.md#0730-2026-12-31) names all 48 additions.
The October award file sorts below the old maximum. The ordinary demo
update cannot fill that gap.

GPT-6.3 Astra checked a local Supabase copy populated with synthetic
records. The first seven transactions of the December 31 rehearsal took
that copy through 448, 455, 458, 459, 461, 462 and 478 migrations. The
[offline generator](../../../scripts/ops/hosted-install/prepare_local_073.py)
reproduced all seven SQL files byte for byte with the rehearsal cluster
identifier. Each checkpoint matched the complete ordered migration names
and versions. Counts stayed at 13 rows across 11 tables. Four checksum
fields and selected values stayed unchanged. No invalid indexes appeared.

The exercise rejected a different cluster, a group applied out of order
and a repeat of each committed group. Deliberate errors before the first
and second commits preserved the preceding checkpoints. A failed later
transaction left the 478 checkpoint intact. The rehearsal continued on
to another development revision. Its final insert checks apply only to
that later revision. The checksum fields alone cannot prove a file restore.
An independent agency installation remains unverified.

## Hosted installation and application checks

The December 30 installation record for [PR 551](https://github.com/nfredmond/openplan/pull/551)
reports a restored database and 268 Storage objects before installing the
final 16 files. The subsequent catalog check matched all 211 expected
changes. The database and application both reported 478 versions through
`20261229050000` at `abf29f944`. The migration tree is identical at
`3a38c3090`. Do not reapply those files. A health response alone reports
the application's expectation.

GPT-6.3 Astra ran these checks on synthetic records at 1,440 and 390 pixels.

- At `8a66cfa61ecc`, 36 local runs covered account navigation, reports,
  public forms, interrupted uploads and map recovery.
- At `ae81a78d06b1`, the local land use plan checks exercised an owner
  session and signed-out requests. The first narrow run waited for a
  desktop link. The retry opened the mobile menu and reached the plan.
- At `f3257e9b8787`, the production build rendered nine shared-plan states
  at each width using a simulated local API. They included original
  citations, missing history and unavailable records. Both unshared links
  returned the expected 404. The source tree matches `3a38c3090`.
- At `4a47a586413c`, the Windows production build reported version
  0.73.0 and 478 expected migrations. All 18 shared-plan views passed
  again against the simulated API. The only console errors came from
  the two unshared links. The independent review confirmed that the seven
  generated files match the rehearsal, including both history checks.

The [hosted engagement exercises](../../product/capability-evidence/second-proven-job/README.md)
used synthetic submissions. Sustained intake, assistive technology and
formal hearings remain open. These checks establish neither agency adoption
nor national forecast accuracy. No validation holdout was used.
