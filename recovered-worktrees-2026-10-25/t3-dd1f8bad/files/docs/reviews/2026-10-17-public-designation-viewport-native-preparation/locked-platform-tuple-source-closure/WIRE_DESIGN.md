# Exact literal JSONL fits each cap case, not one combined baseline stream

This is a producer/byte design. No producer, consumer, SQL wrapper or harness is
implemented. The private literal data comes from the frozen independent fixture
rules, never from the function under test. No geometry predicate is evaluated.
The source cap remains262,144 bytes per client stream.

## Proposed native row representation

Output is UTF-8 without BOM, one JSON object per LF-terminated line. No CR,
header, aligned table, command tag, pager, array wrapper or extra blank line is
part of the contract. Unexpected stdout or truncated output stops the case.
Diagnostics have a separate bounded stream; their complete size is not proved
by these success-data calculations.

Each successful returned row contains exactly these keys, in this order:
`id`, `feature_index`, `geometry_geojson`, `properties`, `matched_count`.
Top-level punctuation contains no spaces. UUID uses native JSON string encoding;
feature_index uses its native int4 decimal token; geometry and properties use
their native JSONB text values without geometry rewriting. Count uses native
int8 decimal text, encoded as a JSON string. No floating conversion or JavaScript
Number step enters that path. Null draw fields stay JSON null.

The intended native producer constructs those five fields from the actual
returned row. It uses PostgreSQL's UUID/int4/int8 output and JSON/text encoders;
it does not substitute expected IDs, geometry, counts or properties. JSONB's
nonindented text representation contributes comma/colon spaces within nested
values. The data calculation fixes those bytes separately from top-level
punctuation. Actual producer/tool/PostGIS compatibility remains unproved.
The pinned PostgreSQL17.6 JSONB formatter source emits comma-space and
colon-space in nonindented mode and sends numeric values through numeric_out.
That supports this spelling at source level; it does not prove the selected
image or a future producer uses the reviewed bytes.

For example, E row1's properties are literally `{"row": 1, "fixture": "E"}`.
Its geometry is literally `{"type": "Point", "coordinates": [175, 0]}`.
The count is `"1000"`, including quotes. Main A rows retain every original
property, including the synthetic private_note. B01/C01 keep their original
fixture properties. E/F rows use exactly `{"fixture":"E"|"F","row":n}` as
data, where n is the declared decimal row number. The private literal file
expands all2019 rows with exact IDs, feature indexes, geometry/property values,
native-style text spellings, byte counts and hashes. This completes previously
unspecified E/F property keys without editing frozen EXPECTED_RESULTS.

The future comparison remains typed JSON equality for geometry/properties, as
the original design requires. Key-order spelling is not a new geographic or
semantic oracle. Raw bytes must still be preserved. Returned order is retained;
no consumer sort repairs a wrong result. Observing this finite order would not
establish an outer ORDER BY guarantee for all plans.

## Case framing and refusals

A case begins with `{"kind":"begin","case":"<exact-name>"}` and LF.
Successful raw rows follow. The end line has keys `kind`, `case`, `rows`, with
kind `end` and the actual materialized row count as a JSON integer. End counts
cannot be copied from expectations. Count-only responses still contain one
complete raw row with four null draw fields.

An expected refusal emits one line with keys `kind`, `sqlstate`, `message`.
Kind is `refusal`; code and full message come from native diagnostics. End rows
is zero. Generic process failure is not a refusal. Producing structured native
diagnostics, preserving raw stderr and detecting incomplete framing require
later controlled source implementation. Parse/setup42601, wrong-messageP0001,
unknown exceptions, import/config failures, truncation and cleanup errors
remain STOP, never named kills.

For selected wrong behaviors, preserve the full actual result before the
independent named assertion. A future native design may need a scoped capture
relation to retain actual row ordinality, then emit rows before classifying
the assertion. That would add temporary-object writes to the future footprint
and needs review. It must not call the subject a second time, fabricate a
response or hide an unexpected row. No capture SQL or function is authored now.

## Exact stdlib data calculations

The inline calculator serializes declared literals and expected ID vectors.
It does not import project code, evaluate SQL, emulate PostGIS or run a test.
Private `LITERAL_BYTE_CALCULATION.json` records all71 baseline vectors, seven
source-inferred wrong-result vectors and seven restored affected cases.

| Declared response | Raw row bytes | Framing bytes | Total bytes | Headroom under262,144 |
| --- | ---: | ---: | ---: | ---: |
| E,1000 complete rows |192,783|96|192,879|69,265|
| F,1001 complete rows |192,978|108|193,086|69,058|
| All71 baseline cases combined | Includes every complete case | Included |439,191| Exceeds by177,047 |

The two complete expected JSONL streams are retained privately as DATA with
hashes. The1001 over-cap case with limit1000 remains a one-row sentinel; the
separate native-only limit1001 case retains all1001 rows. No row pruning,
property omission, case removal, count-only substitute or cap widening occurs.

The harmless71, original71, seven faults and seven restored calls still total156
RPC calls. Their declared response bytes total1,095,657 before named-control
diagnostics and other receipts. This total is not a single allowed stream and
is not an artifact quota. The largest selected wrong-result vector is the
partial-cap fault's1000 F rows. Version-scope removal instead produces an
over-cap sentinel with a source-inferred count2012 in this declared fixture.
The INVOKER vector remains conditional on measured owner bypass. None of these
wrong-result values is an observed kill.

## The fixed cap exposes a process-mapping hold

Each selected literal case fits one262,144-byte stream. A combined baseline
does not. No physical client/process grouping is selected in this packet.
Logical frame resets cannot reset a physical stream's retained/observed byte
counter. Splitting requires an explicit future process/custody/resource plan;
the156 RPC count does not approve156 processes or additional setup commands.

Unexpected values can exceed the declared literal bound. Such a response must
stop as incomplete/over-budget, not be called a successful case or a named
fault. Actual stderr, notices, stack context, encoding, buffering, flush order
and producer output remain unmeasured. The general RPC has no geometry/JSONB
byte ceiling. These calculations admit no global size or performance claim.
