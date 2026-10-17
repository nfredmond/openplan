# Proposed bounds need root disposition before source consumers

Both options describe future source, not approved or executable operations. They use the same fixed six roots and existing outgoing relation closure. They capture every trigger object physically on that relation set, including internal triggers. They neither expand to all incoming tables nor claim that this structural set completes source closure.

## Option A retains the one-envelope transport

Recommend this option for the smallest source change. The intended future delta is confined to the trigger section's bounded key/row/byte composition and validation, focused new controls, and separately approved package/unit bindings. Other catalogue sections, original full-map/inventory/history/function/scope oracles and native command selectors remain unchanged.

| Prospective boundary | Exact proposed limit or rule |
| --- | --- |
| Trigger object count N | 2,048; exact full count must be a nonnegative non-Boolean integer |
| Count sentinel | At most2,049 sampled keys/rows; count2,049 or greater refuses, with no truncated success |
| Key manifest | Trigger OIDs from a separate fixed `pg_trigger` key projection using the same reviewed relation predicate; ascending, positive non-Boolean, unique; bounded2,049 |
| Payload | Existing11 trigger row fields; one row per manifest OID, ascending; no grouping/filtering by function, constraint, name or internal flag |
| Cardinality | Full count equals manifest length equals row length, and ordered row OIDs equal the manifest exactly |
| Relation/function references | Each `tgrelid` belongs to the full validated relation set; each `tgfoid` belongs to captured function metadata; nonzero outside `tgconstrrelid` remains unresolved metadata, not SQL input |
| Individual row | 32,768 UTF8 bytes under the explicitly reviewed serializer; source oversize sentinel and client rejection remain |
| Definition expression | 8,192 UTF8 bytes; existing structural trigger definition only, with no added raw arguments or function bodies |
| Trigger section | 2,097,152 UTF8 bytes, including manifest, count, limit, rows and JSON framing |
| All native stdout | Existing8,388,608 bytes, aggregate across manager-self, both inspections, absence check and all three captures, including ACKs and final LFs |
| All native stderr | Existing65,536-byte aggregate bound and zero-stderr acceptance |
| Manager | One180-second/512MiB/zero-swap/CPU50/Tasks64 manager, still subject to a separate operation review and fresh admission |

The key manifest does not make a hostile server or modified SQL trustworthy. It makes missing/replaced payload objects detectable against a distinct fixed projection. Focused controls must inspect both emitted predicates and deliberately alter the row path while leaving the key path intact. A mutant that changes both predicates remains a blind category unless source review catches it. This is object completeness for the selected structural relation set, not complete dependency closure.

Count precedes acceptance. A prospective producer must bound candidate key/row materialization at N+1, retain exact full count, and gate full row export on count, per-row/expression and section-byte checks. Count overflow or byte overflow must yield a small typed refusal descriptor, bounded at4KiB, with count/limit/reason/length metadata and no trigger definition payload. The consumer must refuse that descriptor explicitly. It must never accept its bounded prefix as a catalogue.

The proposed serialized-byte oracle uses the exact UTF8 text emitted for the trigger-section JSON, including escaping and framing. The server must measure that text before inclusion; the client must independently measure the corresponding received section representation and its own canonical representation where the old row contract requires it. No Python character count, compact-data estimate, claimed `bytes` field or hash alone substitutes for the measured bytes. The precise composition must be returned for source review before authoring dependent controls. It must retain the full wire stream's independent hard aggregate bound even if JSON whitespace differs.

This proposal does not require new byte partitions for the unchanged sections. Their existing count/row/expression limits and the aggregate8MiB bound still apply. A2MiB trigger section plus other sections can exceed the aggregate bound and must then refuse. The stage may refuse before AFTER, leaving final state unassessed. Overflow never authorizes raising a limit, retrying or choosing option B.

Projected worst-case candidate row material is approximately64MiB before JSON wrapping at2,049 times32KiB. The actual query planner/materialization cost can exceed that estimate. The database is outside the manager cap; statement15s, lock3s and work_mem16MB do not constitute a hard database memory/CPU bound. Root must separately assess this cost. Inert controls cannot establish PostgreSQL evaluation order, deparser behavior or native memory use.

The prospective native footprint remains seven child commands: one manager-self, two fixed container inspections, one fixed credential-root absence find and three separately acknowledged repeatable-read READ ONLY psql sessions. Each session retains one dependent SELECT envelope and ROLLBACK, with two JSON stdout records including identity. No extra catalogue query, diagnostic, poll or post-show is introduced by this option. Any future root metadata/preflight commands need their own counted proposal.

## Option B uses fixed keyed pages in one catalogue transaction

This alternative retains the same N2,048, row/expression limits,2MiB trigger total and8MiB aggregate stdout cap. It uses a manifest capped at2,049 keys, then pages of at most256 trigger rows, each capped at262,144 UTF8 bytes including page metadata/framing. At most eight pages cover2,048 objects. A page still uses a257th-row sentinel and must reject an extra row. A legitimate large page can refuse even if its individual rows meet32KiB.

The middle capture keeps its original owned psql process and repeatable-read READ ONLY transaction open. After namespace/identity ACK it obtains the bounded full-count/key manifest and unchanged non-trigger envelope. The client then requests exact consecutive slices of that manifest. Only validated positive integer OIDs enter fixed reviewed SQL syntax; captured names, definitions and relation text never become SQL. Every page binds its ordinal, expected keys and acknowledged backend PID. Final acceptance requires all planned pages once, strict key equality, no overlap, no omitted key, total rows equal full count, total bytes within2MiB, and an explicit terminal marker followed by ROLLBACK.

For1,239 supplied objects, five pages contain256/256/256/256/215 rows. The maximum middle stdout protocol has12 JSON records: identity, manifest, non-trigger envelope, up to eight pages, and terminal marker. The1,239 case has nine records. The original middle capture has two records. Native Popen child-command count could stay seven, but the number of SQL sends, durable intents, FD writes and acknowledged protocol phases increases. The existing transport closes stdin after one dependent send; it cannot supply this protocol unchanged.

All page operations must fit the existing45-second capture deadline and180-second manager limit, rather than receiving a deadline per page. Separate BEFORE/middle/AFTER transactions remain non-atomic globally. Missing pages, stale backend identity, unknown write/send outcome or terminal absence refuse without retry. Paging is not cancellation or rollback proof.

This option costs more implementation and controls. Choose it only if root accepts the expanded protocol to reduce per-transfer aggregation. No benchmark, native size diagnostic or automatic switch is proposed. Both options leave unknown function definitions/config private and unexported, original oracles exact, and closure/fixture flags false.

## Root decisions still required

Root must choose a protocol and its prospective count/byte tier before consumer authoring. It must dispose the unresolved incoming-constraint/source edges and the proposed metadata-only overflow shape without promoting source closure. If root selects option A, the exact wire-byte composition and guard ordering need a source return before dependent checks. A new package cannot reuse the failed attempt namespace or its consumed admission. No native request or operating path is created in this assessment.
