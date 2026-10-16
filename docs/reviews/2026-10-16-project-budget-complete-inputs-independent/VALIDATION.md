# Independent checks and evidence limits

October 16, 2026. All paths below are under the new private directory
`/home/nathaniel/.local/state/openplan/project-budget-complete-inputs-independent-20261016`
unless stated otherwise. Tests consume synthetic data; none execute SQL.

## Isolation applies from the first command

`run-check` serializes through
`/home/nathaniel/.local/state/openplan/compiler-repair-checks-20261015.lock`.
Each process runs under systemd with 1 GiB memory, zero swap and 50 percent CPU,
then literal bwrap with these mounts in order:

1. `--ro-bind / /`.
2. Writable bind of this review checkout onto itself.
3. Writable bind of the NEW private directory onto itself.
4. Explicit final `--ro-bind` of donor
   `/home/nathaniel/.t3/worktrees/openplan/t3-0f743997/openplan/node_modules`
   onto itself.

The namespace also disables networking. HOME, TMPDIR, XDG cache, npm user
configuration/cache/log paths and Vite cacheDir are private. npm update notifier,
audit and fund are false from the first `npm run product:direction:check`.
Node heap is 512 MiB. Vitest uses one worker and no file parallelism.
No host chmod, remount, donor write, old-cache repair or deletion occurs.

`namespace.log` and `resources.json` establish an effective read-only donor
filesystem and actual `memory.max=1073741824`, `memory.swap.max=0`,
`cpu.max=50000 100000`. This uses the kernel's read-only mount flag rather than
attempting a donor write. Private Vite configuration copies canonical options,
replaces the app alias path, adds cacheDir and uses `--configLoader=runner`.
Private probe configuration additionally sets private root and the exact owned
setup-file path. No unsupported-cache setup trial occurs in this review.

## Independent terminal results

| Evidence | Terminal result | What it establishes |
|---|---|---|
| `direction.log` | Exit 0 | Candidate direction records are admitted with the recorded existing reminders. |
| `baseline.json`, `baseline.log` | Exit 0; seven files; 156 passed, zero failed | Focused candidate tests run against this checkout. |
| `probes.json` | Exit 1; three passed, four failed | New refusal expectations expose accepted null spend, nonfinite numeric string, null invoice-line amount and misclassified internal undefined function. |
| `harmless.json` | Exit 0; 23 passed | Appending a comment to the private exact loader copy survives the copied loader tests. |
| `duplicate-identity-fault.json` | Exit 1; 19 passed, four failed | Replacing the private unique-id condition with false breaks the four repeated-primary-key assertions. |
| `restored-loader.json` | Exit 0; 23 passed | Original private loader bytes restore the original passing behavior. |
| `diagnostic-boundary-corrections.json` | Exit 0; seven passed | Private required-amount/finite-string checks and removal of unconditional 42883 classification resolve the new probes. Diagnostic code is not shipped. |
| `probes-restored.json` | Exit 1; three passed, the same four failed | Exact candidate bytes restore the original exposed boundary failures. |
| `page-prefill.json` | Exit 1; one selected assertion case failed | Readable budget 1000 becomes a blank edit field when spend fails. |
| `page-prefill-control.json` | Exit 1; one selected case passed, one failed | The same budget/progress prefill works with a successful spend source and fails with an unrelated spend error. |

The baseline covers project-budget-queries, project-budget, project-budget-panel,
project-budget-snapshot-migration, project-detail-page,
the-deliverable-update-control-is-reachable, and
the-record-reassignment-control-is-reachable.

The fault's four failures name repeated deliverables, spendEntries,
clientInvoices and invoice lines. Each fails `expected false to be true` at its
unreadable assertion. The harmless control first establishes that a runner
startup failure is not being counted as a killed fault. New numeric probes keep
valid $12.34, honest zero and negative rejection as controls. Diagnostic private
corrections reverse the four new failures. They do not test a complete proposed
fix, precision policy or native constraints.

`mutation_harness.py` restores the private loader in a finally block.
`restoration.json` records its exact SHA-256. The restored copy equals the
candidate loader. `source-before.json` and `source-after.json` agree for all 15
candidate changed paths. No tracked source is mutated for these controls.

The author's lint exit 0, scoped TypeScript exit 0 and 31 named faults remain
author evidence. I read their command/result records and the disclosed limits;
I do not describe them as independent reruns. Their TypeScript configuration
does not include the full project page closure. No added source implementation
or repository guard needs another lint/compiler acceptance claim in this
review-only commit.

## Dependency and incident custody

`dependency-versions.json` independently matches ten installed donor versions to
this checkout's lockfile: Vitest 4.1.11, Vite 7.3.6, TypeScript 5.9.3, ESLint
9.39.3, Zod 4.4.3, Supabase JS 2.110.7, React 19.2.3, React Vite plugin 5.1.4,
jsdom 28.1.0 and Testing Library React 16.3.2. This is relevant-package parity,
not whole-donor lockfile parity or an audited dependency installation.

The author's `donor-cache-incident.json` records an observed 1,330-byte result
file with SHA-256
`c1cec919a5f2ab82994b914a4052a28507c727c59a3c3f1e694c0d9828e8e398`
and mtime_ns `1792174806344992322`. Its pre-incident bytes remain unknown.
Independent `donor-cache-before.json` and `donor-cache-after.json` retain equal
hash, size and mtime for the observed result file across this review. Read-only
namespace enforcement protects the full donor during every review check.
Neither result establishes restoration of the earlier incident.

All failed assertions and diagnostic trials remain private. The first copied
page-test attempt fails before collecting tests because its second relative
helper import still points inside the private directory. The raw unresolved
`./helpers/report-evidence-cases` error remains in
`page-prefill-setup-failure.json` and its log. Correcting that private import to
the owned app alias permits the named assertion to execute. This setup failure
is not a killed fault. No cache write or canceled command occurs in this
review's test sequence.

## Blind categories remain open

- Synthetic envelopes and private loader copies cannot prove production RPC
  output, real schema constraints, caller grants/RLS, SQLSTATE origin, API caps,
  snapshot consistency, cancellation, memory capacity or live recovery.
- SQL regex assertions can reject selected source edits while still admitting
  the cause-blind fallback in P2-3. They neither parse SQL nor execute its ladder.
- DOM tests verify conditional components and mocked page wiring. They do not
  establish identified-build navigation, desktop/390px usability, console
  behavior, actual accounts or useful financial artifacts.
- A matched app tree, exact restoration and passing direction guard do not
  establish whole-page compilation, a build, CI or release acceptance.
- Amount validation does not repair aggregate decimal precision, accounting
  attribution, labor/cash/reimbursement coverage or other capped registers.
- The kernel mount observation establishes write denial in this process
  namespace. It does not attest other sessions or historical donor contents.
