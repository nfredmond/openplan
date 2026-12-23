# The repository reference supplies a better composition lead

The joined package lock resolves `supabase`2.111.0 and matching optional platform
packages. The repository's disposable restore drill starts a Supabase stack,
retains Auth and Storage, then runs application migrations. This is an existing
full-chain reference. It deserves source closure before choosing a manually
assembled develop-image recipe. It is not permission to run the drill, its
two-stack/archive/RLS workflow, or a smaller derivative.

The official annotated tag `v2.111.0`, object
`5dcd4868546212cd1b5e5f972300fb4d9643d878`, resolves to CLI commit
`ae89b16c7e0e472c849d89c947513872b3c537f5`. Source startup establishes these
composition edges:

| Source boundary | Finding and remaining limit |
| --- | --- |
| Embedded image template | Defaults include `supabase/postgres:17.6.1.156`, `supabase/gotrue:v2.194.0`, `supabase/storage-api:v1.67.20` and PostgREST14.15. Tags are source configuration, not immutable image digests or observed installed state. |
| Configuration | Image defaults can change with major version, cached version files and feature/config settings. Storage has a target-migration setting. No current project cache or environment value is adopted here. |
| Fresh database startup | Writes embedded schema/webhook/internal-schema material to the optional PostgreSQL post-init path. This supplies another source producer, distinct from the develop image's bare init directory. Exact full template/role closure is still required. |
| Service migration jobs | `initSchema15` schedules Storage's `node dist/scripts/migrate-call.js` and Auth's `gotrue migrate`, using service administrator identities. Storage explicitly gets `DB_INSTALL_ROLES=false` and the target-migration setting. These are authentic migration-only entrypoints, unlike starting the whole service merely to obtain tables. |
| Realtime initialization | The one-off Realtime job depends on `Config.Realtime.Enabled`. The normal-container exclusion list is not passed to `initSchema15`. Excluding the normal service does not alone prove its initialization job is absent. |
| Application setup | Service setup precedes `MigrateAndSeed`. API default privileges, optional role seeds, Vault secrets and migration catalogue caching also participate. Source warns on a failed catalogue-cache attempt. No actual outcome is inferred. |
| Normal stack | Subsequently starts configured services, checks health and seeds configured buckets. Source also has image pulls, retries/fallback, Docker networks, volumes, restart policies and host port bindings. |

Primary sources are the [embedded image template](https://github.com/supabase/cli/blob/ae89b16c7e0e472c849d89c947513872b3c537f5/apps/cli-go/pkg/config/templates/Dockerfile),
[database startup](https://github.com/supabase/cli/blob/ae89b16c7e0e472c849d89c947513872b3c537f5/apps/cli-go/internal/db/start/start.go)
and [stack startup](https://github.com/supabase/cli/blob/ae89b16c7e0e472c849d89c947513872b3c537f5/apps/cli-go/internal/start/start.go).
The local reference is `openplan/scripts/ops/disposable-restore-drill.sh`,
`start_project`. These references are read as source, not invoked.

## The two source routes must not be mixed silently

The locked CLI defaults describe a17.6.1.156 image composition. The separately
reviewed postgres develop commit describes a17.11 source build. The discovered
Auth/Storage HEADs are not the version tags in the locked CLI image template.
This packet does not combine those different identities into a claimed
authentic tuple. Nor does it associate the historical PG17.6 digest with the
newly read CLI tag.

The defensible next source route is the repository's locked CLI composition:
trace its exact image-version sources, embedded initialization templates,
service migration-only entrypoints, target migration/settings and migration
application behavior. This is a source recommendation only. The selected
operating tool remains null. New source review must establish compatibility,
default ACLs and all generated objects before fixture authoring.

Ordinary `supabase start` is not a confined no-port recipe. Its source binds
the database port, starts persistent containers and can pull images and retry.
Docker daemon work also lies outside a controller's ordinary child cgroup.
Those behaviors conflict with assuming the earlier finite, unshared-network,
no-extra-command constraints automatically contain this stack. ROOT must
dispose that protocol/footprint boundary before any runnable adaptation.
No disabling, replacement startup, daemon access or resource expansion is
implemented or authorized here.

Remaining gaps include immutable image/source association, exact platform
binary/extension/config closure, complete embedded and service migration source
review, optional initialization jobs, ownership/default-ACL effects, ports and
daemon/resource confinement, and owned cluster disposal. This is a precise
source hold, not a claim that the repository reference fails.
