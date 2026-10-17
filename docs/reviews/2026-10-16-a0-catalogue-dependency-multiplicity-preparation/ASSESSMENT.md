# The dependency projection needs multiset semantics

October 16, 2026. First engineering return. Saved data, source and official
PostgreSQL documentation only. No implementation, control or window is prepared.

The saved catalogue contains2,215 dependency rows and2,191 distinct seven-field
tuples. Exactly24 tuples occur twice. The current consumer assumes every
catalogue section contains unique canonical rows. That assumption does not hold
for this pg_depend projection. PostgreSQL17.6 explicitly permits duplicate
dependency records. A lossless bounded multiset protocol is the appropriate
prospective correction; dropping duplicates or relaxing the universal guard
would conceal the mismatch. The upstream insertion semantics support this
finding. They do not establish how these particular installed rows originated.
[REL_17_6 pg_depend.c](https://raw.githubusercontent.com/postgres/postgres/REL_17_6/src/backend/catalog/pg_depend.c)

Recommend root select the counted-tuple protocol in PROTOCOL_OPTIONS.md before
any consumer work. It retains raw cardinality, every projected field and every
occurrence through positive multiplicities. An alternative retains the raw row
list and adds a run manifest. Neither option changes the seven-request footprint,
three RR sessions, retained oracles, privacy gates or original8,192 raw-row limit.
Both are proposals, not operating authority or accepted installed baselines.

## Actual failure and inferred reason remain separate

Root's latest attempt has one dispatch, parent session50007/exit1, outer
parent778645, manager wrapper778646 and controller778647. Actual manager-self
ACK identifies invocation1f4400bfa5274043b6185f8c2285cc8f and actual512MiB,
zero swap, CPU50%, Tasks64 and180-second unit limit. The manager-wait stream
contains no INV suffix. Its15.725s/CPU249ms/rounded28.4M/zero-swap report is
not a byte-precise peak or memory-event census. Parent elapsed time is
15.74424358305987 seconds.

Five native child terminals are0 with empty stderr. Saved input/argv/ready/
dependent PID/hash joins agree with the fixed plan. The six common before and
catalogue oracles agree by root's typed audit. Requests006/007 and complete.json
are absent. Final AFTER and backend death remain UNASSESSED. The new attempt is
permanently FENCED_NO_REPLAY; its parent is UNKNOWN_STOP_ROOT_DECISION. The
original namespace overflow remains separately fenced. Neither admission is
reusable. This packet supplies no retry, diagnostic, kill, cleanup or successor.

The raw runtime failure records only ValueError, FENCED_NO_REPLAY and backend
UNKNOWN. The parent records catalogue-parent-transport-refused. The more precise
catalogue-duplicate-row reason is a source-plus-saved-data inference. Root's
independent metadata audit records only that generic validation violation.
No subject validator is imported or called to reproduce it. It must not be
presented as a reason string captured from the runtime exception.

The trigger section now reports complete:1,239 ordered keys/rows and583,189
decoded UTF8 bytes, independently matching its declared length and remaining
within2,097,152 bytes. Root's saved-data audit verifies relation/function
membership. This is one saved trigger observation inside an overall failed
catalogue, not complete stage acceptance or installed closure.

## The exact query preserves repeated catalogue rows

The existing policy at line303 projects classid, objid, objsubid, refclassid,
refobjid, refobjsubid and deptype directly from pg_catalog.pg_depend. Its fixed
predicate selects dependent objects in object_roots, funcs or rels. It uses IN
over UNION sets, not a joining outer FROM that multiplies rows. The exact query
appears once in current pinned policy and once in actual request005 dependent.sql.
Private saved-data-readback.json retains its exact text/hash and provenance.

The current ORDER BY covers the six numeric fields and omits deptype. That does
not cause the observed identical seven-field duplicates. It leaves different
dependency-code ties without a complete deterministic protocol order. A future
multiset key must include all seven fields and explicit bytewise code order.

The current validate_catalogue line401 requires canonical-row uniqueness for
every section. PG17's dependency catalogue has no separate row OID and its
declared lookup indexes are nonunique. Neither ctid nor a synthetic ordinal
would supply historical object authority. The protocol should preserve the
projected multiset, without inventing physical tuple identity.
[REL_17_6 pg_depend.h](https://raw.githubusercontent.com/postgres/postgres/REL_17_6/src/include/catalog/pg_depend.h)

## All24 repeated tuples map to eight captured policies

All repeated dependent classids are3256, identified as pg_policy by the
REL_17_6 catalogue header. All have deptype n and dependent subid0. Referenced
classes are1255 or1259, identified as pg_proc and pg_class by their headers.
The private derived mapping resolves every affected policy, relation, referenced
function and column against the saved allowed catalogue rows. No discovered
identity, body or definition becomes SQL input.
[pg_policy.h](https://raw.githubusercontent.com/postgres/postgres/REL_17_6/src/include/catalog/pg_policy.h),
[pg_proc.h](https://raw.githubusercontent.com/postgres/postgres/REL_17_6/src/include/catalog/pg_proc.h),
[pg_class.h](https://raw.githubusercontent.com/postgres/postgres/REL_17_6/src/include/catalog/pg_class.h)

| Saved relation | Saved UPDATE policies | Repeated tuple groups |
| --- | --- | ---: |
| public.invoicing_clients | invoicing_clients_update; invoicing_clients_writer_only_update | 4+2 |
| public.invoicing_engagements | invoicing_engagements_update; invoicing_engagements_writer_only_update | 4+2 |
| public.programs | programs_update; programs_writer_only_update | 4+2 |
| public.projects | projects_update; projects_writer_only_update | 4+2 |

Each policy has both saved expressions present, with identical rendered USING
and WITH CHECK text. Each first policy repeats one auth.uid() dependency and
three relation-column dependencies. Each writer-only policy repeats one
workspace_member_can_write(uuid) dependency and one relation-column dependency.
These two functions remain unreviewed captured identities with NULL raw
definition_data. Their metadata does not authorize raw body/config exports.
These financial relation names are observed metadata, not a new billing lane.

CreatePolicy and AlterPolicy in REL_17_6 record dependencies for the two
expressions in separate calls. recordDependencyOnExpr deduplicates the references
collected by one call; recordMultipleDependencies does not reject existing
duplicates. Thus equal references in two stored expressions can yield identical
normal-dependency entries. The eight saved equal-expression policies are
consistent with that mechanism. This is upstream-source inference, not proof
of the precise CREATE/ALTER/restore history or a verified installed binary.
There is no corruption or hostile-writer allegation.
[policy.c](https://raw.githubusercontent.com/postgres/postgres/REL_17_6/src/backend/commands/policy.c),
[dependency.c](https://raw.githubusercontent.com/postgres/postgres/REL_17_6/src/backend/catalog/dependency.c)

The PG17 manual describes dependency relationships and their type-specific
drop semantics. Its allowance for multiple relationships alone does not prove
identical seven-field multiplicity; the insertion code supplies that missing
source evidence. Nor does pg_depend claim to contain every possible relationship.
The new representation cannot turn it into complete PL/pgSQL, dynamic SQL,
type/output/operator/cast, incoming-reference or opaque-extension closure.
[PG17 pg_depend](https://www.postgresql.org/docs/17/catalog-pg-depend.html)

## A separate parent correlation conflict needs root disposition

Exactc20c outer.py lines115–116 require one INV suffix in manager-wait text.
The saved stream starts with the fixed unit name and lacks that suffix. Current
failure stops on the manager's nonzero result before correlation, so this is
not the recorded cause of this attempt. Source inspection indicates an unchanged
parent could later refuse a fully completed capture at
one-actual-catalogue-invocation under the same reporting format.

The independent self-ACK supplies the actual INV in this attempt. Do not insert
it into the wait stream, infer a missing suffix, adopt post-show defaults or
silently change the parent. This is a distinct prospective source/protocol
conflict. Root must dispose of it separately before a future operation contract
can claim to accept that reporting format. No parent implementation or new
correlation control is bundled into this assessment.

## Full proof reads preserve custody without copying the corpus

I read the complete latest independent3003b37c operation REPORT,32,780 bytes,
SHA5612ac848116bea43b1edf390c8a6e2ca52249923f23a271ac29565e09a9b21b;
the full41b36835 source REPORT; and exactc20c REPORT/PARENT_RECIPE. Their earlier
absent-authority statements remain historical source-stage observations.
Actual later root publication and failed native records are additive evidence,
not retroactive edits or a reusable grant.

The full risk decision/evidence, SOURCE_PREFLIGHT_03, publication intent/receipt,
dispatch intent, FAILED_CAPTURE_AUDIT, PROTOCOL_AUDIT and68-entry failed manifest
are read as data. All68 manifest file descriptors and five published authority
records match current selected bytes/modes/UID/GID. The new private readback
records81 distinct selected files. It traverses all1,610 preflight descriptors
and463 historical Git descriptors as data, rather than rehashing all1,610 source
bodies. Root's prior1610-file recheck remains a retained root observation.
No old request, SQL body, full catalogue or campaign corpus is copied.

The root metadata-reader errors remain explicit. One reader wrongly required
live HEAD=f8 despite later142 review-only additions and preserved appd577.
Another treated a mixed1,126-entry ledger as entirely repository-relative.
Root's corrected record distinguishes463 historical repository blobs from663
external evidence files and retains421 migrations. Those were reader errors,
not actual source-pin mismatches or native diagnostics. Author GitHub anchor
views initially returned navigation; raw upstream views supply the actual
research evidence. Retained documentation snapshots are tool-rendered excerpts,
not hashes of original upstream source-file bytes.

## Ownership and unresolved limits stay fixed

The assigned b88 checkout starts clean at c20c51fcbb76d8ad394dfa7eedf8b0de2368aa50,
assigned app3e85cdc3916a81260bebc96c86ced4fd2c76b168. Only this NEW public
directory and matching NEW private root are owned. No nested agent runs. A0
authority remains sourcef8/appd577/connector228/all421 and target
openplan_a0_limit_c730358675ac8bb47ac15fdd/OID6227945/system7683856985084612646.

All full383/current382/history421/exact18/full027/scope450162, namespace/on/
same-pipe/phaseACK/no-wire/source pins and original R6/map17/native18 provenance
remain unchanged. Both native failures, failed pure trials, permanently failed
R5/R3 targets and protected source419/source607/demo3000/helpers/canonical3
remain fenced and immutable. No source/role/grant/config/target repair occurs.

Raw2215/unique2191 are failed-capture observations, never an accepted baseline,
expected future count or closure oracle. Physical kind/OID history, source
sequence log_cnt/is_called equivalence, named/default ACL mapping, identical
recreation and adversarial digest resistance remain unproved. Original027 caller
path/rendering parity remains unproved; mismatch must metadata-only refuse the
unchanged original oracle. No unknown definition/config is exported to diagnose it.

Three RR transactions remain separately consistent, not globally atomic. Database
work is outside the512MiB/CPU50/Tasks64 unit. Blocking filesystem I/O and parent
timers do not prove backend death. sourceClosureComplete=false and
fixtureLaunchable=false remain unconditional. No new native proposal, consumer,
control, pure request, admission, commit, source join, push/PR/main or release is
created. Root's protocol choice and separate correlation disposition come first.
