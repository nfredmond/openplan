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
  GrantDeadline,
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
import { buildAnalysisHref, buildAssistantOperations, pendingAssistantFundingLead, programReimbursementReview } from "@/lib/assistant/operations";
import {
  unknownPacket,
  resolveRtpPacketWorkPostureFromCounts,
  resolveRtpPacketWorkPostureFromFreshnessLabel,
} from "@/lib/assistant/rtp-packet-posture";
import { buildMetricDeltas, studyAreaRefusal } from "@/lib/analysis/compare";
import { absentFigureLabel } from "@/lib/analysis/run-evidence";
import { replyLink, withoutRecordLinks } from "@/lib/assistant/reply-links";
import { buildInvoicingHref } from "@/lib/invoicing/triage-links";
import { resolveWorkspaceCommandHref } from "@/lib/operations/grants-links";
import { describeFundingDeadlines, FUNDING_CLOSING_SOON_WINDOW_DAYS, fundingClosing } from "@/lib/operations/funding-decision-status";
import { COVERAGE_STATE_COPY } from "@/lib/safety/client-types";
import { formatHandoutDay, isTimestampPast } from "@/lib/time/workspace-calendar";
import { counted, endSentencesOnce } from "@/lib/text/words";
import { describeRtpFiscalConstraint } from "@/lib/rtp/fiscal-constraint";
import type { WorkspaceCommandQueueItem, WorkspaceOperationsSummary } from "@/lib/operations/workspace-summary";
import { PACKET_FRESHNESS_LABELS } from "@/lib/reports/packet-labels";
import { formatCurrencyTotals } from "@/lib/grants/award-currency";
import { awardsLeftOutText, releasedAtCloseoutAside } from "@/lib/grants/award-handoff";
import { formatInvoiceTotals } from "@/lib/invoicing/invoice-currency";
import { formatMoney } from "@/lib/money/format";
import { GAP_LEAVES_OUT, fundingGapText, noAmountNote } from "@/lib/projects/funding";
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
  return formatMoney(value, { precision: "auto" });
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
  if (Number.isNaN(parsed.getTime())) return value;
  return `${parsed.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} UTC`;
}

/** A stored code as ordinary words. */
function words(value: string): string {
  return value.replace(/_/g, " ").toLowerCase();
}

function sentenceCase(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Funding still to settle on RTP packets, and where that work is done. */
function rtpFundingStep(context: { operationsSummary: WorkspaceOperationsSummary }): NextStep | null {
  const { counts, fullCommandQueue, nextCommand } = context.operationsSummary;
  if (counts.rtpFundingReviewPackets <= 0) return null;
  const isReview = (command: WorkspaceCommandQueueItem | null) => command?.key === "review-current-report-packets";
  const command = isReview(nextCommand) ? nextCommand : fullCommandQueue.find(isReview);
  return {
    title: "Settle funding for RTP packets",
    detail: `${counts.rtpFundingReviewPackets} RTP ${counts.rtpFundingReviewPackets === 1 ? "packet lists" : "packets list"} projects with funding still to settle.`,
    href: command ? resolveWorkspaceCommandHref(command) : "/grants",
  };
}

type NextStep = { title: string; detail: string; href: string };

/** A next step a planner can follow. The whole step is the link. */
function stepLink(step: NextStep): string {
  return `${replyLink(step.title, step.href)}.`;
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
    `Reason: ${failures.map((failure) => `${failure.label}: ${failure.message}`).join("; ")}.`
  );
}

function replyLines(items: (string | null)[], summary?: string): string[] {
  const lines = new Set<string>();
  for (const item of items) {
    if (!item) continue;
    const line = endSentencesOnce(item.trim());
    if (line && line !== summary) lines.add(line);
  }
  return [...lines];
}

function metricLabel(metrics: Record<string, unknown>, key: string): string {
  const value = ["overallScore", "accessibilityScore", "safetyScore", "equityScore"].includes(key)
    ? scoreValueForPresentation(metrics, key as import("@/lib/analysis/score-presentation").HeadlineScoreKey)
    : asNumber(metrics[key]);
  return value === null ? absentFigureLabel(metrics, key) : `${value}`;
}

/** A score inside a sentence, where "Withheld" takes no capital. */
function scoreInSentence(metrics: Record<string, unknown>, key: import("@/lib/analysis/score-presentation").HeadlineScoreKey): string {
  return metricLabel(metrics, key).toLowerCase();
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
function workspaceNextItem(context: WorkspaceAssistantContext): NextStep | null {
  const { nextCommand } = context.operationsSummary;
  if (!nextCommand) return null;
  const funding = nextCommand.key === "review-current-report-packets" ? rtpFundingStep(context) : null;
  return funding ?? { title: nextCommand.title, detail: nextCommand.detail, href: resolveWorkspaceCommandHref(nextCommand) };
}

/** How much is waiting, or that part of it could not be read. */
function workspaceWaitingLine(context: WorkspaceAssistantContext): string {
  const waiting = context.operationsSummary.counts.queueDepth;
  if (waiting > 0) return `${counted(waiting, "item")} ${waiting === 1 ? "needs" : "need"} attention.`;
  return unassessedLine(context) ?? "Nothing needs attention right now.";
}

/** The short form of a queue notice. The notice itself, with its reason, stays in the findings. */
function unassessedLine(context: WorkspaceAssistantContext): string | null {
  if (!queueNotice(context.operationsSummary)) return null;
  return context.operationsSummary.readNotice
    ? "OpenPlan could not read every record, so it cannot say whether anything needs attention."
    : "Reimbursements need a check.";
}

/** Each kind of open funding work that is not empty, most urgent first. */
function workspaceFundingItems(context: WorkspaceAssistantContext): Array<{ key: string; line: string; step: string }> {
  const { counts, possibleGapProjectCount } = context.operationsSummary;
  const commands = fundingCommands(context.operationsSummary);
  const relinkBadge = commands.invoiceRelinkCommand?.badges[0]?.value;
  const relinks = typeof relinkBadge === "number" ? relinkBadge : 0;
  const projects = (count: number, one: string, many: string) => `${counted(count, "project")} ${count === 1 ? one : many}`;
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
      (possibleGapProjectCount ? "At most " : "") + projects(counts.projectFundingGapProjects, "still has a gap after the grants being pursued.", "still have a gap after the grants being pursued."),
      "Look at the gap",
    ],
  ];
  return items
    .filter(([count]) => count > 0)
    .map(([, command, line, step]) => ({ key: command?.key ?? step, line, step: `${step}: ${open(command)}.` }));
}

