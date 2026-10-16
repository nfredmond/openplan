# Executable 418 controller, blocked on remaining official sources

This packet implements a staged bootstrap controller and the complete 418-file
application migration batch. Its operating authorization has no dependency on an
unadmitted native harness manifest, source packet or private root. The parent
binds the corrected r2 harness after independent review. It does not run a database, Docker, SQL, network,
service, account, provider, browser, application build or full suite. No runtime
admission or source-completeness attestation ships with it. The parent owns
independent review, missing source capture, capacity admission and execution.

The owned paths are this new packet and
`/home/nathaniel/.local/state/openplan/pr330-418-bootstrap-20261016`.
The controller never writes the preceding preparation, native harness, parent
static-capture root, application package or another checkout. It performs no
cleanup or deletion. The shared compiler lock is the existing
`/home/nathaniel/.local/state/openplan/compiler-repair-checks-20261015.lock`.

## Source and role decisions

The clean assigned checkout starts at `0e8bdfd7ffe0bc3cb3339df684570c7413a92c14`.
Candidate `607ee0895a79457181eda1d2ebbda1de4f2a4d40` has application tree
`bed283ab0c937ead65378a2e9d26c177ceee6938`. Baseline
`b259d73e56d22d4935ef2789874cf69901786b33` has exactly 418 application migrations,
ending at `20261017000015`. Preparation verifies the complete path set, Git blobs,
bytes and SHA-256 values against the preceding TSV and local Git objects.

The 60 parent-captured sources establish the following sequence. Official
`migrate.sh` runs init scripts as `postgres`, then platform migrations as
`supabase_admin`. The initial Auth and Storage scripts create their actual
platform schemas and roles. `10000000000000_demote-postgres.sql` removes
`postgres` superuser status. Later sources revoke `supabase_admin` from
`authenticator`, revoke Auth/Storage administrator memberships from `postgres`,
and grant the intended platform privileges. The controller preserves this code;
it creates no substitute roles, auth functions, grants or platform histories.

The existing repository native migration runner explicitly uses
`SET LOCAL ROLE postgres` before application SQL. This controller follows that
boundary and requires `postgres` to be a non-superuser. It uses `supabase_admin`
for identity, inventory and deliberate new-cluster administration. Application
SQL and its successful history insert execute as `postgres` in one transaction.
The official history-table DDL remains a required cached source input.

The supplied 60 sources are a retained-container filesystem capture. Their
hashes bind that capture, not a fresh image. Every captured file must be compared
against the new stopped container before its first start. No protected container
is read by this controller.

## Remaining sources are an executable prerequisite

The captured Storage init script creates its schema and role. It does not create
`storage.buckets` or `storage.objects`. None of the 60 files defines `auth.jwt()`.
Application migration six needs the Storage tables. Starting the captured
bootstrap alone therefore cannot establish the required platform. The controller
refuses before its first runtime request unless a reviewed source profile seals
the complete official bootstrap path, its service migrations and history DDL.

The parent must supply these secret-free static ingredients:

1. The resolved `/usr/local/bin/docker-entrypoint.sh`, its symlink metadata, and
   the source that defines the default image's PGDATA/config behavior.
2. `/etc/migrations` source or proof that it resolves to the captured init tree.
   Include the optional `/etc/postgresql.schema.sql` template or recorded absence.
3. Image-default `/etc/postgresql/postgresql.conf`, `pg_hba.conf` templates and
   their include dependencies. Do not copy a running installation's configuration.
4. The cached official Auth and Storage service migration sets and their runner
   code, exact image/version bindings, execution order and history-recording
   semantics. Include the definitions missing from the PG bootstrap capture.
5. Cached CLI source for `supabase_migrations.schema_migrations` DDL and
   application migration role/history recording. The controller's repository
   role evidence does not replace this missing official runner reference.

The current implementation supports an official default-entrypoint construction
only when that reviewed entrypoint genuinely applies the complete platform.
`defaultEntrypointBootstrapsAll` is an evidence assertion, not a bypass switch.
If the missing sources show that separate Auth/Storage migration runners are
required, retain the refusal and amend the controller against those actual
sources. Do not mark that flag true to make preparation pass. This packet does
not invent the missing service runner.

## Pure preparation

From the assigned checkout, run each command separately:

```sh
python3 -B docs/reviews/2026-10-16-pr330-418-bootstrap/check_pure.py
python3 -B docs/reviews/2026-10-16-pr330-418-bootstrap/prepare.py
```

