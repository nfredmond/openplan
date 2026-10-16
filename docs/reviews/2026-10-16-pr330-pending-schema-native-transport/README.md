# Prepared route harness, runtime unproved

The [r2 no-replay correction contract](../2026-10-16-pr330-pending-schema-no-replay-correction/README.md)
supersedes execution instructions below. The remaining text retains the original
r1 preparation record. Independent review rejects r1 for P2-1; its evidence and
private root remain historical, without admission. Use only the new r2 root and
v2 admission after a fresh independent review.

This packet adds executable preparation for the PR330 missing jurisdiction column
fallback. It changes no application files. It performs no database, Docker,
service, browser, hosted, provider, installation or network operation during
preparation. The parent owns runtime admission, bootstrap, helper creation,
stage authorization and independent review. No admission ships with this packet.

Candidate `607ee0895a79457181eda1d2ebbda1de4f2a4d40` has application tree
`bed283ab0c937ead65378a2e9d26c177ceee6938`. Baseline source
`b259d73e56d22d4935ef2789874cf69901786b33` contains exactly 418 migrations,
ending at `20261017000015`. `prepare.py` reads the complete preceding private
recipe, prerequisites, source bindings, migration manifest, preflight and cached
identity records. It verifies every migration's path, Git blob, bytes and SHA-256
against local Git. No credentials or protected rows are read.

## What executes after parent admission

`prepare.py` creates the new private directory
`/home/nathaniel/.local/state/openplan/pr330-pending-schema-native-harness-20261016`.
Directories use 0700; files use 0600. It refuses an existing directory rather
than overwriting preparation. It emits an input manifest, private original and
candidate route copies, fixture identities and three SQL inputs. It never runs SQL.

The synthetic fixture inserts a new `auth.users` actor without a password, an
explicit workspace, owner membership, uploaded polygon project, six separate
reports and enabled `project_overview` and `project_geography` sections. The
normal signup trigger can create a second synthetic personal workspace. The
snapshot inventories every membership for this actor, preserving that side effect.
The project records cost 125000/EUR, basis year 2026, synthetic cost recorder and
timestamp, null source document and a separate site point. Country, subdivision,
place kind and reference remain null. Coordinates are synthetic input data,
with no asserted geographic identity. No scientific or engagement links are seeded.

`native-route.test.ts` imports the actual POST from the sealed private route
copy. It replaces the server client factory with actual Supabase clients using
the parent's fresh loopback PostgREST target. Only `auth.getUser()` returns a
synthetic actor, and only Storage object upload writes to a private object sink.
The `server-only` packaging marker is empty in the Node runner. No route, DB
builder, `.from`, `.rpc`, query helper, renderer or hash function is mocked.
The real storage-usage RPC and action-audit insert also traverse PostgREST.
HTTP requests record projection, predicate, status, response and request hashes.
The client-construction adapter removes Supabase JS's `/rest/v1` gateway prefix
for the standalone PostgREST helper. Both client and wire paths are recorded;
queries, methods, bodies, authorization and native responses remain unchanged.
Private records retain actual error bodies and HTML. Headers and JWTs are omitted.
Unexpected network destinations refuse. Any failed native mutator/RPC blocks
subsequent dispatch, even if route code catches its exception.

The baseline first observes actual wide and narrow project reads. The route
must then perform one wide read, one exact narrowed retry and the same project
predicate. It must emit a real 42703/PGRST missing-column error, a 200 response,
the exact pending payload and canonical hash, an HTML object, a native artifact
row and a native report update. Readable geometry, bounds, cost and site must
survive. HTML must retain a study-area path and site marker. Pending disclosure
must have no invented declaration, actor, clock, legacy assessment or legal
support claim. The actual audit must name only the jurisdiction field group.

The controller admits one stage per invocation and one stage per private output
directory. Stage order is `preflight`, `fixtures`, `baseline`, `harmless`,
`disabled`, `unrelated`, `permission`, `restored`, `final`. Each prior stage
requires a terminal accepted receipt. It never retries a failed stage. An
existing stage directory, missing acknowledgement, SQL failure, import failure
or missing result stops advancement. Reconcile a lost acknowledgement against
the owned target; do not delete the directory and replay.

## Root must establish genuine 418 first

