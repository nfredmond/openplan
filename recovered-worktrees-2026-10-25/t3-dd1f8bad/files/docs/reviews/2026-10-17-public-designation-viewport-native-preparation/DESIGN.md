# Native viewport proof design, source only

This packet defines a bounded native proof for the joined source at
`6961a8dd6e92ec7787445b54f2357230a3f930d3`, application tree
`fa58f935d012d01da7738cc3a3351c51d2804bab`. It contains no fixture SQL,
consumer, harness, runner, request, grant or operating authority. No native
subject runs during preparation. ROOT must resolve the bootstrap boundary
before authorizing executable fixture source.

## The source boundary precedes a runner choice

The repository defines application migrations but does not completely define
the Supabase platform bootstrap. It relies on external `auth.users`, `auth.uid()`,
platform roles, schema privileges and default ACLs. Migration 1 creates PostGIS
without an explicit schema. Migration 426 explicitly calls `public.ST_MakeEnvelope`
and `public.ST_AsGeoJSON`. Source convention does not establish an installed
extension namespace, role flag, owner or permission.

The existing restore drill creates two Supabase stacks, publishes ports, creates
an Auth account through HTTP, transfers archives and Storage objects, and runs
the broad live-RLS suite. Its workflow allows 90 minutes. It also suppresses
some cleanup failures and has retries. It is useful dependency evidence, but
it is outside this proposed proof and must not become its runner by substitution.
The existing live catalog helper discovers an already published local database
port. Its contract stack allowlist names older fixtures. Neither selects a new
target for this lane.

Two source options remain explicit. **No option is admitted or selected here.**

| Option | Required source before fixture authoring | Maximum defensible tier after a future accepted run |
| --- | --- | --- |
| Full fresh application chain | Exact platform bootstrap source and role/auth/extension provenance, all 425 joined predecessor migrations including corrected 424, bootstrap seed and job footprint, then exact 426 | Fresh-chain application plus selected native RPC/role observations. Installation, upgrade and recovery claims still require their own complete contracts. |
| Selected GIS dependency fixture | Independently reviewed object-by-object transcript of current columns, constraints, indexes, policies, helpers and triggers, plus authentic pinned platform bootstrap implementations | Selected-schema PostGIS and invoker/RLS behavior for the declared objects. No full-chain installation, upgrade, all-app RLS, migration history or retained-context claim. |

Prefer the full-chain source boundary when an authentic bounded bootstrap can
be established. A reduced fixture requires ROOT's explicit disposition before
source is written. Do not recreate `auth.uid()` as an expected-value stub, invent
role flags, drop inconvenient constraints, disable triggers, move PostGIS, or
repair old objects to make either option work. Full-chain bootstrap cost and
all platform-generated rows remain unknown. A source transcript without the
later GIS triggers is not the selected-schema option described here.

## Three native purposes have separate outcomes

1. Parse and call exact migration 426 on an identified PostgreSQL/PostGIS target.
   Check canonical inputs, explicit refusals and native result types.
2. Observe actual two-dimensional feature-envelope overlap, symmetric seam edges,
   unique row counting, one-statement count/draw behavior and all-or-none caps.
3. Observe actual function ACLs and underlying RLS using measured nonowner,
   nonsuperuser, non-BYPASS roles and actual membership rows.

These purposes do not establish native 424 retained context, M1 context commands,
SDK/PostgREST transport, real Auth/JWT sessions, public publication authorization,
performance, a full build, desktop or 390px journeys, practitioner acceptance,
hosted operation or release readiness. SQL settings used to exercise `auth.uid()`
are controlled request context, not authenticated sessions. Passing one purpose
cannot replace another. A single STABLE function statement gives a source basis
for one snapshot; this finite serial fixture does not test concurrent revocation
or concurrent feature changes.

The full v1 contract remains unchanged: all fifty states and DC, California
depth, explicit territories, sovereign tribal and overlapping authorities,
worldwide extension, and separate nationwide scientific validation. Synthetic
longitude/latitude coordinates describe geometry only. They imply no agency,
jurisdiction, legal applicability, adoption or geographic coverage.

## Current source controls the fixture

