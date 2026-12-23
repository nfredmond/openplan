# Locked service migrations define a larger footprint than GIS

The reviewed platform tuple is source only. Image/source association, actual
roles and installation outcomes remain unknown. This review uses locked
versions, not the earlier develop or service-HEAD bodies.

## PostgreSQL image activation

The17.6.1.156 tag resolves to postgres commit
`08e429fba4ef930c20b9f8743818d635571d157c`. Its Nix configuration selects17.6,
not17.11. The full package includes PostGIS. Dockerfile17 copies the Nix store,
profile, PostgreSQL configuration, Supautils configuration, custom extension
scripts and platform SQL. It inserts the PgBouncer producer before the four
init SQL files and statistics extension setup before52 follow-ups. The driver
runs init as `postgres`, follow-ups as `supabase_admin`, then an optional
post-init file. It suppresses only its final statistics-reset failure.

The52 follow-ups are byte-identical to corresponding previously read sources,
as independently joined to the locked tree's Git blobs. The later develop
cron-trigger and PostgREST-watch follow-ups are absent from this locked set.
No final-role inference imports them. Compiled extension versions, includes,
custom hooks, image entrypoint and executable/library contents remain a
source-to-artifact gap. Source Nix declarations do not establish installed
PostGIS namespace or function signatures.

Initial API role/default-ACL state changes through those follow-ups. API roles
become INHERIT; authenticator loses supabase_admin membership; postgres is
demoted but source intends BYPASSRLS. Auth/Storage administrator memberships
and schema CREATE are later revoked from postgres. Conditional Storage object
grants may run before service tables exist; later Storage migrations also
grant those privileges. Supautils policy/trigger permission configuration is
part of the authentic platform, not a reason to add blanket fixture grants.

## Auth2.194.0 migration-only path

At `0e779f25db420b3b77ec8cafaf01d3881bc98fbc`, `main.go` embeds
`migrations/*` and assigns that filesystem to the migration command. Dockerfile
builds the Auth binary and provides a `gotrue` alias. The migration subcommand
loads global configuration, opens Pop with namespace default `auth` and history
table `schema_migrations`, creates an embedded migration box and calls `UpTo(0)`.
The root command without the subcommand also starts the server. That root path
is excluded from a migration-only design.

All70 SQL bodies are read, totaling58,709 bytes. The source creates or changes
users, refresh tokens, identities, sessions, MFA, SSO/SAML, flow state, one-time
tokens, OAuth and WebAuthn objects. It drops the obsolete SSO sessions table.
The resulting declared table-name set has23 members including history. This
is a source inventory, not a native catalogue count. Types, indexes, FKs,
generated columns, defaults and constraints participate in that footprint.

The initial platform Auth source seeds seven history identifiers. The locked
service set includes those identifiers and later migrations. The intended
history after full migration contains70 identifiers, subject to the actual
embedded box and database state. Native admission must audit exact identifiers,
not infer acceptance from a count or last version. Existing user/identity/OAuth
backfills are conditional writes. On an actually empty pre-fixture database,
those domain backfills should affect no rows; that is a future observation.
Four synthetic users inserted later are not real Auth signups or sessions.

The selected Pop6.1.1 source sorts compatible up migrations, checks each version
and runs each pending migration plus its history insertion in a transaction.
It executes templates using dialect details. Its MigrationContent helper
returns empty content without an error after a reader error. The caller can
then record history without executing that body. This is an upstream source
blind category, not an observed failure. Exact embedded bytes, source hashes
and independent resulting-object checks remain necessary; history alone is
insufficient. No library repair or alternate migrator is proposed.

Final helper source accepts individual claim settings and claim JSON, treating
empty strings as absent. It does not authorize a fake `auth.uid`. Service
migrations enable RLS and change table grants; later-created objects and
default privileges need the full creator/order join. Upstream duplicate-object,
dependent-object and fallback exception branches remain source behavior. Our
future audit cannot turn their notices or swallowed exceptions into assumed
catalogue success.

`loadGlobalConfig` configures logging, tracing, metrics and profiling even for
the migration command. `main` has an observability cleanup path with a one-minute
timeout. No normal API `serve` call is selected by `migrate`, but a no-listener,
no-egress claim still requires exact observability/config/import closure.
No current environment or configuration secret is read.

## Storage1.67.20 migration-only path

