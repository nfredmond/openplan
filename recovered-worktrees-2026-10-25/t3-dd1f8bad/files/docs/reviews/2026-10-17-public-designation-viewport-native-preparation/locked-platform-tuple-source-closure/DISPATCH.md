# The npm shim, native TypeScript and Go seam are separate boundaries

This is a source trace at CLI commit
`ae89b16c7e0e472c849d89c947513872b3c537f5`. No command is invoked. Source paths,
byte hashes, Git blob joins and installed-file descriptors are sealed privately.

| Stage | Actual source behavior |
| --- | --- |
| Joined npm lock | Resolves `supabase` and optional platform packages2.111.0. The declared package range is broader. A lock version is not an executed version observation. |
| Installed `.bin/supabase` | Symlink targets `../supabase/dist/supabase.js` in the existing donor. The actual shim is1500 bytes, SHA `253caa8c31ee5976322d04a8bd7752622c0915e7943de3f74e2b73395c54a240`. No donor file changes. |
| Shim source | `src/shared/cli/bin.ts`,1895 bytes, resolves the first installed matching optional platform package and `execFileSync`s its `bin/supabase`. An explicit binary override is a separate branch. No current environment value is read or adopted. |
| Build source | Package `build:shim` compiles that source for Node. `scripts/build-binary.ts` compiles the requested TypeScript shell. `scripts/build.ts` chooses a shell entrypoint and platform target, builds the Bun executable, and builds the Go sidecar from `apps/cli-go` for legacy releases. Actual published build inputs/bytes remain unassociated. |
| Legacy entry | `legacy/main.ts` imports `legacy/cli/main.ts`, which calls `runCli(legacyRoot, ...)` unless the completion-specific passthrough takes over. Root registers `start` and the separate `db` group. No completion path is selected for this research. |
| Shared runtime | `run.ts` provides Bun, configuration, output, signal and telemetry layers. Top-level `start` participates in the global signal wrapper. `db start` is listed as self-managed. Runtime source is not itself a confinement mechanism. |
| `db start` handler | Validates configuration, inspects whether the database exists and delegates `startDatabase` to `LegacyDbBootstrapSeam`. It does not execute the top-level TypeScript stack handler. |
| Bootstrap seam | Resolves `supabase-go`, invokes hidden `db __db-bootstrap` with mode/config-related arguments, inherits streams/environment, and disables child telemetry. Holds parent signals while awaiting the foreground child; preserves child exit classification. No invocation is prepared here. |
| Hidden Go command | In `apps/cli-go/cmd/db.go`, loads config and calls `StartDatabase` in start mode. On error it attempts project-labelled Docker cleanup. The selected Go database startup source then supplies container/init/service-migration/application-setup behavior. |
| Top-level `start` | Its command binds `legacyStart` in TypeScript. The fresh-volume branch in `start.handler.ts` creates the PostgreSQL container, waits for health, connects as `postgres`, resolves the enabled service-job images and calls `legacyStartSetupLocalDatabase`. It then proceeds to normal services and health/bucket work. |
| TypeScript database setup | For PG15+, runs enabled Realtime, Storage and Auth jobs in that order; applies API default-privilege changes, Vault settings, optional roles seed and `legacyMigrateAndSeed`. Uses its actual implementation, not a Go parity comment as proof. |

The [shim](https://github.com/supabase/cli/blob/ae89b16c7e0e472c849d89c947513872b3c537f5/apps/cli/src/shared/cli/bin.ts),
[bootstrap seam](https://github.com/supabase/cli/blob/ae89b16c7e0e472c849d89c947513872b3c537f5/apps/cli/src/legacy/commands/db/shared/legacy-db-bootstrap.seam.layer.ts)
and [TypeScript database setup](https://github.com/supabase/cli/blob/ae89b16c7e0e472c849d89c947513872b3c537f5/apps/cli/src/legacy/commands/start/lib/db-setup.ts)
are primary source references.

## Source corrections to the earlier Go-only assessment

The selected resolver checks an explicit override, co-located sidecar and npm
platform package. It returns not-found after those checks. It does not execute
the old documented PATH fallback. The distribution document also says musl
packages omit the sidecar, while the selected release build source copies the
static Go sidecar into those packages. The executable source controls these
findings; neither discrepancy authorizes a fallback or package selection.

The TypeScript setup source explicitly omits Go's best-effort migration-catalogue
cache attempt. Its comments describe that divergence. This review does not
infer full runtime equivalence. The selected migration/apply path also uses
TypeScript source and its own history/splitter/seed helpers. Those helpers and
all optional configuration paths do not become equivalent by comment.

Normal-container exclusion does not control the fresh-volume service migration
jobs. Both the reviewed Go and TypeScript setup drivers gate those jobs on
effective per-service enabled values. Realtime's one-off job can therefore run
even when the normal Realtime container is excluded. No fourth platform image
or Realtime job is silently admitted into the proposed three-component tuple.

## Migration-only calls still need a confined composition

Storage's selected job uses its service administrator and explicitly sets
`DB_INSTALL_ROLES=false`, a target migration, database URL and expected service
configuration. Auth's job uses `supabase_auth_admin` and the migration
subcommand. Source placeholders in upstream job settings are not invented
application actors or authorization to create dummy project schemas.

The ordinary TypeScript setup currently connects through the host-facing
database port. Its one-shot jobs join a named Docker network and add the Linux
host-gateway alias. The Go container path binds5432 and uses persistent volumes
and a restart policy. Ordinary stack startup resolves/pulls images, can retry,
performs probes and starts listeners. No such process/network/daemon contract
fits the previous no-port finite design automatically. A migration-only
adaptation requires a separately reviewed source and footprint decision.

The full top-level handler is pinned, with its dispatch/fresh-volume/setup
sections reviewed. Unrelated service builders and every optional branch are
not claimed fully reviewed. No binary is loaded, evaluated, parsed as an
executable or run. Hashing installed file bytes does not establish their build
provenance, library compatibility or a passing bootstrap.
