# Official runner inputs recovered; Auth dependency remains unresolved

October 16, 2026. This continues the implementation/source-collection lane from
`949752b66561ecefdcb64255f6954a96a6f3a3ce`. It is not an independent review.
The official Auth tag and all 70 SQL inputs now have immutable source bindings.
Official CLI history DDL and runner source are recovered at a verified commit.
Storage's 145-module application import graph, configuration and identified
startup effects are captured. The full Auth renderer/order/history/transaction
prerequisite remains open at the exact Pop dependency described below.

## Ownership, preservation and method

The assigned branch starts clean at `949752b66561ecefdcb64255f6954a96a6f3a3ce`.
No fetch, branch integration or parent-file edit occurs. New writes belong only
to this directory and
`/home/nathaniel/.local/state/openplan/pr330-official-runner-source-closure-20261016`.
The prior packet and entire preceding private root are inventoried before work.
Final checks compare all 2,632 prior file hashes and modes, including the first
report, 321 sources and failed trials. Their bytes and modes remain unchanged.

I apply AGENTS.md, planner-writing, prove-it and the Supabase skills. The user's
bounded source-only instructions control this work. The supplied corrected r2
handoff identity is approval commit
`b46bf186881b79a97da5ce46b764b66c68b57f2f` and manifest
`e1d18eaa10189d2dc5f89705626df171977f7faa77949d73e6bd1d7b9bc75724`.
These are parent-supplied bindings, not re-reviewed or executed here. A later
bootstrap generic handoff must bind that corrected r2 contract, not r1.

Public reads use HTTPS GET only, without tokens or account access. The collector
allows official Supabase repository/docs paths, refuses environment/credential
paths and userinfo, bounds each response to 2 MiB and uses a 20-second timeout.
The web tool cannot open the initial GitHub API pages. Bounded direct public
GETs succeed and retain response hashes. Immutable raw sources are checked
against the matching official Git tree blob IDs, with independent SHA-256 seals.
No repository archive, package or registry image is downloaded.

Targeted image streams use the existing compiler flock, serially, in a new
owned cgroup with memory 1 GiB, swap zero and CPU quota `50000 100000`.
No image tar is retained. Additional Storage captures select particular source
paths; Auth captures retain only whitelisted static binary metadata and SQL-byte
presence observations. No Auth binary is saved or executed. Factory environment
paths are inspected as image metadata only; their contents are never selected.
The Docker daemon is outside the client/parser cgroup. Final cgroup measurements
and stream hashes are in evidence.json. No container or service operation occurs.

## Auth v2.192.0 now has an exact source binding

