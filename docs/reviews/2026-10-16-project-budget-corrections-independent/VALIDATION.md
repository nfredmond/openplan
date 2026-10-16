# Independent checks retain the named failures

October 16, 2026. Private evidence root:
`/home/nathaniel/.local/state/openplan/project-budget-corrections-independent-20261016`.
[EVIDENCE_SUMMARY.json](EVIDENCE_SUMMARY.json) gives machine-readable counts.
None of the tests executes PostgreSQL or a browser.

## Every dependency command uses read-only dependencies

`run-check` takes the shared
`/home/nathaniel/.local/state/openplan/compiler-repair-checks-20261015.lock`, then
starts a transient user-manager unit with MemoryMax=1G, MemorySwapMax=0,
CPUQuota=50%, RuntimeMaxSec=600 and TimeoutStopSec=10. bwrap clears the environment,
binds the host root read-only, and binds only this checkout and NEW private
state writable. A namespace-only tmpfs overlays the app directory and binds its
original entries read-only, allowing a dependency mount without creating a host
app symlink or directory. The donor is mounted at the app's node_modules path
and explicitly read-only onto its own path after writable binds and any private
probe binds. Networking is unshared. No host/donor remount, chmod or repair runs.

HOME, TMPDIR/TMP/TEMP, XDG directories, npm configuration/cache/logs and Vite
cacheDir are private. npm notifier, audit and fund are false. Node heap is
512 MiB. Vitest uses one worker with file parallelism disabled. Private configs
retain canonical options while setting cache/root/setup/alias paths explicitly.
The first dependency command is the direction check in the actual nested app.

`namespace.json` observes donor and app-source ST_RDONLY, memory.max=1073741824,
memory.swap.max=0 and cpu.max=50000 100000. It reads mount flags without trying a
donor write. Private mutation runners add file mounts before the final donor
mount; original host application files remain untouched.

## Terminal results separate controls from defects

- `direction.log`: exit zero. Existing jurisdiction/capability date reminders,
  review/package version difference and intervening-change reminders remain.
- `baseline.json`: exit zero; eight files; 238 passed and none failed.
- `independent-probes.json`: seven original loader probes pass. Its six page
  cases fail from duplicate React resolution in the private-root setup. These
  are invalid setup results, not source findings or killed mutations.
- `boundary-probes.json`: 20 passed, one failed. Only the invalid stated-budget
  preservation assertion fails against exact candidate source.
- `page-probes-corrected.json`: five selected cases pass, one fails, 81 skipped.
  Only the invalid stated-budget case loses the known deliverable. A namespace
  bind at the original test path removes the React setup issue.
- `mutations/08-diagnostic-stated-lane.json`: 28 passed, none failed.
- `mutations/09-diagnostic-stated-page.json`: six selected cases pass, none fail.
- `mutations/10-restored-stated-lane.json`: 27 passed and the same one failed.
- `mutations/11-restored-stated-page.json`: five passed and the same one failed.

The loader's 28 cases combine the seven original boundary probes and 21 new
cases. They are not 28 additional production tests. The selected page cases
include the original spend failure, invalid spend, readable nonzero control,
and new invoice failure, stated-budget failure and invalid stated-budget cases.
Skipped tests are not counted as passed. Private diagnostics change no host app
file and are not a shipped fix.

The author reports scoped lint and tight TypeScript exit zero. Their actual
commands, include list and results are inspected, but not independently rerun
here. The TypeScript list excludes the full page/board closure. No full-page
compiler, build, full suite or CI claim follows.

## Harmless controls precede six targeted faults

`mutation_harness.py` writes only private copies. Each run requires a parsed
report, selected executed tests, the expected named failed assertions and the
correct terminal exit. It restores exact private bytes in a finally block.
The mutation result receipt contains commands, before/restored SHA-256 and
failed assertion names. Startup failures never count as killed faults.

- Harmless loader comment: 27 pass, one deliberately excluded known defect.
- Harmless board and SQL comments: 10 selected cases pass, 82 skipped.
- Required amount made nullable: three named failures, including null spend and
  null invoice-line refusals.
- Required numeric domain removed: eight failures, including the 400-digit
  amount and unsupported-precision preservation cases.
- Any 42883 called missing RPC: four failures, including an internal helper and
  unsupported quoted/schema/signature cases.
- Budget pending coupled to assignee pending: three single-field-absence cases
  fail on the assignee flag.
- Assignee SQL projection coupled to budget pending: the named independent
  optional-field source assertion fails; the other four SQL cases pass.
- Board prefills restored to the unavailable summary map: four selected cases
  fail, including the new ordinary invoice and stated-budget failure controls.
  The readable nonzero control passes.

Two later diagnostic runs resolve the known invalid-stated-budget failure.
Two restoration runs reproduce it. They are diagnostic/restoration evidence,
not additional killed faults. `private-restoration.json` pins the restored
loader, board and SQL copies; they equal the candidate bytes.

## Earlier evidence and donor custody remain intact

The audit reads 184 historical JSON receipts and 172 logs, and seals 3,093 normal
files across original author, correction author and first-review private state.
All retain SHA-256, byte length and mtime across this review's measured interval.
The original author's private directory still contains the same 208 normal
files. Historical before/after inventories remain private.

`author-named-fault-audit.json` checks 43 final/intermediate receipt records,
including repeated labels. All named failures exist in parsed reports and all
before/restored hashes match. The author has 37 distinct numbered fault labels,
not 40 distinct faults. The earlier quoted-name INVALID trial remains excluded
from their fault count and preserved. Those checks are receipt review, not
independent reruns of the author's entire mutation campaign.

`dependency-versions.json` independently matches ten relevant installed donor
versions to this checkout's lockfile: Vitest 4.1.11, Vite 7.3.6, TypeScript 5.9.3,
ESLint 9.39.3, Zod 4.4.3, Supabase JS 2.110.7, React 19.2.3, Testing Library React
16.3.2, React Vite plugin 5.1.4 and jsdom 28.1.0. Node is v24.22.0. This is not a
whole-donor lockfile audit or installation.

The observed donor result file has unchanged hash, size and mtime over the review
interval. Its historical hash remains
`c1cec919a5f2ab82994b914a4052a28507c727c59a3c3f1e694c0d9828e8e398`.
The original incident's prior bytes remain unknown. No repair or restoration
of those bytes is claimed. Read-only mounts protect this review's processes;
the one-file observation does not attest other concurrent sessions.

The first namespace-only setup trial fails because an intermediate mount path
is used as a host source. It executes no dependency command. The corrected
recipe binds original host paths into the namespace. `setup-trials.json`
retains that raw error and the later React error. Their failures are not hidden
or counted as source faults.

## Each evidence class retains its blind category

- Synthetic loader envelopes cannot prove native output, typmods, caller
  grants/RLS, API caps, cancellation, concurrency, recovery or capacity.
- SQL source assertions inspect selected executable text and projection forms.
  They do not parse or execute the catalog branch, prove partial-schema behavior,
  evaluate plans or establish membership isolation.
- DOM tests use the real page/board/form with mocked boundaries. They do not
  establish identified-build navigation, desktop/390px behavior, console state,
  native write authorization, actual artifacts or finance usefulness.
- Per-row validation does not prove cent-exact sums. Root's separate source
  readbacks establish specific inherited errors, not an accepted replacement
  numeric domain. They are inspected here and not rerun.
- Source seals/restoration and direction admission do not prove database restore,
  complete installation recovery, build, CI, release or v1 acceptance.
- Kernel mount/resource observations concern these command namespaces, not
  historical donor contents or another session's processes.
