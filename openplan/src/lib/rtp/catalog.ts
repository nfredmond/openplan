import { getPublicPortalState, type PublicPortalCampaignLike } from "@/lib/engagement/public-portal";
import { getReportPacketWorkStatus, type ReportStatusTone } from "@/lib/reports/packet-labels";
import { isSettledPlanStatus, publicReviewWindowState } from "./public-review-window";
import {
  calendarDayOf,
  formatRecordedMoment,
  formatWorkspaceTime,
  UTC_TIME_ZONE,
  type WorkspaceCalendar,
} from "@/lib/time/workspace-calendar";

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

export const RTP_CYCLE_STATUS_OPTIONS = [
  { value: "draft", label: "Draft" },
  { value: "public_review", label: "Public Review" },
  { value: "adopted", label: "Adopted" },
  { value: "archived", label: "Archived" },
] as const;

export type RtpCycleStatus = (typeof RTP_CYCLE_STATUS_OPTIONS)[number]["value"];

export const RTP_PORTFOLIO_ROLE_OPTIONS = [
  { value: "candidate", label: "Candidate" },
  { value: "constrained", label: "Constrained" },
  { value: "illustrative", label: "Illustrative" },
] as const;

export type RtpPortfolioRole = (typeof RTP_PORTFOLIO_ROLE_OPTIONS)[number]["value"];

export const RTP_CHAPTER_STATUS_OPTIONS = [
  { value: "not_started", label: "Not Started" },
  { value: "in_progress", label: "In Progress" },
  { value: "ready_for_review", label: "Ready for Review" },
  { value: "complete", label: "Complete" },
] as const;

export type RtpChapterStatus = (typeof RTP_CHAPTER_STATUS_OPTIONS)[number]["value"];

export type RtpChapterTemplate = {
  chapterKey: string;
  title: string;
  sectionType: "policy" | "action" | "financial" | "engagement" | "performance" | "resilience" | "compliance";
  sortOrder: number;
  required: boolean;
  guidance: string;
};

export const RTP_CHAPTER_TEMPLATES: RtpChapterTemplate[] = [
  {
    chapterKey: "vision_goals_policy",
    title: "Vision, goals, and policy framework",
    sectionType: "policy",
    sortOrder: 10,
    required: true,
    guidance: "Capture the policy element, goals, objectives, and performance direction that explain why the RTP exists.",
  },
  {
    chapterKey: "action_element",
    title: "Action element and implementation approach",
    sectionType: "action",
    sortOrder: 20,
    required: true,
    guidance: "Describe implementation actions, delivery posture, partners, and how the RTP translates into near- and mid-term work.",
  },
  {
    chapterKey: "financial_element",
    title: "Financial element and fiscal constraint",
    sectionType: "financial",
    sortOrder: 30,
    required: true,
    guidance: "Track revenue assumptions, year-of-expenditure logic, fiscal constraint, and the bridge between constrained and illustrative programs.",
  },
  {
    chapterKey: "project_portfolio",
    title: "Project portfolio and prioritization",
    sectionType: "performance",
    sortOrder: 40,
    required: true,
    guidance: "Summarize constrained, illustrative, and candidate projects with prioritization logic tied back to adopted goals.",
  },
  {
    chapterKey: "consultation_engagement",
    title: "Consultation, tribal coordination, and public engagement",
    sectionType: "engagement",
    sortOrder: 50,
    required: true,
    guidance: "Record public involvement, interagency consultation, and tribal coordination as a first-class RTP output.",
  },
  {
    chapterKey: "safety_resilience",
    title: "Safety, resilience, and emergency preparedness",
    sectionType: "resilience",
    sortOrder: 60,
    required: true,
    guidance: "Cover transportation safety, emergency preparedness, and rural resilience posture required for the RTP narrative.",
  },
  {
    chapterKey: "adoption_compliance_appendix",
    title: "Adoption package and compliance appendix",
    sectionType: "compliance",
    sortOrder: 70,
    required: true,
    guidance: "Assemble checklist, resolutions, comment-response materials, and board-ready compliance artifacts.",
  },
];

export type RtpCycleReadinessCheck = {
  key: "geography" | "horizon" | "adoption_target" | "public_review_window";
  label: string;
  ready: boolean;
  detail: string;
};

export type RtpCycleReadinessSummary = {
  label: string;
  reason: string;
  tone: "success" | "warning" | "neutral";
  ready: boolean;
  readyCheckCount: number;
  totalCheckCount: number;
  missingCheckLabels: string[];
  nextSteps: string[];
  checks: RtpCycleReadinessCheck[];
};

export type RtpCycleWorkflowSummary = {
  label: string;
  /** The plan's stage alone. Saved packets are compared by it, so a passing date is never a change to the plan. */
  stageLabel: string;
  detail: string;
  tone: "success" | "warning" | "neutral" | "info";
  actionItems: string[];
};

