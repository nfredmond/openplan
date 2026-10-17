# Dependencies retain every projected occurrence as a counted multiset

October16,2026. Source preparation only. Root selects Option A from the frozen
dependency-multiplicity assessment. No native or pure permission follows.

The complete dependency section has exactly seven fields: status, rawCount,
uniqueCount, rawLimit, uniqueLimit, keys and rows. status is complete; both
limits are the integer8192. Counts are non-Boolean integers with
0<=uniqueCount<=rawCount<=8192. A refused status always refuses. Server refusal
uses the same field set, actual full counts, fixed limits and empty vectors.
No new byte allowance or fallback is introduced.

K contains classid,objid,objsubid,refclassid,refobjid,refobjsubid,deptype, in that
order. The four OIDs are positive non-Boolean integers at most4294967295.
Subids are non-Boolean int4 values, including0 and negative system-column
numbers. deptype is exactly one of n,a,i,P,S,e,x. Both paths sort numeric fields
numerically, then the single ASCII code byte. Qualified pg_catalog.ascii with
pg_catalog.text casts supplies the SQL tie-break; Python tuple ordering agrees
for this explicit ASCII alphabet. No ambient collation supplies the order.

Each manifest element has exactly tuple and multiplicity. tuple is a seven-item
list. Each payload row has exactly the seven named fields and multiplicity.
Multiplicity is a positive non-Boolean integer. Both positive sums equal the
bounded rawCount, which also bounds every multiplicity without an independent
or redundant upper-limit exception.

The producer uses four fixed source paths in the same catalogue query:

1. dependency_raw counts all selected pg_depend rows before limits or grouping.
2. dependency_unique counts all seven-field groups before any candidate LIMIT.
3. dependency_keys independently groups the seven fields, projects K and count,
   orders all seven fields and applies LIMIT8193.
4. dependency_rows uses the separately reviewed grouped seven-field projection,
   orders all seven fields and applies LIMIT8193.

Each path retains the original fixed dependent-object predicate. It neither
joins raw entries into repeated result rows nor drops multiplicities with
DISTINCT. Counts cover the full source, not a truncated input. The producer's
complete branch requires both full counts in bounds, both candidate lengths
equal uniqueCount and each multiplicity sum equal rawCount. Both vectors have
explicit aggregate ordering. Metadata-only refusal omits all vector entries.
Source CTE/CASE wording does not prove native evaluation order or database cost.

The consumer checks exact schema, status, typed limits/counts/lists, both
cardinalities, every K and multiplicity, strict ordered K uniqueness on both
paths, both sums and full typed K/multiplicity vector equality. The sum/equality
conditions form one logical counted-manifest guard. Redundant conditions are
not claimed as independently killable guards. Empty capture is explicit0/0,
empty keys/rows and zero sums. Multiplicity greater than2 is supported.

Only after that accounting does dependency_payload return a normalized view of
unique seven-field tuples to the unchanged generic section guards. Its count
is len(unique rows); the stored wire section retains full rawCount and all
multiplicities. The canonical-row uniqueness, row/field/type/bound guards remain
unchanged for every other section and also protect the normalized dependency
tuples. A repeated grouped K with a different multiplicity is still invalid.

The existing dependency raw8192 ceiling, aggregate stdout8MiB, zero accepted
stderr/64KiB bound, input2MiB and generic row32KiB bounds remain. Trigger2048/
2049,2MiB inner/8KiB expression bounds remain unchanged. Numeric/ASCII manifest
entries are structurally small; no new manifest-specific byte cap is invented.
Full-map/history421/exact18/full027/scope450162/current382, namespace/on/UTF8/
phaseACK/same-pipe/no-wire privacy and original source oracles remain exact.

New private ROOT and native unit names are mechanical, never old-attempt reuse.
Controller catalogue.py and transport stay byte-identical to2ef9/5eda. No parent
executable is created or modified in this packet. All original native attempts
stay FENCED/UNKNOWN,006/007/complete absent, AFTER/backend death unassessed.
Observed2215/2191 is not a future baseline. Both closure/fixture flags stay false.

Independent paths detect inconsistent projection faults. Consistent corruption
of both paths and all counts remains a source/trust blind category. This protocol
does not establish full installed closure, physical tuple identity, native parser
or JSONB behavior, type/output/extension safety, resource caps on the DB server,
global atomicity, RLS/Auth/provider acceptance or permission for a successor.
