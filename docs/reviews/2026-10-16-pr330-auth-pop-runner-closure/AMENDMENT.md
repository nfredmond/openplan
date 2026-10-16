# Inputs for ROOT's later custom runner amendment

This packet closes the pinned Pop source prerequisite for the initialized PG
history-table path. It does not amend f824, create admission or execute a runner.
The earlier scope question is answered by ROOT's expanded public-source brief.

1. Bind Auth source commit `5acfdea63bc033b79cfb0ebb08a1d4696d942aac`, the
   previously pinned cached image and all 70 byte-matched SQL inputs. Bind Pop
   v6.1.1 commit `fbb24cf549d29625b23e88c4d7f4a4ab0e95e44d` and tree
   `cd854f1c2285e52807cc231d248a88298b8ff382`. Both module checksums match
   official Auth go.sum. Keep the cached binary's missing VCS/build-equivalence
   proof visible. [Module/source evidence](module-integrity.json),
   [source hashes](source-integrity.json).

2. Use the finite renderer inputs in auth-inputs.json. Pop's actual renderer is
   standard text/template with ConnectionDetails as dot, Options Namespace auth,
   and standard index. It registers no custom GoFuncs. All selected actions are
   Namespace index substitutions. The private rendered files are independently
   hashed source-derived inputs. Do not describe their Python derivation as an
   observed Go renderer run or native Auth execution.
   [Renderer source](https://github.com/gobuffalo/pop/blob/fbb24cf549d29625b23e88c4d7f4a4ab0e95e44d/migration_content.go).

3. Preserve string versions exactly, including `00`. Use the explicit order in
   auth-inputs.json, not integer conversion or a maximum-version shortcut.
   All 70 inputs are compatible with postgres, with no duplicate version.
   UpTo(0) means all pending files, skipping each exact existing version.
   A later wrapper should reject unexpected filenames, dialects or inputs rather
   than reproduce upstream's permissive discovery of unrelated files.
   [Parser](https://github.com/gobuffalo/pop/blob/fbb24cf549d29625b23e88c4d7f4a4ab0e95e44d/match.go),
   [order](https://github.com/gobuffalo/pop/blob/fbb24cf549d29625b23e88c4d7f4a4ab0e95e44d/migration_info.go).

4. Require the initialized auth.schema_migrations source contract before running
   Auth SQL. Its PG source DDL is version varchar(255), NOT NULL, primary key
   schema_migrations_pkey, with seven static legacy versions. Pop's history name
   is unqualified. Namespace does not set search_path. A new connection directly
   as supabase_auth_admin uses the static PG role's auth search path; a custom
   role-switching wrapper must explicitly establish and later verify its intended
   role/search path. Do not assume SET ROLE applies ALTER ROLE login defaults.
   Prefer explicitly qualified history references in the custom wrapper and
   declare that deliberate difference. No existing installation config is needed.
   [Name source](https://github.com/gobuffalo/pop/blob/fbb24cf549d29625b23e88c4d7f4a4ab0e95e44d/connection_details.go),
   [PG source custody](../2026-10-16-pr330-418-official-static-source-completion/source-manifest.json).

5. Treat 77 as a conditional expected installed set: seven static PG seeds plus
   all 70 successful Auth file versions, including `00`. The sets do not overlap.
   Do not manufacture those rows up front, drop the seven legacy versions or
   normalize `00` to `0`. Record each newly successful file version after its SQL
   in the same requested transaction. Auth history has only version, with no
   statement/name/hash columns. Compare the complete eventual version set against
   auth-inputs.json after the parent authorizes execution.
   [UpTo and insertion](https://github.com/gobuffalo/pop/blob/fbb24cf549d29625b23e88c4d7f4a4ab0e95e44d/migrator.go).

6. Preserve per-file transaction intent. Pop runs the whole rendered content,
   then inserts history, then requests commit. An inner error requests rollback;
   panic requests rollback and re-panics. Errors stop the loop; committed earlier
   files remain committed. Do not retry automatically after failed or lost
   acknowledgement. Native rollback and commit outcome still need independent
   finite-stage evidence. The custom runner should reject unreadable/empty source
   inputs before SQL, documenting its stricter behavior than this Pop version's
   read-error-to-empty-success path.
   [Transaction calls](https://github.com/gobuffalo/pop/blob/fbb24cf549d29625b23e88c4d7f4a4ab0e95e44d/connection.go),
   [content read handling](https://github.com/gobuffalo/pop/blob/fbb24cf549d29625b23e88c4d7f4a4ab0e95e44d/migration_content.go).

7. Require exclusive stage ownership and explicit finite process/connection limits.
   Postgres's Pop Lock is a direct function call, not an advisory migration lock.
   Auth's migration command leaves Pop Pool zero; its DB_MAX_POOL_SIZE config is
   not passed through. Fresh config choices from the b831 amendment remain
   proposals, with that pool-limit correction. Keep inherited installation env,
   config files and credentials absent. Bare auth also serves; an official
   migration-only command is auth migrate. A custom psql reference fixture is a
   separately reviewed contract, not evidence that the cached Auth binary ran.
   [Auth command](https://github.com/supabase/auth/blob/5acfdea63bc033b79cfb0ebb08a1d4696d942aac/cmd/migrate_cmd.go),
   [common lock](https://github.com/gobuffalo/pop/blob/fbb24cf549d29625b23e88c4d7f4a4ab0e95e44d/dialect_common.go).

Pop's absent-history fallback uses Fizz v1.14.4 to emit a size-14 version table
with primary key and unique index. Its exact translator SQL is outside this
collected path. If ROOT chooses that fallback, record the need and obtain exact
pinned Fizz source before deriving it. Do not relabel the extracted PG DDL as
Pop fallback DDL. For the declared initialized-PG path, a missing or misresolved
history table is a prerequisite failure, with no guessed replacement.

Keep the official CLI distinction from b831. Official CLI commit
`6d4c19870ed213ba7f682f117d0345c8a40bfa94` records split/trimmed statements.
The current custom bootstrap stores a whole-file element. Its reference fixture
must declare that difference and cannot claim native CLI parity. The genuine
source does not bless the local modified `(devel)` binary or npm launcher.
The four official empty-history DDL statements already derived in the preceding
private packet remain unchanged. [Preceding amendment](../2026-10-16-pr330-official-runner-source-closure/AMENDMENT.md).

Keep Storage's separately sourced numeric 0..60 runner semantics, transaction
markers, hash/ignore behavior, DB_INSTALL_ROLES=false and
DB_ALLOW_MIGRATION_REFRESH=false. Preserve the logger worker, timer and 12-hour
statement-timeout disclosures from b831. No Storage source is recollected here.
The generic handoff must later bind corrected r2 approval
`b46bf186881b79a97da5ce46b764b66c68b57f2f` and manifest
`e1d18eaa10189d2dc5f89705626df171977f7faa77949d73e6bd1d7b9bc75724`,
as supplied by ROOT. This source packet admits and operates neither harness.
