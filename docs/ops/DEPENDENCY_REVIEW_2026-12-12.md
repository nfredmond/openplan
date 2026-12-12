# Two minimatch advisories remain open in development tools

December 12, 2026 UTC. The OpenPlan technical lead owns the next review **by
December 19, 2026**. This record updates KI-2026-09-05-046. The November
assessment remains a record of the earlier lockfile.

## Decision

Update two existing packages and keep two short exceptions under the
[full audit](../../openplan/scripts/ops/audit-dependencies.mjs). The unfixed
packages have no identified route from planner or participant input to either
affected operation in the current application. **Hosted Node workers install
development packages.** Lockfile classification alone cannot rule out exposure.

The lead will check supported parser and component tooling upgrades that can
take minimatch 11.0.8 or a newer fully patched release, or a verified backport.
Keep the callable 3.x API for its existing consumers. Compare the resulting
package set, licenses and installed users, run lint, component build, worker
and PDF checks, and remove each exception as soon as npm stops reporting it.
Do not extend these dates without a new exposure assessment. The audit
fails after the review date. Reassess earlier if packaging, application
imports, lint configuration or CLI inputs change. Review the component
registry and inputs before using the shadcn CLI. Do not enable project-service
pattern matching without reviewing that change.

## What changed

The [npm lock](../../openplan/package-lock.json) keeps its package paths.
Only the two installed versions, their registry locations and integrity
values change. The manifest also advances the existing ws overrides.
The application uses npm. This review makes no claim about the historical
pnpm lock or a frozen pnpm installation.

| Library | Previous | Current | Primary sources checked December 12 |
| --- | --- | --- | --- |
| cross-spawn | 7.0.6 | 7.1.1 | [Registry](https://registry.npmjs.org/cross-spawn/7.1.1), [GHSA-ghv9](https://github.com/advisories/GHSA-ghv9-86vm-4v8m), [GHSA-m6qr](https://github.com/advisories/GHSA-m6qr-m48x-3xhh), [GHSA-w3gc](https://github.com/advisories/GHSA-w3gc-668g-rf8f) |
| ws | 8.21.1 | 8.23.0 | [Registry](https://registry.npmjs.org/ws/8.23.0), [GHSA-37g9](https://github.com/advisories/GHSA-37g9-w4hg-h9qr) |

Both packages retain their MIT licenses. The before and after reports show
six distinct advisories falling to two. The high and critical entries clear.
The two remaining findings propagate through ten moderate package entries.
The raw full audit still exits 1. The production-only audit returns zero.

## What remains exposed

Queries on December 12 identified these installed copies under `openplan/`.
The [exception register](../../openplan/audit-exceptions.json) binds each
finding to its package, range and severity. The gate checks the set of lock
paths, versions, immediate nesting parents and development classifications.

| Path | Version | Observed use |
| --- | --- | --- |
| `node_modules/minimatch` | 3.1.4 | ESLint and its plugins. Outside both advisory ranges. |
| `node_modules/@typescript-eslint/typescript-estree/node_modules/minimatch` | 10.2.3 | Parser 8.56.1 uses matching for `allowDefaultProject`. The [lint configuration](../../openplan/eslint.config.mjs) and its installed Next configuration do not enable `project`, `projectService` or `allowDefaultProject`. |
| `node_modules/@ts-morph/common/node_modules/minimatch` | 10.2.3 | Common 0.27.0 uses matching in the ts-morph 26.0.0 tooling reached by shadcn 4.22.1. The application imports `shadcn/tailwind.css`, which resolves directly to CSS. The CLI can read outside component inputs. |

- [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249)
  concerns resource exhaustion during glob expansion. Versions from 7.0.0
  through releases before 11.0.1 are affected. The two installed 10.x
  parents use matching in the bounded tooling paths above.
- [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4)
  concerns incorrect literal matching after escaping. Versions 7.4.0 through
  11.0.7 are affected. Neither installed parent calls `minimatch.escape`.
  Normal matcher use does not establish use of this helper.
- [10.2.6](https://registry.npmjs.org/minimatch/10.2.6) remains in both
  ranges. [11.0.8](https://registry.npmjs.org/minimatch/11.0.8) fixes both
  findings. Neither installed parent accepts that major. A global override
  also breaks the API used by the 3.x consumers.

The [worker image](../../workers/hosted-node/Dockerfile) installs development
dependencies. A local webpack build yielded 442 Next file traces with 2,334
distinct paths. None named minimatch, either affected parent or shadcn
JavaScript. Static esbuild input lists for the [seven worker entry points](../../workers/hosted-node/supervise.mjs)
and the tsx loader likewise found none. The web and document worker traces
include ws as expected. These are local observations. Static traces can miss
dynamic imports, optional entry points and deployment differences. A source
checkout or an outside component registry can supply untrusted inputs.

## Reproduction and limits

From `openplan/`, use Node 24, npm and the checked-in lockfile. The local
checks used Windows, Node 24.22.1 and npm 11.19.1.

1. `npm ci --ignore-scripts --no-audit --no-fund` installed 913 packages.
   Compare `npm ls minimatch --all` and the lock paths with the table above.
   This installation omits lifecycle scripts. CI still runs ordinary `npm ci`.
2. Run `npm audit --json`, `npm audit --omit=dev --json` and
   `npm run audit:dependencies` separately. Only the last applies the dated
   policy. All 19 braces checks and 11 dependency checks passed with two
   active exceptions. The gate still rejects an unknown advisory at any
   severity, a production copy, an expired or stale entry and a duplicate.
   Two harmless changes passed. Fourteen deliberate faults in disposable
   copies failed, including losing a second finding for one package,
   accepting a changed version or parent and ignoring an advisory range.
3. Ordinary child-process launch and loopback WebSocket echo, pong and
   close passed. An initial smoke assertion expected a missing error field
   where Windows returned null. The corrected control also requires a
   successful exit and the expected output. No application change was
   needed for that assertion.
4. With Chrome and Poppler available, the two award worksheet test files
   (`the-worksheet-footer-covers-no-figure.test.ts` and
   `proven-job-award-real-pdf.test.ts`)
   passed six tests in total. The real-PDF cases print both worksheets for
   each of the three roles and check the extracted content. The local
   production build completed. Neither step establishes hosted acceptance.
5. Resolve paths in `.next/**/*.nft.json` relative to each trace. For each
   worker and tsx, inspect esbuild's input metadata with bundling enabled,
   Node 24, ESM, `react-server` conditions, production mode, tree shaking
   disabled and no emitted files. This inspects reachable imports under
   those settings. It does not inspect a live image or every runtime path.

The dependency update reviewer preferred waiting for a supported fix. A
separate reviewer found a short exception defensible only after identifying
the affected callers, checking worker installation and testing the PDF path.
The technical lead accepts the remaining bounded tooling risk until the
review date on that evidence. Any newly identified runtime use requires
immediate reassessment.
