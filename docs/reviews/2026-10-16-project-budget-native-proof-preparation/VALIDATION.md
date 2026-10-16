# One retained harness failure and one completed synthetic diagnostic

No native stage executes. Generator, SQL and generator/oracle controls remain
prepared but unexecuted. Direction command, full types, full suite, application
build and browser remain unrun.

Root explicitly grants TEST01, then separately grants TEST02 after TEST01 stops.
Both use one nonblocking shared compiler-repair-checks-20261015.lock acquisition,
no wait or retry. Each has a 90-second wall maximum, 512 MiB RAM, no swap, CPU50,
Tasks32 and Node heap192. Bubblewrap mounts host / and donor node_modules
read-only before the first dependency command, unshares networking and permits
writes only under the owned private root. env-i supplies private HOME/TMP/XDG.
No application source is writable.

TEST01 op-budget-native-loader-test01 reaches terminal exit1 in 905 ms. Actual
peak is 84,226,048 bytes, zero memory events. The reader expects an exact
AssertionError message, but Node appends true !== false. Only the first stated
assertion is reached. No all-lane result, controls or source fix is claimed.
Before replacement, exact probe, streams, admission, resource, manager and source
receipts are sealed under private trial01/SEALS.json with disposition
HARNESS_READER_FAILURE. This failed reader is not a killed source fault.

TEST02 op-budget-native-loader-test02 uses a separate probe/controller. The
retained diff changes only two assertion readers: actual AssertionError identity/
name, intended message before appended diagnostics, independent actual=true/
expected=false. Production custody assertions and source pins stay unchanged.
The unit reaches terminal exit0 in 1.381 seconds; actual peak is 89,292,800 bytes,
zero memory events. Both measured limits are memory.max536870912, swap.max0,
cpu.max50000 100000, pids.max32. Mount receipts show kernel ro flags for host and
donor. Network namespace differs from host. Terminal process status and empty
compiler-lock-holder readback establish release. Root receives explicit notices.
No further test runs.

TEST02 reads actual frozen loader and pending-schema source. Installed TypeScript
transpiles them in memory and resolves actual donor Zod. The RPC adapter supplies
synthetic errors and asserts exact RPC name/project argument. This is supplied-
error behavior, not native error origin or full TypeScript checking.

All 15 actual-loader cases finish: three internal42703, three named missing-source
controls, three internal42883, three permission42501 and three cancellation57014.
FINDING.md records flags and readFailures. The first three violate the proposed
unreadable-with-original-message oracle. Terminal0 means the diagnostic captured
those expected concerns, not that production is fixed.

Five control records stay separate from actual source results: harmless annotation
survives the in-memory narrower counterfactual; three named restore-broad-classifier
faults each fail the intended lane assertion; restored counterfactual completes
again. The initial counterfactual baseline also completes. Finally and external
Git/file readback retain loader SHA256
30c5133a27cfb723c9ea1fdbe45cf6a19a5fb9c156d0804565105ba14b9b63ab and pending-schema
SHA256 26d930545ccce66c33d7c01b251cfd2565f5d7d98dc906878ac4a7b343b6cfae.

Blind categories: hashes establish identity, not behavior; supplied errors do not
establish native reachability, ACL/RLS, real cancellation or PostgREST surface;
in-memory counterfactuals are neither application patches nor restored database
definitions. No SQL19, row-cap, raw numeric JSON, concurrency, upgrade/restore,
editor/API, desktop/390px, artifact or practitioner outcome follows.
