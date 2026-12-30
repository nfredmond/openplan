# Dead code — the work-list

`npm run deadcode` runs [knip](https://knip.dev): unused files, exports, types and
dependencies.

## Read this before acting on the output

**In this repo, orphaned code is usually UNFINISHED, not obsolete.** Of seven
orphaned API routes found on 2026-07-30, six were complete working capability
nobody had wired up and exactly one deserved deletion. **Treat the report as a
work-list, not a delete-list** — the first question is "should this be wired up?",
not "should this go?".

**Knip cannot see string references.** This codebase addresses Supabase tables by
name, builds route paths from template literals, and dispatches on registry keys.
Live code will be reported unused. Check before deleting.

**It does not cover the Python workers** in `workers/` (a separate stdlib-only
suite), **or the database**. Schema is deliberately out of scope: see
`CLAUDE.md`, and note that two of five billing-named tables are load-bearing.

**Half of it is a build gate; half of it is still a report.** Since 2026-08-04
`npm run deadcode` runs inside `qa:gate` — see "The ratchet" below for exactly
which findings fail the build and which only print.

## First run — 2026-07-30, v0.2.0

| Category | Count | Assessment |
|---|---|---|
| Unused files | 6 | **triage needed** — the highest-signal finding |
| Unused dependencies | 3 | `next-themes` + 2; removable once confirmed |
| Unused devDependencies | 2 | `shadcn` + 1 |
| **Unlisted dependencies** | **2** | **real fragility** — see below |
| Unused exports | 253 | mostly internal-use exports; low priority |
| Unused exported types | 367 | same; low priority |

### The six files — triaged 2026-08-03, all DELETED, decisions recorded

Every one turned out to be residue of a superseded or dismantled era — none was
an unfinished feature, which bucks this repo's usual pattern (the commit that
deleted them records each supersession):

- `location-picker-map.tsx` — point-only picker superseded by
  `geometry-picker-map.tsx` (points, lines, polygons) in the "engagement full
  vision" commit, which removed the import and left the file.
- `app-sidebar-link.tsx` — command-center-era nav for the deleted `/admin` console.
- `county-geographies-client.ts` — county-search client superseded by the
  TIGERweb place-resolver front door.
- `county-runtime-presets.ts` — preset picker removed on purpose in April's
  "Simplify county run surfaces" (−884 lines); its ActivitySim-smoke preset is
  the capability CLAUDE-era notes record as deferred.
- `operational-events.ts` — pilot-workflow-spine residue.
- `markdown-proof-helpers.ts` — helper for the deleted proof-packet lane.

**The triage also caught a two-hop orphan the route guard could not see:**
`/api/geographies/counties`'s only "caller" was `county-geographies-client.ts` —
a file nothing imported. The route-caller guard credited the route via a string
in dead code. Deleting the dead client made the truth visible and the route went
with it. **Correction (2026-08-04): the deletion was NOT equivalent.** The
counties route was the only code wrapping county search in
`withWorkspaceIntegrationContext`, so deleting it silently broke workspace
Census keys on the live front door — a workspace that self-served a key was
told the deployment had none. The seam is restored in
`api/geographies/places/route.ts` and pinned by
`src/test/places-route-workspace-census-key.test.ts`, which asserts the search
runs INSIDE the context. (2026-11-02: county search now reads keyless
TIGERweb, so the places route no longer needs the context. The wrapper is
removed and the test is now `src/test/places-route.test.ts`.) Lesson: before deleting an orphan, diff its body
against its replacement for seams the replacement never carried, not just for
reachability. And `/api/csp-report`
turned out to be genuinely browser-called via the CSP header's `report-uri` —
now allowlisted with its real caller named.

### Unlisted dependencies — FIXED, and the record of why they mattered

`server-only` (`src/lib/models/run-reconcile.ts`) and `jszip`
(`src/test/knowledge-base-extract.test.ts`) were imported but not declared in
`package.json`. They resolved because something else hoisted them — a build that
works by accident and breaks silently when a transitive dependency changes.

