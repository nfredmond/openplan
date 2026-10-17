# FD, primary error and custody map

| Owner and path | Actual resource or method | Cleanup and acceptance condition |
| --- | --- | --- |
| Entry evidence writer | New exclusive0600 file FD plus parent-directory FD | Loop writes; fsync attempts; independent closes. Preserve the primary exception and append close diagnostics. Terminal record failure refuses. No claim of durability after a failed operation. |
| Control evidence/overlay writer | New exclusive evidence or known scratch overlay FD, plus directory FD | Same independent cleanup pattern. A replacement writes only known scratch runtime/binding/admission files. Partial evidence stays in place. |
| LogicalPath/open and scoped os.open | Actual RO input FD or owned scratch journal FD | Ownership tracks raw FDs and transferred file objects. Source closes remain actual; final cleanup attempts every still-owned object independently. |
| Fake Popen | Three actual pipe pairs per request | Track both ends immediately after pipe creation, transfer three endpoints to actual unbuffered file objects. Nonblocking peer I/O carries supplied bytes. Close peers after output drains; final cleanup covers partial construction. |
| Selector | Actual DefaultSelector for the owned pipes | Actual register/select/unregister. Independent final close even after a source assertion. No process or manager object is created. |
| Subject Transport | Actual source journal writers and terminal logic | No source cleanup change. These controls do not inject subject fsync/close failures or claim that its unchanged cleanup preserves every possible I/O failure. The external control captures whichever actual exception reaches it. |
| Constructor observer/parser facade | Module-local objects, no kernel resource | Restore actual Transport; discard per-case parser/observer state. Check original standard-library delegate identities. |
| Construction finally | All selectors, all file objects/raw FDs, three module slots, sys.path, umask, runtime overlays and fake authority joins | Cleanup issues remain separate from primary traceback. Any issue prevents acceptance even if primary text matches a named failure. |

Each expected request writes actual intent/input before the fake Popen returns a supplied PID. SQL requests additionally require ready.stdout/ready.json and dependent.sql/dependent-intent.json before the first body byte. The independent custody reader checks all request numbers, full argv/environment/purpose/time/bounds, PID/UID, exact source input and dependent bytes, zero stderr, terminal fields and actual raw hash/length. A code0 fake terminal is not a native code0 operation.

The three valid survivors and T4 each create seven journals. The two live-scope refusals each create four. Other observations create no fake requests. The selected total is36 complete fake request terminals, conditional on future execution. No missing/UNKNOWN terminal is relabeled as a kill. T1/T3 can have an empty scratch attempt plus source failure receipt, but no request directory or Popen. T2 refuses in ready before attempt creation. Earlier incomplete native attempts are not read as new successes.

The outcome file retains exact primary type/message/traceback, constructor and parser observations, fake Popen calls, request joins, owned FD events and cleanup diagnostics. A separate compact result pins that outcome file. If an outcome write fails there may be no durable complete outcome; the original exception and independent record issue still cause a stop. No accepted result is inferred from an intended write.

This is static source design. No FD, pipe, selector, restoration or cleanup outcome has run. Future wrapper entry/resource/mount/net/stream/terminal custody is outside this packet and remains unprepared.
