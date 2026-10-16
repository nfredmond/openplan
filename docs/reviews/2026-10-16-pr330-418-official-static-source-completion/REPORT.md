# Cached platform sources recovered, construction remains blocked

October 16, 2026. This packet recovers 321 static source files from three cached
images. It establishes fresh image-byte parity for the parent's 60 PG files.
It does not complete the controller's official-source prerequisite. Exact Auth
runner source and official CLI history/runner source remain unavailable within
the bounded local search. The parent must amend and independently review the
controller before any admission. No source-profile truth flags are supplied.

## Checkout and custody

The assigned checkout starts clean at
`05dd3e8da4a4572437f06e771b0a2477873e681f`, branch
`t3/pr330-official-static-source-completion`. The requested commit already exists
locally. An ancestor check permits a local fast-forward to exactly
`f8249237a718220cea9fcb3da0cd92de4f886583`. No fetch occurs. Edits belong solely
to this review directory and the new private root
`/home/nathaniel/.local/state/openplan/pr330-418-official-static-source-completion-20261016`.
Other checkouts, the parent's controller, connector/installer work, usage-limit
work, native retry work, canonical unrelated files and protected proof stay intact.

I read AGENTS.md, planner-writing, prove-it, both relevant Supabase skills, the
complete bootstrap REPORT.md and README.md, preceding private inventory/bindings,
and parent preparation recipe/prerequisites/static identity. Memory supplies the
preparation-only custody boundary. Current cached bytes supply the source findings.
This assigned lane does not select a new product direction or run application checks.

The only Docker operations are image listing, field-whitelisted image inspection
and streaming `docker image save` by immutable ID. No container is inspected,
created, started, copied, exported or modified. No image is pulled or built.
No installation configuration, runtime environment, credential, row, private
installed history, database, SQL, network service or provider is accessed.
The existing local Docker socket supplies the explicitly authorized image reads.

`collect.py` takes the shared compiler flock. Its parser and Docker client run
serially in a newly owned delegated cgroup, with `memory.max=1073741824` and
`memory.swap.max=0`. The final observed cumulative peak is 137,814,016 bytes;
memory events show no max event or OOM. The Docker daemon remains outside that
cgroup. This evidence does not claim a daemon memory limit. The owned cgroup
has no remaining processes after collection. No service or systemd unit starts.

The collector retains no image tar archive. It hashes compressed blobs, hashes
their decompressed layers against config diffIDs, binds image identity through
the OCI manifest/config graph, and applies manifest layer order. Whiteouts remove
lower entries before same-layer additions. Opaque directories and image symlinks
have explicit controls. Files are written as ordinary private files, never by
tar extraction or by recreating archive links. Raw image config, environment and
build history are not saved. Config retention whitelists PGDATA, PATH, PG version
keys and official source/revision/version labels.

## Recovered sources

| Component | Cached tag | Immutable cached image ID | Source files |
| --- | --- | --- | ---: |
| PG | `public.ecr.aws/supabase/postgres:17.6.1.156` | `sha256:ca7871b587ca2c401ac0f325df6249c9aa0d25647ded34631158efc51176767f` | 84 |
| Auth | `public.ecr.aws/supabase/gotrue:v2.192.0` | `sha256:b252efb680be37d4a8bf77c210cf0439c19b63a4b51929233a65dd101d25bdab` | 70 |
| Storage | `public.ecr.aws/supabase/storage-api:v1.62.5` | `sha256:1dbe962d9862ef12e20357f9d7ba5431989c1daf4a556d6cb20ee4efd1c57320` | 167 |

These are locally cached official-namespace identities. No registry request or
signature verification occurs. Tags alone do not establish upstream authenticity.
The digest graph establishes which cached bytes were read. Auth and Storage are
available sourced candidates, not observed versions of any protected installation.
The Storage package's internal version is `1.11.2`; its migration dependency is
`postgres-migrations` `5.3.0`. Neither package version replaces the image pin.

`source-manifest.json` lists every retained source path, hash, byte count,
original mode and layer. It includes layer digests, final capture hashes and
image-default metadata. Final private source locations are `pg-06/sources/`,
`auth-03/sources/` and `storage-04/sources/`. All 321 files are independently
rehashed after capture. All private directories are 0700 and files are 0600.

### PG defaults and startup are sourced

