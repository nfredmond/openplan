import { fundingCommands, fundingCommandHref, queueDepth, queueNotice } from "@/lib/assistant/workspace-queue";
import {
  findAssistantAction,
  getAssistantActions,
  type AssistantPreview,
  type AssistantResponse,
} from "@/lib/assistant/catalog";
import { ASSISTANT_READ_SUBJECTS, type AssistantContextReadFailure } from "@/lib/assistant/context";
import type {
  AssistantContext,
  AssistantModuleLaneSummary,
  ModelAssistantContext,
  PlanAssistantContext,
  ProgramAssistantContext,
  ProjectAssistantContext,
  RtpRegistryAssistantContext,
  RtpAssistantContext,
  ReportAssistantContext,
  RunAssistantContext,
  ScenarioAssistantContext,
  WorkspaceAssistantContext,
} from "@/lib/assistant/context";
import { applyLocalConsoleStateToResponse, type AssistantLocalConsoleState } from "@/lib/assistant/local-console-state";
import { MANAGED_RUN_MODE_DEFINITIONS } from "@/lib/models/run-modes";
import { LINK_VALIDATION_NOT_SUPPORTED_CAVEAT } from "@/lib/models/zone-resolution";
import { buildAssistantOperations, pendingAssistantFundingLead, programReimbursementReview } from "@/lib/assistant/operations";
import {
  resolveRtpPacketWorkPostureFromCounts,
  resolveRtpPacketWorkPostureFromFreshnessLabel,
} from "@/lib/assistant/rtp-packet-posture";
import { buildMetricDeltas } from "@/lib/analysis/compare";
import { replyLink } from "@/lib/assistant/reply-links";
import { buildInvoicingHref } from "@/lib/invoicing/triage-links";
import { resolveWorkspaceCommandHref } from "@/lib/operations/grants-links";
import { describeFundingDeadlines, FUNDING_CLOSING_SOON_WINDOW_DAYS, fundingDaysUntil } from "@/lib/operations/funding-decision-status";
import { COVERAGE_STATE_COPY } from "@/lib/safety/client-types";
import { formatWorkDeadlineDate } from "@/lib/work/deadlines";
import { describeRtpFiscalConstraint } from "@/lib/rtp/fiscal-constraint";
import type { WorkspaceCommandQueueItem, WorkspaceOperationsSummary } from "@/lib/operations/workspace-summary";
import { getReportPacketFreshness } from "@/lib/reports/catalog";
import { PACKET_FRESHNESS_LABELS } from "@/lib/reports/packet-labels";
import { formatMoney } from "@/lib/money/format";
import { scoreValueForPresentation } from "@/lib/analysis/score-presentation";

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function formatCurrency(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return "$0";
  }
  return formatMoney(value, { precision: "whole" });
}

type AssistantFunding = ProjectAssistantContext["fundingSummary"] | ProgramAssistantContext["fundingSummary"];

function reimbursementNote(funding: AssistantFunding) {
  if (funding.reimbursementNote) return funding.reimbursementNote;
  if (funding.awardCount > 0 && !Number.isFinite(funding.uninvoicedAwardAmount)) {
    return "Reimbursement availability is unassessed. Check the award and invoice records before using the balance.";
  }
  return null;
}

function uninvoicedEvidence(funding: AssistantFunding) {
  if (Number.isFinite(funding.uninvoicedAwardAmount)) return formatCurrency(funding.uninvoicedAwardAmount);
  return reimbursementNote(funding) ? "Unassessed" : "None";
}

function formatDateTime(value: string | null | undefined): string {
  if (!value) return "Unknown";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString("en-US");
}

function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function formatRtpFundingBackedReleaseReviewPressure(count: number): string {
  return `${count} RTP ${count === 1 ? "packet lists" : "packets list"} projects with funding still to settle.`;
}

function isRtpFundingReviewRoutedThroughGrants(context: {
  operationsSummary: {
    nextCommand: { key: string; moduleKey?: string | null } | null;
    counts: { rtpFundingReviewPackets: number };
  };
}): boolean {
  return (
    context.operationsSummary.counts.rtpFundingReviewPackets > 0 &&
    context.operationsSummary.nextCommand?.key === "review-current-report-packets" &&
    context.operationsSummary.nextCommand.moduleKey === "grants"
  );
}

function hasRtpFundingBackedReleaseReviewPressure(context: { operationsSummary: WorkspaceOperationsSummary }): boolean {
  return context.operationsSummary.counts.rtpFundingReviewPackets > 0;
}

type StageGateSummary = ProjectAssistantContext["stageGateSummary"];

/**
 * The gate counts, in the words the rest of the lane uses.
 *
 * "not-started" was a claim about the PROJECT — that its gates had not been
 * begun. The board never knew that. It knows whether a DECISION was recorded,
 * and a gate can be well under way with no verdict logged, which is why
 * `src/lib/stage-gates/summary.ts` labels it "No decision recorded". The
 * assistant speaks to the same planner about the same board and may not use a
 * stronger word for it than the board does.
 */
function describeStageGateCounts(summary: StageGateSummary): string {
  if (!summary.decisionsRead.readable) {
    return `Stage-gate decisions could not be read (${summary.decisionsRead.reason}), so pass, hold, and no-decision counts are unknown here.`;
  }

  return `Stage-gate pass / hold / no decision recorded: ${summary.passCount}/${summary.holdCount}/${summary.notStartedCount}`;
}

/**
 * What to say when `blockedGate` is null.
 *
 * Null means one of two entirely different things: the log was read and holds
 * no HOLD, or the log did not load and nothing about holds is established. The
 * assistant is the surface most likely to have that restated in a meeting, so
 * the second one may never borrow the first one's sentence.
 */
function describeAbsentStageGateHold(summary: StageGateSummary, absentSentence: string): string {
  if (!summary.decisionsRead.readable) {
    return `Whether any stage gate is on hold is unknown for this project: the decision log could not be read (${summary.decisionsRead.reason}).`;
  }

  return absentSentence;
}

// ---------------------------------------------------------------------------
// A COUNT DERIVED FROM A FAILED READ MAY NOT BE SPOKEN
// ---------------------------------------------------------------------------

/**
 * Any context, seen only through the reads that failed while it loaded.
 *
 * `context.ts` collects those by name (`ASSISTANT_READ_SUBJECTS`) because a
 * Supabase read answers `null` for both "there is nothing here" and "this query
 * failed", and everything below turns those values into sentences a planner
 * repeats in a meeting: "0 chapters are ready for review", "No funding
 * opportunities are linked to this project yet", "Linked projects: 0". Said
 * over a dropped connection or a revoked grant, each of those is a false
 * statement about an agency's own work — and this surface is the one that then
 * feeds a grant narrative or an RTP chapter.
 */
type ContextWithReadFailures = { unreadable?: AssistantContextReadFailure[] };

/** The failure for any of these lanes, or null when they all answered. */
function readFailure(
  context: ContextWithReadFailures,
  ...subjects: string[]
): AssistantContextReadFailure | null {
  for (const failure of context.unreadable ?? []) {
    if (subjects.includes(failure.label)) return failure;
  }
  return null;
}

/**
 * A stat tile's value, or "Unknown".
 *
 * A tile has room for a word, not a caveat — the same call
 * `buildProjectPreview` already makes for an unreadable stage-gate board.
 */
function statCount(context: ContextWithReadFailures, value: number, ...subjects: string[]): string {
  return readFailure(context, ...subjects) ? "Unknown" : `${value}`;
}

/**
 * What to say INSTEAD of a count, when the count's read failed.
 *
 * `what` names the thing in the sentence's own words and in lower case, because
 * it lands mid-sentence: "chapter progress for this cycle", "the funding picture
 * for this project". The lead word is "Unknown" so a reader skimming a fact list
 * cannot mistake the line for a finding.
 */
function unknownBecauseUnread(failure: AssistantContextReadFailure, what: string): string {
  return `Unknown: ${what}. OpenPlan could not read ${failure.label} (${failure.message}).`;
}

/**
 * The disclosure every preview and response carries when any read failed.
 *
 * WHY A BLANKET LINE AS WELL AS THE PER-SENTENCE FIXES BELOW. The per-sentence
 * work is finite and this file is not: there are roughly a hundred count
 * sentences across ten surfaces, and the lanes fixed by name below are the ones
 * whose reads this pass audited. For every other lane the honest minimum is to
 * tell the reader which reads did
 * not land, so an empty value elsewhere is not taken as a finding. It leads the
 * facts and the findings because a caveat nobody reaches is not a caveat.
 *
 * It is deliberately NOT `ReadFailureLog.describe()`, which is written in a
 * page's voice ("This page could not read…"). Only a planner reads these
 * replies: the AI's own grounding is written in `chat-context.ts`.
 */
function describeReadFailures(context: ContextWithReadFailures): string | null {
  const failures = context.unreadable ?? [];
  if (failures.length === 0) return null;

  const labels = failures.map((failure) => failure.label);
  const listed =
    labels.length === 1 ? labels[0] : `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;

  return (
    `OpenPlan could not read ${listed}. Treat ${labels.length === 1 ? "it" : "them"} as unknown, not zero, and try again. ` +
    `The database reported: ${failures.map((failure) => `${failure.label}: ${failure.message}`).join("; ")}.`
  );
}

function withPreviewReadFailureDisclosure(
  context: ContextWithReadFailures,
  preview: AssistantPreview
): AssistantPreview {
  const disclosure = describeReadFailures(context);
  return disclosure ? { ...preview, facts: [disclosure, ...preview.facts] } : preview;
}

function withResponseReadFailureDisclosure(
  context: ContextWithReadFailures,
  response: AssistantResponse
): AssistantResponse {
  const disclosure = describeReadFailures(context);
  if (!disclosure) return response;

  return {
    ...response,
    findings: [disclosure, ...response.findings],
  };
}

function metricLabel(metrics: Record<string, unknown>, key: string): string {
  const value = ["overallScore", "accessibilityScore", "safetyScore", "equityScore"].includes(key)
    ? scoreValueForPresentation(metrics, key as import("@/lib/analysis/score-presentation").HeadlineScoreKey)
    : asNumber(metrics[key]);
  return value === null ? "N/A" : `${value}`;
}

function packetPressure(summary: WorkspaceOperationsSummary): string {
  const count = summary.counts.reportRefreshRecommended + summary.counts.reportNoPacket;
  if (!summary.readNotice) return String(count);
  return count > 0 ? `${count} visible` : "Unassessed";
}

/** Counts as words, leaving out every zero. */
function countList(parts: Array<[count: number, words: string]>): string {
  return parts.filter(([count]) => count > 0).map(([count, words]) => `${count} ${words}`).join(", ");
}

/** The one item to start with, and where to open it. */
function workspaceNextItem(context: WorkspaceAssistantContext): { title: string; detail: string; href: string } | null {
  const { nextCommand, counts } = context.operationsSummary;
  if (!nextCommand) return null;
  const href = resolveWorkspaceCommandHref(nextCommand);
  if (nextCommand.key === "review-current-report-packets" && counts.rtpFundingReviewPackets > 0) {
    return {
      title: "Settle funding for RTP packets",
      detail: `${counts.rtpFundingReviewPackets} RTP ${counts.rtpFundingReviewPackets === 1 ? "packet lists" : "packets list"} projects with funding still to settle.`,
      href,
    };
  }
  return { title: nextCommand.title, detail: nextCommand.detail, href };
}

/** How much is waiting, or that part of it could not be read. */
function workspaceWaitingLine(context: WorkspaceAssistantContext): string {
  const { counts, readNotice } = context.operationsSummary;
  const waiting = counts.queueDepth;
  if (waiting > 0) return `${pluralize(waiting, "item")} ${waiting === 1 ? "needs" : "need"} attention.`;
  return queueNotice(context.operationsSummary)
    ? readNotice
      ? "OpenPlan could not read every record, so it cannot say whether anything needs attention."
      : "Reimbursements need a check."
    : "No work is waiting in this workspace.";
}

/** Each kind of open funding work that is not empty, most urgent first. */
function workspaceFundingItems(context: WorkspaceAssistantContext): Array<{ key: string; line: string; step: string }> {
  const { counts } = context.operationsSummary;
  const commands = fundingCommands(context.operationsSummary);
  const relinkBadge = commands.invoiceRelinkCommand?.badges[0]?.value;
  const relinks = typeof relinkBadge === "number" ? relinkBadge : 0;
  const projects = (count: number, one: string, many: string) => `${pluralize(count, "project")} ${count === 1 ? one : many}`;
  const open = (command: WorkspaceCommandQueueItem | undefined) => {
    const href = fundingCommandHref(command);
    return replyLink(command?.targetProjectName ?? (href.startsWith("/grants") ? "Grants" : "Projects"), href);
  };
  const items: Array<[count: number, command: WorkspaceCommandQueueItem | undefined, line: string, step: string]> = [
    [
      counts.projectFundingNeedAnchorProjects,
      commands.fundingAnchorCommand,
      projects(counts.projectFundingNeedAnchorProjects, "has grant records but no funding target.", "have grant records but no funding target."),
      "Record the funding target",
    ],
    [
      counts.projectFundingSourcingProjects,
      commands.fundingSourcingCommand,
      projects(counts.projectFundingSourcingProjects, "has a funding target but no grants attached.", "have a funding target but no grants attached."),
      "Add grants that could fit",
    ],
    [
      counts.projectFundingDecisionProjects,
      commands.fundingDecisionCommand,
      counts.projectFundingDecisionProjects === 1 && commands.fundingDecisionCommand
        ? commands.fundingDecisionCommand.detail
        : projects(counts.projectFundingDecisionProjects, "has grants attached but none marked pursue.", "have grants attached but none marked pursue."),
      "Decide pursue or skip",
    ],
    [
      counts.projectFundingAwardRecordProjects,
      commands.fundingAwardRecordCommand,
      projects(counts.projectFundingAwardRecordProjects, "has a grant marked awarded, or with award documents, but no award record.", "have grants marked awarded, or with award documents, but no award record."),
      "Record the award",
    ],
    [
      relinks,
      commands.invoiceRelinkCommand,
      `${projects(relinks, "has a possible invoice award link", "have possible invoice award links")} to review. This suggestion does not authorize a link.`,
      "Confirm eligibility, award terms and responsible approval before linking",
    ],
    [
      counts.projectFundingReimbursementStartProjects,
      commands.reimbursementStartCommand,
      projects(counts.projectFundingReimbursementStartProjects, "has awards but no reimbursement packet.", "have awards but no reimbursement packet."),
      "Start the first reimbursement packet",
    ],
    [
      counts.projectFundingReimbursementActiveProjects,
      commands.reimbursementAdvanceCommand,
      projects(counts.projectFundingReimbursementActiveProjects, "has awards not fully invoiced.", "have awards not fully invoiced."),
      "Continue the reimbursement",
    ],
    [
      counts.projectFundingGapProjects,
      commands.fundingGapCommand,
      projects(counts.projectFundingGapProjects, "still has a gap after the grants being pursued.", "still have a gap after the grants being pursued."),
      "Look at the gap",
    ],
  ];
  return items
    .filter(([count]) => count > 0)
    .map(([, command, line, step]) => ({ key: command?.key ?? step, line, step: `${step}: ${open(command)}.` }));
}

function buildWorkspacePreview(context: WorkspaceAssistantContext): AssistantPreview {
  const { readNotice, reimbursementNotice, counts, fundingGapUnassessed } = context.operationsSummary;
  const next = workspaceNextItem(context);
  const funding = workspaceFundingItems(context).find((item) => item.key !== context.operationsSummary.nextCommand?.key);
  const latestRun = context.recentRuns[0];

  return {
    kind: context.kind,
    title: context.kind === "analysis_studio" ? "Analysis Studio" : context.workspace.name ?? "Your workspace",
    summary: context.currentRun ? `You are viewing ${context.currentRun.title}. ${workspaceWaitingLine(context)}` : workspaceWaitingLine(context),
    stats: [
      { label: "Workspace", value: context.workspace.name ?? "Current" },
      { label: "Queue", value: queueDepth(context.operationsSummary) },
      { label: "Packet pressure", value: packetPressure(context.operationsSummary) },
      { label: "Gap projects", value: fundingGapUnassessed ? "Unassessed" : `${counts.projectFundingGapProjects}` },
    ],
    facts: [
      context.recentProject ? `Latest project: ${describeProjectState(context.recentProject)}` : "No projects yet.",
      context.currentRun
        ? `Current run: ${context.currentRun.title}, overall score ${metricLabel(context.currentRun.metrics, "overallScore")}.`
        : latestRun
          ? `Latest analysis: ${latestRun.title}.`
          : null,
      context.baselineRun ? `Compared with: ${context.baselineRun.title}.` : null,
      funding?.line ?? null,
      readNotice,
      reimbursementNotice,
    ].filter((fact): fact is string => Boolean(fact)),
    operatorCue: next
      ? { label: "What to do next", ...next }
      : readNotice || reimbursementNotice
        ? undefined
        : { label: "What to do next", title: "Open your projects", detail: "Start or update a project record.", href: "/projects" },
    quickLinks: buildAssistantOperations(context),
    suggestedActions: getAssistantActions(context.kind),
  };
}

/** A project's name with its status and phase, in ordinary words. */
function describeProjectState(project: {
  name: string;
  status: string | null | undefined;
  deliveryPhase: string | null | undefined;
}): string {
  const words = (value: string) => value.replace(/_/g, " ").toLowerCase();
  return `${[
    project.name,
    project.status ? words(project.status) : null,
    project.deliveryPhase ? `${words(project.deliveryPhase)} phase` : null,
  ].filter(Boolean).join(", ")}.`;
}

/** A module page opens on its own brief, not on the workspace's advice. */
function buildModulePreview(context: WorkspaceAssistantContext): AssistantPreview {
  const brief = buildModuleLaneResponse(context, "brief");
  return {
    kind: context.kind,
    title: brief.title,
    summary: brief.summary,
    stats: [],
    facts: brief.findings,
    operatorCue: brief.nextSteps[0] ? { label: "What to do next", title: brief.nextSteps[0], detail: "" } : undefined,
    quickLinks: buildAssistantOperations(context),
    suggestedActions: getAssistantActions(context.kind),
  };
}

const fundingOpportunityFallback = "OpenPlan could not count the funding opportunities here. Check the full list before choosing what to pursue.";

function fundingOpportunitiesUnassessed(context: ProjectAssistantContext | ProgramAssistantContext): boolean {
  return context.fundingSummary.opportunityCount === null
    || Boolean(context.fundingSummary.opportunitiesUnavailable)
    || Boolean(readFailure(context, ASSISTANT_READ_SUBJECTS.fundingOpportunities));
}

function unassessedFundingResponse(
  context: ProjectAssistantContext | ProgramAssistantContext,
  workflowId: string,
  label: string
): AssistantResponse {
  // The invoice and award reads are independent of the opportunity register.
  const reimbursement = reimbursementNote(context.fundingSummary);
  return {
    workflowId, label, title: "Check the funding list", summary: fundingOpportunityFallback,
    findings: reimbursement ? [reimbursement] : [],
    nextSteps: [`Open the ${replyLink("funding opportunities", fundingListHref(context))}.`],
    evidence: fundingEvidence(context),
    quickLinks: buildAssistantOperations(context),
  };
}

type FundingRecordContext = ProjectAssistantContext | ProgramAssistantContext;

/** Invoice facts, which a program may state only for awards on its own primary project. */
function invoiceFacts(context: FundingRecordContext) {
  if (context.kind === "program") return programReimbursementReview(context);
  return { projectForAwards: context.project, reimbursementPacketCount: context.fundingSummary.reimbursementPacketCount, exactInvoiceAwardRelink: context.fundingSummary.exactInvoiceAwardRelink };
}

/** A call can have award documents before anyone marks it awarded, so this says both. */
function missingAwardRecords(count: number): string {
  return `${pluralize(count, "grant")} marked awarded, or with award documents, ${count === 1 ? "has" : "have"} no award record.`;
}

/** What the funding records say, most urgent first. Zeros are left out. */
function fundingLines(context: FundingRecordContext): string[] {
  const funding = context.fundingSummary;
  const { projectForAwards, reimbursementPacketCount, exactInvoiceAwardRelink } = invoiceFacts(context);
  const overdue = funding.overdueDecisionCount ?? 0;
  const closingSoon = funding.closingSoonCount ?? 0;
  const awardRecords = funding.awardRecordCount ?? 0;
  const uninvoiced = funding.uninvoicedAwardAmount ?? 0;
  const lead = pendingAssistantFundingLead(funding);
  return [
    overdue > 0
      ? `${pluralize(overdue, "funding decision")} ${overdue === 1 ? "is" : "are"} overdue.${funding.leadOverdueOpportunity ? ` Decide ${funding.leadOverdueOpportunity.title} first.` : ""}`
      : null,
    closingSoon > 0
      ? `${pluralize(closingSoon, "funding opportunity", "funding opportunities")} ${closingSoon === 1 ? "has" : "have"} a deadline within ${FUNDING_CLOSING_SOON_WINDOW_DAYS} days.${funding.leadClosingOpportunity ? ` ${funding.leadClosingOpportunity.title} is first.` : ""}`
      : null,
    funding.activePursueCount === 0 && lead && lead.id !== funding.leadOverdueOpportunity?.id
      ? `Next to decide: ${lead.title}.`
      : null,
    funding.awardRecordsUnavailable
      ? "OpenPlan could not check whether every awarded grant has an award record."
      : awardRecords > 0
        ? `${missingAwardRecords(awardRecords)}${funding.leadAwardOpportunity ? ` Start with ${funding.leadAwardOpportunity.title}.` : ""}`
        : null,
    exactInvoiceAwardRelink
      ? "One suggested invoice award link needs review. Verify eligibility and award terms and get human approval before linking."
      : null,
    uninvoiced > 0
      ? `${formatCurrency(uninvoiced)} awarded and not yet invoiced.${(reimbursementPacketCount ?? 0) > 0 ? ` ${pluralize(reimbursementPacketCount ?? 0, "reimbursement packet")} started.` : ""}`
      : null,
    reimbursementNote(funding)
      ?? (funding.awardCount > 0 && uninvoiced === 0 && funding.uninvoicedAwardAmount !== null
        ? "Every linked award is fully invoiced."
        : null),
    funding.awardCount > 0 && !projectForAwards ? "These awards are not all on the primary project. Check each one in Grants." : null,
    funding.fundingNeedAmount !== null
      ? `${context.kind === "program" ? "Project funding target" : "Funding target"}: ${formatCurrency(funding.fundingNeedAmount)}.`
      : context.kind === "project" ? "No funding target is recorded." : null,
    funding.fundingNeedAmount === null
      ? null
      : funding.gapAmount === null
        ? "The funding gap could not be worked out."
        : funding.gapAmount > 0
          ? `Still uncovered after ${context.kind === "program" ? "this program's " : ""}awards and grants being pursued: ${formatCurrency(funding.gapAmount)}.`
          : null,
  ].filter((line): line is string => Boolean(line));
}

/** The funding step that comes first, or null when nothing is waiting. */
function fundingStep(context: FundingRecordContext): { title: string; detail: string; href: string } | null {
  const { projectForAwards, reimbursementPacketCount, exactInvoiceAwardRelink } = invoiceFacts(context);
  const opportunities = fundingListHref(context);
  const invoices = projectForAwards ? `/projects/${projectForAwards.id}#project-invoices` : "/grants#grants-awards-reimbursement";
  if (fundingOpportunitiesUnassessed(context)) {
    return { title: "Check the funding list", detail: fundingOpportunityFallback, href: opportunities };
  }
  const funding = context.fundingSummary;
  const overdue = funding.overdueDecisionCount ?? 0;
  const closingSoon = funding.closingSoonCount ?? 0;
  const awardRecords = funding.awardRecordCount ?? 0;
  const uninvoiced = funding.uninvoicedAwardAmount ?? 0;
  if (overdue > 0) {
    return {
      title: funding.leadOverdueOpportunity ? `Decide on ${funding.leadOverdueOpportunity.title}` : "Decide pursue or skip",
      detail: `${pluralize(overdue, "funding decision")} ${overdue === 1 ? "is" : "are"} overdue. Choose pursue or skip.`,
      href: opportunities,
    };
  }
  if (closingSoon > 0) {
    return {
      title: funding.leadClosingOpportunity ? `Check the deadline for ${funding.leadClosingOpportunity.title}` : "Check funding deadlines",
      detail: `${pluralize(closingSoon, "funding opportunity", "funding opportunities")} ${closingSoon === 1 ? "has" : "have"} a deadline within ${FUNDING_CLOSING_SOON_WINDOW_DAYS} days.`,
      href: opportunities,
    };
  }
  if (awardRecords > 0) {
    return {
      title: funding.leadAwardOpportunity ? `Record the award for ${funding.leadAwardOpportunity.title}` : "Record the award",
      detail: missingAwardRecords(awardRecords),
      href: opportunities,
    };
  }
  if (exactInvoiceAwardRelink) {
    return {
      title: "Review proposed invoice award link",
      detail: "Verify eligibility and award terms and get human approval before linking.",
      href: invoices,
    };
  }
  if (funding.awardCount > 0 && uninvoiced > 0) {
    return {
      title: `Invoice the remaining ${formatCurrency(uninvoiced)}`,
      detail: !projectForAwards
        ? "Review each program award and its invoices in Grants before choosing a project."
        : (reimbursementPacketCount ?? 0) > 0 ? "A reimbursement packet is started." : "No reimbursement packet is started yet.",
      href: invoices,
    };
  }
  const lead = pendingAssistantFundingLead(funding);
  if (lead && funding.activePursueCount === 0) {
    return { title: `Decide on ${lead.title}`, detail: "Choose pursue or skip.", href: opportunities };
  }
  if (funding.fundingNeedAmount !== null && funding.opportunityCount === 0) {
    return {
      title: "Add a first funding opportunity",
      detail: `${context.kind === "program" ? "The linked project" : "The project"} needs ${formatCurrency(funding.fundingNeedAmount)} and has no grants attached.`,
      href: opportunities,
    };
  }
  if (funding.gapAmount !== null && funding.gapAmount > 0) {
    return {
      title: `Close the ${formatCurrency(funding.gapAmount)} funding gap`,
      detail: "This is what is left after awards and grants being pursued.",
      href: opportunities,
    };
  }
  return null;
}