function buildWorkspacePreview(context: WorkspaceAssistantContext): AssistantPreview {
  const { readNotice, reimbursementNotice, counts, fundingGapUnassessed, possibleGapProjectCount } = context.operationsSummary;
  const next = workspaceNextItem(context);
  const funding = workspaceFundingItems(context).find((item) => item.key !== context.operationsSummary.nextCommand?.key);
  const latestRun = context.recentRuns[0];

  return {
    kind: context.kind,
    title: context.kind === "analysis_studio" ? "Corridor analysis" : context.workspace.name ?? "Your workspace",
    summary: context.currentRun ? `You are viewing ${context.currentRun.title}. ${workspaceWaitingLine(context)}` : workspaceWaitingLine(context),
    stats: [
      { label: "Workspace", value: context.workspace.name ?? "Current" },
      { label: "Queue", value: queueDepth(context.operationsSummary) },
      { label: "Packet pressure", value: packetPressure(context.operationsSummary) },
      { label: "Gap projects", value: fundingGapUnassessed ? "Unassessed" : `${possibleGapProjectCount ? "At most " : ""}${counts.projectFundingGapProjects}` },
    ],
    facts: [
      context.recentProject ? `Latest project: ${describeProjectState(context.recentProject)}` : "No projects yet.",
      context.currentRun
        ? `Current run: ${context.currentRun.title}, overall score ${scoreInSentence(context.currentRun.metrics, "overallScore")}.`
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
  return `${counted(count, "grant")} marked awarded, or with award documents, ${count === 1 ? "has" : "have"} no award record.`;
}

/** What the funding records say, most urgent first. Zeros are left out. */
function fundingLines(context: FundingRecordContext): string[] {
  const funding = context.fundingSummary;
  const { projectForAwards, reimbursementPacketCount, exactInvoiceAwardRelink } = invoiceFacts(context);
  const overdue = funding.overdueDecisionCount ?? 0;
  const dueSoon = describeFundingDeadlines({
    closingSoon: funding.closingSoonCount ?? 0,
    decisionSoon: funding.decisionSoonCount ?? 0,
    overdueDecision: 0,
  });
  const awardRecords = funding.awardRecordCount ?? 0;
  const uninvoiced = funding.uninvoicedAwardAmount ?? 0;
  const lead = pendingAssistantFundingLead(funding);
  return [
    overdue > 0
      ? `${counted(overdue, "funding decision")} ${overdue === 1 ? "is" : "are"} overdue.${funding.leadOverdueOpportunity ? ` Decide ${funding.leadOverdueOpportunity.title} first.` : ""}`
      : null,
    dueSoon
      ? `${dueSoon}${funding.leadClosingOpportunity ? ` ${funding.leadClosingOpportunity.title} closes first.` : ""}`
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
      ? `${formatCurrency(uninvoiced)} awarded and not yet invoiced.${(reimbursementPacketCount ?? 0) > 0 ? ` ${counted(reimbursementPacketCount ?? 0, "reimbursement packet")} started.` : ""}`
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
          ? `Still uncovered after ${context.kind === "program" ? "this program's " : ""}awards and grants being pursued, ${GAP_LEAVES_OUT}: ${fundingGapText(formatCurrency(funding.gapAmount), funding)}.`
          : null,
  ].filter((line): line is string => Boolean(line));
}

/** The funding step that comes first, or null when nothing is waiting. */
function fundingStep(context: FundingRecordContext): NextStep | null {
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
      title: funding.leadOverdueOpportunity ? `Decide on ${funding.leadOverdueOpportunity.title}` : "Record the overdue decisions",
      detail: `${counted(overdue, "funding decision")} ${overdue === 1 ? "is" : "are"} overdue. Record the ${overdue === 1 ? "decision" : "decisions"}.`,
      href: opportunities,
    };
  }
  if (closingSoon > 0) {
    return {
      title: funding.leadClosingOpportunity ? `Check the deadline for ${funding.leadClosingOpportunity.title}` : "Check funding deadlines",
      detail: describeFundingDeadlines({ closingSoon, overdueDecision: 0 }),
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
      title: funding.gapAtMost
        ? `Close a funding gap of at most ${formatCurrency(funding.gapAmount)}, ${GAP_LEAVES_OUT}`
        : `Close the ${formatCurrency(funding.gapAmount)} funding gap, ${GAP_LEAVES_OUT}`,
      detail: `This is what is left after awards and grants being pursued.${funding.pursuedWithoutAmountCount ? ` ${noAmountNote(funding.pursuedWithoutAmountCount)}.` : ""}`,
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
      ? `${counted(linked, "funding opportunity", "funding opportunities")} linked${states ? `: ${states}` : ""}.`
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
function projectNextStep(context: ProjectAssistantContext): NextStep {
  const base = `/projects/${context.project.id}`;
  const gate = context.stageGateSummary.blockedGate;
  if (gate) {
    return { title: `Clear the hold on ${gate.name}`, detail: gate.rationale || "This stage gate is on hold.", href: `${base}#project-governance` };
  }
  const funding = fundingStep(context);
  if (funding) return funding;
  if (!context.stageGateSummary.decisionsRead.readable) {
    return {
      title: "Check the stage gates",
      detail: describeAbsentStageGateHold(context.stageGateSummary, ""),
      href: `${base}#project-governance`,
    };
  }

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
  const { nextGate } = context.stageGateSummary;
  return nextGate
    ? { title: `Prepare for ${nextGate.name}`, detail: "This is the next stage gate.", href: `${base}#project-governance` }
    : { title: "Open the project", detail: "No holds, funding deadlines, risks or issues are on record.", href: base };
}

function readinessLines(readiness: ProjectAssistantContext["jurisdictionReadiness"]) {
  if (!readiness) return [];
  const jobs = new Map<string, string[]>();
  for (const { job, statusLabel } of readiness.reports) {
    const labels = jobs.get(statusLabel) ?? [];
    labels.push(job.label);
    jobs.set(statusLabel, labels);
  }
  const results = Array.from(jobs, ([status, labels]) => `${status}: ${labels.join(", ")}.`);
  return [`${readiness.jurisdiction.label}. ${results.join(" ")}`];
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
      ...readinessLines(context.jurisdictionReadiness),
      datasetsFailure
        ? unknownBecauseUnread(datasetsFailure, "the datasets linked to this project")
        : counts.linkedDatasets > 0 ? `${counted(counts.linkedDatasets, "dataset")} linked.` : null,
      runsFailure ? unknownBecauseUnread(runsFailure, "recent analysis runs") : null,
    ].filter((fact): fact is string => Boolean(fact)),
    operatorCue: { label: "What to do next", ...projectNextStep(context) },
    quickLinks: buildAssistantOperations(context),
    suggestedActions: getAssistantActions(context.kind),
  };
}

/** What the RTP cycles and their board packets need, for the opening view and every answer. */
function rtpRegistryState(context: RtpRegistryAssistantContext) {
  const { counts, recommendedCycle: cycle } = context;
  const cyclesFailure = readFailure(context, ASSISTANT_READ_SUBJECTS.rtpCycles);
  const packetsFailure = readFailure(context, ASSISTANT_READ_SUBJECTS.packetReports, ASSISTANT_READ_SUBJECTS.reportArtifacts);
  const cycleLine = cyclesFailure
    ? unknownBecauseUnread(cyclesFailure, "the RTP cycles")
    : counts.cycles === 0
      ? "No RTP cycles yet."
      : countLine(counts.cycles, "RTP cycle", "RTP cycles", [
          [counts.draftCycles, "draft"],
          [counts.publicReviewCycles, "in public review"],
          [counts.adoptedCycles, "adopted"],
          [counts.archivedCycles, "archived"],
        ]);
  const missingLine = `${counted(counts.noPacketCount, "RTP cycle")} ${counts.noPacketCount === 1 ? "has" : "have"} no finished board packet.`;
  const staleLine = `${counted(counts.refreshRecommendedCount, "board packet")} ${counts.refreshRecommendedCount === 1 ? "is" : "are"} out of date.`;
  const unread = cyclesFailure ?? packetsFailure;
  if (unread || !cycle) {
    const packetLine = packetsFailure ? unknownBecauseUnread(packetsFailure, "which cycles have a current board packet") : null;
    return {
      cycleLine,
      packetLines: packetLine ? [packetLine] : [],
      step: unread
        ? { title: "Check the RTP cycles", detail: packetLine ?? cycleLine, href: "/rtp" }
        : { title: "Add an RTP cycle", detail: cycleLine, href: "/rtp" },
    };
  }

  const funding = rtpFundingStep(context);
  const packetLines = [
    ...(counts.noPacketCount > 0 ? [missingLine] : []),
    ...(counts.refreshRecommendedCount > 0 ? [staleLine] : []),
    ...(counts.unassessedCount ? [`Could not check the board packet for ${counted(counts.unassessedCount, "RTP cycle")}.`] : []),
    ...(counts.noPacketCount + counts.refreshRecommendedCount + (counts.unassessedCount ?? 0) === 0 ? ["Every board packet is current."] : []),
  ];
  const href = `/rtp/${cycle.id}`;
  // The cycle this names is sorted the same way: no packet first, then out of date.
  const step: NextStep = counts.noPacketCount > 0
    ? { title: `Make the board packet for ${cycle.title}`, detail: missingLine, href }
    : counts.refreshRecommendedCount > 0
      ? { title: `Update the board packet for ${cycle.title}`, detail: staleLine, href }
      : counts.unassessedCount ? { title: `Check the sources for ${cycle.title}`, detail: packetLines[0], href }
      : funding ?? { title: `Review the board packet for ${cycle.title}`, detail: packetLines[0], href };
  return { cycleLine, packetLines: [...packetLines, ...(funding ? [funding.detail] : [])], step };
}

function buildRtpRegistryPreview(context: RtpRegistryAssistantContext): AssistantPreview {
  const { counts } = context;
  const { cycleLine, packetLines, step } = rtpRegistryState(context);
  const cycleSubject = ASSISTANT_READ_SUBJECTS.rtpCycles;
  const packetSubjects = [cycleSubject, ASSISTANT_READ_SUBJECTS.packetReports, ASSISTANT_READ_SUBJECTS.reportArtifacts];
  return {
    kind: context.kind,
    title: "RTP cycles",
    summary: cycleLine,
    stats: [
      { label: "Cycles", value: statCount(context, counts.cycles, cycleSubject) },
      { label: "Public review", value: statCount(context, counts.publicReviewCycles, cycleSubject) },
      { label: "Out of date", value: statCount(context, counts.refreshRecommendedCount, ...packetSubjects) },
      { label: PACKET_FRESHNESS_LABELS.NO_PACKET, value: statCount(context, counts.noPacketCount, ...packetSubjects) },
    ],
    // The step already says the first of these.
    facts: packetLines.filter((line) => line !== step.detail),
    operatorCue: { label: "What to do next", ...step },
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
  const { chapters, readyForReviewChapters, completeChapters } = context.counts;
  if (chapters === 0) return "No chapters yet.";
  return countLine(chapters, "chapter", "chapters", [
    [readyForReviewChapters, "ready for review"],
    [completeChapters, "complete"],
  ]);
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
 * TWO RULES, EACH OF WHICH IS THE WHOLE POINT OF THE SENTENCE:
 *
 * 1. IT IS QUOTED VERBATIM from `describeRtpFiscalConstraint`. That sentence
 *    carries the dollar basis with the figures because a constant-dollar total presented as
 *    year-of-expenditure is exactly the misstatement 23 CFR 450.324(f)(11)(iv)
 *    exists to prevent. Paraphrasing it here would be a second implementation
 *    of a regulated sentence, free to drift from the one on the page, the
 *    export and the public draft document. When nothing was determined it names
 *    every missing piece and never the plan's balance.
 *
 * 2. A READ FAILURE OUTRANKS IT. When the bands, the ledger or the linked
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
      ? unknownBecauseUnread(failure, "how this plan's recorded costs and revenue compare")
      : "Unknown: how this plan's recorded costs and revenue compare. Its financial element could not be assembled.";
    return `${lead} That is a read failure, not a finding about this plan.`;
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

  if (fiscal.performanceMeasureCount === 0) return "No performance measures are recorded for this plan.";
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

/** Where this cycle's board packet stands and what to do next, for the opening view and every answer. */
function rtpCycleState(context: RtpAssistantContext) {
  const { packetSummary, readiness, rtpCycle } = context;
  const failure = readFailure(context, ASSISTANT_READ_SUBJECTS.packetReports, ASSISTANT_READ_SUBJECTS.reportArtifacts);
  const cycleHref = `/rtp/${rtpCycle.id}`;
  if (failure) {
    const unknown = unknownBecauseUnread(failure, "the board packet for this cycle");
    return { posture: null, packetLines: [unknown], step: { title: "Check the RTP cycle", detail: unknown, href: cycleHref } };
  }

  const posture = resolveRtpPacketWorkPostureFromCounts(packetSummary);
  const report = packetSummary.recommendedReport;
  const funding = rtpFundingStep(context);
  const reportName = report?.title ?? "the board packet";
  const packetHref = report ? `/reports/${report.id}` : cycleHref;
  const step: NextStep = posture === "generate"
    ? !readiness.ready
      ? { title: "Finish setting up the RTP cycle", detail: readiness.reason, href: cycleHref }
      : { title: report ? `Generate ${reportName}` : "Add a board packet", detail: "This cycle has no finished board packet.", href: packetHref }
    : posture === "refresh"
      ? { title: `Update ${reportName}`, detail: report?.packetFreshness.detail ?? "The board packet is out of date.", href: packetHref }
      : posture === "check" ? { title: `Check the sources for ${reportName}`, detail: report?.packetFreshness.detail ?? unknownPacket.detail, href: packetHref }
      : funding ?? { title: `Review ${reportName} before release`, detail: report?.packetFreshness.detail ?? "", href: packetHref };
  return {
    posture,
    packetLines: [
      report ? `${report.title ?? "Board packet"}: ${report.packetFreshness.label}.` : "No board packet yet.",
      ...(packetSummary.linkedReportCount > 1
        ? [countLine(packetSummary.linkedReportCount, "board packet", "board packets", [
            [packetSummary.noPacketCount, "not generated"],
            [packetSummary.refreshRecommendedCount, "out of date"],
          ])]
        : []),
      ...(funding ? [funding.detail] : []),
    ],
    step,
  };
}

function buildRtpPreview(context: RtpAssistantContext): AssistantPreview {
  const { packetLines, step } = rtpCycleState(context);
  return {
    kind: context.kind,
    title: context.rtpCycle.title,
    summary: `${sentenceCase(words(context.rtpCycle.status))}. ${context.readiness.label}.`,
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
      describeRtpChapterProgress(context),
      // The financial element sits in the FACTS, never in a stat tile: a tile
      // reading "Not determined" beside three counts is read as a fourth count,
      // and the verdict's whole meaning is the caveat that comes with it.
      ...rtpFinancialElementLines(context),
      ...packetLines.filter((line) => line !== step.detail),
    ],
    operatorCue: { label: "What to do next", ...step },
    quickLinks: buildAssistantOperations(context),
    suggestedActions: getAssistantActions(context.kind),
  };
}

function planChecklistFailure(context: PlanAssistantContext) {
  return readFailure(
    context,
    ASSISTANT_READ_SUBJECTS.planLinks,
    ASSISTANT_READ_SUBJECTS.scenarioSets,
    ASSISTANT_READ_SUBJECTS.engagementCampaigns,
    ASSISTANT_READ_SUBJECTS.linkedReports
  );
}

/** What this plan is missing, or that OpenPlan could not tell. */
function planGapLine(context: PlanAssistantContext): string {
  const failure = planChecklistFailure(context);
  if (failure) return unknownBecauseUnread(failure, "what this plan is missing");
  const { missingCheckLabels } = context.readiness;
  return missingCheckLabels.length > 0
    ? `Still missing: ${missingCheckLabels.map((label) => label.toLowerCase()).join(", ")}.`
    : "Nothing on the plan checklist is missing.";
}

function planLinkedLine(context: PlanAssistantContext): string | null {
  const { scenarios, engagementCampaigns, reports } = context.linkageCounts;
  const linked = countList([
    [scenarios, scenarios === 1 ? "scenario set" : "scenario sets"],
    [engagementCampaigns, engagementCampaigns === 1 ? "campaign" : "campaigns"],
    [reports, reports === 1 ? "report" : "reports"],
  ]);
  return linked ? `${linked} linked.` : null;
}

function planStep(context: PlanAssistantContext): NextStep {
  const href = `/plans/${context.plan.id}`;
  // A link that could not be read counts as missing in the checklist, so its advice would be made up.
  if (planChecklistFailure(context)) return { title: "Open the plan", detail: planGapLine(context), href };
  return context.readiness.missingCheckCount > 0
    ? { title: "Finish the plan checklist", detail: context.readiness.reason, href }
    : { title: "Open the plan", detail: "The plan checklist is complete.", href };
}

function buildPlanPreview(context: PlanAssistantContext): AssistantPreview {
  return {
    kind: context.kind,
    title: context.plan.title,
    summary: planGapLine(context),
    stats: [
      { label: "Status", value: context.plan.status },
      { label: "Readiness", value: context.readiness.label },
      { label: "Reports", value: statCount(context, context.linkageCounts.reports, ASSISTANT_READ_SUBJECTS.linkedReports) },
      { label: "Queue", value: queueDepth(context.operationsSummary) },
    ],
    facts: [
      context.project ? `Primary project: ${context.project.name}.` : "No primary project is linked.",
      planLinkedLine(context),
    ].filter((fact): fact is string => Boolean(fact)),
    operatorCue: { label: "What to do next", ...planStep(context) },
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

function scenarioState(context: ScenarioAssistantContext) {
  const { baselineEntry, comparisonBoard, comparisonSummary, scenarioSet } = context;
  const failure = readFailure(context, ASSISTANT_READ_SUBJECTS.scenarioEntries, ASSISTANT_READ_SUBJECTS.attachedRuns);
  const card = comparisonBoard[0] ?? null;
  const baselineLine = failure
    ? null
    : baselineEntry
      ? `Baseline: ${baselineEntry.label}.`
      : "No baseline is set.";
  return {
    baselineLine,
    readyLine: failure
      ? unknownBecauseUnread(failure, "which alternatives can be compared")
      : comparisonSummary.totalAlternatives === 0
        ? "No alternatives yet."
        : `${comparisonSummary.readyAlternatives} of ${counted(comparisonSummary.totalAlternatives, "alternative")} ready to compare.`,
    compareLines: comparisonBoard.map((entry) => {
      const reason = entry.headlineMetrics.find(metric => metric.incomparableReason)?.incomparableReason;
      const scores = entry.headlineMetrics.map(metric => metric.label + " " + metric.deltaLabel);
      return [entry.candidateLabel + " against " + entry.baselineLabel + ": " + scores.join(", ") + ".", reason].filter(Boolean).join(" ");
    }),
    step: failure ? { title: `Open ${scenarioSet.title}`, detail: "", href: `/scenarios/${scenarioSet.id}` } : {
      title: card ? `See the comparison in ${scenarioSet.title}` : `Set up a comparison in ${scenarioSet.title}`,
      detail: card ? "" : "A comparison needs a baseline and an alternative, each with its own run.",
      href: `/scenarios/${scenarioSet.id}`,
    },
  };
}

function buildScenarioPreview(context: ScenarioAssistantContext): AssistantPreview {
  const { baselineLine, readyLine, step } = scenarioState(context);
  return {
    kind: context.kind,
    title: context.scenarioSet.title,
    summary: readyLine,
    stats: [
      { label: "Status", value: context.scenarioSet.status },
      { label: "Baseline", value: baselineLine === null ? "Unknown" : context.baselineEntry?.label ?? "Missing" },
      {
        label: "Ready alts",
        value: baselineLine === null ? "Unknown" : `${context.comparisonSummary.readyAlternatives}/${context.comparisonSummary.totalAlternatives}`,
      },
      { label: "Linked reports", value: statCount(context, context.linkedReports.length, ASSISTANT_READ_SUBJECTS.linkedReports) },
    ],
    facts: [
      context.scenarioSet.planningQuestion ? `Planning question: ${context.scenarioSet.planningQuestion}` : null,
      baselineLine,
    ].filter((fact): fact is string => Boolean(fact)),
    operatorCue: { label: "What to do next", ...step },
    quickLinks: buildAssistantOperations(context),
    suggestedActions: getAssistantActions(context.kind),
  };
}

function modelState(context: ModelAssistantContext) {
  const { model, readiness, recentModelRuns, schemaPending } = context;
  const failure = readFailure(context, ASSISTANT_READ_SUBJECTS.modelLinks);
  const runsFailure = readFailure(context, ASSISTANT_READ_SUBJECTS.modelRuns);
  const latest = recentModelRuns[0];
  const href = `/models/${model.id}`;
  return {
    checksLine: failure
      ? unknownBecauseUnread(failure, "how many setup checks have passed")
      : `${readiness.readyCheckCount} of ${readiness.totalCheckCount} setup checks passed.`,
    missingLine: failure
      ? null
      : readiness.missingCheckLabels.length > 0
        ? `Still missing: ${readiness.missingCheckLabels.map((label) => label.toLowerCase()).join(", ")}.`
        : null,
    runLine: runsFailure
      ? unknownBecauseUnread(runsFailure, "this model's run history")
      : schemaPending
        ? "Run history is not available on this database yet."
        : latest
          ? `Latest run: ${latest.runTitle}, ${words(latest.status)}.`
          : "This model has not been run.",
    step: failure
      ? { title: "Open the model", detail: "", href }
      : readiness.missingCheckCount > 0
        ? { title: "Finish the setup checks", detail: readiness.reason, href }
        : { title: "Open the model to start a run", detail: "Every setup check has passed.", href },
  };
}

function buildModelPreview(context: ModelAssistantContext): AssistantPreview {
  const { checksLine, missingLine, runLine, step } = modelState(context);
  const { runs, reports, datasets, plans } = context.linkageCounts;
  return {
    kind: context.kind,
    title: context.model.title,
    summary: checksLine,
    stats: [
      { label: "Status", value: context.model.status },
      {
        label: "Checks",
        value: readFailure(context, ASSISTANT_READ_SUBJECTS.modelLinks)
          ? "Unknown"
          : `${context.readiness.readyCheckCount}/${context.readiness.totalCheckCount}`,
      },
      { label: "Runs", value: context.schemaPending ? "Unknown" : statCount(context, context.recentModelRuns.length, ASSISTANT_READ_SUBJECTS.modelRuns) },
      { label: "Links", value: statCount(context, runs + reports + datasets + plans, ASSISTANT_READ_SUBJECTS.modelLinks) },
    ],
    facts: [missingLine, runLine].filter((fact): fact is string => Boolean(fact)),
    operatorCue: { label: "What to do next", ...step },
    quickLinks: buildAssistantOperations(context),
    suggestedActions: getAssistantActions(context.kind),
  };
}

/** What this report is made from and whether its file is current, for the opening view and every answer. */
function reportState(context: ReportAssistantContext) {
  const { report, latestArtifact, runs, runAudit } = context;
  const freshness = report.packetFreshness ?? unknownPacket;
  const posture = resolveRtpPacketWorkPostureFromFreshnessLabel(freshness.label);
  const runsFailure = readFailure(context, ASSISTANT_READ_SUBJECTS.reportRunLinks, ASSISTANT_READ_SUBJECTS.reportRuns);
  const sectionsFailure = readFailure(context, ASSISTANT_READ_SUBJECTS.reportSections);
  const filesFailure = readFailure(context, ASSISTANT_READ_SUBJECTS.reportArtifacts);
  const holdCount = runAudit.filter((item) => item.gate.decision !== "PASS").length;
  const href = `/reports/${report.id}`;
  return {
    freshness,
    posture,
    holdCount,
    fileLine: filesFailure
      ? unknownBecauseUnread(filesFailure, "the files generated from this report")
      : latestArtifact
        ? `Latest file: ${words(latestArtifact.artifactKind)}, generated ${formatDateTime(latestArtifact.generatedAt)}.`
        : "No file has been generated yet.",
    runsLine: runsFailure
      ? unknownBecauseUnread(runsFailure, "the runs behind this report")
      : runs.length > 0
        ? `Source runs: ${runs.slice(0, 3).map((run) => run.title).join(", ")}${runs.length > 3 ? ` and ${runs.length - 3} more` : ""}.`
        : "No source runs are attached.",
    sectionsLine: sectionsFailure
      ? unknownBecauseUnread(sectionsFailure, "the sections of this report")
      : context.sectionCount > 0
        ? `${context.enabledSections} of ${counted(context.sectionCount, "section")} turned on.`
        : "No sections yet.",
    holdLine: holdCount > 0
      ? `${holdCount} of ${counted(runAudit.length, "source run check")} did not pass.`
      : null,
    step: posture === "generate"
      ? { title: "Generate the first file", detail: "Check the sections and source runs first.", href }
      : posture === "refresh"
        ? { title: "Generate the file again", detail: freshness.detail, href }
        : posture === "check" ? { title: "Check the report sources", detail: freshness.detail, href }
        : { title: "Review the latest file before release", detail: freshness.detail, href },
  };
}

function buildReportPreview(context: ReportAssistantContext): AssistantPreview {
  const { fileLine, freshness, runsLine, step } = reportState(context);
  return {
    kind: context.kind,
    title: context.report.title,
    summary: fileLine,
    stats: [
      { label: "Status", value: context.report.status },
      { label: "Runs", value: statCount(context, context.runs.length, ASSISTANT_READ_SUBJECTS.reportRunLinks, ASSISTANT_READ_SUBJECTS.reportRuns) },
      {
        label: "Sections",
        value: readFailure(context, ASSISTANT_READ_SUBJECTS.reportSections) ? "Unknown" : `${context.enabledSections}/${context.sectionCount}`,
      },
      {
        label: context.rtpCycle ? "Packet" : "Files",
        value: context.rtpCycle ? freshness.label : statCount(context, context.artifactCount, ASSISTANT_READ_SUBJECTS.reportArtifacts),
      },
    ],
    facts: [
      context.rtpCycle ? `RTP cycle: ${context.rtpCycle.title}, ${words(context.rtpCycle.status)}.` : null,
      context.project ? `Project: ${context.project.name}.` : null,
      runsLine,
      context.engagementCampaign ? `Engagement campaign: ${context.engagementCampaign.title}.` : null,
    ].filter((fact): fact is string => Boolean(fact)),
    operatorCue: { label: "What to do next", ...step },
    quickLinks: buildAssistantOperations(context),
    suggestedActions: getAssistantActions(context.kind),
  };
}

function runScoreLine(metrics: Record<string, unknown>): string {
  return `Overall score ${scoreInSentence(metrics, "overallScore")}, access ${scoreInSentence(metrics, "accessibilityScore")}, safety ${scoreInSentence(metrics, "safetyScore")}, equity ${scoreInSentence(metrics, "equityScore")}.`;
}

function runFacts(context: RunAssistantContext): string[] {
  const { run, baselineRun } = context;
  const baselineFailure = readFailure(context, ASSISTANT_READ_SUBJECTS.baselineRun);
  return [
    ...(run.summary?.split(/\r?\n/) ?? []),
    asString(run.metrics.confidence) ? `Confidence: ${String(run.metrics.confidence)}.` : "No confidence level was recorded.",
    baselineFailure
      ? unknownBecauseUnread(baselineFailure, "the baseline for this run")
      : baselineRun ? `Baseline: ${baselineRun.title}.` : "No baseline is attached.",
  ].filter((fact): fact is string => Boolean(fact));
}

function buildRunPreview(context: RunAssistantContext): AssistantPreview {
  return {
    kind: context.kind,
    title: context.run.title,
    summary: runScoreLine(context.run.metrics),
    stats: [
      { label: "Overall", value: metricLabel(context.run.metrics, "overallScore") },
      { label: "Access", value: metricLabel(context.run.metrics, "accessibilityScore") },
      { label: "Safety", value: metricLabel(context.run.metrics, "safetyScore") },
      { label: "Equity", value: metricLabel(context.run.metrics, "equityScore") },
    ],
    facts: runFacts(context),
    quickLinks: buildAssistantOperations(context),
    suggestedActions: getAssistantActions(context.kind),
  };
}

export function buildAssistantPreview(records: AssistantContext): AssistantPreview {
  const context = withoutRecordLinks(records);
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

  const summary = endSentencesOnce(preview.summary);
  const cue = preview.operatorCue;
  return {
    ...preview,
    summary,
    operatorCue: cue && { ...cue, title: endSentencesOnce(cue.title), detail: endSentencesOnce(cue.detail) },
    facts: replyLines([describeReadFailures(context), ...preview.facts], summary),
  };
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
      summary: runScoreLine(run.metrics),
      findings: [
        context.baselineRun ? `Compared with: ${context.baselineRun.title}.` : "No run is set to compare against.",
        ...(confidence ? [`Confidence: ${confidence}.`] : []),
      ],
      nextSteps: [
        context.baselineRun
          ? `Compare the two runs in ${replyLink("Corridor analysis", "/explore")}.`
          : `Choose a run to compare against in ${replyLink("Corridor analysis", "/explore")}.`,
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
        ?? (fundingGapUnassessed ? gapUnknownLine : unassessedLine(context) ?? "No project shows a funding gap."),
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
      ...(packets > 0 ? [`${counted(packets, "report packet")} ${packets === 1 ? "needs" : "need"} to be made or updated.`] : []),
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
          ? `${counted(counts.linkedDatasets, "dataset")} linked, ${counts.overlayReadyDatasets} ready to show on a map.`
          : "No datasets are linked to this project.",
      findings: [
        ...(context.linkedDatasets.length > 0
          ? [`Datasets: ${context.linkedDatasets.slice(0, 3).map((dataset) => dataset.name).join(", ")}${context.linkedDatasets.length > 3 ? ` and ${context.linkedDatasets.length - 3} more` : ""}.`]
          : []),
        runsFailure
          ? unknownBecauseUnread(runsFailure, "recent analysis runs")
          : context.recentRuns.length > 0
            ? `Latest analysis for this project: ${context.recentRuns[0].title}.`
            : "No analysis has been run for this project.",
      ],
      nextSteps: [
        counts.overlayReadyDatasets > 0
          ? `See the data on a map in ${replyLink("Corridor analysis", "/explore")}.`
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
          ? `${counted(funding.opportunityCount ?? 0, "funding opportunity", "funding opportunities")} linked.${funding.gapAmount !== null && funding.gapAmount > 0 ? ` ${funding.gapAtMost ? "At most " : ""}${formatCurrency(funding.gapAmount)} is still uncovered, ${GAP_LEAVES_OUT}.` : ""}`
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
  const { cycleLine, packetLines, step } = rtpRegistryState(context);
  const { noPacketCount, refreshRecommendedCount, cycles } = context.counts;
  const known = cycles > 0 && !readFailure(
    context, ASSISTANT_READ_SUBJECTS.rtpCycles, ASSISTANT_READ_SUBJECTS.packetReports, ASSISTANT_READ_SUBJECTS.reportArtifacts
  );
  const settled = known && noPacketCount + refreshRecommendedCount === 0 && !context.counts.unassessedCount;
  const answers: Record<string, { title: string; summary: string }> = {
    "rtp-registry-generate": {
      title: "First board packets",
      summary: known && noPacketCount === 0 ? "Every RTP cycle has a board packet." : packetLines[0] ?? cycleLine,
    },
    "rtp-registry-refresh": {
      title: "Board packets to update",
      summary: known && !context.counts.unassessedCount && refreshRecommendedCount === 0
        ? "No board packet is out of date."
        : packetLines[noPacketCount > 0 ? 1 : 0] ?? packetLines[0] ?? cycleLine,
    },
    "rtp-registry-release": {
      title: "Board packets to release",
      summary: settled
        ? rtpFundingStep(context)?.detail ?? `${context.recommendedCycle?.title} is the one to review for release first.`
        : known ? "Some board packets are not ready for release." : packetLines[0] ?? cycleLine,
    },
    "rtp-registry-packets": { title: "Board packets", summary: packetLines[0] ?? cycleLine },
  };
  const answer = answers[workflowId] ?? { title: "RTP cycles", summary: cycleLine };
  return {
    workflowId,
    label: findAssistantAction(context.kind, workflowId)?.label ?? "RTP registry brief",
    ...answer,
    findings: [...packetLines, cycleLine].filter((line) => line !== answer.summary),
    nextSteps: [stepLink(step)],
    evidence: [],
    quickLinks: buildAssistantOperations(context),
  };
}

function buildRtpResponse(context: RtpAssistantContext, workflowId: string): AssistantResponse {
  const { posture, packetLines, step } = rtpCycleState(context);
  const { packetSummary, readiness, rtpCycle } = context;
  const report = packetSummary.recommendedReport;
  const answers: Record<string, { title: string; summary: string }> = {
    "rtp-packet-generate": {
      title: `First board packet for ${rtpCycle.title}`,
      summary: posture === null
        ? packetLines[0]
        : posture === "generate" ? "This cycle has no finished board packet." : "This cycle already has a board packet.",
    },
    "rtp-packet-refresh": {
      title: `Board packet update for ${rtpCycle.title}`,
      summary: posture === null || posture === "check" || packetSummary.linkedReportCount === 0
        ? packetLines[0]
        : packetSummary.refreshRecommendedCount > 0
          ? `${counted(packetSummary.refreshRecommendedCount, "board packet")} ${packetSummary.refreshRecommendedCount === 1 ? "is" : "are"} out of date.`
          : "No board packet is out of date.",
    },
    "rtp-packet-release": {
      title: `Release check for ${rtpCycle.title}`,
      summary: posture === null
        ? packetLines[0]
        : posture !== "release"
          ? "The board packet is not ready for release."
          : rtpFundingStep(context)?.detail ?? "The board packet is current. Review it before release.",
    },
    "rtp-packet": { title: `Board packet for ${rtpCycle.title}`, summary: packetLines[0] },
  };
  const answer = answers[workflowId];
  const evidence = [
    rtpEvidenceLine(context, "Chapters", context.counts.chapters, ASSISTANT_READ_SUBJECTS.rtpChapters),
    rtpEvidenceLine(context, "Linked projects", context.counts.linkedProjects, ASSISTANT_READ_SUBJECTS.rtpLinkedProjects),
  ];
  const shared = {
    workflowId,
    label: findAssistantAction(context.kind, workflowId)?.label ?? "RTP brief",
    nextSteps: [stepLink(step)],
    quickLinks: buildAssistantOperations(context),
  };
  if (answer) {
    return {
      ...shared,
      ...answer,
      findings: [
        ...packetLines,
        ...(report && posture !== null ? [report.packetFreshness.detail] : []),
        ...(readiness.ready ? [] : [readiness.reason]),
      ].filter((line) => line !== answer.summary),
      evidence,
    };
  }
  return {
    ...shared,
    title: rtpCycle.title,
    summary: `${sentenceCase(words(rtpCycle.status))}. ${readiness.label}.`,
    findings: [
      ...(rtpCycle.summary ? [rtpCycle.summary] : []),
      describeRtpChapterProgress(context),
      ...rtpFinancialElementLines(context),
      ...packetLines,
      ...(readiness.ready ? [] : [readiness.reason]),
    ],
    evidence: [
      ...(rtpCycle.geographyLabel ? [`Area: ${rtpCycle.geographyLabel}`] : []),
      ...(rtpCycle.horizonStartYear && rtpCycle.horizonEndYear ? [`Years: ${rtpCycle.horizonStartYear} to ${rtpCycle.horizonEndYear}`] : []),
      `Updated ${formatDateTime(rtpCycle.updatedAt)}`,
    ],
  };
}

function buildPlanResponse(context: PlanAssistantContext, workflowId: string): AssistantResponse {
  const { plan, project, readiness } = context;
  const gapLine = planGapLine(context);
  const linkedLine = planLinkedLine(context);
  const isGaps = workflowId === "plan-gaps";
  return {
    workflowId,
    label: findAssistantAction(context.kind, workflowId)?.label ?? "Plan brief",
    title: isGaps ? `What ${plan.title} is missing` : plan.title,
    summary: isGaps ? gapLine : `${sentenceCase(words(plan.status))}. ${readiness.label}.`,
    findings: isGaps
      // What to do about each missing item, one line each.
      ? planChecklistFailure(context) ? [] : readiness.nextSteps
      : [
          ...(plan.summary ? [plan.summary] : []),
          gapLine,
          project ? `Primary project: ${project.name}.` : "No primary project is linked.",
          ...(linkedLine ? [linkedLine] : []),
        ],
    nextSteps: [stepLink(planStep(context))],
    evidence: isGaps
      ? []
      : [
          ...(plan.geographyLabel ? [`Area: ${plan.geographyLabel}`] : []),
          ...(plan.horizonYear ? [`Target year: ${plan.horizonYear}`] : []),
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
          ? [`${counted(packetSummary.attentionCount, "linked report")} ${packetSummary.attentionCount === 1 ? "needs" : "need"} attention.`]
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
          ? `${counted(linkedOpportunities, "funding opportunity", "funding opportunities")} linked.`
          : "No funding opportunities are linked.",
      ...(packetSummary.attentionCount > 0
        ? [`${counted(packetSummary.attentionCount, "linked report")} ${packetSummary.attentionCount === 1 ? "needs" : "need"} attention.`]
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
  const { baselineLine, readyLine, compareLines, step } = scenarioState(context);
  const { scenarioSet, linkedReports } = context;
  const reportsFailure = readFailure(context, ASSISTANT_READ_SUBJECTS.linkedReports);
  const isHandoff = workflowId === "scenario-handoff";
  const summary = isHandoff ? readyLine : compareLines[0] ?? (baselineLine === null ? readyLine : "Nothing can be compared yet.");
  return {
    workflowId,
    label: findAssistantAction(context.kind, workflowId)?.label ?? "Scenario compare",
    title: isHandoff ? `Is ${scenarioSet.title} ready to report?` : `Scenario comparison for ${scenarioSet.title}`,
    summary,
    findings: [
      ...(isHandoff ? [] : compareLines.slice(1, 3)),
      ...(compareLines.length === 0 && baselineLine !== null ? [step.detail] : []),
      baselineLine,
      readyLine,
      !isHandoff ? null : reportsFailure
        ? unknownBecauseUnread(reportsFailure, "the reports linked to this scenario set")
        : linkedReports.length > 0
          ? `Linked reports: ${linkedReports.slice(0, 3).map((report) => report.title).join(", ")}${linkedReports.length > 3 ? ` and ${linkedReports.length - 3} more` : ""}.`
          : "No reports are linked.",
    ].filter((line): line is string => Boolean(line) && line !== summary),
    nextSteps: [stepLink(step)],
    evidence: [],
    quickLinks: buildAssistantOperations(context),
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
  const offeredEngines = MANAGED_RUN_MODE_DEFINITIONS.filter(
    (definition) => definition.availability !== "prototype"
  );

  return {
    workflowId,
    label,
    title: `Plan the first run of ${context.model.title}`,
    summary: "This model has not been run. A first run takes three choices, and you make each one on the model page.",
    findings: [
      "Study area: pick your own county, city or region. The run covers exactly what you pick.",
      ...offeredEngines.map(
        (definition) =>
          `Engine, ${definition.label}: ${definition.summaryDetail} ${definition.runtimeExpectation} Limit: ${definition.caveatSummary}`
      ),
      `Zones: census tracts by default. Fast Screening can also use block groups, which are about three times finer. ${LINK_VALIDATION_NOT_SUPPORTED_CAVEAT}`,
    ],
    nextSteps: [
      `Open ${replyLink(context.model.title, `/models/${context.model.id}`)}, make the three choices and press launch yourself. Planner Agent does not start runs.`,
    ],
    evidence: [],
    caution: "A first run is for screening. It is not a calibrated forecast.",
    quickLinks: buildAssistantOperations(context),
  };
}

function buildModelResponse(context: ModelAssistantContext, workflowId: string): AssistantResponse {
  if (
    workflowId === "model-first-run" ||
    (workflowId === "model-launch"
      && context.recentModelRuns.length === 0
      && !context.schemaPending
      && !readFailure(context, ASSISTANT_READ_SUBJECTS.modelRuns))
  ) {
    return buildModelFirstRunResponse(context, workflowId);
  }

  const { checksLine, missingLine, runLine, step } = modelState(context);
  const isLaunch = workflowId === "model-launch";
  return {
    workflowId,
    label: findAssistantAction(context.kind, workflowId)?.label ?? "Model readiness",
    title: isLaunch ? `Next run of ${context.model.title}` : `Is ${context.model.title} ready?`,
    summary: checksLine,
    findings: [missingLine, runLine].filter((line): line is string => Boolean(line)),
    nextSteps: [stepLink(step)],
    evidence: [],
    caution: "Passing the setup checks does not show that the model's results are accurate.",
    quickLinks: buildAssistantOperations(context),
  };
}

function buildReportResponse(context: ReportAssistantContext, workflowId: string): AssistantResponse {
  const { report, rtpCycle, project, engagementCampaign } = context;
  const { fileLine, freshness, holdCount, holdLine, posture, runsLine, sectionsLine, step } = reportState(context);
  // Runs and their checks that could not be read leave no failed check to count, which is not a pass.
  const releaseUnread = holdCount === 0
    ? readFailure(context, ASSISTANT_READ_SUBJECTS.reportRunLinks, ASSISTANT_READ_SUBJECTS.reportRuns, ASSISTANT_READ_SUBJECTS.reportArtifacts)
    : null;
  const isRelease = workflowId === "report-release" || workflowId === "rtp-packet-release";
  const cycleLine = rtpCycle ? `RTP cycle: ${rtpCycle.title}, ${words(rtpCycle.status)}.` : null;
  const shared = {
    workflowId,
    label:
      findAssistantAction(context.kind, workflowId)?.label ??
      (context.kind === "rtp_packet_report" ? "RTP packet audit" : "Report audit"),
    nextSteps: [stepLink(step)],
    evidence: [],
    quickLinks: buildAssistantOperations(context),
  };
  const lines = (...items: Array<string | null>) => items.filter((item): item is string => Boolean(item));

  if (workflowId === "rtp-packet-generate") {
    return {
      ...shared,
      title: `First file for ${report.title}`,
      summary: posture === "generate" ? "No file has been generated from this report." : fileLine,
      findings: lines(sectionsLine, runsLine, cycleLine),
    };
  }
  if (workflowId === "rtp-packet-refresh") {
    return {
      ...shared,
      title: `Is ${report.title} up to date?`,
      summary: freshness.detail,
      findings: lines(fileLine, holdLine, cycleLine),
    };
  }
  if (isRelease) {
    return {
      ...shared,
      title: `Release check for ${report.title}`,
      summary: posture === "release" && holdCount === 0 && !releaseUnread
        ? "The latest file is current. Review it before release."
        : posture === "release" && releaseUnread
          ? unknownBecauseUnread(releaseUnread, "whether this report is ready for release")
          : "Not ready for release.",
      findings: lines(posture === "generate" ? null : freshness.detail, fileLine, holdLine, runsLine, cycleLine),
      caution: "A person must check the claims, citations and policy wording before release.",
    };
  }
  return {
    ...shared,
    title: `What ${report.title} is based on`,
    summary: runsLine,
    findings: lines(
      sectionsLine,
      fileLine,
      holdLine,
      cycleLine,
      project ? `Project: ${project.name}.` : null,
      engagementCampaign ? `Engagement campaign: ${engagementCampaign.title}.` : null
    ),
  };
}

function buildRunResponse(context: RunAssistantContext, workflowId: string): AssistantResponse {
  const { baselineRun, run } = context;
  const shared = {
    workflowId,
    label: findAssistantAction(context.kind, workflowId)?.label ?? "Run brief",
    evidence: [`Created ${formatDateTime(run.createdAt)}`, ...(run.queryText ? [`Question: ${run.queryText}`] : [])],
    quickLinks: buildAssistantOperations(context),
  };
  const openStep = `Open the run in ${replyLink("Corridor analysis", buildAnalysisHref(run.id, baselineRun?.id ?? null))}.`;

  if (workflowId === "run-compare") {
    const area = baselineRun && studyAreaRefusal(run.corridor_geojson, baselineRun.corridor_geojson);
    const deltas = baselineRun ? buildMetricDeltas(run.metrics, baselineRun.metrics, area) : [];
    const headline = deltas.filter((delta) => ["overallScore", "accessibilityScore", "safetyScore", "equityScore", "totalFatalCrashes"].includes(delta.key));
    // "no change" IS A CLAIM, and it must not be made for a pair that cannot be
    // subtracted. A delta is null either because one run has no value or
    // because the two runs measured the same thing differently (a corridor
    // screened against an ingested GTFS feed versus an OpenStreetMap stop
    // tally), and reporting the second as unchanged tells a planner the
    // opposite of the truth.
    const change = (item: (typeof headline)[number]) =>
      item.incomparable ? "not comparable" : item.delta === null ? "no comparison" : item.delta > 0 ? `+${item.delta}` : `${item.delta}`;
    return {
      ...shared,
      title: `${run.title} compared with its baseline`,
      summary: area ?? (baselineRun
        ? `Change from ${baselineRun.title}: ${headline.map((item) => `${item.label} ${change(item)}`).join(", ")}.`
        : runFacts(context).at(-1) ?? "No baseline is attached."),
      findings: [
        ...headline.filter(item => !item.incomparable).map(item =>
          `${item.label}: ${item.currentLabel} now, ${item.baselineLabel} in the baseline.`),
        ...Array.from(new Set(deltas.map(row => row.incomparableReason).filter((reason): reason is string => Boolean(reason))))
          .filter((reason, _, reasons) => !reasons.some(other => other !== reason && other.includes(reason))),
        ...(asString(run.metrics.confidence) ? [`Confidence in this run: ${String(run.metrics.confidence)}.`] : []),
      ],
      nextSteps: [baselineRun ? openStep : `Pick a baseline in ${replyLink("Corridor analysis", buildAnalysisHref(run.id, null))}.`],
      ...(baselineRun ? { caution: "Check that both runs used the same map settings, filters and sources before you call a change an effect." } : {}),
    };
  }

  return {
    ...shared,
    title: run.title,
    summary: runScoreLine(run.metrics),
    findings: [
      ...runFacts(context),
      ...(asString(run.metrics.transitAccessTier) ? [`Transit access: ${String(run.metrics.transitAccessTier)}.`] : []),
    ],
    nextSteps: [openStep],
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
  return `${counted(total, singular, plural)}${list ? `: ${list}` : ""}.`;
}

function buildGrantsLaneResponse(context: WorkspaceAssistantContext, workflowId: string): AssistantResponse {
  const label = findAssistantAction(context.kind, workflowId)?.label ?? "Grants brief";
  const lane = moduleLaneOf(context, "grants");
  const opportunities = lane?.opportunities ?? null;
  const awards = lane?.awards ?? null;
  const lead = opportunities?.lead ?? null;
  const leadHref = lead ? `/grants?focusOpportunityId=${lead.id}#funding-opportunity-${lead.id}` : "/grants";
  const isDecision = lead?.deadlineKind === "decision";
  const dated = (deadline: GrantDeadline | null | undefined) => {
    const decision = deadline?.deadlineKind === "decision";
    const date = (decision ? deadline?.decisionDueAt : fundingClosing(deadline?.closesAt)) ?? null;
    const day = date && formatHandoutDay(date, lane?.calendar ?? null);
    const verb = !decision ? "closes" : isTimestampPast(date, new Date()) ? "decision was due" : "decision due";
    return deadline && day ? `${deadline.title}: ${verb} ${day}.` : null;
  };
  const leadLine = dated(lead);
  const upcomingLine = dated(opportunities?.upcoming);
  const upcoming = upcomingLine ? [`Next: ${upcomingLine}`] : [];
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
  const countedAwards = awards ? awards.leftOut.reduce((left, item) => left - item.count, awards.total) : 0;
  const awardLine = !awards
    ? laneUnknown(context, "the awards", ASSISTANT_READ_SUBJECTS.fundingAwards)
    : awards.total === 0
      ? "No awards are on record."
      : [
          ...(countedAwards > 0 ? [awards.released?.length
            ? `${counted(countedAwards, "award")} with ${formatCurrencyTotals(awards.awarded)} committed${releasedAtCloseoutAside(awards)}.`
            : `${counted(countedAwards, "award")} worth ${formatCurrencyTotals(awards.awarded)}.`] : []),
          ...awards.leftOut.map((item) => awardsLeftOutText(item)),
        ].join(" ");
  const awardDetail = awards && countList([[awards.activeSpending, "being spent"], [awards.riskFlagged, "flagged as at risk"]]);
  const undecided = opportunities ? opportunities.awaitingDecision + opportunities.overdueDecision : 0;
  const nextStep = lead && leadLine
    ? `${isDecision && lead.decisionState === "monitor" ? "Decide pursue or skip on" : "Check"} ${replyLink(lead.title, leadHref)}.`
    : undecided > 0
      ? `Record a decision on ${counted(undecided, "opportunity", "opportunities")} in ${replyLink("Grants", "/grants")}.`
      : `Add or review opportunities in ${replyLink("Grants", "/grants")}.`;
  const shared = { workflowId, label, evidence: [], quickLinks: buildAssistantOperations(context) };

  if (workflowId === "grants-decision-queue") {
    return {
      ...shared,
      title: "Decisions and deadlines",
      summary: deadlineLine,
      findings: undecided > 0
        ? [...upcoming, `${counted(undecided, "opportunity", "opportunities")} still ${undecided === 1 ? "needs" : "need"} a decision.`]
        : upcoming,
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
    findings: [...upcoming, opportunityLine, awardLine],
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
      : [
          reimbursements.deposits
            ? `${counted(waiting, "grant reimbursement request")} still open. Received so far ${formatCurrencyTotals(reimbursements.deposits.received.totals)}. Still due ${formatCurrencyTotals(reimbursements.deposits.due.totals)}.`
            : reimbursements.outstandingNet.totals.length > 0
            ? `${formatCurrencyTotals(reimbursements.outstandingNet.totals)} in grant reimbursements is waiting for payment, on ${counted(waiting - reimbursements.outstandingNet.leftOut.reduce((sum, item) => sum + item.count, 0), "invoice")}.`
            : `${counted(waiting, "grant reimbursement invoice")} ${waiting === 1 ? "is" : "are"} waiting for payment. The total is unknown.`,
          ...reimbursements.outstandingNet.leftOut.map((item) => awardsLeftOutText(item, "request")),
        ].join(" ");
  const receivableSummary = !receivables
    ? laneUnknown(context, "the client invoices", ASSISTANT_READ_SUBJECTS.clientInvoices)
    : receivables.sent === 0
      ? "No client invoice is waiting for payment."
      : `${counted(receivables.sent, "client invoice")} ${receivables.sent === 1 ? "is" : "are"} marked sent. ${receivables.sentBilled !== null
        ? `They bill ${formatInvoiceTotals(receivables.sentBilled)}, before any payment recorded on a contract.`
        : "The total is unknown because an amount could not be read."}`;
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
    ? [`${counted(unlinked, "reimbursement invoice")} ${unlinked === 1 ? "is" : "are"} not linked to an award.`]
    : [];
  const unlinkedHref = buildInvoicingHref({ workspaceId: context.workspace.id, linkage: "unlinked", overdue: "all" });
  const reimbursementStep = unlinked > 0
    ? `Link ${unlinked === 1 ? "it to its award" : "each one to its award"}: ${replyLink(counted(unlinked, "unlinked invoice"), unlinkedHref)}.`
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
      ? `${counted(campaigns.publicOpen, "campaign")} ${campaigns.publicOpen === 1 ? "is" : "are"} taking public comments now.`
      : "No campaign is taking public comments now."
    : null;
  const moderationLine = moderation
    ? waiting > 0
      ? `${counted(waiting, "comment")} ${waiting === 1 ? "needs" : "need"} review: ${countList([[moderation.pending, "new"], [moderation.flagged, "flagged"]])}.`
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
          ? `: ${counted(latest.crashCount, "crash", "crashes")}, ${latest.geocodedCount} on the map.`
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
      ? `${counted(mix.fatal, "fatal crash", "fatal crashes")}. This source records fatal crashes only.`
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
    ? [`${counted(missingFiles, "job")} ${missingFiles === 1 ? "does" : "do"} not have all of ${missingFiles === 1 ? "its" : "their"} files saved in OpenPlan.`]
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
        ? [`${counted(packages.verificationReady, "package")} ready for verification.`]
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
      ? `OpenPlan could not read the text in ${counted(documents.extractionFailed, "document")}, so searches and answers leave ${documents.extractionFailed === 1 ? "it" : "them"} out.`
      : "No document failed to read."
    : laneUnknown(context, "which documents could not be read", ASSISTANT_READ_SUBJECTS.knowledgeBaseDocuments);
  const storedLine = documents && documents.stored > 0
    ? [`${counted(documents.stored, "file")} saved without searchable text, so ${documents.stored === 1 ? "it" : "they"} cannot be cited.`]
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
      ? `${counted(refreshJobs.failed, "recent data update")} failed.${latestError}`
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
          ? `Update ${counted(needUpdate, "dataset")} in ${hubLink}.`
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
  records: AssistantContext,
  workflowId: string,
  localConsoleState?: AssistantLocalConsoleState | null
): AssistantResponse {
  const context = withoutRecordLinks(records);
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
  const reply = applyLocalConsoleStateToResponse(response, localConsoleState);
  const summary = endSentencesOnce(reply.summary);
  return {
    ...reply,
    summary,
    findings: replyLines([describeReadFailures(context), ...reply.findings], summary),
    nextSteps: replyLines(reply.nextSteps),
    evidence: replyLines(reply.evidence),
    ...(reply.caution ? { caution: endSentencesOnce(reply.caution) } : {}),
  };
}
