import { emptyYear, resultTables, resultCells, resultHeadings, type PerformanceResult } from "./performance-results";
import { awardLimitsBeforeReleaseText, planAwardAmounts } from "@/lib/grants/award-currency";
import { releasedAtCloseoutAside } from "@/lib/grants/award-handoff";
import { renderChapterMarkdownToHtml } from "@/lib/markdown/render";
import { modelingClaimStatusLabel } from "@/lib/models/evidence-backbone";
import { rtpSectionTitle } from "@/lib/reports/catalog";
import { REPORT_DOCUMENT_STYLES } from "@/lib/reports/html";
import {
  formatModelingValidationStatusLabel,
  type ReportModelingEvidence,
} from "@/lib/reports/modeling-evidence";
import {
  formatRtpChapterStatusLabel,
  planReviewNow,
  formatRtpCycleStatusLabel,
  formatRtpDate,
  formatRtpPortfolioRoleLabel,
  projectListPeriodOrder,
  projectListRoleRank,
  formatRtpReviewWindow,
  titleizeRtpValue,
  type RtpPublicReviewSummary,
} from "@/lib/rtp/catalog";
import { isSettledPlanStatus } from "@/lib/rtp/public-review-window";
import type { ResolvedRtpPriorityCriterion } from "@/lib/rtp/priority-frameworks";
import {
  describeRtpFiscalConstraint,
  projectsPricedAfterSpending,
  rtpFiscalVerdictLabel,
  RTP_PERIOD_COLUMNS,
  rtpPeriodCells,
  rtpProjectSubtotalText,
  type RtpFinancialLineInput,
  type RtpFiscalConstraintSummary,
} from "@/lib/rtp/fiscal-constraint";
import {
  describeRtpCommentResponse,
  type RtpCommentResponseSummary,
} from "@/lib/rtp/comment-response";
import { joinList } from "@/lib/text/words";
import { esc } from "@/lib/export/html-escape";
import { parseOptionalAmount } from "@/lib/money/optional-amount";
import {
  exportProvenanceLine,
  type TranscriptionRecord,
} from "@/lib/rtp/extraction/display";
import {
  buildPortfolioPriorityNarrative,
  buildRtpPriorityRationale,
  priorityAssessmentLabel,
} from "@/lib/rtp/priority-scoring";
import {
  GAP_LEAVES_OUT,
  portfolioGapNotKnown,
  portfolioNeedNotSetCount,
  type PortfolioFundingSnapshot,
  type ProjectFundingProfileScan,
  fundingWords,
} from "@/lib/projects/funding";
import { formatMoney } from "@/lib/money/format";
import {
  formatWorkspaceTime,
  type WorkspaceCalendar,
} from "@/lib/time/workspace-calendar";

export type RtpExportCycle = {
  id: string;
  workspace_id: string;
  title: string;
  status: string;
  geography_label: string | null;
  horizon_start_year: number | null;
  horizon_end_year: number | null;
  adoption_target_date: string | null;
  public_review_open_at: string | null;
  public_review_close_at: string | null;
  summary: string | null;
  financial_basis_year?: number | null;
  annual_inflation_rate?: number | string | null;
  updated_at: string;
};

export type RtpExportChapter = {
  updated_at?: string | null;
  id: string;
  title: string;
  section_type: string;
  status: string;
  summary: string | null;
  guidance?: string | null;
  content_markdown: string | null;
  sort_order: number;
};

export type RtpExportLinkedProject = {
  id: string;
  project_id: string;
  portfolio_role: string;
  priority_rationale: string | null;
  priority_scores?: Record<string, number> | null;
  /** Optional so a caller that has not loaded them yet renders a stated gap, not a wrong number. */
  horizon_band_id?: string | null;
  estimated_cost?: number | string | null;
  cost_basis_year?: number | null;
  projects:
    | {
        id: string;
        name: string;
        status: string | null;
        delivery_phase: string | null;
        summary: string | null;
        updated_at?: string | null;
      }
    | Array<{
        id: string;
        name: string;
        status: string | null;
        delivery_phase: string | null;
        summary: string | null;
        updated_at?: string | null;
      }>
    | null;
};

export type RtpExportCampaign = {
  id: string;
  title: string;
  status: string;
  share_token?: string | null;
  allow_public_submissions?: boolean | null;
  submissions_closed_at?: string | null;
  participation_starts_at?: string | null;
  participation_ends_at?: string | null;
  engagement_type: string;
  summary: string | null;
  rtp_cycle_chapter_id: string | null;
};

export type RtpExportModelingEvidence = ReportModelingEvidence;

export type RtpExportFundingProfileScan = {
  projectId: string;
  projectName: string | null;
  portfolioRole: string | null;
  priorityRationale: string | null;
  latestFundingSourceUpdatedAt: string | null;
  match?: import("@/lib/projects/match-coverage").MatchFacts;
  scan: ProjectFundingProfileScan;
};

export type RtpExportFundingSourceContextReadiness = {
  capturedAt: string;
  status: "ready" | "attention" | "blocked";
  label: string;
  detail: string;
  linkedProjectScanCount: number;
  readyProjectScanCount: number;
  attentionProjectScanCount: number;
  blockedProjectScanCount: number;
  modelingEvidenceCount: number;
  engagementReadyForHandoffCount: number;
  enabledSectionCount: number;
  operatorReviewCaveat: string;
};

export type RtpExportNormalizedLinkedProject = RtpExportLinkedProject & {
  project: {
    id: string;
    name: string;
    status: string | null;
    delivery_phase: string | null;
    summary: string | null;
    updated_at?: string | null;
  } | null;
};

export type RtpExportSectionKey =
  | "cycle_overview"
  | "chapter_digest"
  | "financial_element"
  | "project_lists"
  | "portfolio_posture"
  | "engagement_posture"
  | "comment_response"
  | "adoption_readiness"
  | "appendix_references";

/**
 * Every section key, in the order an exported plan presents them.
 *
 * `satisfies Record<RtpExportSectionKey, true>` is the load-bearing part: a key
 * added to the union above and forgotten here fails the BUILD rather than
 * silently vanishing from every export. That matters because a section key has
 * to be declared in four hand-maintained places (this union, this map,
 * `RTP_SECTION_TEMPLATES.board_packet` and the five `enabledKeysByStage`
 * arrays), and being registered in three of the four type-checks perfectly while the section quietly disappears from one packet
 * stage. The compiler covers two of them; `rtp-export-sections-stay-in-step`
 * covers the rest.
 */