function fundingListHref(context: FundingRecordContext): string {
  return context.kind === "project"
    ? `/projects/${context.project.id}#project-funding-opportunities`
    : `/programs/${context.program.id}#program-funding-opportunities`;
}

/** The counts behind a funding answer. An unread count says so; a zero is left out. */
function fundingEvidence(context: FundingRecordContext): string[] {
  const funding = context.fundingSummary;
  const unread = fundingOpportunitiesUnassessed(context);
  return [
    `Funding opportunities: ${unread ? "Unknown" : funding.opportunityCount}`,
    ...(!unread && (funding.pursueCount ?? 0) > 0 ? [`Pursue decisions: ${funding.pursueCount}`] : []),
    ...(unread || funding.awardRecordsUnavailable
      ? ["Award records needed: Unassessed"]
      : (funding.awardRecordCount ?? 0) > 0 ? [`Award records needed: ${funding.awardRecordCount}`] : []),
    `Uninvoiced awards: ${uninvoicedEvidence(funding)}`,
    ...(context.kind === "program"
      ? [`Primary project reimbursement packets: ${context.fundingSummary.reimbursementPacketCount ?? "Unassessed"}`]
      : []),
    ...(unread || (funding.fundingNeedAmount !== null && funding.gapAmount === null) ? ["Funding gap: Unknown"] : []),
  ];
}

function buildFundingResponse(context: FundingRecordContext, workflowId: string, label: string): AssistantResponse {
  if (fundingOpportunitiesUnassessed(context)) return unassessedFundingResponse(context, workflowId, label);
  const funding = context.fundingSummary;
  const linked = funding.opportunityCount ?? 0;
  const step = fundingStep(context);
  const states = countList([[funding.openCount ?? 0, "open or upcoming"], [funding.pursueCount ?? 0, "marked pursue"]]);
  const listHref = fundingListHref(context);
  const uninvoiced = funding.uninvoicedAwardAmount ?? 0;
  const { projectForAwards } = invoiceFacts(context);
  const invoicesHref = projectForAwards ? `/projects/${projectForAwards.id}#project-invoices` : "/grants#grants-awards-reimbursement";
  return {
    workflowId,
    label,
    title: `Funding for ${context.kind === "project" ? context.project.name : context.program.title}`,
    summary: linked > 0
      ? `${pluralize(linked, "funding opportunity", "funding opportunities")} linked${states ? `: ${states}` : ""}.`
      : `No funding opportunities are linked to this ${context.kind}.`,
    findings: fundingLines(context),
    nextSteps: [
      step
        ? `${step.title}: open the ${replyLink(step.href === listHref ? "funding opportunities" : "awards and invoices", step.href)}.${step.href === listHref ? "" : ` ${step.detail}`}`
        : context.kind === "project" && funding.fundingNeedAmount === null
          ? `Set the funding target in ${replyLink("the project", `/projects/${context.project.id}`)}.`
          : `Check the ${replyLink("funding opportunities", listHref)}.`,
      ...(uninvoiced > 0 && step?.href === listHref
        ? [`Then invoice the remaining ${formatCurrency(uninvoiced)}: open the ${replyLink("awards and invoices", invoicesHref)}.`]
        : []),
    ],
    evidence: fundingEvidence(context),
    quickLinks: buildAssistantOperations(context),
  };
}

/** The one thing to do next on a project: a held gate, then funding, then open risks and issues. */
function projectNextStep(context: ProjectAssistantContext): { title: string; detail: string; href: string } {
  const base = `/projects/${context.project.id}`;
  const gate = context.stageGateSummary.blockedGate;
  if (gate) {
    return { title: `Clear the hold on ${gate.name}`, detail: gate.rationale || "This stage gate is on hold.", href: `${base}#project-governance` };
  }
  const funding = fundingStep(context);
  if (funding) return funding;

  const controlFailure = readFailure(
    context,
    ASSISTANT_READ_SUBJECTS.projectRisks,
    ASSISTANT_READ_SUBJECTS.projectIssues,
    ASSISTANT_READ_SUBJECTS.projectDeliverables,
    ASSISTANT_READ_SUBJECTS.projectDecisions,
    ASSISTANT_READ_SUBJECTS.projectMeetings
  );
  if (controlFailure) {
    return {
      title: "Check the project records",
      detail: unknownBecauseUnread(controlFailure, "the current risks, issues and deliverables"),
      href: base,
    };
  }
  const { risks, issues } = context.counts;
  if (risks + issues > 0) {
    return {
      title: "Review open risks and issues",
      detail: `${countList([[risks, risks === 1 ? "risk" : "risks"], [issues, issues === 1 ? "issue" : "issues"]])} on record.`,
      href: `${base}#${risks > 0 ? "project-risks" : "project-issues"}`,
    };
  }
  const nextGate = context.stageGateSummary.decisionsRead.readable ? context.stageGateSummary.nextGate : null;
  return nextGate
    ? { title: `Prepare for ${nextGate.name}`, detail: "This is the next stage gate.", href: `${base}#project-governance` }
    : { title: "Open the project", detail: "No holds, funding deadlines, risks or issues are on record.", href: base };
}

function buildProjectPreview(context: ProjectAssistantContext): AssistantPreview {
  const { counts, fundingSummary: funding, stageGateSummary } = context;
  const opportunitiesUnavailable = fundingOpportunitiesUnassessed(context);
  const fundingFailure = readFailure(context, ASSISTANT_READ_SUBJECTS.fundingOpportunities);
  const recordsFailure = readFailure(
    context,
    ASSISTANT_READ_SUBJECTS.projectDeliverables,
    ASSISTANT_READ_SUBJECTS.projectDecisions,
    ASSISTANT_READ_SUBJECTS.projectMeetings
  );
  const datasetsFailure = readFailure(context, ASSISTANT_READ_SUBJECTS.linkedDatasets);
  const runsFailure = readFailure(context, ASSISTANT_READ_SUBJECTS.recentRuns);
  const records = countList([
    [counts.deliverables, counts.deliverables === 1 ? "deliverable" : "deliverables"],
    [counts.decisions, counts.decisions === 1 ? "decision" : "decisions"],
    [counts.meetings, counts.meetings === 1 ? "meeting" : "meetings"],
  ]);

  return {
    kind: context.kind,
    title: context.project.name,
    summary: describeProjectState(context.project),
    stats: [
      { label: "Status", value: context.project.status },
      { label: "Open risks", value: statCount(context, counts.risks, ASSISTANT_READ_SUBJECTS.projectRisks) },
      { label: "Funding", value: opportunitiesUnavailable ? "Unknown" : `${funding.opportunityCount}` },
      {
        label: "Blocked gate",
        value: stageGateSummary.blockedGate?.name
          ?? (stageGateSummary.decisionsRead.readable ? "No hold gate" : "Gate log not readable"),
      },
    ],
    facts: [
      ...(fundingFailure
        ? [unknownBecauseUnread(fundingFailure, "the funding picture for this project")]
        : opportunitiesUnavailable
          ? [fundingOpportunityFallback, reimbursementNote(funding)]
          : (funding.opportunityCount ?? 0) > 0 || funding.awardCount > 0 || funding.fundingNeedAmount !== null
            ? fundingLines(context)
            : ["No funding opportunities are linked to this project."]),
      recordsFailure
        ? unknownBecauseUnread(recordsFailure, "the project's deliverables, decisions and meetings")
        : records ? `${records} on record.` : "No deliverables, decisions or meetings are on record.",
      context.jurisdictionReadiness
        ? `${context.jurisdictionReadiness.jurisdiction.label} readiness: ${context.jurisdictionReadiness.reports.map((report) => `${report.job.label} is ${report.statusLabel.toLowerCase()}`).join("; ")}.`
        : null,
      datasetsFailure
        ? unknownBecauseUnread(datasetsFailure, "the datasets linked to this project")
        : counts.linkedDatasets > 0 ? `${pluralize(counts.linkedDatasets, "dataset")} linked.` : null,
      runsFailure ? unknownBecauseUnread(runsFailure, "recent analysis runs") : null,
    ].filter((fact): fact is string => Boolean(fact)),
    operatorCue: { label: "What to do next", ...projectNextStep(context) },
    quickLinks: buildAssistantOperations(context),
    suggestedActions: getAssistantActions(context.kind),
  };
}

function buildRtpRegistryPreview(context: RtpRegistryAssistantContext): AssistantPreview {
  const rtpFundingReviewCount = context.operationsSummary.counts.rtpFundingReviewPackets;
  const grantsRoutedRtpFundingReview = isRtpFundingReviewRoutedThroughGrants(context);
  const rtpFundingReviewPressure = formatRtpFundingBackedReleaseReviewPressure(rtpFundingReviewCount);
  const registryPacketPosture = resolveRtpPacketWorkPostureFromCounts({
    noPacketCount: context.counts.noPacketCount,
    refreshRecommendedCount: context.counts.refreshRecommendedCount,
  });
  const registryPosture =
    registryPacketPosture === "generate"
      ? {
          title: "First packet queue is live",
          detail: `${context.counts.noPacketCount} RTP cycle${context.counts.noPacketCount === 1 ? " still needs" : "s still need"} a first generated packet, so generate work outranks refresh or release-review work right now.`,
          summary: `Working from the RTP cycle registry, with generate work currently outranking refresh and release-review work across the visible cycles.`,
        }
      : registryPacketPosture === "refresh"
        ? {
            title: "Refresh queue is live",
            detail: `${context.counts.refreshRecommendedCount} RTP cycle packet${context.counts.refreshRecommendedCount === 1 ? " needs" : "s need"} refresh, so refreshing stale packets is the main work right now.`,
            summary: `Working from the RTP cycle registry, with refresh work currently outranking generate and release-review work across the visible cycles.`,
          }
        : {
            title: "Release-review queue is live",
            detail: hasRtpFundingBackedReleaseReviewPressure(context)
              ? rtpFundingReviewPressure
              : context.recommendedCycle
              ? `${context.recommendedCycle.title} is the cycle that most needs a release review.`
              : "The visible RTP packet queue is materially current enough that release review is now the main work across the registry.",
            summary: `Working from the RTP cycle registry, with release-review work currently outranking generate and refresh work across the visible cycles.`,
          };

  return {
    kind: context.kind,
    title: `${context.workspace.name ?? "Workspace"} RTP registry`,
    summary: registryPosture.summary,
    stats: [
      { label: "Cycles", value: `${context.counts.cycles}` },
      { label: "Public review", value: `${context.counts.publicReviewCycles}` },
      { label: "Packet refresh", value: `${context.counts.refreshRecommendedCount}` },
      { label: PACKET_FRESHNESS_LABELS.NO_PACKET, value: `${context.counts.noPacketCount}` },
    ],
    facts: [
      `${context.counts.draftCycles} draft, ${context.counts.publicReviewCycles} public-review, ${context.counts.adoptedCycles} adopted, and ${context.counts.archivedCycles} archived cycles are currently visible.`,
      context.recommendedCycle
        ? `Suggested cycle: ${context.recommendedCycle.title} (${context.recommendedCycle.packetFreshnessLabel}).`
        : "No RTP cycle is visible yet from this registry snapshot.",
      rtpFundingReviewCount > 0
        ? rtpFundingReviewPressure
        : null,
      context.operationsSummary.nextCommand
        ? `Workspace next command: ${grantsRoutedRtpFundingReview && context.operationsSummary.nextCommand.key === "review-current-report-packets" ? "Settle funding for RTP packets" : context.operationsSummary.nextCommand.title}.`
        : registryPosture.detail,
    ].filter(Boolean) as string[],
    operatorCue: context.operationsSummary.nextCommand
      ? {
          label: "What to do next",
          title:
            grantsRoutedRtpFundingReview && context.operationsSummary.nextCommand.key === "review-current-report-packets"
              ? "Settle funding for RTP packets"
              : context.operationsSummary.nextCommand.title,
          detail: rtpFundingReviewCount > 0 ? rtpFundingReviewPressure : context.operationsSummary.nextCommand.detail,
        }
      : {
          label: "What to do next",
          title: registryPosture.title,
          detail: registryPosture.detail,
        },
    quickLinks: buildAssistantOperations(context),
    suggestedActions: getAssistantActions(context.kind),
  };
}

