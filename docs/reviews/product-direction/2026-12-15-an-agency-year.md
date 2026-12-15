# Carry a planning record across two program years

<!-- openplan-product-direction-review
review_date: 2026-12-15
review_by: 2027-01-14
reviewed_commit: cda7decd0c2be87838c1d9382958c3e1a4a287cf
current_release: v0.72.0
independent_contexts: 2
trigger: owner-handoff-and-annual-workflow-review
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
- retain-the-award-demonstration-and-separate-it-from-live-fund-control
- reconcile-and-correct-one-period-before-closing-an-agency-year
- reconstruct-the-predecessor-and-successor-with-a-different-operator
- assess-authority-apart-from-geography-and-source-age-apart-from-identity
- require-admissible-independent-observations-and-custody-for-each-method
paths:
- docs/reviews/product-direction/independent/2026-12-15-practice.md
- docs/reviews/product-direction/independent/2026-12-15-science-and-operations.md
- docs/reviews/product-direction/2026-12-12-from-applications-to-delivery.md
- docs/reviews/2026-09-09-owp-full-recovery/VERIFICATION.md
- docs/product/WORKFLOW_HANDOFFS.md
- openplan/src/lib/programs/work-program/closeout.ts
- openplan/src/lib/reports/packet-freshness-loader.ts
- openplan/src/lib/reports/jurisdiction-freshness.ts
- openplan/src/test/land-use-plan-create-jurisdiction.test.ts
- openplan/src/lib/land-use-plans/plan-kind-rules.ts
- openplan/supabase/migrations/20261212022752_reimbursement_retention_and_ceiling.sql
- openplan/docs/ops/HOSTED_RECOVERY.md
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

## Decision and scope

Keep the full v1 contract. Finish the bounded award demonstration, then
have an independent agent in a separate role correct one reporting
period, close a program year and open its successor. Use the existing Overall
Work Program (OWP) and Unified Planning Work Program (UPWP) records. A planner
should be able to answer four questions from a work element.

1. What did the board authorize, under which source and for which period?
2. What did staff or a consultant deliver, and what work remains?
3. Which costs have we already claimed, received or withheld?
4. Who acts next, and what do they need to see?

Nathaniel lifted the December pause and delegated product and engineering
decisions. He retained a free, open product for professional practice across
the United States, with California deepest, explicit territorial and tribal
support, and scientific validation before nationwide model publication.
He authorized agent-run acceptance. Actual spending, eligibility, publication,
consultation and adoption remain decisions for the responsible people.
I chose the sequence and the evidence below as technical lead. The
[roadmap](../../ROADMAP.md) is the only active queue.

### What changed and why

The [December 12 review](2026-12-12-from-applications-to-delivery.md) made the
next handoff an award, one recipient report and one work-program period.
Keep that period as the first test of integration. Require a second staff
member to reconstruct it after a correction, follow it through the end of
the year and pick up the uncompleted work. The change exposes costs counted
in two places, obsolete approvals carried forward, missing records and files
that open only on their author's system. It also gives day-to-day work a
specific home. An agency can find tomorrow's responsibility from the same
project, program and calendar it used to report yesterday's work.

The two fresh reviews used the same source packet at `cda7decd0` and worked
independently. The [practice reviewer](independent/2026-12-15-practice.md)
starts with the adopted program and a successor administrator. The
[science and operations reviewer](independent/2026-12-15-science-and-operations.md)
starts with a corrected period and emphasizes source age, access, restoration
and independent scientific custody. Both identify ongoing responsibility for
evidence as a larger gap than finding another place to upload a file. I take
the second review's smaller first test and the first review's completion
standard. A coordinator need not wait a calendar year to run dated fixtures.
Such a rehearsal establishes no duration of actual agency use.

I depart from the inherited plan to merge four drafts in number order.
A financial defect or a failed combined rehearsal determines what can ship.
Keep the scoped award test on an identified, unchanged deployment. Evaluate
the other changes on their own evidence. The annual-statement discrepancy
and the dashboard calendar boundary described below change what needs
testing before those changes can land.

## Evidence at the decision

