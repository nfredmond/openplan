# Reimbursement controls, history 458 to 459

This is the installation procedure for KI-2026-11-17-031 and KI-2026-11-17-033.
It records the proposed change. Record actual installation and deployment
results separately. Keep populated plans, captures, control files, database
output, account details and private evidence outside the repository.

## What changes for a planner

On a $1,000 award, a paid $400 request with $40 held leaves $360 paid and
$600 unclaimed. Financial closeout must stop while the $40 remains held,
even when other payments already cover the ceiling. A note cannot settle
retention. OpenPlan does not record retention settlement. Check older
closeouts separately. This migration changes no prior payment or closure
and makes no new finding about an imported closure.

A new claim or a move of a claim to another ordinary award uses gross
amounts in review, submitted, approved for payment and paid. A draft or a
rejection contributes nothing. The database checks the request and award
identifiers, gross, positive recorded ceiling, resulting claims and explanation
together. A claim at the ceiling needs no explanation. Above the ceiling,
review the current amounts and supply a nonblank explanation of up to 2,000
characters. A general note cannot supply that explanation. Moving the claim
clears the old award's current explanation and preserves its history on
the request. Rejection alone does not rewrite the history. Earlier requests
receive no inferred explanation. The worksheet prints the current explanation
separately from general notes. It carries no approval to spend or change an award.

A zero ceiling remains unassessed. Version-bound awards keep their own
terms and currency controls. Financial closeout checks their stored net
amounts for retention. For ordinary awards an explicit positive retention
amount takes precedence over the percentage. The guards require READ
COMMITTED for the financial transitions they check. They rely on the
existing statement lock and ordered award locks. The history belongs to
the request and does not survive deletion of that record. A service write
without an authenticated user can have a null actor.

## Installation window

Follow [the hosted installation kit](../../../../scripts/ops/hosted-install/README.md),
Phase C and steps 9 through 12, and [hosted recovery](../../../../openplan/docs/ops/HOSTED_RECOVERY.md).
Use the counts and migration in this packet in place of the kit's historical
example. One transaction installs one file. Stop on an unexplained difference.

1. Post the hold, frozen pull request head, planned UTC window, version and
   SHA-256 in the coordination file. Confirm required checks and independent
   review. Verify the committed bytes of
   `20261212022752_reimbursement_retention_and_ceiling.sql` against
   `0030d9a0889c965d161ab5dd52e5fdb9547f9552eee7569eab6c7b139c732517`.
   A different hash requires renewed review including the function body checks.
   Inspect the predecessor history in read mode. The starting catalog must
   have 458 versions ending at `20261117000200`. A single history array
   element alone cannot distinguish a file from a statement. Check the digest
   against the committed predecessor. Copy the template to a private window
   and fill in the actual history format, commit, window and capture.
2. Keep clear of scheduled captures and the 10:05 to 10:50 UTC exclusion.
   Obtain a fresh encrypted database and private Storage capture. Read the
   source within the kit's comparison interval. Verify and decrypt privately.
   Restore into the isolated matching database image with networking off.
   Require successful data, Storage and boundary comparisons. Preserve the
   documented limits on concurrent changes and worker volumes.
3. Run `prechecks/10-finance-custody.sql` in read mode on the restored copy.
   Inspect each returned result. A successful query can still report a failed
   prerequisite. Verify both managed command signatures, role grants, mutex,
   existing custody triggers, row security and the absence of partial changes.
   Aggregate context about old claims and closures does not authorize edits.
4. Run `rehearse_copy.py` from the kit. Require an unchanged starting digest
   and history after rollback, installation to 459 ending at `20261212022752`,
   successful in-transaction checks and successful postverification.
   Run `probes/90-finance-custody.sql` in probe mode on the copy. Require the
   kit's rolled-back completion result. The copy and hosted dry run must each
   meet the 2,000 ms lock limit. Keep the kit's timeout settings unchanged.
5. Run the same prechecks through the hosted kit. Confirm the scheduler is
   clear and measure the round trip. Run `prechecks/60-live-traffic.sql`
   immediately before the hosted dry run and again before installation.
   Wait out any transactions in the first result. Never terminate them.
   The second result describes potential preview changes. New request columns
   change preview fingerprints. Review open previews again before applying them.
6. Use the copy rehearsal envelope and a fresh round-trip measurement for
   the hosted rollback-only dry run. Confirm rollback and compare the catalog
   changes with the copy. `allowed_differences.json` permits no differences.
   Expect three request columns and comments, a default, one validated check,
   two trigger functions with restricted execution, two triggers, associated
   relation metadata and one version. No policy, existing command, recorded
   closure or stored handoff revision should change.
7. Build the install bundle against that hosted dry run. Verify the bundle
   hash, target and capture in the private GO file. Measure again, check
   traffic and install once. If the outcome differs from `installed`, read
   the catalog first. Never resend the bundle. A matching after state at 459
   goes to verification. An unchanged before state at 458 stops the window.
   Any other result requires reconciliation before further action.
8. Read the catalog, run `postverify.py` against the hosted dry-run pins and
   run the same rolled-back probe through the hosted kit. The probe exercises
   ordinary synthetic awards, ceiling explanations, relinking, retention,
   closeout, reopening and imported closure. Keep separate isolated evidence
   for managed terms, concurrent writers, API permissions, interface behavior
   and the rendered worksheets. Never disable a hosted guard for a test.
9. Only after confirmation, merge the dependent code. Confirm main checks,
   deployed source, production alias, runtime errors, worker source or
   equivalence and `health_readback.py` against a fresh catalog. Check the
   invoice update, award closeout and worksheet routes with synthetic data.
   Check that an old screen cannot silently save stale reviewed figures.
   Record results and limits before releasing the hold. Finish the kit's
   private cleanup and retain the protected capture.

## Compatibility and recovery

The transaction takes an exclusive table lock on reimbursement requests
and adds an award trigger. A dry run measures the actual cost of the
validation and postchecks. If a bound fails, stop and replan. During the
interval before the new application deploys, older code cannot send a
complete ceiling review and may display a refusal. It cannot bypass the
retention guard. Rolling back application code leaves the database guards
in force. Preserve the catalog and stop on an unexplained failure. Any
data repair or reversal needs a separately reviewed plan. Do not drop
columns, erase history, reopen real awards or disable the guards as part
of installation.
