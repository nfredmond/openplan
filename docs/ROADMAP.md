# OpenPlan roadmap through v1 and beyond

<!-- openplan-active-roadmap
reviewed_commit: cda7decd0c2be87838c1d9382958c3e1a4a287cf
current_release: v0.73.1
review_by: 2027-01-14
paths:
- AGENTS.md
- CLAUDE.md
- docs/product/V1_PRODUCT_CONTRACT.md
- docs/product/MILESTONES.md
- docs/product/AGENT_OPERATING_RULES.md
- docs/product/PRODUCT_DIRECTION_REVIEW_PROTOCOL.md
- docs/reviews/product-direction/2026-10-06-integration-review.md
- docs/reviews/product-direction/2026-11-01-first-proven-job-review.md
- docs/reviews/product-direction/2026-12-12-from-applications-to-delivery.md
- docs/reviews/product-direction/2026-12-15-an-agency-year.md
- docs/reviews/2026-10-12-two-month-review/PLAN.md
- openplan/scripts/ops/product-direction-review.mjs
- openplan/src/test/product-direction-review-guard.test.ts
- openplan/src/lib/safety/sources/registry.ts
- openplan/src/lib/auth/role-matrix.ts
- openplan/src/lib/runtime/action-metadata.ts
- docs/ops/KNOWN_ISSUES.md
- docs/modeling/WHERE_THE_NUMBER_STANDS_2026-08-20.md
- docs/modeling/VALIDATION_OBSERVATION_UNCERTAINTY_RESEARCH_2026-08-25.md
- docs/modeling/OPEN_SOURCE_MODEL_LANDSCAPE.md
- openplan/docs/ops/BACKUP_AND_RESTORE.md
- docs/ADRs/ADR-004-mcp-server-surface.md
- qa-harness/FIRST-WEEK-HARNESS.md
npm_commands:
- product:direction:check
- product:direction:packet
- ops:restore-drill
- test:workers
- test:rls-live
- qa:gate
-->

This is the only active queue. The [December 15 review](reviews/product-direction/2026-12-15-an-agency-year.md)
replaces the December 12 sequence. Keep the award demonstration. Connect a
corrected reporting period to a complete agency year and a successor's work.
Keep nationwide scientific review independent and in progress alongside delivery.
[Milestones](product/MILESTONES.md) define completion. The [evidence log](archive/ROADMAP_EVIDENCE_LOG_2026-08-24_TO_2026-10-12.md)
and the dated decisions below preserve the earlier reasoning.

**At the reviewed commit** the registry accepts three bounded hosted jobs.
[Safety and SS4A](product/capability-evidence/first-proven-job/README.md),
[engagement and response](product/capability-evidence/second-proven-job/README.md)
and [California ATP preparation](product/capability-evidence/third-proven-job/README.md)
each cover three places on their own builds. The original contrast checks
covered the first screen. No entire state, profession or milestone passes on
those records alone. The fourth job has a local three-place rehearsal.
Its hosted demonstration remains open at this review. Neither model has an
accepted nationwide use.

