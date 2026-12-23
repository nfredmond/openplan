# Full data and custody costs remain bounded but unmeasured

The following counts describe the proposed successful original-entry path. They are source arithmetic, not measurements. They exclude interpreter startup, adapter construction, ROOT preflight/final readbacks and old cohorts; those costs need later explicit accounting. No native body is read in this round.

## Exact subject data reads

| Input | Successful-path passes | File opens | Bytes read |
|---|---:|---:|---:|
| Candidate runtime1261 | 3 | 3783 | 288,788,043 |
| Original five source files | Initial5 plus three5-file snapshots | 20 | 287,184 |
| Candidate metadata310591 | Initial plus three snapshots | 4 | 1,242,364 |
| Selection146 | Initial plus three snapshots | 4 | 584 |
| Saved TOC706854 | Initial plus three snapshots | 4 | 2,827,416 |
| Seven synthetic authority files | Initial plus three snapshots | 28 | 4A |
| Fourteen supplied observation files | Four observations | 56 | 4R |
| Original archive16232305 | Two complete hashes, one held FD | 1 | 32,464,610 |

A is the sum of the seven future exact authority-file lengths. R is the sum of the14 future supplied raw-observation lengths. Each file remains capped by the original2MiB metadata read limit. The known total is325,610,201 +4A+4R bytes. The required runtime-plus-archive subtotal remains321,252,653 bytes. There are3,899 actual read_file opens, plus one held archive open. The count does not include Path metadata calls or alias operations.

Each snapshot completes1261 runtime, five source and three data reads, plus51 alias checks. Thus all three snapshots actually hash1269 distinct file inputs and inspect51 links. Runtime counter literals are checked against actual counters, never used instead of reads. Source and data inputs are additional to the runtime1261. Real full-snapshot records retain actual metadata and progress, not the reduced r3 quarantine output.

There are153 alias lstat/readlink/resolve checks across three passes. Source/input lstat/resolve/fstat checks execute as written and may perform further component syscalls. Exact total syscall counts are not claimed. Archive path and FD comparisons execute repeatedly in the actual two readback routines; no archive parse occurs.

No corpus, native file, dump, TOC or production source body is copied. Future bindings are read-only references. The private scratch creates seven synthetic authority files and14 supplied observation files, totalingA+R bytes, before the subject's full path. The entry creates17 complete metadata records, stdout8bytes and empty stderr. Test preparation adds no copied runtime data. Newly authored adapter/support source sizes remain UNASSIGNED until separately approved implementation; exact source footprint must be frozen before a window.

## File descriptors and modules

The full positive constructs five exact source modules: entry once and its four actual loop modules. It calls the original private factory once as the original source publishes run_operation/consume. Additional adapter/controller definitions are not implemented and cannot yet have an exact definition count. The existing r3 150-module/8-fragment/30-private-pair counters remain their own frozen units; they are not this positive.

The proposed native process count is0; supplied Popen constructions1; actual pipe pairs2; actual process signals0; actual tool/loader calls0. The supplied stdout uses one actual eight-byte write, with normal short-write handling; stderr has no writes. The two pipe write ends close before the supplied process returns. The actual helper drains their real read ends using one actual selector and two actual output streams.

On a successful path, subject-owned peak FD acquisitions are at most6: archive1, selector1, two pipe read ends and two output files. During supplied process setup, archive1+selector1+four pipe ends also totals6. A record uses directory+file2; while a held archive and selector/two pipe readers coexist at returned-record time, this also totals6. This excludes stdin/out/err, interpreter/library reads and ROOT-owned descriptors. It is not a whole-process PID/FD/resource claim.

Successful-path acquisitions total3,941 under this boundary: read_file3899 +archive1 +record34 +output streams2 +selector1 +pipe ends4. There are17 record file fsyncs,17 directory fsyncs,17 links and17 partial unlinks. Helper stream flush/fsync/close and pipe/selector close happen independently through the unchanged helper. The actual boundary/finalizer code governs primary and secondary errors; there is no new failure matrix here.

The future adapter must retain exact per-open token and module ownership, mark close attempted before the real call, and mark CLOSED_RETURNED only after return. An unknown real close failure gets no retry. Each owned remaining action is attempted independently; foreign objects/uncertain FDs refuse. Captured-stream wrappers prohibit read/seek access and track returned actual closes. No stdout body read is needed to validate the absent-oracle result. Output size and hashes use actual write-side digests and stat/metadata, with no SQL decoding.

## The complete record order is fixed

1. entry.intent.json
2. entry.raw.initial.json
3. entry.subject-import-intent.json
4. source.initial.json
5. entry.raw.preopen.json
6. archive.preparse.json
7. source.before-tool.json
8. entry.raw.before-tool.json
9. history.intent.json
10. history.returned.json
11. history.terminal.json
12. history.assessment.json
13. archive.postparse.json
14. source.final.json
15. entry.raw.final.json
16. operation.terminal.json
17. entry.terminal.json

Record17 must receive the real writer ACK after file write/fsync/close/link, partial removal, directory fsync/close. Before-record progress and pre-write terminal objects are not that ACK. All16 earlier ACKs must be present before entry terminal; no partial output is eligible. Result identity is checked in memory, not reconstructed by JSON equality.

## Resource and privacy limits do not change

Keep one10-second supplied capture boundary,25-second actual inner deadline,30-second unit,40-second parent plus2-second cleanup,512MiB memory,0swap, CPU50percent, Tasks64 and one ROOT-owned NBEX through its protected terminal. The supplied wait is not a tool runtime observation. Time is real; full data hashing is not benchmarked here. Failure preserves evidence and stops without retry.

Per-stream caps remain64MiB stdout and128KiB stderr, with zero accepted stderr. The supplied positive emits8bytes, but that choice does not lower production constants or authorize a cheap replacement for the full inputs. Metadata records retain the original2MiB cap. Actual output plus ROOT/fixture/parent artifacts must satisfy the original96MiB audit bound; it is not a kernel quota. Sum of individual theoretical caps does not prove aggregate fit. A later exact artifact inventory and parent audit must include A+R, all records, control reports and supervisor streams. Overflow is failure, not permission to widen or discard.

Read-only input bytes do not count as newly written artifacts, but still consume IO and hash time. If ROOT independently hashes the complete runtime before and after, that adds192,525,362 bytes, before its other input checks. The combined cost then starts at518,135,563+4A+4R, excluding startup and other cohorts. This is a conditional accounting example, not a new instruction to perform those hashes. Any real wrapper must bind its exact full cost before grant.

Retained native bodies and archive bytes remain private. No rows, SQL, credentials or private captured body are published. All future process/namespace/cgroup fields supplied by the model must carry an external TEST ledger, separate from the fixed subject schemas. Parent physical lock ordering, actual invocation/PIDs, resources and durable custody require separate ROOT evidence; receipt strings cannot establish them.

## Additional minimum-protocol-unit costs

Under the proposed five-observation minimum, FP00/FP03/FP04 would each return one supplied process with two pipe pairs. They add12 real FD acquisitions and24 opaque pipe bytes beyond the full-positive counts above; FP02 refuses before allocation. Thus this minimum proposes five constructor-call attempts, four supplied process returns, zero real process launches, and one complete full-entry data path. Those protocol units produce no history output files and do not run the helper or original entry again. Their exact control-source/report/definition costs remain UNASSIGNED until reviewed implementation. They cannot be silently excluded from a later ROOT aggregate artifact and time audit.
