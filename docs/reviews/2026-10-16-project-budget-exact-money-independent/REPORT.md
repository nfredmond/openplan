# Exact-money source review requests one formatter correction

October 16, 2026. One P2 finding remains. No P1 finding is established within
this review. Return the candidate for the bounded decimal-scale correction.
The retained arithmetic evidence supports the 11 supplied-RPC cases, including
all six original lost-cent cases. It does not establish native finance behavior,
complete application compilation, M11, CORE-PM-01, KL-023 or v1 acceptance.

## P2-1: Handle tiny exponent inputs without constructing their decimal denominator

Location in the reviewed commit: `openplan/src/lib/money/optional-amount.ts:43`
and `openplan/src/lib/money/format.ts:117`.

`parseExactDecimal` accepts a safe-integer exponent when `Number(text)` is
finite. A sufficiently negative exponent underflows to zero, which is finite.
For `"1e-9007199254740991"`, the parser returns units `1n` and scale
`Number.MAX_SAFE_INTEGER`. The cents formatter then evaluates a power of ten
based on that scale before it can round the amount. The error escapes the public
formatter. This is a regression for a supplied string admitted by its declared
`number | string` interface.

The root's finite two-module production diagnostic records this exact call:

```ts
formatMoney("1e-9007199254740991", { precision: "cents" })
```

The original `0ceedbbd174edb557e90b5bf6a144592e8120bb4` formatter returns
`$0.00`. Candidate `360420ac42f34d2514bec91a0cd796804a8bd78f` throws
`RangeError: Maximum BigInt size exceeded`. I read the diagnostic, results,
resource and terminal receipts, and independently match both old and current
compiled-input files to their exact Git bytes. Ordinary `0`, tiny `1e-100` and
nonfinite `1e309` controls retain their expected results. A harmless compiled
annotation and restored original inputs repeat the same outcomes. This review
does not rerun the extreme input or attempt large successful allocations.

The diagnostic is terminal zero because it expects and records the candidate
failure. Its private root is
`/home/nathaniel/.local/state/openplan/project-money-decimal-scale-readback-20261016-01`.
`result.json`, `probe.cjs`, `source-pins.json`,
`records/probe/{resources,intent,returned-process,exit}.json` and
`parent-exit.json` identify its scope and terminal result. The parent duration
is 1.124910 seconds. The in-probe peak sample is 99,344,384 bytes; the later
recorder sample is 104,587,264 bytes. Both report zero memory events. Actual
limits are 1 GiB, zero swap and 50 percent CPU, with a 128 MiB Node heap and a
20-second unit maximum. This is arithmetic refusal, not an observed OOM.

The same unbounded-scale pattern appears in `moneyCents` at line 57,
`formatMoney` auto mode at line 150 and range comparison at line 180.
Those paths are source inferences, not additional runtime reproductions.
The project RPC loader's string validator rejects exponent notation, so this
fixture does not establish a stored project-budget input path. The shared
formatter also serves other screens and generated reports, but their presence
does not prove that a stored value or HTTP request can deliver this exact text.
No browser failure, cross-user exploit, hosted incident or P1 severity follows.

Keep exact amounts and the existing input meanings. Determine rounding,
integrality and ordering from significant digits and scale before constructing
large powers; handle zero without allocating its denominator. Required-cent
validation should report fractional cents without materializing a denominator
far larger than the coefficient. Do not fix this by capping rows, shrinking the
amount domain arbitrarily, converting aggregates to Number, or widening a
financial tolerance. Add finite controls for the repaired paths, including
ordinary tiny inputs, zero coefficients and signs. Fresh review must identify
the corrected bytes.

## The review uses a separate docs-only checkout

- Reviewed commit: `360420ac42f34d2514bec91a0cd796804a8bd78f`.
- Reviewed application tree: `98535591a5a5916e0ffaef4125196366d3816410`.
- Author checkout: `/home/nathaniel/.t3/worktrees/openplan/t3-88a8a5f3`.
- Actual T3 review binding: `/home/nathaniel/.t3/worktrees/openplan/t3-7163fdbc`,
  branch `t3/project-budget-exact-money-review`.
- Review starts clean at `05dd3e8da4a4572437f06e771b0a2477873e681f`; its application
  tree remains `1e0b6522002b2485d37086790808c0217ff77cfe`.
- Ownership covers this NEW review directory and NEW private root
  `/home/nathaniel/.local/state/openplan/project-budget-exact-money-independent-20261016`.

My initial status message incorrectly called the author checkout the assigned
review checkout. Explicit workdir commands there performed reads only. The
user corrected that attribution before any writes. Cwd, Git and T3 thread
metadata establish the separate review binding above. All new files are in
owned storage. Neither checkout's application source changes. No local
integration, fast-forward, push or PR runs. The author remains clean at the
reviewed commit after inspection. T3 configuration confirms GPT-6.1 Sol, high
reasoning; no nested agents run.