Read `FOOTPRINT.md` with the in-place source pins. The three GIS tables originate
in migrations `20260812000015` and `20260812000016`. Later workspace bindings add
composite layer/workspace foreign keys. Review/reporting migration
`20260823000007` adds feature hashes and finalized-row guards. Migration
`20261016000011` replaces the finalized version/feature guard bodies to account
for owning-scope cascades. The native fixture must preserve these bodies and
their actual trigger attachments.

`workspace_gis_features` has a UUID primary key, a unique `(version_id,
feature_index)`, nonnegative index, non-null SRID 4326 geometry, object properties,
world-coordinate checks and a GiST geometry index. It has no UPDATE policy or
authenticated UPDATE grant. Stored geometry stays canonical; viewport wrapping
does not rewrite geometry or stored extents. `&&` means envelope overlap, so a
wide multipart envelope may match an empty gap between its components. The
independent oracle deliberately includes that result.

The old bbox RPC and all old callers remain unchanged. Its old comment about
there being no service-role path does not override its explicit grants. Both
the feature table and 426 grant service_role access. Whether that role bypasses
RLS must be measured, not inferred from its name or a historical comment.

## Finite independent outcomes

`EXPECTED_RESULTS.json` declares the synthetic objects, exact identity rules,
16 main geometries, cap cohorts, ordered ID sets, validation cases and role
observations. Expected sets are manually declared from fixture coordinates and
envelopes. They are not produced by calling the RPC, copying the next response,
or using a second query with the same predicate as an oracle.

The original finite baseline has 25 geometry calls, 36 invalid-input calls and
10 role calls in nine role rows, including separate service A/C calls: 71 RPC
calls. The harmless variant runs that baseline first, followed by original71,
then seven wrong-behavior calls and seven restored affected calls. This proposes
156 function calls total, not an arbitrary role-by-geometry cross-product.
Metadata/catalog/setup/cleanup commands remain unselected until closure is
accepted. This count is not an approved process count or operating request.
Membership/definition changes within each variant must roll back so the next
original starts from the declared fixture, without reseeding or adding actors.

The source public-map draw cap is 1000: twice the shared map cap500. The native
limit500 case is an additional smaller-limit observation, not a claim that the
public loader uses500. SQL limit1001 is deliberate native-only coverage beyond
the source PostgREST max_rows1000 setting.

Native calls take canonical coordinates. World copies such as `[170,190]` are
source-level camera-to-wire examples only. Their native observations call the
declared canonical wire tuple. A separate negative case sends the raw
out-of-range tuple and expects 22023. No SDK or camera runs in this design.
Full-world normalization occurs before modulo in the browser helper and keeps
latitude. Native SQL receives `[-180,south,180,north]`; it does not normalize
arbitrary world copies.

For a drawable result, require each exact ID once, the expected order by
feature_index, all five result fields, expected geometry/properties, and the
same int8 matched_count on every row. For zero or over-cap results require
exactly one row, four NULL draw fields and the exact count. A missing row is
not a zero result. A cap is a draw limit, not a count limit. Geometry comparison
uses declared coordinates and geometry types, not incidental JSON key order or
server-generated hash bytes. Native JSON/text decoding and int8 representation
must be pinned in the later consumer contract.

The source's lateral subquery orders by index. A later consumer should preserve
and audit returned ordinality rather than silently sorting a wrong result into
the expected order. This design expects that order for the finite fixture;
native observation may expose an ordering limit. It is not a general claim
that an unordered outer SQL query guarantees order under every execution plan.

## Selected sensitivity controls remain prospective

First apply a harmless SQL comment to a private variant and require the complete
selected baseline to survive. Then use the original definition. For each named
fault below, require the exact named assertion and full expected result footprint,
roll back the variant, and rerun the original affected case. Preserve variant
bytes, unique source anchor, actual definition hash and all result rows before
classification. No original migration or old database object is edited.

