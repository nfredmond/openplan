# Measure claims and annual deductions, history 459 to 461

This packet describes a proposed installation. Keep populated plans, captures,
database output and account information outside the repository. Record the
actual operation and the deployed application checks separately.

## What a planner can expect

Staff may edit a draft request and its supporting document links. Attaching
or detaching a document changes the version a reviewer must check. After
submission, the request and its links stay fixed. A current owner or
administrator records a review, approval, denial or payment. Historical
fund, period, year or recipient errors stay visible. Affected claims cannot
move toward payment. Staff can withdraw an eligible claim or deny it with
a reason. An authorized writer may remove an old, unrelated document link
from a draft. The underlying document and stored file can still change.

The application must send the version the reviewer saw and check it again
when writing. The database enforces authority and updates the version. The
earlier application does not supply this comparison. Trusted imports can
insert past decisions. Neither a recorded payment nor a denial moves money.

The annual limit applies to each posted deduction for the same fund, clause
and fiscal year. Include all previous deductions, even those originally
uncapped or limited by period. When an amendment raises the annual limit
from $80 to $130, $80 in the first period leaves $50 in the second. Correcting
the first period must still respect its own $80 limit. If the first limit
is $100 and the second is $80, a first deduction of $80 and a second one of
zero leave no room for an extra cent in the first period.

An unposted amendment creates no recorded checkpoint. Removing a deduction
removes that checkpoint. A lower limit already exceeded requires correction
of the earlier amounts. The operation does not certify historic deductions,
reconstruct past recipients or resolve refunds. Deduction writes, period
and rule creation, certain parent edits and replacements take one lock for
the transaction across all workspaces. Use READ COMMITTED. Check contention
if unrelated funds start waiting.

## Before installation

Use the [installation kit](../../../../scripts/ops/hosted-install/README.md)
and [hosted recovery procedure](../../../../openplan/docs/ops/HOSTED_RECOVERY.md).
Use the counts here in place of the historical example in the kit.

1. Freeze the database and dependent application revisions. Verify the
   checks, independent reviews and both migration hashes in
   [the template](plan.template.json) against the committed files. Post
   the hold, revisions, versions, hashes and UTC window on the coordination
   board. Avoid scheduled backup work and 10:05 to 10:50 UTC.
2. Confirm all 459 installed version and name pairs ending at
   `20261212022752`. Check the latest history array against the committed
   predecessor before choosing its format. Copy the template privately and
   fill the window, fresh capture stamp and history format. Use the same
   full commit for both files. Retain the listed order.
3. Make a fresh encrypted database and Storage capture. Read the source
   within ten minutes. Verify the capture, restore it privately without
   networking and check table counts, selected identities, Storage and
   workspace boundaries. The capture is not atomic. It omits worker volumes.
   A synthetic rehearsal cannot replace this check.

## Rehearsal and installation

1. On the restored copy, use kit read mode for
   [the prerequisites](prechecks/10-measure-custody.sql). Require exactly
   14 passing checks and retain the separate aggregate counts. Review any
   mismatches. Never repair old financial records as part of installation.
   Run [the traffic check](prechecks/60-live-traffic.sql) in read mode.
   It must return no rows. Wait for other sessions to finish.
2. Run `rehearse_copy.py`. Confirm rollback leaves the complete starting
   catalog unchanged at 459. Require installation of both files in one
   transaction, 461 versions through `20261215000200` and a matching
   post-install catalog. The [checks inside the transaction](postchecks.sql)
   verify the history, claim relationships and validation state, row
   security, grants, function bodies and trigger definitions. Run
   [the behavioral checks](probes/90-measure-custody.sql) in kit probe
   mode only. Require the rollback completion signal.
3. Repeat the prerequisites on the host. Check the schedule, measure
   the round trip and repeat the traffic check before each operation.
   Run the rollback-only hosted rehearsal. Verify the full catalog before
   and after rollback. Compare its changes with the copy. [No differences
   are allowed](allowed_differences.json). Expect two history entries,
   two unique keys and indexes, two foreign keys, five new trigger
   functions, eight application triggers, related metadata and the
   existing allocation procedure with its new body. Investigate any
   other change. Preserve the kit's one-second lock timeout and 2,000 ms
   lock limit.
4. Pin the install bundle to the hosted dry run. Verify the target, fresh
   capture and exact install hash. Measure the round trip again. Install
   once. If the result is uncertain, read the catalog before anything else.
   Never resend the bundle. Stop on an unexplained difference.
5. Compare the full installed catalog with the dry run. After a clear
   traffic check, run the same rolled-back probe on the host. The probe
   uses only invented records. It checks decisions, authorship, mismatched
   parents, stale versions, fixed backup and a one-cent overrun through
   two write paths. It does not test concurrent sessions or the browser.

## Application check

After database confirmation, merge the database revision and the dependent
application in order. Keep the hold through deployment verification.
Compare the production alias, Git revision, health response and history.
Use an isolated synthetic workspace to check the draft, document, decision,
allocation and statement routes. Verify the saved figures, refusal messages
and both reporting periods. Keep these results separate from grant award
acceptance and model validation. Preserve the protected capture, remove
temporary plaintext and the private copy, and close the board entry.