/**
 * Chapter progress, or the reason it is unknown.
 *
 * The chapter list is the load-bearing one on this surface: `context.ts` may
 * legitimately substitute the TEMPLATE chapters when the deployment has not run
 * the chapter migration (a table that does not exist cannot hold a chapter), but
 * every other failure used to arrive here as an empty list and be spoken as "0
 * chapters are ready for review and 0 are complete" about a cycle that may be
 * nearly adopted.
 */
function describeRtpChapterProgress(context: RtpAssistantContext): string {
  const failure = readFailure(context, ASSISTANT_READ_SUBJECTS.rtpChapters);
  if (failure) {
    return unknownBecauseUnread(failure, "chapter progress for this cycle");
  }

  return `${context.counts.readyForReviewChapters} chapters are ready for review and ${context.counts.completeChapters} are complete.`;
}

/** The same rule for the "N chapters are in scope" phrasing the response uses. */
function describeRtpChapterScope(context: RtpAssistantContext): string {
  const failure = readFailure(context, ASSISTANT_READ_SUBJECTS.rtpChapters);
  if (failure) {
    return unknownBecauseUnread(failure, "chapter scope for this cycle");
  }

  return `${context.counts.chapters} chapters are in scope, with ${context.counts.readyForReviewChapters} ready for review and ${context.counts.completeChapters} complete.`;
}

/**
 * The three lanes the fiscal verdict is computed from. A failure in ANY of them
 * suppresses the verdict — see `RtpAssistantContext.fiscal`.
 */
const RTP_FISCAL_READ_SUBJECTS = [
  ASSISTANT_READ_SUBJECTS.rtpHorizonBands,
  ASSISTANT_READ_SUBJECTS.rtpFinancialAssumptions,
  ASSISTANT_READ_SUBJECTS.rtpLinkedProjects,
] as const;

/**
 * WHETHER THIS PLAN CAN BE PAID FOR — the one sentence a board votes on.
 *
 * THREE RULES, EACH OF WHICH IS THE WHOLE POINT OF THE SENTENCE:
 *
 * 1. A DETERMINED VERDICT IS QUOTED VERBATIM from
 *    `describeRtpFiscalConstraint`. That sentence carries the dollar basis with
 *    the figures because a constant-dollar total presented as
 *    year-of-expenditure is exactly the misstatement 23 CFR 450.324(f)(11)(iv)
 *    exists to prevent. Paraphrasing it here would be a second implementation
 *    of a regulated sentence, free to drift from the one on the page, the
 *    export and the public draft document.
 *
 * 2. `not_determined` SAYS SO AND NAMES THE FIRST BLOCKER. It may not degrade
 *    to "no fiscal issues found", and it may not report the balance: the whole
 *    reason the engine refuses to answer is that the balance it could compute
 *    is missing a cost it knows about. "Not determined, because 4 constrained
 *    projects have no cost recorded" is work a planner can do; a number is a
 *    plan that looks affordable and is not.
 *
 * 3. A READ FAILURE OUTRANKS BOTH. When the bands, the ledger or the linked
 *    projects could not be read there is no verdict at all, and the sentence
 *    says the read failed rather than reporting an absence of findings. An
 *    unreadable financial element is the case where a confident answer does the
 *    most damage.
 *
 * Returns null only for a context built without a financial element at all
 * (`fiscal` is optional on the type — see its doc block); `loadRtpContext`
 * always sets it.
 */
function describeRtpFiscalPosture(context: RtpAssistantContext): string | null {
  const fiscal = context.fiscal;
  if (!fiscal) return null;

  const failure = readFailure(context, ...RTP_FISCAL_READ_SUBJECTS);
  if (failure || !fiscal.summary) {
    const lead = failure
      ? unknownBecauseUnread(failure, "whether this plan is fiscally constrained")
      : "Unknown: whether this plan is fiscally constrained. Its financial element could not be assembled.";
    return `${lead} That is a read failure, not a finding that this plan is unconstrained.`;
  }

  if (fiscal.summary.verdict === "not_determined") {
    const blocker = fiscal.summary.blockers[0];
    return blocker
      ? `Fiscal constraint: not determined. ${blocker.detail}`
      : "Fiscal constraint: not determined.";
  }

  return describeRtpFiscalConstraint(fiscal.summary);
}

/**
 * The performance measures, counted — or disclosed as unread.
 *
 * A count rather than the measures themselves, because the point is that the
 * copilot READS the table it was previously blind to. Reading a table and
 * rendering nothing from it is the shipped-invisible defect class this repo
 * counts; one honest fact is the floor, not the ceiling.
 */
function describeRtpPerformanceMeasures(context: RtpAssistantContext): string | null {
  const fiscal = context.fiscal;
  if (!fiscal) return null;

  const failure = readFailure(context, ASSISTANT_READ_SUBJECTS.rtpPerformanceMeasures);
  if (failure) {
    return unknownBecauseUnread(failure, "the performance measures of this plan");
  }

  return `${fiscal.performanceMeasureCount} performance ${
    fiscal.performanceMeasureCount === 1 ? "measure is" : "measures are"
  } recorded for this plan.`;
}

/** The fiscal lines that are available, in the order they should be read. */
function rtpFinancialElementLines(context: RtpAssistantContext): string[] {
  return [describeRtpFiscalPosture(context), describeRtpPerformanceMeasures(context)].filter(
    (line): line is string => line !== null
  );
}

/** An evidence line naming a count, or the same line saying the read failed. */
function rtpEvidenceLine(context: RtpAssistantContext, label: string, value: number, subject: string): string {
  const failure = readFailure(context, subject);
  return failure ? `${label}: unknown, ${failure.label} could not be read (${failure.message})` : `${label}: ${value}`;
}

function buildRtpPreview(context: RtpAssistantContext): AssistantPreview {
  const rtpFundingReviewCount = context.operationsSummary.counts.rtpFundingReviewPackets;
  const grantsRoutedRtpFundingReview = isRtpFundingReviewRoutedThroughGrants(context);
  const rtpFundingReviewPressure = formatRtpFundingBackedReleaseReviewPressure(rtpFundingReviewCount);
  const cyclePacketWorkPosture = resolveRtpPacketWorkPostureFromCounts({
    linkedReportCount: context.packetSummary.linkedReportCount,
    noPacketCount: context.packetSummary.noPacketCount,
    refreshRecommendedCount: context.packetSummary.refreshRecommendedCount,
  });
  const recommendedPacketDetail =
    context.packetSummary.recommendedReport?.packetFreshness.detail ??
    "No linked RTP packet is available yet, so packet review still needs to be established.";
  const cyclePacketPosture =
    cyclePacketWorkPosture === "generate"
      ? {
          title: "First packet work comes first",
          detail: "This cycle still lacks a usable current packet artifact, so generate planning outranks refresh or release-review work right now.",
          summary: `Working from this RTP cycle's readiness, chapter workflow, project list, and what still needs generating, before release review begins.`,
        }
      : cyclePacketWorkPosture === "refresh"
        ? {
            title: "Refresh work comes first",
            detail: recommendedPacketDetail,
            summary: `Working from this RTP cycle's readiness, chapter workflow, project list, and how fresh its packets are, before release review.`,
          }
        : {
            title: "Release review comes first",
            detail: hasRtpFundingBackedReleaseReviewPressure(context) ? rtpFundingReviewPressure : recommendedPacketDetail,
            summary: `Working from this RTP cycle's readiness, chapter workflow, project list, and which packets are ready to release.`,
          };

  return {
    kind: context.kind,
    title: context.rtpCycle.title,
    summary: cyclePacketPosture.summary,
    stats: [
      { label: "Status", value: context.rtpCycle.status },
      { label: "Chapters", value: statCount(context, context.counts.chapters, ASSISTANT_READ_SUBJECTS.rtpChapters) },
      {
        label: "Projects",
        value: statCount(context, context.counts.linkedProjects, ASSISTANT_READ_SUBJECTS.rtpLinkedProjects),
      },
      { label: "Packets", value: statCount(context, context.counts.packetReports, ASSISTANT_READ_SUBJECTS.packetReports) },
    ],
    facts: [
      context.rtpCycle.summary || "The RTP cycle does not yet carry a strong summary narrative on the record itself.",
      describeRtpChapterProgress(context),
      // The financial element sits in the FACTS, never in a stat tile: a tile
      // reading "Not determined" beside three counts is read as a fourth count,
      // and the verdict's whole meaning is the caveat that comes with it.
      ...rtpFinancialElementLines(context),
      context.packetSummary.recommendedReport
        ? hasRtpFundingBackedReleaseReviewPressure(context)
          ? `Suggested packet: ${context.packetSummary.recommendedReport.title ?? "board packet"} (${context.packetSummary.recommendedReport.packetFreshness.label}), with ${grantsRoutedRtpFundingReview ? "grants follow-through" : "funding-backed release-review pressure"} still open.`
          : `Suggested packet: ${context.packetSummary.recommendedReport.title ?? "board packet"} (${context.packetSummary.recommendedReport.packetFreshness.label}).`
        : "No RTP board packet is linked yet.",
    ],
    operatorCue: context.operationsSummary.nextCommand
      ? {
          label: "What to do next",
          title:
            grantsRoutedRtpFundingReview && context.operationsSummary.nextCommand.key === "review-current-report-packets"
              ? "Settle funding for RTP packets"
              : context.operationsSummary.nextCommand.title,
          detail: rtpFundingReviewCount > 0 ? rtpFundingReviewPressure : context.operationsSummary.nextCommand.detail,
        }
      : {
          label: "What to do next",
          title: cyclePacketPosture.title,
          detail: cyclePacketPosture.detail,
        },
    quickLinks: buildAssistantOperations(context),
    suggestedActions: getAssistantActions(context.kind),
  };
}

function buildPlanPreview(context: PlanAssistantContext): AssistantPreview {
  return {
    kind: context.kind,
    title: context.plan.title,
    summary: `Working from this plan record's readiness, the evidence linked to it, and the workspace queue around it.`,
    stats: [
      { label: "Status", value: context.plan.status },
      { label: "Readiness", value: context.readiness.label },
      { label: "Reports", value: `${context.linkageCounts.reports}` },
      { label: "Queue", value: queueDepth(context.operationsSummary) },
    ],
    facts: [
      context.project ? `Primary project: ${context.project.name}` : "No primary project is attached to this plan yet.",
      `${context.linkageCounts.scenarios} scenarios, ${context.linkageCounts.engagementCampaigns} campaigns, and ${context.linkageCounts.reports} reports are visible in the current plan basis.`,
      context.operationsSummary.nextCommand
        ? `Workspace next command: ${context.operationsSummary.nextCommand.title}`
        : queueNotice(context.operationsSummary) ?? "Workspace command queue is currently clear from this snapshot.",
    ],
    operatorCue: context.operationsSummary.nextCommand
      ? {
          label: "What to do next",
          title: context.operationsSummary.nextCommand.title,
          detail: context.operationsSummary.nextCommand.detail,
        }
      : undefined,
    quickLinks: buildAssistantOperations(context),
    suggestedActions: getAssistantActions(context.kind),
  };
}

function buildProgramPreview(context: ProgramAssistantContext): AssistantPreview {
  const opportunitiesUnavailable = fundingOpportunitiesUnassessed(context);
  const { linkageCounts, packetSummary } = context;
  const report = packetSummary.recommendedReport;
  const linked = countList([
    [linkageCounts.plans, linkageCounts.plans === 1 ? "plan" : "plans"],
    [linkageCounts.engagementCampaigns, linkageCounts.engagementCampaigns === 1 ? "campaign" : "campaigns"],
    [linkageCounts.reports, linkageCounts.reports === 1 ? "report" : "reports"],
  ]);
  const { nextCommand } = context.operationsSummary;
  const funding = fundingStep(context);
  const next = nextCommand
    ? { title: nextCommand.title, detail: nextCommand.detail, href: resolveWorkspaceCommandHref(nextCommand) }
    : funding ?? (report
      ? { title: `Open ${report.title ?? "the report packet"}`, detail: report.packetFreshness.detail, href: `/reports/${report.id}` }
      : null);

  return {
    kind: context.kind,
    title: context.program.title,
    summary: `${context.readiness.label}. ${context.workflow.label}.`,
    stats: [
      { label: "Status", value: context.program.status },
      { label: "Readiness", value: context.readiness.label },
      { label: "Funding", value: opportunitiesUnavailable ? "Unknown" : `${context.fundingSummary.opportunityCount}` },
      { label: "Queue", value: queueDepth(context.operationsSummary) },
    ],
    facts: [
      context.project ? `Primary project: ${context.project.name}.` : "No primary project is linked.",
      linked ? `${linked} linked.` : null,
      report ? `Report packet: ${report.title ?? "Untitled"} (${report.packetFreshness.label}).` : null,
      ...(opportunitiesUnavailable
        ? [fundingOpportunityFallback, reimbursementNote(context.fundingSummary)]
        : [
            (context.fundingSummary.opportunityCount ?? 0) === 0 ? "No funding opportunities are linked to this program." : null,
            ...fundingLines(context),
          ]),
    ].filter((fact): fact is string => Boolean(fact)),
    operatorCue: next ? { label: "What to do next", ...next } : undefined,
    quickLinks: buildAssistantOperations(context),
    suggestedActions: getAssistantActions(context.kind),
  };
}

function buildScenarioPreview(context: ScenarioAssistantContext): AssistantPreview {
  return {
    kind: context.kind,
    title: context.scenarioSet.title,
    summary: `Working from the scenario registry, baseline linkage, run-backed comparison board, and report handoff state for this scenario set.`,
    stats: [
      { label: "Status", value: context.scenarioSet.status },
      { label: "Baseline", value: context.baselineEntry ? context.baselineEntry.label : "Missing" },
      { label: "Ready alts", value: `${context.comparisonSummary.readyAlternatives}/${context.comparisonSummary.totalAlternatives}` },
      { label: "Linked reports", value: `${context.linkedReports.length}` },
    ],
    facts: [
      context.scenarioSet.planningQuestion
        ? `Planning question: ${context.scenarioSet.planningQuestion}`
        : "No explicit planning question is captured on this scenario set yet.",
      `${pluralize(context.alternativeCount, "alternative")} registered in the set.`,
      context.comparisonBoard.length > 0
        ? `${pluralize(context.comparisonBoard.length, "comparison card")} currently have distinct baseline-versus-alternative evidence.`
        : "No comparison card is ready yet because baseline or alternative run attachments are still incomplete.",
    ],
    quickLinks: buildAssistantOperations(context),
    suggestedActions: getAssistantActions(context.kind),
  };
}

function buildModelPreview(context: ModelAssistantContext): AssistantPreview {
  return {
    kind: context.kind,
    title: context.model.title,
    summary: `Working from the model record, readiness checks, explicit provenance links, launch template hints, and recent execution history.`,
    stats: [
      { label: "Status", value: context.model.status },
      { label: "Checks", value: `${context.readiness.readyCheckCount}/${context.readiness.totalCheckCount}` },
      { label: "Runs", value: `${context.recentModelRuns.length}` },
      { label: "Links", value: `${context.linkageCounts.runs + context.linkageCounts.reports + context.linkageCounts.datasets + context.linkageCounts.plans}` },
    ],
    facts: [
      context.workflow.reason,
      context.readiness.reason,
      context.schemaPending
        ? "Model-run tables are still pending in this database, so recent execution history is temporarily degraded."
        : `${pluralize(context.recentModelRuns.length, "recent model run")} visible from this record.`,
    ],
    quickLinks: buildAssistantOperations(context),
    suggestedActions: getAssistantActions(context.kind),
  };
}

function buildReportPreview(context: ReportAssistantContext): AssistantPreview {
  const packetFreshness = getReportPacketFreshness({
    latestArtifactKind: context.report.latestArtifactKind,
    generatedAt: context.report.generatedAt,
    updatedAt: context.report.updatedAt,
  });
  const packetPosture = resolveRtpPacketWorkPostureFromFreshnessLabel(packetFreshness.label);
  const rtpPacketPreviewPosture =
    packetPosture === "generate"
      ? {
          summary: `Working from this RTP-linked packet's generate setup, its cycle, artifact history, and provenance before release-review work begins.`,
          cueTitle: "First packet work comes first",
          cueDetail: "This RTP-linked packet still needs its first usable artifact, so generate setup outranks refresh and release-review work right now.",
        }
      : packetPosture === "refresh"
        ? {
            summary: `Working from this RTP-linked packet's how fresh it is, its cycle, artifact history, and provenance before release review.`,
            cueTitle: "Refresh work comes first",
            cueDetail: packetFreshness.detail,
          }
        : {
            summary: `Working from this RTP-linked packet's release readiness, its cycle, artifact history, and provenance metadata.`,
            cueTitle: "Release review comes first",
            cueDetail: packetFreshness.detail,
          };

  return {
    kind: context.kind,
    title: context.report.title,
    summary: context.rtpCycle
      ? rtpPacketPreviewPosture.summary
      : `Working from this report packet's composition, linked runs, artifact history, and provenance metadata.`,
    stats: [
      { label: "Status", value: context.report.status },
      { label: "Runs", value: `${context.runs.length}` },
      { label: "Sections", value: `${context.enabledSections}/${context.sectionCount}` },
      { label: context.rtpCycle ? "Packet" : "Artifacts", value: context.rtpCycle ? packetFreshness.label : `${context.artifactCount}` },
    ],
    facts: [
      context.rtpCycle ? `RTP cycle: ${context.rtpCycle.title} · ${context.rtpCycle.status}.` : null,
      context.rtpCycle ? `Lead packet: ${packetFreshness.label}. ${packetFreshness.detail}` : null,
      context.project ? `Project: ${context.project.name}` : "No project is attached to this report.",
      context.latestArtifact
        ? `Latest artifact: ${context.latestArtifact.artifactKind} generated ${formatDateTime(context.latestArtifact.generatedAt)}.`
        : "No artifact has been generated yet.",
      context.engagementCampaign
        ? `Engagement linkage: ${context.engagementCampaign.title} (${context.engagementCampaign.status}).`
        : "No engagement campaign linkage is attached through report sections.",
    ].filter(Boolean) as string[],
    operatorCue: context.rtpCycle
      ? {
          label: "What to do next",
          title: rtpPacketPreviewPosture.cueTitle,
          detail: rtpPacketPreviewPosture.cueDetail,
        }
      : undefined,
    quickLinks: buildAssistantOperations(context),
    suggestedActions: getAssistantActions(context.kind),
  };
}