| Fault | Exact intended source change | Independent expected failure | Blind category |
| --- | --- | --- | --- |
| WESTERN_WINDOW | Replace only `OR f.geom && w.western` with an always-false OR operand | `NATIVE_WESTERN_WINDOW_IDS`, wrapped set loses A02/A04/A16 | Other longitude and geometry predicates |
| POSITIVE_SEAM | Replace only the positive_seam OR operand with false | `NATIVE_POSITIVE_SEAM_IDS`, negative seam view loses A03 | Non-seam ordinary/wrapped behavior |
| NEGATIVE_SEAM | Replace only the negative_seam OR operand with false | `NATIVE_NEGATIVE_SEAM_IDS`, positive seam view loses A04 | Non-seam ordinary/wrapped behavior |
| PARTIAL_CAP | Replace only the draw LIMIT CASE with p_limit | `NATIVE_CAP1001_SENTINEL`, 1000 rows draw instead of one sentinel | Performance and transport truncation |
| VERSION_SCOPE | Replace only `f.version_id = p_version_id` with true | `NATIVE_VERSION_SCOPE_IDS`, member sees other readable versions | FK integrity and unrelated workspace tables |
| INVOKER | Change only SECURITY INVOKER to SECURITY DEFINER in the private 426 definition | `NATIVE_NONMEMBER_RLS_IDS`, nonmember sees A rows if measured owner bypass applies | JWT/session legitimacy and every other role/ACL change |
| NULL_LIMIT | Remove only `OR p_limit IS NULL` | `NATIVE_NULL_LIMIT_REFUSAL`, explicit 22023 is absent | Other invalid-input branches |

The invoker control is conditional on an independently established bypassing
function owner and non-forced feature RLS. If that cannot be grounded, stop
source preparation before substituting a different fault. All control fixture
and result guards later authored need their own harmless survivor, intended
wrong behavior and restored-original check. Parser/setup errors, wrong SQLSTATE,
wrong reason, timeout, incomplete output, backend death or cleanup failure are
failures/unknowns, never named kills. A classifier must reject a 42601 syntax
error and a wrong-message P0001 record as negative classification data.

No giant cross-product is proposed. The selected rows in EXPECTED_RESULTS are
the finite contract. Additional geometry types, invalid geometry, empty geometry,
concurrent mutation, every constraint violation and every policy command remain
unassessed unless separately selected and controlled. Native controls do not
replay the old pure campaign.

## ROOT coverage crosswalk

| Requirement | Design destination | Present tier |
| --- | --- | --- |
| SOURCE-CHAIN | PINS, full-chain/selected-schema choice above | Source only, bootstrap hold |
| NATIVE-IDENTITY | PREREQUISITES, actual catalog and role/owner inventory | Unknown |
| CANONICAL-VALIDATION | EXPECTED_RESULTS validation rows | Source-inferred expected results |
| WRAPPED-UNION | A cohort and wrapped query | Proposed native observation |
| SEAM-SYMMETRY | Positive/negative seam views and aliases | Proposed native observation |
| UNIQUE-ROW-COUNT | A06 overlaps both windows; A01/A08 equal geometry | Proposed native observation |
| CAP-SENTINEL | Exact 1000/1001 and limit-zero cohorts | Proposed native observation |
| VERSION-WORKSPACE | Versions A/B/C and measured role cases | Proposed native observation |
| INVOKER-ACL | Actual ACL/owner/RLS/context contract | Bootstrap and native hold |
| NATIVE-SENSITIVITY | Seven named faults above | Unexecuted design |
| TRANSPORT-UI | Separate SDK, HTTP and identified browser work | Held, outside this fixture |
| PERFORMANCE-CUSTODY | Finite custody design; performance separate | No performance or native custody result |

## History stays dated

Units 01 through 05 remain permanently failed. Unit03's accepted 18-command
prefix remains historical; rejected command19 stays rejected. Unit05 accepted
no new Node result and its first command is not adopted. Unit06 ran once and
ROOT accepted the focused pure/mocked tier: 187 final passes, 41 skipped loader
tests, 13 named faults with 36 AssertionErrors, 38 in-process controls, four SQL
byte controls, and scoped types/lint/direction. Those SQL controls execute no SQL.

The 453-byte parent reader does not inspect finite23; ROOT's full raw saved-data
audit is that semantic boundary. Preserve the three exact outcome-regex
amendments, lack of per-case raw mutated source capture, reader corrections,
sampled rather than independently final whole-unit peak, donor/lockfile parity
limits, owner/ACL unknowns, unbounded filesystem I/O, no hard artifact quota and
direction reminders. The initial outputFile audit HOLD and corrected audit are
metadata reader history, not a subject failure or replay. All A0 native failures
and unassessed backend-death causes, M1/KI025, scientific, installation, Auth,
hosted, browser, practitioner, main and release holds remain.