| Standing | What the evidence supports |
| --- | --- |
| Implemented | Programs holds reviews, reporting, reimbursement, closeout and successor mappings. Contracts holds effort, rates and forecasts. The installed reimbursement migration addresses retained amounts and reviewed excess claims. |
| Demonstrated locally | The [September two-cycle recovery](../2026-09-09-owp-full-recovery/VERIFICATION.md) retains original and corrected carryover and a restored sign-in. The award rehearsal exercised three synthetic places. These are bounded dated findings. |
| Accepted on the hosted app | [Safety and SS4A](../../product/capability-evidence/first-proven-job/README.md), [engagement](../../product/capability-evidence/second-proven-job/README.md) and [California ATP preparation](../../product/capability-evidence/third-proven-job/README.md) have agent-run records on different builds. The application remains a draft with attachment gaps. |
| Scientifically validated | Neither engine has established a nationwide use. The frozen study remains inconclusive. The [successor](../../modeling/NATIONWIDE_VALIDATION_SUCCESSOR_DRAFT_2026-10-23.md) is a draft. |
| Missing | A hosted award record at this review, verified cross-agency annual operation, full sovereign authority and release controls, independent commissioning and recovery, and the remaining complete practice outcomes in the contract. |

On December 15 UTC, the lead checked the main Git revision, successful
main push workflows, four draft heads, production web source and alias,
expected history in health, and the actual hosted database history. The 459
migration names and versions matched through `20261212022752`. Database
history does not prove the behavior of a payment. Worker start records and
matching source paths establish no model accuracy. A separate hosted
installation exercise reached two worksheet downloads but stopped on a
workspace invitation read blocked by its own operator. Keep that failed
attempt out of the accepted records.

The December 15 count of the source registry is 37 partial and 62 unassessed
entries across seven dimensions. None is proven. The separate 280 job and
jurisdiction ratings include one supported, 62 partial, 164 unavailable and
53 unassessed. These are different inventories. The jurisdiction assessment
at the reviewed commit was due for review on December 2. We did not promote
a rating or refresh legal guidance in this review.

### Corrections from inspection

- The [plan creation check](../../../openplan/src/test/land-use-plan-create-jurisdiction.test.ts)
  exercises a California authority with a Puerto Rico office. Creation binds
  context to the plan. [Plan-kind selection](../../../openplan/src/lib/land-use-plans/plan-kind-rules.ts)
  distinguishes general and specific plans. Remove the old workspace-home
  and shared-rule descriptions. Full applicable planning law remains open.
- The [shared report loader](../../../openplan/src/lib/reports/packet-freshness-loader.ts)
  serves project lists, project detail, Reports and My Work. Verify behavior
  at each entry, including detail pages and exports. A [matching input
  fingerprint](../../../openplan/src/lib/reports/jurisdiction-freshness.ts)
  establishes unchanged inputs. Staff still need to know when a source
  review is overdue and who can use the retained evidence.
- [Closeout](../../../openplan/src/lib/programs/work-program/closeout.ts)
  already distinguishes receipt links, refunds, unfinished obligations and
  successor funds. Replace the obsolete claim that only templates exist.
  The earlier correction and restoration case is a starting point for the
  current year test.
- The measure draft's Linux rehearsal preserved two $1,000 periods. The
  statement showed $2,000 in receipts and only the first $1,000 purpose.
  Require period-specific rule identities, full reads and an independent
  check of printed amounts. Concurrency and changed supporting records
  require database tests distinct from successful screen actions.
- A second Linux exercise reached the queue's keyboard targets but retained
  incomplete contrast findings for four chart labels on each queue view.
  Inspection also found that using a padded read boundary could drop the
  third calendar month. Use the workspace day for the display, identify
  partial counts and repeat the desktop and phone checks.

These draft observations identify work in progress. They do not change
the accepted records at the source commit.

## Three practice cases

**A two-person rural agency.** Start with the adopted predecessor and its
amendments. Reconcile work elements, funding vintages, agreements, balances
and missing material against the sources. Track a delayed consultant review
through the schedule and forecast without moving the approved baseline.
Return a claim, preserve the original, correct its costs and show which
evidence changed. A successor reconstructs expenditures, authority, cash,
unresolved amounts and useful work delivered. Carry only authorized amounts
and named unfinished obligations to the correct new element. Keep the prior
approval and any unconfirmed settlement visible. Record each re-entry and
every difference someone must explain outside the application.

**A large MPO.** Use a multiyear non-California UPWP, partner submissions and
a regional plan update. Choose the scale, concurrent users and failure
conditions before the run. Correct a partner item during committee review.
Keep project phases, costs and fiscal assumptions consistent through plan,
program and public summary. Recheck only affected work. A partner corrects
its own file without gaining access to a neighbor's. A metropolitan
application must still pass full procurement and programming cases.