const RTP_EXPORT_SECTION_ORDER = {
  cycle_overview: true,
  chapter_digest: true,
  financial_element: true,
  project_lists: true,
  portfolio_posture: true,
  engagement_posture: true,
  comment_response: true,
  adoption_readiness: true,
  appendix_references: true,
} as const satisfies Record<RtpExportSectionKey, true>;

export const DEFAULT_RTP_EXPORT_SECTION_KEYS = Object.keys(
  RTP_EXPORT_SECTION_ORDER
) as RtpExportSectionKey[];

/**
 * Where a document's section list came from.
 *
 * `report_sections` — a report's own stored selection, which may omit sections.
 * `whole_plan` — no report exists, so the whole plan is carried.
 *
 * Declared as data rather than inferred from the array, because "nine keys"
 * and "every key, deliberately" are not the same statement to a reader.
 */
export type RtpExportComposition = "report_sections" | "whole_plan";

export function normalizeRtpLinkedProjects(
  linkedProjects: RtpExportLinkedProject[]
): RtpExportNormalizedLinkedProject[] {
  return linkedProjects.map((link) => ({
    ...link,
    project: Array.isArray(link.projects) ? (link.projects[0] ?? null) : link.projects,
  }));
}

/**
 * The calendar this document's dates are read on. Null when the workspace
 * calendar was not supplied or could not be read; times are then UTC and say so.
 */
type RtpExportCalendar = WorkspaceCalendar | null;

/** An instant with its clock and zone named: "May 20, 2027, 11:59 PM PDT". */
function formatRtpExportMoment(value: string | null | undefined, calendar: RtpExportCalendar): string {
  if (!value) return "Not set";
  const stamp = formatWorkspaceTime(value, calendar);
  // The cover states UTC for the whole document. Local stamps keep their
  // offset names because a review can cross a daylight saving change.
  return timesInUtc(calendar) ? stamp.replace(/ UTC$/, "") : stamp;
}

/** Every time prints without a zone, so the cover has to name it. */
function timesInUtc(calendar: RtpExportCalendar): boolean {
  return !calendar || calendar.timeZone === "UTC";
}

function formatRtpExportCurrency(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "Not assessed";
  return formatMoney(value, { precision: "auto" });
}

export function resolveEnabledSectionKeys(sectionKeys?: string[]): RtpExportSectionKey[] {
  const allowed = new Set<RtpExportSectionKey>(DEFAULT_RTP_EXPORT_SECTION_KEYS);
  const resolved = (sectionKeys ?? []).filter((key): key is RtpExportSectionKey => allowed.has(key as RtpExportSectionKey));
  return resolved.length > 0 ? resolved : DEFAULT_RTP_EXPORT_SECTION_KEYS;
}

type RtpPrintedSection = { key: RtpExportSectionKey | "traffic_modeling"; title: string };

/**
 * Every section this document prints, in the order it prints them. The list at
 * the front and the body both read this, so they cannot disagree.
 *
 * Traffic modeling always prints, ahead of the appendix: a modeling section
 * that vanishes when there is no model looks the same as a plan that has one.
 */
export function resolvePrintedSections(enabledSectionKeys: RtpExportSectionKey[]): RtpPrintedSection[] {
  const printed: RtpPrintedSection[] = enabledSectionKeys.map((key) => ({ key, title: rtpSectionTitle(key) }));
  const appendixAt = enabledSectionKeys.indexOf("appendix_references");
  printed.splice(appendixAt === -1 ? printed.length : appendixAt, 0, {
    key: "traffic_modeling",
    title: "Traffic modeling",
  });
  return printed;
}

function buildRtpExportStats(input: {
  chapters: RtpExportChapter[];
  linkedProjects: RtpExportNormalizedLinkedProject[];
  campaigns: RtpExportCampaign[];
}) {
  const { chapters, linkedProjects, campaigns } = input;
  const chapterCompleteCount = chapters.filter((chapter) => chapter.status === "complete").length;
  const chapterReadyForReviewCount = chapters.filter((chapter) => chapter.status === "ready_for_review").length;
  const chapterInProgressCount = chapters.filter((chapter) => chapter.status === "in_progress").length;
  const constrainedProjectCount = linkedProjects.filter((link) => link.portfolio_role === "constrained").length;
  const illustrativeProjectCount = linkedProjects.filter((link) => link.portfolio_role === "illustrative").length;
  const candidateProjectCount = linkedProjects.filter((link) => link.portfolio_role === "candidate").length;
  const chapterTargetedCampaignCount = campaigns.filter((campaign) => Boolean(campaign.rtp_cycle_chapter_id)).length;
  const cycleTargetedCampaignCount = campaigns.length - chapterTargetedCampaignCount;

  return {
    chapterCompleteCount,
    chapterReadyForReviewCount,
    chapterInProgressCount,
    constrainedProjectCount,
    illustrativeProjectCount,
    candidateProjectCount,
    chapterTargetedCampaignCount,
    cycleTargetedCampaignCount,
  };
}

function buildRtpAdoptionRecordChecklist(input: {
  cycle: RtpExportCycle;
  chapters: RtpExportChapter[];
  stats: ReturnType<typeof buildRtpExportStats>;
  reviewWindow: string;
}): Array<{ label: string; status: string; detail: string }> {
  const { cycle, chapters, stats, reviewWindow } = input;
  const adoptionChapter = chapters.find(
    (chapter) =>
      chapter.section_type === "compliance" ||
      /adoption|compliance|appendix/i.test(`${chapter.title} ${chapter.section_type}`)
  );
  const publicReviewReady = Boolean(cycle.public_review_open_at && cycle.public_review_close_at);
  const chapterRecordReady = stats.chapterCompleteCount + stats.chapterReadyForReviewCount;

  return [
    {
      label: "Recorded stage",
      status: formatRtpCycleStatusLabel(cycle.status),
      detail: isSettledPlanStatus(cycle.status) ? "" : "This plan is not adopted yet.",
    },
    {
      label: "Adoption target",
      status: cycle.adoption_target_date ? formatRtpDate(cycle.adoption_target_date) : "Not recorded",
      detail: "",
    },
    {
      label: "Public review window",
      status: publicReviewReady ? reviewWindow : cycle.public_review_open_at || cycle.public_review_close_at ? "Only one date recorded" : "Not recorded",
      detail: "",
    },
    {
      label: "Adoption and compliance chapter",
      status: adoptionChapter ? formatRtpChapterStatusLabel(adoptionChapter.status) : "Missing",
      detail: adoptionChapter ? adoptionChapter.title : "This plan has no adoption or compliance chapter.",
    },
    {
      label: "Chapters",
      status: `${chapterRecordReady} of ${chapters.length} complete or ready for review`,
      detail: chapters.length > 0 ? "" : "This plan has no chapters yet.",
    },
  ];
}


