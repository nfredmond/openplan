# CI native custody contract, before implementation

Use the existing live-RLS CI job as an additional native proof home. Introduce
one viewport-only custody helper with focused controls; do not call or broaden
the unsafe generic clone/rollback helpers. OWNERSHIP_AND_SCHEMAS.json gives the
seven proposed file paths, lifecycle states, typed records, wire shapes and
finite operation plan. None is implemented or authorized to run by this packet.

## Fresh target and source binding

Require the live-test opt-in, expected repository/workflow/job context, fresh
reviewed checkout and proof pins. Reject active .env files and ambient app,
libpq or Docker target/credential selectors by presence, without retaining
values. Use an explicit private child environment and fixed local Docker Unix
endpoint. No CLI status dump, API key, provider account or real Auth session
is needed. GITHUB_ACTIONS/name checks are filters, not cryptographic provenance;
ROOT must later join the artifact to the actual GitHub job and checkout.

Inspect one running supabase_db_openplan target, its immutable container/image
IDs, project label and reviewed5432-to54322 mapping. Record only selected safe
metadata, never Config.Env. Use that container ID thereafter. A replacement,
ambiguous target or remote endpoint stops. Source postgres permits reads and a
new schema-only snapshot; creation/comment/drop affects only the new clone's
cluster catalogue entry. No source application object, data, setting or global
role changes.

Before fixture writes, bind source and clone426 body/signature, owner/raw ACLs,
language/STABLE/INVOKER/settings, GIS columns/FKs/checks/indexes/triggers/policies,
RLS/FORCE RLS, membership helpers, roles and PostGIS/extension bindings. Reject
unexpected differences. Schema-only omissions remain explicit, including
history/seed rows and database settings. This is not another full installation.
The INVOKER fault requires measured owner bypass and non-forced feature RLS.

## Clone ownership and exception precedence

Enter protected ownership/capture/finally scope before the first child,
including archive capture. Record actual returned client PID immediately after
spawn, before stream setup or optional receipt writes. Before create, retain
the fresh candidate name, observed absence and operation intent. On create
exit0, set CREATED_UNMARKED in memory immediately, before marker or receipt I/O.

CREATE DATABASE and marker publication are not atomic. Failed/unknown creation
or failed/lost marker publication means UNKNOWN_RETAINED. Do not retry, repair,
publish another marker, read-to-adopt or clean up that unconfirmed database.
Only acknowledged marker publication followed by exact name/OID/owner/comment
readback permits MARKED_OWNED. Fresh matching ownership and no unresolved or
foreign sessions are required again before ordinary drop. Never FORCE, terminate
backends, disable triggers, reassign ownership or mutate global roles.

Seed the frozen2019-feature/2046-six-table fixture once, committing only inside
the owned clone. Preserve generated-row accounting. Eighteen serial clients
share that fixture; their context/membership/function variants roll back.
No reseeding, shared-suite data deletion or source-function mutation occurs.

Keep the first exception's class/full message/traceback. Independently attempt
each eligible close/rollback/wait/drain, ownership check/drop, final source
readback, raw/terminal write and close. Append operation-specific secondary
failures. Cleanup-only/record failure is nonzero. Missing terminal or unusable
storage never implies durable success. A client signal/exit is not backend
death; unresolved sessions retain the clone. Marker failure cannot be upgraded
by a cleanup lookup.

## Capture and exact outcomes

Keep all71 cases,156 RPC evaluations,18 physical RPC clients and seven faults:
two harmless batches first, two originals, then each fault/restored pair.
Preserve contiguous21/50 case order and222243/216948 literal response bytes.
Setup/catalogue/capture/cleanup statements are additional, not hidden in18.

Keep the frozen UTF-8/LF JSONL, all properties/private_note, native geometry,
IDs and actual ordinality. matched_count is native int8 canonical decimal text
encoded as a JSON string, never a floating number. Zero/over-cap remains one
row with four null draw fields. Native1001 and transport1000 remain distinct.

Use one new temporary capture relation per client. Capture one subject call
with native ordinality and actual refusal diagnostics; setup and capture writes
stay outside its error boundary. Emit the complete result in a finished
statement. The parent retains the end-framed raw bytes and observes completed
writes/flush before sending a separate native assertion to that same session.
No second RPC reconstructs output. Missing end/blocked writes stop first.

The separate assertion emits a structured diagnostic frame on stderr from its
actual native SQLSTATE/full message. Accept a named fault only with the exact
P0001 message, expected complete raw vector, normal psql script exit3
and complete streams. Never accept contains-message, wrong suffix/code,42601,
timeout, signal, incomplete footprint or setup failure. Exit3/flush compatibility
must be established for the installed producer. Wrong-reason and
harmless/restoration sensitivity controls remain required before use.

## Bounds, storage and publication

Propose at most34 direct children:12 setup,18 RPC and4 finally operations,
without retries. This excludes daemon/backend/service processes. Scope the test
to280 seconds:250 main and30 reserved finally. Child ceilings are10 seconds
for metadata/DDL,30 archive,45 restore,20 fixture and20 per RPC client, always
limited by remaining aggregate budget. Exhausted cleanup actions become explicit
unknowns. No hard filesystem I/O bound or fit/performance result is claimed.

Each RPC stdout/stderr cap remains262144 bytes. Setup text caps131072 per stream;
the private schema archive caps32MiB and is never uploaded. Record observed and
retained byte counts/hashes, EOF/partial flags, actual wait status and bounded
post-abort drain. Record archive/artifact bytes, clone size and scratch space
when observed. These are not cluster/WAL quotas or Docker-daemon containment.
Existing CI sets no explicit memory/swap/CPU/tasks/disk/job-time quota and uses
networked services. Private no-TCP/resource holds remain unchanged.

Add only an always-attempted artifact step after live tests, before existing
always-stop. Pin upload-artifact to ea165f8d65b6e75b540449e92b4886f43607fa02;
retain14 days, refuse overwrite/missing files and exclude hidden files. Upload
only the fresh allowlisted publish subtree, at most32MiB, including safe failed
partials, receipts, variant text and hashes. Exclude schema archives, secrets,
configuration dumps and unrelated data. private_note is the frozen synthetic
string; artifacts may be public. Cancellation/upload loss is not acceptance.
Later ROOT download/audit is the durable evidence boundary. No operating
admission, fixture, SQL, consumer, runner, grant, epoch, CI action or commit is
created here; all other proof tiers remain held.
