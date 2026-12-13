# Keep OpenPlan and simplify one workflow at a time

December 13, 2026 UTC. This engineering decision supports the
[December product review](product-direction/2026-12-12-from-applications-to-delivery.md).
The [roadmap](../ROADMAP.md) sets priorities. The
[v1 contract](../product/V1_PRODUCT_CONTRACT.md) still applies in full.

## Decision

Keep the existing application, records and deployment. Replace a particular
part when it cannot give a planner one dependable answer. A report that
requires review in Projects must carry that same warning into the funding
decision that cites it. Establishing that rule once is worth more than
making each page shorter.

A new application could start with consistent rules for identity, evidence
and money. It would still have to read existing decisions, reconstruct the
same balances and prevent the same unauthorized changes. Rebuilding a form
does little to prove that a rejected request stays out of paid totals.
Continued development without cleanup also has a cost. Tests in this
review were protecting screens that planners could no longer reach.

Reconsider a full replacement if several required workflows cannot share
identity, authority or records under the current design. First compare an
alternative on the same work, including an old award with a corrected
claim, a report whose source changed, a public comment through response and
recovery of an interrupted model run. Compare defects, effort to change a
rule, migration and recovery. Preserve the ability to read historical
artifacts and repeat separate AequilibraE and ActivitySim checks. Faster
code generation alone provides no evidence of scientific validity.

## What the source shows

At [8c0b00a8](https://github.com/nfredmond/openplan/tree/8c0b00a8b200c71de14deb072ae266e6d9c7a0a4),
a count of tracked application source under `openplan/src` found 506,069
physical lines outside the test tree and 495,360 in tests, helpers and
fixtures. This excludes migration history, protected data and worker code.

A narrower scan looked for repeated text across different JavaScript and
TypeScript files within each group. It stripped indentation, skipped empty
lines and lines beginning with `//`, `/*`, `*` or `import `, and compared runs
of 12 remaining lines with at least 240 bytes including line breaks.
Overlapping runs count once per line in each file.

| Group | Nonblank lines | Lines in matching runs | Files with a match |
| --- | ---: | ---: | ---: |
| Application pages, API, components and library | 462,930 | 9,469 | 262 of 2,093 |
| Tests and fixtures | 440,696 | 11,799 | 378 of 2,128 |

The counts include both copies. They miss rules expressed in different
words and may include useful repetition. They cannot predict deletion,
build time or planner time saved.

## First change and independent challenge

The only application caller in
[Project Overview](../../openplan/src/app/%28app%29/projects/%5BprojectId%5D/_components/project-overview-tab.tsx)
passes a summary and a readiness rollup together. Two earlier panels had
test callers only. The combined panel also had a loading branch that the
caller never used. The change removes those paths and tests the panel
planners actually open. Both existing section links remain.

Relative to [11f5a318](https://github.com/nfredmond/openplan/tree/11f5a318c32d5eb032ce2b38f340031401f689c6),
the application loses 409 lines and the test tree loses 173, net of new
coverage. A local comparison rendered the original and updated panel with
the same eight inputs. The markup matched in all eight cases. Changing
one original link target broke the comparison in every case. This checks
rendered markup in a test environment. It cannot establish browser layout,
navigation, server behavior or accessibility.

The six focused suites passed 260 cases before and after temporary edits.
Independent review prompted an eighth panel case. All eight passed with
the original panel inputs and after restoration. The added case checks
that a failed aerial read takes precedence over a setup warning in both
the link and the adjacent summary. Harmless changes passed.
Broken examples caught a lost link, missing
caveats, incorrect setup counts, a suppressed report hold, advice to
regenerate an unassessed report and an unreadable source presented as
missing. Separate checks caught uppercase labels, low contrast and
reintroduced jargon. The original word counts failed after the deletion.
The revised counts keep the tighter limits.

An independent source review favored incremental cleanup and selective
replacement. It proposed ceilings for the remaining jargon counts and a
narrower workspace read on the reimbursement page. A ceiling would let
editors remove jargon without changing the test. This decision retains
exact counts so deleted wording cannot return unnoticed. The page also
shows the next workspace action. Removing its inputs requires evidence
that the recommendation remains correct when another project takes
priority. No query savings are claimed here.

A test can go when its behavior has no supported caller or a simpler test
still detects the same consequential error. Source rules, live database
permissions, recovery checks and planner journeys answer different
questions. Preserve them until a replacement detects the same failures.