**Both are declared as of 2026-08-04** (`server-only` in `dependencies`, `jszip`
in `devDependencies`), each still with exactly one importer, and knip reports no
unlisted dependency. The `unlisted` rule is now at error severity, so this class
fails the build rather than waiting for someone to read a report.

## The ratchet — 2026-08-04

`qa:gate` runs `npm run deadcode` (about two seconds). The severities in
`knip.json` decide what a finding costs:

| Finding | Severity | Why |
|---|---|---|
| unused **files** | **fails the build** | the shipped-invisible defect class, in its cheapest form to catch |
| unused **dependencies** / **devDependencies** | **fails the build** | small, stable list; a new one is nearly always real |
| **unlisted** / **unresolved** / **binaries** / **catalog** | **fails the build** | a build that works by accident |
| unused **exports** and **exported types** | printed only | 635 of them today — see below |

**The export backlog is deliberately not gated, on evidence, not on nerve.**
Two things make a gate there cry wolf, and a gate that cries wolf gets
overridden — and then so does the real one. First, the count moves under you:
two runs four minutes apart on 2026-08-04 differed, because another lane was
editing the tree at the time. Second, knip is right about the symbol and wrong
about the defect: every re-export in `src/lib/aerial/public.ts` is reported
unused, and that file is the aerial module's deliberate separability boundary,
documented as such at the top of the file. Failing the build on a designed
architectural surface teaches people the gate is noise. Revisit if the list is
ever triaged down to something small enough to enumerate.

**Only the dependency half of the baseline prunes itself. Do not read the file
half as ratcheted — it is not.**

`treatConfigHintsAsErrors` is on, which covers `ignoreDependencies` and only
that: a stale entry there is a build failure, whether the package went back into
use or left `package.json` entirely. Measured 2026-08-04 against knip 6.29.0 by
running it on copies of `knip.json`: adding `zod` (imported all over `src/`) and
adding a package name absent from `package.json` each produced
`Configuration hints (1) … Remove from ignoreDependencies` and exit 1. So the
dependency entries below can only shrink, and nobody has to remember them.

**`ignoreIssues` gets no such check.** In the same measurement, an
`ignoreIssues` key naming a live imported file (`src/lib/geographies/place-resolver.ts`,
which knip would never report unused) and an `ignoreIssues` key naming a path
with no file behind it were both accepted in silence — exit 0, nothing printed,
no hint. Deleting the ignored file does not retire its exemption; neither does
wiring it back up. The `src/components/ui/**` block is therefore **known debt
with no timer on it**: pruning it is a manual act, and if a future session wants
that half ratcheted it has to build the check itself rather than assume knip is
doing it.

### Current dependency exceptions

Each entry is a claim you can check by reading the code. **Shrinking this list is
the work; adding to it needs a reason written here.**

- **`supabase`** (devDependency) — a CLI, not an import. It is run as
  `npm exec -- supabase start`, which knip cannot see. Keep.
- **`axe-core`** supplies the accessibility checks. The QA harness loads
  `axe.min.js` by path.

On December 29, 2026, we removed `sonner` and `next-themes`. OpenPlan uses
`ActionFeedback` and its own `ThemeProvider`.

`src/components/ui/**` is exempted from file/export findings rather than removed
from the project entirely, so a dependency imported only by a shadcn component
still counts as used. Under the old blanket `ignore` it would have been reported
unused — which is precisely how a real finding gets dismissed as noise.

## Modules only their own tests used — removed 2026-12-24

Knip reads tests as entry points, so it cannot report a module that only a test
imports. A search from pages, routes and scripts found these. Each replacement
was read before the old code went.

`src/test/app-code-is-reachable-from-the-app.test.ts` now runs that search and fails
on a new one.