/**
 * The sentence that stops the two RTP documents from differing SILENTLY.
 *
 * A board packet composes itself from its report's own `report_sections` rows
 * and may legitimately leave sections out; the direct export has no report and
 * carries the whole plan. That is a fair difference — but for most of this
 * file's life NEITHER document said which it was, so a shorter packet and a
 * longer export were indistinguishable from two versions of the same plan.
 * "Included sections" alone does not close it: a reader sees what is present
 * and cannot see what was dropped. This names the source AND the omissions.
 */
function describeRtpExportComposition(
  composition: RtpExportComposition,
  enabledSectionKeys: RtpExportSectionKey[]
): string {
  if (composition === "whole_plan") return "This is the whole plan. Every section is included.";

  const excluded = DEFAULT_RTP_EXPORT_SECTION_KEYS.filter((key) => !enabledSectionKeys.includes(key));
  if (excluded.length === 0) return "Every section of the plan is included.";
  return `Not in this document: ${excluded.map((key) => rtpSectionTitle(key)).join(", ")}.`;
}

export function packetCountMarkup(
  stats: ReturnType<typeof buildRtpExportStats>, chapters: RtpExportChapter[],
  linkedProjects: RtpExportNormalizedLinkedProject[], campaigns: RtpExportCampaign[]
) {
  return `<div class="grid">
      <div class="card"><strong>${esc(`${stats.chapterCompleteCount + stats.chapterReadyForReviewCount}/${chapters.length}`)}</strong> ${chapters.length === 1 ? "chapter" : "chapters"} complete or ready</div>
      <div class="card"><strong>${linkedProjects.length}</strong> ${linkedProjects.length === 1 ? "project" : "projects"}</div>
      <div class="card"><strong>${campaigns.length}</strong> engagement ${campaigns.length === 1 ? "campaign" : "campaigns"}</div>
    </div>`;
}

function buildRtpPacketScanSummary(input: {
  printedSections: RtpPrintedSection[];
  enabledSectionKeys: RtpExportSectionKey[];
  composition: RtpExportComposition;
  stats: ReturnType<typeof buildRtpExportStats>;
  chapters: RtpExportChapter[];
  linkedProjects: RtpExportNormalizedLinkedProject[];
  campaigns: RtpExportCampaign[];
}): string {
  const { printedSections, enabledSectionKeys, composition, stats, chapters, linkedProjects, campaigns } = input;
  const visibleSections = printedSections.map((section) => section.title).join(" · ");

  return `
  <section aria-label="At a glance">
    <p class="eyebrow">At a glance</p>
    ${packetCountMarkup(stats, chapters, linkedProjects, campaigns)}
    <p class="muted"><strong>Sections:</strong> ${esc(visibleSections)}</p>
    <p class="muted">${esc(describeRtpExportComposition(composition, enabledSectionKeys))}</p>
  </section>`;
}

export function modelingEvidenceMarkup(modelingEvidence: RtpExportModelingEvidence[], calendar: RtpExportCalendar): string {
  return `
    ${
      // Stated, never silent. This section used to return an empty string, so a
      // plan with no model run reached a board with a modeling heading and
      // nothing under it — which reads as "the modeling is fine". It means only
      // that no structured modeling evidence was recorded.
      modelingEvidence.length === 0
        ? '<p class="muted">No traffic model run is attached to this plan, so it makes no modeling claim. That does not mean a model was checked and found sound.</p>'
        : modelingEvidence
      .map((item) => {
        const evidence = item.evidence;
        const claim = evidence?.claimDecision ?? null;
        const validationSummary = claim?.validationSummary ?? null;
        const validationRows = evidence?.validationResults ?? [];
        const sourceRows = evidence?.sourceManifests ?? [];
        const validationSummaryText = validationSummary
          ? `${validationSummary.passed} pass · ${validationSummary.warned} warning · ${validationSummary.failed} fail`
          : `${validationRows.length} validation checks`;

        return `<div class="card">
          <h3>${esc(item.geographyLabel?.trim() || item.runName?.trim() || "County model run")}</h3>
          <p class="muted">${esc(item.runName?.trim() || "County run")} · ${esc(
            titleizeRtpValue(item.stage || "unknown")
          )} · updated ${esc(formatRtpExportMoment(item.updatedAt, calendar))}</p>
          ${
            claim
              ? `<p><strong>${esc(modelingClaimStatusLabel(claim.claimStatus))}:</strong> ${esc(
                  evidence?.reportLanguage ?? "No statement of how this result may be used is recorded."
                )}</p>
          <p>${esc(claim.statusReason)}</p>
          ${
            claim.reasons.length > 0
              ? `<ul>${claim.reasons.slice(0, 4).map((reason) => `<li>${esc(reason)}</li>`).join("")}</ul>`
              : ""
          }`
              : `<p><strong>Not graded.</strong> No accuracy decision is recorded for this model run, so this plan makes no claim from it.</p>`
          }
          <p>This model run is not a validated behavioral forecast or a certified calibration.</p>
          <p><strong>Validation checks:</strong> ${esc(validationSummaryText)}</p>
          ${
            validationRows.length > 0
              ? `<ul class="compact-list">${validationRows
                  .map(
                    (result) =>
                      `<li><strong>${esc(result.metricLabel)}</strong> · ${esc(
                        formatModelingValidationStatusLabel(result.status)
                      )}<br/><span class="muted">${esc(result.detail)}</span></li>`
                  )
                  .join("")}</ul>`
              : '<p class="muted">No validation checks recorded.</p>'
          }
          ${
            sourceRows.length > 0
              ? `<p class="muted"><strong>Sources:</strong> ${esc(
                  sourceRows
                    .map((source) => source.sourceLabel)
                    .filter(Boolean)
                    .join("; ")
                )}</p>`
              : '<p class="muted">No sources recorded.</p>'
          }
        </div>`;
      })
      .join("")
    }`;
}