function buildRunPreview(context: RunAssistantContext): AssistantPreview {
  return {
    kind: context.kind,
    title: context.run.title,
    summary: `Working from the active analysis run metrics, summary narrative, and optional baseline comparison.`,
    stats: [
      { label: "Overall", value: metricLabel(context.run.metrics, "overallScore") },
      { label: "Access", value: metricLabel(context.run.metrics, "accessibilityScore") },
      { label: "Safety", value: metricLabel(context.run.metrics, "safetyScore") },
      { label: "Equity", value: metricLabel(context.run.metrics, "equityScore") },
    ],
    facts: [
      context.run.summary || "This run has no stored summary text yet.",
      asString(context.run.metrics.confidence)
        ? `Confidence: ${String(context.run.metrics.confidence)}`
        : "No explicit confidence label is attached to this run.",
      context.baselineRun
        ? `Baseline attached: ${context.baselineRun.title}`
        : "No baseline run is attached right now.",
    ],
    quickLinks: buildAssistantOperations(context),
    suggestedActions: getAssistantActions(context.kind),
  };
}

export function buildAssistantPreview(context: AssistantContext): AssistantPreview {
  const preview = (() => {
    switch (context.kind) {
      case "project":
        return buildProjectPreview(context);
      case "rtp_registry":
        return buildRtpRegistryPreview(context);
      case "rtp_cycle":
        return buildRtpPreview(context);
      case "plan":
        return buildPlanPreview(context);
      case "program":
        return buildProgramPreview(context);
      case "scenario_set":
        return buildScenarioPreview(context);
      case "model":
        return buildModelPreview(context);
      case "report":
      case "rtp_packet_report":
        return buildReportPreview(context);
      case "run":
        return buildRunPreview(context);
      case "grants":
      case "invoicing":
      case "engagement":
      case "safety":
      case "aerial":
      case "knowledge_base":
      case "data_hub":
        return buildModulePreview(context);
      case "analysis_studio":
      case "workspace":
      default:
        return buildWorkspacePreview(context);
    }
  })();

  return withPreviewReadFailureDisclosure(context, preview);
}

function buildWorkspaceResponse(context: WorkspaceAssistantContext, workflowId: string): AssistantResponse {
  const label = findAssistantAction(context.kind, workflowId)?.label ?? "Workspace overview";
  const { readNotice, reimbursementNotice, fundingGapUnassessed, counts } = context.operationsSummary;
  const notices = [readNotice, reimbursementNotice].filter((notice): notice is string => Boolean(notice));

  if (workflowId === "analysis-focus" && context.currentRun) {
    const run = context.currentRun;
    const confidence = asString(run.metrics.confidence);
    return {
      workflowId,
      label,
      title: run.title,
      summary: `Overall score ${metricLabel(run.metrics, "overallScore")}. Access ${metricLabel(run.metrics, "accessibilityScore")}, safety ${metricLabel(run.metrics, "safetyScore")}, equity ${metricLabel(run.metrics, "equityScore")}.`,
      findings: [
        context.baselineRun ? `Compared with: ${context.baselineRun.title}.` : "No run is set to compare against.",
        ...(confidence ? [`Confidence: ${confidence}.`] : []),
      ],
      nextSteps: [
        context.baselineRun
          ? `Compare the two runs in ${replyLink("Analysis Studio", "/explore")}.`
          : `Choose a run to compare against in ${replyLink("Analysis Studio", "/explore")}.`,
      ],
      evidence: [`Run made ${formatDateTime(run.createdAt)}`],
      caution: "Have a person check these results before you share them.",
      quickLinks: buildAssistantOperations(context),
    };
  }

  const funding = workspaceFundingItems(context);

  if (workflowId === "workspace-funding") {
    const [first, ...others] = funding;
    const gapUnknownLine = "Funding gaps could not be assessed. Check the award and project funding records.";
    return {
      workflowId,
      label,
      title: `Funding in ${context.workspace.name ?? "this workspace"}`,
      summary: first?.line
        ?? (fundingGapUnassessed ? gapUnknownLine : reimbursementNotice ?? readNotice ?? "No project shows a funding gap."),
      findings: [
        ...others.map((item) => item.line),
        ...notices,
        ...(first && fundingGapUnassessed ? [gapUnknownLine] : []),
      ],
      nextSteps: [first?.step ?? `Check funding targets and awards in ${replyLink("Projects", "/projects")}.`],
      evidence: [],
      quickLinks: buildAssistantOperations(context),
    };
  }

  const next = workspaceNextItem(context);
  const packets = counts.reportRefreshRecommended + counts.reportNoPacket;
  return {
    workflowId,
    label,
    title: `${context.workspace.name ?? "Workspace"} overview`,
    summary: `${workspaceWaitingLine(context)}${next ? ` Start with: ${next.title}.` : ""}`,
    findings: [
      ...(next ? [next.detail] : []),
      ...notices,
      ...funding.filter((item) => item.key !== context.operationsSummary.nextCommand?.key).map((item) => item.line),
      ...(packets > 0 ? [`${pluralize(packets, "report packet")} ${packets === 1 ? "needs" : "need"} to be made or updated.`] : []),
      context.recentProject ? `Latest project: ${describeProjectState(context.recentProject)}` : "No projects yet.",
      ...(context.recentRuns.length > 0
        ? [`Latest analysis: ${context.recentRuns.slice(0, 3).map((run) => run.title).join(", ")}.`]
        : []),
    ],
    nextSteps: [
      next
        ? `Open ${replyLink(next.title, next.href)}.`
        : context.recentProject
          ? `Open ${replyLink(context.recentProject.name, `/projects/${context.recentProject.id}`)}.`
          : `Add a project in ${replyLink("Projects", "/projects")}.`,
    ],
    evidence: [],
    quickLinks: buildAssistantOperations(context),
  };
}

function buildProjectResponse(context: ProjectAssistantContext, workflowId: string): AssistantResponse {
  const label = findAssistantAction(context.kind, workflowId)?.label ?? "Project brief";
  const { counts, fundingSummary: funding, project, stageGateSummary } = context;
  const base = `/projects/${project.id}`;
  const blockedGate = stageGateSummary.blockedGate;
  const next = projectNextStep(context);
  const nextStep = `${next.title}: open ${replyLink(project.name, next.href)}.`;
  const controlFailure = readFailure(context, ASSISTANT_READ_SUBJECTS.projectRisks, ASSISTANT_READ_SUBJECTS.projectIssues);

  if (workflowId === "project-blockers") {
    return {
      workflowId,
      label,
      title: `What is blocking ${project.name}`,
      summary: blockedGate
        ? `${blockedGate.name} is on hold.${blockedGate.rationale ? ` ${blockedGate.rationale}` : ""}`
        : describeAbsentStageGateHold(stageGateSummary, "No stage gate is on hold."),
      findings: [
        ...(blockedGate?.missingArtifacts.length ? [`Still missing: ${blockedGate.missingArtifacts.join(", ")}.`] : []),
        controlFailure
          ? unknownBecauseUnread(controlFailure, "the open risks and issues")
          : counts.risks + counts.issues > 0
            ? `${countList([[counts.risks, counts.risks === 1 ? "risk" : "risks"], [counts.issues, counts.issues === 1 ? "issue" : "issues"]])} on record.`
            : "No risks or issues are on record.",
      ],
      nextSteps: [
        blockedGate
          ? `Clear the hold in ${replyLink("stage gates", `${base}#project-governance`)}.`
          : counts.issues > 0 && counts.risks === 0
            ? `Review the ${replyLink("issues", `${base}#project-issues`)}.`
            : `Review the ${replyLink("risks", `${base}#project-risks`)}.`,
      ],
      evidence: [
        describeStageGateCounts(stageGateSummary),
        `Updated ${formatDateTime(project.updatedAt)}`,
      ],
      quickLinks: buildAssistantOperations(context),
    };
  }

  if (workflowId === "project-funding") return buildFundingResponse(context, workflowId, label);

  if (workflowId === "project-data") {
    const datasetsFailure = readFailure(context, ASSISTANT_READ_SUBJECTS.linkedDatasets);
    const runsFailure = readFailure(context, ASSISTANT_READ_SUBJECTS.recentRuns);
    return {
      workflowId,
      label,
      title: `Data for ${project.name}`,
      summary: datasetsFailure
        ? unknownBecauseUnread(datasetsFailure, "the datasets linked to this project")
        : counts.linkedDatasets > 0
          ? `${pluralize(counts.linkedDatasets, "dataset")} linked, ${counts.overlayReadyDatasets} ready to show on a map.`
          : "No datasets are linked to this project.",
      findings: [
        ...(context.linkedDatasets.length > 0
          ? [`Datasets: ${context.linkedDatasets.slice(0, 3).map((dataset) => dataset.name).join(", ")}${context.linkedDatasets.length > 3 ? ` and ${context.linkedDatasets.length - 3} more` : ""}.`]
          : []),
        runsFailure
          ? unknownBecauseUnread(runsFailure, "recent analysis runs")
          : context.recentRuns.length > 0
            ? `Latest analysis in this workspace: ${context.recentRuns[0].title}.`
            : "No analysis has been run in this workspace.",
      ],
      nextSteps: [
        counts.overlayReadyDatasets > 0
          ? `See the data on a map in ${replyLink("Analysis Studio", "/explore")}.`
          : `Link a dataset in ${replyLink("Data Hub", "/data-hub")}.`,
      ],
      evidence: [],
      quickLinks: buildAssistantOperations(context),
    };
  }

  const opportunitiesUnavailable = fundingOpportunitiesUnassessed(context);
  return {
    workflowId,
    label,
    title: project.name,
    summary: describeProjectState(project),
    findings: [
      ...(project.summary ? [project.summary] : []),
      blockedGate
        ? `${blockedGate.name} is on hold.`
        : describeAbsentStageGateHold(
            stageGateSummary,
            `No stage gate is on hold.${stageGateSummary.nextGate ? ` Next gate: ${stageGateSummary.nextGate.name}.` : ""}`
          ),
      opportunitiesUnavailable
        ? fundingOpportunityFallback
        : (funding.opportunityCount ?? 0) > 0
          ? `${pluralize(funding.opportunityCount ?? 0, "funding opportunity", "funding opportunities")} linked.${funding.gapAmount !== null && funding.gapAmount > 0 ? ` ${formatCurrency(funding.gapAmount)} is still uncovered.` : ""}`
          : "No funding opportunities are linked.",
      controlFailure
        ? unknownBecauseUnread(controlFailure, "the open risks and issues")
        : counts.risks + counts.issues > 0
          ? `${countList([[counts.risks, counts.risks === 1 ? "risk" : "risks"], [counts.issues, counts.issues === 1 ? "issue" : "issues"]])} on record.`
          : "No risks or issues are on record.",
    ],
    nextSteps: [nextStep],
    evidence: [describeStageGateCounts(stageGateSummary)],
    quickLinks: buildAssistantOperations(context),
  };
}

function buildRtpRegistryResponse(context: RtpRegistryAssistantContext, workflowId: string): AssistantResponse {
  const label = findAssistantAction(context.kind, workflowId)?.label ?? "RTP registry brief";
  const rtpFundingReviewCount = context.operationsSummary.counts.rtpFundingReviewPackets;
  const grantsRoutedRtpFundingReview = isRtpFundingReviewRoutedThroughGrants(context);
  const rtpFundingReviewPressure = formatRtpFundingBackedReleaseReviewPressure(rtpFundingReviewCount);
  const registryPacketPosture = resolveRtpPacketWorkPostureFromCounts({
    noPacketCount: context.counts.noPacketCount,
    refreshRecommendedCount: context.counts.refreshRecommendedCount,
  });

  if (workflowId === "rtp-registry-generate") {
    return {
      workflowId,
      label,
      title: `First RTP packet queue: ${context.workspace.name ?? "Current workspace"}`,
      summary: registryPacketPosture === "generate"
        ? `${context.counts.noPacketCount} RTP cycle${context.counts.noPacketCount === 1 ? " still needs" : "s still need"} a first generated packet, so generating them is the top of the queue right now.`
        : "The registry does not currently show any RTP cycles missing a first packet.",
      findings: [
        context.recommendedCycle
          ? `Lead cycle: ${context.recommendedCycle.title} (${context.recommendedCycle.packetFreshnessLabel}).`
          : "No RTP cycle is visible yet from the registry snapshot.",
        `${context.counts.packetReports} RTP board-packet record${context.counts.packetReports === 1 ? " is" : "s are"} currently linked across the registry.`,
        context.operationsSummary.nextCommand
          ? `Workspace queue pressure: ${context.operationsSummary.nextCommand.title}. ${context.operationsSummary.nextCommand.detail}`
          : queueNotice(context.operationsSummary) ?? "No broader workspace queue pressure is currently outranking first-packet work in the RTP registry.",
      ],
      nextSteps: [
        context.recommendedCycle
          ? `Open /rtp/${context.recommendedCycle.id} to start with the cycle that most needs a first packet.`
          : "Create the first RTP cycle before expecting first-packet queue behavior.",
        "Confirm the cycle is ready and its sections are in place before generating anything.",
      ],
      evidence: [
        `Cycles: ${context.counts.cycles}`,
        `No-packet cycles: ${context.counts.noPacketCount}`,
        `Packet reports: ${context.counts.packetReports}`,
      ],
      quickLinks: buildAssistantOperations(context),
    };
  }

  if (workflowId === "rtp-registry-refresh") {
    return {
      workflowId,
      label,
      title: `RTP refresh queue: ${context.workspace.name ?? "Current workspace"}`,
      summary: registryPacketPosture === "refresh"
        ? `${context.counts.refreshRecommendedCount} RTP cycle packet${context.counts.refreshRecommendedCount === 1 ? " needs" : "s need"} refresh, so refreshing stale packets is the top of the queue right now.`
        : "The registry does not currently show stale RTP packets that need refresh.",
      findings: [
        context.recommendedCycle
          ? `Lead cycle: ${context.recommendedCycle.title} (${context.recommendedCycle.packetFreshnessLabel}).`
          : "No RTP cycle is visible yet from the registry snapshot.",
        `${context.counts.packetReports} RTP board-packet record${context.counts.packetReports === 1 ? " is" : "s are"} currently linked across the registry.`,
        context.operationsSummary.nextCommand
          ? `Workspace queue pressure: ${context.operationsSummary.nextCommand.title}. ${context.operationsSummary.nextCommand.detail}`
          : queueNotice(context.operationsSummary) ?? "No broader workspace queue pressure is currently outranking RTP refresh work in the registry.",
      ],
      nextSteps: [
        context.recommendedCycle
          ? `Open /rtp/${context.recommendedCycle.id} to start with the cycle whose packet is most out of date.`
          : "Create RTP cycle and packet records before expecting refresh queue behavior.",
        "Check cycle drift and packet basis before regenerating stale board packets.",
      ],
      evidence: [
        `Cycles: ${context.counts.cycles}`,
        `Refresh-recommended cycles: ${context.counts.refreshRecommendedCount}`,
        `Packet reports: ${context.counts.packetReports}`,
      ],
      quickLinks: buildAssistantOperations(context),
    };
  }

  if (workflowId === "rtp-registry-release") {
    return {
      workflowId,
      label,
      title: `Release-review RTP queue: ${context.workspace.name ?? "Current workspace"}`,
      summary: hasRtpFundingBackedReleaseReviewPressure(context)
        ? rtpFundingReviewPressure
        : context.recommendedCycle
        ? `${context.recommendedCycle.title} is the cycle whose RTP packet most needs a release review.`
        : "No RTP packet is ready for a release review yet.",
      findings: [
        `${context.counts.packetReports} RTP board-packet record${context.counts.packetReports === 1 ? " is" : "s are"} currently linked across the registry.`,
        hasRtpFundingBackedReleaseReviewPressure(context)
          ? rtpFundingReviewPressure
          : context.recommendedCycle
          ? `Recommended cycle: ${context.recommendedCycle.title} (${context.recommendedCycle.status}, ${context.recommendedCycle.packetFreshnessLabel}).`
          : "No RTP cycle exists yet to review for release.",
        context.operationsSummary.nextCommand
          ? `Workspace queue pressure: ${context.operationsSummary.nextCommand.title}. ${context.operationsSummary.nextCommand.detail}`
          : queueNotice(context.operationsSummary) ?? "No broader workspace queue pressure is currently outranking release-review work in the RTP registry.",
      ],
      nextSteps: [
        context.recommendedCycle
          ? `Open /rtp/${context.recommendedCycle.id} to start with the cycle most ready for a release review.`
          : "Create and mature at least one RTP cycle and packet before expecting release-review work.",
        "Check packet freshness, cycle drift, and release readiness before this leaves the agency.",
      ],
      evidence: [
        `Cycles: ${context.counts.cycles}`,
        `Refresh-recommended cycles: ${context.counts.refreshRecommendedCount}`,
        `No-packet cycles: ${context.counts.noPacketCount}`,
      ],
      quickLinks: buildAssistantOperations(context),
    };
  }

  if (workflowId === "rtp-registry-packets") {
    return {
      workflowId,
      label,
      title: `RTP packet queue: ${context.workspace.name ?? "Current workspace"}`,
      summary: hasRtpFundingBackedReleaseReviewPressure(context)
        ? `${context.recommendedCycle ? `${context.recommendedCycle.title} is the RTP cycle to work next. ` : ""}${rtpFundingReviewPressure}`
        : context.recommendedCycle
        ? `${context.recommendedCycle.title} is the RTP cycle to work next, and the registry shows ${context.counts.refreshRecommendedCount} cycle packet${context.counts.refreshRecommendedCount === 1 ? "" : "s"} needing refresh plus ${context.counts.noPacketCount} cycle${context.counts.noPacketCount === 1 ? "" : "s"} still missing a generated packet.`
        : "Nothing can be said about the RTP packet queue yet, because there are no cycles in the registry snapshot.",
      findings: [
        `${context.counts.packetReports} RTP board-packet record${context.counts.packetReports === 1 ? " is" : "s are"} currently linked across the registry.`,
        hasRtpFundingBackedReleaseReviewPressure(context)
          ? rtpFundingReviewPressure
          : context.recommendedCycle
          ? `${context.recommendedCycle.title} is in ${context.recommendedCycle.packetFreshnessLabel.toLowerCase()}.`
          : "No RTP cycle exists yet to hang a packet on.",
        context.operationsSummary.nextCommand
          ? `Workspace queue pressure: ${grantsRoutedRtpFundingReview && context.operationsSummary.nextCommand.key === "review-current-report-packets" ? "Settle funding for RTP packets" : context.operationsSummary.nextCommand.title}. ${rtpFundingReviewCount > 0 ? rtpFundingReviewPressure : context.operationsSummary.nextCommand.detail}`
          : queueNotice(context.operationsSummary) ?? "No broader workspace queue pressure is currently outranking the RTP registry from the current snapshot.",
      ],
      nextSteps: [
        context.recommendedCycle
          ? `Open /rtp/${context.recommendedCycle.id} to work the strongest current RTP packet or cycle signal first.`
          : "Create the first RTP cycle before expecting packet queue behavior.",
        hasRtpFundingBackedReleaseReviewPressure(context)
          ? grantsRoutedRtpFundingReview
            ? "Work the grants follow-through before treating this packet as settled."
            : "Work the funding side of the release review before treating this packet as settled."
          : context.counts.noPacketCount > 0
          ? "Create first packets for missing cycles before spending too long on already-current packet polish."
          : "Refresh the stale packets first, then verify that the registry queue and packet trace stay aligned.",
      ],
      evidence: [
        `Cycles: ${context.counts.cycles}`,
        `Packet reports: ${context.counts.packetReports}`,
        `Workspace queue depth: ${queueDepth(context.operationsSummary)}`,
      ],
      quickLinks: buildAssistantOperations(context),
    };
  }

  return {
    workflowId,
    label,
    title: `RTP registry brief: ${context.workspace.name ?? "Current workspace"}`,
    summary: hasRtpFundingBackedReleaseReviewPressure(context)
      ? `The RTP registry currently shows ${context.counts.cycles} cycle${context.counts.cycles === 1 ? "" : "s"}. ${rtpFundingReviewPressure}`
      : `The RTP registry currently shows ${context.counts.cycles} cycle${context.counts.cycles === 1 ? "" : "s"}, with packets split between ${context.counts.refreshRecommendedCount} needing refresh and ${context.counts.noPacketCount} still missing a generated packet.`,
    findings: [
      `${context.counts.draftCycles} draft, ${context.counts.publicReviewCycles} public-review, ${context.counts.adoptedCycles} adopted, ${context.counts.archivedCycles} archived.`,
      context.recommendedCycle
        ? `Recommended next cycle: ${context.recommendedCycle.title} (${context.recommendedCycle.status}, ${context.recommendedCycle.packetFreshnessLabel}).`
        : "No RTP cycle is visible yet from the registry snapshot.",
      context.operationsSummary.nextCommand
        ? `Workspace next command: ${context.operationsSummary.nextCommand.title}.`
        : queueNotice(context.operationsSummary) ?? "No broader workspace queue currently outranks the RTP registry.",
    ],
    nextSteps: [
      context.recommendedCycle
        ? `Use ${context.recommendedCycle.title} as the next RTP cycle to work, rather than reading the registry as a list.`
        : "Create the first RTP cycle so the registry can become a real operating surface.",
      context.counts.refreshRecommendedCount > 0 || context.counts.noPacketCount > 0
        ? "Work packet pressure alongside cycle status so the registry stays honest about board/binder readiness."
        : "Keep chapters, packets, and the queue in step as cycles advance between draft, public review, and adopted states.",
    ],
    evidence: [
      `Workspace role: ${context.workspace.role ?? "Unknown"}`,
      `Queue depth: ${queueDepth(context.operationsSummary)}`,
    ],
    quickLinks: buildAssistantOperations(context),
  };
}

