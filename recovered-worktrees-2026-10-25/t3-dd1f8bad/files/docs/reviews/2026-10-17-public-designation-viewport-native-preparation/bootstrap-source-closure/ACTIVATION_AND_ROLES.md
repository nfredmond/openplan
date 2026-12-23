# Build activation changes the final role state

The source candidate is `supabase/postgres` commit
`7ee80b2a9d7b984117f101fbf0e62350db6c8b4d`. The following order describes its
Dockerfile17 path. It is not a proposed command sequence or an observed startup.
The AMI and portable paths do not become interchangeable with it.

## Dockerfile17 supplies more than the initial SQL directory

| Source phase | Source effect | Remaining admission boundary |
| --- | --- | --- |
| Nix builder | Builds `psql_17_slim/bin`, copies its Nix store and profile into the runtime image. | Exact executable/library closure and build-to-artifact receipt are unknown. |
| Configuration copies and substitutions | Copies PostgreSQL, logging, authentication, Supautils, custom extension, WAL and replica configuration. Enables Supautils session preload and its configuration. Removes selected unsupported PG17 extension entries. | Every activated include, extension script and library needs an exact source-to-tool mapping. Default network/healthcheck behavior does not itself meet a no-port finite window. |
| PgBouncer source copy | Installs `pgbouncer_auth_schema.sql` as `init-scripts/00-schema.sql`. It creates the `pgbouncer` role, schema and `get_auth`. | This closes the missing producer edge at source level. No installed role/function is claimed. |
| Statistics source copy | Installs `stat_extension.sql` as `migrations/00-extension.sql`. | Library availability, installed extension version and schema must still be measured. |
| Pinned entrypoint | Uses docker-library/postgres commit `6edb0a8c4def40c371514b34aef9037ec82d9110`, `17/alpine3.23/docker-entrypoint.sh`. Fresh-data initialization starts a temporary socket-only server and processes the initialization directory. | No invocation, fresh data path, current image, ownership, locale/order or completed shutdown is observed. |
| `migrate.sh`, ordinary branch | Creates `postgres` if absent. Runs the init SQL glob as `postgres`, then the migration SQL glob as `supabase_admin`. The inserted00 sources enter those sorted phases. | Actual file set/order and invoking identities must be retained later. The `USE_DBMATE` branch is a distinct path, not selected here. |
| Optional post-init | Executes `/etc/postgresql.schema.sql` when present. | Presence and exact content must be explicit. The Nix tools example is not proof Docker activates it. Do not adopt example credentials. |
| Final statistics reset | Runs both reset calls, then suppresses failure with `|| true`. | Upstream suppression does not establish success and does not authorize suppressing our own failure. |
| Normal server | Entrypoint proceeds to the configured PostgreSQL server. Dockerfile also defines a healthcheck. | No extra probe, healthcheck, TCP listener or unmanaged child is authorized by source review. |