The entrypoint `/usr/local/bin/docker-entrypoint.sh` is a regular 0755 file,
not a symlink. Its SHA-256 is
`1a6ff568c79cb847cffc4172b22a1f501cef05001b0b09751f48323683fb64a2`.
The image's PGDATA is `/var/lib/postgresql/data`. Its image directory exists
and the final layer inventory has no descendants there. No data bytes are read.
The image command is `postgres -D /etc/postgresql`. The default config points
data_directory to PGDATA and selects `/etc/postgresql/pg_hba.conf` and
`/etc/postgresql/pg_ident.conf`.

Active includes are `/etc/postgresql/logging.conf`,
`/etc/postgresql-custom/wal-g.conf`, `read-replica.conf`, `supautils.conf`, and
the five `.conf` files in `/etc/postgresql-custom/conf.d`. All are captured.
The captured supautils configuration also names its captured extension-custom
SQL script directory. Commented include examples are not active dependencies.
No running installation config or TLS private key is copied.

The complete resolved layer tree has neither `/etc/migrations` nor
`/etc/postgresql.schema.sql`. This is image absence, not an inaccessible host
file. `migrate.sh` derives its directory from its own path. The default entrypoint
dispatches `/docker-entrypoint-initdb.d/*`; `migrate.sh` is executable there,
and its `init-scripts/` and `migrations/` siblings supply the actual sources.
Do not invent an `/etc/migrations` link or a post-init password template.

The source entrypoint's default database user is postgres when unset. The parent
controller explicitly configures `POSTGRES_USER=supabase_admin`. Preserve that
reviewed choice: `migrate.sh` connects as supabase_admin, creates the initial
postgres role when missing, runs init SQL as postgres, then platform SQL as
supabase_admin. Its optional post-init file does not exist in this image.
The migration runner source hashes to
`eb6a57848a73dfbc3b8e40edbadcc7a933f1099ac62cef8c138a18115655b745`.

Every one of the parent's 60 retained-container paths matches this fresh cached
image in bytes, length and mode. This establishes static parity with the pinned
image. It does not establish image startup or a stopped/new container's runtime
mounts. The parent's original retained-container provenance remains unchanged.

### Auth SQL is recovered; its runner is missing

The image supplies 70 `.up.sql` files in `/usr/local/etc/auth/migrations`.
Their names run from `00_init_auth_schema.up.sql` through
`20260625000000_add_custom_claims_allowlist.up.sql`. This is a filename inventory,
not an assertion about the runner's applied version set or execution order.
The SQL uses Go templates such as the Namespace option. Raw psql execution is
not an equivalent runner.

`20220531120530_add_auth_jwt_function.up.sql` defines the missing jwt function.
It returns JSONB from the singular or plural request JWT claim settings. The PG
image's earlier auth init source creates uid/role/email helpers and seven
historical bootstrap-version literals, but no jwt function. These literals come
from official static SQL, not installed history rows. Auth SQL also defines the
varchar version history table and later history-table RLS/grants.

The image contains `/usr/local/bin/auth` and a gotrue symlink to that binary.
The default command is `auth`; the executable is 50,969,580 bytes. Only its
metadata is retained. No Go runner source is found in the captured source paths.
The SQL alone cannot establish command-line migrate behavior, template options,
sort order, transaction boundaries, version normalization, history insertion or
failure handling. No Auth binary or service is executed.

### Storage runner, order, history and tables are recovered

The image supplies 60 tenant SQL files plus compiled JavaScript, matching
TypeScript source maps, configuration source and its actual migration library.
`dist/scripts/migrate-call.js` invokes `runMigrationsOnTenant` with the configured
DATABASE_URL and freeze value. The normal server startup also invokes this
runner, then starts other services. Starting that server would exceed this task.

The captured `postgres-migrations` loader is executed only as a pure filesystem
reader. It prepends its own `0_create-migrations-table.sql`, parses integer IDs,
sorts numerically and requires consecutive IDs. `storage-order.json` records all
61 resulting entries and original SHA-1 hashes. In particular, the filename
`00010-search-files-search-function.sql` is ID 10, not the second migration.
Each SHA-1 covers filename plus SQL. Public SHA-256 source bindings independently
cover the exact bytes. No SQL is executed by this loader.

The runner selects storage history through the storage-first search path and
uses `storage.migrations`. History has integer id, unique name, SHA-1 hash and
execution time. The library executes SQL, inserts its actual history row, then
commits, with rollback on failure when transactions are enabled. A source marker
can disable transactions. The Storage wrapper replaces migrations marked ignore
with a no-op before handing them to the library, which also changes the SQL
presented to the transaction-marker check. Preserve the wrapper and library
together. A hand-written loop over all SQL files would differ.

