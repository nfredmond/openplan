# Preserve every dependency occurrence within the existing raw-row bound

This document proposes a source contract. It implements no consumer, SQL,
controller, harness, window or admission. Root selects a contract before any
dependent authoring. No count from the failed capture becomes a future oracle.

The shared requirement is a complete bounded multiset of the exact seven-field
projection. Its key K is classid, objid, objsubid, refclassid, refobjid,
refobjsubid, deptype. Equal K values may occur multiple times. A representation
is lossless here when it preserves K and the exact number of each occurrence.
It does not preserve physical tuple location, insertion order or DDL history.

## Option A: counted tuples with an independent ordered manifest

Recommend this option. It avoids expanding repeated payload rows while retaining
their exact multiplicities. The dependency section has an exact dedicated schema:
status, rawCount, uniqueCount, rawLimit, uniqueLimit, keys and rows. Complete status
requires rawLimit=8192 and uniqueLimit=8192. rawCount is the full ungrouped count;
uniqueCount is the full count of seven-field groups. Neither is inferred from a
LIMITed response.

Rows contain all seven named fields plus multiplicity. Keys contain a fixed
seven-element tuple plus its independently projected multiplicity. The manifest
and row projections use separately reviewable fixed source paths with the same
original dependent-object predicate. Grouping covers every K field, including
deptype. A distinct-only payload without multiplicity is not this option.

Prospective acceptance gates are:

1. Exact outer/row/manifest shapes, strict duplicate-JSON-key rejection and no
   nonfinite numbers. Counts and multiplicities are integers, never Booleans.
   rawCount and uniqueCount are between0 and8192. uniqueCount<=rawCount.
2. Four object/catalogue OIDs are positive non-Boolean values within the OID
   range. objsubid/refobjsubid retain signed int4 semantics, including0; they are
   not OIDs and must not receive a positive-OID rule. deptype is one reviewed
   PG17 ASCII code, preserving its exact case. An unknown code refuses rather
   than being silently mapped, merged or learned from this failed data.
3. Keys and rows are ordered by all seven fields, with an explicit bytewise
   dependency-code tie-break. Numeric fields compare numerically. The exact
   server expression for the code order must be source-reviewed, with qualified
   helpers/casts and a matching client order. Do not rely on ambient collation.
4. Strict K uniqueness holds in both manifest and grouped rows, regardless of
   multiplicity. Every multiplicity is positive and at most8192. A repeated K
   with a different multiplicity is still an invalid repeated grouped key.
5. len(keys)==len(rows)==uniqueCount. The complete ordered K/multiplicity
   vectors from the two paths match exactly. Both sums of multiplicities equal
   independently counted rawCount. Empty capture has0/0, empty lists and sum0.
6. Raw count and unique count remain bounded independently. Candidate grouped
   paths use LIMIT8193 sentinels. No grouping before a truncated raw input, no
   silent omission of a group, no max-multiplicity2 assumption, no new count-only
   digest and no replacement baseline is permitted.

The generic uniqueness rule remains unchanged for other sections. Dependencies
gain a dedicated multiset producer/consumer boundary, rather than an unconditional
skip of catalogue-duplicate-row. The dedicated rule is stricter about grouped
keys, multiplicity and manifest agreement. This is a real prospective guard
change that will require its own later source/control disposition and finite
pure grant. No such controls are authored or run now.

The mathematical reconstruction of2215 occurrences from2191 saved keys is an
explanation of failed data only. Prospective acceptance allows any in-bound
multiset satisfying the typed contract, not just this particular histogram.
Multiplicity has no new dependency-drop meaning or priority; it records the
number of projected catalogue entries.

## Option B: full raw rows plus independent counted-run manifest

This alternative keeps every original seven-field row, including repeats. The
dependency section carries status, rawCount, uniqueCount, rawLimit, uniqueLimit,
rows and runs. Full counts and limits have the same meanings as Option A.
Rows sort nondecreasingly by full K. Runs independently project strict ordered
unique K and positive multiplicity from the untruncated source.

The client requires len(rows)==rawCount, len(runs)==uniqueCount, typed keys and
strict run order, and sum(run multiplicities)==rawCount. It derives run lengths
from the actual raw row list and compares the entire resulting K/multiplicity
vector with the independent run manifest. A missing occurrence, extra occurrence,
wrong tuple, changed multiplicity, duplicate run or incomplete tie-break refuses.
All candidate paths use8193 sentinels and preserve the same raw8192 ceiling.

This option changes the original raw-row representation less. It sends repeated
rows plus a near-unique manifest and requires a run-length comparison. Its wire
cost is greater than Option A for high multiplicity. The original aggregate8MiB
bound may refuse; that is an allowed refusal, not a reason to raise it. Raw
rows without an independent run manifest are a weaker alternative and are not
recommended as a guard-removal shortcut.

## Both options retain limits and scope

Neither option changes the existing native seven requests, three RR captures,
full383/current382/history421/exact18/full027/scope gates, namespace/on/UTF8/
same-pipe phaseACK ordering, raw-definition allowlist or conditional no-wire
policy. All captured definitions remain data, never SQL input. The dependency
query retains its original selected outgoing closure; it does not discover
arbitrary referenced objects, execute captured names or claim installed closure.

The original dependency8192 limit continues to count raw entries, even when a
grouped representation is shorter. Each row or manifest element remains within
the32KiB canonical row ceiling. The trigger protocol keeps its own2MiB inner/
2048-count/2049-sentinel/8KiB-expression rules. Native aggregate stdout8MiB,
stderr64KiB with zero accepted stderr and input2MiB stay unchanged. No new
dependency-specific byte allowance, paging, fallback or count widening is proposed.

The added vectors count toward actual outer wire bytes. No native size forecast
or PostgreSQL JSONB rendering equivalence is claimed from a Python serializer.
Server COUNT/GROUP/sort work can scan more than the returned sentinel list and
remains outside the unit cap. CTE/CASE/materialization wording would describe
source composition, not prove parser/planner evaluation order or resource cost.
All added SQL grammar and namespace qualification need their own source review.

Independent manifest paths detect inconsistent producer paths and selected
payload omissions. They do not detect a server or source predicate that
consistently corrupts both paths and every count. That blind category remains
an explicit source-review and trust boundary, not solved by a new self-derived
hash. Equal endpoint codes with different deptype values remain distinct keys.
Unknown referenced closure stays unresolved; a numeric key is not execution
authority or proof that every referenced definition is captured.

## Rejected shortcuts and separate decisions

Removing the universal uniqueness assertion would stop detecting accidental
duplicate payload rows in every other section. SELECT DISTINCT alone would
erase the24 observed extra occurrences and replace raw2215 with unique2191.
Either would turn a failed protocol observation into a weaker undocumented
contract. Adding ctid or a row number would invent a different physical identity
and would not explain the semantic multiset. None is proposed.

Root must select Option A or B before implementation and decide separately how
a future parent handles a manager-wait stream with no INV suffix. The existing
c20c parent requires that suffix; this saved attempt instead identifies INV
through independent self-ACK. A dependency correction cannot silently repair,
fabricate or waive that parent contract. No fresh native proposal or review
grant follows from selecting a representation. Both failed attempts remain
fenced, final AFTER/backend death unassessed, and closure/fixture flags false.
