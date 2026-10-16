# P2: Preserve keeper output when setup fails after spawn

October 16, 2026. This bounded independent review finds one P2 and no P1 in
candidate `a9e1c56efecd20be69c105f7c6309acaf2a16728`. Both specific round-two
defects are corrected in their reviewed paths. A separate Storage keeper setup
path still discards terminal output and omits its hashes. Revise that path before
native admission. No native operation or admission occurs in this review.

## R3-P2-01: Keeper setup failure bypasses complete terminal custody

Candidate `r3_services.py:173–181` handles a failure after `Popen`, including
selector creation or registration failure. It terminates a still-running child,
flushes the destination files and records `keeper-startup-terminal-failure`.
That record contains PID and exit, but the handler never drains the child's
stdout or stderr pipes. Flushing empty destination files cannot retain those
buffered bytes. `migrate_storage` creates the keeper at line 268, before its
`try/finally`, so the ordinary `Keeper.close()` drain and hash record do not run
when construction raises.

The independent inert replay uses the actual constructor source and an owned
Python child. The child writes `known keeper stdout` and `known keeper stderr`,
then exits seven. A process observer waits for that finite child to finish
before returning the actual process object. A named `DefaultSelector` setup
fault then raises `OSError`. This selects the real already-exited setup branch
without relying on timing or operating a SQL client.

The journal retains connect intent, returned PID and exit seven. Both output
files are empty. Reading the actual process pipes afterward recovers both known
diagnostics. The terminal event omits `stdoutSha256`, `stderrSha256`, `signal`,
`reaped`, `classification`, `errorType`, `externalRequestOutcome`,
`replayAllowed`, `backendCancellationProved` and `transactionOutcomeProved`.
The absent-executable case also records only null PID and exit. The journal's
`at`, `stage` and `event` metadata remain present in both cases.

A harmless source comment preserves the observed result. The exact source
remains equal in a `finally` check; a fresh namespace from those restored bytes
reproduces the result. All four cases, child files, argv, journals and streams
remain private. The evidence embeds the observed records and undrained bytes.
This is a defect replay, not a mutation kill or an accepted custody result.

Complete the constructor's local cleanup and terminal record for startup and
postspawn setup failures. Reap the owned child, drain its available output,
flush/fsync the files, and retain the observed identity, exit/signal,
classification and hashes. Keep external outcome separate and replay forbidden.
Add focused inert controls for these keeper paths, with a harmless survivor,
named terminal/output faults and restoration. No new dependency or runtime
operation is needed to correct or review this source path.

The stage still fails and its directory prevents replay. This finding does not
show a migration ran, a database changed or a backend survived. No keeper SQL
request precedes this constructor failure in the reviewed source. The practical
defect is lost diagnostic and terminal custody on an admitted client path.

## Both reviewed round-two paths now have bounded source evidence

I read the complete original bootstrap report, r2 amendment report, preceding
independent report and its evidence/replays, and the r3 report, README, source,
evidence and seals. The round-two 0.2-second replay remains preserved with its
observed client exit `-15` and missing durable exit record. That historical
failure is not rewritten by r3.

For R2-P2-01, all three actual consumed SQL files now regenerate. Initialized-PG
and platform each emit two explicit `oid::pg_catalog.int8` projections;
preflight emits one. The source no longer edits unused definitions while
inheriting the consumed platform/preflight files. The exact expected-OID SQL
cast remains `:'expected_oid'::oid`. Current database, system identifier and
session-user guards remain in the SQL identity prefix.

Strict Python positive-integer and exclusion checks remain. The copied controls
exercise actual emitter output and stage consumption, string/boolean/zero/
negative/protected OID refusals, template1 guards, new database/system identity,
and `Run.sql` selection for postgres, template1 and the application database.
Generator-cast removal and selected strict-guard removals produce named
assertion failures. Harmless annotations survive and restored source reproduces
the intended result. This proves emitted text and Python behavior with supplied
JSON, not native PostgreSQL parsing or serialization.

For R2-P2-02, `Run._command` now records PID, observed exit/signal, reaped state,
classification and output hashes after local termination, reap, drain and
flush/fsync. The copied inert controls exercise timeout, normal nonzero, normal
success, missing executable, postspawn setup failure and SIGINT interruption.
The timeout again uses 0.2 seconds and observes `-15`. Its external outcome
stays `UNKNOWN`; cancellation and transaction proof stay false. Normal exit zero
stays `UNASSESSED` at the transport boundary. Removing the terminal event or
corrupting its hash, PID or classification fails the named assertion.

The keeper's ordinary lost-ACK/close path also retains PID, exit seven and both
stream hashes in the supplied and copied controls. That successful close-path
observation does not cover the constructor failure above. SIGINT evidence does
not establish custody after SIGKILL, host loss, repeated interruption or every
operating-system termination path. Local client exit does not prove backend
cancellation, rollback or commit acknowledgement.

## Exact source and preservation evidence

The assigned checkout stays on `t3/bootstrap-r3-independent-review`, starting at
clean `05dd3e8da4a4572437f06e771b0a2477873e681f`. I do not fast-forward or alter
application files. Candidate inspection uses local Git and the sealed author
packet. Both candidate and app-source commit
`607ee0895a79457181eda1d2ebbda1de4f2a4d40` have application tree
`bed283ab0c937ead65378a2e9d26c177ceee6938`. The baseline remains
`b259d73e56d22d4935ef2789874cf69901786b33`, exactly 418 migrations through
`20261017000015`. Existing 419/420 fixtures do not substitute for that baseline.