/**
 * What the funding records say about the plan's projects. The per-project
 * funding scans and their next steps are staff review notes: they stay in the
 * report's saved record and out of the document.
 */
function projectFundingMarkup(fundingSnapshot: PortfolioFundingSnapshot | null): string {
  // No early return. An absent funding basis used to erase the whole block, so
  // the section ended without saying whether the plan's money had been looked
  // at at all.
  const limits = fundingSnapshot?.committedReleasedAmount && fundingSnapshot.committedFundingAmount != null
    ? ". " + awardLimitsBeforeReleaseText(fundingSnapshot.committedFundingAmount, fundingSnapshot.committedReleasedAmount) : "";
  const needNotSetCount = fundingSnapshot ? portfolioNeedNotSetCount(fundingSnapshot) : 0;
  return `
    <div class="card funding">
      <h3>Project funding</h3>
      ${
        fundingSnapshot
          ? `<div class="grid">
              ${fundingSnapshot.comparableFunding
                ? `<div class="card">${esc(planAwardAmounts(fundingSnapshot.comparableFunding))}</div>`
                : `<div class="card"><strong>${esc(fundingWords(fundingSnapshot.label))}</strong><br/><span class="muted">${esc(fundingWords(fundingSnapshot.reason))}</span></div>
                   <div class="card"><strong>${esc(formatRtpExportCurrency(fundingSnapshot.committedFundingAmount))}</strong><br/><span class="muted">${fundingSnapshot.committedReleasedAmount ? "Committed" : "Award limits"}${esc(releasedAtCloseoutAside(fundingSnapshot) + limits)}</span></div>`}
              <div class="card"><strong>${portfolioGapNotKnown(fundingSnapshot) ? "Not known" : `${fundingSnapshot.gapAtMost ? "At most " : ""}${esc(formatRtpExportCurrency(fundingSnapshot.unfundedAfterLikelyAmount))}`}</strong><br/><span class="muted">uncovered after likely dollars, ${GAP_LEAVES_OUT}${
                needNotSetCount > 0
                  ? ` or ${needNotSetCount} project${needNotSetCount === 1 ? "" : "s"} with no funding need set`
                  : ""
              }</span></div>
              <div class="card"><strong>${esc(fundingWords(fundingSnapshot.reimbursementLabel))}</strong><br/><span class="muted">${esc(fundingWords(fundingSnapshot.reimbursementReason))}</span></div>
            </div>`
          : '<p class="muted">The funding records were not included when this document was made, so it says nothing about how much of the projects is funded.</p>'
      }
      <p class="muted">From the funding recorded in OpenPlan when this document was made. It does not promise or predict an award, establish legal compliance or authorize spending.</p>
    </div>`;
}

/**
 * Every option the exported document can carry — each one REQUIRED.
 *
 * The required-ness is the load-bearing part, and it is why this type is
 * declared separately from `buildRtpExportHtml`'s own parameter. There are two
 * routes that render an RTP, and for most of this file's life one of them
 * passed ten options and the other passed three; nothing failed, because every
 * option was optional and every section fell back to silence. `RtpExportOptions`
 * is built in exactly ONE place — `buildRtpCycleExportInput` in `./export-input`
 * — so adding a field here fails the build at that single site, for both routes
 * at once, instead of type-checking happily in one and being forgotten in the
 * other.
 *
 * Nullable where the data may genuinely be absent. Absent is not the same as
 * undecided: an absent value is RENDERED as a stated gap, never skipped.
 */
export type RtpExportOptions = {
  /** Which sections this document contains. */
  sectionKeys: string[];
  /** Where that list came from. Printed, so a shorter document says it is one. */
  composition: RtpExportComposition;
  /** The report's own title. Null for a plan export, which has no report: the plan's title stands alone. */
  documentTitle: string | null;
  publicReviewSummary: (RtpPublicReviewSummary & {
    cycleLevelCampaignCount?: number;
    chapterLevelCampaignCount?: number;
    waitingCommentCount?: number;
    readyCommentCount?: number;
    heldCommentCount?: number;
  }) | null;
  modelingEvidence: RtpExportModelingEvidence[];
  fundingSnapshot: PortfolioFundingSnapshot | null;
  /**
   * The comparison of recorded costs and revenue. Its ABSENCE is rendered rather than skipped:
   * a document with the financial element switched on and no comparison must say
   * it was not supplied, or a reader takes the silence for "nothing to
   * report".
   */
  fiscalConstraint: RtpFiscalConstraintSummary | null;
  financialLines: readonly RtpFinancialLineInput[];
  performanceResults: PerformanceResult[];
  /** Periods, for grouping the project lists. */
  horizonBands: ReadonlyArray<{ id: string; label: string; startYear: number; endYear: number }> | null;
  /** What the public said and what the agency answered. */
  commentResponse: RtpCommentResponseSummary | null;
  /**
   * Which figures in this document were copied out of a plan document, keyed by
   * the id of the row that carries them.
   *
   * IN THE BODY, NOT AN APPENDIX (Nathaniel's Q2 decision, 2026-08-11). A board
   * member reading a programmed cost in the packet is the person who most needs
   * to know it was copied from page 44 of the adopted plan and what that page
   * says — and they need it beside the figure, at the meeting, not in a table
   * at the back.
   *
   * `null` means the citations were not supplied to this document; an empty
   * object means nothing in this plan was transcribed. The two are different
   * and only the second one is a statement about the plan.
   */
  transcriptions: Readonly<Record<string, TranscriptionRecord>> | null;
  /**
   * The workspace calendar every date and time in this document is read on.
   *
   * With no calendar, the cover names UTC for all times.
   */
  calendar: WorkspaceCalendar | null;
};

type RtpExportSubject = {
  cycle: RtpExportCycle;
  chapters: RtpExportChapter[];
  linkedProjects: RtpExportNormalizedLinkedProject[];
  campaigns: RtpExportCampaign[];
  /**
   * The priority criteria with the policy bases this workspace's jurisdiction
   * entitles it to cite. Required, not optional: an exported RTP is the
   * document a board adopts, and defaulting this would let the export quietly
   * fall back to whichever jurisdiction happened to be compiled in — which is
   * precisely how California statutes ended up in every agency's plan.
   */
  priorityCriteria: readonly ResolvedRtpPriorityCriterion[];
};

