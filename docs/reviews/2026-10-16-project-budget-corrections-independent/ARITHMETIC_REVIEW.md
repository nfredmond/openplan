# Root's readbacks establish an inherited cent-precision defect

October 16, 2026. These are root-owned production-source readbacks, supplied
during this review. I inspect the scripts, results, namespace records, unit
intents and terminal streams. I do not rerun their production probes. They do
not execute SQL, RLS or a browser and do not establish professional acceptance.

## The evidence matches this candidate

The two private evidence roots are:

- `/home/nathaniel/.local/state/openplan/project-budget-cent-arithmetic-readback-20261016`.
- `/home/nathaniel/.local/state/openplan/project-budget-cent-arithmetic-readback-20261016-safe-range`.

Both identify `ae3f4c72d5d4e17f3aa9970a0cef2d8f9afd7dd1`, app tree
`ef1674c66de60487c15c54a52b2e8e2f4e71d22e`. All six source pins independently
match this review checkout: budget, loader, optional-amount, invoice-records,
deadlines and pending-schema. The script hashes match the recorded intents.
The CommonJS loader transpiles the actual TypeScript source and rejects
unexpected runtime dependencies. This is source execution, not a type-check
or a Next.js build.

The RPC is explicitly synthetic and asserts the function name and project
argument. The real loader admits every supplied row group with no pending or
unreadable flag and retains its full row count. The real budget builder then
computes project spend and attributed deliverable actual cost. Expected cents
come from literal decimal parsing into BigInt, independently of the production
money conversion and accumulator.

I independently reconstruct every recorded expected total from the decimal
literal and row count, and check each safe-cent classification. Harmless comment
and restored campaigns have identical outcomes. Known 124.00, changed 124.01 and
wrong-total controls show the oracle can reject mismatches. The terminal streams
report main exit zero; that means the diagnostic campaign completed, not that
cent accuracy passed. The first run has its separate unit-exit receipt. At the
review snapshot, the safe-range run has a terminal exit-zero stream but no
separate unit-exit.json; I do not invent one.

Both results report 1 GiB memory, zero swap, CPU50 and zero memory pressure/OOM
events. Memory peaks are 144,961,536 and 145,682,432 bytes. Namespace receipts
report read-only subject and donor. Original intent limits runtime to 120
seconds. These are inspected root receipts, not independent observations of
those processes by this reviewer. Captured copies and their hashes remain in
this review's private directory with `root-arithmetic-evidence-review.json`.

## The failures occur on both sides of safe-integer cents

For rows each valued at 999999999999.99, the first run records:

- 101 rows: expected 100999999999998.99, actual 100999999999998.86.
- 1001 rows: expected 1000999999999989.99, actual 1000999999999998.25.

Both expected cent totals exceed Number.MAX_SAFE_INTEGER. Those results alone
cannot establish an error within a safe-cent domain. Root's separate follow-up
then records these expected cent totals at or below that integer bound:

- 33 rows: expected 32999999999999.67, actual 32999999999999.65.
- 79 rows: expected 78999999999999.21, actual 78999999999999.20.
- 89 rows: expected 88999999999999.11, actual 88999999999999.05.
- 90 rows: expected 89999999999999.10, actual 89999999999999.03.

Project spend and deliverable actual cost show the same mismatches. Ordinary
10,000-row cases at 0.01 and 19999.99 pass, as do two and 19 maximum rows; the
follow-up's 49 maximum rows also pass. That nonmonotonic pattern matters.
Passing a larger sampled count does not validate smaller counts, and these
samples do not define a safe operating threshold.

## Per-row validity is not an aggregate numeric domain

NUMERIC(14,2) per-row transport validation is useful and remains distinct from
this issue. Every maximum row is within that admitted domain. Converting and
accumulating decimal dollar values as JavaScript Number, then rounding, does
not guarantee exact cents even when the corresponding integer cent total
would be safe. Checking only the final safe-integer-cent bound would therefore
not correct the observed cases.

This is an inherited financial correctness defect in unchanged budget.ts,
not evidence that the correction changed its formulas or caused an existing
agency loss. No P1 severity, native financial incident or accepted above-range
cent support follows. It is a concrete objection to an exact-total claim over
all admitted complete inputs. The previously unproved aggregate boundary now
has counterexamples.

Root explicitly owns a separate correction through existing money helpers.
The next design must define admissible per-row values, accumulation and
conversion/output bounds separately. It should accumulate exact minor units
with an established decimal/integer method, then either preserve exact values
through presentation or explicitly refuse totals outside a justified output
domain. A Number safe-cent cap by itself is insufficient. Do not change the
financial basis, infer shared costs, discard rows, widen a tolerance or silently
round away the failed oracle comparisons.

A new independent review must inspect the actual helper and consumer changes.
Require the retained 33/79/89/90 and 101/1001 failures, ordinary and zero/null
controls, bill-versus-spend separation, project/deliverable reconstruction,
remaining balances and supported output formatting. Bind their expected totals
to an independent literal-cent oracle. Harmless survivors, named faults and
restoration remain necessary. This document prescribes no source change in the
frozen ae3 candidate and declares no accepted replacement domain.