The subject comes from exact Git and a private exact-source overlay. I read the
full author REPORT, VALIDATION, SOURCE_SEALS and evidence manifest, the complete
changed application/test diff, the original arithmetic report and evidence,
and the relevant input, page, portfolio and formatter consumers. Prior reviews
`1dd66a5edc1c64ebda67537e7bc3e08b535ffa94` and
`e5f69c366ac2645fb2ddf88ffd69a64744db75d7` remain preserved. The latter's
invalid-stated-budget-lane finding belongs to the separate loader correction.
It is neither fixed nor owned by this candidate or review.

Product authority includes AGENTS.md, the V1 contract, ROADMAP M11,
CORE-PM-01, relevant known issues, the capability matrix, architecture and the
October 6 direction review. Planner-writing, prove-it and any-place apply.
The direction check waits for the authorized compiler window. Its bounded
result and overlay limits appear in [VALIDATION.md](VALIDATION.md).
No product authority is redated or promoted.

## Arithmetic, representations and consumers retain their stated meaning

BigInt cent accumulation replaces floating dollar addition. The number/string
result guard checks finite conversion, shortest decimal reconstruction and
`toFixed(2)` text. A safe-integer aggregate-cent check alone would miss two
retained cases that require string results. JSON carries numbers or strings,
never BigInt. Subtraction and comparisons use cents, and pace verdicts use
unrounded cross-products with the existing ten-point boundary. Display percent
rounding stays separate from the verdict.

I independently reconstruct the retained 11 artifact references with integer
cents. All candidate project/direct-deliverable values match. The old artifacts
retain six mismatches. This is an artifact audit of actual earlier production
runs, not a new execution or native transport acceptance. The ordinary cases
and 2/19/49-row controls remain part of that evidence.

The budget and portfolio consumers preserve direct spending as actual cost,
separate sent/paid billing and drafts, stale/unallocated spend, excluded unknown
billed-line attribution with disclosure, missing versus zero budgets, coverage
rules and stated-budget precedence. Exact comparison preserves one-cent
crossings even when rounded percentages coincide. The board's `Direct spending`
label matches its existing cost basis. Role checks, touched-field writes,
loader, SQL19 and migrations do not change in this candidate.

The shared formatter's wider surface matters. The source search finds 57 paths
mentioning `formatMoney` or `formatMoneyRange`, including the implementation,
tests, UI helpers, invoice/reimbursement and measure output, RTP/public-plan
surfaces, assistant summaries and report generation. Relevant wrappers either
pass numbers, preserve strings or already convert values before calling it.
This correction cannot restore digits already lost by those other calculations
or conversions. It does not make every report/export an exact-money workflow.

Within the selected evidence, formatting preserves recorded currency, the
existing USD default, pinned en-US convention, symbol/code selection, JPY zero
and KWD three fractional digits, malformed-code labeling, negative signs,
whole/auto rounding and exact range ordering. No new place-specific default
appears. This is source and Node/jsdom evidence, not worldwide practitioner or
browser-Intl acceptance.

## Evidence supports bounded checks, not final-source mutation completeness

All nine author source SHA-256, byte-length and Git-blob seals match. All 126
pinned author private top-level artifacts and all 113 original arithmetic
private artifacts match their hashes, lengths and modes. REPORT and VALIDATION
match their declared hashes. The parent evidence does not seal scratch/cache
contents as a complete tree. [SOURCE_SEALS.json](SOURCE_SEALS.json) and
[EVIDENCE_SUMMARY.json](EVIDENCE_SUMMARY.json) retain the audited identities.

The final author unit records terminal zero, 102.149 seconds, 485,269,504 bytes
peak and zero memory events. Its selected result is 175 tests in eight files,
scoped strict types, focused lint and 11 supplied-RPC readbacks. Scoped types are
not a full application compile. I inspect the retained logs and commands rather
than duplicate those suites.

The raw mutation assertions support 24 distinct intended faults across the
candidate sequence. Earlier accumulation/representation/meaning faults do not
all share final source bytes. The final seven-fault campaign records baseline,
harmless survival, named assertion failures and restored baseline against final
production hashes. The fixed-cent representation removal has its own earlier
named failure; its money-helper restoration hash matches final bytes, while
some other files at that time differ. The original nonzero reader/setup trials
remain failures, not successful campaigns or generic kills. No claim says all
24 faults were rerun on exact final source.

The tests exercise real arithmetic/formatters and consumers. They do not mock
those subjects. Their integer references and supplied transport provide useful
checks, while the confirmed exponent failure identifies an input category they
do not cover. No new production test or guard is added by this docs review.
The author report's stray backtick/period fragments remain unchanged.

## Disposition and open boundaries

Return this exact candidate for P2-1. No second P1/P2 finding is established
within the inspected source/evidence boundary. This does not dismiss the prior
input or arithmetic findings and does not turn root's staged loader files into
committed application source.

Native NUMERIC/JSON/RPC behavior, installed ACL/RLS, committed 1,201-row fixtures,
controlled snapshot concurrency, upgrade/restore, identified desktop/390px
journeys, browser Intl, usable exports and practitioner financial reconstruction
remain open. Scientific, hosted, M11 and v1 acceptance remain open. No full
suite, build, native SQL/RLS/DB/Docker/socket/API/browser/account/provider/real
CLI/hosted/release/main operation runs. Retain all source identities, earlier
reports and failed receipts for the later independently reviewed combined join.
