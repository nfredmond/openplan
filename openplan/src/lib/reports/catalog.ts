import { matchDescription, readAwardMatches } from "@/lib/projects/match-coverage";
import { formatEvidenceTimestamp } from "@/lib/grants/evidence-timestamp";
import { planAwardAmounts } from "@/lib/grants/award-currency";
import { readComparableFunding, releasedAtCloseoutAside } from "@/lib/grants/award-handoff";
import { formatWorkspaceRecordTime, isDateOnly, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { type EvidenceChainSummary } from "@/lib/reports/evidence-chain";
import { fitReportTitle } from "@/lib/reports/text-limits";
import { counted } from "@/lib/text/words";
import {
  PACKET_FRESHNESS_DETAIL,
  PACKET_FRESHNESS_LABELS,
  getReportPacketWorkStatus,
  type ReportStatusTone,
} from "@/lib/reports/packet-labels";
import { GAP_LEAVES_OUT, amountsLeftOut, fundingGapText, obligationFacts, type ProjectFundingSnapshot } from "@/lib/projects/funding";
import {
  PROJECT_GEOGRAPHY_SECTION_KEY,
  PROJECT_GEOGRAPHY_SECTION_TITLE,
} from "@/lib/reports/geography-figure";
import {
  PROJECT_SAFETY_SECTION_KEY,
  PROJECT_SAFETY_SECTION_TITLE,
} from "@/lib/reports/safety-evidence-section";
import { formatMoney } from "@/lib/money/format";

export const REPORT_TYPE_OPTIONS = [
  { value: "project_status", label: "Project Status Packet" },
  { value: "analysis_summary", label: "Analysis Summary Packet" },
  { value: "board_packet", label: "Board / Binder Packet" },
] as const;

export const REPORT_STATUS_OPTIONS = [
  { value: "draft", label: "Draft" },
  { value: "generated", label: "Generated" },
  { value: "archived", label: "Archived" },
] as const;

export type ReportType = (typeof REPORT_TYPE_OPTIONS)[number]["value"];
export type ReportStatus = (typeof REPORT_STATUS_OPTIONS)[number]["value"];
export type ReportJurisdictionState = "untracked" | "current" | "changed" | "unavailable" | "not-applicable";

export type ReportPacketFreshness = {
  label: string;
  tone: ReportStatusTone;
  detail: string;
};

export type ReportFreshnessFilter = "all" | "refresh" | "missing" | "current" | "funding";
export type ReportPostureFilter =
  | "all"
  | "evidence-backed"
  | "comparison-backed"
  | "governance-hold"
  | "no-evidence";

export type ReportEvidenceChainDigest = {
  headline: string;
  detail: string;
  blockedGateDetail: string | null;
  hasEvidence: boolean;
};

export type ReportScenarioSpineSummary = {
  assumptionSetCount: number;
  dataPackageCount: number;
  indicatorSnapshotCount: number;
  pendingCount: number;
  latestAssumptionSetUpdatedAt: string | null;
  latestDataPackageUpdatedAt: string | null;
  latestIndicatorSnapshotAt: string | null;
};

export type ReportComparisonSnapshotAggregate = {
  comparisonSnapshotCount: number;
  readyComparisonSnapshotCount: number;
  indicatorDeltaCount: number;
  latestComparisonSnapshotUpdatedAt: string | null;
  sourceContextSnapshotCount?: number;
  exportReadySnapshotCount?: number;
  caveatSnapshotCount?: number;
  firstPairingLabel?: string | null;
};

export type ReportComparisonSnapshotDigest = {
  headline: string;
  detail: string;
};

/** The dollar figures a saved packet snapshot can lack. */
const REPORT_FUNDING_AMOUNT_KEYS = [
  "fundingNeedAmount",
  "localMatchNeedAmount",
  "committedFundingAmount",
  "committedMatchAmount",
  "likelyFundingAmount",
  "totalPotentialFundingAmount",
  "remainingFundingGap",
  "remainingMatchGap",
  "unfundedAfterLikelyAmount",
  "requestedReimbursementAmount",
  "paidReimbursementAmount",
  "outstandingReimbursementAmount",
  "draftReimbursementAmount",
  "uninvoicedAwardAmount",
] as const satisfies readonly (keyof ProjectFundingSnapshot)[];

type ReportFundingAmountKey = (typeof REPORT_FUNDING_AMOUNT_KEYS)[number];

/**
 * A funding snapshot as a report packet saved it, or the live one. A dollar
 * figure the saved packet did not record is null, never 0: a missing gap read
 * as 0 says the project is fully funded. A live ProjectFundingSnapshot is
 * assignable to this type.
 */
export type ReportFundingSnapshot = Omit<ProjectFundingSnapshot, ReportFundingAmountKey> & {
  [K in ReportFundingAmountKey]: number | null;
};

/** The scan handles an unavailable contribution ledger separately from the other
 * funding figures. A missing amount in an older packet still prevents a scan. */
export function isCompleteFundingSnapshot(
  snapshot: ReportFundingSnapshot
): snapshot is ProjectFundingSnapshot {
  // A likely total with no amount behind it is counted in the snapshot, so it is not missing from it.
  const countedApart: readonly ReportFundingAmountKey[] =
    snapshot.pursuedWithoutAmountCount ? ["likelyFundingAmount", "totalPotentialFundingAmount"] : [];
  return REPORT_FUNDING_AMOUNT_KEYS.every((key) => snapshot[key] !== null || countedApart.includes(key)
    || (key === "localMatchNeedAmount" && snapshot.awardMatches !== undefined)
    || (snapshot.recordedMatchRequirement !== undefined && (key === "committedMatchAmount" || key === "remainingMatchGap")));
}

function isPositiveAmount(value: number | null): value is number {
  return value !== null && value > 0;
}

export type ReportFundingDigest = {
  headline: string;
  detail: string;
  timingDetail: string | null;
};

export type RtpPacketAttention = "missing" | "generate" | "reset" | "refresh" | "current";

export function getReportPacketActionLabel(freshnessLabel: string) {
  if (freshnessLabel === "Source evidence unassessed") return "Next action: open this report and review the unassessed source evidence.";
  if (freshnessLabel === "Comparison evidence unassessed") return "Next action: open this report and review the unassessed comparison evidence.";
  switch (getReportPacketWorkStatus(freshnessLabel).key) {
    case "refresh":
      return "Next action: open this report and regenerate the packet.";
    case "generate-first":
      return "Next action: open this report and generate the first packet.";
    case "review-evidence":
      return "Next action: open this report and review the unassessed source evidence.";
    default:
      return "Next action: open this report and run release review on the current packet.";
  }
}

export function getReportPacketPriority(freshnessLabel: string) {
  switch (getReportPacketWorkStatus(freshnessLabel).key) {
    case "generate-first":
      return 0;
    case "refresh":
      return 1;
    case "review-evidence":
      return 2;
    case "release-review":
      return 3;
  }
}

export function getRtpPacketActionButtonLabel(packetAttention: Exclude<RtpPacketAttention, "current">) {
  if (packetAttention === "reset") return "Update with the standard layout";
  return packetAttention === "refresh" ? "Update board packet" : "Make board packet";
}

export function resolveReportPacketSourceUpdatedAt(
  values: Array<string | null | undefined>
): string | null {
  const latest = values
    .filter((value): value is string => Boolean(value))
    .map((value) => ({ value, time: new Date(value).getTime() }))
    .filter((item) => Number.isFinite(item.time))
    .sort((left, right) => right.time - left.time)[0];

  return latest?.value ?? null;
}

export function getReportNavigationHref(reportId: string, freshnessLabel: string) {
  switch (getReportPacketWorkStatus(freshnessLabel).key) {
    case "refresh":
      return `/reports/${reportId}#drift-since-generation`;
    case "generate-first":
      return `/reports/${reportId}#report-controls`;
    default:
      return `/reports/${reportId}#packet-release-review`;
  }
}

export function normalizeReportFreshnessFilter(
  value: string | null | undefined
): ReportFreshnessFilter {
  switch (value) {
    case "refresh":
    case "missing":
    case "current":
    case "funding":
      return value;
    default:
      return "all";
  }
}

/** A packet whose funding was not compared is never current. "funding" finds those packets. */
export function matchesReportFreshnessFilter(
  filter: ReportFreshnessFilter,
  freshnessLabel: string,
  fundingUnchecked: boolean
) {
  switch (filter) {
    case "refresh":
      return freshnessLabel === PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED;
    case "missing":
      return freshnessLabel === PACKET_FRESHNESS_LABELS.NO_PACKET;
    case "current":
      return freshnessLabel === PACKET_FRESHNESS_LABELS.CURRENT && !fundingUnchecked;
    case "funding":
      return fundingUnchecked;
    default:
      return true;
  }
}

export function normalizeReportPostureFilter(
  value: string | null | undefined
): ReportPostureFilter {
  switch (value) {
    case "evidence-backed":
    case "comparison-backed":
    case "governance-hold":
    case "no-evidence":
      return value;
    default:
      return "all";
  }
}

export function matchesReportPostureFilter(
  filter: ReportPostureFilter,
  input: {
    hasEvidenceChain: boolean;
    hasComparisonBacked: boolean;
    hasBlockedGovernance: boolean;
  }
) {
  switch (filter) {
    case "evidence-backed":
      return input.hasEvidenceChain;
    case "comparison-backed":
      return input.hasComparisonBacked;
    case "governance-hold":
      return input.hasBlockedGovernance;
    case "no-evidence":
      return !input.hasEvidenceChain;
    default:
      return true;
  }
}

export type ReportSectionTemplate = {
  sectionKey: string;
  title: string;
  enabled: boolean;
  sortOrder: number;
  configJson?: Record<string, unknown>;
};

export type ReportSectionPresetComparable = {
  sectionKey: string;
  enabled: boolean;
  sortOrder: number;
};

/**
 * Which record a report targets. Exactly one target exists per report
 * (`reports_target_presence`): a project, an RTP cycle, or — for standalone
 * campaigns with no linked project — an engagement campaign. A campaign
 * target takes its report type's sections that apply to a campaign, plus what
 * was heard. RTP cycles carry their own templates.
 */
export type ReportTargetKind = "project" | "rtp_cycle" | "engagement_campaign";
export const RTP_PACKET_PRESET_STAGES = [
  "draft",
  "public_review",
  "adopted",
  "archived",
  "default",
] as const;

export type RtpPacketPresetStage = (typeof RTP_PACKET_PRESET_STAGES)[number];

const SECTION_TEMPLATES: Record<ReportType, ReportSectionTemplate[]> = {
  project_status: [
    {
      sectionKey: "project_overview",
      title: "Project overview",
      enabled: true,
      sortOrder: 0,
    },
    {
      sectionKey: "status_snapshot",
      title: "Current status",
      enabled: true,
      sortOrder: 1,
    },
    // Where the project is, before what it is doing. A status packet is read by
    // someone deciding whether a schedule or a risk matters to them, and that
    // question starts with the place.
    {
      sectionKey: PROJECT_GEOGRAPHY_SECTION_KEY,
      title: PROJECT_GEOGRAPHY_SECTION_TITLE,
      enabled: true,
      sortOrder: 2,
    },
    // The crash evidence attached to this project, straight after where it is.
    // A project named "Safety Study" once produced a packet with no safety
    // content at all, because nothing here ever asked the safety module.
    {
      sectionKey: PROJECT_SAFETY_SECTION_KEY,
      title: PROJECT_SAFETY_SECTION_TITLE,
      enabled: true,
      sortOrder: 3,
    },
    {
      sectionKey: "deliverables",
      title: "Deliverables",
      enabled: true,
      sortOrder: 4,
    },
    {
      sectionKey: "risks_issues",
      title: "Risks and issues",
      enabled: true,
      sortOrder: 5,
    },
    {
      sectionKey: "decisions_meetings",
      title: "Decisions and meetings",
      enabled: true,
      sortOrder: 6,
    },
    {
      sectionKey: "activity_timeline",
      title: "Recent activity timeline",
      enabled: true,
      sortOrder: 7,
    },
    {
      sectionKey: "assumptions_provenance",
      title: "Methods and provenance",
      enabled: true,
      sortOrder: 8,
    },
  ],
  analysis_summary: [
    {
      sectionKey: "project_overview",
      title: "Project overview",
      enabled: true,
      sortOrder: 0,
    },
    // Ahead of the runs, because it is the extent the runs cover. A VMT figure
    // or an accessibility score is a statement about an area, and a reader who
    // meets the number before the area has nothing to hold it against.
    {
      sectionKey: PROJECT_GEOGRAPHY_SECTION_KEY,
      title: PROJECT_GEOGRAPHY_SECTION_TITLE,
      enabled: true,
      sortOrder: 1,
    },
    // The crash evidence attached to this project, straight after where it is.
    // A project named "Safety Study" once produced a packet with no safety
    // content at all, because nothing here ever asked the safety module.
    {
      sectionKey: PROJECT_SAFETY_SECTION_KEY,
      title: PROJECT_SAFETY_SECTION_TITLE,
      enabled: true,
      sortOrder: 2,
    },
    {
      sectionKey: "run_summaries",
      title: "Selected run summaries",
      enabled: true,
      sortOrder: 3,
    },
    { sectionKey: "key_metrics", title: "Key metrics", enabled: true, sortOrder: 4 },
    {
      sectionKey: "artifacts_context",
      title: "Attached map and artifact context",
      enabled: true,
      sortOrder: 5,
    },
    {
      sectionKey: "methods_assumptions",
      title: "Methods and assumptions",
      enabled: true,
      sortOrder: 6,
    },
  ],
  board_packet: [
    { sectionKey: "cover_page", title: "Cover page", enabled: true, sortOrder: 0 },
    {
      sectionKey: "executive_summary",
      title: "Executive summary",
      enabled: true,
      sortOrder: 1,
    },
    // Straight after the executive summary. A board member who has just read
    // what is being asked of them needs to know where it is before they read
    // the records behind it — and this is the packet the whole geography
    // section was opened for.
    {
      sectionKey: PROJECT_GEOGRAPHY_SECTION_KEY,
      title: PROJECT_GEOGRAPHY_SECTION_TITLE,
      enabled: true,
      sortOrder: 2,
    },
    // The crash evidence attached to this project, straight after where it is.
    // A project named "Safety Study" once produced a packet with no safety
    // content at all, because nothing here ever asked the safety module.
    {
      sectionKey: PROJECT_SAFETY_SECTION_KEY,
      title: PROJECT_SAFETY_SECTION_TITLE,
      enabled: true,
      sortOrder: 3,
    },
    {
      sectionKey: "project_records_digest",
      title: "Project records digest",
      enabled: true,
      sortOrder: 4,
    },
    {
      sectionKey: "analysis_summaries",
      title: "Analysis summaries",
      enabled: true,
      sortOrder: 5,
    },
    {
      sectionKey: "appendix_references",
      title: "Appendix and references",
      enabled: true,
      sortOrder: 6,
    },
  ],
};

/** Exported so the section-drift guard can compare it with the exporter's own set. */
export const RTP_SECTION_TEMPLATES: Partial<Record<ReportType, ReportSectionTemplate[]>> = {
  board_packet: [
    { sectionKey: "cycle_overview", title: "Plan overview", enabled: true, sortOrder: 0 },
    { sectionKey: "chapter_digest", title: "Chapters", enabled: true, sortOrder: 1 },
    { sectionKey: "financial_element", title: "Financial element", enabled: true, sortOrder: 2 },
    { sectionKey: "project_lists", title: "Project lists", enabled: true, sortOrder: 3 },
    { sectionKey: "portfolio_posture", title: "Priorities and funding", enabled: true, sortOrder: 4 },
    { sectionKey: "engagement_posture", title: "Public engagement", enabled: true, sortOrder: 5 },
    { sectionKey: "comment_response", title: "Comment-response record", enabled: true, sortOrder: 6 },
    { sectionKey: "adoption_readiness", title: "Adoption status", enabled: true, sortOrder: 7 },
    { sectionKey: "appendix_references", title: "Appendix", enabled: true, sortOrder: 8 },
  ],
};

/**
 * The only report sections that may carry an AI-drafted narrative block, per
 * report type. Deliberately narrow: one prose-shaped section per packet family
 * (the leadership summary or the run digest), never the evidence/provenance
 * sections — those stay purely deterministic. Section keys here MUST exist in
 * SECTION_TEMPLATES for the same report type.
 */
export const AI_NARRATIVE_SECTION_KEYS: Record<ReportType, readonly string[]> = {
  board_packet: ["executive_summary"],
  project_status: ["status_snapshot"],
  analysis_summary: ["run_summaries"],
};

/** Whether a section of a given report type is on the AI-narrative whitelist. */
export function sectionSupportsAiNarrative(
  reportType: string | null | undefined,
  sectionKey: string | null | undefined
): boolean {
  if (!reportType || !sectionKey) return false;
  const keys = AI_NARRATIVE_SECTION_KEYS[reportType as ReportType];
  return Array.isArray(keys) && keys.includes(sectionKey);
}

export function resolveRtpPacketPresetStage(status: string | null | undefined): RtpPacketPresetStage {
  switch (status) {
    case "draft":
    case "public_review":
    case "adopted":
    case "archived":
      return status;
    default:
      return "default";
  }
}

export function buildRtpPacketPresetTemplates(stage: RtpPacketPresetStage): ReportSectionTemplate[] {
  const baseTemplates = RTP_SECTION_TEMPLATES.board_packet ?? [];
  const enabledKeysByStage: Record<RtpPacketPresetStage, string[]> = {
    // The financial element is in EVERY stage: "can this be paid for?" is not a
    // question that only becomes relevant late, and a draft packet that omits
    // it reads as complete while answering nothing about the money.
    draft: ["cycle_overview", "chapter_digest", "financial_element", "project_lists", "portfolio_posture", "adoption_readiness"],
    public_review: [
      "cycle_overview",
      "chapter_digest",
      "financial_element",
      "project_lists",
      "portfolio_posture",
      "engagement_posture",
      "comment_response",
      "adoption_readiness",
      "appendix_references",
    ],
    adopted: [
      "cycle_overview",
      "chapter_digest",
      "financial_element",
      "project_lists",
      "portfolio_posture",
      "engagement_posture",
      // What the public said and what the agency answered belongs in the
      // adopted record, not only in the review-stage packet.
      "comment_response",
      "appendix_references",
    ],
    archived: ["cycle_overview", "chapter_digest", "financial_element", "project_lists", "portfolio_posture", "appendix_references"],
    default: [
      "cycle_overview",
      "chapter_digest",
      "financial_element",
      "project_lists",
      "portfolio_posture",
      "engagement_posture",
      "comment_response",
      "adoption_readiness",
      "appendix_references",
    ],
  };

  return baseTemplates.map((section) => ({
    ...section,
    enabled: enabledKeysByStage[stage].includes(section.sectionKey),
    configJson: {
      ...(section.configJson ?? {}),
      rtpPacketPresetStage: stage,
    },
  }));
}

export function getRtpPacketPresetAlignment(input: {
  cycleStatus: string | null | undefined;
  sections: ReportSectionPresetComparable[];
}) {
  const stage = resolveRtpPacketPresetStage(input.cycleStatus);
  const preset = buildRtpPacketPresetTemplates(stage);
  const comparablePreset = preset.map((section) => ({
    sectionKey: section.sectionKey,
    enabled: section.enabled,
    sortOrder: section.sortOrder,
  }));
  const comparableCurrent = [...input.sections]
    .map((section) => ({
      sectionKey: section.sectionKey,
      enabled: section.enabled,
      sortOrder: section.sortOrder,
    }))
    .sort((left, right) => left.sortOrder - right.sortOrder);

  const aligned =
    comparableCurrent.length === comparablePreset.length &&
    comparableCurrent.every((section, index) => {
      const presetSection = comparablePreset[index];
      return (
        presetSection?.sectionKey === section.sectionKey &&
        presetSection.enabled === section.enabled &&
        presetSection.sortOrder === section.sortOrder
      );
    });

  return {
    presetStage: stage,
    presetLabel: describeRtpPacketPresetStage(stage),
    aligned,
    statusLabel: aligned ? "Standard layout" : "Customized",
    tone: aligned ? ("success" as const) : ("info" as const),
    detail: aligned
      ? `The sections match the ${describeRtpPacketPresetStage(stage).toLowerCase()}.`
      : `The sections differ from the ${describeRtpPacketPresetStage(stage).toLowerCase()}.`,
  };
}

export const RTP_PACKET_NEEDS_SECTION = "Turn on at least one section to make this packet.";

/** Trying again cannot help until a planner turns a section on. */
export const needsRtpPacketSection = (error: unknown) => error instanceof Error && error.message === RTP_PACKET_NEEDS_SECTION;

/**
 * The plan sections a board packet prints, in order. A report that never saved
 * a choice of them prints the whole plan. Null when every one is turned off.
 */
export function rtpPacketSectionKeys(
  sections: ReadonlyArray<{ sectionKey: string; enabled: boolean }>
): string[] | null {
  const whole = (RTP_SECTION_TEMPLATES.board_packet ?? []).map((section) => section.sectionKey);
  const known = sections.filter((section) => whole.includes(section.sectionKey));
  const on = known.filter((section) => section.enabled).map((section) => section.sectionKey);
  if (on.length) return on;
  return known.length || (sections.length && !sections.some((section) => section.enabled)) ? null : whole;
}

export function titleize(value: string | null | undefined): string {
  if (!value) return "Unknown";
  return value
    .replace(/[_-]+/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

/**
 * A regional plan section's name, the same on screen and in the document.
 * A report made before a section was renamed still saved the old name, so the
 * saved one is used only for a section this list does not have.
 */
export function rtpSectionTitle(sectionKey: string, savedTitle?: string | null): string {
  return (
    RTP_SECTION_TEMPLATES.board_packet?.find((template) => template.sectionKey === sectionKey)?.title ??
    (savedTitle?.trim() || titleize(sectionKey))
  );
}

export function formatReportTypeLabel(reportType: string | null | undefined, campaignId?: string | null): string {
  if (campaignId && reportType === "project_status") return "Engagement report";
  if (reportType === "land_use_plan_packet") return "Land Use Plan Packet";
  if (reportType === "land_use_plan_implementation_report") return "Land Use Plan Implementation Report";
  return (
    REPORT_TYPE_OPTIONS.find((option) => option.value === reportType)?.label ??
    titleize(reportType)
  );
}

export function formatReportStatusLabel(status: string | null | undefined): string {
  return (
    REPORT_STATUS_OPTIONS.find((option) => option.value === status)?.label ??
    titleize(status)
  );
}

export function createDefaultReportSections(reportType: ReportType): ReportSectionTemplate[] {
  return SECTION_TEMPLATES[reportType].map((section) => ({
    ...section,
    configJson: section.configJson ?? {},
  }));
}

export function describeRtpPacketPresetStage(stage: RtpPacketPresetStage): string {
  switch (stage) {
    case "draft":
      return "Draft packet preset";
    case "public_review":
      return "Public review packet preset";
    case "adopted":
      return "Adoption packet preset";
    case "archived":
      return "Archive packet preset";
    default:
      return "Standard RTP packet preset";
  }
}

/**
 * Sections that read a project record. A campaign report has no project, so
 * they are left out of its section list and its printed report. The map
 * section is here too: a campaign report cites model runs, which save no map.
 */
export const CAMPAIGN_NOT_APPLICABLE_SECTION_KEYS: ReadonlySet<string> = new Set([
  PROJECT_GEOGRAPHY_SECTION_KEY,
  PROJECT_SAFETY_SECTION_KEY,
  "deliverables",
  "risks_issues",
  "decisions_meetings",
  "project_records_digest",
  "activity_timeline",
  "artifacts_context",
]);

/** The section of a campaign report that prints what people said. */
export const CAMPAIGN_HEARD_SECTION_KEY = "engagement_summary";
export const CAMPAIGN_HEARD_SECTION_TITLE = "What we heard";
export const CAMPAIGN_OVERVIEW_SECTION_TITLE = "Campaign overview";

/** Sections that open a report. What we heard goes straight after them. */
const CAMPAIGN_OPENING_SECTION_KEYS: ReadonlySet<string> = new Set([
  "project_overview",
  "cover_page",
  "status_snapshot",
  "executive_summary",
]);

/**
 * Where "What we heard" goes in a campaign report's section list: after the
 * opening sections, ahead of everything else. Takes the keys in print order.
 */
export function campaignHeardSectionIndex(sectionKeys: readonly string[]): number {
  let index = 0;
  while (index < sectionKeys.length && CAMPAIGN_OPENING_SECTION_KEYS.has(sectionKeys[index])) index += 1;
  return index;
}

/**
 * Whether a campaign report adds "What we heard" to its saved section list. It
 * does when the list has no row for it at all, as a list made before campaigns
 * had their own has none. A row that is there and switched off stays off.
 */
export function campaignReportAddsHeardSection(sections: ReadonlyArray<{ section_key: string }>): boolean {
  return !sections.some((section) => section.section_key === CAMPAIGN_HEARD_SECTION_KEY);
}

/** A report type's sections for a campaign: what applies, plus what we heard. */
function buildCampaignSectionTemplates(reportType: ReportType): ReportSectionTemplate[] {
  const applicable = SECTION_TEMPLATES[reportType]
    .filter((section) => !CAMPAIGN_NOT_APPLICABLE_SECTION_KEYS.has(section.sectionKey))
    .map((section) =>
      section.sectionKey === "project_overview" ? { ...section, title: CAMPAIGN_OVERVIEW_SECTION_TITLE } : section
    );
  const heardAt = campaignHeardSectionIndex(applicable.map((section) => section.sectionKey));
  const heard: ReportSectionTemplate = {
    sectionKey: CAMPAIGN_HEARD_SECTION_KEY,
    title: CAMPAIGN_HEARD_SECTION_TITLE,
    enabled: true,
    sortOrder: heardAt,
  };
  return [...applicable.slice(0, heardAt), heard, ...applicable.slice(heardAt)].map((section, index) => ({
    ...section,
    sortOrder: index,
  }));
}

export function createDefaultTargetedReportSections(
  reportType: ReportType,
  targetKind: ReportTargetKind,
  options?: { rtpCycleStatus?: string | null | undefined }
): ReportSectionTemplate[] {
  const targetTemplates =
    targetKind === "rtp_cycle" && reportType === "board_packet"
      ? buildRtpPacketPresetTemplates(resolveRtpPacketPresetStage(options?.rtpCycleStatus))
      : targetKind === "rtp_cycle"
        ? RTP_SECTION_TEMPLATES[reportType]
        : targetKind === "engagement_campaign"
          ? buildCampaignSectionTemplates(reportType)
          : null;
  const templates = targetTemplates ?? SECTION_TEMPLATES[reportType];
  return templates.map((section) => ({
    ...section,
    configJson: section.configJson ?? {},
  }));
}

export function defaultReportTitle(projectName: string, reportType: ReportType): string {
  const label = formatReportTypeLabel(reportType).replace(/\s+Packet$/i, "").trim();
  return fitReportTitle(projectName, label);
}

export function defaultTargetedReportTitle(targetTitle: string, reportType: ReportType): string {
  const label = formatReportTypeLabel(reportType).replace(/\s+Packet$/i, "").trim();
  return fitReportTitle(targetTitle, label);
}

export function reportStatusTone(
  status: string | null | undefined
): ReportStatusTone {
  if (status === "generated") return "success";
  if (status === "archived") return "warning";
  return "neutral";
}

export function getReportPacketFreshness({
  latestArtifactKind,
  generatedAt,
  updatedAt,
  generationWritebackCurrent,
  jurisdictionState,
}: {
  latestArtifactKind: string | null | undefined;
  generatedAt: string | null | undefined;
  updatedAt: string | null | undefined;
  generationWritebackCurrent?: boolean;
  jurisdictionState?: ReportJurisdictionState;
}): ReportPacketFreshness {
  if (!latestArtifactKind || !generatedAt) {
    return {
      label: PACKET_FRESHNESS_LABELS.NO_PACKET,
      tone: "warning",
      detail: PACKET_FRESHNESS_DETAIL.NO_PACKET,
    };
  }

  const jurisdictionLimitation = jurisdictionState === "unavailable"
    ? "The packet's jurisdiction assessment could not be checked against current inputs. Review the jurisdiction context before handoff."
    : jurisdictionState === "untracked"
      ? "The historical packet did not track a comparable jurisdiction baseline. Review its jurisdiction evidence before handoff; missing history does not establish a source change or unchanged inputs."
      : null;
  const generatedAtMs = new Date(generatedAt).getTime();
  const updatedAtMs = new Date(updatedAt ?? generatedAt).getTime();
  const refreshReasons = [
    jurisdictionState === "changed" ? "Project jurisdiction context or registry inputs changed since this packet was generated. Regenerate it before handoff." : null,
    generationWritebackCurrent === false ? "The report revision does not match a completed generation writeback. Review the changed report or interrupted generation before using this packet." : null,
    Number.isFinite(generatedAtMs) && Number.isFinite(updatedAtMs) && updatedAtMs > generatedAtMs ? PACKET_FRESHNESS_DETAIL.REFRESH_RECOMMENDED : null,
  ].filter((reason): reason is string => Boolean(reason));
  if (refreshReasons.length > 0) {
    return { label: PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED, tone: "warning",
      detail: [...refreshReasons, jurisdictionLimitation].filter(Boolean).join(" ") };
  }
  if (jurisdictionLimitation) {
    return { label: "Source evidence unassessed", tone: "warning", detail: jurisdictionLimitation };
  }

  return {
    label: PACKET_FRESHNESS_LABELS.CURRENT,
    tone: "success",
    detail: PACKET_FRESHNESS_DETAIL.CURRENT,
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  return value as Record<string, unknown>;
}

function asNullableString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function asNullableNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asSourceContext(metadata: Record<string, unknown> | null | undefined) {
  return metadata ? asRecord(metadata.sourceContext) : null;
}

function formatCurrency(value: number | null | undefined): string {
  return formatMoney(value, { precision: "auto", absent: "Unassessed" });
}

function normalizeFundingStatus(
  value: string | null | undefined
): ReportFundingSnapshot["status"] {
  switch (value) {
    case "funded":
    case "partially_funded":
    case "unfunded":
      return value;
    default:
      return "unknown";
  }
}

function normalizeFundingPipelineStatus(
  value: string | null | undefined
): ReportFundingSnapshot["pipelineStatus"] {
  switch (value) {
    case "funded":
    case "likely_covered":
    case "partially_covered":
    case "unfunded":
      return value;
    default:
      return "unknown";
  }
}

function normalizeFundingReimbursementStatus(
  value: string | null | undefined
): ReportFundingSnapshot["reimbursementStatus"] {
  switch (value) {
    case "not_started":
    case "drafting":
    case "in_review":
    case "partially_paid":
    case "paid":
      return value;
    default:
      return "unknown";
  }
}

export function parseStoredEvidenceChainSummary(
  metadata: Record<string, unknown> | null | undefined
): EvidenceChainSummary | null {
  const sourceContext = asSourceContext(metadata);
  const summary = asRecord(sourceContext?.evidenceChainSummary);
  if (!summary) {
    return null;
  }

  return {
    linkedRunCount: asNullableNumber(summary.linkedRunCount) ?? 0,
    scenarioSetLinkCount: asNullableNumber(summary.scenarioSetLinkCount) ?? 0,
    scenarioAssumptionSetCount:
      asNullableNumber(summary.scenarioAssumptionSetCount) ?? 0,
    scenarioDataPackageCount:
      asNullableNumber(summary.scenarioDataPackageCount) ?? 0,
    scenarioIndicatorSnapshotCount:
      asNullableNumber(summary.scenarioIndicatorSnapshotCount) ?? 0,
    scenarioSharedSpinePendingCount:
      asNullableNumber(summary.scenarioSharedSpinePendingCount) ?? 0,
    projectRecordGroupCount: asNullableNumber(summary.projectRecordGroupCount) ?? 0,
    totalProjectRecordCount: asNullableNumber(summary.totalProjectRecordCount) ?? 0,
    engagementLabel: asNullableString(summary.engagementLabel) ?? "Unknown",
    engagementItemCount: asNullableNumber(summary.engagementItemCount) ?? 0,
    engagementReadyForHandoffCount:
      asNullableNumber(summary.engagementReadyForHandoffCount) ?? 0,
    stageGateLabel: asNullableString(summary.stageGateLabel) ?? "Unknown",
    stageGatePassCount: asNullableNumber(summary.stageGatePassCount) ?? 0,
    stageGateHoldCount: asNullableNumber(summary.stageGateHoldCount) ?? 0,
    stageGateBlockedGateLabel: asNullableString(summary.stageGateBlockedGateLabel),
    modelingEvidenceCount: asNullableNumber(summary.modelingEvidenceCount) ?? 0,
    modelingEvidenceClaimLabel: asNullableString(summary.modelingEvidenceClaimLabel) ?? undefined,
    safetyAcquisitionCount: asNullableNumber(summary.safetyAcquisitionCount) ?? 0,
  };
}

export function parseStoredScenarioSpineSummary(
  metadata: Record<string, unknown> | null | undefined
): ReportScenarioSpineSummary | null {
  const sourceContext = asSourceContext(metadata);
  const summary = asRecord(sourceContext?.scenarioSpineSummary);
  if (!summary) {
    return null;
  }

  return {
    assumptionSetCount: asNullableNumber(summary.assumptionSetCount) ?? 0,
    dataPackageCount: asNullableNumber(summary.dataPackageCount) ?? 0,
    indicatorSnapshotCount: asNullableNumber(summary.indicatorSnapshotCount) ?? 0,
    pendingCount: asNullableNumber(summary.pendingCount) ?? 0,
    latestAssumptionSetUpdatedAt: asNullableString(summary.latestAssumptionSetUpdatedAt),
    latestDataPackageUpdatedAt: asNullableString(summary.latestDataPackageUpdatedAt),
    latestIndicatorSnapshotAt: asNullableString(summary.latestIndicatorSnapshotAt),
  };
}

export function parseStoredComparisonSnapshotAggregate(
  metadata: Record<string, unknown> | null | undefined
): ReportComparisonSnapshotAggregate | null {
  const sourceContext = asSourceContext(metadata);
  const scenarioSetLinks = sourceContext?.scenarioSetLinks;
  if (!Array.isArray(scenarioSetLinks)) {
    return null;
  }

  let comparisonSnapshotCount = 0;
  let readyComparisonSnapshotCount = 0;
  let indicatorDeltaCount = 0;
  let sourceContextSnapshotCount = 0;
  let exportReadySnapshotCount = 0;
  let caveatSnapshotCount = 0;
  let firstPairingLabel: string | null = null;
  const updatedAtValues: string[] = [];

  for (const item of scenarioSetLinks) {
    const record = asRecord(item);
    const comparisonSnapshots = record?.comparisonSnapshots;
    if (!Array.isArray(comparisonSnapshots)) {
      continue;
    }

    for (const snapshot of comparisonSnapshots) {
      const snapshotRecord = asRecord(snapshot);
      if (!snapshotRecord) {
        continue;
      }

      comparisonSnapshotCount += 1;
      if (asNullableString(snapshotRecord.status) === "ready") {
        readyComparisonSnapshotCount += 1;
      }
      indicatorDeltaCount += asNullableNumber(snapshotRecord.indicatorDeltaCount) ?? 0;

      const snapshotSourceContext = asRecord(snapshotRecord.sourceContext);
      if (snapshotSourceContext) {
        sourceContextSnapshotCount += 1;

        if (!firstPairingLabel) {
          firstPairingLabel = asNullableString(snapshotSourceContext.pairingLabel);
        }

        if (snapshotSourceContext.exportReady === true) {
          exportReadySnapshotCount += 1;
        }

        const sourceContextCaveats = snapshotSourceContext.caveats;
        if (
          asNullableString(snapshotSourceContext.caveatSummary) ||
          (Array.isArray(sourceContextCaveats) && sourceContextCaveats.length > 0)
        ) {
          caveatSnapshotCount += 1;
        }
      }

      const updatedAt = asNullableString(snapshotRecord.updatedAt);
      if (updatedAt) {
        updatedAtValues.push(updatedAt);
      }
    }
  }

  if (comparisonSnapshotCount === 0) {
    return {
      comparisonSnapshotCount: 0,
      readyComparisonSnapshotCount: 0,
      indicatorDeltaCount: 0,
      latestComparisonSnapshotUpdatedAt: null,
      sourceContextSnapshotCount: 0,
      exportReadySnapshotCount: 0,
      caveatSnapshotCount: 0,
      firstPairingLabel: null,
    };
  }

  const latestComparisonSnapshotUpdatedAt = updatedAtValues.length
    ? updatedAtValues
        .map((value) => ({ value, time: new Date(value).getTime() }))
        .filter((item) => Number.isFinite(item.time))
        .sort((left, right) => right.time - left.time)[0]?.value ?? null
    : null;

  return {
    comparisonSnapshotCount,
    readyComparisonSnapshotCount,
    indicatorDeltaCount,
    latestComparisonSnapshotUpdatedAt,
    sourceContextSnapshotCount,
    exportReadySnapshotCount,
    caveatSnapshotCount,
    firstPairingLabel,
  };
}

export function parseStoredFundingSnapshot(
  metadata: Record<string, unknown> | null | undefined
): ReportFundingSnapshot | null {
  const sourceContext = asSourceContext(metadata);
  const summary = asRecord(sourceContext?.projectFundingSnapshot);
  if (!summary) {
    return null;
  }

  return {
    comparableFunding: readComparableFunding(summary.comparableFunding),
    capturedAt: asNullableString(summary.capturedAt),
    projectUpdatedAt: asNullableString(summary.projectUpdatedAt),
    latestSourceUpdatedAt: asNullableString(summary.latestSourceUpdatedAt),
    fundingNeedAmount: asNullableNumber(summary.fundingNeedAmount),
    localMatchNeedAmount: asNullableNumber(summary.localMatchNeedAmount),
    committedFundingAmount: asNullableNumber(summary.committedFundingAmount),
    ...("recordedMatchRequirement" in summary ? {
      recordedMatchRequirement: asNullableNumber(summary.recordedMatchRequirement),
      awardMatches: readAwardMatches(summary.awardMatches),
      ...("latestFundingRecordAt" in summary ? { latestFundingRecordAt: asNullableString(summary.latestFundingRecordAt) } : {}),
      repeatedMatchCount: asNullableNumber(summary.repeatedMatchCount) ?? undefined,
      latestContributionAt: asNullableString(summary.latestContributionAt),
    } : {}),
    committedMatchAmount: asNullableNumber(summary.committedMatchAmount),
    likelyFundingAmount: asNullableNumber(summary.likelyFundingAmount),
    totalPotentialFundingAmount: asNullableNumber(summary.totalPotentialFundingAmount),
    remainingFundingGap: asNullableNumber(summary.remainingFundingGap),
    remainingMatchGap: asNullableNumber(summary.remainingMatchGap),
    unfundedAfterLikelyAmount: asNullableNumber(summary.unfundedAfterLikelyAmount),
    ...amountsLeftOut({
      pursuedWithoutAmountCount: asNullableNumber(summary.pursuedWithoutAmountCount) ?? 0,
      gapAtMost: summary.gapAtMost === true,
      committedReleasedAmount: asNullableNumber(summary.committedReleasedAmount) ?? 0,
    }),
    ...(summary.matchLeftOut === true ? { matchLeftOut: true } : {}),
    requestedReimbursementAmount: asNullableNumber(summary.requestedReimbursementAmount),
    paidReimbursementAmount: asNullableNumber(summary.paidReimbursementAmount),
    outstandingReimbursementAmount: asNullableNumber(summary.outstandingReimbursementAmount),
    draftReimbursementAmount: asNullableNumber(summary.draftReimbursementAmount),
    uninvoicedAwardAmount: asNullableNumber(summary.uninvoicedAwardAmount),
    nextObligationAt: asNullableString(summary.nextObligationAt),
    ...obligationFacts({
      obligationReviewCount: asNullableNumber(summary.obligationReviewCount) ?? 0,
      obligationMetCount: asNullableNumber(summary.obligationMetCount) ?? 0,
      latestObligationMetOn: asNullableString(summary.latestObligationMetOn),
    }),
    awardRiskCount: asNullableNumber(summary.awardRiskCount) ?? 0,
    awardCount: asNullableNumber(summary.awardCount) ?? 0,
    opportunityCount: asNullableNumber(summary.opportunityCount) ?? 0,
    openOpportunityCount: asNullableNumber(summary.openOpportunityCount) ?? 0,
    pursuedOpportunityCount: asNullableNumber(summary.pursuedOpportunityCount) ?? 0,
    awardedOpportunityCount: asNullableNumber(summary.awardedOpportunityCount) ?? 0,
    closingSoonOpportunityCount: asNullableNumber(summary.closingSoonOpportunityCount) ?? 0,
    reimbursementPacketCount: asNullableNumber(summary.reimbursementPacketCount) ?? 0,
    status: normalizeFundingStatus(asNullableString(summary.status)),
    label: asNullableString(summary.label) ?? "Funding posture unknown",
    reason: asNullableString(summary.reason) ?? "Funding posture was not captured.",
    pipelineStatus: normalizeFundingPipelineStatus(asNullableString(summary.pipelineStatus)),
    pipelineLabel: asNullableString(summary.pipelineLabel) ?? "Funding pipeline unknown",
    pipelineReason: asNullableString(summary.pipelineReason) ?? "Funding pipeline was not captured.",
    reimbursementStatus: normalizeFundingReimbursementStatus(
      asNullableString(summary.reimbursementStatus)
    ),
    reimbursementLabel:
      asNullableString(summary.reimbursementLabel) ?? "Reimbursement posture unknown",
    reimbursementReason:
      asNullableString(summary.reimbursementReason) ?? "Reimbursement posture was not captured.",
    hasTargetNeed: Boolean(summary.hasTargetNeed),
    coverageRatio: asNullableNumber(summary.coverageRatio),
    pipelineCoverageRatio: asNullableNumber(summary.pipelineCoverageRatio),
    grossClaimedAmount: asNullableNumber(summary.grossClaimedAmount),
    overClaimedAmount: asNullableNumber(summary.overClaimedAmount),
    retentionHeld: asNullableNumber(summary.retentionHeld),
    releasedAmount: asNullableNumber(summary.releasedAmount),
    financiallyClosed: summary.financiallyClosed === true,
    closureUnassessed: summary.closureUnassessed === true,
    hasReleasedBalance: summary.hasReleasedBalance === true,
    reimbursementCoverageRatio: asNullableNumber(summary.reimbursementCoverageRatio),
    paidReimbursementCoverageRatio: asNullableNumber(summary.paidReimbursementCoverageRatio),
  };
}

export function describeEvidenceChainSummary(
  summary: EvidenceChainSummary | null | undefined
): ReportEvidenceChainDigest | null {
  if (!summary) {
    return null;
  }

  // An empty count says nothing a planner can use, so only counts above zero print.
  const some = (count: number, one: string) => (count > 0 ? counted(count, one) : null);
  const line = (parts: Array<string | null>) => parts.filter(Boolean).join(" · ");
  const hasScenarioSpinePendingCount = typeof summary.scenarioSharedSpinePendingCount === "number";
  const hasScenarioSpineCounts =
    typeof summary.scenarioAssumptionSetCount === "number" &&
    typeof summary.scenarioDataPackageCount === "number" &&
    typeof summary.scenarioIndicatorSnapshotCount === "number";
  const scenarioSpineLabel = hasScenarioSpinePendingCount && summary.scenarioSharedSpinePendingCount > 0
    ? "Scenario details not available yet"
    : hasScenarioSpineCounts
      ? line([
          some(summary.scenarioAssumptionSetCount, "assumption set"),
          some(summary.scenarioDataPackageCount, "data package"),
          some(summary.scenarioIndicatorSnapshotCount, "indicator snapshot"),
        ])
      : null;
  const modelingEvidenceLabel =
    typeof summary.modelingEvidenceCount === "number" && summary.modelingEvidenceCount > 0
      ? `${counted(summary.modelingEvidenceCount, "modeling result")} · ${summary.modelingEvidenceClaimLabel ?? "No claim decision"}`
      : null;
  const safetyEvidenceLabel = (summary.safetyAcquisitionCount ?? 0) > 0
    ? `${summary.safetyAcquisitionCount} crash acquisition${summary.safetyAcquisitionCount === 1 ? "" : "s"}`
    : null;
  const hasEvidence =
    summary.linkedRunCount > 0 ||
    summary.scenarioSetLinkCount > 0 ||
    summary.totalProjectRecordCount > 0 ||
    summary.engagementItemCount > 0 ||
    summary.stageGatePassCount > 0 ||
    summary.stageGateHoldCount > 0 ||
    (summary.modelingEvidenceCount ?? 0) > 0 ||
    (summary.safetyAcquisitionCount ?? 0) > 0;

  return {
    headline:
      line([
        some(summary.linkedRunCount, "linked run"),
        some(summary.scenarioSetLinkCount, "scenario set"),
        some(summary.totalProjectRecordCount, "project record"),
      ]) || "No runs, scenarios or project records",
    detail: line([
      scenarioSpineLabel,
      modelingEvidenceLabel,
      safetyEvidenceLabel,
      summary.engagementLabel === "Not linked" ? "No engagement linked" : `Engagement ${summary.engagementLabel.toLowerCase()}`,
      summary.engagementItemCount > 0
        ? `${summary.engagementReadyForHandoffCount} of ${counted(summary.engagementItemCount, "comment")} ready to use`
        : null,
      summary.stageGateHoldCount > 0
        ? `${counted(summary.stageGateHoldCount, "review step")} on hold`
        : `Review ${summary.stageGateLabel.toLowerCase()}`,
    ]),
    blockedGateDetail: summary.stageGateBlockedGateLabel
      ? `Blocked gate: ${summary.stageGateBlockedGateLabel}`
      : null,
    hasEvidence,
  };
}

export function describeComparisonSnapshotAggregate(
  summary: ReportComparisonSnapshotAggregate | null | undefined,
  calendar?: WorkspaceCalendar | null
): ReportComparisonSnapshotDigest | null {
  if (!summary || summary.comparisonSnapshotCount <= 0) {
    return null;
  }

  const comparisonLabel = `${summary.comparisonSnapshotCount} saved comparison${summary.comparisonSnapshotCount === 1 ? "" : "s"}`;
  const readyLabel = `${summary.readyComparisonSnapshotCount} ready`;
  const deltaLabel = `${summary.indicatorDeltaCount} indicator delta${summary.indicatorDeltaCount === 1 ? "" : "s"}`;
  const updatedLabel = summary.latestComparisonSnapshotUpdatedAt
    ? `Latest comparison updated ${formatDateTime(summary.latestComparisonSnapshotUpdatedAt, calendar)}`
    : "Latest comparison timing unavailable";
  const sourceContextSnapshotCount = summary.sourceContextSnapshotCount ?? 0;
  const exportReadySnapshotCount = summary.exportReadySnapshotCount ?? 0;
  const caveatSnapshotCount = summary.caveatSnapshotCount ?? 0;
  const sourceContextLabel = sourceContextSnapshotCount > 0
    ? `${sourceContextSnapshotCount} source-context summar${sourceContextSnapshotCount === 1 ? "y" : "ies"}`
    : null;
  const exportReadyLabel = exportReadySnapshotCount > 0
    ? `${exportReadySnapshotCount} export-ready`
    : null;
  const caveatLabel = caveatSnapshotCount > 0
    ? `${caveatSnapshotCount} caveat-backed`
    : null;
  const pairingLabel = summary.firstPairingLabel
    ? `Lead pairing: ${summary.firstPairingLabel}`
    : null;

  return {
    headline: `${comparisonLabel} · ${readyLabel}`,
    detail: [
      deltaLabel,
      sourceContextLabel,
      exportReadyLabel,
      caveatLabel,
      pairingLabel,
      "Operator-review provenance only",
      updatedLabel,
    ]
      .filter((value): value is string => Boolean(value))
      .join(" · "),
  };
}

export function describeFundingSnapshot(
  summary: ReportFundingSnapshot | null | undefined,
  calendar?: WorkspaceCalendar | null
): ReportFundingDigest | null {
  if (!summary) {
    return null;
  }

  if (summary.comparableFunding) return {headline:"Award limits recorded. Coverage unknown",detail:planAwardAmounts(summary.comparableFunding),timingDetail:summary.latestSourceUpdatedAt ? `Funding sources current through ${formatDateTime(summary.latestSourceUpdatedAt, calendar)}.` : null};

  const headlineParts = [
    summary.awardCount > 0 ? `${summary.awardCount} award${summary.awardCount === 1 ? "" : "s"}` : null,
    isPositiveAmount(summary.committedFundingAmount) || summary.committedReleasedAmount
      ? `${formatCurrency(summary.committedFundingAmount)} committed${releasedAtCloseoutAside(summary)}`
      : null,
    isPositiveAmount(summary.unfundedAfterLikelyAmount)
      ? `${fundingGapText(formatCurrency(summary.unfundedAfterLikelyAmount), summary)} uncovered, ${GAP_LEAVES_OUT}`
      : isPositiveAmount(summary.remainingFundingGap)
        ? `${formatCurrency(summary.remainingFundingGap)} current gap, ${GAP_LEAVES_OUT}`
        : !summary.hasTargetNeed
          ? null
          : summary.unfundedAfterLikelyAmount !== null || summary.remainingFundingGap !== null
            ? "Gap covered in current pipeline"
            : "Funding gap unknown",
  ].filter((value): value is string => Boolean(value));

  const detailParts = [
    summary.awardCount || summary.localMatchNeedAmount !== null ? matchDescription(summary) : null,
    summary.label === "Funding posture unknown" ? "Funding unknown" : summary.label,
    summary.pipelineLabel === "Funding pipeline unknown" ? "Expected funding unknown" : summary.pipelineLabel,
    summary.reimbursementLabel === "Reimbursement posture unknown" ? "Reimbursements unknown" : summary.reimbursementLabel,
    summary.pursuedOpportunityCount > 0
      ? `${summary.pursuedOpportunityCount} pursued opportunit${summary.pursuedOpportunityCount === 1 ? "y" : "ies"}`
      : null,
    summary.closingSoonOpportunityCount > 0
      ? `${summary.closingSoonOpportunityCount} closing soon`
      : null,
    summary.awardRiskCount > 0
      ? `${summary.awardRiskCount} award risk flag${summary.awardRiskCount === 1 ? "" : "s"}`
      : null,
  ].filter((value): value is string => Boolean(value));

  const timingDetail = summary.latestSourceUpdatedAt
    ? `Funding snapshot reflects source records through ${formatDateTime(summary.latestSourceUpdatedAt, calendar)}.`
    : null;

  return {
    headline:
      headlineParts.join(" · ") ||
      `${summary.opportunityCount} funding opportunit${summary.opportunityCount === 1 ? "y" : "ies"} logged`,
    detail: detailParts.join(" · ") || summary.reason,
    timingDetail,
  };
}

/**
 * Rows arrive newest first. An undated meeting counts but cannot be called the
 * latest. `total` is the exact count when the rows are only the first few.
 */
export function buildProjectRecordEntry<T extends { title: string | null }>(
  items: readonly T[],
  getAt: (item: T) => string | null,
  total?: number | null
) {
  const latest = items[0];
  const latestAt = latest ? getAt(latest) : null;
  return { count: total ?? items.length, latestTitle: latestAt ? latest.title : null, latestAt };
}

/** A saved time on the workspace calendar, or in UTC for a caller that has none. Stored fact hashes keep their original UTC text. */
export function formatDateTime(value: string | null | undefined, calendar?: WorkspaceCalendar | null): string {
  if (!value) return "Unknown";
  return calendar === undefined ? formatEvidenceTimestamp(value) : formatWorkspaceRecordTime(value, calendar);
}

export function formatFactDateTime(value: string | null | undefined): string {
  if (!value) return "Unknown";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  if (isDateOnly(value)) {
    return parsed.toISOString().startsWith(value.trim())
      ? parsed.toLocaleDateString("en-US", { timeZone: "UTC" })
      : value;
  }
  return parsed.toLocaleString("en-US", { timeZone: "UTC" });
}
