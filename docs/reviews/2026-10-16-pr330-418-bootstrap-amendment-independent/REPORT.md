# Revise the candidate before native admission

October 16, 2026. Independent round two reviews exact candidate
`82aac7c1b7ccb80759c52ab682a75fbadcad1f71`. I find two P2 defects and no P1 defect
in the reviewed source. The source custody and custom-fixture scope are coherent.
The candidate does not yet support a fresh native admission. No native operation
runs in this review.

## P2: Raw OID JSON conflicts with the identity guards

`r2_controller.py:307–317` requires `type(native['oid']) is int` at the first
initialized-PG check. The generated `sql/initialized-pg.sql` passes raw PostgreSQL
`oid` values into `jsonb_build_object`; `r2_prepare.py:178–180` supplies both the
current database OID and template1 OID without numeric casts. PostgreSQL's OID
JSON encoding is a string. The supplied separate A0 observation reports precisely
that encoding. I do not operate A0 or rerun PostgreSQL here.

The inert replay changes only `oid` from integer `5` to string `"5"`. The integer
fixture passes the actual stage branch; the string fixture refuses with
`initialized PG target differs`. A harmless annotation survives. Restoring the
integer restores the original result. This demonstrates the Python boundary
against the supplied serialization shape, not fresh native serialization proof.

A compatible fresh target therefore stops before Auth. Fixing just that first
comparison leaves the same defect in `platform-check` at lines 324–329 and in the
later integer OID checks in `Run.sql`. `template1Oid` also needs the same explicit
contract. Raw OIDs appear in the sealed platform and preflight SQL as well.

Cast identity OIDs explicitly to `bigint` in every emitted JSON inventory, or
strictly validate and normalize their decimal string encoding before integer and
exclusion checks. Preserve the exclusion and identity guards. Regenerate the
actual sealed inputs and manifest. `derived_inputs()` inherits platform/preflight
SQL from the preserved original inputs, so editing only the currently unused
`PLATFORM` or `preflight_sql` definitions does not update those files. Add a
focused serialization-shape control before seeking native admission.

Evidence: private `evidence/oid-replay.json`, reproduced in [evidence.json](evidence.json).

## P2: Timeout handling discards the observed client exit

`r2_controller.py:184–198` terminates and waits for its owned client on an
exception, then writes only `lost-ack-or-client-failure-no-replay`. The subsequent
`command-returned` event, which records the exit and output hashes, is unreachable
on that path. The top-level stage failure records the exception type and reason,
but does not recover this missing process result.

The actual `_command` transport runs an owned inert Python child under a
0.2-second timeout. It captures the child's start output, terminates the child,
and observes exit `-15`. The durable journal contains intent, returned PID and
the lost-ACK event, with no exit value. A harmless child comment gives the same
result. The process-factory observation hook is restored exactly afterward.
No SQL client or external request runs.

Persist an exceptional terminal client record after reaping and flushing output.
Include PID, observed exit or signal, timeout/interruption classification and
output hashes. Preserve the separate unknown external-request outcome and the
existing stop/no-replay behavior. A client exit does not prove server rollback,
commit acknowledgement or backend cancellation. Add focused normal-failure,
timeout and startup-failure custody controls using inert children.

Evidence: private `evidence/timeout-replay.json`, reproduced in [evidence.json](evidence.json).

## Source custody and the selected custom contract

I start in the assigned clean separate checkout at
`05dd3e8da4a4572437f06e771b0a2477873e681f`. Local ancestry verification permits an
ff-only update to the exact candidate. The author checkout remains untouched.
Writes belong only to this new report directory and the assigned private root.
No application source or original packet changes. No nested delegation occurs.

I read AGENTS.md, planner-writing, prove-it, Supabase/Postgres guidance, the
contract, roadmap and architecture, the original bootstrap report/instructions,
and all three collector reports and amendments. The user's offline restrictions
control over skill suggestions to browse or query a database. The actual nested
`npm run product:direction:check` passes. It retains the expired-review and
review/package-version reminders; no direction record changes to clear them.

The public candidate seal covers 14 files and matches local Git. All 1,786
private input hashes match. A path-adapted copy rederives the complete source
bindings and every input identically. This checks reproducibility of the supplied
implementation; it is not a second implementation of each derivation algorithm.
The 913 original input hashes/modes and 12 original failure/control receipt hashes
match their preserved inventory. The three collector seals match their exact
local commits and all 44 covered files. Author pure-job receipt hashes and the
retained failed-control hash also match. No original packet is imported or run.

