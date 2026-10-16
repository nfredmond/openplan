# Keeper construction custody correction, preparation only

This new R4 packet corrects R3-P2-01 from independent review
32479caa211cf49140d5bbb136568bb10a2ace40. It owns only this directory and private
/home/nathaniel/.local/state/openplan/pr330-418-bootstrap-20261016-r4.
All f824/r2/r3 packets, private sources, failures and reviews remain immutable.
The application remains source607/appbed with exact 418 through 20261017000015.

Keeper construction failure now reaps the owned client, drains available stdout
and stderr, flushes/fsyncs destinations and durably records PID, exit/signal,
reaped state, startup classification/phase, original error type and output hashes.
The missing-executable branch records absent identity explicitly. Original failure
propagates. No keeper request or follow-on SQL is sent. External outcome remains
UNKNOWN, replay is false, and backend cancellation/transaction proof remain false.

Run._command's prior correction and the ordinary Keeper request/close paths stay
unchanged. Local exit does not establish server cancellation, rollback or commit
ACK. Host loss, SIGKILL, repeated interruption and failures during cleanup remain
outside the inert controls. No native operation or admission occurs here.

## Custom fixture contract remains unchanged

The construction is declared-custom-psql-reference-fixture. It preserves actual
initialized Auth history requirements, all seven PG seeds, varchar255 NOT NULL
primary key and sourced ownership. No Fizz fallback or fabricated installed
history is allowed. Auth retains exact string versions including 00, lexical order,
exact membership skips, original/rendered hashes, Pop pins, fully qualified
history, explicit role/search_path/settings checks and one requested whole-file
transaction plus version insert. Conditional 77 requires actual native success.

Storage retains numeric 0..60, original SQL/hash/ignore/transaction semantics,
original migration-zero DDL, owner/history/current-prefix and role/GUC checks,
heap prerequisite, no role installation or hash refresh, and the sourced advisory
keeper lock. Two concurrent clients and finite total/process limits stay. Its
12-hour native setting differs from the 150-second external per-file bound.

CLI retains four sourced DDL literals, one whole-file history element, SET LOCAL
ROLE postgres and 3s lock. This differs from official split/trimmed arrays/4s lock.
No Auth/Storage/CLI binary parity or independent clean-install claim is made.

Future root operation still requires fresh image-source parity, unique isolated
names/data/ports, loopback-only listeners, exact PG/PostgREST pins and capacity,
all protected exclusions, independent review, one explicit stage admission,
expiry/nonce/prior-receipt checks, durable intent/identity/output custody and no
replay after failure or lost ACK. No old/source/demo database is a template.
The sole template is the empty official postgres DB created in the new cluster.

The separate Auth/Storage stages precede platform checking, template copy and
application 418. All three inventory SQL files retain explicit pg_catalog.int8
OID projections and strict positive integer/protected/current/system guards.
Corrected HTTP r2 approval b46bf186881b79a97da5ce46b764b66c68b57f2f and manifest
e1d18eaa10189d2dc5f89705626df171977f7faa77949d73e6bd1d7b9bc75724 remain bound.
No HTTP harness is operated or reapproved.

## Preparation recipes and retained failed harness

The first bounded controls unit completes 113 copied R3 observations plus four
input/source continuity observations, then fails in the new adapter because its
isolated subprocess namespace lacks PIPE. It starts no new Keeper child. The
entire failed trial, 14 exact source pins, output and terminal receipts remain.
This HARNESS_FAILURE is not a source fault or mutation kill.

After root explicitly authorizes replacement, r4_resume verifies the failed-trial
seal and source snapshots. Runtime bytes stay exact. Allowed harness changes are
PIPE, skipping already completed continuity observations, and selecting this
explicit resume entry. It reuses 117 observations, executes 18 new observations and
records those counts separately. The completed resume is not a generic retry.
A fresh review can inspect/run r4_checks.py in its own separately bounded pure
review unit; it need not reuse author evidence or rerun the completed resume.

The allowlisted test_unit.py wrapper supports controls, prepare, audit, direction
and probe. It uses owned TEST units, 1 GiB/zero-swap/CPU50/TasksMax128/RuntimeMax120.
The manager verifies actual limits, acquires the shared compiler flock once
nonblocking, then starts a kernel RO host/old-proof namespace with only the new
private root writable. Networking/PID/IPC/UTS are unshared, environment/HOME/cache
are private, and Python uses -B. No dependency donor is imported. Root granted
each test window; no automatic retry or waiting loop runs.

Future parent_recipe.sh configure and run entries remain source recipes only.
They create fresh local credentials or execute one admitted native stage only
after root's separate authorization and fresh independent R4 review. They do not
run in this preparation. No plan, admission, credential or runtime runs directory
is supplied. See REPORT.md and evidence.json for full receipts, seals and limits.
