# Round-three OID and child custody corrections, preparation only

This is a new r3 implementation. The f824 and r2 controllers, their 913 and
1,786 inputs, failed trials and independent review remain immutable. New artifacts belong only to this packet and
`/home/nathaniel/.local/state/openplan/pr330-418-bootstrap-20261016-r3`.
No runtime admission, credentials, service, database or installed baseline ships.
The full prior review hold remains. Fresh independent review and root's fresh
admission must precede every external operation.

## Corrected executable paths

All consumed initialized-PG, platform and preflight SQL inventories regenerate
from this packet. Database identity OIDs use explicit pg_catalog.int8 casts.
Strict integer, positive, excluded-OID, current-database and system-identifier
checks remain. The initial and platform checks also validate template1Oid.
The controls mutate actual derivation functions and inspect their output files.
They do not claim PostgreSQL serialization or SQL execution proof.

Exceptional command handling reaps the owned client and flushes/fsyncs both
streams before its durable client-exceptional-terminal event. That event records
PID or absent startup PID, observed exit/signal, classification and output hashes.
The external request outcome stays UNKNOWN and replay stays forbidden. A normal
nonzero exit has its own PID/exit/hash record. A process exit does not establish
backend cancellation, rollback or commit acknowledgement.

Fresh independent round-three review and root admission remain required.
The preserved review a36e939f is a revise disposition for r2, not r3 approval.

## Source bindings replace a completeness assertion

The implementation verifies the completed collector commit
`ef02c2ee87b8860cd59287d6957c673d2aecd642` and preceding
`b83123e2e565a479ea5c2e51e18d095f19ad1b41` SHA256SUMS against local Git.
It reads their sealed private static sources without importing dependencies.
The generated `source-bindings.json` mechanically hashes the originals, rendered
Auth files, Storage graph, PG sources, CLI DDL and custom generated inputs.
It uses schema `openplan.418-bootstrap-mechanical-source-bindings.v2` and declares
`construction:declared-custom-psql-reference-fixture`. Completeness flags from
the original source-profile design refuse. They are not flipped to true.

Auth binds commit `5acfdea63bc033b79cfb0ebb08a1d4696d942aac`, all 70 original and
rendered hashes, the exact Namespace substitution and original Git blobs. Pop
v6.1.1 binds commit `fbb24cf549d29625b23e88c4d7f4a4ab0e95e44d`, tree
`cd854f1c2285e52807cc231d248a88298b8ff382`, 27 selected sources and both module
h1 checksums. This does not execute Go templates or prove the cached Auth binary.

Storage binds its cached v1.62.5 image, original numeric 0..60 order, SHA-256
source bytes, original SHA-1 filename-plus-SQL hashes, postgres-migrations 5.3.0
and the previously sourced application/dependency graph. The graph includes the
logger worker, cache timers, configuration and 12-hour statement-timeout path.
The custom psql runner does not import or execute that Node graph.

CLI binds immutable commit `6d4c19870ed213ba7f682f117d0345c8a40bfa94` and extracts
the same four official DDL literals. Its whole-file history element, explicit
SET LOCAL ROLE postgres and three-second lock timeout are deliberate custom
choices. They differ from official split/trimmed arrays and four-second setup.
No CLI binary, Vault upsert or independently installed clean-install acceptance
is claimed.

## Native stage sequence after future root admission

Stages remain individually admitted. No loop queues mutator stages:

1. network-create, postgres-create, postgres-start.
2. postgres-initial-check.
3. auth-migrations.
4. storage-migrations.
5. platform-check, database-create.
6. application-migrations, baseline-check, credentials.
7. postgrest-create, postgrest-start, handoff.

The two finite service-file batches and finite ordered 418-application batch
each stay inside their own admitted stage. Returned IDs are durable before start.
Every SQL/argv input, intent, new PID, output stream, exit, per-file receipt and
terminal failure remains private and durable. Failure or lost ACK stops. There
is no replay, cleanup, reset, protected-template copy or privileged fallback.

PG uses only the pinned cached image
`sha256:ca7871b587ca2c401ac0f325df6249c9aa0d25647ded34631158efc51176767f`.
The source-derived PGDATA/default command and complete captured PG static
files/modes are compared against the new stopped container before first start.
The absent /etc/migrations and optional post-init template remain recorded
absences. Auth and Storage completion must precede any template copy.

### Auth requires initialized native history

The initial check requires PostgreSQL 17.6, the new cluster/database identity,
the actual auth.schema_migrations table, version varchar(255) NOT NULL, the
version primary key, ownership by supabase_auth_admin and the seven exact static
PG seed strings. Missing or misresolved history refuses. There is no table DDL,
Fizz fallback, substitute auth function or manufactured installed history.

Each exact existing string version is skipped individually. Numeric conversion
and a maximum-version shortcut are forbidden. Version `00` stays `00`. Each
pending file runs its entire sealed rendered SQL through one psql -c argument,
then inserts its original version into fully qualified auth.schema_migrations
inside that file's requested transaction. A receipt records actual native role,
session role, backend PID, settings and the returned exact history set.
The seven seeds must remain present. Only actual successful completion permits
the conditional 77-version result.