The chosen initialized Auth history contract includes varchar(255), NOT NULL,
the primary key, the actual owner, and seven exact PG seed strings. Missing or
misresolved history refuses. No Fizz fallback is needed for this selected path.
The custom derivation preserves 70 original/rendered inputs, exact `00`, lexical
string order, exact existing-version membership, and per-file whole SQL followed
by history insertion in the requested transaction. The 77-version union remains
conditional on actual success.

Storage retains original IDs 0 through 60, source SHA-1 filename/body hashes,
independent SHA-256 bindings, ignore replacement before transaction detection,
and original migration-zero DDL. Current-prefix history, owner/shape, role/GUC,
heap and no-refresh/no-role-installation checks remain explicit. The source lock
key and a separate persistent keeper cover the batch. Worker failures reach EOF
closure without an additional SQL request. This source assessment does not prove
native lock exclusion, cancellation, acknowledgement or transaction effects.

The declared session roles, search paths, settings, external bounds and process
budgets remain distinct from source binary behavior. The custom CLI wrapper uses
the four sourced DDL literals, a whole-file history element, explicit postgres
role and three-second lock setting. The official split/trimmed arrays and
four-second setup remain disclosed differences. Source Node graph/logger/cache
and 12-hour settings are sealed inputs, not executed service behavior.

Auth and Storage remain separately admitted stages before platform checking and
template copying. Prior receipts, inputs, identities and nonces remain sealed.
The corrected HTTP r2 approval and manifest are bound separately. No HTTP
harness is imported, operated or newly approved.

## Pure observations and their limits

The copied candidate controls produce 42 observations: three harmless survivors,
28 named refusals, five named assertion failures and six parity/instrument
observations. Only private-root/repository paths and the expected test cgroup
name change in the copies. The exact adaptations are hashed in evidence.json.
The adapted source mounts are kernel read-only after the private writable bind.
The actual manager-child namespace probe loads those copied modules and confirms
read-only host/packet mounts. No old controller, dependency module or native
subject is imported as a substitute.

All four owned TEST units use the shared compiler flock, 1 GiB memory, zero
swap, CPU 50 percent, TasksMax 128 and finite RuntimeMaxSec. Each exits zero.
The direction unit explicitly binds the first dependency donor kernel read-only
after the private bind and runs in the actual nested package. Each test namespace
unshares networking and uses private HOME/cache paths with Python bytecode off.
These are review test units, not subject services or native operation receipts.

The author retains its npm/config, guessed Auth key, pre-dispatch lock,
nested-namespace and old EOF-seal failures. None becomes a mutation kill or native
success. My initial owned output/fixture modes include 27 mismatches; the private
correction receipt preserves their original modes. I tighten only those newly
owned entries. Final private directories are 0700 and files are 0600. No preceding
file mode changes.

The two replays add evidence about typed receipt rejection and actual inert-client
exit custody. They do not establish initialized tables, seeds, roles, grants,
SQL parsing, transaction effects, installed histories, image startup, external
ACK outcomes, cancellation or real Auth/Storage behavior. Corrected HTTP 418,
workbook/report artifacts, desktop/390px/browser/PDF, hosted promotion, independent
installation, recovery, science and human acceptance remain unproved.

## Verified pins and disposition

- Candidate public SHA256SUMS: `fad254539422abd2dd723e4dd8b0465a4d3b939ba85654ac08174defff56dd64`.
- Candidate private manifest: `fbca7c5adc4781857e187f6b21ce4540f051c9a0ca1e2d64351e1386acfd2958`.
- Mechanical source bindings: `4372845dd78f72009f2adb9d6dc7e0e269ed7a07a95a8ae8a6628311cab5b81b`.
- Author final controls: `a37da97d0ca5c2a23ba801f750c15d1b65e671a5db2401cc5a4b28296f02226e`.
- Review copied controls: `57f47866b669e31875920182a98c425c980823e2f93f935abca4a115e9e46c4c`.
- Review private manifest: `4fec5fc978793898105920a6d6fc1882158010488d3e37693e99d244eb518d8d`.

Private evidence lives at
`/home/nathaniel/.local/state/openplan/pr330-418-bootstrap-amendment-independent-20261016`.
The private manifest covers 483 files, excluding itself. The public seal covers
this report and evidence.json.

Revise both P2 findings and request fresh source review. ROOT alone owns any later
exclusive-target admission and its individual stages. Passing pure controls does
not trigger operation. This review creates no native plan, admission, credential,
service, database, image/socket/HTTP contact, build, install, push, PR, merge,
release, hosted mutation or customer/v1 acceptance.
