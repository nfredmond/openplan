# Source order and the unresolved Realtime activation boundary

This is a provenance and activation design, not a command recipe. The only
application authority remains joined3d625587/appfa58. Own98833/appa238 does not
advance. Every application migration, including ROOT's corrected424 and exact
426, remains in the intended full chain. No reduced schema is substituted.

## Ordered creator and ACL stages

| Stage | Authentic source action and identity | Ordering consequence and remaining observation |
| --- | --- | --- |
| PG artifact initialization | Dockerfile-17 declares POSTGRES_USER supabase_admin, POSTGRES_DB postgres, exact Nix/profile/config activation and the pinned docker-library entrypoint. Fresh initialization uses its temporary server. | Public image metadata identifies an immutable candidate artifact, not these built contents or a measured version/library set. No layer is inspected. |
| PG init producers | migrate.sh first ensures postgres, then runs the sorted init SQL as postgres. Dockerfile inserts00-schema.sql before the four numbered init files. That producer creates pgbouncer/schema/get_auth. | The initial creator is initially privileged postgres. The numbered source creates roles, publication, Auth objects, schema ACLs/defaults and event triggers. Do not replay the separate CLI PG13/14 globals template on PG17. |
| PG follow-up producers | Sorted follow-ups run as supabase_admin. The image inserts00-extension.sql before52 locked follow-ups. | Their order changes flags, memberships, ownership, extension behavior and default ACLs. Four initial files alone are not the platform contract. |
| PG post-init | migrate.sh conditionally runs/etc/postgresql.schema.sql as supabase_admin, then attempts the final statistics reset with its upstream failure suppression. The CLI constructs this file from its exact schema, webhook and _supabase templates. | This changes passwords/settings, creates `_realtime` owned by postgres, enables pg_net and webhook objects, and creates a second database `_supabase` with `_analytics`/`_supavisor` schemas. The schema script is not an optional omission when reproducing this CLI reference. Statistics-reset success is not inferred. |
| Realtime setup job | PG15+ TS db-setup runs this first when enabled. DB_USER is supabase_admin. The inherited entrypoint executes release migrate, self-host seeds, then the CLI's full-app eval and tenant health check. | A fourth service artifact and listener-bearing startup remain unresolved. No no-listener substitute or selected artifact is approved. See the next section. |
| Storage setup job | Runs second, as supabase_storage_admin, with DB_INSTALL_ROLES=false, the reference freeze value and the locked tenant driver. It runs60 tenant bodies through postgres-migrations, including16 bodies intentionally replaced with SELECT1 by that driver. | Preserve that driver and hashes, not a raw SQL glob. The role-install/default-ACL and ownership-transfer blocks in tenant0002 return early for false. Newly created objects instead follow the actual connection role. Tenant0046 and0049 later grant buckets/objects, including grant option to postgres. Conditional vector/multitenant/refresh branches remain bounded source prerequisites, not chosen alternatives. |
| Auth setup job | Runs third, as supabase_auth_admin, through the locked embedded Pop cohort. | Preserve70 source versions and the seven earlier PG IDs. The intended successful history union is77. The202406 service migration runs after all PG follow-ups here and grants postgres SELECT on Auth tables/history with grant option. That can reintroduce a grant revoked by PG202504 earlier in this stage order. It is not a repair. |
| CLI API defaults | After the service jobs, unset/false api.auto_expose_new_tables revokes public table DML, sequence USAGE/SELECT and function EXECUTE defaults for postgres-created objects from anon/authenticated/service_role. Joined config leaves this unset. | Defaults depend on the creating role. A revoke of explicit defaults does not itself remove PostgreSQL's independent PUBLIC function EXECUTE default. Actual ACLs still require later native inventory. |
| Vault/custom roles | The reference upserts configured Vault entries, then applies roles.sql when present. | No current environment values are read. Joined roles.sql is absent. No configured custom Vault entry is identified in joined config; runtime/config overlay admission is still required. Do not invent empty or successful native writes. |
| Application chain | The reference TS migration loop applies every enabled pending file through its migration/history driver as its postgres session, then configured seeds. Joined roles.sql and seed.sql are absent; no extra seed file is selected. | Preserve all426 files and driver/history semantics. Source references do not prove syntax, resulting ownership, successful warning branches, row counts or a whole installation. No additional seed/repair is added. |

Relevant source history includes initial API NOINHERIT roles followed by
PG20230529180330 INHERIT; initial authenticator membership in supabase_admin
followed by PG20221103090837 revocation; temporary Storage API memberships
followed by PG20231013070755 granting authenticator and revoking the direct
memberships; PG20250421084701 revoking postgres Auth/Storage admin memberships
and schema CREATE; conditional PG20250623125453 grants when Storage objects
already exist; and PG20250709135250 schema grant option. These remain distinct
from the later service migrations. Source warnings on Auth ownership changes
and conditional extension/event hooks require later catalogue evidence.

The sorted PG follow-up `10000000000000_demote-postgres.sql` runs before the
2021-and-later filenames, after the inserted00-extension producer. It sets
postgres NOSUPERUSER while retaining CREATEDB/CREATEROLE/LOGIN/REPLICATION and
BYPASSRLS. Later application work as postgres must retain that distinction;
the source does not establish actual role flags on a future target.

