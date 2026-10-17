# One complete trigger envelope preserves exact server text

This source implements root's Option A selection in `/home/nathaniel/.local/state/openplan/a0-trigger-protocol-root-selection-20261016/decision.json`. It supplies no runtime grant, native admission or retry. The original failed128-bound attempt remains failed and fenced. This package uses a new ROOT and unit while retaining the original source/actual18 target authority.

## Complete and refused entries have different fixed shapes

A complete trigger entry has exactly `status`, `count`, `limit`, `byteLimit`, `serializedUTF8Bytes` and `serialized`. Status is `complete`, limit is2048 and byteLimit is2097152. Count is a nonnegative non-Boolean integer at most2048. Serialized is the exact server JSONB text returned as an outer JSON string. Its inner object has exactly `count`, `limit`, `keys` and `rows`.

The server measures `octet_length(convert_to(serialized,'UTF8'))` after constructing the final inner JSONB text. The client encodes the decoded string to UTF8, checks the2MiB bound and exact typed length equality before parsing it. The existing strict duplicate-key/nonfinite parser reads that string. It requires exact fields, counts, limits, ascending distinct positive non-Boolean OID keys, row cardinality and ordered row-OID correspondence. The original canonical32KiB row and8KiB structural definition checks still run independently.

The complete outer string undergoes ordinary JSON escaping. Its quotes, backslashes and framing all count against the unchanged aggregate8MiB transport limit. Inner length is not a substitute for wire length. Aggregate stderr remains64KiB with zero accepted stderr.

A refused entry has exactly `status`, `reason`, `count`, `limit`, `byteLimit` and `serializedUTF8Bytes`. Status is `refused`; reasons are count, cardinality, row, expression or bytes. The measured size is NULL when no inner text is constructed. It contains no rows, keys, trigger definitions, raw function bodies or configuration. Static reason literals plus a bounded bigint count/size make this descriptor less than4KiB; the consumer independently bounds its canonical encoding and always refuses it. It cannot become an accepted empty trigger set.

## Count, keys and payload use reviewed fixed projections

`trigger_count` counts the complete fixed `pg_trigger` relation predicate. `trigger_keys` independently projects ordered OIDs, limited to2049. `trigger_rows` uses the original11-field trigger projection and the same relation predicate, also limited to2049. Candidate rows and keys therefore have an N+1 materialization bound. Internal triggers remain included and no constraint/function grouping occurs.

Source CASE/CTE guards check full count, candidate cardinalities, server row/expression lengths and final inner text bytes before returning full trigger data. The client verifies row and key correspondence and requires each trigger relation/function to belong to the separately captured complete sets. A nonzero constrained relation outside the selected relation set remains unresolved metadata, without an injected name or expanded query.

This source contract does not prove PostgreSQL parse/planner evaluation order, materialization memory, deparser behavior or absence of external effects. Database work remains outside the unit's512MiB cap. The separately projected keys detect payload omissions against that selected predicate; consistent corruption of both predicates remains a source-review blind category.

## All other authority stays exact

The three captures retain full383 map equality to accepted actual18, current382 inventory equality, history421/digest06ae, exact original SQL18 bytes/hash, full027 descriptor/raw ACL and scope450162. Trusted namespace `pg_catalog, public, pg_temp` is set on its own fresh line and acknowledged before dependent bytes. Caller rendering parity is not adopted from a new baseline. Unknown function definitions/config stay metadata-only with NULL raw data; reviewed exporters/gates remain unchanged.

Sourcef8/appd577/connector228/all421 and target6227945/system7683856985084612646 remain fixed. Seven native child commands and three separate RR READ ONLY transactions are the future footprint. There is no paging, fallback, fixture/RLS/Auth/provider selector or current native operation. `sourceClosureComplete=false` and `fixtureLaunchable=false` remain unconditional. Final target AFTER comparison from the failed old attempt remains UNASSESSED; a future separately admitted operation must pass all original retained guards before claiming completion.