function buildRtpResponse(context: RtpAssistantContext, workflowId: string): AssistantResponse {
  const label = findAssistantAction(context.kind, workflowId)?.label ?? "RTP brief";
  const rtpFundingReviewCount = context.operationsSummary.counts.rtpFundingReviewPackets;
  const grantsRoutedRtpFundingReview = isRtpFundingReviewRoutedThroughGrants(context);
  const rtpFundingReviewPressure = formatRtpFundingBackedReleaseReviewPressure(rtpFundingReviewCount);
  const cyclePacketWorkPosture = resolveRtpPacketWorkPostureFromCounts({
    linkedReportCount: context.packetSummary.linkedReportCount,
    noPacketCount: context.packetSummary.noPacketCount,
    refreshRecommendedCount: context.packetSummary.refreshRecommendedCount,
  });

  if (workflowId === "rtp-packet-generate") {
    return {
      workflowId,
      label,
      title: `First packet plan: ${context.rtpCycle.title}`,
      summary: `${context.rtpCycle.title} still needs a usable current RTP board packet artifact, so generate planning is the top cycle-level packet move right now.`,
      findings: [
        context.packetSummary.linkedReportCount > 0
          ? `${context.packetSummary.linkedReportCount} linked packet${context.packetSummary.linkedReportCount === 1 ? " is" : "s are"} visible, with ${context.packetSummary.noPacketCount} missing a generated artifact.`
          : "No linked packet record exists yet, so the cycle still needs its first RTP board-packet trail.",
        context.packetSummary.recommendedReport
          ? `${context.packetSummary.recommendedReport.title ?? "Lead packet"} is in ${context.packetSummary.recommendedReport.packetFreshness.label.toLowerCase()}.`
          : "Once the first packet record exists, it can be generated and reviewed like any other RTP packet.",
        context.readiness.ready
          ? "Cycle readiness is materially in place for first-packet generation."
          : context.readiness.reason,
      ],
      nextSteps: [
        context.packetSummary.recommendedReport
          ? `Open /reports/${context.packetSummary.recommendedReport.id} to confirm packet sections and generate basis.`
          : "Create or attach the first RTP board packet record before expecting artifact generation.",
        context.readiness.ready
          ? "Once packet sections and source basis are confirmed, generate the first board packet artifact."
          : context.readiness.nextSteps[0] ?? "Tighten the missing cycle setup before generating the first board packet.",
      ],
      evidence: [
        rtpEvidenceLine(context, "Chapters", context.counts.chapters, ASSISTANT_READ_SUBJECTS.rtpChapters),
        rtpEvidenceLine(context, "Linked projects", context.counts.linkedProjects, ASSISTANT_READ_SUBJECTS.rtpLinkedProjects),
        `No-packet count: ${context.packetSummary.noPacketCount}`,
      ],
      quickLinks: buildAssistantOperations(context),
    };
  }

  if (workflowId === "rtp-packet-refresh") {
    return {
      workflowId,
      label,
      title: `Refresh plan: ${context.rtpCycle.title}`,
      summary: `${context.rtpCycle.title} has a stale RTP packet basis, so refresh planning is the top cycle-level packet move right now.`,
      findings: [
        `${context.packetSummary.linkedReportCount} linked packet${context.packetSummary.linkedReportCount === 1 ? " is" : "s are"} visible, with ${context.packetSummary.refreshRecommendedCount} needing refresh.`,
        context.packetSummary.recommendedReport
          ? `${context.packetSummary.recommendedReport.title ?? "Lead packet"} is in ${context.packetSummary.recommendedReport.packetFreshness.label.toLowerCase()}.`
          : "No linked packet record is available yet, so refresh is not possible until packet generation exists.",
        context.operationsSummary.nextCommand
          ? `Workspace queue pressure: ${context.operationsSummary.nextCommand.title}. ${context.operationsSummary.nextCommand.detail}`
          : queueNotice(context.operationsSummary) ?? "No broader workspace queue pressure is currently outranking packet refresh for this cycle.",
      ],
      nextSteps: [
        context.packetSummary.recommendedReport
          ? `Open /reports/${context.packetSummary.recommendedReport.id} to inspect drift before regenerating the packet.`
          : "Create or attach a packet record before expecting refresh behavior.",
        "Recheck cycle changes, enabled sections, and packet trace before regenerating the artifact.",
      ],
      evidence: [
        rtpEvidenceLine(context, "Chapters", context.counts.chapters, ASSISTANT_READ_SUBJECTS.rtpChapters),
        rtpEvidenceLine(context, "Linked projects", context.counts.linkedProjects, ASSISTANT_READ_SUBJECTS.rtpLinkedProjects),
        `Refresh count: ${context.packetSummary.refreshRecommendedCount}`,
      ],
      quickLinks: buildAssistantOperations(context),
    };
  }

  if (workflowId === "rtp-packet-release") {
    return {
      workflowId,
      label,
      title: `Release review: ${context.rtpCycle.title}`,
      summary: hasRtpFundingBackedReleaseReviewPressure(context)
        ? `${context.rtpCycle.title} has a current RTP packet, but ${rtpFundingReviewPressure}`
        : `${context.rtpCycle.title} has a current RTP packet, so a release review is the next step for this cycle right now.`,
      findings: [
        `${context.packetSummary.linkedReportCount} linked packet${context.packetSummary.linkedReportCount === 1 ? " is" : "s are"} visible.`,
        context.packetSummary.recommendedReport
          ? hasRtpFundingBackedReleaseReviewPressure(context)
            ? `${context.packetSummary.recommendedReport.title ?? "Lead packet"} is current, but ${grantsRoutedRtpFundingReview ? "grants follow-through is" : "funding-backed release-review pressure is"} still open.`
            : `${context.packetSummary.recommendedReport.title ?? "Lead packet"} is in ${context.packetSummary.recommendedReport.packetFreshness.label.toLowerCase()}.`
          : "No linked packet record is available yet, so release-review work is premature.",
        context.readiness.ready
          ? "Cycle readiness is materially in place for release-review work."
          : context.readiness.reason,
      ],
      nextSteps: [
        hasRtpFundingBackedReleaseReviewPressure(context)
          ? grantsRoutedRtpFundingReview
            ? "Resolve the grants follow-through before treating the current packet as settled."
            : "Resolve the funding-backed release-review pressure before treating the current packet as settled."
          : context.packetSummary.recommendedReport
          ? `Open /reports/${context.packetSummary.recommendedReport.id} to check whether the lead board packet is ready to release.`
          : "Create and mature a packet before expecting release-review work.",
        "Check packet freshness, cycle drift, and where each figure came from before board or public use.",
      ],
      evidence: [
        rtpEvidenceLine(context, "Chapters", context.counts.chapters, ASSISTANT_READ_SUBJECTS.rtpChapters),
        rtpEvidenceLine(context, "Linked projects", context.counts.linkedProjects, ASSISTANT_READ_SUBJECTS.rtpLinkedProjects),
        `Packet reports: ${context.packetSummary.linkedReportCount}`,
      ],
      quickLinks: buildAssistantOperations(context),
    };
  }

  if (workflowId === "rtp-packet") {
    return {
      workflowId,
      label,
      title: `Report packet for ${context.rtpCycle.title}`,
      summary: context.packetSummary.recommendedReport
        ? cyclePacketWorkPosture === "generate"
          ? `${context.rtpCycle.title} currently needs generate work before release-review work, and the lead packet is ${context.packetSummary.recommendedReport.title ?? "its lead board packet"}.`
          : cyclePacketWorkPosture === "refresh"
            ? `${context.rtpCycle.title} currently points first to ${context.packetSummary.recommendedReport.title ?? "its lead board packet"}, which still needs refresh before release-review work.`
            : hasRtpFundingBackedReleaseReviewPressure(context)
              ? `${context.rtpCycle.title} currently points first to ${context.packetSummary.recommendedReport.title ?? "its lead board packet"}, which is current but still under ${grantsRoutedRtpFundingReview ? "grants follow-through" : "funding-backed release-review pressure"}.`
              : `${context.rtpCycle.title} currently points first to ${context.packetSummary.recommendedReport.title ?? "its lead board packet"}, which is materially current for release-review work.`
        : `${context.rtpCycle.title} does not yet have a linked RTP board packet, so the packet trail still needs to be established.`,
      findings: [
        `${context.packetSummary.linkedReportCount} linked packet${context.packetSummary.linkedReportCount === 1 ? "" : "s"}, ${context.packetSummary.refreshRecommendedCount} needing refresh, ${context.packetSummary.noPacketCount} with no generated artifact.`,
        hasRtpFundingBackedReleaseReviewPressure(context)
          ? rtpFundingReviewPressure
          : context.packetSummary.recommendedReport
          ? context.packetSummary.recommendedReport.packetFreshness.detail
          : "No linked packet record is available to refresh or review yet.",
        context.operationsSummary.nextCommand
          ? `Workspace queue pressure: ${context.operationsSummary.nextCommand.title}. ${context.operationsSummary.nextCommand.detail}`
          : queueNotice(context.operationsSummary) ?? "No broader workspace queue pressure is currently outranking this RTP cycle from the current snapshot.",
      ],
      nextSteps: [
        hasRtpFundingBackedReleaseReviewPressure(context)
          ? grantsRoutedRtpFundingReview
            ? "Work the grants follow-through before treating this packet as settled."
            : "Work the funding side of the release review before treating this packet as settled."
          : context.packetSummary.recommendedReport
          ? `Open /reports/${context.packetSummary.recommendedReport.id} to act on this RTP packet.`
          : "Create or attach the first RTP board packet before treating this cycle as packet-ready.",
        context.readiness.ready
          ? "Once the packets are current, keep chapter workflow and project linkage aligned with the current cycle phase."
          : context.readiness.nextSteps[0] ?? "Tighten the missing cycle setup before building more packet surface area.",
      ],
      evidence: [
        rtpEvidenceLine(context, "Chapters", context.counts.chapters, ASSISTANT_READ_SUBJECTS.rtpChapters),
        rtpEvidenceLine(context, "Linked projects", context.counts.linkedProjects, ASSISTANT_READ_SUBJECTS.rtpLinkedProjects),
        rtpEvidenceLine(context, "Engagement campaigns", context.counts.engagementCampaigns, ASSISTANT_READ_SUBJECTS.engagementCampaigns),
      ],
      quickLinks: buildAssistantOperations(context),
    };
  }

  return {
    workflowId,
    label,
    title: `RTP brief: ${context.rtpCycle.title}`,
    summary: `${context.rtpCycle.title} is currently ${context.rtpCycle.status}, ${context.readiness.label.toLowerCase()}, and ${context.workflow.label.toLowerCase()}.`,
    findings: [
      context.rtpCycle.summary || "The RTP cycle record does not yet carry a strong summary narrative.",
      describeRtpChapterScope(context),
      ...rtpFinancialElementLines(context),
      context.operationsSummary.nextCommand
        ? `Workspace next command: ${context.operationsSummary.nextCommand.title}.`
        : context.packetSummary.recommendedReport
          ? `Suggested packet: ${context.packetSummary.recommendedReport.title ?? "board packet"}.`
          : queueNotice(context.operationsSummary) ?? "Nothing in the queue and no packet to work on beyond the cycle record itself.",
    ],
    nextSteps: [
      context.readiness.ready
        ? "Work the project list, engagement, and packet review from this cycle."
        : `Close the remaining ${context.readiness.totalCheckCount - context.readiness.readyCheckCount} setup gap${context.readiness.totalCheckCount - context.readiness.readyCheckCount === 1 ? "" : "s"} before treating this cycle as fully review-ready.`,
      context.packetSummary.linkedReportCount > 0
        ? "Keep RTP packet freshness aligned with chapter and project changes as the cycle moves phases."
        : "Create the first board packet once the cycle basis is clean enough to support it.",
    ],
    evidence: [
      `Geography: ${context.rtpCycle.geographyLabel ?? "Missing"}`,
      `Horizon: ${context.rtpCycle.horizonStartYear ?? "?"}–${context.rtpCycle.horizonEndYear ?? "?"}`,
      `Updated: ${formatDateTime(context.rtpCycle.updatedAt)}`,
    ],
    quickLinks: buildAssistantOperations(context),
  };
}

function buildPlanResponse(context: PlanAssistantContext, workflowId: string): AssistantResponse {
  const label = findAssistantAction(context.kind, workflowId)?.label ?? "Plan brief";

  if (workflowId === "plan-gaps") {
    return {
      workflowId,
      label,
      title: `Plan gaps: ${context.plan.title}`,
      summary: `${context.plan.title} is currently ${context.readiness.label.toLowerCase()}, with ${context.readiness.missingCheckCount} explicit gap${context.readiness.missingCheckCount === 1 ? "" : "s"} still visible in the record-driven setup check.` ,
      findings: [
        context.readiness.reason,
        context.readiness.missingCheckLabels.length > 0
          ? `Missing basis: ${context.readiness.missingCheckLabels.join(", ")}.`
          : "No explicit setup gaps are currently flagged on this plan.",
        context.operationsSummary.nextCommand
          ? `Workspace queue pressure: ${context.operationsSummary.nextCommand.title}. ${context.operationsSummary.nextCommand.detail}`
          : queueNotice(context.operationsSummary) ?? "No broader workspace queue pressure is currently outranking this plan from the current snapshot.",
      ],
      nextSteps: [
        context.readiness.nextSteps[0] ?? "Tighten the missing plan basis before treating this as handoff-ready.",
        context.linkageCounts.reports > 0 ? "Recheck linked reports after the missing basis is closed." : "Create or attach a report only after the plan basis is less thin.",
      ],
      evidence: [
        `Scenarios: ${context.linkageCounts.scenarios}`,
        `Campaigns: ${context.linkageCounts.engagementCampaigns}`,
        `Reports: ${context.linkageCounts.reports}`,
      ],
      quickLinks: buildAssistantOperations(context),
    };
  }

  return {
    workflowId,
    label,
    title: `Plan brief: ${context.plan.title}`,
    summary: `${context.plan.title} is currently ${context.plan.status}, ${context.readiness.label.toLowerCase()}, and ${context.workflow.label.toLowerCase()}.`,
    findings: [
      context.plan.summary || "The plan record does not yet carry a strong summary narrative.",
      context.artifactCoverage.detail,
      context.operationsSummary.nextCommand
        ? `Workspace next command: ${context.operationsSummary.nextCommand.title}.`
        : queueNotice(context.operationsSummary) ?? "Workspace command queue is currently clear from this snapshot.",
    ],
    nextSteps: [
      context.readiness.missingCheckCount > 0
        ? `Close the remaining ${context.readiness.missingCheckCount} setup gap${context.readiness.missingCheckCount === 1 ? "" : "s"} before treating the plan as review-ready.`
        : "Use the current plan basis to drive the next packet, scenario, or engagement move.",
      context.project ? `Keep ${context.project.name} as the project that actually delivers this plan.` : "Attach a project if this plan should drive reporting or delivery controls.",
    ],
    evidence: [
      `Plan type: ${context.plan.planType}`,
      `Geography: ${context.plan.geographyLabel ?? "Missing"}`,
      `Horizon year: ${context.plan.horizonYear ?? "Missing"}`,
    ],
    quickLinks: buildAssistantOperations(context),
  };
}