At `42bb7886c699a4df9b870b9a4268215a0da7bd8f`, the selected346-byte script
loads dotenv/config and calls `runMigrationsOnTenant` with the configured URL
and freeze target. Dockerfile's default is the normal server. A migration-only
composition must select the script explicitly and must not execute that default.

All89 SQL bodies are read. Only the60 tenant bodies belong to the ordinary
single-tenant call. The28 multitenant and one vector-store sources are retained
to describe conditional effects, not added to the chosen call set. The driver
does not call the normal server, queue start or fleet-migration entrypoint.
Its ProgressiveMigrations constructor does not start the watch loop; that
requires a separate `start` call. Transitive module initialization, monitoring
and dependencies still require artifact/config closure before a no-side-effect
claim.

The exact driver supplies these protocol details:

- Uses `postgres-migrations`5.3.0, including its migration-table bootstrap.
  Tenant identifiers are numeric0 through60. Filename00010 must be handled by
  that loader, not raw lexical SQL order. Freeze selects by migration name and
  slices the loader's ordered list.
- Uses `storage,public,extensions` plus configured search-path entries. Sets
  role-installation, tenancy, API role names, superuser name, iceberg shard and
  vector-provider GUCs before pending migrations.
- Defaults `DB_INSTALL_ROLES` to false in config, with the CLI job explicitly
  supplying false. Thus the base SQL's optional role-creation/default-grant
  block must not be treated as executed. The table creator remains the actual
  connection role, intended `supabase_storage_admin` in the reference job.
- Defaults `DB_SUPER_USER` to postgres. Migrations46 and49 grant bucket/object
  privileges as source specifies. These authentic migrations stay intact;
  they are not fixture repair instructions.
- Reads history and can rewrite backported positions. Hash mismatch refresh
  defaults enabled unless `DB_ALLOW_MIGRATION_REFRESH=false`. A fresh owned
  target and explicit refusal of unexpected history remain prerequisites.
- Uses a60-second connection timeout, sets a12-hour statement timeout and
  retries a try-advisory-lock loop for roughly three seconds. Its unlock
  exception is swallowed. These source defaults do not fit a future finite
  window merely because its parent has a timeout.
- Replaces each `-- postgres-migrations ignore` body with `SELECT 1;`, while
  retaining migration history through the library. The OrioleDB branch strips
  concurrent-index syntax. Neither behavior is reproduced by raw SQL replay.
- Unlike the previously read service HEAD, this locked driver has no
  `repairInvalidConcurrentIndexes` invocation. Do not import that later HEAD's
  repair behavior into the locked protocol.

The current tenant schema includes migration history, buckets, objects,
multipart uploads/parts, analytics buckets, iceberg namespaces/tables, vector
buckets and vector indexes. Their source name set has10 tables. Prefix
creation/backfill migrations are marked ignored; later source drops prefixes
and related helpers. Several cleanup statements swallow exceptions. Actual
remaining objects must therefore be inspected later rather than inferred.

Migration55 installs statement-level DELETE protection on buckets and objects.
The normal object-update trigger and bucket-name-length trigger also matter.
No fixture Storage object is added. Application bucket seeds still touch
Storage tables and their authentic constraints/triggers. Row cleanup cannot
assume direct DELETE works. No trigger disabling or protected-setting override
is chosen as a cleanup workaround.

Vector-store migration runs only when provider is pgvector and the migration
flag is enabled. In single-tenant mode a vector URL also participates; optional
database creation and OrioleDB configuration enlarge the footprint. The
reviewed default provider is s3 and that migration flag is false. Multitenant
tables, fleet jobs and vector databases are not silently admitted.

## The application chain remains exact

All426 joined migration bytes remain unchanged, including corrected424 and
candidate426. The existing restore-client-grants correction, its subsequent
revocation correction, default-deny migration and explicit GIS grants must all
run in their authentic order. No blanket fixture grant can replace them.
Their headers describe historical tests, which this packet does not regrade.

The original synthetic2046 rows across six tables are not the whole database
write count. Platform histories, application bucket seeds, extension objects,
event triggers and conditional data operations precede that fixture. Exact
whole-chain object/row closure remains open across conditional library hooks,
all426 application semantics, optional role/seed/Vault configuration and actual
creator identities. The previous text reference index is not promoted to a
semantic graph or an installed schema.

The INVOKER fault still requires actual owner-bypass and non-forced feature
RLS observations, plus a nonowner/nonsuper/nonBYPASS measured role. Source role
flags cannot substitute for those observations. No alternate fault or Auth/JWT
claim is introduced.