The official tag resolves to
`5acfdea63bc033b79cfb0ebb08a1d4696d942aac`. GitHub reports its commit signature
as verified. All 70 cached SQL files match the corresponding raw files at that
commit byte for byte and match their official Git blob IDs. The complete official
migration path set also contains exactly those 70 files. No newer tag substitutes
for this result. [Official Auth commit](https://github.com/supabase/auth/commit/5acfdea63bc033b79cfb0ebb08a1d4696d942aac).

The command source defines `migrate` separately from the default root command.
The default root command migrates and then serves; explicit `auth migrate`
invokes the migration command. The command adds an application name to the DB
URL, selects the schema_migrations history name and the configured Namespace,
constructs a Pop migration box from embedded inputs, disables schema dumping,
and calls UpTo with zero. It fails on errors. These are source facts, not an
observed CLI run. [Migration command](https://github.com/supabase/auth/blob/5acfdea63bc033b79cfb0ebb08a1d4696d942aac/cmd/migrate_cmd.go),
[root command](https://github.com/supabase/auth/blob/5acfdea63bc033b79cfb0ebb08a1d4696d942aac/cmd/root_cmd.go).

The executable's source embeds migrations at build time. The copied external
migration directory is not the input selected by this command. Static inspection
of the cached image's executable finds its v2.192.0 version symbol, Go 1.25.11,
Pop v6.1.1 and its module checksum. Every complete cached SQL body and filename
also occurs in the binary. The binary hashes to
`78ecd42637074b192b1e67a31646bb1cb9c856f1534c1448e34e8a3962f4cede`.
No VCS revision or modified-state field is present. SQL-byte presence does not
recover the embed.FS descriptor mapping or prove a reproducible binary build.
[Embedding source](https://github.com/supabase/auth/blob/5acfdea63bc033b79cfb0ebb08a1d4696d942aac/main.go),
[build source](https://github.com/supabase/auth/blob/5acfdea63bc033b79cfb0ebb08a1d4696d942aac/Dockerfile).

The migration path still loads global configuration. Its source reads the process
environment, optionally reads `.env` when no explicit config file is provided,
then applies defaults and validation. It initializes logging and calls tracing,
metrics and profiler configuration functions. Their enabled switches must remain
false for the proposed migration-only fixture. Required site/API URLs and JWT
configuration apply even though the migration command does not serve HTTP.
[Configuration loader](https://github.com/supabase/auth/blob/5acfdea63bc033b79cfb0ebb08a1d4696d942aac/internal/conf/confload/loader.go),
[global configuration](https://github.com/supabase/auth/blob/5acfdea63bc033b79cfb0ebb08a1d4696d942aac/internal/conf/configuration.go),
[command documentation](https://github.com/supabase/auth/blob/5acfdea63bc033b79cfb0ebb08a1d4696d942aac/README.md).

### The remaining Auth prerequisite is specific

The renderer, migration ordering/version normalization, history writes and
transaction implementation belong to `github.com/gobuffalo/pop/v6 v6.1.1`.
Both official go.mod/go.sum and the cached binary's module metadata identify
that exact dependency/checksum. The corresponding implementation is not in the
official Auth tree. A bounded check for a Supabase-owned Pop fork/tag returns
404. No dependency source is fetched from another owner under the current
Supabase-only repository authorization.
[Official dependency declaration](https://github.com/supabase/auth/blob/5acfdea63bc033b79cfb0ebb08a1d4696d942aac/go.mod),
[official dependency checksums](https://github.com/supabase/auth/blob/5acfdea63bc033b79cfb0ebb08a1d4696d942aac/go.sum).

A single asynchronous question requests bounded read-only access to that exact
official dependency repository. No answer is received before this packet is
sealed. Silence is not permission. Until that source is obtained and bound to an
immutable revision, do not assert renderer behavior, lexical/numeric ordering,
normalization of `00`, a 70-or-77-row installed history set, per-file transactions,
or failure/history atomicity. Namespace template syntax and varchar history DDL
are visible SQL ingredients; they do not establish the delegated runner's rules.
No guessed renderer, handwritten Auth history or completeness flag is supplied.

## CLI source is genuine; the local modified binary remains excluded

Official CLI commit `6d4c19870ed213ba7f682f117d0345c8a40bfa94` exists in the
Supabase repository. GitHub reports its signature as verified. Its tree is
`6c4aae548dfff68fb1e824e92efc7705e5818cf1`. Every collected raw CLI source
matches that tree's blob ID. This proves the selected source provenance, not
parity with the separately installed `(devel)`, modified local Go binary.
The npm 2.111.0 launcher is not used as the binary's identity. Neither executable
runs. [Official CLI commit](https://github.com/supabase/cli/commit/6d4c19870ed213ba7f682f117d0345c8a40bfa94).

The source creates the migration schema, creates the version-primary-key table,
then adds statements and name columns. Its runner puts a four-second lock timeout
before those DDL statements in a dependent, unprepared batch. `derive.py`
extracts the four original DDL literals into private `official-history.sql`.
It separately emits `official-history-session.sql` for the timeout. No history
row, seed table, grant, owner rewrite, RLS substitute or installed state is added.
The private DDL SHA-256 is
`7a6860c66954ef75efb5281f13193a650af0c7433466a7317f1850c059c0fde7`.
[History implementation](https://github.com/supabase/cli/blob/6d4c19870ed213ba7f682f117d0345c8a40bfa94/apps/cli-go/pkg/migration/history.go).

The application runner resets connection settings before each pending file,
parses the file into trimmed statements, batches its SQL and appends the version,
name and actual statement array. The source describes the batch as implicitly
transactional and stops on error. Local connections default to postgres when
no user is supplied. Remote supabase_admin/cli_login connections step down using
a session role; an explicitly supplied arbitrary local user is not forcibly
changed. Preserve the non-superuser postgres application boundary without fallback.
[Application runner](https://github.com/supabase/cli/blob/6d4c19870ed213ba7f682f117d0345c8a40bfa94/apps/cli-go/pkg/migration/apply.go),
[statement/history batching](https://github.com/supabase/cli/blob/6d4c19870ed213ba7f682f117d0345c8a40bfa94/apps/cli-go/pkg/migration/file.go),
[connection roles](https://github.com/supabase/cli/blob/6d4c19870ed213ba7f682f117d0345c8a40bfa94/apps/cli-go/internal/utils/connect.go).

The unchanged f824 controller's DDL lexer accepts the four derived DDL statements.
It refuses a mixed-in SET for the stated non-DDL reason. Its wrapper explicitly
uses SET LOCAL ROLE postgres and stores the whole original file as one history
statement. That representation differs from the official parsed statement array.
Its three-second lock timeout also differs from the official history setup.
The parent must either align those details or declare the exact custom wrapper
contract. This packet does not bless the modified CLI binary or call the wrapper
an observed official CLI execution. It changes no f824 controller code.

The top-level migration-up command also calls Vault secret upsert before applying
migrations. This preparation selects the sourced history/application methods for
a reviewed custom wrapper; it does not authorize the broader CLI command or any
credential/configuration access. [Top-level migration-up source](https://github.com/supabase/cli/blob/6d4c19870ed213ba7f682f117d0345c8a40bfa94/apps/cli-go/internal/migration/up/up.go).

## Storage's actual application import/configuration path is sealed

The cached image remains
`sha256:1dbe962d9862ef12e20357f9d7ba5431989c1daf4a556d6cb20ee4efd1c57320`,
tagged v1.62.5 with internal package 1.11.2. The migration-only script imports
145 local compiled modules transitively. All local paths resolve in the captured
source, and their bytes/maps are resealed from that same immutable image.
There are 30 nonbuiltin external import requests across 27 direct packages.
Their package identities plus selected startup-critical implementations are
sealed. `storage-imports.json` lists every local edge and external boundary;
`cached-sources.json` binds each retained source to its image/layer/mode/hash.

The collector retains 333 files for this graph, six exact package entrypoint
corrections and two additional transport sources. One requested nonexistent
ttlcache layout is recorded as absent; the package's real root entrypoint is
captured. No new package is installed. No complete third-party implementation or
native-addon audit is claimed. The immutable image graph seals their cached
bytes; the readable per-file source closure is the application graph and the
identified startup-critical dependency paths, not all Node or SDK internals.

The migration-only entrypoint does not enter start/server. It does not call the
application's queue start, cluster discovery, PubSub start, HTTP listen or OTEL
bootstrap modules. It does import their supporting types/modules indirectly.
Configuration constructs local signing promises if synthetic service/anon keys
are omitted. PubSub construction allocates a pg client; the captured pg-listen
code defers its connection until connect is called. The migration function itself
later opens the intended DB connection. This is source-path analysis, not a
claim about all native handles or an observed absence of network activity.

Two startup effects are concrete. The logger builds a Pino transport during
module import. Even when Logflare is disabled, its stdout target goes through
thread-stream and requests a worker thread. The tenant-config cache path creates an unreferenced cache-purge timer;
imported caches also register metrics. Migration-only
does not mean worker-free or side-effect-free. The exact cached source paths and
hashes for logger, Pino transport, thread-stream, tenant cache, LRU cache and
pg-listen are identified in storage-imports.json. No such code is executed here.

Both script and configuration invoke dotenv. The captured dotenv 16.0.0 defaults
to `.env` in the working directory and preserves existing process variables
unless override is requested. Image metadata establishes absence of `/app/.env`,
`/app/.env.local` and `/app/.env.production`; no environment-file bytes are read
or retained. A later runner must use a fresh explicit environment, preserve that
factory path boundary and avoid inherited Node/cloud/account settings. The
proposal's working directory stays `/app` because the migration runner resolves
`./migrations/tenant` relative to it.

Numeric IDs 0 through 60, the library's history migration zero, original hash
inputs, ignore replacement, transaction-disable markers, advisory lock and
successful history insertion semantics remain the sources established in the
first packet. The additional imports do not authorize a lexical SQL loop or an
unconditional enclosing transaction. `AMENDMENT.md` supplies explicit source-backed
fresh environment choices and records the worker/capacity boundary.

The captured tenant connection path explicitly sets statement_timeout to 12 hours.
Do not claim the parent's earlier 10-second helper or 120-second SQL boundaries
also constrain this runner. Its advisory-lock loop is separately bounded to
three seconds. A later implementation must expose these source settings and
admit an external finite stage boundary or a reviewed custom runner difference.
See the sealed migrate.js path in [Storage source inventory](cached-sources.json).

## Controls, artifacts and remaining limits

Pure controls cover public-source URL/byte bounds, Git blob integrity, empty DDL
extraction, the optimized layer merge, Go metadata parsing and source restoration.
Harmless comments survive. Removing repository/body/hash guards and whiteout,
opaque-directory or ancestor-replacement handling exposes the named fault.
The unchanged parent DDL lexer accepts DDL and rejects session setup. A capacity
predicate control refuses unlimited CPU in an owned fixture. Control directories,
including a Python fixture-scope error and a trailing-newline assertion failure,
remain retained. These failures precede any external mutation; none is retried
as a more privileged operation. controls.json states each blind category.

The parent receives source manifests, original private sources, exact DDL,
configuration choices and amendment requirements. It still needs the exact Pop
implementation to complete Auth source closure. It also needs to review the
declared Storage worker/import boundary and the CLI-wrapper differences before
designing admission. Do not set defaultEntrypointBootstrapsAll: PG alone still
does not complete Auth and Storage. No source profile or admission is generated.

No Auth/CLI/Storage binary or service executes. No database/SQL, container,
registry pull, package install, application build, full suite, provider/account
write, browser, cloud setting, push, PR, release or nested delegation occurs.
Source integrity does not establish SQL/kernel/startup, history transaction,
role/ownership, Auth/session, Storage, transport, artifact, recovery or human
acceptance. All native acceptance remains with the parent.
