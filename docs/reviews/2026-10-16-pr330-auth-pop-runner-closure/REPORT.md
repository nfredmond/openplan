# Auth's pinned Pop runner source is recovered

October 16, 2026. This packet continues source collection from
`b83123e2e565a479ea5c2e51e18d095f19ad1b41`. It is not independent review.
The remaining Pop v6.1.1 renderer, order, history and transaction source is now
bound to immutable upstream source and both official Auth module checksums.
The selected PG initialization plus successful Auth migrations implies 77 history
versions. That is a conditional source expectation, not observed installed state.
No controller, source profile, completeness flag or admission changes here.

## Scope and custody stay separate from execution

ROOT's instruction answers the earlier asynchronous scope question. It expands
ROOT's previous repository boundary to the exact Gobuffalo Pop dependency and
Go proxy module endpoints. Nathaniel need not decide a routine engineering scope
question already answered by ROOT. No further dependency repository is fetched.

The assigned tree starts clean at b83123e2. The live thread inventory identifies
this thread as the source-collection lane. No fetch or branch integration is
needed. New writes belong only to this report directory and private
`/home/nathaniel/.local/state/openplan/pr330-auth-pop-runner-closure-20261016`.
AGENTS.md, planner-writing, prove-it and Supabase guidance apply. Existing sources,
failed trials, first reports and private histories remain untouched. Preservation
evidence compares 3,360 files and 792 other entries across six preceding roots.

GETs use no token or account session. The collector allows only the specified
Pop repository and exact proxy v6.1.1 endpoints. Each response stays below 2 MiB;
the aggregate bound is 20 MiB. Socket timeouts are 20 seconds. The final collector
also arms a 20-second wall alarm, with a fake blocking-response control. Earlier
GETs use socket and between-read deadline checks; their measured durations remain
below one second each. All 35 successful GETs total 580,861 bytes. The archive is
289,142 bytes and remains in memory only. No source archive stays on disk.

Source collection waits for the shared compiler flock and runs serially in the
owned `openplan-auth-pop-source-20261016` cgroup. Its limits are memory 1 GiB,
swap zero and CPU `50000 100000`. Final measurements are in evidence.json. Pure
inventory and source-reading work proceeds while ROOT holds the flock. Final
private artifacts use directory mode 0700 and file mode 0600. New temporary
metadata files created with mode 0664 inside the private root are recorded and
corrected; no preceding artifact's mode changes.

## The module identity matches Auth's declared dependency

