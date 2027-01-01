import Link from "next/link";
import { counted } from "@/lib/text/words";
import { compareMoney, parseOptionalAmount } from "@/lib/money/optional-amount";
import { ArrowRight, ClipboardCheck, FileClock, Target } from "lucide-react";
import { SetupPendingNotice } from "@/components/ui/setup-pending-notice";
import { StatusBadge } from "@/components/ui/status-badge";
import { RecordStatusAdvanceButton } from "@/components/projects/record-status-advance-button";
import { DeliverableUpdateControls } from "@/components/projects/deliverable-update-controls";
import {
  RecordAssigneeChip,
  type ProjectAssigneeRoster,
} from "@/components/projects/record-assignee";
import { RecordAssigneeControl } from "@/components/projects/record-assignee-control";
import { RecordEditControl, type AwardChoice } from "@/components/projects/record-edit-control";
import { requestsLeftOutText, requestTotalsText } from "@/lib/grants/reimbursement-summary";
import type { RequestAward } from "@/lib/grants/award-currency";
import type { BillingInvoiceRecordLike, BillingInvoiceSummary } from "@/lib/invoicing/invoice-records";
import {
  DELIVERABLE_PACE_LABELS,
  deliverableBudgetPaceTone,
  type DeliverableBudgetSummary,
} from "@/lib/projects/budget";
import type { ProjectControlsSummary } from "@/lib/projects/controls";
import { submittalAwardTitle } from "@/lib/projects/submittal-award";
import { UTC_TIME_ZONE, calendarDayOf, todayIn, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { projectPhaseText } from "@/lib/projects/status-report";
import { RETURNED_SUBMITTAL_STATUS, formatWorkDeadlineDate } from "@/lib/work/deadlines";
import {
  withdrawnLabel,
  buildProjectControlHref,
  projectControlLinkLabel,
  fmtCurrency,
  fmtDateTime,
  recordCodeLabel,
  toneForDeliverableStatus,
  toneForMilestoneStatus,
  toneForSubmittalStatus,
} from "./_helpers";
import { RecordRows, atLeast } from "./record-rows";
import type {
  BillingInvoice,
  DeliverableRow,
  MilestoneRow,
  ProjectRow,
  SubmittalRow,
} from "./_types";

type RecommendedReportRef = {
  id: string;
  title: string;
} | null;

type ProjectDeliveryBoardProps = {
  project: ProjectRow;
  projectControlsSummary: ProjectControlsSummary;
  invoiceSummary: BillingInvoiceSummary;
  recommendedReport: RecommendedReportRef;
  firstBlockedMilestone: MilestoneRow | null;
  firstOverdueMilestone: MilestoneRow | null;
  firstOverdueSubmittal: SubmittalRow | null;
  firstOverdueInvoice: BillingInvoice | null;
  projectMilestonesPending: boolean;
  milestones: MilestoneRow[];
  /** True when the milestone read FAILED — distinct from a project with none. */
  milestonesReadFailed?: boolean;
  prioritizedMilestones: MilestoneRow[];
  projectSubmittalsPending: boolean;
  submittals: SubmittalRow[];
  /** True when the submittal read FAILED — distinct from a project with none. */
  submittalsReadFailed?: boolean;
  /** True when the reimbursement-invoice read FAILED — money, so it must not read as zero. */
  invoicesReadFailed?: boolean;
  /** Set when the complete invoice read came back short: invoice totals are withheld with this reason. */
  invoiceTotalsWithheldReason?: string | null;
  /** The invoice amounts are totaled from these, by currency; the counts come from `invoiceSummary`. */
  projectInvoices: Array<BillingInvoiceRecordLike & { fundingAward?: RequestAward }>;
  /**
   * ACCEPTED AND IGNORED. The invoice register moved to `ProjectInvoiceRegister`
   * so it sits with this project's funding. These two stay declared, and only
   * declared, so callers written against the old shape still type-check while
   * they are updated. Delete them — and the callers still passing them — together.
   */
  projectInvoicesPending?: boolean;
  prioritizedProjectInvoices?: BillingInvoice[];
  prioritizedSubmittals: SubmittalRow[];
  /** Lanes holding more rows than were read: their counts print as "At least". */
  truncated?: { milestones: boolean; submittals: boolean };
  /**
   * The workspace's calendar: the day a submittal was sent is read on it, and
   * its source says whether "today" there can be trusted to prefill a date.
   * Without one the board reads UTC.
   */
  calendar?: WorkspaceCalendar | null;
  deliverables: DeliverableRow[] | null;
  /** Per-deliverable budget/burn summaries keyed by deliverable id (may be empty pre-migration). */
  budgetSummaryByDeliverableId: Map<string, DeliverableBudgetSummary>;
  /**
   * The workspace roster, or an explicit failure. Required, not optional: an
   * optional roster prop the page forgot to pass would render every assigned
   * record as if nobody owned it, and nothing would fail.
   */
  assigneeRoster: ProjectAssigneeRoster;
  /**
   * True when the deliverable projection could not ask for `assignee_user_id`
   * because 20260811000006 is not applied here. Disclosed once, in the
   * deliverables panel — not as a chip on every row.
   */
  deliverableAssigneeColumnPending?: boolean;
  deliverableReadState?: "readable" | "pending" | "unreadable";
  /**
   * Whether this member may change records at all. Required, not optional: an
   * optional write flag defaulting to true is how a read-only viewer gets a
   * control that 403s, and defaulting to false is how everyone else loses one
   * silently. The route enforces the same rule server-side — this only decides
   * whether a planner is offered something that would work.
   */
  canWrite: boolean;
  /** The project's awards, for a submittal to name one. */
  awards?: AwardChoice[];
};

export function ProjectDeliveryBoard({
  project,
  projectControlsSummary,
  invoiceSummary,
  projectInvoices,
  recommendedReport,
  firstBlockedMilestone,
  firstOverdueMilestone,
  firstOverdueSubmittal,
  firstOverdueInvoice,
  projectMilestonesPending,
  milestones,
  milestonesReadFailed = false,
  prioritizedMilestones,
  projectSubmittalsPending,
  submittals,
  submittalsReadFailed = false,
  invoicesReadFailed = false,
  invoiceTotalsWithheldReason = null,
  prioritizedSubmittals,
  truncated,
  calendar,
  deliverables,
  budgetSummaryByDeliverableId,
  assigneeRoster,
  deliverableAssigneeColumnPending = false,
  deliverableReadState = "readable",
  canWrite,
  awards = [],
}: ProjectDeliveryBoardProps) {
  // Open work first, in the order it was read; finished rows wait behind "Show all".
  const orderedDeliverables = [...(deliverables ?? [])].sort(
    (left, right) => Number(left.status === "complete") - Number(right.status === "complete")
  );

  const invoiceAwards = projectInvoices.map((invoice) => invoice.fundingAward);
  const timeZone = calendar?.timeZone ?? UTC_TIME_ZONE;
  const milestonesUnread = milestonesReadFailed || projectMilestonesPending;
  const submittalsUnread = submittalsReadFailed || projectSubmittalsPending;
  const scheduleUnread = milestonesUnread || submittalsUnread;
  // A workspace with no zone of its own falls back to UTC, whose day is already
  // tomorrow on an American evening. The date prompts then use the browser's day.
  const today = !calendar || calendar.source === "utc_fallback" ? undefined : todayIn(timeZone);
  /** A submittal past draft and review has gone out, whether or not its date was kept. */
  const wasSent = (submittal: SubmittalRow) =>
    Boolean(submittal.submitted_at) || ["submitted", "accepted", "revise_and_resubmit"].includes(submittal.status);
  /** The project's awards, plus the one this submittal already names when the list does not hold it. */
  const awardChoices = (submittal: SubmittalRow): AwardChoice[] => {
    const id = submittal.funding_award_id;
    const title = submittalAwardTitle(submittal);
    return !id || !title || awards.some((award) => award.id === id) ? awards : [...awards, { id, title }];
  };
  const sentLabel = (submittal: SubmittalRow) =>
    submittal.submitted_at
      ? ` · Sent ${formatWorkDeadlineDate(submittal.submitted_at, timeZone)}`
      : wasSent(submittal)
        ? " · No sent date"
        : "";
  /**
   * A finished milestone can have its completion date added or corrected in the
   * Edit form. Not an obligation milestone: its date also fills the award's
   * obligation date, which is kept on the Funding tab.
   */
  const completionDateEditable = (milestone: MilestoneRow) =>
    milestone.milestone_type !== "obligation" && (milestone.status === "complete" || Boolean(milestone.actual_date));

  return (
    <>
      <article className="module-section-surface">
        <div className="module-section-header">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
              <Target className="h-5 w-5" />
            </span>
            <div className="module-section-heading">
              <h2 className="module-section-title">Delivery status</h2>
              <p className="module-section-description">
                Confirm the exhibit and form numbers each funder requires.
              </p>
            </div>
          </div>
        </div>

        <div className="module-summary-grid cols-5 mt-5">
          <div className="module-summary-card">
            <p className="module-summary-label">Delivery phase</p>
            <p className="module-summary-value text-base leading-tight">{projectPhaseText(project.delivery_phase)}</p>
          </div>
          <div className="module-summary-card">
            <p className="module-summary-label">Milestones</p>
            <p className="module-summary-value">{atLeast(projectControlsSummary.milestoneCount, truncated?.milestones, milestonesUnread)}</p>
            {milestonesUnread ? null : <p className="module-summary-detail">{projectControlsSummary.completedMilestoneCount} complete · {projectControlsSummary.blockedMilestoneCount} blocked.</p>}
          </div>
          <div className="module-summary-card">
            <p className="module-summary-label">Pending submittals</p>
            <p className="module-summary-value">{atLeast(projectControlsSummary.pendingSubmittalCount, truncated?.submittals, submittalsUnread)}</p>
            {submittalsUnread ? null : <p className="module-summary-detail">{projectControlsSummary.overdueSubmittalCount} overdue to send.</p>}
          </div>
          <div className="module-summary-card">
            <p className="module-summary-label">Overdue</p>
            <p className="module-summary-value">{atLeast(projectControlsSummary.overdueMilestoneCount + projectControlsSummary.overdueSubmittalCount, truncated?.milestones || truncated?.submittals, scheduleUnread)}</p>
            <p className="module-summary-detail">Milestones and submittals.</p>
          </div>
          <div className="module-summary-card">
            <p className="module-summary-label">Outstanding invoices</p>
            <p className="module-summary-value text-base leading-tight">{invoiceTotalsWithheldReason ? "Withheld" : requestTotalsText(projectInvoices, "outstanding", invoiceAwards)}</p>
            <p className="module-summary-detail">{invoiceTotalsWithheldReason ?? `${invoiceSummary.submittedCount} in review or awaiting payment.`}</p>
          </div>
          <div className="module-summary-card">
            <p className="module-summary-label">Deadlines</p>
            <p className="module-summary-value">{atLeast(projectControlsSummary.deadlineSummary.totalCount, false, scheduleUnread)}</p>
            <p className="module-summary-detail">
              {scheduleUnread ? "Known so far: " : ""}{projectControlsSummary.deadlineSummary.overdueCount} overdue · {projectControlsSummary.deadlineSummary.upcomingCount} upcoming
              {projectControlsSummary.deadlineSummary.withReviewerCount > 0
                ? ` · ${projectControlsSummary.deadlineSummary.withReviewerCount} with reviewer`
                : ""}.{invoiceTotalsWithheldReason ? " Invoices not counted." : ""}
            </p>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-5 mt-5">
          <div className="rounded-[0.75rem] border border-border/70 bg-background/80 p-5">
            <p className="text-xs font-semibold text-muted-foreground">Recommended next action</p>
            <div className="mt-2 flex items-center gap-2">
              <StatusBadge tone={projectControlsSummary.recommendedNextAction.tone}>
                {projectControlsSummary.recommendedNextAction.label}
              </StatusBadge>
            </div>
            <p className="mt-2 text-sm text-muted-foreground">{projectControlsSummary.recommendedNextAction.detail}</p>
            <div className="mt-3">
              <Link
                href={buildProjectControlHref(
                  projectControlsSummary.recommendedNextAction.targetId,
                  projectControlsSummary.recommendedNextAction.targetRowId
                )}
                className="module-inline-action w-fit"
              >
                {projectControlLinkLabel(projectControlsSummary.recommendedNextAction.targetId)}
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </div>
          <div className="rounded-[0.75rem] border border-border/70 bg-background/80 p-5">
            <h3 className="text-sm font-semibold text-foreground">Next milestone</h3>
            <p className="mt-2 text-sm text-muted-foreground">{projectControlsSummary.nextMilestone?.title ?? (milestonesUnread ? "Unknown" : "No upcoming milestone recorded")}</p>
            <p className="mt-2 text-sm text-muted-foreground">
              {projectControlsSummary.nextMilestone
                ? `${recordCodeLabel(projectControlsSummary.nextMilestone.phase_code)} · target ${fmtDateTime(projectControlsSummary.nextMilestone.target_date, timeZone)}`
                : milestonesUnread ? "Reload the page to try again." : "Add a milestone with a target date to track it here."}
            </p>
            <div className="mt-3">
              <Link
                href={buildProjectControlHref("project-milestones", projectControlsSummary.nextMilestone?.id ? `project-milestone-${projectControlsSummary.nextMilestone.id}` : undefined)}
                className="module-inline-action w-fit"
              >
                Open milestone
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </div>
          <div className="rounded-[0.75rem] border border-border/70 bg-background/80 p-5">
            <h3 className="text-sm font-semibold text-foreground">Next submittal</h3>
            <p className="mt-2 text-sm text-muted-foreground">{projectControlsSummary.nextSubmittal?.title ?? (submittalsUnread ? "Unknown" : "No upcoming submittal recorded")}</p>
            <p className="mt-2 text-sm text-muted-foreground">
              {projectControlsSummary.nextSubmittal
                ? `${recordCodeLabel(projectControlsSummary.nextSubmittal.submittal_type)} · due ${fmtDateTime(projectControlsSummary.nextSubmittal.due_date, timeZone)}`
                : submittalsUnread ? "Reload the page to try again." : "Add a packet, reimbursement claim or agency submittal to track its review dates."}
            </p>
            <div className="mt-3">
              <Link
                href={buildProjectControlHref("project-submittals", projectControlsSummary.nextSubmittal?.id ? `project-submittal-${projectControlsSummary.nextSubmittal.id}` : undefined)}
                className="module-inline-action w-fit"
              >
                Open submittal
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </div>
          <div className="rounded-[0.75rem] border border-border/70 bg-background/80 p-5">
            <h3 className="text-sm font-semibold text-foreground">Invoices</h3>
            <p className="mt-2 text-sm text-muted-foreground">{invoiceTotalsWithheldReason ? "Invoice totals withheld" : invoiceSummary.totalCount ? counted(invoiceSummary.totalCount, "invoice") : invoicesReadFailed ? "Invoices unavailable" : "No invoices yet"}</p>
            <p className="mt-2 text-sm text-muted-foreground">
              {invoiceTotalsWithheldReason
                ? invoiceTotalsWithheldReason
                : invoiceSummary.totalCount
                ? `${requestTotalsText(projectInvoices, "paid", invoiceAwards)} paid · ${invoiceSummary.overdueCount} overdue. Net requested ${requestTotalsText(projectInvoices, "requested", invoiceAwards)}. ${requestsLeftOutText(projectInvoices, invoiceAwards)}${invoiceSummary.rejectedCount > 0 ? ` ${requestTotalsText(projectInvoices, "rejected", invoiceAwards)} rejected, not counted.` : ""}`
                : "Add invoices as you bill for project work."}
            </p>
            <div className="mt-3">
              <Link href="?tab=funding#project-invoices" className="module-inline-action w-fit">
                Open invoices
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </div>
          <div className="rounded-[0.75rem] border border-border/70 bg-background/80 p-5">
            <h3 className="text-sm font-semibold text-foreground">Next deadline</h3>
            <p className="mt-2 text-sm text-muted-foreground">
              {projectControlsSummary.deadlineSummary.nextDeadline?.title ?? (invoiceTotalsWithheldReason ? "Invoice deadlines unavailable" : "No deadlines recorded")}
            </p>
            <p className="mt-2 text-sm text-muted-foreground">
              {projectControlsSummary.deadlineSummary.nextDeadline
                ? `${projectControlsSummary.deadlineSummary.nextDeadline.label} · ${fmtDateTime(projectControlsSummary.deadlineSummary.nextDeadline.deadlineAt, timeZone)}`
                : "Add a due date to a milestone, submittal or invoice to track it here."}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {projectControlsSummary.deadlineSummary.nextDeadline ? (
                <StatusBadge tone={projectControlsSummary.deadlineSummary.nextDeadline.tone}>
                  {projectControlsSummary.deadlineSummary.nextDeadline.label}
                </StatusBadge>
              ) : null}
              {projectControlsSummary.deadlineSummary.overdueCount > 0 ? (
                <StatusBadge tone="danger">{projectControlsSummary.deadlineSummary.overdueCount} overdue</StatusBadge>
              ) : null}
            </div>
            <div className="mt-3">
              <Link
                href={
                  projectControlsSummary.deadlineSummary.nextDeadline
                    ? buildProjectControlHref(
                        projectControlsSummary.deadlineSummary.nextDeadline.targetId,
                        projectControlsSummary.deadlineSummary.nextDeadline.targetRowId
                      )
                    : "#project-milestones"
                }
                className="module-inline-action w-fit"
              >
                {projectControlsSummary.deadlineSummary.nextDeadline
                  ? projectControlLinkLabel(projectControlsSummary.deadlineSummary.nextDeadline.targetId)
                  : "Open milestones"}
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </div>
        </div>

        {(projectControlsSummary.attentionSummary.reportPackets.count > 0 ||
          projectControlsSummary.attentionSummary.blockedMilestones.count > 0 ||
          projectControlsSummary.attentionSummary.overdueMilestones.count > 0 ||
          projectControlsSummary.attentionSummary.overdueSubmittals.count > 0 ||
          projectControlsSummary.attentionSummary.overdueInvoices.count > 0) ? (
          <div className="mt-5 rounded-[0.75rem] border border-border/70 bg-background/80 p-5">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-foreground">Overdue and blocked work</h3>
            </div>
            <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-5">
              {projectControlsSummary.attentionSummary.reportPackets.count > 0 ? (
                <Link
                  href={buildProjectControlHref(
                    projectControlsSummary.attentionSummary.reportPackets.targetId,
                    projectControlsSummary.attentionSummary.reportPackets.targetRowId
                  )}
                  className="rounded-[0.5rem] border border-border/60 bg-muted/20 px-4 py-3 transition hover:bg-muted/35"
                >
                  <p className="text-label font-semibold text-muted-foreground">Report packets</p>
                  <p className="mt-2 text-lg font-semibold tracking-tight text-foreground">{projectControlsSummary.attentionSummary.reportPackets.count}</p>
                  <p className="mt-1 text-sm text-muted-foreground">{projectControlsSummary.attentionSummary.reportPackets.detail ?? "Check the flagged reports."}</p>
                  {recommendedReport ? (
                    <p className="mt-2 text-xs text-muted-foreground">First: {recommendedReport.title}</p>
                  ) : null}
                </Link>
              ) : null}
              {projectControlsSummary.attentionSummary.blockedMilestones.count > 0 ? (
                <Link
                  href={buildProjectControlHref(
                    projectControlsSummary.attentionSummary.blockedMilestones.targetId,
                    projectControlsSummary.attentionSummary.blockedMilestones.targetRowId
                  )}
                  className="rounded-[0.5rem] border border-border/60 bg-muted/20 px-4 py-3 transition hover:bg-muted/35"
                >
                  <p className="text-label font-semibold text-muted-foreground">Blocked milestones</p>
                  <p className="mt-2 text-lg font-semibold tracking-tight text-foreground">{projectControlsSummary.attentionSummary.blockedMilestones.count}</p>
                  {firstBlockedMilestone ? (
                    <p className="mt-2 text-xs text-muted-foreground">First: {firstBlockedMilestone.title}</p>
                  ) : null}
                </Link>
              ) : null}
              {projectControlsSummary.attentionSummary.overdueMilestones.count > 0 ? (
                <Link
                  href={buildProjectControlHref(
                    projectControlsSummary.attentionSummary.overdueMilestones.targetId,
                    projectControlsSummary.attentionSummary.overdueMilestones.targetRowId
                  )}
                  className="rounded-[0.5rem] border border-border/60 bg-muted/20 px-4 py-3 transition hover:bg-muted/35"
                >
                  <p className="text-label font-semibold text-muted-foreground">Overdue milestones</p>
                  <p className="mt-2 text-lg font-semibold tracking-tight text-foreground">{projectControlsSummary.attentionSummary.overdueMilestones.count}</p>
                  {firstOverdueMilestone ? (
                    <p className="mt-2 text-xs text-muted-foreground">First: {firstOverdueMilestone.title}</p>
                  ) : null}
                </Link>
              ) : null}
              {projectControlsSummary.attentionSummary.overdueSubmittals.count > 0 ? (
                <Link
                  href={buildProjectControlHref(
                    projectControlsSummary.attentionSummary.overdueSubmittals.targetId,
                    projectControlsSummary.attentionSummary.overdueSubmittals.targetRowId
                  )}
                  className="rounded-[0.5rem] border border-border/60 bg-muted/20 px-4 py-3 transition hover:bg-muted/35"
                >
                  <p className="text-label font-semibold text-muted-foreground">Overdue submittals</p>
                  <p className="mt-2 text-lg font-semibold tracking-tight text-foreground">{projectControlsSummary.attentionSummary.overdueSubmittals.count}</p>
                  {firstOverdueSubmittal ? (
                    <p className="mt-2 text-xs text-muted-foreground">First: {firstOverdueSubmittal.title}</p>
                  ) : null}
                </Link>
              ) : null}
              {projectControlsSummary.attentionSummary.overdueInvoices.count > 0 ? (
                <Link
                  href={buildProjectControlHref(
                    projectControlsSummary.attentionSummary.overdueInvoices.targetId,
                    projectControlsSummary.attentionSummary.overdueInvoices.targetRowId
                  )}
                  className="rounded-[0.5rem] border border-border/60 bg-muted/20 px-4 py-3 transition hover:bg-muted/35"
                >
                  <p className="text-label font-semibold text-muted-foreground">Overdue invoices</p>
                  <p className="mt-2 text-lg font-semibold tracking-tight text-foreground">{projectControlsSummary.attentionSummary.overdueInvoices.count}</p>
                  <p className="mt-1 text-sm text-muted-foreground">Late payments or missing invoice documents.</p>
                  {firstOverdueInvoice ? (
                    <p className="mt-2 text-xs text-muted-foreground">First: {firstOverdueInvoice.invoice_number}</p>
                  ) : null}
                </Link>
              ) : null}
            </div>
          </div>
        ) : null}

        {projectControlsSummary.deadlineSummary.items.length > 0 ? (
          <div className="mt-5 rounded-[0.75rem] border border-border/70 bg-background/80 p-5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-foreground">Upcoming deadlines</h3>
                <p className="mt-2 text-sm text-muted-foreground">
                  {invoiceTotalsWithheldReason ? `Most urgent first. ${invoiceTotalsWithheldReason}` : "Most urgent first."}
                </p>
              </div>
              <StatusBadge tone={projectControlsSummary.deadlineSummary.overdueCount > 0 ? "danger" : "info"}>
                {projectControlsSummary.deadlineSummary.overdueCount > 0
                  ? `${projectControlsSummary.deadlineSummary.overdueCount} overdue`
                  : projectControlsSummary.deadlineSummary.upcomingCount === 0 &&
                      projectControlsSummary.deadlineSummary.withReviewerCount > 0
                    ? `${projectControlsSummary.deadlineSummary.withReviewerCount} with reviewer`
                    : `${projectControlsSummary.deadlineSummary.upcomingCount} upcoming`}
              </StatusBadge>
            </div>
            <div className="mt-4 space-y-3">
              {projectControlsSummary.deadlineSummary.items.map((item) => (
                <Link
                  key={`${item.kind}-${item.title}-${item.deadlineAt}`}
                  href={buildProjectControlHref(item.targetId, item.targetRowId)}
                  className="flex items-start justify-between gap-3 rounded-[0.5rem] border border-border/60 bg-muted/20 px-4 py-3 transition hover:bg-muted/35"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge tone={item.tone}>{item.label}</StatusBadge>
                      <StatusBadge tone="neutral">{recordCodeLabel(item.kind)}</StatusBadge>
                    </div>
                    <p className="mt-2 text-sm font-medium text-foreground">{item.title}</p>
                    {item.detail ? <p className="mt-1 text-sm text-muted-foreground">{item.detail}</p> : null}
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-medium text-foreground">{fmtDateTime(item.deadlineAt, timeZone)}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{projectControlLinkLabel(item.targetId)}</p>
                  </div>
                </Link>
              ))}
            </div>
          </div>
        ) : null}
      </article>

      {/* Two columns, not three: the invoice register moved to this project's
          funding, where the awards it is claimed against live. */}
      <div className="grid gap-6 xl:grid-cols-2">
        <article id="project-milestones" className="module-section-surface scroll-mt-24">
          <div className="module-section-header">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-indigo-500/10 text-indigo-700 dark:text-indigo-300">
                <Target className="h-5 w-5" />
              </span>
              <div className="module-section-heading">
                <h2 className="module-section-title">Project milestones</h2>
              </div>
            </div>
          </div>
          {milestonesUnread ? null : <div className="mt-4 flex flex-wrap gap-2">
            <StatusBadge tone={projectControlsSummary.blockedMilestoneCount > 0 ? "danger" : "neutral"}>
              {projectControlsSummary.blockedMilestoneCount} blocked
            </StatusBadge>
            <StatusBadge tone={projectControlsSummary.overdueMilestoneCount > 0 ? "warning" : "info"}>
              {projectControlsSummary.overdueMilestoneCount} overdue
            </StatusBadge>
            <StatusBadge tone="neutral">{projectControlsSummary.completedMilestoneCount} complete</StatusBadge>
          </div>}
          {projectMilestonesPending ? (
            <div className="module-alert mt-5 text-sm">Milestones appear after a database update on this installation.</div>
          ) : milestones.length === 0 ? (
            <div className="module-empty-state mt-5 text-sm">
              {milestonesReadFailed
                ? "Milestones could not be read, so none are listed. This is a failed lookup, not a schedule with nothing in it."
                : "No milestones recorded yet."}
            </div>
          ) : (
            <RecordRows rows={prioritizedMilestones} visible={8} truncated={truncated?.milestones}>
              {(milestone) => (
                <div key={milestone.id} id={`project-milestone-${milestone.id}`} className="module-record-row scroll-mt-24">
                  <div className="module-record-main">
                    <div className="module-record-kicker">
                      {milestone.withdrawn ? <StatusBadge tone="neutral">{withdrawnLabel(milestone.withdrawn)}</StatusBadge> : null}
                      <StatusBadge tone={milestone.withdrawn ? "neutral" : toneForMilestoneStatus(milestone.status)}>{recordCodeLabel(milestone.status)}</StatusBadge>
                      <StatusBadge tone="neutral">{recordCodeLabel(milestone.phase_code)}</StatusBadge>
                      <StatusBadge tone="info">{recordCodeLabel(milestone.milestone_type)}</StatusBadge>
                      {/* The teammate lane. owner_label — the external-party
                          lane — still renders in its own line below. */}
                      <RecordAssigneeChip roster={assigneeRoster} assigneeUserId={milestone.assignee_user_id} />
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <h3 className="module-record-title">{milestone.title}</h3>
                        <p className="module-record-stamp">{milestone.target_date ? `Target ${fmtDateTime(milestone.target_date, timeZone)}` : "No target date"}</p>
                      </div>
                      {milestone.funding_award_id ? (
                        <p className="text-label text-muted-foreground [overflow-wrap:anywhere]">Award {submittalAwardTitle(milestone)}</p>
                      ) : null}
                      <p className="module-record-summary">{milestone.summary || milestone.notes || "No milestone summary yet."}</p>
                    </div>
                    <p className="mt-1.5 text-label text-muted-foreground">
                      {milestone.owner_label ? `${milestone.owner_label}` : ""}
                      {milestone.actual_date
                        ? `${milestone.owner_label ? " · " : ""}Actual ${fmtDateTime(milestone.actual_date, timeZone)}`
                        : milestone.status === "complete"
                          ? `${milestone.owner_label ? " · " : ""}No completion date`
                          : ""}
                    </p>
                    <div className="mt-3">
                      {/* A status saved here cannot undo the award's date, so the
                          control gives way to it. Work set by award conditions
                          keeps its own recorded outcome. */}
                      {milestone.recorded && !milestone.handoff_origin_revision_id ? (
                        <p className="text-xs text-muted-foreground">
                          Complete because the award is obligated.
                          {canWrite ? (
                            <>
                              {" "}
                              <Link href="?tab=funding" className="module-inline-action">
                                Change the date
                              </Link>
                            </>
                          ) : null}
                        </p>
                      ) : canWrite && !milestone.withdrawn ? (
                        <RecordStatusAdvanceButton
                          projectId={project.id}
                          recordId={milestone.id}
                          recordType="milestone"
                          currentStatus={(milestone.recorded ?? milestone).status}
                          completeNeedsDate={milestone.milestone_type === "obligation" && !(milestone.recorded ?? milestone).actual_date}
                          completionDateRecorded={Boolean((milestone.recorded ?? milestone).actual_date)}
                          today={today}
                        />
                      ) : null}
                    </div>
                    {/* Reassign or unassign — the chip above only READS. */}
                    <RecordAssigneeControl
                      projectId={project.id}
                      workspaceId={project.workspace_id}
                      recordId={milestone.id}
                      recordType="milestone"
                      currentAssigneeUserId={milestone.assignee_user_id}
                      canWrite={canWrite && !milestone.withdrawn}
                    />
                    <RecordEditControl
                      projectId={project.id}
                      recordId={milestone.id}
                      recordType="milestone"
                      values={{
                        title: milestone.title,
                        summary: milestone.summary,
                        targetDate: milestone.target_date,
                        ownerLabel: milestone.owner_label,
                        ...(completionDateEditable(milestone) ? { actualDate: milestone.actual_date } : {}),
                      }}
                      canWrite={canWrite && !milestone.withdrawn}
                      awardManaged={Boolean(milestone.handoff_origin_revision_id)}
                      today={today}
                    />
                  </div>
                </div>
              )}
            </RecordRows>
          )}
        </article>

        <article id="project-submittals" className="module-section-surface scroll-mt-24">
          <div className="module-section-header">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-sky-500/10 text-sky-700 dark:text-sky-300">
                <FileClock className="h-5 w-5" />
              </span>
              <div className="module-section-heading">
                <h2 className="module-section-title">Submittals</h2>
              </div>
            </div>
          </div>
          {submittalsUnread ? null : <div className="mt-4 flex flex-wrap gap-2">
            <StatusBadge tone={projectControlsSummary.overdueSubmittalCount > 0 ? "danger" : "info"}>
              {projectControlsSummary.overdueSubmittalCount} overdue
            </StatusBadge>
            <StatusBadge tone="neutral">{projectControlsSummary.pendingSubmittalCount} pending</StatusBadge>
            {projectControlsSummary.nextSubmittal ? (
              <StatusBadge tone="info">Next due {fmtDateTime(projectControlsSummary.nextSubmittal.due_date, timeZone)}</StatusBadge>
            ) : null}
          </div>}
          {projectSubmittalsPending ? (
            <div className="module-alert mt-5 text-sm">Submittals appear after a database update on this installation.</div>
          ) : submittals.length === 0 ? (
            <div className="module-empty-state mt-5 text-sm">
              {submittalsReadFailed
                ? "Submittals could not be read, so none are listed. This is a failed lookup, not a project with nothing submitted."
                : "No submittals recorded yet."}
            </div>
          ) : (
            <RecordRows rows={prioritizedSubmittals} visible={8} truncated={truncated?.submittals}>
              {(submittal) => (
                <div key={submittal.id} id={`project-submittal-${submittal.id}`} className="module-record-row scroll-mt-24">
                  <div className="module-record-main">
                    <div className="module-record-kicker">
                      {submittal.withdrawn ? <StatusBadge tone="neutral">{withdrawnLabel(submittal.withdrawn)}</StatusBadge> : null}
                      <StatusBadge tone={submittal.withdrawn ? "neutral" : toneForSubmittalStatus(submittal.status)}>{recordCodeLabel(submittal.status)}</StatusBadge>
                      <StatusBadge tone="info">{recordCodeLabel(submittal.submittal_type)}</StatusBadge>
                      {/* agency_label (below) names the REVIEWING agency; this
                          names the teammate who owes the packet. */}
                      <RecordAssigneeChip roster={assigneeRoster} assigneeUserId={submittal.assignee_user_id} />
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <h3 className="module-record-title">{submittal.title}</h3>
                        <p className="module-record-stamp">
                          {submittal.due_date
                            ? `${submittal.status === RETURNED_SUBMITTAL_STATUS ? "Due date" : "Due"} ${fmtDateTime(submittal.due_date, timeZone)}`
                            : "No due date"}
                        </p>
                      </div>
                      <p className="module-record-summary">{submittal.notes || "No submittal notes yet."}</p>
                    </div>
                    <p className="mt-1.5 text-label text-muted-foreground">
                      Review round {submittal.review_cycle}{submittal.agency_label ? ` · ${submittal.agency_label}` : ""}{submittal.reference_number ? ` · Ref ${submittal.reference_number}` : ""}{sentLabel(submittal)}
                    </p>
                    {submittal.funding_award_id ? (
                      <p className="text-label text-muted-foreground [overflow-wrap:anywhere]">Award {submittalAwardTitle(submittal)}</p>
                    ) : null}
                    <div className="mt-3">
                      <RecordStatusAdvanceButton
                        projectId={project.id}
                        recordId={submittal.id}
                        recordType="submittal"
                        currentStatus={submittal.status}
                        canWrite={canWrite && !submittal.withdrawn}
                        reviewCycle={submittal.review_cycle}
                        seen={submittal.updated_at}
                        agency={submittal.agency_label}
                        reference={submittal.reference_number}
                        timeZone={timeZone}
                        sentOn={calendarDayOf(submittal.submitted_at, timeZone)}
                        today={today}
                      />
                    </div>
                    {/* Who owes the packet can change; the chip above only READS. */}
                    <RecordAssigneeControl
                      projectId={project.id}
                      workspaceId={project.workspace_id}
                      recordId={submittal.id}
                      recordType="submittal"
                      currentAssigneeUserId={submittal.assignee_user_id}
                      canWrite={canWrite && !submittal.withdrawn}
                    />
                    <RecordEditControl
                      projectId={project.id}
                      recordId={submittal.id}
                      recordType="submittal"
                      seen={submittal.updated_at}
                      values={{
                        title: submittal.title,
                        dueDate: submittal.due_date,
                        agencyLabel: submittal.agency_label,
                        referenceNumber: submittal.reference_number,
                        fundingAwardId: submittal.funding_award_id,
                        ...(wasSent(submittal) ? { submittedOn: calendarDayOf(submittal.submitted_at, timeZone) } : {}),
                      }}
                      canWrite={canWrite && !submittal.withdrawn}
                      awardManaged={Boolean(submittal.handoff_origin_revision_id)}
                      returned={submittal.status === RETURNED_SUBMITTAL_STATUS}
                      awards={awardChoices(submittal)}
                      today={today}
                    />
                  </div>
                </div>
              )}
            </RecordRows>
          )}
        </article>

      </div>

      <article id="project-deliverables" className="module-section-surface scroll-mt-24">
        <div className="module-section-header">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
              <ClipboardCheck className="h-5 w-5" />
            </span>
            <div className="module-section-heading">
              <h2 className="module-section-title">Deliverables</h2>
            </div>
          </div>
        </div>
        {deliverableAssigneeColumnPending ? (
          <SetupPendingNotice
            className="mt-5"
            consequence="Assignees are not shown, which does not mean nobody is assigned."
          >
            This deployment is behind migration 20260811000006, so the list could not ask the
            database who is assigned.
          </SetupPendingNotice>
        ) : null}
        {deliverableReadState === "pending" ? (
          <SetupPendingNotice className="mt-5" consequence="Deliverables are unavailable. This does not establish that none exist.">
            Apply the pending project input migration before reading or adding deliverables here.
          </SetupPendingNotice>
        ) : deliverableReadState === "unreadable" ? (
          <p className="module-empty-state mt-5 text-sm" role="alert">
            Deliverables could not be read. Reload the page to try again.
          </p>
        ) : !deliverables || deliverables.length === 0 ? (
          <div className="module-empty-state mt-5 text-sm">
            No deliverables yet. <a href="#deliverable-add" className="underline underline-offset-2">Add a deliverable</a>.
          </div>
        ) : (
          <RecordRows rows={orderedDeliverables} visible={6}>
            {(deliverable) => {
              const budgetSummary = budgetSummaryByDeliverableId.get(deliverable.id) ?? null;

              return (
                <div key={deliverable.id} className="module-record-row">
                  <div className="module-record-main">
                    <div className="module-record-kicker">
                      <StatusBadge tone={toneForDeliverableStatus(deliverable.status)}>{recordCodeLabel(deliverable.status)}</StatusBadge>
                      {deliverable.owner_label ? <StatusBadge tone="neutral">{deliverable.owner_label}</StatusBadge> : null}
                      {/* Both lanes, side by side: the free-text owner above,
                          the accountable teammate here. */}
                      <RecordAssigneeChip roster={assigneeRoster} assigneeUserId={deliverable.assignee_user_id} />
                      {budgetSummary ? (
                        <>
                          <StatusBadge tone={deliverableBudgetPaceTone(budgetSummary.paceStatus)}>
                            {DELIVERABLE_PACE_LABELS[budgetSummary.paceStatus]}
                          </StatusBadge>
                          {budgetSummary.budgetAmount !== null ? (
                            <StatusBadge tone="neutral">Budget {fmtCurrency(budgetSummary.budgetAmount)}</StatusBadge>
                          ) : null}
                          {compareMoney(budgetSummary.actualToDate, 0) > 0 ? (
                            <StatusBadge tone="info">Direct spending {fmtCurrency(budgetSummary.actualToDate)}</StatusBadge>
                          ) : null}
                        </>
                      ) : null}
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <h3 className="module-record-title">{deliverable.title}</h3>
                        {deliverable.due_date ? <p className="module-record-stamp">Due {fmtDateTime(deliverable.due_date, timeZone)}</p> : null}
                      </div>
                      <p className="module-record-summary">{deliverable.summary || "No summary yet."}</p>
                    </div>
                    {/*
                      Prefill from readable deliverable fields, even when an
                      unrelated financial read withholds the calculated chips.
                      The control still sends only fields the planner touches.
                    */}
                    {canWrite ? (
                      <DeliverableUpdateControls
                        projectId={project.id}
                        deliverableId={deliverable.id}
                        currentStatus={deliverable.status}
                        currentBudgetAmount={parseOptionalAmount(deliverable.budget_amount)}
                        currentPercentComplete={parseOptionalAmount(deliverable.percent_complete)}
                      />
                    ) : null}
                    {/*
                      Reassignment. `assignee_user_id` is UNDEFINED here when the
                      projection could not ask for it (the panel discloses that
                      once, above), and the control renders nothing rather than
                      offering "Unassigned" as an answer nobody gave.
                    */}
                    <RecordAssigneeControl
                      projectId={project.id}
                      workspaceId={project.workspace_id}
                      recordId={deliverable.id}
                      recordType="deliverable"
                      currentAssigneeUserId={deliverable.assignee_user_id}
                      canWrite={canWrite}
                    />
                    <RecordEditControl
                      projectId={project.id}
                      recordId={deliverable.id}
                      recordType="deliverable"
                      values={{ title: deliverable.title, summary: deliverable.summary, dueDate: deliverable.due_date, ownerLabel: deliverable.owner_label }}
                      canWrite={canWrite}
                    />
                  </div>
                </div>
              );
            }}
          </RecordRows>
        )}
      </article>
    </>
  );
}
