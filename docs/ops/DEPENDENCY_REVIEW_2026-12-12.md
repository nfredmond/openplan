# The full application audit clears with no exceptions

December 12, 2026 UTC. This record updates KI-2026-09-05-046. The November
assessment and the interim decision below describe earlier lockfiles.
The [exception list](../../openplan/audit-exceptions.json) is empty.

## Current decision

Use the [npm lockfile](../../openplan/package-lock.json) and a production-only
[worker installation](../../workers/hosted-node/Dockerfile). The two nested
copies of minimatch move from 10.2.3 to **11.0.10**. ESLint keeps the callable
3.1.4 copy. The earlier cross-spawn and ws updates remain in place. The
owner approved one additional development dependency,
[`@isaacs/nonrecursive-glob-match` 1.1.0](https://registry.npmjs.org/@isaacs%2fnonrecursive-glob-match/1.1.0).
It has no dependencies. No other package name entered the application lock.

The first replacement, 11.0.8, cleared the two moderate findings below.
The full audit then caught [GHSA-3924-r96c-gp9w](https://github.com/advisories/GHSA-3924-r96c-gp9w),
which includes 11.0.6 through 11.0.9. Both the
[11.0.10 package](https://registry.npmjs.org/minimatch/11.0.10)
and its new matcher use BlueOak-1.0.0. Preserve their license notices on
redistribution. The parser updates retain MIT terms. The checks compared
the changed packages' published metadata, engine requirements, integrity
values and packaged license texts on December 12. They did not independently
authenticate signing keys.

- [TypeScript ESLint 8.73.0](https://registry.npmjs.org/typescript-eslint/8.73.0)
  fits the installed Next lint configuration. Its
  [parser](https://registry.npmjs.org/@typescript-eslint%2ftypescript-estree/8.73.0)
  accepts minimatch 11. This also updates ts-api-utils to 2.5.0.
- [`@ts-morph/common` 0.27.0](https://registry.npmjs.org/@ts-morph%2fcommon/0.27.0)
  declares minimatch 10. **The override for this parent exceeds its declared
  range.** Its named matcher call passed the local compatibility checks.
  The supported upgrade through [shadcn 4.24.0](https://registry.npmjs.org/shadcn/4.24.0)
  would introduce an additional package. Recheck the supported chain when
  updating the component tools. Retire the override once the parent accepts
  a patched version.
- The [worker supervisor](../../workers/hosted-node/supervise.mjs) runs
  seven queues through tsx. The runtime dependency list now includes that
  existing loader. The 29 reclassified lock paths cover tsx, esbuild, its
  platform binaries and fsevents. No version or integrity value changed
  in that step. The worker runs `npm ci --omit=dev`. Its build needs
  neither the matcher nor the lint and component command line tools.

## Checks on the revised package set

On Windows with Node 24.22.1 and npm 11.19.1, `npm ci --no-audit --no-fund`
installed 914 packages. The dependency graph, raw full and production-only
audits, `npm run audit:dependencies`, direction check, full lint, TypeScript
check and the six real worksheet PDF tests passed. Both audits reported
zero advisories. The application audit continues to run all 19 braces
checks and 11 policy tests, including the check for multiple advisories
on one package. A successful audit covers only the findings available
from the registry at the time.

Each nested matcher passed 22 ordinary path cases. The checks exercised a
typed project-service parse with an allowed and a refused file, lint of
valid and invalid TypeScript, actual ts-morph glob selection and source
rename, and compilation of the shadcn stylesheet. Replacing the real
matching call with an incorrect result failed the check. These cases do
not cover every input the CLI could receive. The worker test checks the
clean install command, loader and development classification. Two harmless
changes passed and eight broken install or classification changes failed.
The source check alone cannot establish deployed contents or queue health.

## Superseded assessment at `8b3e2b1a9`

This interim decision predates approval for the new matcher. It did not
reach production. The December 19 review date below applied only to those
temporary exceptions. The earlier findings and disagreement follow.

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

### First patch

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

### Exposure before the matcher update

Queries on December 12 identified these installed copies under `openplan/`.
The exception register at `8b3e2b1a9` bound each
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

The worker image at `8b3e2b1a9` installed development
dependencies. A local webpack build yielded 442 Next file traces with 2,334
distinct paths. None named minimatch, either affected parent or shadcn
JavaScript. Static esbuild input lists for the [seven worker entry points](../../workers/hosted-node/supervise.mjs)
and the tsx loader likewise found none. The web and document worker traces
include ws as expected. These are local observations. Static traces can miss
dynamic imports, optional entry points and deployment differences. A source
checkout or an outside component registry can supply untrusted inputs.

### First patch checks and limits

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
