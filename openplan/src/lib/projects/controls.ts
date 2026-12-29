import { reportReviewScope } from "@/lib/projects/report-review-scope";
import {
  summarizeBillingInvoiceRecords,
  type BillingInvoiceRecordLike,
  type BillingInvoiceSummary,
} from "@/lib/invoicing/invoice-records";
import type { StatusTone } from "@/lib/ui/status";
/**
 * Overdue and next-deadline shaping comes from the shared deadline convention
 * (2026-08-11), not from private copies in this file. `isPast`,
 * `sortByEarliestDate` and `sortDeadlineItems` used to live here; the personal
 * work queue at `/my-work` needed the same three across projects, and a second
 * implementation of "is this overdue" is how one screen calls a milestone late
 * while another calls it upcoming. The bodies moved unchanged — this module's
 * own tests pass untouched, which is the proof.
 */
import {
  formatWorkDeadlineDate,
  isDeadlinePast,
  sortByEarliestDate,
  sortDeadlineItems,
  submittalDeadline,
  submittalHolder,
} from "@/lib/work/deadlines";

export type ProjectMilestoneRecordLike = {
  id?: string | null;
  title: string;
  status?: string | null;
  target_date?: string | null;
  actual_date?: string | null;
  phase_code?: string | null;
  milestone_type?: string | null;
};

export type ProjectSubmittalRecordLike = {
  id?: string | null;
  title: string;
  status?: string | null;
  due_date?: string | null;
  submitted_at?: string | null;
  submittal_type?: string | null;
  agency_label?: string | null;
};

export type ProjectInvoiceControlRecordLike = BillingInvoiceRecordLike & {
  id?: string | null;
  invoice_number?: string | null;
  submitted_to?: string | null;
};

export type ProjectReportControlSummaryLike = {
  attentionCount?: number | null;
  unassessedCount?: number | null;
  reviewedReportCount?: number;
  readState?: "readable" | "schema_pending" | "unreadable";
  refreshRecommendedCount?: number | null;
  noPacketCount?: number | null;
  governanceHoldCount?: number | null;
  comparisonBackedCount?: number | null;
  recommendedReportId?: string | null;
  recommendedReportTitle?: string | null;
};

export type ProjectControlDeadlineItem = {
  kind: "milestone" | "submittal" | "invoice";
  title: string;
  deadlineAt: string;
  label: string;
  detail: string;
  tone: StatusTone;
  isOverdue: boolean;
  targetId: string;
  targetRowId?: string;
};

const PROJECT_CONTROL_TARGET_IDS = {
  report: "project-reporting",
  milestone: "project-milestones",
  submittal: "project-submittals",
  invoice: "project-invoices",
} as const;

function buildProjectControlRowTargetId(kind: keyof typeof PROJECT_CONTROL_TARGET_IDS, recordId: string | null | undefined): string | undefined {
  if (!recordId) return undefined;
  return `project-${kind}-${recordId}`;
}

export type ProjectControlsSummary = {
  milestoneCount: number;
  completedMilestoneCount: number;
  blockedMilestoneCount: number;
  overdueMilestoneCount: number;
  pendingSubmittalCount: number;
  overdueSubmittalCount: number;
  nextMilestone: ProjectMilestoneRecordLike | null;
  nextSubmittal: ProjectSubmittalRecordLike | null;
  invoiceSummary: BillingInvoiceSummary;
  controlHealth: "stable" | "active" | "attention";
  attentionSummary: {
    reportPackets: { count: number; targetId: string; targetRowId?: string; detail?: string };
    blockedMilestones: { count: number; targetId: string; targetRowId?: string };
    overdueMilestones: { count: number; targetId: string; targetRowId?: string };
    overdueSubmittals: { count: number; targetId: string; targetRowId?: string };
    overdueInvoices: { count: number; targetId: string; targetRowId?: string };
  };
  deadlineSummary: {
    totalCount: number;
    overdueCount: number;
    upcomingCount: number;
    /** Sent packets: on the list, neither overdue nor upcoming. */
    withReviewerCount: number;
    nextDeadline: ProjectControlDeadlineItem | null;
    items: ProjectControlDeadlineItem[];
  };
  recommendedNextAction: {
    label: string;
    detail: string;
    tone: StatusTone;
    targetId: string;
    targetRowId?: string;
  };
};

/** The shared convention's name for this file's former local `isPast`. */
const isPast = isDeadlinePast;