function buildProgramResponse(context: ProgramAssistantContext, workflowId: string): AssistantResponse {
  const label = findAssistantAction(context.kind, workflowId)?.label ?? "Program brief";
  const { linkageCounts, packetSummary, program } = context;
  const report = packetSummary.recommendedReport;
  const linked = countList([
    [linkageCounts.plans, linkageCounts.plans === 1 ? "plan" : "plans"],
    [linkageCounts.engagementCampaigns, linkageCounts.engagementCampaigns === 1 ? "campaign" : "campaigns"],
    [linkageCounts.reports, linkageCounts.reports === 1 ? "report" : "reports"],
  ]);
  const packetStep = report
    ? `Open ${replyLink(report.title ?? "the report", `/reports/${report.id}`)}.`
    : `Add a report from ${replyLink(program.title, `/programs/${program.id}`)}.`;

  if (workflowId === "program-funding") return buildFundingResponse(context, workflowId, label);

  if (workflowId === "program-packet") {
    return {
      workflowId,
      label,
      title: `Report packet for ${program.title}`,
      summary: report
        ? `${report.title ?? "The report packet"}: ${report.packetFreshness.label}.`
        : "No report is linked to this program.",
      findings: [
        ...(report ? [report.packetFreshness.detail] : []),
        ...(packetSummary.attentionCount > 0
          ? [`${pluralize(packetSummary.attentionCount, "linked report")} ${packetSummary.attentionCount === 1 ? "needs" : "need"} attention.`]
          : []),
      ],
      nextSteps: [packetStep],
      evidence: [],
      quickLinks: buildAssistantOperations(context),
    };
  }

  const funding = fundingStep(context);
  const linkedOpportunities = context.fundingSummary.opportunityCount ?? 0;
  return {
    workflowId,
    label,
    title: program.title,
    summary: `${context.readiness.label}. ${context.workflow.label}.`,
    findings: [
      ...(program.summary ? [program.summary] : []),
      ...(linked ? [`${linked} linked.`] : []),
      fundingOpportunitiesUnassessed(context)
        ? fundingOpportunityFallback
        : linkedOpportunities > 0
          ? `${pluralize(linkedOpportunities, "funding opportunity", "funding opportunities")} linked.`
          : "No funding opportunities are linked.",
      ...(packetSummary.attentionCount > 0
        ? [`${pluralize(packetSummary.attentionCount, "linked report")} ${packetSummary.attentionCount === 1 ? "needs" : "need"} attention.`]
        : []),
    ],
    nextSteps: [
      funding
        ? `${funding.title}: open ${replyLink("funding", funding.href)}.`
        : packetSummary.attentionCount > 0 || !report
          ? packetStep
          : `Open ${replyLink(program.title, `/programs/${program.id}`)}.`,
    ],
    evidence: [
      `Cycle: ${program.cycleName}`,
      ...(program.sponsorAgency ? [`Sponsor: ${program.sponsorAgency}`] : []),
    ],
    quickLinks: buildAssistantOperations(context),
  };
}

function buildScenarioResponse(context: ScenarioAssistantContext, workflowId: string): AssistantResponse {
  const label = findAssistantAction(context.kind, workflowId)?.label ?? "Scenario compare";

  if (workflowId === "scenario-handoff") {
    return {
      workflowId,
      label,
      title: `Handoff readiness for ${context.scenarioSet.title}`,
      summary: `${context.comparisonSummary.readyAlternatives} of ${context.comparisonSummary.totalAlternatives} alternatives are currently ready for a serious baseline-linked handoff into Analysis Studio or reporting.`,
      findings: [
        context.baselineEntry
          ? `Baseline registered: ${context.baselineEntry.label}${context.baselineEntry.attachedRunId ? " with attached run evidence" : " but still missing a run attachment"}.`
          : "No baseline entry is registered yet, so the handoff cannot be complete.",
        context.comparisonBoard.length > 0
          ? `${pluralize(context.comparisonBoard.length, "comparison-ready alternative")} can already open with explicit baseline pairing.`
          : "No comparison-ready alternatives are visible yet.",
        context.linkedReports.length > 0
          ? `${pluralize(context.linkedReports.length, "linked report")} already touch this scenario set's evidence chain.`
          : "No linked reports are currently carrying this scenario set forward.",
      ],
      nextSteps: [
        context.comparisonSummary.readyAlternatives > 0
          ? "Open a ready alternative in Analysis Studio and preserve the baseline pairing for the next review cycle."
          : "Attach distinct runs to baseline and at least one alternative before expecting a meaningful handoff.",
        context.linkedReports.some((report) => report.comparisonReady)
          ? "Use the comparison-ready report linkages as the first downstream packet candidates."
          : "Create a report only after the baseline-versus-alternative evidence is explicit and stable.",
      ],
      evidence: [
        `Baseline present: ${context.baselineEntry ? "yes" : "no"}`,
        `Ready alternatives: ${context.comparisonSummary.readyAlternatives}`,
        `Linked reports: ${context.linkedReports.length}`,
      ],
    };
  }

  const topCard = context.comparisonBoard[0] ?? null;
  return {
    workflowId,
    label,
    title: `Scenario comparison brief: ${context.scenarioSet.title}`,
    summary: topCard
      ? `${topCard.candidateLabel} currently reads as the strongest ready comparison against ${topCard.baselineLabel}, with ${topCard.changedMetricCount} headline/supporting metrics moving.`
      : `This scenario set is not comparison-ready yet because baseline or alternative run evidence is still missing or duplicated.`,
    findings: [
      context.scenarioSet.planningQuestion || "No planning question is currently recorded for the scenario set.",
      topCard
        ? `${topCard.candidateLabel} vs ${topCard.baselineLabel}: ${topCard.headlineMetrics.map((metric) => `${metric.label} ${metric.deltaLabel}`).join(" · ")}.`
        : "No comparison card is available to summarize yet.",
      `${context.comparisonSummary.readyAlternatives}/${context.comparisonSummary.totalAlternatives} alternatives are ready for evidence-backed comparison.`,
    ],
    nextSteps: [
      topCard ? `Open ${topCard.candidateLabel} in Analysis Studio to inspect the delta board with the baseline pinned.` : "Attach distinct baseline and alternative runs before trying to interpret scenario movement.",
      "Keep scenario assumptions attached to entries rather than burying them in narrative prose.",
    ],
    evidence: [
      `Baseline entry: ${context.baselineEntry?.label ?? "Missing"}`,
      `Comparison cards: ${context.comparisonBoard.length}`,
      `Linked reports: ${context.linkedReports.length}`,
    ],
  };
}

/**
 * THE GUIDED FIRST RUN — the launch workflow's answer when a model has never
 * run: it walks the planner through the three launcher choices, in the
 * launcher's own words, and points at the launcher. It GUIDES; IT NEVER
 * CREATES A RUN.
 *
 * CREATION IS A RECORDED REFUSAL, restated here because this is the seam an
 * agent would push on. The registered `launch_model_run` action re-queues an
 * EXISTING run precisely because the planner supplied the study area, the
 * engine, and the zone geography when they created it; creating a NEW run
 * (`POST /runs`) takes all three in its body, and the catalog's registration
 * note refuses that shape deliberately — every argument for the relaunch
 * action depends on the agent supplying none of those. So this workflow's
 * whole output is explanation plus a navigation link, and it must never grow
 * an `executeAction`.
 *
 * QUOTED, NOT INVENTED. The engine descriptions, runtime expectations, and
 * caveats are read verbatim from `MANAGED_RUN_MODE_DEFINITIONS` — the same
 * registry the launcher renders — and the zone-resolution consequence quotes
 * `LINK_VALIDATION_NOT_SUPPORTED_CAVEAT` from the zone-resolution vocabulary.
 * A paraphrase here would be a second implementation of the launcher's own
 * words, free to drift from what the planner actually sees on the screen.
 *
 * Reachability: the quick link `model-first-run-guide` (operations.ts) carries
 * the catalog-listed `model-launch` workflow id, and this branch also answers
 * a workflowId of `model-first-run` directly so a future catalog entry for the
 * guided flow lands on a builder that already exists. (`model-first-run` is
 * not in the catalog today; adding it is `catalog.ts`'s owner's decision.)
 */
function buildModelFirstRunResponse(context: ModelAssistantContext, workflowId: string): AssistantResponse {
  const label = findAssistantAction(context.kind, workflowId)?.label ?? "Launch plan";
  const launcherHref = `/models/${context.model.id}`;
  const offeredEngines = MANAGED_RUN_MODE_DEFINITIONS.filter(
    (definition) => definition.availability !== "prototype"
  );

  return {
    workflowId,
    label,
    title: `Plan the first run of ${context.model.title}`,
    summary:
      "This model has no recorded runs yet. A first run is three choices: where (the study area), how (the engine), and at what resolution (the zone geography). Every one of them is yours to make on the launcher. This walkthrough explains each choice in the launcher's own words; it creates and launches nothing.",
    findings: [
      "STUDY AREA: where the run looks. OpenPlan never assumes your geography: you pick your own county, city, or region through the study area picker on the launcher, and the analysis covers exactly what you picked. A study area inherited from a project says where it came from on the launcher itself.",
      ...offeredEngines.map(
        (definition) =>
          `ENGINE (${definition.label}): ${definition.summaryDetail} ${definition.runtimeExpectation} Caveat: ${definition.caveatSummary}`
      ),
      `ZONE GEOGRAPHY: how finely the study area is divided (census tracts by default, block groups about three times finer, offered for Fast Screening runs). Resolution decides what a run's results can later be tested against: ${LINK_VALIDATION_NOT_SUPPORTED_CAVEAT}`,
      context.readiness.reason,
    ],
    nextSteps: [
      `Open the launcher at ${launcherHref}, pick the study area, choose an engine, and press launch yourself. The copilot does not create runs, so nothing happens until you do.`,
      context.scenarioEntryOptions.length > 0
        ? "Choose a scenario entry with explicit assumptions so the first run has a traceable planning frame."
        : "A scenario set is optional for a first run; you can attach one later so execution evidence does not float free of planning context.",
    ],
    evidence: [
      `Recorded runs: ${context.recentModelRuns.length}`,
      `Readiness checks passed: ${context.readiness.readyCheckCount}/${context.readiness.totalCheckCount}`,
      `Engines offered by the launcher registry: ${offeredEngines.map((definition) => definition.label).join(", ")}`,
    ],
    caution:
      "Every engine's caveat above is quoted from the launcher itself. Repeat it with any result. A completed first run is working material for screening, not a calibrated forecast.",
    quickLinks: buildAssistantOperations(context),
  };
}

function buildModelResponse(context: ModelAssistantContext, workflowId: string): AssistantResponse {
  const label = findAssistantAction(context.kind, workflowId)?.label ?? "Model readiness";

  if (
    workflowId === "model-first-run" ||
    (workflowId === "model-launch" && context.recentModelRuns.length === 0 && !context.schemaPending)
  ) {
    return buildModelFirstRunResponse(context, workflowId);
  }

  if (workflowId === "model-launch") {
    return {
      workflowId,
      label,
      title: `Recommended next launch step for ${context.model.title}`,
      summary: `${context.workflow.label}. The safest useful next move is to tighten missing readiness checks first, then launch or validate against the most explicit scenario evidence already linked to the model.`,
      findings: [
        context.workflow.reason,
        context.launchTemplate.queryText
          ? "A default query template already exists in the model configuration."
          : "No default query template is stored in the model configuration yet.",
        context.launchTemplate.corridorGeojson
          ? "A corridor geometry template is already embedded for launch scaffolding."
          : "No corridor geometry template is embedded yet, so launch inputs still need manual assembly.",
      ],
      nextSteps: [
        context.readiness.missingCheckCount > 0
          ? `Close the remaining ${context.readiness.missingCheckCount} readiness gap${context.readiness.missingCheckCount === 1 ? "" : "s"} before treating this as a stable execution surface.`
          : "The readiness board is green enough to move into a controlled validation or pilot run.",
        context.scenarioEntryOptions.length > 0
          ? "Choose a scenario entry with explicit assumptions so the launch has a traceable planning frame."
          : "Attach a scenario set or scenario entries so execution evidence does not float free of planning context.",
      ],
      evidence: [
        `Recent model runs: ${context.recentModelRuns.length}`,
        `Scenario options: ${context.scenarioEntryOptions.length}`,
        `Readiness checks passed: ${context.readiness.readyCheckCount}/${context.readiness.totalCheckCount}`,
      ],
      caution: "A green light here means you are ready to launch, not that the result is scientifically valid or production-grade model certification.",
    };
  }

  return {
    workflowId,
    label,
    title: `Model readiness: ${context.model.title}`,
    summary: `${context.readiness.label}. The model currently passes ${context.readiness.readyCheckCount} of ${context.readiness.totalCheckCount} readiness checks and ${context.workflow.label.toLowerCase()}.`,
    findings: [
      context.readiness.reason,
      context.workflow.reason,
      context.readiness.checks.filter((check) => !check.ready).length > 0
        ? `Missing checks: ${context.readiness.checks.filter((check) => !check.ready).map((check) => check.label).join(", ")}.`
        : "No readiness gaps are currently flagged by the record-driven check set.",
    ],
    nextSteps: [
      context.readiness.missingCheckCount > 0
        ? "Resolve the missing readiness checks before expanding downstream dependence on this model."
        : "Keep the current readiness by recording validation and run evidence as it happens.",
      context.schemaPending
        ? "Apply the pending model-run schema before depending on execution history inside this view."
        : "Use recent model runs plus explicit links to keep provenance tight.",
    ],
    evidence: [
      `Linked plans: ${context.linkageCounts.plans}`,
      `Linked datasets: ${context.linkageCounts.datasets}`,
      `Linked reports: ${context.linkageCounts.reports}`,
    ],
  };
}