The custom login session uses supabase_admin only to validate target identity,
then explicitly SET ROLE supabase_auth_admin. It sets and checks search_path auth,
statement_timeout 120 seconds, lock_timeout three seconds and work_mem 16MB.
SET ROLE alone does not apply the role's login defaults. This bounded session
configuration is a declared custom choice. At most 71 serial psql processes and
one concurrent connection are needed, including the initial history read.

### Storage preserves the selected migration semantics

The custom runner requires the initialized storage schema, heap access method,
no role installation, no history refresh, no freeze, no multitenant/vector/extra
database branch and the sourced anon/authenticated/service/postgres role names.
It explicitly sets and checks storage/public/extensions search_path, work_mem
16MB, lock_timeout zero and the source's 12-hour statement_timeout. The source's
nine storage migration GUCs are set and checked. No invented configuration flag
claims to disable a logger worker or timer.

The runner retains numeric IDs 0..60, including original library migration zero.
Existing history must resolve to storage.migrations with the sourced owner,
columns, types and keys. Existing rows must be an exact current prefix with
original names/hashes; legacy backport, holes, unknown rows and hash mismatches
refuse. That excludes history rewriting under this fresh-fixture scope.
Migration zero alone supplies its original CREATE TABLE SQL when history is
absent. No hand-written table DDL is substituted.

Source ignore replacement runs first. Ignored SQL becomes exactly SELECT 1;
while its original hash remains unchanged. Transaction-disable detection then
examines that effective SQL. Nonignored SQL stays byte-for-byte original and is
sent whole as one psql -c argument, including disabled-transaction files. The
actual successful history insert follows it; enabled transactions wrap only
that one file and its insert. A nontransactional failure may leave effects;
there is no automatic rollback claim or retry.

One persistent psql metadata/lock connection holds the sourced advisory key
`-8525285245963000605` over the batch. Its lock acquisition follows the finite
three-second bound and increasing 20ms wait. One separate serial psql worker
executes each pending file. This custom connection split differs from Node's
single client, while retaining the lock's exclusion interval. The bound is
62 psql processes and two concurrent connections. Each file client has a
150-second external timeout despite the native 12-hour statement setting.
That finite external bound is explicit and does not prove cancellation or ACK
recovery. Closing only the owned keeper releases its connection after failure;
no further SQL request follows an uncertain worker.

### Application and handoff

The exact b259 baseline has 418 application migrations through 20261017000015.
Application SQL uses non-superuser postgres, explicit public/extensions search
path, three-second lock timeout and original whole-file history elements. No
419/420 migration runs or is stripped. Native preflight requires every projected
column except jurisdiction_context and requires that context column absent.

Generic handoff seals include complete native ownership, roles, extensions,
Auth/Storage/application histories, returned identities and every stage receipt.
The construction remains the declared custom fixture. It binds corrected HTTP
r2 approval `b46bf186881b79a97da5ce46b764b66c68b57f2f` and manifest
`e1d18eaa10189d2dc5f89705626df171977f7faa77949d73e6bd1d7b9bc75724`.
Those bindings do not operate or reapprove the harness.

## Preparation and future entry points

The pure manager permits only direction, probe, controls, prepare and audit.
An allowlisted TEST user unit has RuntimeMaxSec 120, 1 GiB memory, zero swap,
CPU 50 percent and TasksMax 128. Its manager verifies actual cgroup limits, takes
the shared compiler flock nonblocking once and starts the pure child. Bubblewrap
mounts the host read-only from the first child command, makes only the new
private root writable, clears environment and unshares networking. Captured
node_modules source bodies remain kernel read-only and are never imported.
The root-owned uncommitted isolation.py is a read-only design reference; this
packet neither imports it nor treats it as an accepted dependency.

Run `python3 -B test_unit.py direction`, `probe`, `controls`, `prepare` and `audit`
as separate preparation actions. The wrapper accepts only those action names.
The real manager-to-child namespace composition has focused controls, including
a harmless survivor, a wrong-module failure and exact restoration. Native SQL
and transaction behavior are not part of those checks.

Future `sh parent_recipe.sh configure PG_PORT REST_PORT ACTOR_UUID` prepares only
fresh local files. Future `sh parent_recipe.sh run STAGE ADMISSION_SHA256` admits
exactly one stage. No such command runs in this preparation. The admission uses
schema openplan.418-bootstrap-admission.v2 and the original exact capacity,
exclusion, expiry, nonce, prior-receipt, inventory and independent-review fields.
It replaces sourceProfileSha256 with sourceBindingsSha256 and additionally
requires construction declared-custom-psql-reference-fixture and
customDifferencesReviewed true. The fresh parent admission must bind this exact
candidate seal and one allowed stage. No admission file is supplied.

## Limits

Static integrity and Python instrument controls do not prove native initialized
tables, settings, installed functions/grants, SQL parsing or execution, histories,
ownership, transactions, commit acknowledgement, image startup or cancellation.
Auth/Storage/CLI binary parity and independently installed clean-install
acceptance remain outside the chosen contract. Corrected HTTP r2 route/artifact,
browser/390px/PDF, hosted, protected-target current state, recovery, scientific
accuracy and human acceptance remain unproved. Any native source incompatibility
must stop the stage and remain a blocker, with no substitute schema or retry.