| Removed | What does the job now |
|---|---|
| `lib/dashboard/run-figures.ts`, with `lanePressure`, `medianOverallScore`, `reportsGenerated` and `formatTimeToFirstResult` | The dashboard page, rebuilt in `c024532fe`. A failed or cut-off runs read still says so. |
| `components/rtp/rtp-registry-next-action-shortcut.tsx` | `rtp-registry-packet-queue-command-board.tsx` and the row actions, which attach the same modeling evidence. |
| `components/invoicing/receivable-aging-strip.tsx`, with `buildReceivableAgingSummary` | `components/invoicing/contracts/cash-position.tsx`. Same aging steps on the workspace calendar, with a column for a missing due date. |
| `lib/engagement/translation.ts` | `translation-generation.ts` and its queue and worker. |
| The perimeter exporter in `lib/aerial/dji-export.ts` | `lib/aerial/flight-exports.ts`. The live area check moved to `lib/aerial/aoi-polygon.ts`. |
| `lib/api/county-geographies.ts` | `place-geographies.ts`. |
| `reviewPortfolioImport` in `lib/projects/portfolio-import.ts` | `reviewPortfolioWorkbook` in the same file. It gained two checks only the old one had: a CSV row longer than its header, and a file with no project rows. |
| The state equity designation loader and its route | Nothing. No analysis read the table it filled. |

`lib/models/charts/road-class-bars.ts` and `published-vmt-shares.ts` look the
same but are unfinished work. The modeling worker still records
`vmt_by_road_class` for them. Keep them until that figure is wired up.

## Functions nothing called, not even a test (removed 2026-12-24)

| Removed | Note |
|---|---|
| `runABMSample` and `exportTripsToCSV` in `lib/models/sketch-abm/abm-runner.ts` | The sampler drew households with unseeded `Math.random()`. `runABM` is the only entry point and is unchanged. |
| `generateStopPattern` in `tour-generation.ts` | Also unseeded. The runner never asked for stop purposes. |
| `sampleDestinations` in `destination-choice.ts` | A loop around `chooseDestination`, which stays. |
| `getTypicalDepartureTime` and `checkTourFeasibility` in `time-of-day-choice.ts` | `scheduleTours` does the scheduling. |
| `getOperatorControlProfile` in `lib/stage-gates/operator-controls.ts` | The stage-gate summary looks profiles up by evidence id. |

No function the sketch model runs was edited, so its seeded results are the same.

Kept on purpose. Except where noted, a search found no caller in a page, route or
script. Three read like rules that should be live. A test still exercises each
of the others.

- `touchScenarioLinkedReportPackets` in `lib/reports/scenario-writeback.ts`.
  Open question: should a changed scenario mark its reports stale?
- `isPassingCountyRunGateStatus` and `transitFeedStampViolation`. The same kind
  of question. Their callers were not searched in this pass, so check before
  deleting.
- `generateTourFrequency`, `getMaxToursPerDay`, `calculateAccessibility`,
  `getTopDestinations`, `formatTime` and `DEFAULT_SKETCH_REFERENCE_BENCHMARKS`
  in the sketch model. The model audit counts in
  `src/test/foundation-audit-ratchet.test.ts` were measured with these tests in
  place, so removing them needs those counts measured again.
- `computeNpvFromCashFlows`, `runBcaSensitivity` and `bcaFactBlocks` in
  `lib/bca`, `atpGrantFactBlocks` and `ceqaVmtFactBlocks` in `lib/planner-pack`,
  `buildPlannerReadableModelingEvidenceSummary` in `lib/reports`,
  `deleteVersionRows` in `lib/gtfs/persist.ts`, and the other three functions
  in `operator-controls.ts`.

## December 29, 2026 cleanup

Removed the obsolete survey draft and portal helpers, unused GIS and report
types, unused translation rate constants and an extra photo lookup. Photos
still go through the authenticated route. The database still enforces metering.
Checked tracked references, including paths ignored by default file searches.

Eight guard suites now reuse their source inventories. The Explore tests
share a fixture and the county application checks reuse one PDF. Pagination
trials still render every document and inspect its last physical page. Kept
the full date check and the live database tests. A skipped database test in
the ordinary unit run needs its separate isolated run.

Knip found no unused files or dependency failures in this pass. Its remaining
export warnings still need individual review for registry access, generated
code, external callers and unfinished capabilities.