The preferred construction is the exact cached official Supabase platform,
followed by all 418 application migrations through the reviewed platform runner.
The parent-supplied image is PostgreSQL 17.6.1.156,
`sha256:ca7871b587ca2c401ac0f325df6249c9aa0d25647ded34631158efc51176767f`.
Its entrypoint is `docker-entrypoint.sh`, with `postgres -D /etc/postgresql`.
The parent supplied four static bootstrap sources and their hashes. Their
`migrate.sh` runs init scripts as postgres, platform migrations as supabase_admin,
and a post-init phase. This source evidence establishes role sequencing. It does
not establish that Auth/Storage schemas or all platform migrations are installed.
Do not reconstruct permissive roles, auth helpers, grants or migration history.
Do not run all application migrations as an arbitrary privileged role.

A second defensible construction needs a separately reviewed, data-free,
metadata/schema-only capture of the actual source 417 platform, its authentic
417 migration history, required platform metadata, object ownership, grants,
roles and memberships, followed by exact migration 15. History restored from
that capture is history restoration, not evidence of executing those 417
migrations anew. Document that limit. The parent must acquire and review the
capture; this packet reads no protected source rows or credentials. A schema-only
dump alone does not include the history table's data. Neither method may restore
419 then delete columns/history or claim a row snapshot is a baseline archive.

Protected cluster `a4181e334bb0da63e213aaea5966d163e24faab58ddb3e6122665b3c41042cce`
and source/native OIDs 6056500, 6072103 and 6087679 refuse. The parent independently
excludes every protected dump, proof DB, helper, canonical/demo and frozen target.
The controller never starts or inspects Docker. Container image, listener and
mount attestations remain the parent's responsibility. Native SQL additionally
checks current database, OID and PostgreSQL system identifier before each command.

## Parent input contract

After independent review and exclusive runtime preparation, the parent supplies
these private 0600 files. No value below belongs in a tracked file or chat output.

1. `connection.json`: `pgHost` exactly `127.0.0.1`, fresh integer `pgPort`,
   `pgDatabase`, `pgUser` exactly `supabase_admin`, `supabaseUrl` using a different
   loopback HTTP port, and fresh `anonKey`, `actorJwt`, `serviceJwt`. The actor JWT
   has the fixture actor as `sub` and authenticated role; service JWT uses the
   actual baseline service_role. `pgpass` contains only this new target credential.
2. `bootstrap-receipt.json`: reviewed construction method, real platform/runner
   versions, exact role/ownership execution boundaries, successful history
   custody, target identities and image attestations. State that protected rows
   and credentials were not copied, and 419/420 never ran. Include target exclusion
   and resource receipts. `bootstrap-staticSources.json` binds the reviewed cached
   sources. `bootstrap-platformInventory.json` retains the reviewed installed
   posture. Their byte hashes go in admission.
3. Capture `sql/preflight.sql` on only the admitted target with psql variables
   `expected_database`, `expected_oid`, `expected_system_identifier`. Use psql
   `-X -q -A -t --no-password -v ON_ERROR_STOP=1`, fresh pgpass and no inherited
   connection environment. Its result must be one JSON object. The version set
   must match all 418 manifest versions and every projected existing field must
   exist. Parent canonicalizes `history` using Python `json.dumps(value,
   indent=2,sort_keys=True)+'\n'` and hashes UTF-8 bytes. Do the same for an object
   selecting `roles`, `memberships`, `extensions`, `relations`. These hashes bind
   `migrationHistorySha256` and `platformInventorySha256`. Preserve the complete
   inventory. The controller rechecks both hashes before and after every stage.