**December 15 delivery update through [`50cae09d5`](https://github.com/nfredmond/openplan/commit/50cae09d58462ebd587873b2ce0830a3df718440).**
Staff can now see which [period and rule](reviews/2026-12-13-recipient-claim-periods.md)
a local fund claim uses. The [database checks](ops/hosted-install-windows/20261215-measure-controls/README.md)
cover decision authority, links to supporting documents and annual deductions.
The [isolated exercise](https://github.com/nfredmond/openplan/actions/runs/49511171640)
retained the annual statement. One hosted check stopped during claim review.
A later attempt stopped during setup. Neither establishes a completed hosted
workflow. Staff still need to verify the original supporting files and confirm
that the recipient received payment.

The [jurisdiction review](reviews/2026-12-13-jurisdiction-evidence.md)
corrected 64 descriptions or evidence links and retained all 280 ratings.
The [crash source inventory](ARCHITECTURE.md) now distinguishes storage
from coverage. The sequence below stands. Before counting a returned
period as complete, verify that a previously billed hour cannot enter a
second invoice. The remaining time-entry issue is
[KI-2026-10-12-007](ops/KNOWN_ISSUES.md).

### Earlier amendments

A dated amendment on October 15, 2026 (UTC) placed the reviewed
[T3 Code research](reviews/2026-10-15-t3code-concepts/README.md) into existing
milestones. It replaced the next-three list and the A0, A1a and A1b next
actions. It changed no status. The [disposition record](reviews/2026-10-15-t3-roadmap/PROPOSAL.md)
gives each decision and its review state; [MILESTONES.md](product/MILESTONES.md#october-15-2026-amendment-operating-patterns-from-the-t3-code-review)
holds scope and proof.

The October 17 M1 evidence update below links the held-caller source review and
retained-context proof prerequisites. It changes no milestone status or
direction-review binding.

The [October 17 wrapped viewport source checkpoint](reviews/2026-10-17-viewport-reviewed-root-integration/STATUS.md)
adds an independently reviewed M1 correction. Migration 426, native seam/count/RLS
checks and identified desktop/390px map journeys remain open. It changes no
milestone status or direction-review binding.

The October 17 A0 capture record preserves a protected-scope refusal and its
saved-data explanation. A reviewed scope disposition precedes another native
proposal; this changes no milestone status or direction-review binding.

The October 18 M13e update records source implementation of catalog search in
[draft PR 341](https://github.com/nfredmond/openplan/pull/341), with focused
checks and browser acceptance pending. SS4A seeding, retained deadline-change
alerts and award-condition handoff remain open. This moves the row from next
to in progress; it does not close the milestone or change the review binding.

October 18 delivery sequencing records Nathaniel's October 17 instruction to
pause the bespoke A0 database captures, M1 history captures and viewport database
proof expansion. They remain deferred while current CI, first-week journeys and
ordinary product corrections proceed. Their failed and partial records stay
unchanged. This does not waive migration safety, isolated RLS, independent model
validation or any v1 requirement. The proven provider-choice task remains an
early product responsibility; the deferred captures do not block other lanes.

The October 19 M6 input-comparison checkpoint records a Reports-owned immutable
review, isolated database checks and an identified local desktop/390px journey.
It moves M6 to in progress. Complete Safety action plans, qualified numerical
effects, exact-year SS4A mapping and the wider geographic obligations remain
open. It closes no milestone and changes no direction-review binding.

The October 24 next-action refresh is factual. Nine rows named a pull request
that has since merged: M2c, M2d, M3, M5a, M6b, M9a, M9b, M13e and M15a. Each
now cites that PR as dated evidence and states the remaining work from
MILESTONES.md, the known issues and the PR's own limits. S1 is left to open
PR 373, which rewrites that row. This changes no milestone status or
direction-review binding.

## Destination

OpenPlan v1 is a free, open-source operating system for core planning work in
the United States. Any type of planner, in any organization, in all 50 states
and DC can do their core work in it. California is the deepest proof.
AequilibraE and ActivitySim each pass untouched, use-specific validation for
every published use, and their results are never averaged. The
[v1 product contract](product/V1_PRODUCT_CONTRACT.md) is binding. No date,
release count or model runtime narrows it.

## Status by milestone

Read the [active checkpoints](#active-checkpoints-december-15-2026) first.
They supersede the former A to D sequence and estimated version numbers.
Unreassessed rows retain the dated [documentation audit](reviews/2026-10-12-two-month-review/reports/docs-audit.md)
and its references for traceability. "Next" identifies work in the checkpoints.
"Later" carries an outstanding requirement. No milestone is marked done. Human feedback
never gates OpenPlan development, milestones, merges, releases or v1. Agent-run
planner, operator and public-participant checks are the acceptance evidence: an
agent performs the named role's task on permitted records or labeled fixtures,
and the record names the executor. Nathaniel made this permanent on November 13,
2026. It settles his October 17, 2026 direction, and direction reviews do not
reopen it. Human feedback after v1 stays optional research. Existing statuses
still need their required evidence and do not change automatically. "Audit"
means the audit is the latest record. "PR" means a pull request open on October
12. KI-001 means [known issue](ops/KNOWN_ISSUES.md) KI-2026-10-12-001.

| ID | Plain name | Status | Last evidence | Next action |
|---|---|---|---|---|
| M0 | Trustworthy releases and documents | In progress | [Oct 12 audit](reviews/2026-10-12-two-month-review/reports/docs-audit.md) | Finish the A3 documents pass |
| M1 | Plan geography and legal authority | In progress, partial | [Oct 7](reviews/2026-10-07-land-use-authority/IMPLEMENTATION_REPORT_RECOVERY_2026-10-07.md); [Oct 17 held-caller source review](reviews/2026-10-17-m1-operation-caller-independent/REPORT.md); [424 compiler correction](reviews/2026-10-17-migration424-case-parser-correction/STATUS.md) | Confirm current restore/upgrade and isolated RLS CI after the parser correction. Bespoke selected-history and retained-context captures are deferred under the October 17 delivery instruction; their KI-025 proof remains open. Cross-state, MPO and tribal cases remain required (C6). |
| M2 | One planning case through handoff | Next, partial | [December 15 review](reviews/product-direction/2026-12-15-an-agency-year.md) | Have a recipient correct a period and a successor reconstruct it without the original author's notes. |
| M2a | Work-plan templates | Later | Audit | Grow 24 templates into a taxonomy |
| M2b | File library and document writing | Later (C10) | Audit | Drafting and review |
| M2c | Dashboard, My Work and appearance | In progress, partial | [Shared reader](../openplan/src/lib/reports/packet-freshness-loader.ts), [November work](reviews/product-direction/2026-11-01-first-proven-job-review.md) | The project list, project detail, report list and My Work share the reader. Verify every entry point and the actual file with a changed source, an expired review, a failed read and an unrelated change. Exercise workspace calendars, a long queue and keyboard return. Retain provider failure, synthesis approval, notification history and appearance work. |
| M2d | OWP and UPWP administration | Next, partial | [Two-cycle recovery](reviews/2026-09-09-owp-full-recovery/VERIFICATION.md), [PR 410](https://github.com/nfredmond/openplan/pull/410) | Reconstruct the predecessor and amendment. Resolve the time-entry billing risk in KI-2026-10-12-007. Test one corrected period and then a complete year against M2d.1 to M2d.4. |
| M3 | Free, private, recoverable operation | In progress, partial | [Oct 15 second-secret candidate](reviews/2026-10-15-integration-secret-rotation/STATUS.md); [Oct 14 callback recovery](reviews/2026-10-14-aerial-callback-retry/STATUS.md); [roster recovery](reviews/2026-10-14-aerial-custody-recovery/STATUS.md); [retained access candidate](reviews/2026-10-14-artifact-access/STATUS.md); [terminal journal candidate](reviews/2026-10-14-terminal-delivery/STATUS.md); [explicit artifact HTTP candidate](reviews/2026-10-14-artifact-http/STATUS.md); [original coordinator candidate](reviews/2026-10-14-worker-coordination/STATUS.md); [original input/commit candidate](reviews/2026-10-14-original-pipeline/STATUS.md); [running progress candidate](reviews/2026-10-14-running-progress/STATUS.md); [original outcome repair candidate](reviews/2026-10-14-outcome-recovery/STATUS.md); [original scheduling candidate](reviews/2026-10-14-recovery-execution/STATUS.md); [explicit operator configuration candidate](reviews/2026-10-14-runtime-binding/STATUS.md); [explicit assembly candidate](reviews/2026-10-14-runtime-assembly/STATUS.md); [retained archive storage check](reviews/2026-10-14-gtfs-storage-room/STATUS.md); [owned HTTP candidate](reviews/2026-10-14-owned-worker-service/STATUS.md); [explicit worker command candidate](reviews/2026-10-14-owned-worker-cli/STATUS.md); [Node process observation candidate](reviews/2026-10-14-node-queue-observation/STATUS.md); [PR 258, merged Oct 12](https://github.com/nfredmond/openplan/pull/258) | Stage lease holder columns (rest of KI-018 after PR 258); installation-wide inventory and alignment; all-worker recovery; independent-host recovery; clean install |
| M3a | Desktop Control and demo recovery | Later, partial | [Sep 9](reviews/2026-09-09-control-main/VERIFICATION.md) | Agent-run acceptance |
| M4 | Confidentiality and records | Later | Audit | Records-request design |
| M5 | Data, GIS and analysis reuse | Later, partial | Audit | Format coverage matrix |
| M5a | Agency file formats | Next (B1a, C9) | Audit; [PR 255, merged Oct 12](https://github.com/nfredmond/openplan/pull/255) | Aerial photos and Knowledge Base documents now upload through Storage too, and a daily sweep removes staged objects a day after an upload that never completed (Nov 1). Run one hosted upload above 4.5 MB through each of the three staged doors, which no PR has done, confirm the first hosted sweep run in the logs, and verify uploads on the hosted site after [browser resizing of large engagement photos](../openplan/src/lib/engagement/portal-photo.ts). |
| M5b | Drone work (M5b.1–6) | In progress | [Oct 14 custody](reviews/2026-10-14-aerial-immutable-custody/STATUS.md); [roster recovery](reviews/2026-10-14-aerial-custody-recovery/STATUS.md); [retained access candidate](reviews/2026-10-14-artifact-access/STATUS.md); [terminal journal candidate](reviews/2026-10-14-terminal-delivery/STATUS.md); [explicit artifact HTTP candidate](reviews/2026-10-14-artifact-http/STATUS.md); [original coordinator candidate](reviews/2026-10-14-worker-coordination/STATUS.md); [original input/commit candidate](reviews/2026-10-14-original-pipeline/STATUS.md); [running progress candidate](reviews/2026-10-14-running-progress/STATUS.md); [original outcome repair candidate](reviews/2026-10-14-outcome-recovery/STATUS.md); [original scheduling candidate](reviews/2026-10-14-recovery-execution/STATUS.md); [explicit operator configuration candidate](reviews/2026-10-14-runtime-binding/STATUS.md); [explicit assembly candidate](reviews/2026-10-14-runtime-assembly/STATUS.md); [owned HTTP candidate](reviews/2026-10-14-owned-worker-service/STATUS.md); [explicit worker command candidate](reviews/2026-10-14-owned-worker-cli/STATUS.md) | Complete callback/Storage recovery, preview rendering and default worker integration (M5b.2); name the DJI controller |
| M6 | Multimodal and safety decisions | In progress, partial (B3) | [Oct 19 input comparison](reviews/2026-10-19-safety-input-comparison/STATUS.md), [SS4A record](product/capability-evidence/first-proven-job/README.md) | Complete systemic/project/plan Safety, qualified effects and exact-year SS4A mapping; retain geographic, observation and scientific limits. |
| M6a | Transit, active travel and freight | Later | Audit | Transit service-plan case |
| M6b | Benefit-cost and demand management | In progress, partial | [Oct 6](reviews/2026-10-06-bca/VERIFICATION.md); [Oct 19 place-binding draft](reviews/2026-10-19-bca-project-place/STATUS.md); [PR 358, merged Oct 24](https://github.com/nfredmond/openplan/pull/358) | Main CI at ea6fb4d passed live RLS isolation and the seeded previous-release upgrade. KI-024 still needs row-lock checks under concurrent writes, identified desktop/390px export journeys and successor review of legacy v1 analyses. |
| M6c | Project prioritization | Later | Audit | Not started |
| M7 | Land use and development review | Later (C6) | Audit | Development-review case |
| M8 | Environmental, climate and equity | Later | Audit | Templates only |
| M8a | NEPA and CEQA review | Later | Audit | Not started |
| M8b | Civil rights program year | Later | Audit | Not started |
| M9a | Public map input | In progress, partial | [Local drawing and keyboard exercise](reviews/2026-11-02-engagement-case/README.md), [three hosted exercises](product/capability-evidence/second-proven-job/README.md), [photo sweep](https://github.com/nfredmond/openplan/pull/253) | Six templates and blank setup support a project map, custom layers, point, line and area comments, and surveys. Test setup changes with existing responses, assistive technology, translated and fallback instructions and sustained intake. Resolve earlier unswept photos and signup bot protection (KI-013). Verify the hosted email cap. |
| M9b | Moderate, interpret and respond | In progress, partial | [Local project trace](reviews/2026-11-02-engagement-case/README.md), [hosted response record](product/capability-evidence/second-proven-job/README.md), [draft coverage](../openplan/src/components/engagement/close-loop-builder.tsx) | In November an agent moderated four synthetic comments in each of three places, linked a response to a proposed decision and checked public and staff files. Drafts disclose the number of comments used. Verify the project packet and a larger staff queue. Check the saved comment closure and public response on the hosted site. Provide a private route for status and review. Trace an approved outcome through implementation while protecting internal decisions. |
| M9c | Beat Social Pinpoint, shown in comparative tasks | Later | Audit | Comparative trial |
| M9d | Statutory hearing record | Later | Audit | Not started |
| M10 | Capital projects (M10a–d, a.1–d.2) | Later (C3) | Audit | California bridge case |
| M11 | Contract budgets and forecasts | In progress, partial | [Sep 9](reviews/2026-09-09-v047-release/VERIFICATION.md); [Oct 16 complete summary readers](reviews/2026-10-16-engagement-summary-root-integration/STATUS.md); [current full configured types](reviews/2026-10-16-publication-reviewed-full-types/STATUS.md) | Verify complete budget and billing snapshots through native caller/SDK, financial reconstruction and identified browser/artifact journeys. Agency accounting fit, an agent-run usefulness check and reminder delivery remain open. |
| M12 | RTP update from the adopted plan | Later (C1) | Audit | Prior-RTP intake without a paid key |
| M13 | Local tax and grant administration | Next, partial | [December 15 review](reviews/product-direction/2026-12-15-an-agency-year.md) | Connect a source-backed program and recipient report. Keep recipient disbursements separate from invoices the workspace submits to its own funder. Test two recipients, one denied and corrected claim, and measured project outputs. |
| M13e | Grant discovery and applications | In progress, partial (B4) | [SS4A](product/capability-evidence/first-proven-job/README.md), [ATP](product/capability-evidence/third-proven-job/README.md), [catalog search](https://github.com/nfredmond/openplan/pull/341) | Both application preparation records have bounded hosted evidence. The draft ATP packet retains 17 outstanding attachments. Verify current-cycle sources, catalog search, alerts, external submission receipts, amendments and award-condition handoff, including stored file hashes. |
| M13f | Agency audits | Later | Audit | Not started |
| M14 | Procurement, both sides | Later (C4) | Audit | Agency RFP issue and receipt |
| M15a | Hosted production recipe | In progress, partial | [Live cutover](ops/HOSTED_LIVE_2026-10-11.md), [recovery](../openplan/docs/ops/HOSTED_RECOVERY.md) | Compare source, alias, health, migration history and worker paths after each deployment. Prove current drift reporting, failed-cron notice, restoration and usable private files on a second installation. Preserve the non-atomic and worker-volume limits. |
| M15b | Remote demonstration and trials | In progress, partial | [Oct 11](ops/HOSTED_LIVE_2026-10-11.md) | Two agent-run trial teams after Stage A |
| M15c | Customer-owned installation | Later | Audit | Not started |
| S1 | Comparable model custody | In progress, partial | [Oct 8](reviews/2026-10-08-model-custody-metadata/DISPLAY_VERIFICATION.md); [Oct 23 county appendix correction](reviews/2026-10-23-s1-county-tier-custody/STATUS.md) | Run native database and desktop/390px checks of the county appendix fixed in PR 373 (merged Oct 24, KI-001). Complete native custody ingestion and exact UI/report/assistant observation accounting. |
| S2 | Model structure experiments | Later, partial | Audit | Experiments after S1 |
| S2a | TimesFM forecasting research | Later | [Sep 5](reviews/2026-09-04-pre-handoff/TIMESFM_TECHNICAL_RESEARCH.md) | Confirm license permits research |
| S3 | Untouched nationwide validation | Next, parallel | [Successor draft](modeling/NATIONWIDE_VALIDATION_SUCCESSOR_DRAFT_2026-10-23.md), [December 15 review](reviews/product-direction/2026-12-15-an-agency-year.md) | Prove source fitness and partition custody before a reviewed freeze. Reproduce one observed-period decision independently for each engine. Preserve all national gates. |
| G1 | Every state and organization type | In progress, partial | [December evidence review](reviews/2026-12-13-jurisdiction-evidence.md), [registry](../openplan/src/lib/jurisdiction-readiness/registry.v1.json), [matrix](product/US_PLANNING_CAPABILITY_MATRIX.md) | Check current sources and actual outputs for all 280 job and jurisdiction ratings. Test California procedures in depth. Exercise a local injury source through acquisition and export. Keep territory coverage gaps and separate tribal, state and overlapping authorities visible. |
| G1a | National local-assistance procedures | Later | [Sep 4](reviews/2026-09-04-pre-handoff/NATIONAL_LOCAL_ASSISTANCE_COMPARISON.md) | Read priority state manuals |
| A0 | Planner Agent provider choice | In progress, partial | [Sep 12](reviews/2026-09-12-api-project-ui/VERIFICATION.md); [Oct 16 reviewed source candidates](reviews/2026-10-16-a0-corrections-and-install-check-independent/REVIEW.md); [Oct 17 capture refusal](reviews/2026-10-17-a0-multiset-native-capture-result/STATUS.md) | Bespoke catalogue captures are deferred under the October 17 delivery instruction. Keep tested CLI versions, honest usage limits and the proven project task usable through ordinary CI and relevant UI checks. Generic Codex resets remain unknown without a reviewed causal binding. Native SQL/RLS, provider recordings and browser proof remain open. Broad chat later (C8) |
| A1a | Truthful, scoped agent actions | Later, partial | [Sep 10](reviews/2026-09-10-agent-submittal-receipts/VERIFICATION.md) | Recovery for remaining writes; declare caller authority for every agent-reachable read and proposal before any MCP surface |
| A1b | One durable agent assignment | Later (C8) | Audit | Not started; design Stop, recovery and visible waits on PR 327 once verified |
| A1c | Agent jobs across modules | Later | Audit | Waits on A1b |
| A1d | Sustained use and outside clients | Later | Audit | MCP server (ADR-004) |
| V1 | Independent whole-product proof | Later (D) | Audit | Not started |
| W1 | Nat Ford website presents OpenPlan | On hold | [Website PR 20](https://github.com/nfredmond/nat-ford-website/pull/20) | Website changes are Nathaniel's outreach, not agent work |

M5 owns the Maps module (PR 189, called "M17" in the cutover record).
Verify layer identity, source, completeness and reuse with the rest of the
GIS handoff. M2c owns the shared navigation and appearance work in PRs 186
through 188 and 193. Verify keyboard use, focus and return to work at desktop
and 390 px. Each workflow still needs its own accessible route and artifact
checks. The December review assigns responsibility without closing either
milestone.

## Active checkpoints, December 15, 2026

1. **Protect payment and demonstrate the award on one build.** Keep the
   zero-retention exercise confined to Plumas County, Klamath Falls and the
   Pine Ridge Reservation. Require role refusals, independent review of each
   place, exact history, all six worksheets, desktop and 390px navigation,
   console and file review. Test positive retention and stale totals separately.
   For local funds, protect claim decisions, backup links and annual caps at
   the database. Reconcile the statement by period and recorded rule. A
   hosted award does not establish a recipient program or cash settlement.
2. **Return and correct one period.** Start from an adopted predecessor and
   amended authority. Connect one work element, consultant task, staff time,
   project output and funded obligation. Keep the original submission and
   show which costs and outputs changed. A second authorized recipient must
   reconstruct fund shares and balances to the cent. Reject duplicate costs,
   stale decisions and access to the other recipient's records. Reopen the
   exported files independently. A missing source stays unresolved.
3. **Close a rural agency year and open the next one.** Use the two-person
   case in [M2d](product/MILESTONES.md#m2d-complete-agency-owpupwp-administration).
   Reconcile all periods and distinguish authorized funding, spending, a
   claim, a receipt and a retained balance. Transfer unfinished work to its
   actual successor. Have another operator restore the records and continue
   with a departed account revoked. Record manual re-entry and every
   unexplained difference. A controlled calendar establishes a rehearsal.
4. **Test what changes with scale and authority.** Repeat a multiyear UPWP
   with an MPO, a delegated partner and concurrent corrections outside
   California. Run a distinct sovereign case with overlapping authority
   and restricted derivatives. Require a local handoff in each inhabited
   territory. Assess every core job in every state and DC. Keep California
   deepest. A place match confers no authority.

**Parallel scientific decision, S1 and S3.** Decide whether the observations
for one defined road-volume use can support a comparison. Check source rights,
uncertainty, geography, period, matching, independent samples and coverage
before outcomes. Stop and record missing inputs when they cannot support a
decision. Otherwise obtain independent review, freeze the successor study
and require a trusted, recoverable opening. Reproduce a separate decision
for AequilibraE and ActivitySim. Extend to each declared use and required
place. Keep failed and inconclusive results visible. Runtime never sets the
accuracy target.

**December 31 engineering decision.** Use existing studies and synthetic
fixtures to check how trips cross the study boundary. Compare the requested
trips, modeled demand and assigned trips in each direction. Record missing
roads, unmatched trips, source dates, units, study area, run settings and
random seed. Keep fitting observations separate from independent checks.
These checks can uncover dropped trips without live nationwide feeds. They
cannot validate a forecast or replace comparable observations. Keep regional
experiments separate from both national engines and leave holdouts sealed.

**On each checkpoint**, test roles, interruption, accessible participation,
calendar boundaries, a changed source, public and confidential derivatives,
and independent reuse. Extend provider choice for proven tasks now (A0).
Keep a manual path and explicit human approval for consequential acts. When
a missing prerequisite blocks a task, repair it in its existing product
home. Revisit this sequence monthly, at each handoff and on contrary evidence.

## Next three, December 12, 2026 (superseded December 15)

1. **Finish award administration and protect the money (M10, M13, M13e).**
   Keep paid, held, rejected, replaced and released amounts distinct. Refuse
   financial closure while retention remains held. Require an explanation on
   a new excess claim at the database write and print the reviewed basis.
   Prove the scoped, zero-retention demonstration in a California county,
   an Oregon city and one interstate tribal area on one declared deployed
   commit. Require independent review, access refusals, screen readings and
   all six inspected worksheets. Track actual settlement separately.
2. **Make a project handoff usable by a recipient and finance staff (M2,
   M2c, M13, M2d).** First make Projects, Reports, My Work and Grants agree on
   what changed, which exact file can be reused and when the evidence cannot
   be assessed. Then reconstruct one source-backed award, amendment and
   recipient period through submission, return, correction, authorization,
   payment and measured outputs. Check recipient isolation and open the
   exported record in an independent installation. Carry eligible work and
   cost evidence into one OWP or UPWP period without double billing.
3. **Run a reproducible scientific decision in parallel (S1, S3, G1).**
   Before accessing any outcome, test whether primary sources can support
   a specified observed-period use. Record coverage, precision, matching,
   partitions, exclusions and stopping rules. Obtain independent review and
   freeze the successor design before opening untouched evidence. Reproduce
   each engine separately, including failed and inconclusive results. A
   negative decision keeps that claim unavailable. No national aggregate can
   override a failing required geography or use.

The [December review](reviews/product-direction/2026-12-12-from-applications-to-delivery.md)
states the tradeoffs and what would change the sequence. Continue A0 provider
choice, independent recovery, authentication and access checks with the
affected tasks. The earlier stage estimates do not defer these obligations or
reduce the nationwide, California, territorial or tribal requirements.

## Next three, November 1, 2026 (superseded December 12)

Set by the [November 1 direction review](reviews/product-direction/2026-11-01-first-proven-job-review.md).
The October 15 list below is kept as history; its open parts (Stage A operator
settings, the first-week journeys, A0b) carry into these items or continue
alongside them.

1. **Prove the first cell: a safety action plan and SS4A application in three
   places (M6, M13e, G1).** A rural California county, a rural Nevada county and
   a tribal area, each from sign-up to exported plan and application PDFs at
   desktop and 390px with an automated accessibility check, on one identified
   main commit served by the hosted site. This includes correct crash sources by
   state, tribal and town or township place kinds, and a per-state table test in
   CI. Registry cells move only through a checked evidence record.
2. **Cut the evidence cost per change (M0).** Per-change evidence lives in pull
   requests and CI artifacts under the November 1 `AGENTS.md` rule. Done when,
   over four weeks, lines added under `docs/reviews/` are fewer than lines added
   to application and worker code.
3. **Freeze the successor validation preregistration (S3).** Continuous-count
   stations as the decisive corpus and one untouched state holdout, from the PR
   374 draft. Agents set partitions, sample size and thresholds from primary
   evidence, record the reasons and have a fresh-context reviewer check them.
   Both engines stay separate.

## Next three, October 15, 2026 (superseded November 1)

The October 12 list is kept in the evidence log. The original October 15 list
uses main `1b2fefe0f0e98f99700fc77e99146fe697b43ee7`. An October 16 main-ref
read still names `ced6aced9ddc6bf839891fb8e44d67c2d1dfe053`, which includes
PRs 327, 328 and 329. The [October 15 delivery record](reviews/2026-10-15-main329-delivery-readback/DELIVERY_VERIFIED.md)
releases that commit's sequential CI/delivery hold. This factual queue update
does not reassess current hosted configuration or renew the direction reviews.

1. **Close Stage A operations (A1).** Main includes PR 326's protected deep
   health, migration-drift check and optional error reports. Finish their
   configuration and operational verification; implementation does not prove
   they are enabled. Retain cron failure alerts, signup bot protection and
   operator run-cap follow-ups. Shared-key AI metering already refuses when
   metering fails; verify its configured production behavior rather than
   reopening the old universal fail-open claim. [PR 327](https://github.com/nfredmond/openplan/pull/327)
   (Node worker process observations) and [PR 328](https://github.com/nfredmond/openplan/pull/328)
   (previous integration secret for rotation) are merged. Their retained
   exact-main delivery record keeps null per-process SHAs, unassessed job
   completion and database-check limits explicit. It does not establish secret
   rotation or complete Stage A operation. Each future main merge needs its own
   applicable CI and identified delivery. Keep Nathaniel's deferred operator
   actions and required authorizations visible; this update sets no production
   values.
2. **Finish the twelve first-week journeys against current main (A3).** In
   progress; retain partial and failed attempts, inspected artifacts and the
   identified build. Report Stage A outcomes, remaining operator actions and
   blockers to Nathaniel before Stage B. Recording a gap does not waive it or
   establish release acceptance. The journey result is the Stage B baseline.
3. **Keep the proven Planner Agent task usable (A0b, early lane).** Under
   Nathaniel's September 4 direction this does not wait for Stage C or broad
   chat. Extend exact-version acceptance with a dated record of tested
   versions backed by replayed protocol frames, and show a usage limit as
   limited until a reported reset, not as a failure (MILESTONES T1, T15). It
   runs beside items 1 and 2 without displacing them. Recording fixtures uses
   the recording account's allowance, never Nathaniel's personal account.

Refill this list when an item closes. Update a row when its status, evidence or
next action changes, with a dated source. A next-action change does not promote
its status. Release notes go in the changelog; evidence stays in pull requests.

## From these checkpoints to v1

Complete the remaining practice cases in the [contract](product/V1_PRODUCT_CONTRACT.md)
and [requirements ledger](product/CORE_REQUIREMENTS_LEDGER.md). Carry an
adopted predecessor through the complete RTP update. Connect a land-use and
development decision to conditions and monitoring. Follow an environmental
alternative and a public response through implementation. Complete regional
programming, safety, transit, active transportation and freight decisions.
Carry protected procurement through executed work, construction, acceptance,
records and audit. Bring any of these forward when a checkpoint depends on it.

Consolidate current evidence on one candidate. Every required profession,
organization, jurisdiction, outcome, accessible artifact and operating
environment must meet its completion tests. Rehearse independent installation,
upgrade, recovery and exit. Keep free operation available without an agent.
No version estimate or small demonstration closes a larger requirement.

## After v1

- Revisit actual multiyear use and staff turnover. Measure re-entry, missed
  obligations, correction cycles and recovery time. Use voluntary feedback
  to decide what to simplify.
- Maintain current procedures, accessibility, independent upgrades and
  scientific applicability. A changed source or method triggers review of
  affected uses while preserving earlier records.
- Add international adapters with local law, language, authority and data
  evidence. Evaluate additional specialist methods and optional clients
  against unmet tasks and their own validation.

## Historical stages, superseded December 15

The [October plan](reviews/2026-10-12-two-month-review/PLAN.md) and its
amendments explain the stage identifiers still present in the status table.
Their outstanding product requirements remain in scope. The order and
version estimates below are historical.

- **Stage A, safe to show (v0.69, section 5).** Operate the live site, fix
  defects that touch money, public input or a model claim, and make the
  documents true.
- **Stage B, find it and finish it (v0.70 to v0.73, section 6).** Every
  top-level page completes a real job or leaves. Then safety action plans,
  grants that reach submission, and local measures with recipient cities.
- **Stage C, the September 4 jobs (v0.74 to about v0.85, section 7).** RTP
  updates, maps without an agent, capital delivery, agency procurement,
  contract drawdown, land-use authority, aerial work, agent providers, data
  intake and documents.
- **Stage D, proof for v1.0 (section 8).** All 50 states and DC, untouched
  model validation, agent-run planner and public-participant journeys, WCAG 2.2 AA, and every
  capability cell proven on one commit.

**October 15, 2026 amendment.** For the items this paragraph names, this dated
amendment governs sequencing over the two-month plan, which remains evidence. A0 work on
already-proven tasks is an early lane, not part of C8; broad chat stays in C8.
Stage B adds language-aware hidden-character inspection for AI-bound untrusted
text (M9b first), dependency license notices (M0), grant deadline-change watches
(B4, M13e), a notification decision journal (M2c) and bounded web draft
recovery, starting with participant comments (M9a). Stage C adds caller
authority declarations before any MCP surface (A1a), durable Stop, recovery and
visible waits after PR 327 is verified (A1b), complete document differences
with optional narration (C1, M2d, C10) and visible rule provenance (M1, C6).
Redacted read-only triage and upgrade/restore preflight accompany M3/M15
operation, before the relevant upgrade or recovery trial. Effective permissions
accompany M4 and recipient roles, and transcript accessibility accompanies each
agent interface change. Stage D consolidates their independent proof.
MILESTONES rows T1 to T16 hold scope and proof. Version numbers stay indicative
and never cap scope.

Section 9 of the earlier plan retains its post-v1 proposals, including Buzz agentic control.

## Related documents

- [V1 product contract](product/V1_PRODUCT_CONTRACT.md)
- [Milestone definitions](product/MILESTONES.md)
- [Core requirements ledger](product/CORE_REQUIREMENTS_LEDGER.md)
- [Known issues](ops/KNOWN_ISSUES.md)
- [Changelog](../CHANGELOG.md)
- [Roadmap evidence log](archive/ROADMAP_EVIDENCE_LOG_2026-08-24_TO_2026-10-12.md)
- [Two-month review](reviews/2026-10-12-two-month-review/README.md)
