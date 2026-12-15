# Award payment calendar, history 461 to 462

This proposed packet records the inputs for an installation rehearsal.
It installs only `20261215000300_award_workspace_payment_dates.sql` after the
separate measure window reaches 461. The lead owns execution, capture custody,
reviews, coordination and deployment. Keep populated plans, captures, database
output and account information outside the repository. No hosted window follows
from preparing this packet. The current coordination hold still applies.

## Change and source boundary

The change follows the workspace role rule for closing awards. Its single migration has SHA-256
`720cb75df3c352ddf22196ccef998e73123f0bfa529d395dd2cd47cb6a443a3c`.
Freeze the eventual integration revision and verify that it retains these bytes.
The [plan template](plan.template.json) deliberately leaves the operator's
window, capture, history format and final commit unset. It is not runnable as supplied.

New payments must follow approval, have a finite date on or after the invoice
date and year one, and fall no later than today in the workspace calendar.
New requests and date edits require dates within years one through 9999 and
a billing period whose end does not precede its start. Editing a paid request's
invoice date must not put it after its payment. This adds no rule that payment
must follow the billing period or due date. The existing amount, retention,
rejection, resubmission and final-status rules continue.

Ordinary earned and reconciled closeouts check the same workspace day and
record that day on their first closeout milestone. A submitted day that differs
from the day SQL reads causes `PT409`. Managed earned closeout uses one captured
instant for the closure, response and milestone day. Both financial paths reject
recorded paid dates that are nonfinite, earlier than year one, after today or
before an invalid or later invoice date. They retain the existing financial checks,
revision, currency, coverage, open-request, retention and spending-state checks.

The new helpers are `SECURITY INVOKER`, owned by `postgres`, with an empty
function search path and service-role EXECUTE only. `check_award_payment_dates`
validates linked recorded payments; it neither records payment nor transfers
money. It assumes a nonnull award and day and that its server caller holds the
award and linked-request locks. Calling it alone does not prove authority,
coverage, currency or retention. There is no new production payment RPC.
The existing request update and its status trigger remain the payment path.

The status trigger remains `SECURITY DEFINER` with an empty search path and
no direct EXECUTE for PUBLIC or the three API roles. Both closeout commands
remain invokers that admit the service role or `postgres` and recheck the named
actor's current membership while holding a share lock. Only a current owner or
admin may close, import a closure or reopen an award where the command supports
that action. The earlier commands also admitted members. The unchanged five-argument managed SQL
wrapper calls the six-argument implementation with a null reopen destination.
The six-argument implementation has no defaults. The ordinary command retains
one null text default. Replacement preserves existing function identity,
ownership and ACL, so unexpected predecessor metadata is a reason to stop.

Closure custody still requires the transaction-local
`openplan.award_closure_command` to name that award and an allowed server role.
Setting this custom GUC alone grants no client authority. Exact predecessor
guard bodies, API role attributes, effective EXECUTE and direct ACLs are checked.
The session must start with an empty closure GUC, replication role `origin`,
row security `on`, READ COMMITTED isolation and session/current user `postgres`.
The kit separately refuses superuser `postgres`. `postgres` BYPASSRLS is not
constrained. Trusted operators and service-role compromise remain privileged
boundaries, not protections supplied by the GUC.

## Calendar and historical limits

The saved valid IANA name takes precedence. Without it, SQL uses the exact
231-entry country-code map in the migration, including historical aliases.
It contains 216 distinct names and follows the migration's stated Node
24.22.1, CLDR 48.0 and tzdata 2026e source. Unknown, null and multi-zone
countries use UTC, including the United States without a saved zone. SQL
uppercases the country code but does not infer a zone from a subdivision or
study geometry. A saved invalid name refuses the decision, rather than falling
back. `posixrules`, `localtime`, `Factory`, `posix/` and `right/` are refused.
An unavailable workspace also refuses the decision.

Both checks require all 216 names and UTC in `pg_timezone_names`. This includes
aliases such as `Asia/Calcutta` and `Asia/Saigon`. Count and complete-map checks
prevent a same-size map substitution. PostgreSQL availability does not prove
the application runtime uses the same CLDR list or historical transition rules.
The existing application test compares the complete fallback map with Intl.
The lead must retain that result on the frozen runtime. No Node or database
test ran during this packet's offline preparation.

