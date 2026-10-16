# Parent amendment brief, not an admitted construction recipe

The pinned PG default entrypoint supplies the initial platform schemas and
roles. It does not supply auth.jwt or Storage tables. Keep the current refusal.
Do not set defaultEntrypointBootstrapsAll or authStorageIncluded true.

## Changes supported by recovered source

1. Bind PG's 84 captured source files and original modes, including the existing
   60, resolved regular entrypoint, default config/include tree and extension
   hooks. Record `/etc/migrations` and the optional post-init template as absent.
   Use the image's actual `/docker-entrypoint-initdb.d/migrate.sh` location.
   Preserve the parent controller's explicit initial supabase_admin user,
   postgres database, PGDATA and final postgres role-demotion boundary.
2. Add service-migration stages after PG initialization and before platform-check.
   Every created runner needs its own recorded immutable image, resource/target
   identity, create/start separation where applicable, output custody and fresh
   parent stage admission. Do not queue them behind postgres-start. Keep their
   resource ownership separate from protected containers and the later REST helper.
3. Auth uses cached image
   `sha256:b252efb680be37d4a8bf77c210cf0439c19b63a4b51929233a65dd101d25bdab`.
   Seal its 70 original SQL inputs. Obtain the matching official runner/config
   source before specifying or invoking a migration command. The recovered SQL
   requires Go-template rendering, namespace selection and actual version/history
   semantics. The binary's default command `auth` does not prove a migrate CLI
   contract. Preserve PG's existing Auth bootstrap versions as sourced initial
   state; do not fabricate a filename-derived complete history list.
4. Storage uses cached image
   `sha256:1dbe962d9862ef12e20357f9d7ba5431989c1daf4a556d6cb20ee4efd1c57320`.
   Its source migration entrypoint is `/app/dist/scripts/migrate-call.js`, with
   working directory `/app`. The entrypoint calls the captured tenant runner.
   This is a proposed migration-only boundary, not an executed or admitted
   container command. It reads dotenv and imports configuration and runtime
   modules. Review their import-time dependencies and side effects before
   claiming it starts no extra worker or socket. No service execution occurs here.
5. Preserve the actual Storage runner, its files loader, transformers, and
   postgres-migrations 5.3.0. Required order is numeric IDs 0 through 60, with
   exact source names/hashes in storage-order.json. Preserve ignore handling,
   transaction-disable markers, original hash semantics, advisory-lock behavior,
   actual successful history insert and stop-on-failure behavior. Do not run the
   files lexically or substitute an all-files transaction wrapper.
6. Storage uses DATABASE_URL's native role. Its PG source already establishes
   supabase_storage_admin and the storage schema. Review fresh credentials for
   that existing role and prove actual execution/ownership with no privilege
   fallback. Keep DB_INSTALL_ROLES false to preserve initialized platform roles.
   Set DB_ALLOW_MIGRATION_REFRESH=false for this fresh fixture; otherwise the
   sourced runner permits rewriting mismatched history hashes. Bind explicit
   role parameters and no migration freeze. Review vector/queue configuration
   against the captured source before any migration-only stage. Defaults do not
   prove absence of extra work or an appropriate capacity boundary.
7. Amend the source-profile schema to describe separate sourced runners and their
   completion receipts. A default-entrypoint completeness flag is inapplicable.
   Assert no preexisting actor, bucket, object or application data before copying
   only this new cluster's completed platform database. Record original history
   value types: Auth varchar versions, Storage integer IDs. Obtain Auth's actual
   complete expected set from its runner source, not this filename inventory.
8. Obtain cached official CLI migration-history DDL and runner source at a precise
   revision. Confirm schema/table creation, statements/name columns, transaction
   and history insert ordering, and native session/application role. The local
   modified `(devel)` binary does not meet this requirement. Preserve postgres
   application execution and forbid fallback to supabase_admin. Create only
   the sourced empty history structure, then run the exact 418 application files.

## Inputs still unavailable

- Exact matching Auth Go migration runner, template renderer, configuration,
  order/version normalization, history recording and failure semantics.
- Official CLI history DDL and migration runner source with trustworthy revision
  provenance. The local npm wrapper and modified Go binary do not substitute.
- Reviewed import/configuration closure for the proposed Storage migration-only
  command, including any extra modules that the parent's implementation elects
  to run. The cached full image contains runtime dependencies; this packet seals
  the migration-relevant sources, not every runtime dependency or Node module.
- Parent decisions and receipts for the chosen Auth/Storage pins, their required
  resources, source-to-target compatibility and native history/role validation.

The parent owns implementation, independent review, fresh capacity/exclusion
inventory and admission. This packet supplies no valid source-profile.json,
official-history.sql, executable service launch plan or runtime permission.
