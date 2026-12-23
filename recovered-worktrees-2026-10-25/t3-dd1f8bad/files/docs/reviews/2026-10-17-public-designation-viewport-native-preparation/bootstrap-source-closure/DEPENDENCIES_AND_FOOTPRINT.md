# The whole-chain footprint is not yet closed

All426 joined application migration files are pinned in place. The private
`APP_REFERENCE_INDEX.json` records ordered paths, hashes and selected qualified
external references with line locations. This is a text index. It does not
parse SQL, resolve dynamic statements or claim every dependency. In particular,
quoted, unqualified, formatted and dynamically assembled identifiers can evade
the selected reference patterns.

## Dependencies require authentic platform producers

The indexed, non-line-comment source references include `auth.users`,
`auth.uid`, `auth.role`, `storage.objects`, `storage.buckets`,
`extensions.digest` and `extensions.gen_random_bytes`. App migrations also
declare PostGIS, pg_trgm, btree_gist and pgcrypto extension requirements.
Their schema and signature resolution is a later catalogue prerequisite.
Not finding another reference with these patterns is not evidence that no other
external dependency exists.

The reviewed GIS source defines the authentic table contract:

| Object | Source requirement to retain and later inspect |
| --- | --- |
| GIS layer and version tables, migration15 | Workspace/layer/version foreign keys, version identity, permissions, constraints and policies. Current later definitions must also be resolved. |
| `workspace_gis_features`, migration16 | UUID primary key; required version, layer and workspace foreign keys; nonnegative int4 feature index; UNIQUE(version_id, feature_index); nonnull geometry(Geometry,4326); object JSONB properties; world-coordinate CHECK. |
| Feature indexes | GiST geometry index and version/feature-index index. Native existence, validity and query-plan behavior are separate observations. |
| Feature RLS | Member SELECT through `workspace_members` and `auth.uid`; writer INSERT/DELETE through `workspace_member_can_write`; no UPDATE policy. PUBLIC/anon revoked, authenticated SELECT/INSERT/DELETE, service_role ALL. Actual effective privileges still need measurement. |
| Candidate426 | Dedicated STABLE SECURITY INVOKER function, fixed pg_catalog/public search path, schema-qualified PostGIS calls, one OR match predicate/count snapshot, complete-or-empty drawing and symmetric seam aliases. PUBLIC/anon execute revoked, authenticated/service_role execute granted. |

The predicate remains `&&` feature-envelope overlap. Wide multipart bounds can
match a view through a geometry gap. Equal geometries with distinct row IDs
remain distinct. No geometry rewrite, topology algorithm or geographic/legal
inference enters this packet.

No actual function owner is known. If the application migrations run as
`postgres`, upstream source intends BYPASSRLS for that role after demotion.
That conditional inference cannot admit the INVOKER-to-DEFINER fault. A future
catalogue observation must establish exact function owner, role flags,
membership inheritance, table ownership, FORCE RLS state and effective
permissions. Authenticated probes must actually use a nonowner, nonsuperuser,
nonBYPASS identity. Controlled claim settings are not real Auth/JWT sessions.

## Bootstrap changes more than the six fixture tables

The frozen fixture design describes2019 feature rows plus declared users,
workspaces, memberships, layers and versions, totaling2046 initial rows across
six tables. That is a fixture subset, not the full database write count.
Auth initialization already seeds seven migration-history rows. Auth and
Storage service migration histories add further writes. Extension installation,
event triggers, conditional backfills and dynamic application statements can
create more objects and rows.

Application source contains12 bucket insert statements naming11 distinct
buckets. The GTFS bucket is revisited with a different limit. Names are
`gtfs-uploads`, `network-packages`, `report-artifacts`, `engagement-photos`,
`run-artifacts`, `kb-documents`, `grant-application-exports`, `aerial-artifacts`,
`aerial-imagery`, `project-evidence-bundles` and `project-map-packages`.
Their source presence does not prove that all inserts complete or that no
other statement generates rows. No Storage object fixture is added.

The current Auth-user trigger path creates personal workspaces and memberships.
Its actual active definition, trigger multiplicity, creator privileges and
generated counts must be resolved after the full application chain. Later
workspace-creation functions do not by themselves replace that trigger. Source
intent cannot replace an observed before/after row ledger.

Storage's selected source includes BEFORE DELETE statement triggers that refuse
direct deletion without a specific request setting. A cleanup plan cannot
assume ordinary bucket/object DELETE works. No trigger disabling, grant repair,
old-object change or source fix is authorized. Eventual whole-cluster disposal
must be scoped to the newly owned cluster, with partial cleanup and unknown
termination preserved explicitly.

## Source-only toolchain comparison

| Candidate | Source support | Disposition here |
| --- | --- | --- |
| Full PG17 package from postgres7ee80b2a | Nix configuration pins PostgreSQL17.11 source. Full extension composition includes PostGIS; version metadata selects PostGIS3.3.7 for PG17. Supautils source is pinned separately. | A source direction for review, not a chosen executable or native version. Build receipt, exact binary/library/config closure and confined activation remain unknown. |
| Portable CLI package from the same commit | CLI extension list contains Supautils, GraphQL, pgsodium, Vault, pg_net, pg_cron and safeupdate. It omits PostGIS. Migration bundle and init-helper paths also require a complete activation join. | Not selected for this full application chain. No installation or extension addition is proposed. |
| Dockerfile17 build | Associates full Nix package, platform SQL, PgBouncer producer, configuration and entrypoint at source level. | No immutable image digest or build-to-source attestation selected. Alpine tags, repository packages and build downloads are not current tool identity. |
| Historical PG17.6 image | Existing historical artifact reference only. | No fresh image state, compatibility or admission inferred. |

The bounded first-five GitHub release metadata read exposes no asset associated
with7ee80b2a. That is not a census of releases, registries or installed tools.
No source build, download of binaries/images, archive parsing, version command
or host inventory of native processes occurs.

## Remaining footprint and authority obligations

The readonly source footprint is finite: joined426 migration bodies, the
existing source11 in both trees, prior packet descriptors, official source
metadata and selected raw source files. Original bodies remain in place.
Private files use0600 under0700. This child writes only source/data review
artifacts. Its manifests enumerate the exact files and bytes.

An operating footprint is not yet closed. It must separately identify cluster
files, WAL, logs, sockets, extension-created objects, service histories, roles,
settings, all fixture/generated rows, process children and cleanup ownership.
No port, host network, daemon, existing target, actor, archive or old failed
database can enter by implication. Library startup, filesystem I/O, lock waits,
statement timeouts and service migration repair behavior need explicit bounds.
Memory/CPU/PID limits would not establish a hard disk quota or bounded
filesystem I/O. No native resource cap is selected or enlarged by this review.

No argv, cwd, epoch, reservation, lock acquisition, durable operating intent,
grant or cleanup code is prepared. A later window still needs reviewed source,
fresh target/tool identity, expiry, exact caps, no-port confinement, bounded raw
streams, returned child identities, terminal receipts, independent cleanup and
lock custody through final readback. Missing cleanup/terminal evidence stays
unknown, with no automatic retry or backend-death claim.
