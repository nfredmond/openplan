# CI corrections

The first PR #327 QA job, run 38661127061 at 7058d4b61, fails before tests. Full repository lint uses `--max-warnings 0`. It reports one unused fixture variable in the stopping-observation test after the callback correction. The local changed-file lint command omitted that warning cap and exited zero. It did not meet the CI lint standard.

The correction removes only the unused variable binding. Application behavior and assertions remain unchanged. Source 05 repeats all lifecycle/wiring/startup fault controls against the corrected test bytes. The final local check uses `eslint --max-warnings=0` across the complete PR source diff, followed by the narrow type check, 107-case shuffled regression and direction check. The corrected source campaign and strict final commands pass, and their reports bind the restored bytes. The failed CI and earlier local reports remain in the private proof packet.

Fresh exact-head CI remains required. A previous passing subset or a lint-warning exit zero is not a passing QA gate.

## Actual preparation CLI and migration ordering

The QA and shuffled jobs at `0f1fdf508693` each fail six assertions. The earlier
dedicated observation workflow passes on those bytes, but does not run the
existing actual preparation CLI suite. That omission is the blind category
the broader CI found. The shuffled run uses seed 256781 and reports 22,819
passing, six failing and 1,662 skipped cases. It is not a passing suite.

Two valid CLI tests count every request as a business request, including the
new diagnostic RPC. Three invalid-startup cases expose a real ordering defect:
observation HTTP can start before argument or directory validation rejects the
invocation. Configuration now validates before the observer starts. The valid
tests count the exact dedicated observation path separately, require the real
final stopped-write attempt, and still count unknown paths as unexpected
business traffic. Invalid invocations keep their zero-request assertion.
The source controller now includes all 13 actual CLI cases, not just substituted
entry-body startup tests.

The sixth CI failure requires the changelog to name
`20261017000015_node_queue_process_observations.sql`, rather than only its
version. The entry is corrected. Neither failed test is removed or weakened.

Source 06 passes four 33-case cohorts and 54 targeted faults. The separate idle
CLI control passes four positive runs and one targeted fault. The restored
126-case related cohort passes with the failed seed, alongside scoped types,
strict changed-file lint and direction. These local results do not replace
fresh full exact-head CI. Private raw failed logs remain in `ci-0f1f/`.

## October 18 stack CI source preparation

The retained grant and estimate CI logs stop at a compound baseline assertion.
Both selected suites still declare 37 tests. Source review identifies eight new
deadline-journal fields without application readers or accounting entries. They
are now recorded as `WRITE_ONLY`, with field-specific reasons. The inbox reads
separate notice text; constraints and an index do not establish a journal reader.
The helper keeps 37, checks selected suite/test identity, exposes actual failed
assertions, and takes fault diagnostics from the inventory's literal expectations
instead of its obsolete 324-relation and 310-RLS-table messages.

The same source packet isolates the graph-adapter import in the worker cleanup
fixture and corrects the ODM peer-close fixture to recognize EOF or connection
reset. Each cancellation mode owns its events and awaits its handler's terminal
signal. Child-reaping and socket-close assertions remain; production deadlines
are unchanged. The requested `7ea3f868` base predates the routing adapter, so its
joined cleanup path still needs root's check.

These corrections are source preparation only. No imports, compilation, tests,
fault controls, dependency changes, runtime operations, commits or pushes run.
The original failures retain their status. Root owns review, the source join,
the single nonblocking compiler-lock check window and fresh CI. The private
assessment and planned controls live under
`~/.local/state/openplan/v1-stack-ci-correction-20261018/`.

The first root baseline fails because Safety migration 000002 also adds two
ordinary RLS tables and two static permissive SELECT policies. Its declaration
explains each corrected census increment. The next ordinary window finishes
zero: four 37-test positive cohorts, three schema faults, the missing audit-field
fault, original and routing-joined worker cleanup cohorts, and owned-socket
transport cohorts with intended faults. Temporary source overlays restore.
Four supplied malformed positive reports also refuse, and scoped lint passes.
These are local source/fixture checks, not fresh hosted, native engine or RLS
acceptance. The failed baseline and all logs remain private under
`v1-stack-ci-correction-20261018/`.
