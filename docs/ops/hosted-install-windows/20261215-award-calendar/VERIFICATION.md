# Offline preparation and required execution controls

Prepared on December 15, 2026 against frozen Git source
`42fe168137586e13f2e48cd827c188a0d69b13b7`. Only new packet files were written.
No original migration, application source, existing kit or other checkout changed.
The probe belongs to a separate author and is outside this preparation's results.

## First isolated prerequisite read, December 15, 2026

On the fresh PostgreSQL 17.11 source at 461 and its schema-only restore,
the first two attempts stopped before installation. The four trigger
functions for the award, invoice, statement lock and time zone granted
EXECUTE only to their owner. The service role had no direct or inherited
EXECUTE. PostgreSQL also grouped the three time-zone conditions under one
AND. The two check files now require those exact permissions and the
observed expression. No function, grant or constraint changed.

Run 49502766849 compared both sets of privileges using the migration
source at `b81122fea4903976560669bc1f11069bae77cb47`. This read establishes
the prerequisite on the disposable installation only. A different hosted
result requires its own review.

## Subsequent change to closeout authority

After the initial review, both commands restricted closeout to current owners
and administrators. The plan now identifies the revised migration, and the
postchecks use the revised function bodies. The rollback probe includes
refusals for members, viewers and people outside the workspace. Repeat the
rehearsal against this revision. The earlier results below describe the
initial packet only.

## Observed offline checks

Python standard-library checks imported the existing kit lexer and postcheck
loader with bytecode writes disabled. No kit operation, database connection,
container, service, browser, network call or Node process ran.

| Check | Observed result | Blind category |
|---|---|---|
| Prerequisite read-mode lexer | Three statements accepted | Does not parse PostgreSQL or execute expressions |
| Traffic read-mode lexer | One statement accepted | Does not observe traffic or predict later locks |
| Postcheck loader | Two statements accepted, DO then SELECT | Does not execute the DO block or verify deparsing |
| Migration lexer | Nine statements, five CREATE, two REVOKE, two GRANT, no wrapper | Does not establish actual transactional behavior |
| Migration bytes | SHA-256 matches the one-file plan | Does not establish installed history or deployed source |
| History source | 461/462 names yield `f088b78cdfead078c657ed3f1644f953` / `d737afdabb6e92114e749eb1d254d489` | Installed histories remain unobserved |
| Packet shape | One planned version, 461 predecessor, no allowed map differences, 20 check labels | Does not prove any SQL predicate can fail |
| Plan loader | Unset template refused. A populated synthetic plan supplied only in memory is accepted | No actual window, capture or install bundle validated |
| Complete function bodies | All 28 expected rows independently match bodies from frozen Git, 13 before and 15 after | Metadata, ACLs and execution remain unobserved |
| Fallback map | 231 keys, 216 distinct names, complete-map JSONB text MD5 `3d3726e1720098239c99b8550151c657` | PostgreSQL availability and runtime Intl parity unexecuted |
| Prose and ownership | All relative links resolve, including the separately authored probe. No em dashes. HEAD and tracked files unchanged | Probe contents and results were not reviewed |

The template intentionally cannot pass `load_plan` until the lead fills its
operator fields. Neither an acceptance result nor a private populated plan is
committed here.

## Controls actually exercised in memory

Every mutation below used copied text in Python memory. Original files stayed
unchanged. These are lexer and source-pin controls only.

| Oracle | Harmless case | Broken case and observed result |
|---|---|---|
| Read-mode lexer | Add an operator comment, still three accepted statements | DELETE refused because it is not allowed in read mode |
| Migration lexer | Original unwrapped migration accepted | Append COMMIT, refused as transaction control |
| Five new/replaced function body pins | Convert LF to CRLF and normalize back, all five match. Add a file-level comment, all bodies unchanged | Change a comment inside each body, all five hashes differ |
| Payment cutoff body pin | Original body matches | Replace workspace-day cutoff with `IF false`, changed status-trigger body detected |
| Closeout chronology pins | Original bodies match | Replace both chronology calls with `PERFORM 1`, both changed command bodies detected |
| Workspace lock pin | Original body matches | Remove first FOR SHARE, changed zone-helper body detected |
| Complete fallback pin | Original body matches | Change JP from Asia/Tokyo to UTC, changed helper body detected |