The helper takes `FOR SHARE` on the workspace to keep its calendar stable until
transaction end. Payment and closeout use the database wall clock, not the
session's `TimeZone`. A route may cross local midnight before SQL runs and must
handle the resulting closeout conflict. Daylight-saving rules come from each
runtime's installed time-zone data. This packet does not prove clock alignment
or concurrent midnight behavior.

No existing row is rewritten. Historical paid rows without payment dates remain
unknown and are excluded from the recorded-payment chronology check. Unrelated
clerical edits and rejection need not repair old request dates. Import and
reopen keep their former rules, including the ordinary command's UTC plus or
minus one-day input bound. Already-closed calls retain their earlier return
behavior after preceding authority and revision checks. These paths do not
retroactively certify financial evidence. Ordinary imported closure files no
milestone. Existing closures, milestone dates and receipts stay as recorded.
Managed reconciled closure and managed import remain unsupported.

## Preconditions and operator sequence

Use the [existing kit](../../../../scripts/ops/hosted-install/README.md) and
[recovery procedure](../../../../openplan/docs/ops/HOSTED_RECOVERY.md).
Replace the kit's historical seven-file counts with this one-file window.

1. Honor the coordination hold. Obtain an execution slot through the lead's
   coordination process. Freeze reviewed database and dependent application
   revisions. Record the UTC window, version, hash and source revisions there.
   Confirm 461 complete version/name pairs ending at `20261215000200`, including
   the separate measure installation. Do not combine its two migrations with
   this packet. Do not use a source database still at 459 or 460.
2. Populate a private copy of the template. Compare the latest three history
   rows' statement counts and hashes with the committed predecessor files.
   One array element does not establish whole-file format. Set the kit's
   `whole-file`, `statements` or `empty` format only after comparison. Keep
   `postchecks.sql` beside the private plan and use the final full commit.
3. Make a fresh encrypted database and Storage capture. Read the source within
   ten minutes, verify the capture and restore it into the private isolated
   copy at the matching PostgreSQL minor version. Complete the kit's table,
   selected identity, Storage and workspace-boundary comparisons. The capture
   is not atomic and omits worker volumes. A synthetic database cannot replace
   this restore check. This packet reads no private capture or credential.
4. On that copy, run kit read mode on
   [the prerequisites](prechecks/10-award-calendar.sql). Require exactly 20
   passing rows. A returned `fail` does not raise in read mode. Stop and review
   every mismatch. Retain the one aggregate context row and three history-format
   rows separately. Existing errors are context, not a request to rewrite data.
   The [traffic query](prechecks/60-live-traffic.sql) must return zero rows.
5. Run `rehearse_copy.py` for this one file. Require unchanged full catalog and
   461 rows after rollback, then installation and postverification at 462
   through `20261215000300`. Run
   [the separately owned probe](probes/90-award-calendar.sql) through kit probe
   mode only, using invented records and requiring its rollback completion
   signal. Verify its actual assertions and control results before acceptance.
6. Repeat the prerequisites and traffic screen on hosted. Avoid backup activity
   and the kit's 10:05 to 10:50 UTC exclusion. Measure the round trip. Run the
   hosted rollback-only dry run pinned to the successful copy rehearsal. Require
   `dry-run-complete`, 461 after rollback and the exact expected catalog delta.
   Compare copy and hosted maps with [no allowed differences](allowed_differences.json).
7. Pin `INSTALL.sql` to that hosted dry run. Verify the target, fresh capture and
   exact install hash in the private GO record. Check traffic and measure the
   round trip again. Send once. An uncertain result requires a catalog read
   before any next act. Never resend the bundle or assume disconnection rolled
   it back. Require 462 and the dry run's complete after-catalog. A failed or
   uncertain window stops under the kit's recovery rules.