The source joins and hashes appear in `PINS.json` and the private fetch indexes.
The primary sources are the [Dockerfile](https://github.com/supabase/postgres/blob/7ee80b2a9d7b984117f101fbf0e62350db6c8b4d/Dockerfile-17),
[migration driver](https://github.com/supabase/postgres/blob/7ee80b2a9d7b984117f101fbf0e62350db6c8b4d/migrations/db/migrate.sh)
and [pinned entrypoint](https://github.com/docker-library/postgres/blob/6edb0a8c4def40c371514b34aef9037ec82d9110/17/alpine3.23/docker-entrypoint.sh).
Docker tags, package repositories and build downloads in source do not identify
an immutable installed image. A Nix source hash is not an observed binary hash.

## The four init files are not the final privilege oracle

Initial SQL creates API roles, administrator roles, schemas, default privileges,
Auth tables/helpers and event-trigger machinery. Initial API roles are
NOINHERIT, while `service_role` has BYPASSRLS. Initial grants include
`supabase_admin` membership for `authenticator`. Broad public-schema defaults
depend on whether `postgres` or `supabase_admin` creates a later object. Storage
initialization creates its schema, administrator and defaults, not buckets and
objects.

All54 follow-up bodies were read as source. The following changes materially
affect the fixture's eventual role and activation oracle:

| Follow-up | Source change relevant to native admission |
| --- | --- |
| `10000000000000_demote-postgres.sql` | Demotes `postgres` from superuser, retaining LOGIN, CREATEDB, CREATEROLE, REPLICATION and BYPASSRLS. This is source intent, not measured role state. |
| `20211115181400_update-auth-permissions.sql` | Changes Auth object/default privileges, including privileges associated with the Auth administrator. |
| `20211124212715_update-auth-owner.sql` | Changes helper ownership inside exception handlers that can warn. Later catalogue checks must establish the actual result. |
| `20221103090837...` | Revokes `supabase_admin` membership from `authenticator`. The initial membership cannot be used as final state. |
| `20230201...` | Grants API-role memberships to `postgres`. |
| `20230529180330...` | Changes API roles to INHERIT and conditionally grants the pgsodium keyholder role to `service_role`. |
| `20231013...` | Changes Storage administrator membership to use `authenticator`. |
| `20250312095419...`, `20251121132723...` | Alters PgBouncer function ownership, then grants access to `pgbouncer`. Dockerfile's00 producer supplies their prerequisite. |
| `20250421084701...` | Revokes Auth/Storage administrator memberships and schema CREATE from `postgres`, plus conditional migration-history privileges. Initial administrator membership is not final authority. |
| `20250605...` | Adds version-dependent role ADMIN memberships on PG16 and later. |
| `20250623125453...`, `20250709135250...` | Conditionally grants bucket/object privileges and Storage schema USAGE to `postgres`, with grant option. Their effects depend on objects present at that phase. |
| `20260211...` | Handles `supabase_privileged_role` and memberships conditionally. |
| `20260413000000...` | Unconditionally configures `authenticator` session preload for Supautils and safeupdate. Libraries are prerequisites, not settings to work around. |

Exact complete filenames, source hashes and line locations are in the private
`PLATFORM_FOLLOWUP_INDEX.json`. Ellipses above abbreviate source identifiers;
they do not stand for selected execution patterns.

Other follow-ups branch on available extensions and versions. They create or
change GraphQL objects, cron permissions, pg_net security/ownership, queue
metadata, OrioleDB objects, pgsodium and Vault relationships. Their final object
and row counts depend on the selected build and configuration. Reading their
branches does not establish which branch a future cluster takes.

Supautils configuration includes policy and trigger permissions for Auth and
Storage objects. Revoking administrator membership does not make those hooks
irrelevant. Plain table grants do not establish permission to create policies
on someone else's table. A vanilla PostgreSQL approximation, superuser
application migration, grant repair or disabled trigger would need a new
source disposition. None is proposed here.

## Auth and Storage have separate migration protocols

The discovered Storage commit is
`c826a70ac6e6f56d3e6033ccb164fb1ff5282570`. Its source tree lists74 tenant SQL
files. Selected sources establish buckets/objects, RLS, helper functions,
bucket limits, later grants and direct-delete protection. Migration0014 changes
the earlier size-limit column to bigint `file_size_limit`. The service sets
`storage.install_roles`, API role names, `storage.super_user`, tenancy and
feature settings before applying migrations. With role installation enabled,
the base migration can grant `postgres` to `authenticator`. That is a material
role change, not a harmless missing setting.

Its migrator uses `postgres-migrations`, numeric migration identities,
history/hash validation, optional history rewrites, an advisory lock and a
12-hour statement timeout. It also invokes invalid-concurrent-index repair.
Raw lexical glob order is not an established replacement, including the
unusual00010 filename. Normal server startup can start queues, run tenant or
multitenant migrations, start publication/subscription work and open listeners.
Feature branches can add vector-storage databases or extensions. These paths
have not been selected or admitted. See the [migration coordinator](https://github.com/supabase/storage/blob/c826a70ac6e6f56d3e6033ccb164fb1ff5282570/src/internal/database/migrations/migrate.ts)
and [server startup](https://github.com/supabase/storage/blob/c826a70ac6e6f56d3e6033ccb164fb1ff5282570/src/start/server.ts).

The discovered Auth commit is `ce9a8eee0cc042be8c7a42981a7ddae631e41d91`.
Its migration command uses an embedded migration filesystem and migration
history. Later helper sources accept claim JSON as well as individual claim
settings. Therefore the PostgreSQL image's initial `auth.uid` definition alone
does not establish a final service-migrated helper. The76 listed Auth SQL files
have not all been reviewed. See [Auth's migration command](https://github.com/supabase/auth/blob/ce9a8eee0cc042be8c7a42981a7ddae631e41d91/cmd/migrate_cmd.go).

Neither discovered service HEAD is a selected compatibility tuple with the
PostgreSQL source. No service, migrator, SQL or dependency is executed. The next
source decision must identify that tuple and exact activation state before
claiming final default ACLs, role flags, Auth helpers or Storage objects.