export type RtpPublicReviewSummary = {
  /** Present only on a current assessment of an expired review. */
  closed?: boolean;
  label: string;
  detail: string;
  tone: "success" | "warning" | "neutral" | "info";
  actionItems: string[];
};

export type RtpAdoptionRecordProofCheck = {
  key: "adoption_target" | "public_review_window" | "required_chapters" | "board_packet_artifact";
  label: string;
  ready: boolean;
  detail: string;
};

export type RtpAdoptionRecordProofSummary = {
  label: string;
  detail: string;
  tone: "success" | "warning" | "neutral" | "info";
  ready: boolean;
  readyCheckCount: number;
  totalCheckCount: number;
  checks: RtpAdoptionRecordProofCheck[];
  actionItems: string[];
};

/**
 * WHERE AN RTP PACKET STANDS IN RELEASE REVIEW, as a value code rather than as
 * a sentence.
 *
 * WHY THIS EXISTS. Eight places across the dashboard, the reports catalog page
 * and the assistant's quick links decided what to do next by comparing this
 * summary's `label` to an English string — `label !== "Release review ready"`,
 * `label === "Review loop still open"`, `label === "Comment basis still
 * forming"`. Those labels are USER-FACING COPY. Rewording "Review loop still
 * open" to something a planner reads more easily would have silently changed
 * the dashboard's next-command, the reports queue's membership and the
 * assistant's offered workflow for every workspace at once, with nothing
 * failing and nothing to notice — copy edits are exactly the change nobody
 * expects to have behaviour attached.
 *
 * The field is REQUIRED and the union is closed, so a new branch of
 * `buildRtpReleaseReviewSummary` fails the build until it says which state it
 * is, and a comparison against a state that does not exist fails the build too.
 * Neither is true of a string.
 */
export type RtpReleaseReviewState =
  /** No packet artifact has been generated yet, so release review has not begun. */
  | "packet-not-generated"
  /** A packet exists but is behind the current source state and must be refreshed. */
  | "packet-stale"
  /** The stored review alone cannot establish whether the underlying evidence is current. */
  | "packet-unassessed"
  /**
   * The packet is current and release review can proceed.
   *
   * Deliberately covers BOTH the branch where an approved comment basis was
   * carried into the packet AND the branch where the packet is current and no
   * public-review summary is stored at all. That is what the string comparison
   * did — the second branch borrows its label verbatim from the packet work
   * status — so preserving it keeps this change a refactor rather than a silent
   * re-verdict on existing packets.
   */
  | "ready"
  /** Public review is live and moderation has not closed; release review is in progress. */
  | "review-loop-open"
  /** The packet is current but approved comments have not been carried into it yet. */
  | "comment-basis-forming"
  /**
   * The stored public-review summary carried a label this module does not
   * classify, so its wording is passed through untouched. Not "ready": an
   * unrecognised state is not a cleared one.
   */
  | "public-review-unclassified";

export type RtpReleaseReviewSummary = {
  /**
   * What a planner reads. Free to be reworded — nothing branches on it. Branch
   * on `state`.
   */
  label: string;
  detail: string;
  tone: ReportStatusTone;
  nextActionLabel: string;
  /** The machine-readable discriminant every caller compares. See above. */
  state: RtpReleaseReviewState;
};

/** Labels saved in packets generated before December 28, 2026, in the words used now. */
const RENAMED_SAVED_LABELS: Readonly<Record<string, string>> = {
  "Foundation ready": "Setup complete",
  "Adopted cycle": "Adopted",
  "Ready for build-out": "Ready to start",
  "Comment-response foundation ready": "Approved comments ready",
  "Public review foundation ready": "Public review set up",
  "Needs review foundation": "Public review not set up",
  "Review foundation in progress": "Public review partly set up",
};

/** A saved label in today's words, so a rename is never reported as a change to the plan. */
export function currentRtpSavedLabel(label: string | null): string | null {
  return label === null ? null : RENAMED_SAVED_LABELS[label] ?? label;
}

export function parseStoredRtpPublicReviewSummary(
  metadata: Record<string, unknown> | null | undefined
): RtpPublicReviewSummary | null {
  const sourceContext = asRecord(metadata?.sourceContext);
  const summary = asRecord(sourceContext?.publicReviewSummary);
  if (!summary) {
    return null;
  }

  const label = currentRtpSavedLabel(asString(summary.label));
  const detail = asString(summary.detail);
  if (!label || !detail) {
    return null;
  }

  const tone = asString(summary.tone);
  // Packets saved under this older label carry a first step that ignores the plan's own stage.
  const actionItems = Array.isArray(summary.actionItems) && summary.label !== "Public review foundation ready"
    ? summary.actionItems.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    : [];

  return {
    label,
    detail,
    tone:
      tone === "success" || tone === "warning" || tone === "info" || tone === "neutral"
        ? tone
        : "neutral",
    actionItems,
  };
}