**A tribal transportation department.** Start with the nation's own governing
authority, agreements and disclosure decisions. Record the study area,
service area, roads, state lines and adopting body separately. Withhold
sensitive locations and deliberative records from public maps, search,
assistant context, OCR, exports and partner copies. Transfer only the
authorized subset to a funding partner. Retain tribal control over access
and succession. A reservation boundary cannot authorize action, settle
consultation or determine applicable law.

## Decisions across the profession

| Perspective | What must work and what would change the sequence |
| --- | --- |
| Transportation and travel-model science | Tie alternatives, modal service, exposure and delivery decisions to the supported use of each source. A scientifically inadmissible input requires a new source or a recorded inconclusive result. |
| Land use and development | Start an update from the adopted plan and trace a development proposal through findings, conditions, decision and follow-through. Bring a missing authority rule forward when it blocks a case. |
| Environment, climate, resilience and equity | Connect alternatives, consultation, cumulative effects, mitigation and monitoring to an owner and a dated action. Screening estimates carry their limits. |
| Engagement, civil rights and public decisions | Carry an approved response into a funded action. Preserve unresolved views. Complete language access, hearing and Title VI work and comparable participation tasks separately. |
| Capital, grants and delivery | Carry a procurement outcome to a contract, quantities, changes, retained sums, acceptance and closeout. Keep consultant billing, project costs, recipient claims, reimbursement and bank receipts distinct. |
| Small, rural and sovereign agencies | Exercise interrupted work, reassignment and successor access. If a sovereign workflow must choose a state as its authority, repair that before expanding coverage. |
| GIS, interoperability and records | A recipient reuses geometry, units, source versions, tables and adopted originals in another installation. Check redaction, disclosure, legal holds and records retrieval. |
| Collaboration, accessibility and operations | Verify role changes, clean installation, upgrade, restore and restart after operator departure. Use desktop and 390px tasks, keyboard, zoom, assistive technology and the delivered files. Repeat core work without an agent or required paid provider. |
| Challenge to this strategy | If the existing product already completes the whole year without re-entry, retain the proof and move to the largest remaining failed case. If protected procurement receipt or recipient isolation blocks ordinary work earlier, repair it there first. |

No existing record proves every profession or state. Require every core job
across all 50 states and DC. Keep California as the most complete test across
state, MPO, rural, tribal, coastal, mountain, border, local and transit work.
For each of the five inhabited territories, require a sourced support record
and an independently reusable local planning case. Name actual authority,
procedure, language, data and limits. Do not borrow a state's rules. Extend
existing place and agency records to cover overlapping authority. Consider
a new module only after a real case exposes conflicting responsibilities
that the existing homes cannot resolve.

## A separate decision on scientific evidence

Start with observed-period road volumes for a defined population, vehicle
class, period and network. Decide whether authorized observations support
comparison at that resolution before viewing outcomes. Record source version,
uncertainty, match quality, lane and direction, independent geographic units,
duplicates, excluded observations and decision criteria. Account for traffic
entering, crossing and leaving the area. Test coverage of local roads and
rural, island, border, mountain and metropolitan conditions. Separate
measurement uncertainty from the tolerance for the proposed use.

For AequilibraE, verify demand, loading, network coverage and convergence.
For ActivitySim, also verify household synthesis, observed choices, survey
weights, alternative availability, skims and behavioral transfer. Record
the shared assignment step. Agreement is sensitivity evidence. Keep the two
results separate.

If inputs qualify, independently review and freeze the design, preserve
development, selection and untouched geographic partitions, and durably
record the authorized opening before reading acceptance outcomes. Recover
interrupted work without reopening a consumed set. Reproduce each decision,
including failed and inconclusive cells. An evaluator with supplied inputs
cannot authenticate its own evidence. If inputs do not qualify, publish the
precise gap and acquisition need. Leave outcomes closed. Forecasts, projects,
benefits and environmental uses require their own support. Never trade
accuracy for runtime or let a national total override a failing required cell.

## Review and continuation

Check this decision monthly, at each completed case and when evidence
contradicts it. Review the earlier source, affected users, exact changed
behavior and smallest useful counterexample. Preserve the superseded record.
The next review reminder is January 14, 2027. A reminder grants no additional
source validity.

After v1, examine actual multiyear use, operator changes, recurring maintenance
costs, voluntary field feedback and new jurisdictions. Extend international
adapters and additional modeling methods only for demonstrated needs with
their own authority and validation. Keep source refresh, access, scientific
limits and independent recovery under review throughout.
