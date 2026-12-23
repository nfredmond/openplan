# Raw rows precede assertions without a second RPC

The original EXPECTED_RESULTS and locked WIRE_CONTRACT remain unchanged.
This is a source design for a later producer, not executable SQL or a consumer.
All25 geometry,36 validation and10 role calls remain; harmless71 +original71
+seven faults +seven restored calls totals156.

## Fixed response-client grouping

The contiguous groups follow the original71-case ordering. Private
CLIENT_AND_CAPTURE_DESIGN re-sums the previously sealed per-case DATA vectors.

| Pass/group | Case indices, zero based | Cases | Literal response bytes |
| --- | --- | ---: | ---: |
| Harmless first group |0–20|21|222243|
| Harmless second group |21–70|50|216948|
| Original first group |0–20|21|222243|
| Original second group |21–70|50|216948|
| Seven named faults |One affected case per client|7|Existing seven complete source-inferred wrong-result vectors|
| Seven restored cases |One affected case per client|7|Existing seven complete original affected vectors|

This fixes18 prospective RPC clients and156 RPC evaluations. It does not fix
or authorize all setup/metadata/variant/restore/cleanup commands. No result
prefix from a future run is used to define expectations. Logical begin/end
frames never reset the physical262144-byte stream counters.

Every raw result preserves UUID, native int4 feature_index, native geometry
JSONB, all native properties including the synthetic private_note, native int8
matched_count as canonical decimal text in a JSON string, and actual returned
ordinality. Keep the frozen key order, UTF-8/LF framing, native structured
SQLSTATE/full message and end-row count. Never sort rows, coerce int8 through
floating point, trim properties, rewrite geometry, duplicate the RPC for
serialization, or reconstruct actual values from the expected-ID set.

The two expected complete cap streams still fit:1000 E rows192879 bytes and
1001 F rows193086 bytes. The partial-cap fault preserves its full1000 wrong
draw rows. Unexpected values/notices/diagnostics can exceed the literal size;
that is STOP, not truncation, a named kill or permission to increase the cap.
PostgREST max_rows1000 and SDK transport remain separate from native SQL1001.

## Explicit temporary capture proposal

Propose one new session-local capture relation per physical RPC client, at most
one live capture session at a time. That means18 temporary relations over the
whole design, zero persistent capture tables and zero persistent assertion
helpers. No such relation or SQL definition is authored now. It is an explicit
footprint proposal requiring later source and ACL review.

Its logical fields retain case identity, entry kind, actual returned ordinality,
UUID/int4/geometry JSONB/properties JSONB/int8 draw fields, actual refusal code
and full message. The largest declared call needs1001 returned draw rows plus
at most one status record,1002 capture rows. Each case's previous capture must
be cleared only after its raw result and assertion custody. Do not accumulate
all71 cases or call the subject again to recover a missing response. Heap,
tuple/index overhead, temporary disk/WAL behavior and buffering are not proved
by JSONL byte totals and remain within the unresolved storage/resource bound.

The phase contract is:

1. Create only the new session-local capture. Establish its exact owner,
   schema/type access and narrow ACLs before measured calls. No PUBLIC grant
   or change to an old database object is implied. If authentic TEMP/access
   does not suffice for the chosen plumbing, return that boundary before SQL.
2. Record actual session_user/current_user, role flags, request context and
   subject definition/owner. The subject executes once as the measured role.
   Capture plumbing must not wrap it in a SECURITY DEFINER helper, alter its
   owner, disable RLS or rewrite request context.
3. Materialize the complete actual RPC row vector with ordinality. A narrow
   native error boundary may retain actual subject diagnostics. Capture DDL,
   capture writes, role changes and setup must remain outside that boundary
   so a capture permission error cannot masquerade as an expected subject
   refusal. A later SQL implementation must establish this separation.
4. Persist those actual rows/diagnostics into the new capture, then emit a
   completed begin/raw-result/end statement. Only afterwards run the separate
   independent native assertion against capture and declared literal IDs.
   No expected counts enter the producer. Do not raise from the same result
   statement in a way that discards its previously returned rows.
5. The classifier audits complete streams and footprint, actual variant bytes,
   exact P0001 message and the separate assertion receipt. A syntactically
   broken definition, wrong message/code, setup/import error, missing/extra
   row, timeout, backend death, output loss or cleanup failure remains STOP.
6. Roll back only owned variant/context/membership changes and release only
   owned temporary state. Session exit is not enough evidence of complete
   cleanup if its wait status or database state is unknown. Preserve raw
   streams before classifying or removing ephemeral state.

The seven intended assertions remain WESTERN_WINDOW, POSITIVE_SEAM,
NEGATIVE_SEAM, PARTIAL_CAP, VERSION_SCOPE, INVOKER and NULL_LIMIT with their
original exact NATIVE_* messages. The source design does not replace native
P0001 with a Python AssertionError, accept an arbitrary error or reuse pure
byte controls as PG execution. The INVOKER prerequisite remains actual measured
owner bypass and non-forced feature RLS. If that fails, stop without substitution.

Later producer/capture/classifier guards need their own harmless-first,
targeted wrong behavior, restored-original and wrong-reason controls within
the separately disposed finite source plan. None is implemented or executed
here. No additional RPC, control, cap, process or operating authority is added
by describing that obligation.