4. `admission.json` uses schema `openplan.pending-schema-native-admission.v1`,
   `parentAuthorized:true`, future `expiresEpoch`, one `allowedStage`,
   `manifestSha256`, `connectionSha256`, `pgpassSha256`, `sourceCommit`, `appTree`,
   `baselineCommit` and parent-accepted `independentReviewCommit` (full commit).
   `target` has full fresh `pgContainerId`, `pgrstContainerId`, exact `pgImage`,
   `pgrstImage`, `pgrstVersion:"14.15"`, new `database` matching
   `openplan_pr330_pending_schema_[a-f0-9]{12,32}`, native integer `oid`, string
   `systemIdentifier` and integer `restPort`. The PostgREST image is
   `sha256:2f8e7b656f09db697a8875177694b417b35cb76c21370de07fc54e711e902326`.
   `capacity` exactly contains `postgresMemoryBytes:1073741824`,
   `postgresSwapBytes:0`, `postgresCpu:0.5`, `postgrestMemoryBytes:536870912`,
   `postgrestSwapBytes:0`, `postgrestCpu:0.5`, `runnerHeapBytes:1073741824`,
   `exclusive:true`. `bootstrap` contains `method` (one of the two controller
   strings), `reviewed:true`, `copiedProtectedData:false`, `ran419Or420:false`,
   `receiptSha256`, `platformInventorySha256`, `migrationHistorySha256` and
   `staticSourcesSha256`. The platform inventory field binds both the JSON file's
   bytes and the canonical posture bytes, so write that file as exactly those
   canonical posture bytes. All four digest fields are full SHA-256 values.

The parent publishes a fresh admission for each next stage only after reading
the previous result. It binds admission bytes by passing their SHA-256 to
`parent_recipe.sh STAGE ADMISSION_SHA256`. Run from a parent-owned 1 GiB/no-swap
runner boundary. The Node heap is additionally limited to 1 GiB. The controller
takes the existing shared compiler flock nonblocking. PostgreSQL gets 1 GiB,
no swap and CPU 0.5; PostgREST gets 512 MiB, no swap and CPU 0.5. Pool 2,
work_mem 16MB, statement timeout 10s and lock timeout 3s bound admitted requests.
Percent-encode libpq search_path spaces as `%20`, never `+`.

The only permitted dependency donor is read-only
`/home/nathaniel/.t3/worktrees/openplan/t3-0f743997/openplan/node_modules`.
Create owned `node_modules` links under this packet and private `candidate/` only.
No dependency installation is needed. The manifest pins package identities for
Vitest, Vite, Next, Supabase, PostgREST JS and Zod. Vite resolves declared app
dependencies from the packet root. Module import remains unproved until runtime.
The runner uses Vite's `runner` config loader to avoid bundled config writes in
the dependency donor. Vite/Vitest caches point into the owned private directory.

## Controls and restoration

The harmless route comment must survive every native assertion. The disabled
fallback copy must reach the real missing-column error, return route 500, and
create no object or artifact. Only then does the spec deliberately fail its
expected-200 assertion. The controller requires that specific result plus a
nonzero runner exit. Import, bootstrap, timeout and general test failures never
count as a kill. The unrelated-column copy must return its actual unknown-column
error and route 500 without any narrowed retry or artifact.

The permission copy starts with the complete existing 418 projection, omitting
jurisdiction_context before dispatch. This controlled input prevents an unknown
column from masking the permission check. The controller captures the exact
projects ACL and authenticated SELECT grant, then revokes only that direct SELECT
in the new DB. It refuses if inherited/PUBLIC SELECT still exists. The route must
observe actual 42501 on its first project read, refuse 500 and emit no artifact.
Finally it restores SELECT as the original grantor, including grant option, and
requires the native ACL text to match exactly. It never changes global roles,
policies or another cluster. If broader grants prevent this control, retain the
failure; the parent must review a separately bounded design.

Every route stage restores original private source bytes in `finally`. The
`restored` stage proves normal REST read and route generation after ACL recovery,
with the same pending payload as baseline and harmless despite generation clocks.
Final native checks rebind 418 history, column absence, geometry/cost/site and
platform posture. Retain all outputs, failed first attempts and comparisons.
Stop only parent-owned fresh helpers after the parent revalidates their IDs.
This controller performs no runtime cleanup or deletion.

## Evidence limits

`check_prepared.py` exercises pure admission and generator controls. These checks
and `check-adapter.mjs` (pure Request objects, zero network calls)
do not prove SQL executes, modules import, native errors occur, artifacts persist,
or runtime restoration succeeds. Auth/session, real object Storage, browser,
390px, raster/PDF, hosted operation, whole installation, disaster recovery,
scientific accuracy and planner acceptance remain unproved. An independently
reviewed bootstrap receipt and actual parent-admitted runtime are still required.