export function buildProjectControlsSummary(
  milestones: ProjectMilestoneRecordLike[] | null | undefined,
  submittals: ProjectSubmittalRecordLike[] | null | undefined,
  invoices: ProjectInvoiceControlRecordLike[] | null | undefined,
  reportSummary?: ProjectReportControlSummaryLike | null,
  nowInput: Date | string = new Date(),
  timeZone?: string
): ProjectControlsSummary {
  const now = nowInput instanceof Date ? nowInput : new Date(nowInput);
  const milestoneRows = milestones ?? [];
  const submittalRows = submittals ?? [];
  const invoiceRows = invoices ?? [];

  const openMilestones = milestoneRows.filter((item) => item.status !== "complete");
  const pendingSubmittals = submittalRows.filter((item) => submittalHolder(item.status) !== "closed");
  // A sent packet is with its reviewer: still open, never overdue or next to prepare.
  const returned = pendingSubmittals.find((item) => submittalHolder(item.status) === "returned");
  const returnedDeadline = returned ? submittalDeadline(returned, timeZone) : null;
  const ourSubmittals = pendingSubmittals.filter((item) => submittalDeadline(item, timeZone) !== null);
  const activeInvoices = invoiceRows.filter((item) => !["paid", "rejected"].includes(item.status ?? "draft"));
  const overdueMilestoneCount = openMilestones.filter((item) => isPast(item.target_date, now)).length;
  const overdueSubmittalCount = ourSubmittals.filter((item) => isPast(item.due_date, now)).length;
  const blockedMilestoneCount = milestoneRows.filter((item) => item.status === "blocked").length;
  const completedMilestoneCount = milestoneRows.filter((item) => item.status === "complete").length;
  const nextMilestone = sortByEarliestDate(
    openMilestones.filter((item) => Boolean(item.target_date)) as Array<ProjectMilestoneRecordLike & { target_date: string }>
  )[0] ?? null;
  const nextSubmittal = sortByEarliestDate(
    ourSubmittals.filter((item) => Boolean(item.due_date)) as Array<ProjectSubmittalRecordLike & { due_date: string }>
  )[0] ?? null;
  const reportReadUnavailable = reportSummary?.readState === "unreadable" || reportSummary?.readState === "schema_pending";
  const reportUnassessedCount = reportSummary?.unassessedCount ?? 0;
  const reportScope = reportReviewScope(reportSummary?.reviewedReportCount);
  const reportRefreshRecommendedCount = reportSummary?.refreshRecommendedCount ?? 0;
  const reportNoPacketCount = reportSummary?.noPacketCount ?? 0;
  const reportGovernanceHoldCount = reportSummary?.governanceHoldCount ?? 0;
  const comparisonBackedCount = reportSummary?.comparisonBackedCount ?? 0;
  const reportAttentionCount =
    reportSummary?.attentionCount ??
    reportRefreshRecommendedCount + reportNoPacketCount + reportGovernanceHoldCount + reportUnassessedCount;
  const recommendedReportRowId = reportSummary?.recommendedReportId
    ? `project-report-${reportSummary.recommendedReportId}`
    : undefined;
  const firstBlockedMilestone = sortByEarliestDate(
    milestoneRows.filter((item) => item.status === "blocked" && Boolean(item.target_date)) as Array<ProjectMilestoneRecordLike & { target_date: string }>
  )[0] ?? milestoneRows.find((item) => item.status === "blocked") ?? null;
  const firstOverdueMilestone = sortByEarliestDate(
    openMilestones.filter((item) => isPast(item.target_date, now) && Boolean(item.target_date)) as Array<ProjectMilestoneRecordLike & { target_date: string }>
  )[0] ?? null;
  const firstOverdueSubmittal = sortByEarliestDate(
    ourSubmittals.filter((item) => isPast(item.due_date, now) && Boolean(item.due_date)) as Array<ProjectSubmittalRecordLike & { due_date: string }>
  )[0] ?? null;
  const invoiceSummary = summarizeBillingInvoiceRecords(invoices, now);
  const firstOverdueInvoice = sortByEarliestDate(
    activeInvoices.filter((item) => isPast(item.due_date, now) && Boolean(item.due_date)) as Array<ProjectInvoiceControlRecordLike & { due_date: string }>
  )[0] ?? null;
  const ourDeadlineItems = sortDeadlineItems([
    ...openMilestones
      .filter((item): item is ProjectMilestoneRecordLike & { target_date: string } => Boolean(item.target_date))
      .map((item) => ({
        kind: "milestone" as const,
        title: item.title,
        deadlineAt: item.target_date,
        label: isPast(item.target_date, now) ? "Milestone overdue" : "Milestone due",
        detail: `${item.phase_code ? `${item.phase_code} phase` : "Project phase"} checkpoint is scheduled for ${item.target_date}.`,
        tone: isPast(item.target_date, now) ? ("danger" as const) : ("info" as const),
        isOverdue: isPast(item.target_date, now),
        targetId: PROJECT_CONTROL_TARGET_IDS.milestone,
        targetRowId: buildProjectControlRowTargetId("milestone", item.id),
      })),
    ...ourSubmittals
      .filter((item): item is ProjectSubmittalRecordLike & { due_date: string } => Boolean(item.due_date))
      .map((item) => ({
        kind: "submittal" as const,
        title: item.title,
        deadlineAt: item.due_date,
        label: isPast(item.due_date, now) ? "Submittal overdue" : "Submittal due",
        detail: `${item.submittal_type ? `${item.submittal_type} packet` : "Project packet"} ${item.agency_label ? `for ${item.agency_label}` : ""} is due ${item.due_date}.`.trim(),
        tone: isPast(item.due_date, now) ? ("danger" as const) : ("warning" as const),
        isOverdue: isPast(item.due_date, now),
        targetId: PROJECT_CONTROL_TARGET_IDS.submittal,
        targetRowId: buildProjectControlRowTargetId("submittal", item.id),
      })),
    ...activeInvoices
      .filter((item): item is ProjectInvoiceControlRecordLike & { due_date: string } => Boolean(item.due_date))
      .map((item) => ({
        kind: "invoice" as const,
        title: item.invoice_number ? `Invoice ${item.invoice_number}` : "Invoice record",
        deadlineAt: item.due_date,
        label: isPast(item.due_date, now) ? "Invoice overdue" : "Invoice due",
        detail: `${item.submitted_to ? `Submitted to ${item.submitted_to}` : "Invoice review/payment lane"} is tracking a due date of ${item.due_date}.`,
        tone: isPast(item.due_date, now) ? ("danger" as const) : ("warning" as const),
        isOverdue: isPast(item.due_date, now),
        targetId: PROJECT_CONTROL_TARGET_IDS.invoice,
        targetRowId: buildProjectControlRowTargetId("invoice", item.id),
      })),
  ]);
  // Sent packets stay on the list, after the work this agency still owes.
  const sentSubmittalItems = sortDeadlineItems(
    pendingSubmittals
      .filter((item): item is ProjectSubmittalRecordLike & { due_date: string } =>
        submittalHolder(item.status) === "reviewer" && Boolean(item.due_date))
      .map((item) => ({
        kind: "submittal" as const,
        title: item.title,
        deadlineAt: item.due_date,
        label: "With reviewer",
        detail: `${item.submittal_type ? `${item.submittal_type} packet` : "Project packet"} ${item.agency_label ? `for ${item.agency_label}` : ""} is with the reviewer. Due date ${item.due_date}.`.replace(/ {2,}/g, " "),
        tone: "info" as const,
        isOverdue: false,
        targetId: PROJECT_CONTROL_TARGET_IDS.submittal,
        targetRowId: buildProjectControlRowTargetId("submittal", item.id),
      }))
  );
  const deadlineItems = [...ourDeadlineItems, ...sentSubmittalItems];
  const deadlineSummary = {
    totalCount: deadlineItems.length,
    overdueCount: ourDeadlineItems.filter((item) => item.isOverdue).length,
    upcomingCount: ourDeadlineItems.filter((item) => !item.isOverdue).length,
    withReviewerCount: sentSubmittalItems.length,
    nextDeadline: deadlineItems[0] ?? null,
    items: deadlineItems.slice(0, 4),
  };

  const controlHealth =
    blockedMilestoneCount > 0 ||
    overdueMilestoneCount > 0 ||
    overdueSubmittalCount > 0 ||
    invoiceSummary.overdueCount > 0 ||
    reportAttentionCount > 0 || reportReadUnavailable
      ? "attention"
      : openMilestones.length > 0 ||
          pendingSubmittals.length > 0 ||
          invoiceSummary.outstandingNetAmount > 0 ||
          comparisonBackedCount > 0
        ? "active"
        : "stable";
  const attentionSummary = {
    reportPackets: {
      count: reportAttentionCount,
      detail: reportSummary?.reviewedReportCount === 0
        ? "No recent reports were reviewed for evidence, freshness, missing packets or governance holds before delivery review."
        : `${reportScope}review flagged evidence, freshness, missing packets and governance holds before delivery review.`,
      targetId: PROJECT_CONTROL_TARGET_IDS.report,
      targetRowId: recommendedReportRowId,
    },
    blockedMilestones: {
      count: blockedMilestoneCount,
      targetId: PROJECT_CONTROL_TARGET_IDS.milestone,
      targetRowId: buildProjectControlRowTargetId("milestone", firstBlockedMilestone?.id),
    },
    overdueMilestones: {
      count: overdueMilestoneCount,
      targetId: PROJECT_CONTROL_TARGET_IDS.milestone,
      targetRowId: buildProjectControlRowTargetId("milestone", firstOverdueMilestone?.id),
    },
    overdueSubmittals: {
      count: overdueSubmittalCount,
      targetId: PROJECT_CONTROL_TARGET_IDS.submittal,
      targetRowId: buildProjectControlRowTargetId("submittal", firstOverdueSubmittal?.id),
    },
    overdueInvoices: {
      count: invoiceSummary.overdueCount,
      targetId: PROJECT_CONTROL_TARGET_IDS.invoice,
      targetRowId: buildProjectControlRowTargetId("invoice", firstOverdueInvoice?.id),
    },
  };

  const recommendedNextAction =
    blockedMilestoneCount > 0
      ? {
          label: "Resolve blocked milestone",
          detail: `${blockedMilestoneCount} milestone${blockedMilestoneCount === 1 ? " is" : "s are"} blocked. Clear the blocker before pushing invoicing or delivery posture forward.`,
          tone: "danger" as const,
          targetId: PROJECT_CONTROL_TARGET_IDS.milestone,
          targetRowId: buildProjectControlRowTargetId("milestone", firstBlockedMilestone?.id),
        }
      : overdueSubmittalCount > 0
        ? {
            label: "Recover overdue submittal",
            detail: `${overdueSubmittalCount} submittal${overdueSubmittalCount === 1 ? " is" : "s are"} overdue to send. Reconfirm the packet owner and due date.`,
            tone: "danger" as const,
            targetId: PROJECT_CONTROL_TARGET_IDS.submittal,
            targetRowId: buildProjectControlRowTargetId("submittal", firstOverdueSubmittal?.id),
          }
        : overdueMilestoneCount > 0
          ? {
              label: "Recover overdue milestone",
              detail: `${overdueMilestoneCount} milestone${overdueMilestoneCount === 1 ? " is" : "s are"} behind target date. Rebaseline the next checkpoint and owner.`,
              tone: "warning" as const,
              targetId: PROJECT_CONTROL_TARGET_IDS.milestone,
              targetRowId: buildProjectControlRowTargetId("milestone", firstOverdueMilestone?.id),
            }
          : invoiceSummary.overdueCount > 0
            ? {
                label: "Resolve overdue invoice posture",
            detail: `${invoiceSummary.overdueCount} invoice${invoiceSummary.overdueCount === 1 ? " is" : "s are"} overdue. Confirm supporting docs and payment status before advancing closeout claims.`,
            tone: "warning" as const,
            targetId: PROJECT_CONTROL_TARGET_IDS.invoice,
            targetRowId: buildProjectControlRowTargetId("invoice", firstOverdueInvoice?.id),
          }
          : reportReadUnavailable
            ? {
                label: reportSummary?.readState === "schema_pending" ? "Check report setup" : "Retry the report check",
                detail: reportSummary?.readState === "schema_pending"
                  ? "Report setup is pending. Verify the schema and reload before deciding whether reports are linked or ready for reuse."
                  : "Reports or their retained evidence could not be read. Retry the check before deciding whether packets are missing, need regeneration or can be reused.",
                tone: "warning" as const,
                targetId: PROJECT_CONTROL_TARGET_IDS.report,
              }
          : reportRefreshRecommendedCount > 0
            ? {
                label: comparisonBackedCount > 0 ? "Refresh comparison-backed packet" : "Refresh report packet",
                detail: `${reportScope}${reportRefreshRecommendedCount} report packet${reportRefreshRecommendedCount === 1 ? " needs" : "s need"} regeneration. ${reportSummary?.recommendedReportTitle ? `${reportSummary.recommendedReportTitle} is the first report to reopen.` : "Reopen the first flagged report and regenerate its packet."}`,
                tone: "warning" as const,
                targetId: PROJECT_CONTROL_TARGET_IDS.report,
                targetRowId: recommendedReportRowId,
              }
            : reportNoPacketCount > 0
              ? {
                  label: "Generate first report packet",
                  detail: `${reportScope}${reportNoPacketCount} report record${reportNoPacketCount === 1 ? " is" : "s are"} missing a packet artifact. ${reportSummary?.recommendedReportTitle ? `${reportSummary.recommendedReportTitle} is the first report to generate.` : "Open the reporting lane and generate the first packet."}`,
                  tone: "info" as const,
                  targetId: PROJECT_CONTROL_TARGET_IDS.report,
                  targetRowId: recommendedReportRowId,
                }
              : reportGovernanceHoldCount > 0
                ? {
                    label: "Review report governance hold",
                    detail: `${reportScope}${reportGovernanceHoldCount} report packet${reportGovernanceHoldCount === 1 ? " has" : "s have"} a blocked governance gate in the latest evidence snapshot. ${reportSummary?.recommendedReportTitle ? `${reportSummary.recommendedReportTitle} is the first report to review.` : "Open the first held packet and clear or document the hold before reuse."}`,
                    tone: "warning" as const,
                    targetId: PROJECT_CONTROL_TARGET_IDS.report,
                    targetRowId: recommendedReportRowId,
                  }
              : reportUnassessedCount > 0
                ? {
                    label: "Review report evidence",
                    detail: `${reportScope}${reportUnassessedCount} report${reportUnassessedCount === 1 ? " has" : "s have"} unassessed evidence. Review unavailable sources or missing baselines before deciding whether to regenerate or reuse the packet.`,
                    tone: "warning" as const,
                    targetId: PROJECT_CONTROL_TARGET_IDS.report,
                    targetRowId: recommendedReportRowId,
                  }
              : comparisonBackedCount > 0
                ? {
                    label: "Review comparison-backed packet",
                    detail: `${reportScope}${comparisonBackedCount} report${comparisonBackedCount === 1 ? " carries" : "s carry"} saved comparison context that can support grant planning language or prioritization framing. ${reportSummary?.recommendedReportTitle ? `Start with ${reportSummary.recommendedReportTitle} before creating another revision.` : "Start in the reporting lane and confirm the saved comparison story is still current."} Treat it as planning support, not proof of award likelihood or a replacement for funding-source review.`,
                    tone: "info" as const,
                    targetId: PROJECT_CONTROL_TARGET_IDS.report,
                    targetRowId: recommendedReportRowId,
                  }
              : returned
                ? {
                    label: "Revise and resubmit",
                    detail: `${returned.title} was returned for revision. ${returnedDeadline ? `Resubmit by ${formatWorkDeadlineDate(returnedDeadline)}.` : "Confirm when to send it again."}`,
                    tone: "warning" as const,
                    targetId: PROJECT_CONTROL_TARGET_IDS.submittal,
                    targetRowId: buildProjectControlRowTargetId("submittal", returned.id),
                  }
              : nextSubmittal
                ? {
                    label: "Prepare next submittal",
                  detail: `${nextSubmittal.title} is the next visible packet in the queue. Keep the review cadence explicit before it turns into a hidden hold.`,
                  tone: "info" as const,
                  targetId: PROJECT_CONTROL_TARGET_IDS.submittal,
                  targetRowId: buildProjectControlRowTargetId("submittal", nextSubmittal.id),
                }
              : nextMilestone
                ? {
                    label: "Advance next milestone",
                    detail: `${nextMilestone.title} is the next project checkpoint. Confirm scope, owner, and evidence needed to hit the target date.`,
                    tone: "info" as const,
                    targetId: PROJECT_CONTROL_TARGET_IDS.milestone,
                    targetRowId: buildProjectControlRowTargetId("milestone", nextMilestone.id),
                  }
                : invoiceSummary.draftCount > 0
                  ? {
                      label: "Move draft invoice into review",
                      detail: `${invoiceSummary.draftCount} invoice draft${invoiceSummary.draftCount === 1 ? " is" : "s are"} parked in setup. Decide whether they should stay draft or move into the formal review/payment lane.`,
                      tone: "neutral" as const,
                      targetId: PROJECT_CONTROL_TARGET_IDS.invoice,
                    }
                  : {
                      label: "Establish the next control checkpoint",
                      detail: "Add the next milestone, submittal, or invoice record so this project has an explicit operator-controlled next step instead of implied status.",
                      tone: "neutral" as const,
                      targetId: PROJECT_CONTROL_TARGET_IDS.milestone,
                    };

  return {
    milestoneCount: milestoneRows.length,
    completedMilestoneCount,
    blockedMilestoneCount,
    overdueMilestoneCount,
    pendingSubmittalCount: pendingSubmittals.length,
    overdueSubmittalCount,
    nextMilestone,
    nextSubmittal,
    invoiceSummary,
    controlHealth,
    attentionSummary,
    deadlineSummary,
    recommendedNextAction,
  };
}
