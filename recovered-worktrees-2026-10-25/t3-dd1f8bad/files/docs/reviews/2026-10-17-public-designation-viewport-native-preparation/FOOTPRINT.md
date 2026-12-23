# Intended native footprint, not operating authority

The following is a proposed footprint. No database, role, namespace, socket,
fixture, reservation or attempt exists for it. Bootstrap selection remains held.
The known six-table row footprint is finite. The complete platform and full-chain
DDL footprint cannot be counted from these application migrations alone.

## Row writes and generated rows

`EXPECTED_RESULTS.json` fixes 2019 feature rows. All IDs are synthetic. Existing
actors, databases, A0 targets, budgets, demos, hosted systems and old failed
fixtures are excluded. A new proof must refuse a pre-existing target rather
than adopting it.

| Written table | Initial rows | Source behavior and later writes |
| --- | ---: | --- |
| auth.users | 4 | K/M/N/R insert under the authentic platform schema. Four AFTER INSERT trigger calls create personal workspaces and owner memberships. Platform trigger closure is not yet established. |
| public.workspaces | 6 | Four generated personal rows plus explicit WA/WB. Preserve current columns/defaults/checks. NULL time_zone invokes its insert trigger and returns without timezone lookup. No home-geography UPDATE, so the engagement inherited-frame UPDATE trigger is not selected. |
| public.workspace_members | 9 | Four personal owners; K owns WA/WB; M and R belong to WA; N belongs to WB. Change M member to viewer and back, delete R's WA nonowner membership. Eight rows remain. Owner-floor UPDATE/DELETE triggers are not activated by these nonowner changes. |
| public.workspace_gis_layers | 2 | LA in WA, LB in WB. Nullable project_id and initial current_version_id break setup dependencies. Set current_version_id to A/C after finalization, invoking the actual drawable-version guard. |
| public.workspace_gis_layer_versions | 6 | A/B/C/D/E/F, including empty D. Start receiving; insert features; finalize with exact count. Six hash-on-finalize and six version rewrite-guard UPDATE invocations. Final hash/time are actual trigger output, not fake fixture constants. |
| public.workspace_gis_features | 2019 | Explicit IDs, canonical Geometry/SRID4326, indexes and object properties. 2019 finalized-feature guard INSERT invocations while versions are receiving. No later feature rewrite. |
| **Total across six tables** | **2046** | **2045 after revoking R; repeated observations do not insert more rows.** |

The membership change recorder runs for nine inserts, two M role updates and
one R deletion: 12 source trigger invocations. Its contract_source_changes
INSERT selects rows only when contract_baselines exists for the workspace.
This fixture requires zero baselines and zero resulting contract_source_changes
rows. A generated row outside the declared set stops setup. It is not silently
added to the oracle. The four personal workspace IDs are generated values;
their user/slug/owner binding and exact multiplicity must be captured, without
guessing their UUIDs. Actual platform triggers may expose an additional closure
requirement before fixture source is accepted.

All row counts describe one original fixture. Private mutation transactions
reuse its immutable declared data and roll back each function variant. They do
not replay old fixtures or write old evidence. A rollback strategy does not
eliminate filesystem/WAL writes or transaction/backend failure risks.

## Source dependencies cannot be replaced with convenient stubs

| Object group | Required source or future native observation |
| --- | --- |
| auth.users, auth.uid(), platform roles, auth/public schema ACLs, default privileges | External platform bootstrap source is missing from this application-only chain. Obtain exact reviewed source provenance. Actual definitions/flags/owners/role memberships are later native observations. |
| workspaces / workspace_members | Base migration 20260219000002, latest handle_new_user body 20260225000004 attached by 20260225000003, own-membership policy 20260316000024. Later billing/demo/stage-gate/home/timezone columns remain. Do not silently use the original five-column workspace table. |
| workspace_role_rank / workspace_member_can_write | 20260728000003 and 20260728000006. Caller permissions and members_read_own matter even when queries only select features. Preserve helper and policy definitions. |
| GIS layers, versions, features | Original 15/16, references 18, 20260816000001 composite layer/workspace bindings, 20260823000007 hashes/finalization, 20261016000011 replacement cascade guards, 426. |
| projects | Layer project_id FK requires the authentic referenced relation even when every fixture value is NULL. No project row is seeded. A dummy projects table is not an authentic dependency closure. |
| workspace_gis_layer_references | Table exists for the binding migration and delete constraints; zero fixture rows. No adopter, plan, report or publication record is fabricated. |
| contract_baselines / contract_source_changes / retain_contract_mutable_change | Membership AFTER trigger dependency. Zero baselines prevents generated change rows by source predicate. Complete table/helper dependencies remain necessary. |
| pgcrypto extensions.digest / PostGIS | Actual hash uses extensions.digest, ST_AsEWKB and builtins. 426 explicitly uses public.ST_MakeEnvelope/ST_AsGeoJSON; original GIS uses unqualified geometry and PostGIS routines. Native schema/function/type resolution must agree without moving extensions. |
| Trigger/constraint closure | Catalog definitions, attachment events, enabled flags, function bodies, owners, FK actions and indexes must match reviewed source. Text search is discovery, not proof of a complete installed closure, especially dynamic migration statements. |

The feature schema binds (layer_id,workspace_id) to its layer. It does not in
these sources provide a composite feature version/layer/workspace FK. Seed
consistent version/layer/workspace tuples and independently read them back.
Version exclusion here tests the RPC predicate and row visibility. It does not
claim that every possible denormalized tuple is prevented by constraints.

