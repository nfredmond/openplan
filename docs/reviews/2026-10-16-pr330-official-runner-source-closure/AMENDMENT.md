# Sourced amendment inputs for the parent

The f824 controller remains unchanged. The first report and all preceding source
artifacts remain immutable. These instructions prepare a later implementation;
they are neither a source-completeness profile nor runtime admission.

## Auth still requires its pinned dependency implementation

1. Use official Auth source commit `5acfdea63bc033b79cfb0ebb08a1d4696d942aac`
   and the already pinned cached v2.192.0 image. The 70 source SQL inputs match
   both the prior capture and official source; complete SQL bodies also occur in
   the binary. Keep the absence of binary VCS/reproducible-build evidence visible.
2. Source proves the explicit migration command is `auth migrate`. Bare `auth`
   also starts serving. Do not execute the default image command to obtain a
   migration-only stage. [Command source](https://github.com/supabase/auth/blob/5acfdea63bc033b79cfb0ebb08a1d4696d942aac/cmd/root_cmd.go).
3. Complete Pop v6.1.1 source retrieval under an explicitly expanded repository
   boundary. Bind its immutable revision and verify the dependency identity
   against official Auth go.sum and cached build metadata. Review the actual
   renderer, Namespace handling, ordering, normalization, history and transaction
   semantics before deriving an installed history set. This is a remaining factual
   prerequisite, not permission to implement guessed rules.
4. Proposed fresh configuration has no real values here. Use `GOTRUE_DB_DRIVER`
   postgres; DATABASE_URL for only the new bootstrap DB as supabase_auth_admin;
   default Namespace auth; a bounded pool; fresh GOTRUE_JWT_SECRET;
   GOTRUE_SITE_URL and API_EXTERNAL_URL as fresh local URLs; tracing, metrics and
   profiler disabled; log-file output absent; config-directory watching absent.
   Use an owned empty working directory or a reviewed fresh config file so no
   installation `.env` is read. Read the captured loader/README and future Pop
   source before finalizing exact parameter handling. No credentials are created.

## Official CLI DDL can now be supplied without the modified binary

1. Official source commit `6d4c19870ed213ba7f682f117d0345c8a40bfa94` supplies
   the four DDL literals, runner, SQL splitter and connection-role source.
   Private `official-history.sql` is derived from those literals, with hash
   `7a6860c66954ef75efb5281f13193a650af0c7433466a7317f1850c059c0fde7`.
   It contains no installed rows or surrogate platform schema.
2. `official-history-session.sql` preserves the separate official four-second
   lock-timeout setup. The existing DDL guard correctly refuses that statement
   inside the DDL input. Keep session setup separate. Decide explicitly whether
   the bounded custom controller preserves its three-second limit or aligns to
   the official source. Do not relax the guard to hide the distinction.
3. The official runner resets settings per file and records split/trimmed
   statements. The current wrapper stores one whole-file history string and
   uses explicit per-migration transactions and SET LOCAL ROLE postgres. Either
   align the history representation or document a deliberately distinct custom
   runner, preserving original bytes and exact actual successful versions.
   Do not call that execution native CLI parity.
4. Native application execution must remain non-superuser postgres, with no
   privileged retry. The official source conditionally steps down particular
   remote privileged login roles; it does not universally force every arbitrary
   local login role. The parent must validate the selected session/current role.
   No local modified CLI executable is needed or authorized.

## Storage migration-only has an auxiliary worker

The source entrypoint is `/app/dist/scripts/migrate-call.js`, proposed as an
explicit Node script with `/app` working directory in the exact cached image.
No command is executed here. The script imports the sealed 145-module application
graph. It starts the logger's stdout transport worker and unreferenced cache
timers as import effects. Do not budget it as a worker-free psql client. It does
not request application HTTP/queue/cluster/PubSub startup along the inspected
application path. All native behavior still needs later acceptance.

The actual connection path sets statement_timeout to 12 hours. It overrides
shorter URL/session expectations; do not relabel it as the old 10-second helper
boundary. Its lock polling has a separate three-second bound. The parent must
declare and enforce the finite external stage timeout, preserve lost-ACK custody,
and review any deliberate runner-semantic change before implementation.

Use a fresh, explicitly constructed environment. Values below are choices or
placeholders, not an env file or credentials:

| Setting | Proposed value/purpose |
| --- | --- |
| DATABASE_URL | Fresh exclusive bootstrap DB; existing supabase_storage_admin role; new credentials only. |
| AUTH_JWT_SECRET | Parent's fresh synthetic secret. |
| SERVICE_KEY, ANON_KEY | Parent's fresh synthetic JWTs, avoiding unused automatic ten-year signing promises. |
| MULTI_TENANT | false. |
| DATABASE_ENGINE | postgres. |
| DATABASE_MAX_CONNECTIONS | 2; actual migration client still requires native observation. |
| DB_INSTALL_ROLES | false; preserve the initialized platform roles. |
| DB_ALLOW_MIGRATION_REFRESH | false; refuse history hash mismatch. |
| DB_SUPER_USER | postgres, the sourced grant target; this does not make it a superuser. |
| DB_ANON_ROLE, DB_AUTHENTICATED_ROLE, DB_SERVICE_ROLE | anon, authenticated, service_role. |
| DB_MIGRATIONS_STRATEGY | on_request. |
| DB_MIGRATIONS_FREEZE_AT | Absent; all intended IDs 0 through 60. |
| PG_QUEUE_ENABLE, PG_QUEUE_WORKERS_ENABLE | false. |
| LOGFLARE_ENABLED | false; stdout logger worker still exists. |
| TRACING_ENABLED, OTEL_METRICS_ENABLED, PROMETHEUS_METRICS_ENABLED | false. |
| JWT_CACHING_ENABLED | false; other import-time caches/timers still exist. |
| VECTOR_ENABLED, VECTOR_STORE_MIGRATIONS_ENABLED, VECTOR_DATABASE_CREATE | false. |
| VECTOR_BUCKET_PROVIDER | s3; no vector database URL or extra vector DB stage. |
| ICEBERG_ENABLED | false; no external catalog/provider credentials. |
| STORAGE_BACKEND, STORAGE_FILE_BACKEND_PATH | file and a fresh owned path if the parent supplies backend settings; no existing data mount. |
| NODE_OPTIONS, DOTENV_CONFIG_PATH, cloud credentials, KUBECONFIG, CLUSTER_DISCOVERY | Absent; inherit none from the installation. |

These keys and branches come from the sealed cached config, entrypoint and
startup-critical dependency sources. Factory metadata proves `/app/.env` and
the inspected variants absent; preserve that absence in the new fixture and do
not mount installation config over it. Do not invent a flag that disables the
logger worker or rewrites dotenv behavior. The script calls dotenv directly.

Preserve numeric migration IDs 0 through 60, history migration zero, original
filename/SQL hash inputs, source ignore replacement, transaction-disable markers,
advisory locking, successful history recording and stop-on-failure behavior.
Some ignored files also carry transaction-disable markers; the wrapper replaces
their SQL before the library examines that marker. A raw lexical loop differs.

## Stage and handoff boundary

Auth and Storage migration completion must precede platform-check and the new
application DB copy. Each parent-admitted runner stage needs fresh exclusive
identity, explicit resource/worker bounds, durable intent and exact outputs,
failure custody and no automatic replay. Keep create/start and parent-reviewed
admission boundaries. Do not obtain template state from a protected database.

Rework the source profile to name separate service runners, preserving false
or absent completeness assertions until all required sources and reviews exist.
The subsequent generic handoff must bind corrected r2 approval
`b46bf186881b79a97da5ce46b764b66c68b57f2f` and manifest
`e1d18eaa10189d2dc5f89705626df171977f7faa77949d73e6bd1d7b9bc75724`,
as supplied by the parent. This source packet operates neither harness.