Body hashes deliberately include comments and all whitespace except CRLF. A
behaviorally harmless edit inside a pinned body therefore requires a reviewed
pin update. The surviving harmless controls change line endings or file-level
comments, not the expected financial behavior. No control above proves that
the SQL installation guards reject their corresponding catalog mutations.

## Required PostgreSQL controls before acceptance

The lead executes these in a disposable synthetic copy only. Wrap each catalog
mutation and assertion in its own rolled-back test transaction or test harness
subtransaction. Restore the exact predecessor between cases. Never apply faults
to hosted or use customer rows. Run prechecks under the kit's read-mode search
path, then run postchecks under the installation entry search path. Require the
named failed check or exception and unchanged data, not merely a nonzero exit.
Read-mode failed rows require operator enforcement. Postchecks must raise.

The harmless catalog case is the exact expected catalog with an added SQL
comment outside the checks and a different session TimeZone. All 20 checks must
pass under both execution paths. Supported PostgreSQL whitespace changes in
CHECK deparsing may collapse to one space, preserving all tokens and grouping.
Keep actual results with private execution evidence.

| Check name | Broken control, expected refusal |
|---|---|
| history count | Missing predecessor row, count differs |
| history newest | Changed newest version, newest differs |
| all version and name pairs | Rename a middle history entry while preserving count/newest, digest differs |
| function metadata and complete bodies | For each new/replaced function, alter its body. Also test invoker to definer, nonempty search path, wrong owner and changed argument/default metadata |
| function direct and inherited EXECUTE ACL differences | Grant a helper to PUBLIC, anon, authenticated, an extra role or WITH GRANT OPTION. Remove service EXECUTE. Add inherited helper EXECUTE to a client through a synthetic parent role |
| all overload census | Add an unexpected managed-closeout overload, count differs |
| new helper name census | Before installation add either helper name with a different signature. After installation remove a helper or add an overload |
| enabled prior trigger definitions | Disable or change each of the nine expected triggers. Include row versus statement, event or UPDATE OF column changes |
| prior CHECK expressions and enforcement | Replace each of the nine expressions with `true` while retaining its name. Also add `OR true` with equivalent column references and mark a synthetic constraint NOT VALID |
| seven tables retain enabled unforced RLS | Disable RLS or force it on one expected table |
| API roles and trusted service bypass | Give a synthetic client BYPASSRLS or remove it from service_role. Test superuser status through disposable role fixtures, never alter a host role |
| operator session and current user | Execute through a different synthetic session/current role and require the named mismatch |
| replication role | Set replica in an isolated test, named mismatch |
| isolation | Repeatable read, named mismatch |
| row security setting | Set off, named mismatch |
| closure command GUC empty | Set a synthetic award value before checks, named mismatch |
| country fallback entries | Remove one entry from the copied expectation/body, cardinality fails |
| distinct fallback names | Replace a unique zone with an existing zone, distinct count fails |
| complete country fallback map | Substitute one zone while retaining both counts, complete-map digest fails |
| PostgreSQL missing fallback names including UTC | Use a nonexistent zone in a copied fixture and require availability failure. Require the unmodified 216 names and UTC to pass on the actual target installation |

Several faults intentionally trip more than one check. Record the expected
named failure and explain overlaps. Do not weaken body or map pins to make a
mutant reach a later assertion. A fixture-level isolated oracle may exercise
that later predicate without replacing the production packet's expectations.
For a body mutation, retain the original metadata to ensure the body pin is
the failing condition. For inherited ACL tests, retain the direct function ACL.

The traffic control uses a second disposable session holding a relevant table
lock, the `713,1` mutex or a conflicting function object lock. The query must
return a nonzero count. Release the controlled lock, then require zero rows.
An idle query cannot prove that this control works. Lock tests and deadlock
assessment are not supplied by the static lexer or single-session probe.

Run the separately authored [synthetic rollback probe](probes/90-award-calendar.sql)
and inspect its own harmless/broken pairs. Require exact persisted values and
rollback completion for payment refusal, chronology, fallback, actor/revision
authority, wrapper continuity, financial closeout, import, reopen, replay and
unchanged retention/coverage boundaries to the extent it claims them. Record any
omitted path. A passing probe cannot substitute for restoration, full catalog
comparison, application-runtime parity or deployed desktop/390px journeys.