function buildReportResponse(context: ReportAssistantContext, workflowId: string): AssistantResponse {
  const label =
    findAssistantAction(context.kind, workflowId)?.label ??
    (context.kind === "rtp_packet_report" ? "RTP packet audit" : "Report audit");
  const holdCount = context.runAudit.filter((item) => item.gate.decision !== "PASS").length;
  const packetFreshness = getReportPacketFreshness({
    latestArtifactKind: context.report.latestArtifactKind,
    generatedAt: context.report.generatedAt,
    updatedAt: context.report.updatedAt,
  });
  const packetPosture = resolveRtpPacketWorkPostureFromFreshnessLabel(packetFreshness.label);

  if (workflowId === "rtp-packet-generate") {
    return {
      workflowId,
      label,
      title: `First packet plan for ${context.report.title}`,
      summary: `${context.report.title} still needs its first usable RTP board packet artifact. The main job now is confirming that the cycle basis, packet sections, and source runs are strong enough to justify generate work.`,
      findings: [
        context.rtpCycle ? `RTP cycle: ${context.rtpCycle.title} · ${context.rtpCycle.status}.` : null,
        `Packet freshness: ${packetFreshness.label}. ${packetFreshness.detail}`,
        context.sectionCount > 0
          ? `${context.enabledSections} of ${context.sectionCount} packet sections are enabled on the record.`
          : "No report sections are currently attached to this packet record.",
        context.runs.length > 0
          ? `${context.runs.length} linked run${context.runs.length === 1 ? " is" : "s are"} available to support the first artifact.`
          : "No source runs are attached yet, so a first packet would have little behind it.",
      ].filter(Boolean) as string[],
      nextSteps: [
        "Confirm the packet layout and section coverage before generating the first artifact.",
        context.runs.length > 0
          ? "Use the linked run summaries and cycle context as the minimum provenance basis for first generation."
          : "Attach at least one defendable source run or equivalent basis before treating first generation as meaningful.",
      ],
      evidence: [
        context.rtpCycle ? `RTP cycle: ${context.rtpCycle.id}` : null,
        `Enabled sections: ${context.enabledSections}/${context.sectionCount}`,
        `Linked runs: ${context.runs.length}`,
        `Artifacts: ${context.artifactCount}`,
      ].filter(Boolean) as string[],
      quickLinks: buildAssistantOperations(context),
    };
  }

  if (workflowId === "rtp-packet-refresh") {
    return {
      workflowId,
      label,
      title: `Refresh plan for ${context.report.title}`,
      summary: `${context.report.title} already has a packet trail, but the current cycle or packet record changed after the last generation. Refresh work should verify what drifted before regenerating.`,
      findings: [
        context.rtpCycle ? `RTP cycle: ${context.rtpCycle.title} · ${context.rtpCycle.status}.` : null,
        `Packet freshness: ${packetFreshness.label}. ${packetFreshness.detail}`,
        context.latestArtifact
          ? `Latest artifact generated ${formatDateTime(context.latestArtifact.generatedAt)}.`
          : "No previous artifact is attached, so this behaves more like first-packet generation than a true refresh.",
        `${context.runAudit.length} run-audit entries are attached, with ${holdCount} non-pass gate decision${holdCount === 1 ? "" : "s"}.`,
      ].filter(Boolean) as string[],
      nextSteps: [
        "Review cycle drift, enabled sections, and packet basis before regenerating the artifact.",
        holdCount > 0
          ? "Clear or explicitly acknowledge held audit items before refreshing the packet."
          : "Once drift is understood, regenerate the packet from current cycle state.",
      ],
      evidence: [
        context.rtpCycle ? `RTP cycle updated: ${formatDateTime(context.rtpCycle.updatedAt)}` : null,
        `Latest artifact kind: ${context.report.latestArtifactKind ?? "None"}`,
        `Run-audit rows: ${context.runAudit.length}`,
      ].filter(Boolean) as string[],
      quickLinks: buildAssistantOperations(context),
    };
  }

  if (workflowId === "report-release" || workflowId === "rtp-packet-release") {
    return {
      workflowId,
      label,
      title: `Release check for ${context.report.title}`,
      summary: context.latestArtifact
        ? context.rtpCycle
          ? `${context.report.title} is an RTP-linked packet for ${context.rtpCycle.title}, and release confidence still depends on packet freshness, cycle drift, the run audit, and unresolved gate holds attached inside artifact metadata.`
          : `${context.report.title} has a generated ${context.latestArtifact.artifactKind} artifact, but release confidence still depends on the run audit, source context, and any unresolved gate holds attached inside that artifact metadata.`
        : `${context.report.title} is not release-ready yet because no generated artifact exists to review.`,
      findings: [
        context.rtpCycle ? `RTP cycle: ${context.rtpCycle.title} · ${context.rtpCycle.status}.` : null,
        context.rtpCycle ? `Packet freshness: ${packetFreshness.label}. ${packetFreshness.detail}` : null,
        context.latestArtifact
          ? `Latest artifact generated ${formatDateTime(context.latestArtifact.generatedAt)}.`
          : "No artifact has been generated yet.",
        `${context.runAudit.length} run-audit entries are attached, with ${holdCount} non-pass gate decision${holdCount === 1 ? "" : "s"}.`,
        context.sourceContext
          ? `Source snapshot includes ${String(context.sourceContext.linkedRunCount ?? context.runs.length)} linked runs and ${String(context.sourceContext.decisionCount ?? 0)} decisions.`
          : "No structured sourceContext payload was captured on the latest artifact.",
      ].filter(Boolean) as string[],
      nextSteps: [
        context.latestArtifact ? "Review the latest artifact rather than the draft record alone before sharing anything." : "Generate an artifact first so there is a stable packet to review.",
        context.rtpCycle && packetPosture === "refresh"
          ? "Refresh this RTP packet from current cycle state before treating it as ready for release-review work."
          : null,
        holdCount > 0
          ? "Clear or explicitly acknowledge the held run-audit items before external release."
          : "Verify citations and narrative accuracy even though the current audit trail is materially cleaner.",
      ].filter(Boolean) as string[],
      evidence: [
        context.rtpCycle ? `RTP cycle: ${context.rtpCycle.id}` : null,
        `Linked runs: ${context.runs.length}`,
        `Enabled sections: ${context.enabledSections}/${context.sectionCount}`,
        `Artifacts: ${context.artifactCount}`,
      ].filter(Boolean) as string[],
      caution: "A generated packet is not self-certifying; release still requires human verification of claims, citations, and policy-sensitive framing.",
      quickLinks: buildAssistantOperations(context),
    };
  }

  return {
    workflowId,
    label,
    title: `${context.kind === "rtp_packet_report" ? "RTP packet audit" : "Report audit"}: ${context.report.title}`,
    summary: `${context.report.title} is grounded on ${pluralize(context.runs.length, "linked run")}, ${pluralize(context.enabledSections, "enabled section")}, and ${pluralize(context.artifactCount, "generated artifact")}.`,
    findings: [
      context.rtpCycle ? `RTP cycle: ${context.rtpCycle.title} · ${context.rtpCycle.status} · ${packetFreshness.label}.` : null,
      context.project ? `Project: ${context.project.name}.` : "No project is attached to this report.",
      context.runs.length > 0
        ? `Source runs: ${context.runs.slice(0, 3).map((run) => run.title).join(" · ")}.`
        : "No source runs are attached to the report.",
      context.engagementCampaign
        ? `Engagement linkage is active through ${context.engagementCampaign.title}.`
        : "No engagement linkage is visible through the report sections.",
    ].filter(Boolean) as string[],
    nextSteps: [
      context.rtpCycle && packetPosture !== "release"
        ? "Refresh this RTP packet from current cycle state before externalizing it."
        : null,
      context.runs.length > 0 ? "Cross-check the linked run summaries against the packet storyline." : "Attach source runs before treating the report as backed by analysis.",
      context.latestArtifact ? "Audit the latest artifact metadata rather than only the report record fields." : "Generate the first artifact to create a real review object.",
    ].filter(Boolean) as string[],
    evidence: [
      `Report type: ${context.report.reportType}`,
      context.rtpCycle ? `RTP cycle updated: ${formatDateTime(context.rtpCycle.updatedAt)}` : null,
      `Latest artifact kind: ${context.report.latestArtifactKind ?? "None"}`,
      `Run-audit rows: ${context.runAudit.length}`,
    ].filter(Boolean) as string[],
    quickLinks: buildAssistantOperations(context),
  };
}

function buildRunResponse(context: RunAssistantContext, workflowId: string): AssistantResponse {
  const label = findAssistantAction(context.kind, workflowId)?.label ?? "Run brief";

  if (workflowId === "run-compare") {
    const deltas = context.baselineRun ? buildMetricDeltas(context.run.metrics, context.baselineRun.metrics) : [];
    const headline = deltas.filter((delta) => ["overallScore", "accessibilityScore", "safetyScore", "equityScore"].includes(delta.key));
    return {
      workflowId,
      label,
      title: `Run comparison: ${context.run.title}`,
      summary: context.baselineRun
        // "flat" IS A CLAIM, and it must not be made for a pair that cannot be
        // subtracted. A delta is null either because one run has no value or
        // because the two runs measured the same thing differently (a corridor
        // screened against an ingested GTFS feed versus an OpenStreetMap stop
        // tally), and reporting the second as "flat" tells a planner the
        // opposite of the truth.
        ? `${context.run.title} is paired against ${context.baselineRun.title}. The most useful read is the headline score movement: ${headline.map((item) => `${item.label} ${item.incomparable ? "not comparable" : item.delta === null ? "not measured" : item.delta > 0 ? `+${item.delta}` : `${item.delta}`}`).join(" · ")}.`
        : `${context.run.title} does not currently have a baseline attached, so a score-delta comparison is not available yet.`,
      findings: [
        context.baselineRun ? `Baseline: ${context.baselineRun.title} captured ${formatDateTime(context.baselineRun.createdAt)}.` : "No baseline run is attached.",
        context.baselineRun
          ? headline.map((item) => `${item.label}: current ${item.current ?? "N/A"} vs baseline ${item.baseline ?? "N/A"}`).join(" · ")
          : "Pin a baseline run from Analysis Studio or a scenario deep link to light up comparison mode.",
        // The refusal is a property of the PAIR, so the first reason covers all
        // of them. Spread rather than defaulted to "", because a caveat shown on
        // every comparison is a caveat nobody reads — and an empty finding is a
        // blank bullet.
        ...(deltas
          .map((delta) => delta.incomparableReason)
          .filter((reason): reason is string => Boolean(reason))
          .slice(0, 1)),
        asString(context.run.metrics.confidence)
          ? `Current run confidence: ${String(context.run.metrics.confidence)}.`
          : "No explicit confidence label is stored on the current run.",
      ],
      nextSteps: [
        context.baselineRun ? "Read the comparison alongside the saved map settings before treating every difference as a design effect." : "Attach a baseline if you need a before/after or alternative comparison argument.",
        "Keep exported narratives honest about source limitations and human-review requirements.",
      ],
      evidence: [
        `Current run: ${context.run.id}`,
        `Baseline run: ${context.baselineRun?.id ?? "None"}`,
        `Created: ${formatDateTime(context.run.createdAt)}`,
      ],
      caution: "Score movement alone is not enough; the map settings, the filters applied, and source quality still matter when interpreting deltas.",
      quickLinks: buildAssistantOperations(context),
    };
  }

  return {
    workflowId,
    label,
    title: `Run brief: ${context.run.title}`,
    summary: `${context.run.title} currently reads as overall ${metricLabel(context.run.metrics, "overallScore")}, with accessibility ${metricLabel(context.run.metrics, "accessibilityScore")}, safety ${metricLabel(context.run.metrics, "safetyScore")}, and equity ${metricLabel(context.run.metrics, "equityScore")}.`,
    findings: [
      context.run.summary || "No stored summary text is attached to this run.",
      asString(context.run.metrics.confidence)
        ? `Confidence label: ${String(context.run.metrics.confidence)}.`
        : "The run does not expose an explicit confidence label in metrics.",
      asString(context.run.metrics.transitAccessTier)
        ? `Transit access tier: ${String(context.run.metrics.transitAccessTier)}.`
        : "No explicit transit-access tier is stored on this run.",
    ],
    nextSteps: [
      context.baselineRun ? "Use the compare workflow if you need to explain movement against a baseline." : "If this run will support a decision memo, attach a baseline or scenario context next.",
      "Read the run narrative and check its sources before turning it into public-facing language.",
    ],
    evidence: [
      `Created: ${formatDateTime(context.run.createdAt)}`,
      context.run.queryText ? `Query: ${context.run.queryText}` : "No query text stored.",
      `Workspace: ${context.workspace.name ?? "Current workspace"}`,
    ],
    quickLinks: buildAssistantOperations(context),
  };
}

/* ────────────────────────────────────────────────────────────────────────────
 * MODULE-LANE WORKFLOWS — deterministic, grounded answers for the seven module
 * surfaces, per the `ACTIONS_BY_KIND` contract in `catalog.ts`.
 *
 * FAILURE ≠ EMPTY IS THE WHOLE DISCIPLINE HERE. Every sub-summary on
 * `context.moduleLane` is `null` exactly when its read FAILED, so a null lane
 * gets a sentence saying the read failed — never a zero, never "no records".
 * The blanket read-failure disclosure is applied by `buildAssistantResponse`
 * on top of these per-sentence refusals.
 * ──────────────────────────────────────────────────────────────────────────── */

/** The sentence spoken INSTEAD of counts when a lane's read failed. */
function laneUnknown(context: ContextWithReadFailures, what: string, ...subjects: string[]): string {
  const failure = readFailure(context, ...subjects);
  return failure ? unknownBecauseUnread(failure, what) : `Unknown: ${what}. OpenPlan could not read the records.`;
}

function moduleLaneOf<M extends AssistantModuleLaneSummary["module"]>(
  context: WorkspaceAssistantContext,
  module: M
): Extract<AssistantModuleLaneSummary, { module: M }> | null {
  const lane = context.moduleLane;
  if (lane && lane.module === module) {
    return lane as Extract<AssistantModuleLaneSummary, { module: M }>;
  }
  return null;
}

/** "3 campaigns: 1 live, 2 drafts." with every zero left out. */
function countLine(total: number, singular: string, plural: string, parts: Array<[count: number, words: string]>): string {
  const list = countList(parts);
  return `${pluralize(total, singular, plural)}${list ? `: ${list}` : ""}.`;
}

function buildGrantsLaneResponse(context: WorkspaceAssistantContext, workflowId: string): AssistantResponse {
  const label = findAssistantAction(context.kind, workflowId)?.label ?? "Grants brief";
  const lane = moduleLaneOf(context, "grants");
  const opportunities = lane?.opportunities ?? null;
  const awards = lane?.awards ?? null;
  const lead = opportunities?.lead ?? null;
  const leadHref = lead ? `/grants?focusOpportunityId=${lead.id}#funding-opportunity-${lead.id}` : "/grants";
  const isDecision = lead?.deadlineKind === "decision";
  const leadDate = (isDecision ? lead?.decisionDueAt : lead?.closesAt) ?? null;
  const leadDay = formatWorkDeadlineDate(leadDate, lane?.timeZone);
  const leadIsPast = (fundingDaysUntil(leadDate, new Date()) ?? 0) < 0;
  const leadLine = lead && leadDay
    ? `${lead.title}: ${isDecision ? (leadIsPast ? "decision was due" : "decision due") : "closes"} ${leadDay}.`
    : null;
  const pressure = opportunities ? describeFundingDeadlines(opportunities) : "";
  const deadlineLine = !opportunities
    ? laneUnknown(context, "the grant deadlines", ASSISTANT_READ_SUBJECTS.fundingOpportunities)
    : pressure
      ? [pressure, leadLine].filter(Boolean).join(" ")
      : leadLine
        ? `Nothing is due within ${FUNDING_CLOSING_SOON_WINDOW_DAYS} days. Next: ${leadLine}`
        : opportunities.total > 0 ? "No upcoming deadline is on record." : "No funding opportunities are on record.";
  const opportunityLine = opportunities
    ? countLine(opportunities.total, "funding opportunity", "funding opportunities", [
        [opportunities.monitor, "monitored"],
        [opportunities.pursue, "marked pursue"],
        [opportunities.skip, "skipped"],
      ])
    : laneUnknown(context, "the funding opportunities", ASSISTANT_READ_SUBJECTS.fundingOpportunities);
  const awardLine = !awards
    ? laneUnknown(context, "the awards", ASSISTANT_READ_SUBJECTS.fundingAwards)
    : awards.total === 0
      ? "No awards are on record."
      : awards.awardedAmount !== null
        ? `${pluralize(awards.total, "award")} worth ${formatCurrency(awards.awardedAmount)}.`
        : `${pluralize(awards.total, "award")}. The total is unknown because an amount could not be read.`;
  const awardDetail = awards && countList([[awards.activeSpending, "being spent"], [awards.riskFlagged, "flagged as at risk"]]);
  const undecided = opportunities ? opportunities.awaitingDecision + opportunities.overdueDecision : 0;
  const nextStep = lead && leadLine
    ? `${isDecision ? "Decide pursue or skip on" : "Check"} ${replyLink(lead.title, leadHref)}.`
    : undecided > 0
      ? `Decide pursue or skip on ${pluralize(undecided, "opportunity", "opportunities")} in ${replyLink("Grants", "/grants")}.`
      : `Add or review opportunities in ${replyLink("Grants", "/grants")}.`;
  const shared = { workflowId, label, evidence: [], quickLinks: buildAssistantOperations(context) };

  if (workflowId === "grants-decision-queue") {
    return {
      ...shared,
      title: "Decisions and deadlines",
      summary: deadlineLine,
      findings: opportunities
        ? undecided > 0 ? [`${pluralize(undecided, "opportunity", "opportunities")} still ${undecided === 1 ? "needs" : "need"} a pursue or skip decision.`] : []
        : [],
      nextSteps: [nextStep],
    };
  }

  if (workflowId === "grants-awards") {
    return {
      ...shared,
      title: "Awards",
      summary: awardLine,
      findings: awardDetail ? [`${awardDetail}.`] : [],
      nextSteps: [
        awards && awards.total > 0
          ? `See each award in ${replyLink("Grants", "/grants?tab=awards")}.`
          : `Record an award in ${replyLink("Grants", "/grants?tab=awards")}.`,
      ],
    };
  }

  return {
    ...shared,
    title: `Grants in ${context.workspace.name ?? "this workspace"}`,
    summary: deadlineLine,
    findings: [opportunityLine, awardLine],
    nextSteps: [nextStep],
  };
}

function buildInvoicingLaneResponse(context: WorkspaceAssistantContext, workflowId: string): AssistantResponse {
  const label = findAssistantAction(context.kind, workflowId)?.label ?? "Invoicing brief";
  const lane = moduleLaneOf(context, "invoicing");
  const reimbursements = lane?.reimbursements ?? null;
  const receivables = lane?.receivables ?? null;
  const unlinked = reimbursements ? reimbursements.invoiceCount - reimbursements.linkedToAwardCount : 0;
  const waiting = reimbursements ? reimbursements.submitted + reimbursements.approvedForPayment : 0;
  const reimbursementSummary = !reimbursements
    ? laneUnknown(context, "the grant reimbursements", ASSISTANT_READ_SUBJECTS.reimbursementInvoices)
    : waiting === 0
      ? "No grant reimbursement is waiting for payment."
      : reimbursements.outstandingNetAmount !== null
        ? `${formatCurrency(reimbursements.outstandingNetAmount)} in grant reimbursements is waiting for payment, on ${pluralize(waiting, "invoice")}.`
        : `${pluralize(waiting, "grant reimbursement invoice")} ${waiting === 1 ? "is" : "are"} waiting for payment. The total is unknown because an amount could not be read.`;
  const receivableSummary = !receivables
    ? laneUnknown(context, "the client invoices", ASSISTANT_READ_SUBJECTS.clientInvoices)
    : receivables.sent === 0
      ? "No client invoice is waiting for payment."
      : receivables.outstandingAmount !== null
        ? `${formatCurrency(receivables.outstandingAmount)} in client invoices is sent and unpaid, on ${pluralize(receivables.sent, "invoice")}.`
        : `${pluralize(receivables.sent, "client invoice")} ${receivables.sent === 1 ? "is" : "are"} sent and unpaid. The total is unknown because an amount could not be read.`;
  const reimbursementCounts = reimbursements && reimbursements.invoiceCount > 0
    ? [countLine(reimbursements.invoiceCount, "reimbursement invoice", "reimbursement invoices", [
        [reimbursements.draft, "draft"],
        [reimbursements.internalReview, "in internal review"],
        [reimbursements.submitted, "submitted"],
        [reimbursements.approvedForPayment, "approved for payment"],
        [reimbursements.paid, "paid"],
        [reimbursements.rejected, "rejected"],
      ])]
    : [];
  const unlinkedLine = unlinked > 0
    ? [`${pluralize(unlinked, "reimbursement invoice")} ${unlinked === 1 ? "is" : "are"} not linked to an award.`]
    : [];
  const unlinkedHref = buildInvoicingHref({ workspaceId: context.workspace.id, linkage: "unlinked", overdue: "all" });
  const reimbursementStep = unlinked > 0
    ? `Link ${unlinked === 1 ? "it to its award" : "each one to its award"}: ${replyLink(pluralize(unlinked, "unlinked invoice"), unlinkedHref)}.`
    : `See each invoice in ${replyLink("Invoicing", "/invoicing")}.`;
  const shared = { workflowId, label, evidence: [], quickLinks: buildAssistantOperations(context) };

  if (workflowId === "invoicing-reimbursements") {
    return {
      ...shared,
      title: "Grant reimbursements",
      summary: reimbursementSummary,
      findings: [...reimbursementCounts, ...unlinkedLine],
      nextSteps: [reimbursementStep],
    };
  }

  if (workflowId === "invoicing-receivables") {
    return {
      ...shared,
      title: "Client invoices",
      summary: receivableSummary,
      findings: receivables && receivables.invoiceCount > 0
        ? [countLine(receivables.invoiceCount, "client invoice", "client invoices", [
            [receivables.draft, "draft"],
            [receivables.sent, "sent"],
            [receivables.paid, "paid"],
            [receivables.voided, "voided"],
          ])]
        : [],
      nextSteps: [
        receivables && receivables.sent > 0
          ? `Follow up on unpaid invoices in ${replyLink("Invoicing", "/invoicing")}.`
          : `See each invoice in ${replyLink("Invoicing", "/invoicing")}.`,
      ],
    };
  }

  return {
    ...shared,
    title: `Invoicing in ${context.workspace.name ?? "this workspace"}`,
    summary: reimbursementSummary,
    findings: [...unlinkedLine, receivableSummary],
    nextSteps: [reimbursementStep],
  };
}