`check_pure.py` takes the shared compiler flock and sets a 1 GiB address-space
limit. It reads local Git/static sources and runs tiny local Python children to
test stream and exit custody. It opens no sockets and invokes no Docker, SQL or
service command. Each trial has its own retained directory and receipt.

`prepare.py` exclusively creates `inputs/`, copies only reviewed static inputs,
and emits all 418 exact SQL inputs plus transaction wrappers, an independent
version/projection preflight, platform/ownership inventory SQL and a manifest.
It refuses an existing `inputs/` directory. The parent must not overwrite a
failed preparation. Preserve its trial and review a new preparation revision.

The wrapper lexer recognizes top-level SQL statements while retaining quoted
strings, nested comments and dollar-quoted bodies. It removes a single paired
outer BEGIN/COMMIT from migrations that already supply one. It refuses other
top-level transaction commands, psql metacommands and concurrent index creation.
The exact original migration remains in the history statements array. It inserts
no installed version until the corresponding SQL succeeds. Native parsing and
transaction behavior remain unproved.

## Configure fresh private inputs after review

The parent supplies two fresh loopback ports and the synthetic actor UUID from
the native harness fixture. No existing database or helper environment is read.
Run `sh parent_recipe.sh configure PG_PORT REST_PORT ACTOR_UUID` from this packet.
This is local file preparation, not a runtime stage. It exclusively creates a
random 24-hex resource suffix, empty data directory, command plan, new database
and authenticator passwords, JWT secret and three signed local JWTs. Files use
0600 and directories use 0700. It prints hashes, never secret values.

`plan.json` binds every generated environment and credential file by hash. It
contains exact commands with private filenames, not secret values. Secrets have
a one-day JWT lifetime. If that lifetime expires, preserve the abandoned
preparation; do not silently rotate a partially executed controller.

The parent writes `captures/` containing only the missing official source
ingredients and `source-profile.json`, all private and without symlink ancestors.
The profile uses schema `openplan.418-official-bootstrap-source-profile.v1` and
the exact PG image pin. It contains these fields:

- `completeOfficialTree`, `authStorageIncluded`, `postSetupDemotesPostgres` and
  `defaultEntrypointBootstrapsAll`, each true only after source review.
- `applicationRole:"postgres"`, `inventoryRole:"supabase_admin"`,
  `pgData:"/var/lib/postgresql/data"`, `command:["postgres","-D","/etc/postgresql"]`
  and `entrypoint:["docker-entrypoint.sh"]`.
- `authVersion`, `storageVersion`, ordered `authVersions` and `storageVersions`
  taken from those official migration sets, with their original value types.
- `files`, a map from relative capture filename to SHA-256. It includes all
  original 60 paths and `official-history.sql`, the reviewed official empty
  history-table DDL. No installed history rows may be included.
- `runnerEvidence`, `historyEvidence` and `entrypointEvidence`, each naming an
  actual sealed file in that map; `historyDdlFile:"official-history.sql"`.
- `imageFiles`, a subset map from capture filename to original absolute image
  path. It includes every original 60-file source and the actual entrypoint/config
  dependencies. Only image-resident sources belong in this comparison map.
- `imageModes`, the original integer permission modes for exactly those image
  files. Each of the original 60 modes must match the parent's capture binding.

## One parent-admitted stage per invocation

No command queues the mutator stages. The finite ordered application batch is
the sole multi-migration stage. The parent reviews each returned receipt and
publishes a fresh admission before the next invocation.

1. `network-create` creates an internal network with a unique owned label.
2. `postgres-create` uses `docker create --pull=never` with the pinned PG image,
   1 GiB memory, equal memory-swap, CPU 0.5, PID limit 128, unique bind data
   directory and `127.0.0.1` listener. It durably records the full returned ID and
   compares static source bytes from that new stopped container. It never starts it.
3. `postgres-start` validates ID, image, caps, mount, command, network and listener,
   then starts only that ID. It retains startup streams and logs. It makes no
   readiness claim and does not poll or retry.
4. `platform-check` makes one native read on the new bootstrap `postgres` DB.
   It checks PG 17.6, official role posture, Auth/Storage migration version sets,
   zero preexisting actors/buckets/objects and no application projects table.
   It records native DB/OID, system identifier and template1 OID.
5. `database-create` copies only that new data-free official bootstrap DB within
   the same new cluster into the uniquely named application DB, owned by postgres.
   It never copies a retained 417/419 database. The native system identifier must
   remain equal and protected OIDs refuse.