/**
 * A document with every option decided. Both export routes render one of these
 * and neither may assemble it — `buildRtpCycleExportInput` is the only producer.
 */
export type RtpExportDocumentInput = RtpExportSubject & { options: RtpExportOptions };

/**
 * The renderer still accepts a partial bag, for unit tests and for any future
 * one-off surface that renders a fragment of a plan. A ROUTE must never use
 * this form: a partial bag is exactly how the two live documents drifted apart.
 */
export type RtpExportHtmlInput = RtpExportSubject & { options?: Partial<RtpExportOptions> };

export function buildRtpExportParts(input: RtpExportHtmlInput, capture?: {
  chapterText: (chapter: RtpExportChapter, html: string) => string;
  commentText: (html: string) => string;
  row: (section: RtpExportSectionKey, label: string, html: string) => void;
}) {
  function printed(section: RtpExportSectionKey, label: string, html: string) {
    capture?.row(section, label, html);
    return html;
  }
  const { cycle, chapters, linkedProjects, campaigns, priorityCriteria, options } = input;
  const campaignsByChapter = new Map<string, RtpExportCampaign[]>();
  for (const campaign of campaigns) {
    if (campaign.rtp_cycle_chapter_id) {
      const current = campaignsByChapter.get(campaign.rtp_cycle_chapter_id) ?? [];
      current.push(campaign);
      campaignsByChapter.set(campaign.rtp_cycle_chapter_id, current);
    }
  }

  const enabledSectionKeys = resolveEnabledSectionKeys(options?.sectionKeys);
  const composition: RtpExportComposition = options?.composition ?? "whole_plan";
  const stats = buildRtpExportStats({ chapters, linkedProjects, campaigns });
  const calendar = options?.calendar ?? null;
  const reviewWindow = formatRtpReviewWindow(
    cycle.public_review_open_at,
    cycle.public_review_close_at,
    calendar,
    formatRtpExportMoment
  );
  const adoptionRecordChecklist = buildRtpAdoptionRecordChecklist({ cycle, chapters, stats, reviewWindow });
  const documentTitle = options?.documentTitle?.trim() || cycle.title;
  const publicReviewSummary = options?.publicReviewSummary ?? null;
  const modelingEvidence = options?.modelingEvidence ?? [];
  const printedSections = resolvePrintedSections(enabledSectionKeys);
  const bodies: Partial<Record<RtpPrintedSection["key"], string>> = {};

  if (enabledSectionKeys.includes("cycle_overview")) {
    bodies.cycle_overview = `
    ${cycle.summary?.trim() ? `<p>${esc(cycle.summary.trim())}</p>` : ""}
    <div class="grid">
      ${cycle.adoption_target_date ? `<div class="card"><strong>Adoption target</strong><br/>${esc(formatRtpDate(cycle.adoption_target_date))}</div>` : ""}
      ${cycle.public_review_open_at && cycle.public_review_close_at ? `<div class="card"><strong>Public review window</strong><br/>${esc(reviewWindow)}</div>` : ""}
      <div class="card"><strong>Projects</strong><br/>${linkedProjects.length}</div>
      <div class="card"><strong>Engagement campaigns</strong><br/>${campaigns.length}</div>
    </div>`;
  }

  if (enabledSectionKeys.includes("chapter_digest")) {
    bodies.chapter_digest = `
    <p class="muted">${esc(`${stats.chapterCompleteCount} complete · ${stats.chapterReadyForReviewCount} ready for review · ${stats.chapterInProgressCount} in progress`)}</p>
    ${chapters
      .map(
        (chapter) => {
          // `guidance` is the instruction to whoever drafts the chapter. It is
          // never printed: it reads as plan text.
          const chapterCampaignCount = campaignsByChapter.get(chapter.id)?.length ?? 0;
          const text = `${chapter.summary?.trim() ? `<p>${esc(chapter.summary.trim())}</p>` : ""}
          ${
            chapter.content_markdown?.trim()
              ? `<div class="chapter-markdown">${renderChapterMarkdownToHtml(chapter.content_markdown)}</div>`
              : '<p class="muted">This chapter has not been written yet.</p>'
          }`;
          return printed("chapter_digest", chapter.title, `<div class="card chapter">
          <h3>${esc(chapter.title)}</h3>
          <p class="muted">${esc(formatRtpChapterStatusLabel(chapter.status))}</p>
          ${capture ? capture.chapterText(chapter, text) : text}
          ${chapterCampaignCount > 0 ? `<p class="muted">Engagement campaigns for this chapter: ${chapterCampaignCount}</p>` : ""}
        </div>`);
        }
      )
      .join("")}`;
  }

  if (enabledSectionKeys.includes("financial_element")) {
    const fiscal = options?.fiscalConstraint ?? null;
    bodies.financial_element = `
    ${
      fiscal
        ? `<p><strong>${esc(rtpFiscalVerdictLabel(fiscal))}</strong> · ${esc(
            fiscal.dollarBasis === "year_of_expenditure"
              ? "Year-of-expenditure dollars"
              : "Constant dollars: no inflation rate recorded"
          )}</p>
    <p>${esc(describeRtpFiscalConstraint(fiscal, { audience: "public" }))}</p>
    ${
      fiscal.bands.length > 0
        ? `<div class="financial-table-wrap" role="region" aria-label="Revenue and costs by period" tabindex="0"><table class="financial-table"><thead><tr><th>Period</th>${RTP_PERIOD_COLUMNS.map((label) => `<th>${esc(label)}</th>`).join("")}</tr></thead><tbody>${fiscal.bands
            .map((band) => `<tr><td>${esc(band.label)} <span class="period-years">(${band.startYear}–${band.endYear})</span></td>${rtpPeriodCells(band)
              .map((cell) => `<td${cell.includes(" ") ? ' class="words"' : ""}>${esc(cell)}</td>`).join("")}</tr>`)
            .join("")}</tbody></table></div>
    ${fiscal.bands.map((band) => {
      const lines = options?.financialLines?.filter((line) => line.horizonBandId === band.bandId);
      if (!lines?.length) return "";
      const entries = lines.map((line) => {
        const kind = line.entryKind === "revenue" ? "Revenue" : line.entryKind === "other_cost" ? "Other costs" : "O&M";
        const year = line.amountBasisYear ?? fiscal.basisYear;
        const source = options?.transcriptions?.[line.id];
        return printed("financial_element", line.sourceName, `<li>${esc(kind)}: ${esc(line.sourceName)}, ${esc(formatRtpExportCurrency(parseOptionalAmount(line.amount)))} (${year ? `${year} dollars` : "base year unknown"})${source ? ` · ${esc(exportProvenanceLine(source))}` : ""}</li>`);
      });
      const escalation =
        fiscal.dollarBasis === "year_of_expenditure"
          ? `<p>Recorded amounts before escalation. Expenditure year ${band.expenditureYear}${band.expenditureYearAssumed ? " (midpoint assumed)" : ""}.</p>`
          : "";
      return `<h3>${esc(band.label)} (${band.startYear}–${band.endYear})</h3>${escalation}<ul>${entries.join("")}</ul>`;
    }).join("")}`
        : '<p class="muted">No periods are set for this plan, so revenue and costs are not split by period.</p>'
    }`
        : // Enabled but not supplied. Stated, never silent — a blank financial
          // element in an adopted packet reads as "nothing to report".
          '<p class="muted">The comparison of recorded costs and revenue was not included when this document was made.</p>'
    }`;
    for (const { label, years } of resultTables(options?.performanceResults ?? [])) {
      const rows = years.map(({ year, result, withdrawn }) => {
        const cells = result ? resultCells(result).map((cell, i) => `<td${i === 3 ? ' style="min-width:12em;overflow-wrap:anywhere"' : ""}>${esc(cell)}</td>`).join("") : `<td colspan="4">${emptyYear({ withdrawn })}</td>`;
        return printed("financial_element", `${label} (${year})`, `<tr><th scope="row">${year}</th>${cells}</tr>`);
      });
      bodies.financial_element += `<h3>Performance results · ${esc(label)}</h3><div class="chapter-markdown chapter-markdown-table-wrap" role="region" aria-label="Performance results · ${esc(label)}" tabindex="0"><table><thead><tr>${resultHeadings.map((title) => `<th>${title}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
    }
  }

  if (enabledSectionKeys.includes("project_lists")) {
    const bands = options?.horizonBands ?? [];
    const transcriptions = options?.transcriptions ?? null;
    const notCounted = projectsPricedAfterSpending(options?.fiscalConstraint);
    const bandById = projectListPeriodOrder(bands);
    // Grouped and ordered exactly as the on-screen lists are, so the document a
    // board reads and the page a planner edits cannot present the plan
    // differently: periods in order, no period last, candidates after the lists
    // that are in the plan.
    const groups = new Map<string, { periodRank: number; label: string; role: string; rows: RtpExportNormalizedLinkedProject[] }>();
    for (const link of linkedProjects) {
      const period = link.horizon_band_id ? bandById.get(link.horizon_band_id) : undefined;
      const band = period?.band;
      const key = `${band?.id ?? "__unassigned__"}::${link.portfolio_role}`;
      const group = groups.get(key) ?? {
        periodRank: period?.index ?? Number.MAX_SAFE_INTEGER,
        label: band ? `${band.label} (${band.startYear}–${band.endYear})` : "No period assigned",
        role: link.portfolio_role,
        rows: [],
      };
      group.rows.push(link);
      groups.set(key, group);
    }

    // NULL IS NOT AN EMPTY MAP. "The citations were not supplied to this
    // document" and "nothing in this plan was copied out of a document" are
    // different facts, and only the second one is a statement about the plan.
    // The first is stated rather than skipped, because a packet that silently
    // dropped its page citations looks exactly like a plan somebody typed by
    // hand.
    const citationsUnavailable =
      transcriptions === null
        ? '<p class="muted">Where these figures came from could not be read when this document was generated, so no page citations are shown against them. This does not mean they were entered by hand.</p>'
        : "";

    bodies.project_lists = `
    ${citationsUnavailable}
    ${
      groups.size === 0
        ? '<p class="muted">No projects are linked to this plan yet.</p>'
        : [...groups.values()]
            .sort((a, b) => a.periodRank - b.periodRank || projectListRoleRank(a.role) - projectListRoleRank(b.role))
            .map((group) => {
              const subtotal = rtpProjectSubtotalText(
                group.rows.map((row) => ({ estimatedCost: row.estimated_cost ?? null, costBasisYear: row.cost_basis_year ?? null })),
                cycle
              );

              return `<div class="card">
          <h3>${esc(group.label)} · ${esc(formatRtpPortfolioRoleLabel(group.role))}</h3>
          <p class="muted">${esc(subtotal)}</p>
          <ul>${group.rows
            .map((row) => {
              const cost = parseOptionalAmount(row.estimated_cost);
              // The page this cost was copied from, printed with the figure.
              // Nothing at all for a cost somebody typed — the absence of a
              // citation is the honest rendering of a hand-entered number.
              const transcription = transcriptions?.[row.id] ?? null;
              const citation = transcription
                ? `<span class="muted"> (${esc(exportProvenanceLine(transcription))})</span>`
                : "";
              return printed("project_lists", row.project?.name ?? "Linked project", `<li>${esc(row.project?.name ?? "Linked project")}: ${esc(
                cost === null ? "no cost recorded" : formatRtpExportCurrency(cost)
              )}${row.cost_basis_year && cost !== null ? esc(` (${row.cost_basis_year} dollars)`) : ""}${notCounted.has(row.id) ? `, ${esc(notCounted.get(row.id)!)}` : ""}${citation}</li>`);
            })
            .join("")}</ul>
        </div>`;
            })
            .join("")
    }`;
  }

  if (enabledSectionKeys.includes("comment_response")) {
    const record = options?.commentResponse ?? null;
    bodies.comment_response = `
    ${
      record
        ? `<p>${esc(describeRtpCommentResponse(record))}</p>
    ${
      record.entries.length === 0
        ? '<p class="muted">No approved public comments are in the record.</p>'
        : `<ul>${record.entries
            .map(
              (entry) =>
                `<li><p>${capture ? capture.commentText(esc(entry.comment.body)) : esc(entry.comment.body)}</p><p class="muted">${esc(
                  entry.response
                    ? `Our response: ${entry.response.weDid || entry.response.youSaid}`
                    : "No published response yet."
                )}</p></li>`
            )
            .join("")}</ul>`
    }`
        : '<p class="muted">The comment-response record was not included when this document was made, so it says nothing about what the public said or how the agency answered.</p>'
    }`;
  }

  if (enabledSectionKeys.includes("portfolio_posture")) {
    const portfolioPriority = buildPortfolioPriorityNarrative(linkedProjects.map((link) => link.priority_scores ?? {}), priorityCriteria);
    const { tierCounts } = portfolioPriority;
    const priorityRollup = `${tierCounts.high} high · ${tierCounts.medium} moderate · ${tierCounts.low} lower · ${tierCounts.partial} partial · ${tierCounts.unscored} unscored`;

    bodies.portfolio_posture = `
    <p class="muted">${esc(`${stats.constrainedProjectCount} constrained · ${stats.illustrativeProjectCount} illustrative · ${stats.candidateProjectCount} candidate`)}</p>
    ${
      linkedProjects.length === 0
        ? '<p class="muted">No projects are linked to this plan yet.</p>'
        : portfolioPriority.scoredCount === 0
          ? // Said once for the plan, not once under every project.
            '<p>No project in this plan is scored against the priority criteria.</p>'
          : `<p class="muted">Priority mix (tiers for complete assessments only): ${esc(priorityRollup)}</p>
    <p>${esc(portfolioPriority.narrative)}</p>`
    }
    ${linkedProjects
      .map((link) => {
        const priority = buildRtpPriorityRationale(link.priority_scores ?? {}, priorityCriteria);
        const scored = priority.summary.scoredCriteria > 0;
        const priorityMeta = scored
          ? ` · ${esc(priorityAssessmentLabel(priority.summary))}`
          : portfolioPriority.scoredCount > 0
            ? " · Not scored"
            : "";
        const rationaleText = scored
          ? priority.narrative
          : link.priority_rationale?.trim() || link.project?.summary?.trim() || "No reason for this priority is recorded.";
        return printed("portfolio_posture", link.project?.name ?? "Linked project", `<div class="card">
          <h3>${esc(link.project?.name ?? "Linked project")}</h3>
          <p class="muted">${esc(formatRtpPortfolioRoleLabel(link.portfolio_role))} · ${esc(titleizeRtpValue(link.project?.status || "draft"))}${priorityMeta}</p>
          <p>${esc(rationaleText)}</p>
        </div>`);
      })
      .join("")}
    ${printed("portfolio_posture", "Project funding", projectFundingMarkup(options?.fundingSnapshot ?? null))}`;
  }

  if (enabledSectionKeys.includes("engagement_posture")) {
    bodies.engagement_posture = `
    <p class="muted">${esc(`${stats.cycleTargetedCampaignCount} for the whole plan · ${stats.chapterTargetedCampaignCount} for one chapter`)}</p>
    ${
      publicReviewSummary
        ? `<p>${esc(`Comments: ${publicReviewSummary.readyCommentCount ?? 0} approved and sorted by topic, ${publicReviewSummary.waitingCommentCount ?? 0} waiting for review`)}</p>`
        : '<p class="muted">Comment counts were not included when this document was made.</p>'
    }
    ${publicReviewSummary?.heldCommentCount ? `<p>Staff or private notes excluded: ${esc(String(publicReviewSummary.heldCommentCount))}</p>` : ""}
    ${campaigns.length === 0 ? '<p class="muted">No engagement campaigns are linked to this plan yet.</p>' : ""}
    <ul>
      ${campaigns
        .map(
          (campaign) => `<li><strong>${esc(campaign.title)}</strong> · ${esc(titleizeRtpValue(campaign.status))} · ${esc(
            titleizeRtpValue(campaign.engagement_type)
          )}${campaign.rtp_cycle_chapter_id ? " · for one chapter" : " · for the whole plan"}<br/>${esc(
            campaign.summary?.trim() || "No summary recorded."
          )}</li>`
        )
        .join("")}
    </ul>`;
  }

  if (enabledSectionKeys.includes("adoption_readiness")) {
    bodies.adoption_readiness = `
    <ul class="compact-list">
      ${adoptionRecordChecklist
        .map(
          (item) => `<li><strong>${esc(item.label)}:</strong> ${esc(item.status)}${item.detail ? `<br/><span class="muted">${esc(item.detail)}</span>` : ""}</li>`
        )
        .join("")}
    </ul>`;
  }

  bodies.traffic_modeling = modelingEvidenceMarkup(modelingEvidence, calendar);

  if (enabledSectionKeys.includes("appendix_references")) {
    bodies.appendix_references = `
    <p><strong>Plan last updated:</strong> ${esc(formatRtpExportMoment(cycle.updated_at, calendar))}</p>`;
  }

  return { bodies, stats, printedSections, enabledSectionKeys, composition, documentTitle, calendar };
}