function buildEngagementLaneResponse(context: WorkspaceAssistantContext, workflowId: string): AssistantResponse {
  const label = findAssistantAction(context.kind, workflowId)?.label ?? "Engagement brief";
  const lane = moduleLaneOf(context, "engagement");
  const campaigns = lane?.campaigns ?? null;
  const moderation = lane?.moderation ?? null;
  const waiting = moderation ? moderation.pending + moderation.flagged : 0;
  const campaignLine = campaigns
    ? campaigns.total > 0
      ? countLine(campaigns.total, "campaign", "campaigns", [
          [campaigns.active, "live"],
          [campaigns.draft, campaigns.draft === 1 ? "draft" : "drafts"],
          [campaigns.closed, "closed"],
          [campaigns.archived, "archived"],
        ])
      : "No campaigns yet."
    : laneUnknown(context, "the campaigns", ASSISTANT_READ_SUBJECTS.engagementCampaigns);
  const openLine = campaigns
    ? campaigns.publicOpen > 0
      ? `${pluralize(campaigns.publicOpen, "campaign")} ${campaigns.publicOpen === 1 ? "is" : "are"} taking public comments now.`
      : "No campaign is taking public comments now."
    : null;
  const moderationLine = moderation
    ? waiting > 0
      ? `${pluralize(waiting, "comment")} ${waiting === 1 ? "needs" : "need"} review: ${countList([[moderation.pending, "new"], [moderation.flagged, "flagged"]])}.`
      : "No comments are waiting for review."
    : laneUnknown(
        context,
        "the comments waiting for review",
        ASSISTANT_READ_SUBJECTS.engagementModerationQueue,
        ASSISTANT_READ_SUBJECTS.engagementCampaigns
      );
  const engagementLink = replyLink("Engagement", "/engagement");
  const reviewStep = `Open a campaign in ${engagementLink} to review its comments.`;
  const shared = { workflowId, label, evidence: [], quickLinks: buildAssistantOperations(context) };

  if (workflowId === "engagement-moderation") {
    return {
      ...shared,
      title: "Comments to review",
      summary: moderationLine,
      findings: openLine ? [openLine] : [],
      nextSteps: [waiting > 0 ? reviewStep : `See your campaigns in ${engagementLink}.`],
    };
  }

  if (workflowId === "engagement-publication") {
    return {
      ...shared,
      title: "Live and draft campaigns",
      summary: campaignLine,
      findings: openLine ? [openLine] : [],
      nextSteps: [
        campaigns && campaigns.draft > 0
          ? `Open a draft in ${engagementLink} to publish it.`
          : `See your campaigns in ${engagementLink}.`,
      ],
    };
  }

  return {
    ...shared,
    title: `Engagement in ${context.workspace.name ?? "this workspace"}`,
    summary: moderationLine,
    findings: [campaignLine, ...(openLine ? [openLine] : [])],
    nextSteps: [
      waiting > 0
        ? reviewStep
        : campaigns?.total === 0
          ? `Start a campaign in ${engagementLink}.`
          : `See your campaigns in ${engagementLink}.`,
    ],
  };
}

function buildSafetyLaneResponse(context: WorkspaceAssistantContext, workflowId: string): AssistantResponse {
  const label = findAssistantAction(context.kind, workflowId)?.label ?? "Safety brief";
  const lane = moduleLaneOf(context, "safety");
  const ingests = lane?.ingests ?? null;
  const mix = lane?.severityMix ?? null;
  const latest = ingests?.latest ?? null;
  const importLine = ingests
    ? ingests.recentCount > 0
      ? countLine(ingests.recentCount, "recent crash import", "recent crash imports", [
          [ingests.ready, "ready"],
          [ingests.inFlight, "still running"],
          [ingests.failed, "failed"],
          [ingests.noCoverage, "with no source for the area"],
        ])
      : "No crash data has been imported yet."
    : laneUnknown(context, "the crash imports", ASSISTANT_READ_SUBJECTS.crashImports);
  const latestYears = latest && latest.yearsRequested.length > 0 ? ` (${latest.yearsRequested.join(", ")})` : "";
  const latestResult = !latest
    ? ""
    : latest.status === "failed"
      ? " failed."
      : latest.status === "no_coverage"
        ? " found no source for the area."
        : latest.status === "ready"
          ? `: ${pluralize(latest.crashCount, "crash", "crashes")}, ${latest.geocodedCount} on the map.`
          : " is still running.";
  const latestLine = latest
    ? `Latest import${latestYears}${latestResult}${latest.truncated ? " It is incomplete, because the source had more crashes than were saved." : ""}${latest.fetchError ? ` The source reported: ${latest.fetchError}` : ""}`
    : null;
  const coverageLine = latest
    ? COVERAGE_STATE_COPY[latest.coverageState] ?? "Check the import for what its source covers."
    : null;
  // The latest import's severity limit describes the counts only when it is the import they came from.
  const completeness = latest?.status === "ready" ? latest.severityCompleteness : null;
  const severityLine = mix
    ? completeness === "fatal_only"
      ? `${pluralize(mix.fatal, "fatal crash", "fatal crashes")}. This source records fatal crashes only.`
      : completeness === "fatal_injury_only"
        ? `${mix.fatal} fatal, ${mix.severeInjury > 0 ? `${mix.severeInjury} serious injury, ` : ""}${mix.injury} ${mix.severeInjury > 0 ? "other " : ""}injury. This source may not separate serious injuries or include property-damage crashes.`
        : `${mix.fatal} fatal, ${mix.severeInjury} serious injury, ${mix.injury} other injury, ${mix.pdo} property damage only.${completeness === "kabco_full" ? "" : " Check what the source records before you quote these."}`
    : ingests && ingests.ready === 0
      ? "No crash import is ready to count yet."
      : laneUnknown(context, "the crash severity counts", ASSISTANT_READ_SUBJECTS.crashSeverityMix, ASSISTANT_READ_SUBJECTS.crashImports);
  const safetyLink = replyLink("Safety", "/safety");
  const step = ingests?.recentCount === 0
    ? `Import crash data in ${safetyLink}.`
    : ingests && ingests.failed > 0
      ? `Retry the failed ${ingests.failed === 1 ? "import" : "imports"} in ${safetyLink}.`
      : `See the crashes in ${safetyLink}.`;
  const shared = { workflowId, label, evidence: [], quickLinks: buildAssistantOperations(context) };

  if (workflowId === "safety-coverage") {
    return {
      ...shared,
      title: "Crash data coverage",
      summary: coverageLine ?? importLine,
      findings: [...(latestLine ? [latestLine] : []), ...(coverageLine ? [importLine] : [])],
      nextSteps: [step],
      ...(latest ? { caution: "No crashes shown outside these years and this source does not mean none happened." } : {}),
    };
  }

  if (workflowId === "safety-severity") {
    return {
      ...shared,
      title: "Crash severity",
      summary: severityLine,
      findings: [...(latestLine ? [latestLine] : []), ...(coverageLine ? [coverageLine] : [])],
      nextSteps: [step],
    };
  }

  return {
    ...shared,
    title: `Crash data in ${context.workspace.name ?? "this workspace"}`,
    summary: importLine,
    findings: ingests?.recentCount === 0
      ? []
      : [...(latestLine ? [latestLine] : []), severityLine, ...(coverageLine ? [coverageLine] : [])],
    nextSteps: [step],
  };
}

function buildAerialLaneResponse(context: WorkspaceAssistantContext, workflowId: string): AssistantResponse {
  const label = findAssistantAction(context.kind, workflowId)?.label ?? "Aerial brief";
  const lane = moduleLaneOf(context, "aerial");
  const missions = lane?.missions ?? null;
  const processing = lane?.processing ?? null;
  const packages = lane?.packages ?? null;
  const missingFiles = processing ? processing.custodyPartial + processing.custodyNone : 0;
  const missionLine = missions
    ? missions.total > 0
      ? countLine(missions.total, "mission", "missions", [
          [missions.planned, "planned"],
          [missions.active, "active"],
          [missions.complete, "complete"],
          [missions.cancelled, "cancelled"],
        ])
      : "No missions yet."
    : laneUnknown(context, "the aerial missions", ASSISTANT_READ_SUBJECTS.aerialMissions);
  const processingLine = processing
    ? processing.total > 0
      ? countLine(processing.total, "processing job", "processing jobs", [
          [processing.active, "running"],
          [processing.succeeded, "finished"],
          [processing.failed, "failed"],
        ])
      : "No processing jobs yet."
    : laneUnknown(context, "the processing jobs", ASSISTANT_READ_SUBJECTS.aerialProcessingJobs);
  const filesLine = missingFiles > 0
    ? [`${pluralize(missingFiles, "job")} ${missingFiles === 1 ? "does" : "do"} not have all of ${missingFiles === 1 ? "its" : "their"} files saved in OpenPlan.`]
    : [];
  const packageLine = packages
    ? packages.total > 0
      ? countLine(packages.total, "evidence package", "evidence packages", [
          [packages.processing, "being made"],
          [packages.qaPending, "waiting for a quality check"],
          [packages.ready, "ready"],
          [packages.shared, "shared"],
        ])
      : "No evidence packages yet."
    : laneUnknown(context, "the evidence packages", ASSISTANT_READ_SUBJECTS.aerialEvidencePackages);
  const aerialLink = replyLink("Aerial", "/aerial");
  const step = processing && processing.failed > 0
    ? `Open the mission with the failed job in ${aerialLink}.`
    : missingFiles > 0
      ? `Save the missing files from the mission in ${aerialLink}.`
      : packages && packages.qaPending > 0
        ? `Finish the quality check in ${aerialLink}.`
        : missions?.total === 0
          ? `Plan a mission in ${aerialLink}.`
          : `See your missions in ${aerialLink}.`;
  const shared = { workflowId, label, evidence: [], quickLinks: buildAssistantOperations(context), nextSteps: [step] };

  if (workflowId === "aerial-jobs") {
    return { ...shared, title: "Processing jobs", summary: processingLine, findings: filesLine };
  }
  if (workflowId === "aerial-packages") {
    return {
      ...shared,
      title: "Evidence packages",
      summary: packageLine,
      findings: packages && packages.verificationReady > 0
        ? [`${pluralize(packages.verificationReady, "package")} ready for verification.`]
        : [],
    };
  }
  return {
    ...shared,
    title: `Aerial work in ${context.workspace.name ?? "this workspace"}`,
    summary: missionLine,
    findings: [processingLine, ...filesLine, packageLine],
  };
}

function buildKnowledgeBaseLaneResponse(context: WorkspaceAssistantContext, workflowId: string): AssistantResponse {
  const label = findAssistantAction(context.kind, workflowId)?.label ?? "Knowledge base brief";
  const documents = moduleLaneOf(context, "knowledge_base")?.documents ?? null;
  const documentLine = documents
    ? documents.total > 0
      ? countLine(documents.total, "document", "documents", [
          [documents.ready, "ready to search"],
          [documents.inFlight, "still being read"],
          [documents.extractionFailed, "could not be read"],
          [documents.stored, "saved as files only"],
          [documents.archived, "archived"],
        ])
      : "No documents yet."
    : laneUnknown(context, "the documents", ASSISTANT_READ_SUBJECTS.knowledgeBaseDocuments);
  const failureLine = documents
    ? documents.extractionFailed > 0
      ? `OpenPlan could not read the text in ${pluralize(documents.extractionFailed, "document")}, so searches and answers leave ${documents.extractionFailed === 1 ? "it" : "them"} out.`
      : "No document failed to read."
    : laneUnknown(context, "which documents could not be read", ASSISTANT_READ_SUBJECTS.knowledgeBaseDocuments);
  const storedLine = documents && documents.stored > 0
    ? [`${pluralize(documents.stored, "file")} saved without searchable text, so ${documents.stored === 1 ? "it" : "they"} cannot be cited.`]
    : [];
  const knowledgeLink = replyLink("Knowledge base", "/knowledge-base");
  const shared = {
    workflowId,
    label,
    evidence: [],
    quickLinks: buildAssistantOperations(context),
    nextSteps: [
      documents && documents.extractionFailed > 0
        ? `Upload a readable copy in ${knowledgeLink}.`
        : documents?.total === 0
          ? `Add a document in ${knowledgeLink}.`
          : `See your documents in ${knowledgeLink}.`,
    ],
  };

  if (workflowId === "knowledge-base-extraction") {
    return { ...shared, title: "Unreadable documents", summary: failureLine, findings: storedLine };
  }
  return {
    ...shared,
    title: `Documents in ${context.workspace.name ?? "this workspace"}`,
    summary: documentLine,
    findings: [...(documents && documents.extractionFailed > 0 ? [failureLine] : []), ...storedLine],
  };
}

function buildDataHubLaneResponse(context: WorkspaceAssistantContext, workflowId: string): AssistantResponse {
  const label = findAssistantAction(context.kind, workflowId)?.label ?? "Data hub brief";
  const lane = moduleLaneOf(context, "data_hub");
  const datasets = lane?.datasets ?? null;
  const connectors = lane?.connectors ?? null;
  const refreshJobs = lane?.refreshJobs ?? null;
  const needUpdate = datasets ? datasets.stale + datasets.error : 0;
  const down = connectors ? connectors.degraded + connectors.offline : 0;
  const datasetLine = datasets
    ? datasets.total > 0
      ? countLine(datasets.total, "dataset", "datasets", [
          [datasets.ready, "ready"],
          [datasets.stale, "out of date"],
          [datasets.error, "with an error"],
          [datasets.other, "in another state"],
        ])
      : "No datasets yet."
    : laneUnknown(context, "the datasets", ASSISTANT_READ_SUBJECTS.dataHubDatasets);
  const connectorLine = connectors
    ? connectors.total > 0
      ? countLine(connectors.total, "data connection", "data connections", [
          [connectors.active, "working"],
          [connectors.degraded, "having trouble"],
          [connectors.offline, "offline"],
        ])
      : "No data connections yet."
    : laneUnknown(context, "the data connections", ASSISTANT_READ_SUBJECTS.dataHubConnectors);
  const latestFailure = refreshJobs?.latest?.status === "failed" ? refreshJobs.latest : null;
  const latestError = latestFailure?.errorSummary
    ? ` The latest${latestFailure.jobName ? `, ${latestFailure.jobName},` : ""} reported: ${latestFailure.errorSummary}`
    : "";
  const refreshLine = refreshJobs
    ? refreshJobs.failed > 0
      ? `${pluralize(refreshJobs.failed, "recent data update")} failed.${latestError}`
      : refreshJobs.recentCount > 0
        ? "No recent data update failed."
        : "No data updates have run."
    : laneUnknown(context, "the data updates", ASSISTANT_READ_SUBJECTS.dataRefreshJobs);
  const hubLink = replyLink("Data Hub", "/data-hub");
  const shared = {
    workflowId,
    label,
    evidence: [],
    quickLinks: buildAssistantOperations(context),
    nextSteps: [
      down > 0
        ? `Check the ${down === 1 ? "connection" : "connections"} with trouble in ${hubLink}.`
        : needUpdate > 0
          ? `Update ${pluralize(needUpdate, "dataset")} in ${hubLink}.`
          : datasets?.total === 0
            ? `Add a dataset in ${hubLink}.`
            : `See your data in ${hubLink}.`,
    ],
  };

  if (workflowId === "data-hub-feeds") {
    return { ...shared, title: "Data connections", summary: connectorLine, findings: [refreshLine] };
  }
  if (workflowId === "data-hub-refresh") {
    return { ...shared, title: "Data updates", summary: refreshLine, findings: [datasetLine] };
  }
  return {
    ...shared,
    title: `Data in ${context.workspace.name ?? "this workspace"}`,
    summary: datasetLine,
    findings: [connectorLine, refreshLine],
  };
}

function buildModuleLaneResponse(context: WorkspaceAssistantContext, workflowId: string): AssistantResponse {
  switch (context.kind) {
    case "grants":
      return buildGrantsLaneResponse(context, workflowId);
    case "invoicing":
      return buildInvoicingLaneResponse(context, workflowId);
    case "engagement":
      return buildEngagementLaneResponse(context, workflowId);
    case "safety":
      return buildSafetyLaneResponse(context, workflowId);
    case "aerial":
      return buildAerialLaneResponse(context, workflowId);
    case "knowledge_base":
      return buildKnowledgeBaseLaneResponse(context, workflowId);
    case "data_hub":
      return buildDataHubLaneResponse(context, workflowId);
    default:
      return buildWorkspaceResponse(context, workflowId);
  }
}

export function buildAssistantResponse(
  context: AssistantContext,
  workflowId: string,
  question?: string | null,
  localConsoleState?: AssistantLocalConsoleState | null
): AssistantResponse {
  const response = (() => {
    switch (context.kind) {
    case "project":
      return buildProjectResponse(context, workflowId);
    case "rtp_registry":
      return buildRtpRegistryResponse(context, workflowId);
    case "rtp_cycle":
      return buildRtpResponse(context, workflowId);
    case "plan":
      return buildPlanResponse(context, workflowId);
    case "program":
      return buildProgramResponse(context, workflowId);
    case "scenario_set":
      return buildScenarioResponse(context, workflowId);
    case "model":
      return buildModelResponse(context, workflowId);
    case "report":
    case "rtp_packet_report":
      return buildReportResponse(context, workflowId);
    case "run":
      return buildRunResponse(context, workflowId);
    case "grants":
    case "invoicing":
    case "engagement":
    case "safety":
    case "aerial":
    case "knowledge_base":
    case "data_hub":
      return buildModuleLaneResponse(context, workflowId);
    case "analysis_studio":
    case "workspace":
    default:
      return buildWorkspaceResponse(context, workflowId);
    }
  })();

  // The disclosure is applied OUTSIDE the local-console pass so it stays the
  // first finding a planner and a model both see, whatever the console added.
  return withResponseReadFailureDisclosure(
    context,
    applyLocalConsoleStateToResponse(response, localConsoleState)
  );
}
