# From application preparation to documented delivery

<!-- openplan-product-direction-review
review_date: 2026-12-12
review_by: 2027-01-11
reviewed_commit: b2f6116a670ab981f8a5558ca580a4a9a2aeccc7
current_release: v0.72.0
independent_contexts: 2
trigger: expired-november-queue-and-three-hosted-job-records
perspectives:
- transportation-and-travel-model-science
- land-use-statutory-and-development-planning
- environmental-climate-resilience-and-equity
- community-engagement-title-vi-and-public-decisions
- capital-programming-grants-delivery-and-reimbursement
- rural-tribal-small-and-capacity-constrained-agencies
- gis-data-evidence-and-public-records
- agency-operations-accessibility-and-recovery
- adversarial-product-strategy
decisions:
- ultimate-us-planning-operating-system
- all-planner-types
- all-fifty-states-and-dc
- california-gold-standard
- nationwide-validated-dual-demand-model
- no-calendar-or-runtime-scope-reduction
- preserve-independent-disagreement
- recheck-old-agent-decisions
- self-service-free-open-source
- human-control-and-evidence
- protect-reimbursement-decisions-and-preserve-the-fourth-job-boundary
- carry-one-source-backed-award-through-recipient-reporting
- show-the-same-report-standing-on-every-entry-path
- execute-a-separate-reproducible-validation-decision-for-each-engine
paths:
- docs/reviews/product-direction/independent/2026-12-12-practice.md
- docs/reviews/product-direction/independent/2026-12-12-science-and-operations.md
- docs/reviews/product-direction/2026-11-01-first-proven-job-review.md
- docs/product/V1_PRODUCT_CONTRACT.md
- docs/product/MILESTONES.md
- docs/product/CORE_REQUIREMENTS_LEDGER.md
- docs/product/US_PLANNING_CAPABILITY_MATRIX.md
- docs/product/US_PLANNING_CAPABILITY_REGISTRY.json
- openplan/src/lib/jurisdiction-readiness/registry.v1.json
- docs/product/capability-evidence/first-proven-job/README.md
- docs/product/capability-evidence/second-proven-job/README.md
- docs/product/capability-evidence/third-proven-job/README.md
- docs/modeling/NATIONWIDE_VALIDATION_SUCCESSOR_DRAFT_2026-10-23.md
- docs/modeling/NATIONWIDE_VALIDATION_PREREGISTRATION_V1.json
- workers/aequilibrae_worker/model_validation_acceptance.py
- docs/ops/KNOWN_ISSUES.md
- docs/ARCHITECTURE.md
- docs/ROADMAP.md
- AGENTS.md
-->

**Decision.** Finish the fourth demonstration and correct the two financial
controls. Carry the case forward until a different agency can reconstruct the
award, report what it delivered and resolve an exception. Start by giving a
planner the same answer about whether to reuse a report wherever they enter
the project. Keep an independently reproducible model validation decision in
progress alongside this work. None of the three existing demonstrations
establishes a complete profession, jurisdiction or milestone.

## Evidence and scope

The two independent reviews started from the packet generated at 02:02 UTC
on December 12 for main `b2f6116a670ab981f8a5558ca580a4a9a2aeccc7`. The packet
inventoried 68 application page entries, including 49 under `(app)`,
362 API routes and 458 migrations. Its SHA-256 was
`dfa242ad0eec7b009ee44e9ab1f663638f5aab672181b7f0e8adb659e1a09b12`.
The [practice review](independent/2026-12-12-practice.md) and
[science and operations review](independent/2026-12-12-science-and-operations.md)
remain unchanged. Each answers the ten protocol questions and covers all nine
perspectives. Their local source links refer to the pinned checkout. Use the
portion after `fourth-job-definition-20261117/` from that Git revision.
Neither reviewer ran a hosted journey, inspected a scientific holdout or
certified current legal requirements.