8. After a clear traffic screen, run the same rolled-back synthetic probe on
   hosted through the kit. Merge database and dependent application only in the
   lead's coordinated order after database confirmation. Retain the hold through
   alias, Git source, history, health and affected-route verification. Database
   checks alone do not establish a deployed workflow. Protect retained captures,
   remove temporary plaintext under the recovery procedure and close the slot.

## Expected delta, checks and traffic

Exactly six catalog keys change. Two function keys are added, three function
keys change and one migration-history key is added. The five function identities
are the new zone and chronology helpers, `guard_reimbursement_request_status()`,
`funding_award_closeout_command(uuid,uuid,text,text,date,text)` and six-argument
`managed_award_closeout(uuid,uuid,uuid,text,text,text)`. The kit's actual function
keys include argument names and deparsed type spacing. Verify those full keys
against the dry run. The five-argument wrapper and every table, policy, trigger,
constraint, index, default grant and role must remain unchanged. No row update,
backfill, new trigger or constraint validation is part of this migration.

The prerequisites pin 13 complete predecessor function bodies and metadata.
Postchecks pin 15, including the two new helpers and three replacement bodies.
They check languages, return types, argument names, default expressions,
volatility, invoker/definer mode, strictness, parallel/leakproof flags, owner,
empty search paths, exact direct ACL rows and inherited API-role EXECUTE.
PUBLIC and extra direct grantees fail. Existing handoff and workspace trigger
functions retain trusted service EXECUTE from the expected Supabase defaults.
Newer custody guards explicitly revoke it. The setter alone retains authenticated
EXECUTE. If an installation's predecessor ACL differs, investigate its history
and record a reviewed packet revision. Do not change grants just to pass.

Nine enabled trigger definitions include row/statement scope, events, UPDATE OF
columns, functions, arguments, predicates and transition-table absence. Nine
prior CHECK expressions retain their validation and enforcement metadata.
CHECK comparisons collapse whitespace only. Expected PostgreSQL 17 deparsing
has not been executed during preparation and must pass on the restored copy.
Any correction must preserve all expression tokens and grouping and survive
the broken-expression control in [the verification notes](VERIFICATION.md).
Enabled unforced RLS on seven relevant tables is checked. Full catalog
comparisons pin all policy and table-grant definitions across this operation.
This packet does not independently re-audit every predecessor policy or helper.

The traffic screen counts other holders and waiters on relevant tables, the
existing cross-workspace `713,1` advisory mutex and relevant function object
locks. It prints no queries, account identifiers or lock-holder identities.
Zero rows are a point-in-time condition, not a reservation. Wait for other
sessions to finish. Do not kill them. DDL can still conflict after the screen.

Preserve the kit's one-second install lock timeout and 2,000 ms lock limit.
The kit's `lockHeldMs` measures ACCESS EXCLUSIVE locks on non-temporary tables.
This function-only migration can report zero without measuring function/catalog
lock time, total transaction duration, workspace row-lock waits or later request
contention. Record `elapsedMs` too. The kit retains a 60-second statement timeout
and 120-second transaction timeout. Its two-second metric is not a two-second
bound on this whole operation. Catalog scans and the aggregate context are
bounded in output, not in scan cost.

Runtime writes retain the global `713,1` mutex, membership share lock, award row
locks and linked-request locks, then add the workspace share lock when checking
calendar-dependent decisions. Calendar edits and unrelated awards can contend
through this chain. The synthetic single-session probe and an idle traffic
screen do not establish deadlock freedom, throughput or production latency.

## Evidence still required

Offline lexer and source checks are recorded in [VERIFICATION.md](VERIFICATION.md).
The lead must execute PostgreSQL checks under both kit search paths, mutation
controls, the exact synthetic probe, restored-copy and hosted rehearsals, full
catalog comparisons, the application fallback-parity check and identified-build
desktop/390px route journeys with console review. Relevant routes are request
create/edit/payment, ordinary earned/reconciled/import/reopen and managed earned
closeout/reopen. Use isolated synthetic workspaces and check saved payment,
closure and milestone dates, error/refusal messages, stale-day retry, worksheet
and reporting output. None ran in this packet's preparation. Installation does
not establish v1 completion, scientific validity or funder eligibility.