export function titleizeRtpValue(value: string | null | undefined): string {
  if (!value) return "Unknown";

  return value
    .replace(/[_-]+/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

export function formatRtpCycleStatusLabel(value: string | null | undefined): string {
  return RTP_CYCLE_STATUS_OPTIONS.find((option) => option.value === value)?.label ?? titleizeRtpValue(value);
}

/** A saved stage alone cannot tell staff whether comments are open. */
export function recordedPlanStage(value: string | null | undefined): string {
  return value === "public_review" ? "Recorded stage: Public review" : formatRtpCycleStatusLabel(value);
}

/** Order both printed and spreadsheet lists by year, with unassigned projects last. */
export function projectListPeriodOrder<T extends { id: string; startYear: number; endYear: number }>(bands: readonly T[]) {
  return new Map([...bands]
    .sort((a, b) => a.startYear - b.startYear || a.endYear - b.endYear)
    .map((band, index) => [band.id, { band, index }]));
}

export function projectListRoleRank(role: string) {
  const order = ["constrained", "illustrative", "candidate"];
  const index = order.indexOf(role);
  return index < 0 ? order.length : index;
}

export function formatRtpPortfolioRoleLabel(value: string | null | undefined): string {
  return RTP_PORTFOLIO_ROLE_OPTIONS.find((option) => option.value === value)?.label ?? titleizeRtpValue(value);
}

/**
 * How many projects a plan links, and how many hold each role:
 * "9 linked: 6 constrained, 2 illustrative, 1 candidate". Every role that is
 * present is named, so the parts always add up to the total.
 */
export function summarizeRtpPortfolioRoles(roles: ReadonlyArray<string | null | undefined>): string {
  if (roles.length === 0) return "None linked";
  const counts = new Map<string, number>([["constrained", 0], ["illustrative", 0], ["candidate", 0]]);
  for (const role of roles) {
    const name = role?.trim() || "no role";
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const parts = [...counts]
    .filter(([, count]) => count > 0)
    .map(([name, count]) => `${count} ${name === "no role" ? name : formatRtpPortfolioRoleLabel(name).toLowerCase()}`);
  return `${roles.length} linked: ${parts.join(", ")}`;
}

export function formatRtpChapterStatusLabel(value: string | null | undefined): string {
  return RTP_CHAPTER_STATUS_OPTIONS.find((option) => option.value === value)?.label ?? titleizeRtpValue(value);
}

/**
 * A plan date such as the adoption target: "October 1, 2026". It is a calendar
 * day with no time, so no zone may move it.
 */
export function formatRtpDate(value: string | null | undefined): string {
  if (!value) return "Not set";
  return formatRecordedMoment(calendarDayOf(value, UTC_TIME_ZONE), UTC_TIME_ZONE) ?? value;
}

/**
 * When public review opens and closes, on the workspace's clock: "May 1, 2026,
 * 8:00 AM MDT to Jun 15, 2026, 11:59 PM MDT". A note on why both are in UTC is said once.
 * Both ends are instants, so the zone decides which day each one is.
 */
export function formatRtpReviewWindow(
  openAt: string | null | undefined,
  closeAt: string | null | undefined,
  /** Null when the workspace calendar could not be read. */
  calendar: WorkspaceCalendar | null,
  /** How each end is written. A file that must stand alone passes `formatWorkspaceRecordTime`. */
  formatTime: typeof formatWorkspaceTime = formatWorkspaceTime
): string {
  if (!openAt || !closeAt) return "Not set";
  const open = formatTime(openAt, calendar);
  const close = formatTime(closeAt, calendar);
  const note = /\s\([^()]*\)$/.exec(close)?.[0];
  return `${note && open.endsWith(note) ? open.slice(0, -note.length) : open} to ${close}`;
}

export function rtpCycleStatusTone(status: string | null | undefined): "info" | "success" | "warning" | "danger" | "neutral" {
  if (status === "adopted") return "success";
  if (status === "public_review") return "info";
  if (status === "archived") return "warning";
  if (status === "draft") return "neutral";
  return "neutral";
}

export function rtpPortfolioRoleTone(role: string | null | undefined): "info" | "success" | "warning" | "danger" | "neutral" {
  if (role === "constrained") return "success";
  if (role === "illustrative") return "warning";
  if (role === "candidate") return "neutral";
  return "neutral";
}

export function rtpChapterStatusTone(status: string | null | undefined): "info" | "success" | "warning" | "danger" | "neutral" {
  if (status === "complete") return "success";
  if (status === "ready_for_review") return "info";
  if (status === "in_progress") return "warning";
  if (status === "not_started") return "neutral";
  return "neutral";
}

export function buildRtpCycleReadiness({
  geographyLabel,
  horizonStartYear,
  horizonEndYear,
  adoptionTargetDate,
  publicReviewOpenAt,
  publicReviewCloseAt,
}: {
  geographyLabel: string | null | undefined;
  horizonStartYear: number | null | undefined;
  horizonEndYear: number | null | undefined;
  adoptionTargetDate: string | null | undefined;
  publicReviewOpenAt: string | null | undefined;
  publicReviewCloseAt: string | null | undefined;
}): RtpCycleReadinessSummary {
  const hasReviewWindow = Boolean(publicReviewOpenAt && publicReviewCloseAt);
  const checks: RtpCycleReadinessCheck[] = [
    {
      key: "geography",
      label: "Geography label",
      ready: Boolean(geographyLabel?.trim()),
      detail: geographyLabel?.trim() ? geographyLabel.trim() : "Add the area this plan covers.",
    },
    {
      key: "horizon",
      label: "Horizon years",
      ready: typeof horizonStartYear === "number" && typeof horizonEndYear === "number",
      detail:
        typeof horizonStartYear === "number" && typeof horizonEndYear === "number"
          ? `${horizonStartYear}–${horizonEndYear}`
          : "Add the first and last year of the plan.",
    },
    {
      key: "adoption_target",
      label: "Adoption target",
      ready: Boolean(adoptionTargetDate),
      detail: adoptionTargetDate ? formatRtpDate(adoptionTargetDate) : "Add a target board adoption date.",
    },
    {
      key: "public_review_window",
      label: "Public review window",
      ready: hasReviewWindow,
      detail: hasReviewWindow
        ? formatRtpReviewWindow(publicReviewOpenAt, publicReviewCloseAt, null)
        : "Add the dates public review opens and closes.",
    },
  ];

  const readyCheckCount = checks.filter((check) => check.ready).length;
  const missingChecks = checks.filter((check) => !check.ready);

  if (missingChecks.length === 0) {
    return {
      label: "Setup complete",
      reason: "The plan area, years and dates are set.",
      tone: "success",
      ready: true,
      readyCheckCount,
      totalCheckCount: checks.length,
      missingCheckLabels: [],
      nextSteps: [],
      checks,
    };
  }

  return {
    label: readyCheckCount >= 2 ? "In progress" : "Needs setup",
    reason: missingChecks[0]?.detail ?? "Add the plan area, years and dates.",
    tone: readyCheckCount === 0 ? "neutral" : "warning",
    ready: false,
    readyCheckCount,
    totalCheckCount: checks.length,
    missingCheckLabels: missingChecks.map((check) => check.label),
    nextSteps: missingChecks.map((check) => check.detail),
    checks,
  };
}

export function buildRtpAdoptionRecordProofSummary({
  status,
  adoptionTargetDate,
  publicReviewOpenAt,
  publicReviewCloseAt,
  requiredChapterCount,
  requiredChaptersReadyForReviewCount,
  requiredChaptersCompleteCount,
  packetRecordCount,
  generatedPacketCount,
  calendar,
}: {
  status: string | null | undefined;
  adoptionTargetDate: string | null | undefined;
  publicReviewOpenAt: string | null | undefined;
  publicReviewCloseAt: string | null | undefined;
  /** The clock for the review window. Null when it could not be read. */
  calendar: WorkspaceCalendar | null;
  requiredChapterCount: number;
  requiredChaptersReadyForReviewCount: number;
  requiredChaptersCompleteCount: number;
  packetRecordCount: number;
  generatedPacketCount: number;
}): RtpAdoptionRecordProofSummary {
  const hasReviewWindow = Boolean(publicReviewOpenAt && publicReviewCloseAt);
  const readyChapterCount = requiredChaptersReadyForReviewCount + requiredChaptersCompleteCount;
  const requiredChaptersReady = requiredChapterCount > 0 && readyChapterCount >= requiredChapterCount;
  const hasGeneratedPacket = generatedPacketCount > 0;
  const checks: RtpAdoptionRecordProofCheck[] = [
    {
      key: "adoption_target",
      label: "Adoption target",
      ready: Boolean(adoptionTargetDate),
      detail: adoptionTargetDate
        ? `Target board date recorded as ${formatRtpDate(adoptionTargetDate)}.`
        : "Enter the target adoption date.",
    },
    {
      key: "public_review_window",
      label: "Public review window",
      ready: hasReviewWindow,
      detail: hasReviewWindow
        ? `Review window recorded: ${formatRtpReviewWindow(publicReviewOpenAt, publicReviewCloseAt, calendar)}.`
        : "Enter both public review dates.",
    },
    {
      key: "required_chapters",
      label: "Required chapters",
      ready: requiredChaptersReady,
      detail: requiredChapterCount > 0
        ? `${readyChapterCount} of ${requiredChapterCount} required chapters are complete or ready for review.`
        : "Add the required chapters.",
    },
    {
      key: "board_packet_artifact",
      label: "Board packet",
      ready: hasGeneratedPacket,
      detail: hasGeneratedPacket
        ? `${generatedPacketCount} of ${packetRecordCount} generated.`
        : packetRecordCount > 0 ? "Generate the board packet." : "Create a board packet.",
    },
  ];

  const readyCheckCount = checks.filter((check) => check.ready).length;
  const missingChecks = checks.filter((check) => !check.ready);

  if (missingChecks.length === 0) {
    const review = "Staff must verify notices, resolutions, responses to comments and the final packet before sharing.";
    return {
      label: "Ready for staff review",
      detail: review,
      tone: "success",
      ready: true,
      readyCheckCount,
      totalCheckCount: checks.length,
      checks,
      actionItems: [review],
    };
  }

  return {
    label: status === "adopted" ? "Adoption record incomplete" : "Incomplete",
    detail: "Agency staff must verify compliance.",
    tone: readyCheckCount === 0 && status !== "adopted" ? "neutral" : "warning",
    ready: false,
    readyCheckCount,
    totalCheckCount: checks.length,
    checks,
    actionItems: missingChecks.map((check) => check.detail),
  };
}

/**
 * Where the plan's public review stands now, and the campaign task that follows.
 * The plan list, the Comments tab, the packet and the drafting facts all ask here.
 *
 * The review dates and a campaign that takes comments are separate facts, so the
 * plan's stage alone never says review is open.
 */
export function planReviewNow(plan: {
  status?: string | null;
  public_review_open_at?: string | null;
  public_review_close_at?: string | null;
}, { calendar, campaigns, now = new Date() }: {
  calendar: WorkspaceCalendar | null;
  /** Every campaign on the plan with the columns that decide whether it takes comments. Null when they were not read. */
  campaigns: readonly PublicPortalCampaignLike[] | null;
  now?: Date;
}): RtpPublicReviewSummary {
  const { status, public_review_open_at: openAt, public_review_close_at: closeAt } = plan;
  const window = publicReviewWindowState({ openAt, closeAt, now });
  const summary = (label: string, detail: string, tone: RtpPublicReviewSummary["tone"], task?: string | null) =>
    ({ label, detail, tone, actionItems: task ? [task] : [] });
  const ends = formatWorkspaceTime(closeAt, calendar);
  if (window === "closed") return { ...summary("Public review closed", `Review ended ${ends}.`, "neutral"), closed: true };
  // A finished plan has no review task, and nothing recorded shows that its review was held.
  if (isSettledPlanStatus(status)) {
    return summary(window === "not_scheduled" ? "No review dates recorded" : "Review dates have not passed", `This plan is ${status}.`, "neutral");
  }

  const which = campaigns?.length === 1 ? "the campaign" : "a campaign";
  const accepting = campaigns?.some((campaign) => getPublicPortalState(campaign, { now }).isAcceptingSubmissions);
  const drafts = campaigns?.filter((campaign) => campaign.status === "draft").length ?? 0;
  const allDraft = drafts > 0 && drafts === campaigns?.length;
  const campaign = !campaigns ? "Campaign status unavailable."
    : !campaigns.length ? "No campaign is linked to this plan."
    : accepting ? "At least one campaign is taking comments."
    : allDraft ? drafts === 1 ? "The campaign is still a draft." : "All campaigns are still drafts."
    : "No campaign is taking comments.";
  if (window === "not_scheduled") return summary("Review dates not set", campaign, "warning", "Set the opening and closing dates for public review.");

  const early = window === "not_yet_open";
  const overlaps = (item: PublicPortalCampaignLike) => {
    const start = item.participation_starts_at ? Date.parse(item.participation_starts_at) : -Infinity;
    const end = item.participation_ends_at ? Date.parse(item.participation_ends_at) : Infinity;
    return start < end && (!closeAt || start < Date.parse(closeAt)) && (!openAt || end > Date.parse(openAt));
  };
  const datesConflict = (early && accepting) || !campaigns?.some(overlaps);
  const opensLater = campaigns?.some((item) => {
    if (!item.participation_starts_at || !overlaps(item)) return false;
    const start = new Date(item.participation_starts_at);
    return start > now && getPublicPortalState(item, { now: start }).isAcceptingSubmissions;
  });
  const task = !campaigns ? null
    : !campaigns.length ? "Link a campaign to this plan."
    : datesConflict ? "Check the campaign dates against the plan’s review dates."
    : accepting ? "Collect and approve comments."
    : drafts ? `Set ${which} to Active${early ? " when review opens" : ""}.`
    : opensLater ? `Collect comments when ${which} opens.`
    : early ? "Open a campaign for comments when review opens."
    : "Open a campaign for comments or change the review dates.";
  if (early) return summary(`Public review opens ${formatWorkspaceTime(openAt, calendar)}`, campaign, "info", task);
  if (status === "draft") return summary("Draft plan", "Public review has not started.", "info",
    datesConflict && campaigns?.length ? task : "Start public review when you are ready to take comments.");
  if (!campaigns) return summary("Review dates are open", campaign, "warning");
  const label = accepting ? "Public review open"
    : !campaigns.length ? "No campaign linked" : allDraft ? "Campaign in draft" : "No campaign taking comments";
  return summary(label, closeAt ? `Review ends ${ends}.` : "No closing date is set.", accepting ? "info" : "warning", task);
}

export function buildRtpCycleWorkflowSummary({
  status,
  readiness,
  reviewNow,
  done = {},
}: {
  status: string | null | undefined;
  readiness: RtpCycleReadinessSummary;
  /** From `planReviewNow`. The stage alone cannot say whether review is open. */
  reviewNow: RtpPublicReviewSummary;
  /** What a draft already has. A step is listed only when the caller read its fact and found nothing. */
  done?: { projects?: boolean; chapters?: boolean; engagement?: boolean };
}): RtpCycleWorkflowSummary {
  if (status === "public_review") return { ...reviewNow, stageLabel: "Public review active" };
  const stage = (label: string, detail: string, tone: RtpCycleWorkflowSummary["tone"], actionItems: string[]) =>
    ({ label, stageLabel: label, detail, tone, actionItems });
  if (status === "archived") return stage("Archived", "This plan is archived.", "neutral", []);
  if (status === "adopted") {
    return stage("Adopted", "This plan is adopted.", "success",
      ["Check that the project list is current.", "Keep the adoption documents with the plan."]);
  }
  if (!readiness.ready) {
    // The action items name every missing detail, so this gives the count.
    return stage("Setup still needed", `${readiness.nextSteps.length} of ${readiness.totalCheckCount} plan details still missing.`,
      readiness.tone, readiness.nextSteps);
  }
  const actions = [
    done.projects === false ? "Link projects." : "",
    done.chapters === false ? "Start the chapters." : "",
    done.engagement === false ? reviewNow.actionItems[0] : "",
  ].filter(Boolean);
  if (reviewNow.closed) {
    return { ...reviewNow, actionItems: actions, stageLabel: "Ready to start" };
  }
  return stage("Ready to start", "The plan area, years and dates are set.", "success", actions);
}

function lowercaseFirst(text: string) {
  return text.length > 0 ? `${text.charAt(0).toLowerCase()}${text.slice(1)}` : text;
}

/** Older packets saved pending counts but recorded flagged comments only in the task. */
function hasSavedRtpModeration(sourceContext: unknown): boolean {
  const source = asRecord(sourceContext);
  const counts = [source?.engagementPendingCommentCount, source?.engagementFlaggedCommentCount];
  if (counts.some((n) => typeof n === "number" && Number.isSafeInteger(n) && n > 0)) return true;
  if (counts.every((n) => n === 0)) return false;
  const summary = asRecord(source?.publicReviewSummary);
  if (summary?.label === "Public review active" && summary.tone === "warning") return true;
  return Array.isArray(summary?.actionItems) && summary.actionItems.some((item) =>
    typeof item === "string" && /^Review (?:1 waiting public comment|(?:[2-9]|[1-9]\d+) waiting public comments) before finalizing the packet\.$/.test(item));
}

/** The first action item, for a line that adds its own full stop. */
function firstActionLabel(summary: RtpPublicReviewSummary, fallback: string) {
  return summary.actionItems[0]?.replace(/\.$/, "") ?? fallback;
}

/**
 * `reviewNow` names where review stands today, so the packet never shows a second
 * answer. Leave it out only for a saved review nobody has read again.
 */
export function buildRtpReleaseReviewSummary(input: {
  packetFreshnessLabel: string;
  publicReviewSummary: RtpPublicReviewSummary | null;
  reviewNow?: RtpPublicReviewSummary | null;
  savedSource?: unknown;
  campaignCounts?: { wholePlan: number; oneChapter: number } | null;
}): RtpReleaseReviewSummary {
  const packetWorkStatus = getReportPacketWorkStatus(input.packetFreshnessLabel);

  if (packetWorkStatus.key === "review-evidence") {
    return {
      state: "packet-unassessed",
      label: packetWorkStatus.label,
      detail: packetWorkStatus.detail,
      tone: packetWorkStatus.tone,
      nextActionLabel: packetWorkStatus.label,
    };
  }

  if (packetWorkStatus.key !== "release-review") {
    return {
      label: packetWorkStatus.label,
      detail: packetWorkStatus.detail,
      tone: packetWorkStatus.tone,
      nextActionLabel:
        packetWorkStatus.key === "generate-first" ? "Generate first packet" : "Refresh packet",
      // Taken from the work status's own `key`, not from its label, so the two
      // discriminants cannot drift apart the way the label comparisons did.
      state: packetWorkStatus.key === "generate-first" ? "packet-not-generated" : "packet-stale",
    };
  }

  const counts = input.campaignCounts;
  if (!input.publicReviewSummary && (counts === null || counts?.wholePlan || counts?.oneChapter || hasSavedRtpModeration(input.savedSource))) {
    return {
      label: "Check pending comments",
      detail: "The current comment count is unavailable. Check whether any comments still need staff review.",
      tone: "warning",
      nextActionLabel: "Check the waiting comments before finalizing the packet",
      state: "review-loop-open",
    };
  }

  // Packets without comment sections can still have a current review window.
  if (!input.publicReviewSummary && input.reviewNow) {
    const review = input.reviewNow;
    return {
      label: review.label,
      detail: `The packet is current. ${review.detail}`,
      tone: review.tone,
      nextActionLabel: firstActionLabel(review, review.closed ? "Review the packet for release" : "Review public input"),
      state: "public-review-unclassified",
    };
  }

  if (!input.publicReviewSummary) {
    return {
      label: packetWorkStatus.label,
      detail: packetWorkStatus.detail,
      tone: packetWorkStatus.tone,
      nextActionLabel: "Open release review",
      // The packet is current and nothing is recorded about public review. The
      // label here is the work status's own "Release review ready", so the
      // string comparison this replaced already counted it as ready.
      state: "ready",
    };
  }

  const summary = input.publicReviewSummary;
  const { reviewNow } = input;

  if (summary.label === "Plan adopted" || summary.label === "Plan archived") {
    return {
      label: summary.label,
      detail: `${summary.detail} The packet is current.`,
      tone: summary.tone,
      nextActionLabel: firstActionLabel(summary, "Review the packet for release"),
      state: "public-review-unclassified",
    };
  }

  if (summary.label === "Approved comments ready") {
    return {
      label: "Release review ready",
      detail: `The packet is current and ${lowercaseFirst(summary.detail)}`,
      tone: "success",
      nextActionLabel: "Open release review",
      state: "ready",
    };
  }

  // The summary warns only while comments wait for staff.
  if (summary.label === "Public review active" && summary.tone !== "warning") {
    return {
      label: reviewNow?.label ?? "No comments ready for the packet",
      detail: `The packet is current. ${summary.detail}`,
      tone: reviewNow?.tone ?? "info",
      nextActionLabel: firstActionLabel(summary, "Review public input"),
      state: "review-loop-open",
    };
  }

  if (summary.label === "Public review active") {
    return {
      label: "Comments still under review",
      detail: `The packet is current, but ${lowercaseFirst(summary.detail)} Treat release review as in progress until moderation closes.`,
      tone: "warning",
      nextActionLabel: "Close pending comment review",
      state: "review-loop-open",
    };
  }

  if (summary.label === "Public review set up") {
    return {
      label: reviewNow?.label ?? "Comment responses still to come",
      detail: `The packet is current. ${reviewNow?.detail ?? summary.detail}`,
      tone: reviewNow?.tone ?? "info",
      nextActionLabel: firstActionLabel(summary, "Review public input"),
      state: "comment-basis-forming",
    };
  }

  return {
    label: reviewNow?.label ?? summary.label,
    detail: `The packet is current. ${reviewNow?.detail ?? summary.detail}`,
    tone: reviewNow?.tone ?? summary.tone,
    nextActionLabel: firstActionLabel(summary, "Review public input"),
    // The stored public-review label was none of the three classified above, so
    // its wording is passed straight through and the state says only that: not
    // classified. It must NOT read as "ready" — under the string comparison it
    // could, if a stored summary ever carried the literal words "Release review
    // ready", which is a value the packet's own release state has no business
    // inheriting from a public-review record.
    state: "public-review-unclassified",
  };
}

/**
 * What the caller KNOWS about this cycle's packet records.
 *
 * A count is not the only possible answer, and pretending it is put a false
 * statement on a planner's plan export: the whole-plan export never queries
 * `reports` or `report_artifacts`, so it was handed a hardcoded `1`/`1` and the
 * document asserted that a current board packet existed behind it. Passing `0`
 * instead would only have swapped one falsehood for another — the summary would
 * then have told a cycle WITH a generated packet to "create and generate a
 * current RTP packet".
 *
 * So the absence of knowledge is its own case. `{ examined: false }` may never
 * upgrade the posture (nothing here can claim a packet exists) and never states
 * that one is missing; it says the records were not examined.
 */
export type RtpPacketRecordKnowledge =
  | { examined: true; recordCount: number; generatedCount: number }
  | { examined: false };

export function buildRtpPublicReviewSummary({
  status,
  publicReviewOpenAt,
  publicReviewCloseAt,
  cycleLevelCampaignCount,
  chapterCampaignCount,
  reviewNow,
  packets,
  waitingCommentCount,
  approvedCommentCount,
  readyCommentCount,
}: {
  status: string | null | undefined;
  publicReviewOpenAt: string | null | undefined;
  publicReviewCloseAt: string | null | undefined;
  cycleLevelCampaignCount: number;
  chapterCampaignCount: number;
  /** From `planReviewNow`, the only source of a review or campaign task, so no caller names a second one. */
  reviewNow: RtpPublicReviewSummary;
  packets: RtpPacketRecordKnowledge;
  /** Pending and flagged comments: both still need a staff decision. */
  waitingCommentCount: number;
  approvedCommentCount: number;
  readyCommentCount: number;
}): RtpPublicReviewSummary {
  const hasReviewWindow = Boolean(publicReviewOpenAt && publicReviewCloseAt);
  const totalCampaignCount = cycleLevelCampaignCount + chapterCampaignCount;
  const packetRecordCount = packets.examined ? packets.recordCount : 0;
  const generatedPacketCount = packets.examined ? packets.generatedCount : 0;
  const hasPacketArtifact = packets.examined && packets.generatedCount > 0;
  const finished = isSettledPlanStatus(status);
  const reviewTask = reviewNow.actionItems[0];
  const actionItems = reviewTask && (!hasReviewWindow || totalCampaignCount === 0) ? [reviewTask] : [];
  if (!packets.examined) {
    // NOT "create a packet" — this caller looked at no packet record and cannot
    // tell a cycle that already has one to make another.
    actionItems.push(
      "Check this cycle's packet records separately: this document did not examine them, so it states nothing about whether a current RTP packet exists."
    );
  } else if (!hasPacketArtifact) {
    actionItems.push("Create and generate a current RTP packet.");
  }
  if (waitingCommentCount > 0) {
    actionItems.push(`Review ${waitingCommentCount} waiting public comment${waitingCommentCount === 1 ? "" : "s"} before finalizing the packet.`);
  } else if (approvedCommentCount > 0 && readyCommentCount === 0) {
    actionItems.push("Sort the approved comments by topic.");
  } else {
    const task = reviewTask ?? (hasPacketArtifact ? "Review the packet for release." : null);
    if (task && !actionItems.includes(task)) actionItems.push(task);
  }
  // Counted apart from the tasks above, so their wording cannot change the label a saved packet is compared by.
  const openItemCount = [
    !hasReviewWindow, cycleLevelCampaignCount === 0, totalCampaignCount === 0, !hasPacketArtifact,
    waitingCommentCount > 0 || approvedCommentCount === 0,
  ].filter(Boolean).length;

  if (status === "public_review" && hasReviewWindow && totalCampaignCount > 0 && hasPacketArtifact) {
    if (waitingCommentCount > 0) {
      return {
        label: "Public review active",
        detail: `${waitingCommentCount} comment${waitingCommentCount === 1 ? " awaits" : "s await"} staff review. ${readyCommentCount} approved comment${readyCommentCount === 1 ? " is" : "s are"} ready for the packet.`,
        tone: "warning",
        actionItems: actionItems.slice(0, 3),
      };
    }

    return {
      label: readyCommentCount > 0 ? "Approved comments ready" : "Public review active",
      detail:
        readyCommentCount > 0
          ? `${readyCommentCount} approved comment${readyCommentCount === 1 ? " is" : "s are"} ready for the packet.`
          : approvedCommentCount > 0
            ? `${approvedCommentCount} approved comment${approvedCommentCount === 1 ? " is" : "s are"} not sorted by topic yet.`
            : "No comments have been approved yet.",
      tone: readyCommentCount > 0 ? "success" : "info",
      actionItems:
        readyCommentCount > 0
          ? ["Refresh the packet after material comment changes.", "Carry approved comments into the board-ready response summary."]
          : actionItems.slice(0, 3),
    };
  }

  // The packet records were not examined, so neither branch above can be
  // reached (both require a generated packet) and the fallback below would lead
  // with an action item. Say what is true instead: the review foundation this
  // caller COULD see, and an explicit gap where the packet posture would be.
  if (!packets.examined && hasReviewWindow && totalCampaignCount > 0) {
    return {
      label: "Packet status unknown",
      detail: `This document did not examine packet records for this cycle, so it states nothing about whether a current RTP packet exists. The cycle has a public review window and ${totalCampaignCount} linked engagement campaign${totalCampaignCount === 1 ? "" : "s"}.`,
      tone: "info",
      actionItems: actionItems.slice(0, 3),
    };
  }

  if (finished && hasReviewWindow && totalCampaignCount > 0 && hasPacketArtifact) {
    return {
      label: status === "adopted" ? "Plan adopted" : "Plan archived",
      detail: `This plan is ${status}.`,
      tone: waitingCommentCount > 0 ? "warning" : "neutral",
      actionItems,
    };
  }

  if (hasReviewWindow && totalCampaignCount > 0 && hasPacketArtifact) {
    return {
      label: "Public review set up",
      detail: `The cycle has a review window, ${packetRecordCount} packet record${packetRecordCount === 1 ? "" : "s"} (${generatedPacketCount} generated), and ${totalCampaignCount} linked engagement campaign${totalCampaignCount === 1 ? "" : "s"}.`,
      tone: approvedCommentCount > 0 ? "success" : "info",
      actionItems: actionItems.slice(0, 3),
    };
  }

  return {
    label: openItemCount > 2 ? "Public review not set up" : "Public review partly set up",
    detail: reviewNow.detail,
    tone: openItemCount > 2 ? "warning" : "neutral",
    actionItems: actionItems.slice(0, 4),
  };
}