6. `application-migrations` creates only the official empty history structure,
   asserts zero application history, then executes all 418 ordered migrations.
   Each SQL input, stream, exit, actual history row and receipt is durable before
   the next migration. Any failure or lost acknowledgement ends the stage.
7. `baseline-check` executes the bootstrap's exact version-set/projection
   preflight and inventories full ownership. Context must be absent; every other
   projected field must exist. It seals actual history and platform posture.
8. `credentials` changes only the preexisting authenticator password in the new
   cluster to its newly generated value. It changes no role attributes or grants.
9. `postgrest-create` creates the pinned 14.15 helper with 512 MiB memory, equal
   memory-swap, CPU 0.5, pool two, PID limit 128 and its separate loopback port.
   Its database role is the official authenticator. The connection applies
   work_mem 16MB, statement timeout 10s and lock timeout 3s. Options spaces use
   `%20`, never `+`.
10. `postgrest-start` validates and starts only its returned full ID.
11. `handoff` attests the PostgREST binary version, rereads native 418 and complete
    ownership/platform state, and emits generic sealed receipts for parent binding.

For each stage use `sh parent_recipe.sh run STAGE ADMISSION_SHA256`.
`admission.json` has schema `openplan.418-bootstrap-admission.v1`,
`parentAuthorized:true`, one `stage`, a future `expiresEpoch` no more than 30
minutes away, `manifestSha256`, `planSha256`, `sourceProfileSha256`,
`independentReviewCommit` (full 40-hex), source/app/baseline bindings and a fresh
64-hex `nonce`. It binds `expectedPriorReceiptSha256`, zeroes for the first stage,
then the last exact accepted receipt. Every prior admission, journal, stream,
SQL input and receipt is rehashed before advancing. The source profile cannot
change during the stage chain.

The admission's `capacity` exactly equals the dictionary in `common.py`.
`runnerBoundary` is `{"memoryBytes":1073741824,"swapBytes":0}`. The parent must
enforce and attest that runner boundary externally. Python's address-space limit
does not establish a no-swap cgroup. Docker equal memory/memory-swap means zero
additional swap allowance for the two containers.

The admission also contains `targetExclusionsReviewed:true`, all six
`excludedOids`, `excludedContainerIds` containing the full protected cluster ID,
and `excludedServices` exactly `source417,native419,hosted,demo,old215,V6,frozenf0`
in that order. `freshInventorySha256` binds a 0600 `fresh-inventory.json` with
the same exclusions, exact plan `target`, `capacityAdmitted:true` and `atEpoch`
within 120 seconds. Before each create, that inventory additionally lists the
new name in `absentNames` and its port in `absentLoopbackPorts` when applicable.
No protected source is queried to manufacture that receipt.

The protected cluster is
`a4181e334bb0da63e213aaea5966d163e24faab58ddb3e6122665b3c41042cce`.
Protected OIDs are 6056500, 6072103, 6087679, 6118831, 6150036 and 6181197.

## Failure custody and native harness handoff

Each runtime stage exclusively creates its output directory. Before any request,
the controller fsyncs intent and a secret-free exact argv file. It captures its
new client PID, fsyncs streamed stdout/stderr chunks, records exits and hashes,
and records full returned resource IDs before any start. A timeout kills only
that newly owned client process group. Its external request may already have
succeeded. There is no replay, queued next mutator, cleanup or automatic recovery.
The parent reconciles a lost acknowledgement against the owned target.

The `handoff/` files provide the original native harness's requested filenames
and canonical hash shapes: connection, exact-target pgpass, bootstrap receipt, static-source
receipt and canonical roles/memberships/extensions/relations inventory. A separate
complete inventory covers schemas, database owner, relations of every kind,
functions and their owners/ACLs/security-definer state, extensions, Auth/Storage
history and platform role posture. The receipt binds the entire stage chain and
418 individual execution receipts. Parent review remains false in the generated
admission fragment. Compatibility with the corrected r2 harness remains unproved.
The parent reviews the real result and corrected r2 contract, then binds these
generic seals and issues that harness's separate fresh admission. The bootstrap
does not import or operate either harness and writes neither private harness root.

## Evidence limits

Pure checks test source preparation, expected input refusals and local instrument
behavior. They do not test native SQL parsing/execution, transaction semantics,
Docker flags, image startup, platform versions, role ownership, password login,
JWT verification, PostgREST transport, module imports or artifacts. The controller
cannot establish that the current 60-file capture is complete. The remaining
source profile is intentionally absent. Real Auth/session and Storage services,
browser/390px/PDF, protected-target current state, hosted operation, recovery,
scientific accuracy and human acceptance remain outside this preparation.