Native integrity observations should identify the UUID PK, unique
(version_id,feature_index), version and layer/workspace FKs, checks on index,
properties and world coordinates, geometry typmod/SRID, GiST geometry index and
version/index btree. Those definitions cannot be inferred from fixture success
alone. No new index, policy, GRANT repair or constraint change is proposed.

## Effective roles and settings

The baseline must record current_user, session_user, effective-role OID and
flags, table/function owner OIDs, role memberships, applicable policies,
relrowsecurity/relforcerowsecurity, complete relevant ACLs including PUBLIC and
defaults, schema/type/function privileges and actual auth.uid() result. Check
both direct and inherited privileges. Querying as an owner or a superuser is
not a non-bypass RLS observation.

The measured authenticated role must be a nonowner, nonsuperuser and
non-BYPASSRLS role. A privileged setup connection may SET LOCAL ROLE to the
authentic role, but its distinct session_user remains visible. Do not describe
that as an independently authenticated client. The same current request actor
must be retained for R before/after actual membership deletion. Viewer remains
readable by the current SELECT policy. Anon must lack effective EXECUTE on the
exact six-argument 426 signature. Missing SELECT on workspace_members or missing
schema/helper access is setup/privilege evidence, not an empty-member result.

Service_role is an intentional separate path. Observe its actual flags, execute
and table privileges and its own A/C reads. If it does not have the reviewed
intended bypass, record the source/bootstrap mismatch and stop; do not add
BYPASSRLS. Public loader use of this role remains guarded by frozen-publication
and field projection code. SQL service reads do not prove those public gates.

Proposed local settings are row_security=on, bounded statement/lock/idle-in-
transaction timeouts, explicit search_path/encoding and transaction-local request
claim context matching the pinned auth.uid() implementation. The exact GUC keys
cannot be finalized before that definition is sourced. Record both intended and
actual relevant values; do not dump unrelated settings or environment secrets.
RESET/rollback restores context between role cases. No password, key, JWT,
HTTP request, resolver change, Auth service or external endpoint is required by
the selected native purposes.

## DDL, filesystem and process footprint

Known subject DDL consists of one new 426 function, its comment and ACL commands.
Seven private definition variants plus a harmless variant affect only that new
proof target and must restore original definition/ACL/owner bytes. No application
source or stored geometry changes. Predecessor/platform DDL is a separate,
currently unbounded object inventory, not counted as one harmless migration.
No new persistent assertion helper is required by this design; later SQL DO
assertions and result consumers need their own source review and controls.

Propose one fresh isolated PostgreSQL cluster and private Unix socket, no TCP
listener and no published ports. Use no A0, demo, budget or hosted target, no
host database socket, Docker socket, home, credential path or archive bind.
Toolchain choice is unresolved. A pinned standalone native ELF closure may avoid
an external daemon, but its availability and authentic platform bootstrap are
unknown. The historical PG17.6 image/digest is evidence from an old source
recipe only. No image inventory, daemon call or binary runs during this task.

For a later minimal selected-schema proposal, a conservative design envelope
is one unit at 300 seconds plus StopTimeout2, parent330, worker280, memory2GiB,
swap0, CPU50 percent and Tasks64, one compiler NBEX held through final custody.
This is a proposed ceiling, not a fresh capacity observation, chosen runner or
grant. Source/bootstrap analysis must show the work fits before adopting it.
Full-chain initialization cost may require a different separately reviewed
finite envelope. Expanding it is not an automatic retry.

Count future mount classes explicitly: three logical RO inputs (joined subject
source, reviewed fixture/control packet, exact native tool/runtime closure) and
one NEW private RW root. Tool closure may require several separately pinned RO
mounts; their exact count and nested mounts remain a prerequisite, not an
invented current fact. Within RW, distinguish cluster data/WAL, Unix socket,
private HOME/config/cache/tmp and evidence. Only the new PostgreSQL-owned socket
and lock files are allowed. /dev/null remains 1:3; any additional device must be
exposed before admission. Source can use a narrowly named RO alias rather than
mounting an entire checkout with unreviewed private files.

There is no new runtime output directory now. A later proposal should plan at
most 32MiB of retained evidence and 256KiB per client stream, preserving observed
and retained byte counters, hashes and EOFs. That is a planned size, not a disk
quota. Cluster/WAL/tmp bytes require a separately enforced storage bound; no
hard quota is claimed. Root/daemon resources outside the unit must be counted
if the eventual tool uses a daemon. Blocking filesystem I/O, kernel teardown
and external storage durability are not hard bounded by a subprocess timeout.

## Final custody and owned cleanup

Before a first child, retain exact source/tool/fixture hashes, target absence,
fixed argv/cwd/env keys, authority and expiry, unit invocation join and a durable
intent. Record actual returned PIDs immediately, separately from manager client,
entry, namespace and database backend identities. Missing identity or unknown
wait status stops classification. Do not invent a successful child or backend
shutdown from a manager-client exit.

Finally attempt independent transaction rollback, owned backend shutdown,
owned-target state capture, source/history readbacks, each raw stream, receipt
and lock release. Keep the primary class/message/traceback and append every
operation-specific secondary failure. Cleanup-only failure is nonzero. Kill
only returned owned children/sessions under the future reviewed contract, never
other sessions. Preserve partial output and UNKNOWN status. No automatic retry,
target adoption, recursive cleanup of old artifacts or suppress-and-green path.
If cleanup ownership cannot be proved, retain the partial target and stop for
ROOT disposition. This task authors no cleanup code and performs no cleanup.

Hold the one existing compiler inode NBEX through terminal output, complete
source/old-evidence readback and owned cleanup. Its current availability is not
probed or inferred here. Parent receipt writing cannot certify its own close or
durability; ROOT must audit saved raw records independently. A missing terminal
receipt remains STOP, not success inferred from silence.