The PG20260413000000 authenticator preload setting requires actual supautils
and safeupdate libraries. Supautils config also governs privileged extension
creation, policy grants and trigger grants. Do not replace it with superuser
application execution or blanket ACL repair. Source says application migration1
creates PostGIS without an explicit schema;426 calls public-qualified PostGIS
functions. The actual namespace/owners/library activation must be observed
before accepting that contract.

Application164,20260804000001, denies future anon/authenticated table/sequence
defaults. Application165,20260804000002, restores existing public table and
sequence grants through loops, then reasserts named ledger/reference revokes
and restores future service defaults. Application170,20260805000005, restores
the additional named revocations and column-scoped narrative update grant.
All later grants/revokes remain. Historical comments describing old live
measurements are source context, not this target's catalogue oracle.

## Realtime is a selected dependency gap, not an excluded service

The exact CLI schema defaults realtime.enabled to true. Joined config has no
Realtime section. No current environment is read; the proposed private design
does not adopt an unreviewed disabling override. The setup job's enable gate is
independent of normal service exclusion.

At CLI source commit ae89b16c, db-setup.ts391–470 runs Realtime, Storage, Auth.
The Realtime environment builder declares SEED_SELF_HOST=true and RUN_JANITOR=true.
The image source template names supabase/realtime:v2.120.3. Its tag resolves to
2bfc08bb538db800428632d55067fbd683c54963. This is source provenance only. No
Realtime OCI manifest/config, image contents or reproducible build is selected.

At that Realtime source:

1. Dockerfile retains tini and run.sh as ENTRYPOINT when the CLI changes CMD.
2. run.sh invokes/app/bin/migrate, which invokes Realtime.Release.migrate.
3. When SEED_SELF_HOST is true, it invokes Realtime.Release.seeds. That function
   starts the full application before evaluating the source seed file.
4. Production runtime config sets RealtimeWeb.Endpoint server true and port4000.
   Realtime.Application includes that endpoint and other supervisors. Runtime
   config also supplies a gen_rpc TCP server default5369. A branch can probe an
   ephemeral IPv6 listener to select address family. No absence of listeners is
   proved by not publishing a Docker port.
5. Seeds create the self-host tenant and its extension configuration, invoke
   tenant migrations and janitor maintenance. Maintenance includes message
   deletion and five UTC-relative message partition candidates. This is a
   generated write footprint outside the original six fixture tables.
6. Tenant migration source can load priv/repo/tenant_db_dump_17.sql on fresh
   history, falling back to sequential Ecto migrations. There are81 selected
   tenant modules and32 repo migration files in the exact source tree. The
   driver updates migrations_ran asynchronously. A successful health-check
   tuple alone does not establish complete history or successful maintenance.

Release.migrate alone loads the application metadata and runs the repo
migrations. It does not perform all those tenant/maintenance actions. Calling
only that helper, copying a SQL dump, suppressing the endpoint, changing the
entrypoint or disabling Realtime would be a new composition choice. None is
silently selected. The unresolved job prevents a closed command/process count
and a no-listener artifact recipe for this packet.

## Pinned primary-source references

The private SOURCE_FETCH receipts bind raw bytes, immutable URLs, Git blob
hashes, size and SHA256. The prior SOURCE_CATALOG remains in place for the
three platform source cohorts and their dependency drivers.

- [CLI PG15+ setup order](https://github.com/supabase/cli/blob/ae89b16c7e0e472c849d89c947513872b3c537f5/apps/cli/src/legacy/commands/start/lib/db-setup.ts)
- [CLI Realtime environment](https://github.com/supabase/cli/blob/ae89b16c7e0e472c849d89c947513872b3c537f5/apps/cli/src/legacy/commands/start/services/realtime.service.ts)
- [CLI image source tuple](https://github.com/supabase/cli/blob/ae89b16c7e0e472c849d89c947513872b3c537f5/apps/cli-go/pkg/config/templates/Dockerfile)
- [Realtime entrypoint](https://github.com/supabase/realtime/blob/2bfc08bb538db800428632d55067fbd683c54963/run.sh)
- [Realtime release migration/seeding](https://github.com/supabase/realtime/blob/2bfc08bb538db800428632d55067fbd683c54963/lib/realtime/release.ex)
- [Realtime production activation](https://github.com/supabase/realtime/blob/2bfc08bb538db800428632d55067fbd683c54963/config/runtime.exs)
- [Realtime application children](https://github.com/supabase/realtime/blob/2bfc08bb538db800428632d55067fbd683c54963/lib/realtime/application.ex)
- [Realtime tenant migration branch](https://github.com/supabase/realtime/blob/2bfc08bb538db800428632d55067fbd683c54963/lib/realtime/tenants/migrations.ex)
- [PG artifact source](https://github.com/supabase/postgres/blob/08e429fba4ef930c20b9f8743818d635571d157c/Dockerfile-17)
- [PG migration driver](https://github.com/supabase/postgres/blob/08e429fba4ef930c20b9f8743818d635571d157c/migrations/db/migrate.sh)

No source tag or metadata digest establishes installed truth. The earlier
develop17.11/service-HEAD research is preserved historical source and is not
mixed into this tuple.