`0002-storage-schema.sql` defines storage.buckets and storage.objects, indexes,
foreign key and initial RLS. Subsequent files alter those objects and grants.
The runner's connection role comes from DATABASE_URL; it does not force postgres
or elevate itself. PG's static init source creates supabase_storage_admin.
The source default for DB_INSTALL_ROLES is false. DB_SUPER_USER defaults to
postgres, and DB_ALLOW_MIGRATION_REFRESH defaults to enabled unless explicitly
false. These are review inputs, not authorization to create roles or rewrite
existing history. The proposed new fixture must use fresh configuration, preserve
the official role boundary, and refuse preexisting migration history.

## CLI source and construction limits remain explicit

A bounded directory search checks local code/cache locations, the installed npm
Supabase wrapper, standard Go-module locations and temporary source-directory
names. It finds no cached official CLI migration source tree. The installed npm
package reports 2.111.0 but contains a native-binary launcher, not the migration
implementation. Its version does not identify the separately installed Go binary.

Read-only static inspection of that Go binary reports module `(devel)`, source
revision `6d4c19870ed213ba7f682f117d0345c8a40bfa94`, and
`vcs.modified=true`. `cli-limit.json` records its exact binary hash and these
whitelisted facts. SQL literal observations stay private. They do not establish
official source provenance, source boundaries, DDL order or the runner role.
No official-history.sql is manufactured from them. No CLI binary is executed.
This is a bounded-search result, not proof that no source exists anywhere on disk.

The supported construction boundary is therefore PG initialization followed by
separately sourced Auth and Storage runners before the platform check and
application database copy. PG's default entrypoint does not migrate the two
services completely. `AMENDMENT.md` specifies the available source-backed
changes and the remaining unavailable inputs. The existing controller must
continue refusing its incomplete default-entrypoint source profile.

## Controls and failed trials remain reviewable

`controls.json` contains 42 synthetic parser/instrument observations, including
one harmless survivor and 17 named behavior failures. `loader-controls.json`
separately records the actual cached loader rejecting a missing numeric ID,
with a harmless SQL comment survivor and exact fixture restoration. A harmless
comment survives. Removing whiteout handling, opaque-directory handling,
symlink resolution or the row-file allowlist triggers the stated assertion.
Disabling digest/identity checks removes their named refusals. Faulty image
bindings, absent layers, ambiguous platforms, path traversal, escaping/cyclic
links, truncated streams and bounded source inputs are rejected. An owned
receipt refuses overwrite; a tampered owned stream changes hash and exact bytes
are restored. The cgroup predicate is extracted from the actual source and
tested against private faulty values, then restored. Original collector source
bytes remain unchanged. These controls do not execute Docker or simulate a DB.

Early development failures are retained or documented in evidence.json. An
unclosed parenthesis and unsupported Path.open argument fail before any stream.
The first stream encounters a small gzip layer; the collector is corrected to
hash both compressed blobs and decompressed layers. The next stream exposes
this Docker installation's manifest-based image ID; the collector is corrected
to bind the OCI graph rather than assuming image ID equals config digest.
A synthetic missing-layer fault exposes an unlabelled KeyError; the check moves
before manifest dereference and the named refusal then occurs. Final review also
finds that an unselected regular file can replace a selected directory ancestor.
The collector retains all member metadata, removes those lower descendants, and
a targeted behavior mutation exposes the former defect. Final captures use that
corrected collector; earlier captures stay preserved. Failed output
directories are preserved. No external operation is retried after a lost ACK.

An intermediate shell redirection creates a control-output copy at 0664 inside
the 0700 private root. The first final seal also catches a metadata-only audit
receipt at 0664, written after the earlier mode audit. Both original modes and
content hashes are recorded, then corrected to 0600. The failed seal is retained
in final-seal-mode-correction.json. Final recursive inspection reports no mode
mismatch. Neither file contains secrets.

The parser controls cannot prove registry authenticity, daemon memory limits,
image startup, PostgreSQL behavior, Go-template rendering, service migrations,
history insertion, privilege posture, application compatibility or recovery.
Member-count controls use a scaled threshold. Native operating acceptance,
PostgREST transport, corrected harness imports, artifacts, real Auth/session and
Storage behavior, browser/390px/PDF, hosted changes and human acceptance remain
unproved. No controller amendment, admission, full test suite, build, push, PR,
release or nested delegation occurs.