The annotated v6.1.1 tag object is
`71505e87de051f45b7097ee8b0f6127d6686d441`. It points to commit
`fbb24cf549d29625b23e88c4d7f4a4ab0e95e44d`, whose tree is
`cd854f1c2285e52807cc231d248a88298b8ff382`. GitHub reports the annotated tag
signature verified. The commit itself is unsigned. The proxy's immutable-version
metadata names the same commit. This packet reconstructs all 42 Git tree objects
from the recursive tree metadata and matches the root digest. Every selected raw
file matches its Git blob and the corresponding checksummed module entry.
[Official tag object](https://api.github.com/repos/gobuffalo/pop/git/tags/71505e87de051f45b7097ee8b0f6127d6686d441),
[official commit](https://github.com/gobuffalo/pop/commit/fbb24cf549d29625b23e88c4d7f4a4ab0e95e44d),
[proxy metadata](https://proxy.golang.org/github.com/gobuffalo/pop/v6/@v/v6.1.1.info).

The in-memory module archive contains 274 files totaling 596,133 uncompressed
bytes. Sorted filename/content SHA-256 records reproduce the module h1 checksum.
The single go.mod record also reproduces its h1 checksum. Both equal official
Auth commit `5acfdea63bc033b79cfb0ebb08a1d4696d942aac` go.sum:

| Input | Exact checksum |
| --- | --- |
| Pop v6.1.1 module | `h1:eUDBaZcb0gYrmFnKwpuTEUA7t5ZHqNfvS4POqJYXDZY=` |
| Pop v6.1.1 go.mod | `h1:1n7jAmI1i7fxuXPZjZb0VBPQDbksRtCoFnrDV5IsvaI=` |
| Proxy archive SHA-256 | `9a8fc91ff3947e5a1ba4e2aa89765584528bd8bf0dd7068783ad53f5db905363` |

The previously inspected Auth binary declares the same module checksum. Its
missing VCS metadata and unrecovered embed.FS mapping remain limits. Dependency
integrity does not prove that binary's build provenance or runtime equivalence.
[Auth go.sum](https://github.com/supabase/auth/blob/5acfdea63bc033b79cfb0ebb08a1d4696d942aac/go.sum),
[Pop go.mod](https://github.com/gobuffalo/pop/blob/fbb24cf549d29625b23e88c4d7f4a4ab0e95e44d/go.mod).

The private packet retains 27 selected Pop source files, 132,545 bytes. They cover
MigrationBox/content/parser/order, history/model, transaction/store/connection,
Postgres dialect, raw execution/query construction, module declarations and three
focused upstream source tests. Those upstream tests are read, not executed.
[source-integrity.json](source-integrity.json) lists exact immutable links,
Git blobs and independent SHA-256 hashes.

## The renderer uses ConnectionDetails and standard Go functions

Auth's explicit migration command passes its embedded filesystem to
NewMigrationBox. The box walks files, parses their basenames and gives each
migration a reader-backed runner. It calls MigrationContent with template use
true. The input object is `*pop.ConnectionDetails`, returned by the dialect's
Details method. Its Options map contains Namespace and migration_table_name.
Namespace defaults to auth in Auth configuration. It does not set a session's
search path. [Auth command](https://github.com/supabase/auth/blob/5acfdea63bc033b79cfb0ebb08a1d4696d942aac/cmd/migrate_cmd.go),
[MigrationBox](https://github.com/gobuffalo/pop/blob/fbb24cf549d29625b23e88c4d7f4a4ab0e95e44d/migration_box.go),
[Postgres Details](https://github.com/gobuffalo/pop/blob/fbb24cf549d29625b23e88c4d7f4a4ab0e95e44d/dialect_postgresql.go).

MigrationContent uses standard text/template, parses a template named migration,
and executes it with that object. It does not call Funcs or install a custom
GoFuncs map. The selected SQL inputs need the standard index function. All 70
files contain only Namespace index actions: 287 occurrences, with two whitespace
forms. The private finite renderer substitutes exactly those actions with auth
and refuses any remaining template delimiter. It emits 70 files totaling 50,676
bytes with individual hashes in auth-inputs.json. This is a source-derived finite
substitution, not execution of Go's renderer. Fizz translation is conditional on
migration type fizz; all selected Auth inputs are sql.
[Renderer](https://github.com/gobuffalo/pop/blob/fbb24cf549d29625b23e88c4d7f4a4ab0e95e44d/migration_content.go).

Template parse failure panics through template.Must. Template execution failure
returns an error. A read failure returns empty content with nil error in this
version; the box treats empty content as success. A successful empty runner can
therefore reach history insertion. A later custom runner should refuse unreadable
or unexpectedly empty inputs and declare that stricter behavior explicitly.
[Content error handling](https://github.com/gobuffalo/pop/blob/fbb24cf549d29625b23e88c4d7f4a4ab0e95e44d/migration_content.go).

## Versions remain strings, including 00

ParseMigrationFilename takes the digit group unchanged. It does not parse an
integer or strip leading zeros. Missing dialect means all; supported dialect
suffixes are canonicalized. The box ignores nonmatching names and unsupported
dialects, while other parse errors stop discovery. Up ordering compares version
strings ascending. At an equal version, a dialect-specific file precedes all.
The current Auth set has 70 distinct versions, 69 all-dialect files and one
postgres-specific file, with no excluded or tied version.
[Filename parser](https://github.com/gobuffalo/pop/blob/fbb24cf549d29625b23e88c4d7f4a4ab0e95e44d/match.go),
[ordering](https://github.com/gobuffalo/pop/blob/fbb24cf549d29625b23e88c4d7f4a4ab0e95e44d/migration_info.go).

UpTo(0) filters compatible files, sorts them, then checks each exact version in
history. Existing versions are skipped individually. There is no maximum-version
shortcut, checksum check or deletion of unrelated history versions. Zero means
all pending migrations, not stop at version zero. Each successful runner inserts
its original version string. The source does not add advisory locking around
this loop; Postgres inherits commonDialect.Lock, which calls its function.
Exclusive stage ownership remains a parent responsibility.
[UpTo](https://github.com/gobuffalo/pop/blob/fbb24cf549d29625b23e88c4d7f4a4ab0e95e44d/migrator.go),
[Postgres common lock](https://github.com/gobuffalo/pop/blob/fbb24cf549d29625b23e88c4d7f4a4ab0e95e44d/dialect_common.go).

## The intended installed history has 77 conditional versions

Auth selects the unqualified table name schema_migrations. Pop returns the
configured name unchanged; Namespace does not qualify it. The cached PG static
initialization creates auth.schema_migrations with version varchar(255), NOT NULL,
and primary key schema_migrations_pkey. It sets supabase_auth_admin's search_path
to auth and makes that role the table owner. That same static SQL inserts seven
legacy version strings. These are source literals, not copied database rows.
[History name](https://github.com/gobuffalo/pop/blob/fbb24cf549d29625b23e88c4d7f4a4ab0e95e44d/connection_details.go),
[cached PG provenance](../2026-10-16-pr330-418-official-static-source-completion/source-manifest.json).

The source-derived installed set is the union of those seven strings and the 70
unique file versions. They do not overlap. On successful execution over that
fresh initialized PG state, all 70 files are pending and 77 versions remain.
The initial migration records `00`, not `0`. auth-inputs.json contains the exact
ordered files and complete expected set, plus original and rendered hashes.
Private auth-existing-history-ddl.sql contains only the extracted PG source DDL,
with SHA-256 `19215f5174378bdbce3ec9e73ee50cdc0bd87697c559f4e6c4a3be1c0700c320`.
It contains no history insert or claim of installed state.

Later source migration 20240612123726 enables RLS on auth.schema_migrations
and grants postgres SELECT with grant option. The extracted initial table DDL
is not a complete description of those later access changes. Migration
20220531120530 defines auth.jwt as a stable SQL function returning jsonb, using
the nonempty request.jwt.claim setting before request.jwt.claims. The rendered
inputs preserve these original function and grant statements. Their successful
installation and role behavior remain unobserved.
[History access migration](https://github.com/supabase/auth/blob/5acfdea63bc033b79cfb0ebb08a1d4696d942aac/migrations/20240612123726_enable_rls_update_grants.up.sql),
[auth.jwt source](https://github.com/supabase/auth/blob/5acfdea63bc033b79cfb0ebb08a1d4696d942aac/migrations/20220531120530_add_auth_jwt_function.up.sql).

CreateSchemaMigrations first opens the connection and executes select against
the resolved history table. Success returns immediately. Any select error takes
a fallback path that uses a Fizz table model: version string size 14, primary key,
and a unique version index. That fallback is not the PG image's varchar(255)
DDL. The exact emitted fallback SQL depends on Fizz v1.14.4 and is not collected
or invented here. The bounded custom bootstrap should require the initialized
PG table and fail if it is absent or resolves elsewhere. If the parent chooses
the missing-table fallback, exact Fizz translator source becomes a new factual
prerequisite before that scope expands.
[History initialization](https://github.com/gobuffalo/pop/blob/fbb24cf549d29625b23e88c4d7f4a4ab0e95e44d/migrator.go),
[Fallback model](https://github.com/gobuffalo/pop/blob/fbb24cf549d29625b23e88c4d7f4a4ab0e95e44d/schema_migrations.go).

## SQL and history share each migration's requested transaction

MigrationBox sends the complete rendered content to RawQuery.Exec. Query.ToSQL
and sqlBuilder pass raw SQL through dialect translation. Postgres calls
sqlx.Rebind for question-mark parameters. None of these 70 source files contains
a question mark or an IN(?) expression. No statement splitter runs in this Pop
path. The insert follows the successful runner through tx.Store.Exec. History
contains only version, without a name, SQL array or hash.
[Box runner](https://github.com/gobuffalo/pop/blob/fbb24cf549d29625b23e88c4d7f4a4ab0e95e44d/migration_box.go),
[SQL construction](https://github.com/gobuffalo/pop/blob/fbb24cf549d29625b23e88c4d7f4a4ab0e95e44d/sql_builder.go),
[raw execution](https://github.com/gobuffalo/pop/blob/fbb24cf549d29625b23e88c4d7f4a4ab0e95e44d/executors.go).

For each pending file, UpTo invokes Connection.Transaction around both operations.
NewTransaction creates a Tx via BeginTxx and wraps that same transaction as the
connection store. It requests commit after nil error and rollback after an inner
error. Panic handling attempts rollback then re-panics. Commit/rollback errors
return as database errors; rollback errors can replace the original inner error.
UpTo stops before incrementing applied or starting the next file when an error
returns. Earlier committed files remain committed. No automatic retry appears
in this path. These calls establish source intent, not successful SQL atomicity
or recovery under lost acknowledgement.
[Transaction](https://github.com/gobuffalo/pop/blob/fbb24cf549d29625b23e88c4d7f4a4ab0e95e44d/connection.go),
[Tx construction](https://github.com/gobuffalo/pop/blob/fbb24cf549d29625b23e88c4d7f4a4ab0e95e44d/tx.go),
[store forwarding](https://github.com/gobuffalo/pop/blob/fbb24cf549d29625b23e88c4d7f4a4ab0e95e44d/store.go).

The driver boundary remains Go database/sql, sqlx v1.3.5 and Auth-selected pgx/v4
v4.18.2. Their runtime behavior is not audited or executed. No extra dependency
source is necessary to derive this finite SQL set and existing-history contract.
No claim covers their full implementations, network behavior or native rollback.
Auth leaves Pop's Pool at zero in its migration command. The configured
GOTRUE_DB_MAX_POOL_SIZE is not copied to that object, so it is not a demonstrated
bound on migration connections. The later custom runner needs its own explicit
connection and process limits. [Auth connection construction](https://github.com/supabase/auth/blob/5acfdea63bc033b79cfb0ebb08a1d4696d942aac/cmd/migrate_cmd.go).

## Controls support collection, not native acceptance

The final pure controls report three harmless survivors and 25 named failures,
with restoration after each. A separate actual alarm-wiring control reports a
harmless survivor and a disabled-alarm failure against a fake blocking reader.
The initial collector controls retain one survivor and seven named failures.
Five derivation controls detect a wrong Namespace, zero normalization, numeric
ordering and dropped legacy versions, with a harmless survivor and restoration.
Custody controls detect changed fixture bytes and modes and restore both.
[Derivation controls](behavior-controls.json), [custody](preservation-final.json).
Two failed control-development trials remain private. One used an invalid ZIP
for a size probe; the next did not classify a downstream AttributeError after a
refusal guard was removed. The corrected harness reports loss of the named
refusal separately from accepting an invalid input. No guard is weakened.
[Final controls](controls-final.json), [alarm controls](deadline-controls.json).

These Python controls do not run Go templates, SQL, a database, a service or the
cached binaries. They do not establish build parity, role/ownership correctness,
Auth sessions, Storage objects, startup, kernel, transport, recovery, human or
native operating acceptance. The previous CLI whole-file-versus-split history
difference remains explicit in AMENDMENT.md. The f824 controller stays unchanged.
ROOT owns its later custom runner amendment and independent review/admission.