On December 12, 2026, from 04:17 to 04:19 UTC, the lead reconfirmed the main
reference and Vercel production alias at the reviewed revision. The
[health endpoint](https://openplan-zeta.vercel.app/api/health) returned `ok`,
commit `b2f6116a670a` and an expected 458 migrations through `20261117000200`.
Supabase reported the OpenPlan project healthy. The expected schema in the
web response is a build property. The migration operator must independently
compare the database history before installation.

All eight push runs for that revision reported success.
[Research collector evidence](https://github.com/nfredmond/openplan/actions/runs/44126882518),
[Worker security and cancellation](https://github.com/nfredmond/openplan/actions/runs/44126882523),
[Integration secret rotation](https://github.com/nfredmond/openplan/actions/runs/44126882731),
[Native compact graph controls](https://github.com/nfredmond/openplan/actions/runs/44126882634),
[Node queue process observations](https://github.com/nfredmond/openplan/actions/runs/44126882583),
[Aerial worker custody regression](https://github.com/nfredmond/openplan/actions/runs/44126882607),
[CI](https://github.com/nfredmond/openplan/actions/runs/44126882578),
[RLS Isolation](https://github.com/nfredmond/openplan/actions/runs/44126882896).

These observations establish the deployed web revision and the results of
those checks. They do not measure recovery time, every worker, email delivery
or completion of a planner task. The lead also reran the direction check with
Poppler and the three historical record checks. All three records passed.
The 11, 18 and 42 altered copies respectively failed the corresponding checks.
Those controls challenge the reader. They do not rerun the hosted jobs.

### Reassessment of the retained records

The registry requires each active job to have a review in the current
period. The first check refused the earlier registry dates. The lead compared
the original definitions, places, limits and artifacts with the independent
findings, verified all 43 retained file hashes and reran the existing readers
and negative controls. The result retains all three jobs at their published
scope. Their registry `reviewedAt` dates mark this reassessment. No evidence
file, recorded date, build, place, hash or accessibility qualification changed.

| Job | Original review and run date | Rechecked files | Original record SHA-256 |
| --- | --- | --- | --- |
| Safety | November 14, 2026 | 12, including six PDFs | `b8d1beac045d8d99ec3afcc55db469d15995875b4c3c5584fd5b41fb126971c8` |
| Engagement | November 15, 2026 | 20, including six PDFs and six workbooks | `a322fdba601405ec325c65397c1f3dbe773ef4d11c26553db71728f39de8f863` |
| ATP | November 16, 2026 | 11, including three PDFs | `4e7730698f780204c22d6cc041db4fcf6b2a7f526c34006a71b6681b21b31dc5` |

### What an agency can rely on at this revision

| Retained hosted outcome | Work observed | Limit on reuse |
| --- | --- | --- |
| [Safety and SS4A](../../product/capability-evidence/first-proven-job/README.md), `ccf88a92` | Sierra County, Lincoln County and Pyramid Lake Paiute Reservation reached a safety plan and an application PDF. | Nevada uses fatal crashes. Only Lincoln had the recorded independent FARS case comparison. An assumed effect and incomplete cost do not establish economic merit. Preserve the demonstration origin of public comments in downstream work. |
| [Engagement](../../product/capability-evidence/second-proven-job/README.md), `3af5a8b3` | Coos County, Lander and Hopi Reservation each had four responses, three approvals, one withholding, a reviewed theme, a public response and internal and public exports. | Counts reconcile in a controlled case. Representativeness, language access, hearings, Title VI program administration and comparative performance remain open. |
| [California ATP](../../product/capability-evidence/third-proven-job/README.md), `95be0369` | Trinity County, Yreka and Hoopa Valley Reservation reached a draft preparation PDF for a closed cycle. | All 17 required attachments remained open in each case. This provides no filing, eligibility, selection or award decision. |

These agent-run records each used one identified hosted build. They came
from different builds. The automated contrast readings covered the first
screen only. Later local checks do not extend that coverage retroactively.
The revised vertical scan can still miss columns inside a scrolling table.
Keep keyboard, screen-reader tasks, language, tagged PDF and usable workbook
checks distinct. See [known issues](../../ops/KNOWN_ISSUES.md) 2026-11-17-032,
-071 and -072.

The fourth job had a definition, practice evidence, migrations, application
changes and an unfinished harness at the review commit. The lead reproduced
the disagreement between the definition and the button. The second request
and its replacement each pass through internal review before submission.
Local work also found that an otherwise successful place search could select a
micro area instead of the city. A rehearsal on the corrected branch reached
closeout in all three places. The first assembled local record also failed
the required county-first order. Those runs remain separate from this
snapshot and from the required three-place hosted record. A generic federal
worksheet in a tribal area does not establish tribal law, agency consent or
the terms of a real award.

## Whole-product assessment

| Work a planner or operator needs to complete | Evidence checked and consequence for implementation |
| --- | --- |
| Resume a case, explain what changed and hand it off | [Registry and overview rules](../../../openplan/src/lib/reports/packet-freshness-rules.ts) give different advice when cycle, crash acquisition or comparison inputs change. The [loader](../../../openplan/src/lib/reports/packet-freshness-loader.ts) and [page tests](../../../openplan/src/test/report-packet-freshness-page-parity.test.tsx) show where this diverges. Share one decision across My Work, Projects and Reports. Preserve the exact old file and distinguish an unreadable basis from an unchanged one. |
| Reconstruct an OWP or UPWP period and update an RTP | [Work program](../../../openplan/src/lib/programs/work-program/) and [RTP](../../../openplan/src/lib/rtp/) provide working parts. Rebuild one predecessor, amendment, element budget, time and cost allocation, eligible billing source, progress statement and fiscal export. For the RTP carry the adopted predecessor through alternatives, public decisions, financial constraint, amendment and adoption. A recovered chapter or one billed period cannot close either cycle. |
| Program capital, administer contracts and reconcile an award | Project milestones, contract budgets, billing and [request custody](../../../openplan/src/test/award-reimbursement-custody-rls.test.ts) exist. A paid request with $400 gross and $40 held yields $360 received. On a $1,000 ceiling, $600 remains unclaimed. The current [command](../../../openplan/supabase/migrations/20261117000000_award_closure_custody.sql) calls $640 released. Refuse financial closure while retention is held. Require atomic review of an over-ceiling claim and carry its explanation to the worksheet. Settlement, contract forecast by task, employee and deliverable, and a complete capital life cycle remain open. |
| Administer a measure or grant and assess delivery | [Claims](../../../openplan/src/lib/measures/claims.ts), [receipts](../../../openplan/src/lib/measures/receipts.ts) and [route tests](../../../openplan/src/test/measure-claim-routes.test.ts) supply a home. An agency asking its funder for reimbursement and a recipient reporting to an administering agency face opposite directions. Keep authorities, currencies, periods, payments, match, evidence and decisions explicit. A recipient must be able to correct its own period without reading another recipient's records. |
| Procure services and start the resulting contract | Funding and contract records provide adjacent functions. No complete two-sided case establishes source discovery, addenda, sealed receipt, conflicts, evaluation, decision, protest handling and contract handoff. Test the agency and consultant sides with distinct identities and preserve what each could see at the deadline. |
| Prepare statutory and development decisions | Plan geography, project evidence and land-use work establish a starting point. Jurisdiction, study boundary and adopting body can differ. Trace one entitlement or plan update from controlling source and applicability through notice, referral, findings, conditions, appeal and implementation. Keep environmental alternatives, climate exposure, resilience, mitigation monitoring and equity analysis tied to actual observations. No template establishes compliance. |
| Use GIS and deliver a reusable public record | Place resolution, imports, geospatial exchange and retained evidence support selected work. Check feature identity, geometry, coordinate system, completeness, source date, license and changed boundaries on export and reimport. Preserve protected originals, public derivatives, retention decisions and inaccessible-source states. Check aerial source, control, processing, accuracy, sharing and recovery separately. |
| Serve small, tribal and overlapping jurisdictions | The [readiness file](../../../openplan/src/lib/jurisdiction-readiness/registry.v1.json) contains 280 assessments across 56 jurisdictions and five jobs. One supports the California project handoff, 62 are partial, 164 unavailable and 53 unassessed. This is a coverage inventory. California still needs county, city, tribal, regional, transit, state and consultant cases. A named Census area cannot identify the government authorized to decide. Keep each territory, DC and cross-border authority explicit. |
| Choose an agent provider or do the work manually | The [action registry](../../../openplan/src/lib/runtime/action-registry.ts), [project provider tests](../../../openplan/src/test/project-provider-panel.test.tsx) and approval checks provide bounded foundations. Replay the same proven task manually and through supported APIs and installed Codex, Claude Code and OpenCode. Test unavailable executables, identity, cost, interrupted runs, exact approvals and audit. Never infer local or free operation from a CLI being installed. |
| Sign in, recover access and keep operating | Sign-up, [reset](../../../openplan/src/app/(auth)/reset-password/page.tsx), workspace roles, migrations and hosted operation exist. Prove expired and reused links, two-account isolation, keyboard and screen-reader recovery, interruptions and durable worker resumption. Exercise a customer-owned installation and restore database, private objects and necessary worker state. Compare record counts, content hashes, permissions and usable exports after cutover. The [hosted recovery procedure](../../../openplan/docs/ops/HOSTED_RECOVERY.md) describes non-atomic backups and exclusions. A healthy route or a database-only restore cannot establish independent recovery. |

## Transportation and model science

The federal fatal-crash fallback, richer state sources and selected screening
and benefit-cost examples leave transit, freight, active travel, systemic
safety, equity, induced travel, alternatives and transfer of effects open.
Publish the period, coverage and missing modes with each result. A missing
observation cannot become a measured zero.

The [frozen predecessor](../../modeling/NATIONWIDE_VALIDATION_PREREGISTRATION_V1.json)
still governs. The [October 23 draft](../../modeling/NATIONWIDE_VALIDATION_SUCCESSOR_DRAFT_2026-10-23.md)
has unresolved decisions. The [evaluator](../../../workers/aequilibrae_worker/model_validation_acceptance.py)
computes supplied-input tests with synthetic evidence. No nationwide use has
a qualifying result for both engines. The historical one-county 43.3 percent
median error describes selection. It cannot set a threshold or support a
published accuracy claim.

Before opening outcomes, document one observed-period use, primary measurement
sources, precision and sample needs, unequal coverage, matching rules, missing
observations and restricted access. Separate observation uncertainty from
the acceptance tolerance. Independently check the development, selection and
untouched geographic partitions, freeze their manifests and record the stop
rules. Hold geography, population, network, time, units and observation scope
constant. Reproduce each engine separately from custody records, including
failed, interrupted and inconclusive outcomes. Require every declared use,
state, archetype and road class to meet its own gate. No pooling, agreement
between engines or fit to exposed errors can cure failure.

## Priorities, disagreement and tests of the decision

**Product direction from Nathaniel.** Preserve the full destination, customer
control, free independent operation, explicit territories and tribal authority,
and agency control over funds, adoption and publication. Use agent-run
acceptance tasks. No human recruitment, new paid dependency or new module
follows from this review.

**Agreement.** Both reviewers find that the old queue understates hosted
progress, the award workflow remains bounded, invoice custody needs work and
a planner can receive conflicting guidance on the same report. They also find
that complete national science, accessibility and independent recovery remain
unproved.

**Disagreement.** The practice review puts a source-backed award and recipient
handoff first, then an OWP period. The science review places a reproducible
dual-model decision first, with an OWP case alongside it. These recommendations
address different risks. A finance officer needs traceable custody today.
Selecting model observations after viewing results can permanently invalidate
the next acceptance attempt.

The practice reviewer also identified transit equity work under M8b. That
work informs M8. The agency civil-rights and accessibility program year in
[M8b](../../product/MILESTONES.md#m8b-agency-civil-rights-and-accessibility-program-year)
still needs its own evidence. The roadmap keeps that work open.

**Lead judgment.** Finish the financial controls and bounded hosted record.
Make report reuse consistent now. Extend the existing project, measure and
program records through one source-backed recipient period, then reuse the
same project and approved cost evidence in an OWP period where applicable.
Keep the scientific design and independent custody review active in parallel.
Do not let a demonstration calendar decide when to open observations. The
[roadmap](../../ROADMAP.md) owns sequencing.

Change the case priority if a second operator can already reconstruct the
award, prior terms, recipient report, exception, payment and measured output
from the exported case without private instructions. Move the first repair
to intake or recovery if that operator cannot obtain or restore the underlying
records. Reject the proposed science design if source coverage or precision
cannot decide the declared use before any holdout is opened. A reproducible
failure or inconclusive finding completes a decision exercise while keeping
the corresponding product claim unavailable.