/** The plan's own facts that are blank, named once at the front instead of a "Not set" beside each. */
function planFactsNotRecorded(cycle: RtpExportCycle): string[] {
  const { public_review_open_at: opens, public_review_close_at: closes } = cycle;
  return [
    cycle.summary?.trim() ? "" : "summary",
    cycle.geography_label?.trim() ? "" : "region",
    hasPlanYears(cycle) ? "" : "plan years",
    cycle.adoption_target_date ? "" : "adoption target",
    opens && closes ? "" : opens ? "public review closing date" : closes ? "public review opening date" : "public review dates",
  ].filter(Boolean);
}
const hasPlanYears = (cycle: RtpExportCycle) => typeof cycle.horizon_start_year === "number" && typeof cycle.horizon_end_year === "number";

export function packetHeader(cycle: RtpExportCycle, documentTitle: string) {
  const gaps = planFactsNotRecorded(cycle);
  return `  <header class="hero">
    <span class="eyebrow">Regional transportation plan</span>
    <h1>${esc(documentTitle)}</h1>
    ${documentTitle === cycle.title ? "" : `<p>${esc(cycle.title)}</p>`}
    ${gaps.length ? `<p>${esc(`Not recorded: ${joinList(gaps)}.`)}</p>` : ""}
    <dl class="facts" style="margin: 18px 0 0;">
      <div><dt>Recorded stage</dt><dd>${esc(formatRtpCycleStatusLabel(cycle.status))}</dd></div>
      ${cycle.geography_label?.trim() ? `<div><dt>Region</dt><dd>${esc(cycle.geography_label.trim())}</dd></div>` : ""}
      ${hasPlanYears(cycle) ? `<div><dt>Plan years</dt><dd>${cycle.horizon_start_year}–${cycle.horizon_end_year}</dd></div>` : ""}`;
}