The independent comparison matches all 16 public seal entries to exact local
Git, all 2,460 private custody entries including recorded modes, all 1,808
manifest input hashes, and all 13 packet Python/shell hashes. Re-deriving the
complete file set and mechanical bindings produces identical bytes. This checks
reproducibility of the supplied implementation, not a second implementation of
every source algorithm. Its derivation also checks the preceding packet and
collector seals, 913 original inputs and retained failed/control receipt pins.

Compared with r2, exactly initialized-pg, platform and preflight SQL change.
Twenty-two provenance inputs are added; none are removed. The 418 application
wrappers and Auth/Storage SQL remain unchanged. The original f824 and r2 failures,
r2's independent report, r3's predispatch refusals, mode correction and no-index
wrapper mistake remain preserved. None becomes a mutation kill or native success.

Candidate pins checked in this review are:

- Public SHA256SUMS: `0c177791d09ae647ee0b0cade537edebf73fe74b582b43a423ba4c7a966929f3`.
- Evidence: `ca3231c155d94b1097155b6fc1b241fae3f9393d5701bc69872dbad1673948e1`.
- Input manifest: `281e38a2e665e324ced60f6b10254e7ab8efd7151b4eb575570745a8192f1d3f`.
- Source bindings: `ff678f13f3c4557b2b201c0fb16ecadf518d0e7d1bed222fc5461c6f94541ab7`.
- Private custody: `b50ba8827900e1fe58c6a35759a276d96146e8284a8ae484f07cda3175c625b9`.

## The custom fixture and stage boundaries remain intact

The contract remains a declared custom psql reference fixture. It does not claim
Auth/Storage/CLI binary parity or independent clean installation. Auth requires
the actual initialized table, varchar(255) NOT NULL primary key, actual owner
and seven exact seed strings. It preserves all 70 string versions including
`00`, exact membership and whole-file transaction/history insertion. Missing
history refuses. Conditional 77 remains dependent on actual success.

Storage preserves numeric 0..60 order, original filename/body hashes,
ignore-before-marker behavior, original migration-zero DDL, current-prefix
history and owner/shape checks. The advisory keeper and serial worker retain
the two-client bound. Explicit role/GUC/heap choices, no role installation and
no history refresh remain. The 12-hour native setting and 150-second external
client bound remain distinct. CLI retains four sourced DDL literals, deliberate
whole-file history elements, `SET LOCAL ROLE postgres` and three-second lock
timeout. Official split/trimmed arrays and four-second setup remain disclosed
differences.

Fresh stopped-image source/mode comparison remains required before native
startup. Capacity, protected exclusions, expiry, separate stages, prior accepted
receipts and no replay remain required. No whole-installation recovery
prerequisite is invented for this bounded fixture. No current runtime inventory
is collected here. Root's reported retirement of obsolete f0 processes does not
establish future target absence, capacity or an admission. Fresh inventory is
still required before any later native stage.

## One granted pure-controls window reaches terminal exit zero

I request a later compiler window while the stated-budget reviewer owns the
current one. After root's explicit grant, one nonblocking flock attempt acquires
the shared lock. One owned TEST unit runs the existing 113-observation protocol
once, source comparison, the additional inert defect replay and the actual
nested direction check. It exits zero, releases the lock, and root receives the
terminal/release message before the Money reviewer takes its window. No lock
wait, duplicate suite, additional window or subject/native stage runs.

The observed cgroup has memory.max 1,073,741,824 bytes, memory.swap.max zero,
cpu.max `50000 100000` and pids.max 128. RuntimeMaxSec is 330; the pure child has
a 300-second outer deadline. Manager intent-to-terminal time is 23.74 seconds.
Peak memory is 209,301,504 bytes, with zero OOM events. The pure child starts
inside Bubblewrap with host and preceding roots kernel read-only, only the new
private root writable, copied subject files rebound read-only, network/PID/IPC/
UTS namespaces isolated, a cleared environment, private HOME/cache/config paths
and Python `-B`. No dependency donor is needed or imported.

Only `r3_core.py` and `pure_manager.py` copies change paths to the new private
root and read-only author repository. Adaptation hashes are in evidence.json.
Other subject bytes remain exact. The copied protocol returns six survivors,
73 refusals, 17 named assertion failures and 17 matches. Its result hash is
`22dbc39ccce30acf60646730e6ed39eb0d8104bd86782bb78017cc5dafd06d7a`.
The extra keeper replay is outside that count and exposes the remaining defect.

Applicable AGENTS.md, planner-writing, prove-it and Supabase/Postgres guidance
inform this review. The user's offline restrictions control over suggestions
to browse or query SQL. Contract, roadmap and direction boundaries remain
unchanged. The actual direction check exits zero and retains expired-review,
review/package-version and intervening-source reminders. No date or scope
changes to clear them.

## Disposition and unproved categories

Private review evidence lives at
`/home/nathaniel/.local/state/openplan/pr330-418-bootstrap-r3-independent-20261016`.
The sealed public evidence includes source comparison, copied-control summaries,
exact keeper replay records, unit limits/terminal data and private custody pins.
The two review scripts are retained here as source recipes. They are evidence
of this completed review, not permission to rerun or operate the fixture.

Revise R3-P2-01 and request a bounded independent review of that correction.
This report grants no native approval. Root alone may consider separately
reviewed fresh stage admission later. No SQL/database/catalog/socket/Docker/
HTTP/account/provider/real CLI/service/build/full suite/install/hosted change,
push, PR, main merge or release operation occurs. No nested agent runs.

Native parsing, roles/settings/grants/history/ownership, initialized seeds,
transactions, image startup, actual client/backend counts, cancellation and
external outcomes remain unproved. So do corrected HTTP418 APIs and reports,
usable workbook/PDF artifacts, desktop/390px/browser journeys, protected-target
current state, clean installation, recovery, science and human acceptance.
Pure controls and inert children cannot establish any of those categories.