export function buildRtpExportHtml(input: RtpExportHtmlInput, generatedAt = new Date().toISOString()): string {
  const { cycle, chapters, linkedProjects, campaigns } = input;
  const { bodies, stats, printedSections, enabledSectionKeys, composition, documentTitle, calendar } = buildRtpExportParts(input);
  // Like the generation time, this moves with the clock. Keep it outside the plan comparison.
  const review = planReviewNow(cycle, { calendar, campaigns, now: new Date(generatedAt) });
  const reviewLabel = timesInUtc(calendar) ? review.label.replace(/ UTC$/, "") : review.label;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${esc(documentTitle)}</title>
  <style>${REPORT_DOCUMENT_STYLES}
    strong { margin: 0; font-size: inherit; }
    .muted { color: #5f6b76; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr)); gap: 12px; margin: 14px 0; }
    .card { border: 1px solid rgba(19, 34, 43, 0.1); border-radius: 18px; padding: 16px; background: #fffdf8; }
    .grid .card { margin: 0; }
    .card { margin: 0 0 12px; }
    .financial-table-wrap { overflow-x: auto; margin: 14px 0; }
    .financial-table { width: 100%; border-collapse: collapse; font: 14px/1.4 ui-sans-serif, system-ui, sans-serif; font-variant-numeric: lining-nums tabular-nums; }
    .financial-table th, .financial-table td { padding: 8px 6px; border-bottom: 1px solid #d8dee4; text-align: right; vertical-align: top; white-space: nowrap; }
    .financial-table th:first-child, .financial-table td:first-child { min-width: 8.5em; text-align: left; white-space: normal; }
    .financial-table td.words { white-space: normal; overflow-wrap: break-word; }
    .financial-table .period-years { white-space: nowrap; }
    .financial-table th { background: #f4f1ea; }
    ul { padding-left: 20px; }
    .compact-list li { margin-bottom: 10px; }
    .chapter-markdown { line-height: 1.7; margin-top: 8px; }
    .chapter-markdown > *:first-child { margin-top: 0; }
    .chapter-markdown > *:last-child { margin-bottom: 0; }
    .chapter-markdown h1, .chapter-markdown h2, .chapter-markdown h3, .chapter-markdown h4 {
      font-weight: 600; color: #16202a; margin: 1.2em 0 0.5em; letter-spacing: -0.01em;
    }
    .chapter-markdown h1 { font-size: 1.25em; }
    .chapter-markdown h2 { font-size: 1.12em; }
    .chapter-markdown h3 { font-size: 1em; text-transform: uppercase; letter-spacing: 0.04em; color: #3e4a55; }
    .chapter-markdown p { margin: 0.6em 0; }
    .chapter-markdown ul, .chapter-markdown ol { margin: 0.6em 0; padding-left: 1.3em; }
    .chapter-markdown li { margin: 0.25em 0; }
    .chapter-markdown blockquote {
      margin: 1em 0; padding: 0.6em 0.9em;
      border-left: 3px solid #c9d1d9; background: #f4f4f5;
      border-radius: 0 6px 6px 0; color: #34404a;
    }
    .chapter-markdown blockquote > :first-child { margin-top: 0; }
    .chapter-markdown blockquote > :last-child { margin-bottom: 0; }
    .chapter-markdown code {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 0.9em; padding: 0.1em 0.35em; background: #eef0f2; border-radius: 4px;
    }
    .chapter-markdown pre {
      margin: 0.8em 0; padding: 0.75em 1em; background: #eef0f2;
      border-radius: 6px; overflow-x: auto;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 0.9em; line-height: 1.55;
    }
    .chapter-markdown pre code { padding: 0; background: transparent; }
    .chapter-markdown-table-wrap { overflow-x: auto; margin: 0.8em 0; }
    .chapter-markdown-table-wrap table { margin: 0; }
    .chapter-markdown table { width: 100%; border-collapse: collapse; font-size: 0.95em; }
    .chapter-markdown th, .chapter-markdown td {
      overflow-wrap: break-word; padding: 0.45em 0.65em; border-bottom: 1px solid #e2e6ea;
      text-align: left; vertical-align: top;
    }
    .chapter-markdown th { background: #f4f4f5; font-weight: 600; border-bottom-width: 2px; }
    .chapter-markdown a { color: #34404a; text-decoration: underline; text-underline-offset: 2px; }
    .chapter-markdown strong { font-weight: 600; color: #16202a; }
    .chapter-markdown hr { border: 0; border-top: 1px solid #dadfe4; margin: 1.2em 0; }
    /* The funding group can split between figures. Individual cards stay whole. */
    @media print {
      .card, li { break-inside: avoid; }
      .card.chapter, .card.funding { break-inside: auto; }
      .financial-table, .financial-table tbody { font-size: 12px; }
    }
    /* Too narrow for eight columns: each period becomes a labeled block. */
    @media print, (max-width: 1040px) {
      .financial-table-wrap { overflow: visible; }
      .financial-table, .financial-table tbody { display: block; }
      .financial-table thead { display: none; }
      .financial-table tr { display: grid; grid-template-columns: 1fr 1fr; break-inside: avoid; }
      .financial-table td { text-align: left; white-space: normal; overflow-wrap: anywhere; }
      .financial-table td:first-child { grid-column: 1 / -1; font-weight: bold; }
      ${RTP_PERIOD_COLUMNS.map((label, i) => `.financial-table td:nth-child(${i + 2})::before { content: "${label}: "; }`).join("\n")}
    }
  </style>
</head>
<body>
  <main>
${packetHeader(cycle, documentTitle)}
      <div><dt>Review at generation</dt><dd>${esc(reviewLabel)}</dd></div>
      <div><dt>Generated</dt><dd>${esc(formatRtpExportMoment(generatedAt, calendar))}</dd></div>${timesInUtc(calendar) ? `
      <div><dt>All times</dt><dd>UTC</dd></div>` : ""}
    </dl>
  </header>
  ${buildRtpPacketScanSummary({ printedSections, enabledSectionKeys, composition, stats, chapters, linkedProjects, campaigns })}
  ${printedSections
    .map(
      ({ key, title }) => `<section>
    <h2 class="section-title">${esc(title)}</h2>${bodies[key]}
  </section>`
    )
    .join("\n")}
  </main>
</body>
</html>`;
}
