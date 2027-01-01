import { printedMetrics } from "@/lib/analysis/density-figure";
import { presentRunMetrics } from "@/lib/analysis/run-evidence";
import { buildMetricDeltas, studyAreaRefusal, compareCrashCoverage } from "@/lib/analysis/compare";
import { queueDepth } from "@/lib/assistant/workspace-queue";
import {
  PROJECT_RECENT_RUN_LIMIT,
  type AssistantContext,
  type ProjectAssistantContext,
  type ProgramAssistantContext,
  type WorkspaceAssistantContext,
} from "@/lib/assistant/context";
import { excerptPageLabel, type KnowledgeBaseExcerpt } from "@/lib/knowledge-base/retrieval";
import { KB_OCR_PROVENANCE_NOTICE } from "@/lib/knowledge-base/ocr-availability";
import { describeFundingDeadlines, fundingClosing } from "@/lib/operations/funding-decision-status";
import { formatCurrencyTotals } from "@/lib/grants/award-currency";
import { awardsLeftOutText, releasedAtCloseoutAside } from "@/lib/grants/award-handoff";
import { formatInvoiceTotals } from "@/lib/invoicing/invoice-currency";
import { formatMoney } from "@/lib/money/format";
import { GAP_LEAVES_OUT, fundingGapText } from "@/lib/projects/funding";
import { validTimeZone } from "@/lib/work/deadlines";
import {
  calendarDayOf,
  todayIn,
  UTC_TIME_ZONE,
  type WorkspaceCalendar,
  type WorkspaceTimeZoneSource,
} from "@/lib/time/workspace-calendar";

/**
 * Pure serialization of an RLS-scoped AssistantContext into a compact,
 * information-dense system prompt for the streaming chat endpoint.
 *
 * No I/O happens here — the caller loads the context; this module only
 * formats it. Keeping it pure makes the prompt unit-testable.
 */

export const ASSISTANT_CHAT_CONTEXT_MAX_CHARS = 6000;
export const ASSISTANT_CHAT_CONTEXT_TRUNCATION_MARKER =
  "[Additional workspace context omitted to fit the prompt budget.]";

const ASSISTANT_CHAT_INSTRUCTIONS = [
  "You are the OpenPlan Planner Agent, a copilot for city and regional transportation planners.",
  "Ground every answer ONLY in the workspace context below, what your tools return, and general planning knowledge (federal/state programs, RTP practice, modeling methodology).",
  "Never invent workspace data. If a number, record, or status is not in the context, use a read tool to look it up, and if it is still not visible, say so instead of guessing.",
  "TOOLS: your list/search/get tools read this workspace under the planner's own permissions (row-level security applies). Use them when the question needs data beyond the context below. Budgets are enforced per question. Prefer a few focused calls over broad sweeps, and if a tool refuses for budget reasons, answer from what you already gathered.",
  "PROPOSALS: the propose_* tools let you PROPOSE a write action, never execute one. Each proposal renders as a card the planner must explicitly approve before anything changes; an unapproved proposal changes nothing. Never claim an action was performed. Say the proposal is ready for the planner's approval. Verify target record ids with a read tool before proposing against them.",
  "When KNOWLEDGE BASE EXCERPTS are provided below, you may use them to answer, but attribute each to its document by title (and page) and treat them as uploaded material that OpenPlan has not independently verified. Never present uploaded-document content as OpenPlan's own finding.",
  "Respect each model run's stated limits. Never upgrade an unassessed, inconclusive or internal prototype result to screening-grade. Check independent evidence for the use and place before comparing alternatives. Report AequilibraE and ActivitySim separately. Their agreement does not establish accuracy. Never infer engineering suitability or a validated forecast from a screening result.",
  "Answer concisely in plain language. Prefer short paragraphs or tight lists over long essays.",
].join("\n");

function fmtCurrency(value: number | null | undefined): string | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return formatMoney(value, { precision: "auto" });
}

/**
 * The calendar day of a stored date or instant, in the zone the prompt's
 * TODAY line uses, so the model compares like with like. A date-only value is
 * returned as stored.
 */
function fmtDate(value: string | null | undefined, timeZone: string = UTC_TIME_ZONE): string | null {
  if (!value) return null;
  const day = calendarDayOf(value, timeZone);
  if (day) return day;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return todayIn(timeZone, parsed);
}

type DayFormatter = (value: string | null | undefined) => string | null;

function dayFormatter(timeZone: string | null | undefined): DayFormatter {
  const zone = validTimeZone(timeZone) ?? UTC_TIME_ZONE;
  return (value) => fmtDate(value, zone);
}

function compactJson(value: Record<string, unknown>, maxChars: number): string {
  const serialized = JSON.stringify(value);
  if (!serialized || serialized === "{}") return "{}";
  if (serialized.length <= maxChars) return serialized;
  return `${serialized.slice(0, maxChars)}…`;
}

function workspaceLine(workspace: AssistantContext["workspace"]): string {
  // No plan tier: OpenPlan has none, and stating one put a paid-product framing
  // into the assistant's own output ("plan tier pro").
  const parts = [`Workspace: ${workspace.name ?? "(unnamed workspace)"}`];
  if (workspace.role) parts.push(`your role ${workspace.role}`);
  return parts.join(" · ");
}

function fundingSummaryLines(
  context: ProjectAssistantContext | ProgramAssistantContext,
  day: DayFormatter
): string[] {
  const { fundingSummary } = context;
  const lines: string[] = [];
  const { opportunityCount, openCount, closingSoonCount, decisionSoonCount, overdueDecisionCount, pursueCount, activePursueCount, awardRecordCount } = fundingSummary;
  const opportunitiesKnown = !fundingSummary.opportunitiesUnavailable &&
    !context.unreadable?.some(({ label }) => label === "funding opportunities") &&
    [opportunityCount, openCount, closingSoonCount, overdueDecisionCount, pursueCount, activePursueCount].every(Number.isSafeInteger);
  const awardsKnown = opportunitiesKnown && Number.isSafeInteger(awardRecordCount) &&
    !context.unreadable?.some(({ label }) => label === "funding awards");
  if (opportunitiesKnown) {
    lines.push(
      `Funding opportunities: ${opportunityCount} total · ${openCount} open or upcoming · ${closingSoonCount} closing soon${typeof decisionSoonCount === "number" ? ` · ${decisionSoonCount} decision${decisionSoonCount === 1 ? "" : "s"} due soon` : ""} · ${overdueDecisionCount} overdue decision${overdueDecisionCount === 1 ? "" : "s"} · ${pursueCount} marked pursue · ${activePursueCount} active pursuit${activePursueCount === 1 ? "" : "s"}`
    );
  } else {
    lines.push("Funding opportunities are unassessed. Review the register before recommending a decision.");
  }
  lines.push(awardsKnown ? `Award records needed: ${awardRecordCount}` : "The number of award records needed is unassessed.");

  const need = fmtCurrency(fundingSummary.fundingNeedAmount);
  const gap = awardsKnown ? fmtCurrency(fundingSummary.gapAmount) : null;
  const uninvoiced = fmtCurrency(fundingSummary.uninvoicedAwardAmount);
  const amounts: string[] = [];
  if (need) amounts.push(`need ${need}`);
  if (gap) amounts.push(`gap ${fundingGapText(gap, fundingSummary)} (${GAP_LEAVES_OUT})`);
  if (uninvoiced) amounts.push(`uninvoiced awards ${uninvoiced}`);
  if (fundingSummary.reimbursementStatus) amounts.push(`reimbursement ${fundingSummary.reimbursementStatus}`);
  if (amounts.length) lines.push(`Funding amounts: ${amounts.join(" · ")}`);
  if (context.kind === "program" && fundingSummary.awardCount > 0) {
    if (!context.fundingSummary.awardsOnPrimaryProject) {
      lines.push("These award balances cover the program. Review each award in Grants before assigning any amount or packet to a project.");
    } else if (gap) {
      lines.push("The gap compares this program's awards and expected funding with the primary project need. Check other project funding separately.");
    }
  }
  if (fundingSummary.reimbursementNote) lines.push(fundingSummary.reimbursementNote);

  if (opportunitiesKnown && fundingSummary.leadOpportunity &&
      !fundingSummary.leadOpportunity.hasSourceBackedIssuance && fundingSummary.leadOpportunity.status !== "awarded") {
    const lead = fundingSummary.leadOpportunity;
    const closes = day(fundingClosing(lead.closesAt));
    lines.push(
      `Lead funding opportunity: "${lead.title}" (status ${lead.status ?? "unknown"}, decision ${lead.decisionState ?? "undecided"}${closes ? `, closes ${closes}` : ""})`
    );
  }
  if (opportunitiesKnown && fundingSummary.leadOverdueOpportunity &&
      !fundingSummary.leadOverdueOpportunity.hasSourceBackedIssuance && fundingSummary.leadOverdueOpportunity.status !== "awarded") {
    lines.push(`Overdue decision: "${fundingSummary.leadOverdueOpportunity.title}"`);
  }

  return lines;
}

/**
 * One line saying a lane's read FAILED. Spoken instead of the counts, never
 * beside them: a `null` sub-summary means the numbers are missing, not zero,
 * and the model must not be handed a sentence it could mistake for "none".
 */
function laneUnreadableLine(subject: string): string {
  return `${subject} could not be read while this context was assembled. Treat those figures as missing, not zero.`;
}

function moduleLaneLines(context: WorkspaceAssistantContext, day: DayFormatter): string[] {
  const lane = context.moduleLane;
  if (!lane) return [];
  const lines: string[] = [];

  switch (lane.module) {
    case "grants": {
      if (lane.opportunities === null) {
        lines.push(laneUnreadableLine("Funding opportunities"));
      } else {
        const opp = lane.opportunities;
        lines.push(
          `Funding opportunities: ${opp.total} total (${opp.monitor} monitor, ${opp.pursue} pursue, ${opp.skip} skip; ${opp.awaitingDecision} awaiting a decision) · ${describeFundingDeadlines(opp) || "No approaching deadlines or overdue decisions."}`
        );
        for (const deadline of [opp.lead, opp.upcoming]) {
          if (!deadline) continue;
          const decision = deadline.deadlineKind === "decision";
          const date = day(decision ? deadline.decisionDueAt ?? null : fundingClosing(deadline.closesAt));
          const heading = decision ? (deadline === opp.lead ? "Decision to review" : "Next decision date") : "Next closing opportunity";
          lines.push(
            `${heading}: "${deadline.title}" (status ${deadline.status ?? "unknown"}, decision ${deadline.decisionState ?? "undecided"}${date ? `, ${decision ? "decision due" : "closes"} ${date}` : ""})`
          );
        }
      }
      if (lane.awards === null) {
        lines.push(laneUnreadableLine("Funding awards"));
      } else {
        const { awarded, leftOut } = lane.awards;
        const label = lane.awards.released?.length ? "committed" + releasedAtCloseoutAside(lane.awards) : "awarded";
        const money = [...(awarded.length ? [`${formatCurrencyTotals(awarded)} ${label}`] : []), ...leftOut.map((item) => awardsLeftOutText(item))];
        lines.push(
          `Funding awards: ${lane.awards.total} recorded${money.length ? ` (${money.join("; ")})` : ""} · ${lane.awards.activeSpending} actively spending · ${lane.awards.riskFlagged} risk-flagged`
        );
      }
      break;
    }

    case "invoicing": {
      if (lane.reimbursements === null) {
        lines.push(laneUnreadableLine("Grant reimbursement invoices"));
      } else {
        const r = lane.reimbursements;
        const outstanding = r.submitted + r.approvedForPayment === 0 ? null
          : `${formatCurrencyTotals(r.outstandingNet.totals)} net outstanding${r.deposits ? ` (open requests include partial payments, ${formatCurrencyTotals(r.deposits.received.totals)} received so far, ${formatCurrencyTotals(r.deposits.due.totals)} still due)` : ""}${r.outstandingNet.leftOut.length ? ` (${r.outstandingNet.leftOut.map((item) => awardsLeftOutText(item, "request").replace(/\.$/, "")).join("; ")})` : ""}`;
        lines.push(
          `Funder reimbursements: ${r.invoiceCount} invoices across ${r.awardsWithInvoices} funding awards (${r.invoiceCount - r.linkedToAwardCount} not linked to an award) · ${r.draft} draft, ${r.internalReview} in internal review, ${r.submitted} submitted, ${r.approvedForPayment} approved for payment, ${r.paid} paid, ${r.rejected} rejected${outstanding ? ` · ${outstanding}` : ""}`
        );
      }
      if (lane.receivables === null) {
        lines.push(laneUnreadableLine("Client invoices"));
      } else {
        const c = lane.receivables;
        const billed = c.sentBilled?.length ? formatInvoiceTotals(c.sentBilled) : null;
        lines.push(
          `Client receivables: ${c.invoiceCount} invoices (${c.draft} draft, ${c.sent} sent, ${c.paid} paid, ${c.voided} void)${billed ? ` · ${billed} billed on sent invoices, before any payment recorded on a contract` : ""}`
        );
      }
      break;
    }

    case "engagement": {
      if (lane.campaigns === null) {
        lines.push(laneUnreadableLine("Engagement campaigns"));
      } else {
        const c = lane.campaigns;
        lines.push(
          `Engagement campaigns: ${c.total} total (${c.draft} draft, ${c.active} active, ${c.closed} closed, ${c.archived} archived) · ${c.publicOpen} currently open to public submissions`
        );
      }
      if (lane.moderation === null) {
        lines.push(laneUnreadableLine("The moderation queue"));
      } else {
        lines.push(
          `Moderation queue: ${lane.moderation.pending} pending review · ${lane.moderation.flagged} flagged (counts only: submission text is not loaded into this context)`
        );
      }
      break;
    }

    case "safety": {
      if (lane.ingests === null) {
        lines.push(laneUnreadableLine("Crash imports"));
      } else {
        const s = lane.ingests;
        lines.push(
          `Crash imports (${s.recentCount} most recent): ${s.ready} ready, ${s.failed} failed, ${s.noCoverage} no coverage, ${s.inFlight} in flight`
        );
        if (s.latest) {
          const years = s.latest.yearsRequested.length ? s.latest.yearsRequested.join(", ") : "unspecified years";
          lines.push(
            `Latest import: ${s.latest.sourceLabel ?? "unknown source"}, status ${s.latest.status}, coverage ${s.latest.coverageState}, severity completeness ${s.latest.severityCompleteness}, ${s.latest.crashCount} crashes (${s.latest.geocodedCount} geocoded)${s.latest.truncated ? ", TRUNCATED" : ""} for years ${years}${s.latest.fetchError ? ` · fetch error: ${s.latest.fetchError}` : ""}`
          );
        } else {
          lines.push("No crash data has been imported into this workspace yet.");
        }
      }
      if (lane.severityMix) {
        lines.push(
          `Severity mix of latest ready import: ${lane.severityMix.fatal} fatal · ${lane.severityMix.severeInjury} severe injury · ${lane.severityMix.injury} other injury · ${lane.severityMix.pdo} property damage only`
        );
      }
      break;
    }

    case "aerial": {
      if (lane.missions === null) {
        lines.push(laneUnreadableLine("Aerial missions"));
      } else {
        const m = lane.missions;
        lines.push(
          `Aerial missions: ${m.total} total (${m.planned} planned, ${m.active} active, ${m.complete} complete, ${m.cancelled} cancelled)`
        );
      }
      if (lane.processing === null) {
        lines.push(laneUnreadableLine("Aerial processing jobs"));
      } else {
        const j = lane.processing;
        lines.push(
          `Processing jobs: ${j.total} total: ${j.active} active, ${j.failed} failed, ${j.succeeded} succeeded · artifact custody complete on ${j.custodyComplete}, partial on ${j.custodyPartial}, none on ${j.custodyNone}`
        );
      }
      if (lane.packages === null) {
        lines.push(laneUnreadableLine("Aerial evidence packages"));
      } else {
        const p = lane.packages;
        lines.push(
          `Evidence packages: ${p.total} total (${p.processing} processing, ${p.qaPending} QA pending, ${p.ready} ready, ${p.shared} shared) · ${p.verificationReady} verification-ready`
        );
      }
      break;
    }

    case "knowledge_base": {
      if (lane.documents === null) {
        lines.push(laneUnreadableLine("Knowledge base documents"));
      } else {
        const d = lane.documents;
        lines.push(
          `Knowledge base: ${d.total} documents (${d.ready} ready, ${d.inFlight} extracting, ${d.extractionFailed} failed extraction, ${d.stored} stored (did not index text, cannot be cited), ${d.archived} archived) · ${d.linkedToProject} linked across ${d.projectCount} projects`
        );
      }
      break;
    }

    case "data_hub": {
      if (lane.datasets === null) {
        lines.push(laneUnreadableLine("Data hub datasets"));
      } else {
        const d = lane.datasets;
        lines.push(
          `Datasets: ${d.total} total (${d.ready} ready, ${d.stale} stale, ${d.error} in error, ${d.other} other states)`
        );
      }
      if (lane.connectors === null) {
        lines.push(laneUnreadableLine("Data connectors"));
      } else {
        const c = lane.connectors;
        lines.push(
          `Connectors: ${c.total} total (${c.active} active, ${c.degraded} degraded, ${c.offline} offline) · ${c.withLastError} carrying a last error`
        );
      }
      if (lane.refreshJobs === null) {
        lines.push(laneUnreadableLine("Data refresh jobs"));
      } else {
        const j = lane.refreshJobs;
        lines.push(
          `Refresh jobs (${j.recentCount} most recent): ${j.failed} failed${j.latest ? ` · latest ${j.latest.jobName ?? "job"} is ${j.latest.status}${j.latest.errorSummary ? ` (${j.latest.errorSummary})` : ""}` : ""}`
        );
      }
      if (context.transit.readable === false) {
        lines.push(laneUnreadableLine("Transit feeds"));
      } else {
        lines.push(`Transit feeds: ${context.transit.feeds.length} registered in this workspace`);
      }
      break;
    }
  }

  return lines;
}

function operationsSummaryLines(operationsSummary: WorkspaceAssistantContext["operationsSummary"]): string[] {
  const counts = operationsSummary.counts;
  const gapProjects = `${operationsSummary.possibleGapProjectCount ? "at most " : ""}${counts.projectFundingGapProjects} projects with funding gaps`;
  const lines = [
    `Operations posture: ${operationsSummary.posture}. ${operationsSummary.headline}`,
    ...(operationsSummary.readNotice ? [
      operationsSummary.readNotice,
      operationsSummary.fundingGapUnassessed ? "Project funding gaps unassessed." : gapProjects,
    ] : [
      `Portfolio counts: ${counts.projects} projects (${counts.activeProjects} active) · ${counts.plans} plans (${counts.plansNeedingSetup} needing setup) · ${counts.programs} programs (${counts.activePrograms} active) · ${counts.reports} reports (${counts.reportRefreshRecommended} refresh recommended, ${counts.reportNoPacket} without packets)`,
      `Funding queue: ${counts.fundingOpportunities} opportunities (${counts.openFundingOpportunities} open, ${counts.closingSoonFundingOpportunities} closing soon, ${counts.overdueDecisionFundingOpportunities} overdue decisions) · ${operationsSummary.fundingGapUnassessed ? "funding gaps unassessed" : gapProjects}`,
      `Command queue depth: ${queueDepth(operationsSummary)} · RTP funding-review packets: ${counts.rtpFundingReviewPackets}`,
    ]),
  ];

  if (operationsSummary.reimbursementNotice) {
    lines.push(operationsSummary.reimbursementNotice);
  }
  if (operationsSummary.nextCommand) {
    lines.push(
      `Next queued command: ${operationsSummary.nextCommand.title}. ${operationsSummary.nextCommand.detail}`
    );
  }

  return lines;
}

/** Give chat the same differences as the card. Keep unsupported operands out of the prompt. */
type RunFacts = { metrics: Record<string, unknown>; corridor_geojson?: unknown };
function comparisonFacts(a: RunFacts, b: RunFacts) {
  const current = a.metrics;
  const baseline = b.metrics;
  const area = studyAreaRefusal(a.corridor_geojson, b.corridor_geojson);
  const coverage = compareCrashCoverage(current, baseline);
  // The open run keeps its own figures. Without the baseline's there is nothing to subtract.
  if (area) return {
    current: Object.fromEntries(Object.entries(printedMetrics(presentRunMetrics(current))).filter(([, value]) => typeof value !== "object")),
    baseline: null, crashesWithheld: false, note: `${area} The baseline's figures are left out. Do not compare these runs.`,
  };
  const rows = buildMetricDeltas(current, baseline);
  const facts = (metrics: Record<string, unknown>) => Object.fromEntries(Object.entries(printedMetrics(presentRunMetrics(metrics))).filter(
    ([key, value]) => typeof value !== "object" && !rows.some(row => row.key === key && row.incomparable) &&
      !(coverage.reason && /crash|fatal|injur|safety|overall/i.test(key) && !rows.some(row => row.key === key && row.delta !== null))
  ));
  return {
    current: facts(current), baseline: facts(baseline), crashesWithheld: coverage.reason !== null,
    note: [
      coverage.reason, "Crash records", coverage.current, "Baseline", coverage.baseline,
      rows.some(row => row.delta !== null) ? "Use only these measured differences" : "Nothing in these two runs could be compared",
      ...rows.filter(row => row.delta !== null).map(row => row.label + " " + row.delta),
    ].filter(Boolean).join(" · "),
  };
}

const baselineMetrics = (pair: ReturnType<typeof comparisonFacts> | null, run: RunFacts, limit: number) =>
  pair && !pair.baseline ? "" : `, metrics ${compactJson(pair?.baseline ?? printedMetrics(run.metrics), limit)}`;

export function buildAssistantChatContextLines(
  context: AssistantContext,
  options: { timeZone?: string | null } = {}
): string[] {
  const day = dayFormatter(options.timeZone);
  const lines: string[] = [`Current surface: ${context.kind.replace(/_/g, " ")}`, workspaceLine(context.workspace)];

  switch (context.kind) {
    case "grants":
    case "invoicing":
    case "engagement":
    case "safety":
    case "aerial":
    case "knowledge_base":
    case "data_hub": {
      // A module lane is workspace-shaped (see AssistantModuleLaneKind in
      // context.ts): its own summary leads, the portfolio posture follows.
      lines.push(...moduleLaneLines(context, day));
      lines.push(...operationsSummaryLines(context.operationsSummary));
      break;
    }

    case "workspace":
    case "analysis_studio": {
      if (context.recentProject) {
        lines.push(
          `Most recent project: "${context.recentProject.name}" (status ${context.recentProject.status}, ${context.recentProject.planType}, phase ${context.recentProject.deliveryPhase}, updated ${day(context.recentProject.updatedAt) ?? "unknown"})`
        );
      }
      if (context.recentRuns.length) {
        lines.push(
          `Recent analysis runs: ${context.recentRuns
            .slice(0, 3)
            .map((run) => `"${run.title}" (${day(run.createdAt) ?? "unknown date"})`)
            .join(", ")}`
        );
      }
      const pair = context.currentRun && context.baselineRun
        ? comparisonFacts(context.currentRun, context.baselineRun) : null;
      if (pair) lines.push(pair.note);
      if (context.currentRun) {
        lines.push(
          `Current run on surface: "${context.currentRun.title}", metrics ${compactJson(pair?.current ?? printedMetrics(context.currentRun.metrics), 700)}`
        );
      }
      if (context.baselineRun) {
        lines.push(
          `Baseline run for comparison: "${context.baselineRun.title}"${baselineMetrics(pair, context.baselineRun, 700)}`
        );
      }
      lines.push(...operationsSummaryLines(context.operationsSummary));
      break;
    }

    case "project": {
      lines.push(
        `Project: "${context.project.name}", status ${context.project.status}, type ${context.project.planType}, phase ${context.project.deliveryPhase}, updated ${day(context.project.updatedAt) ?? "unknown"}`
      );
      if (context.project.summary) lines.push(`Project summary: ${context.project.summary}`);
      if (context.jurisdictionReadiness) {
        const payload = context.jurisdictionReadiness;
        lines.push(`Local support for ${payload.jurisdiction.label}:`);
        for (const readiness of payload.reports) {
          lines.push(
            `- ${readiness.job.label}: ${readiness.statusLabel}. ${readiness.applicability}`,
          );
          lines.push(`  Limits: ${readiness.limitations.join(" | ")}`);
          if (readiness.sources.length > 0) {
            lines.push(
              `  Evidence: ${readiness.sources.map((source) => `${source.path} sha256:${source.sha256}`).join(" | ")}`,
            );
          }
        }
        lines.push(
          `Jurisdiction registry: ${payload.registryVersion ?? "unknown"} · sha256:${payload.registrySha256}`,
        );
      }
      lines.push(
        `Project counts: ${context.counts.deliverables} deliverables · ${context.counts.risks} risks · ${context.counts.issues} issues · ${context.counts.decisions} decisions · ${context.counts.meetings} meetings · ${context.counts.linkedDatasets} linked datasets (${context.counts.overlayReadyDatasets} overlay-ready) · ${context.counts.recentRuns >= PROJECT_RECENT_RUN_LIMIT ? "at least " : ""}${context.counts.recentRuns} recent runs`
      );
      lines.push(...fundingSummaryLines(context, day));
      if (context.recentRuns.length) {
        lines.push(
          `Recent runs: ${context.recentRuns
            .slice(0, 3)
            .map((run) => `"${run.title}"${run.summaryText ? `: ${run.summaryText}` : ""}`)
            .join(" | ")}`
        );
      }
      lines.push(
        `Report posture: ${context.reportSummary.linkedReportCount} linked reports (${context.reportSummary.evidenceBackedCount} evidence-backed, ${context.reportSummary.noPacketCount} without packets, ${context.reportSummary.refreshRecommendedCount} refresh recommended)`
      );
      break;
    }

    case "rtp_registry": {
      lines.push(
        `RTP registry: ${context.counts.cycles} cycles (${context.counts.draftCycles} draft, ${context.counts.publicReviewCycles} in public review, ${context.counts.adoptedCycles} adopted, ${context.counts.archivedCycles} archived)`
      );
      lines.push(
        `RTP packet posture: ${context.counts.packetReports} packet reports · ${context.counts.noPacketCount} cycles without packets · ${context.counts.refreshRecommendedCount} refresh recommended · ${context.counts.unassessedCount ?? 0} unverified`
      );
      if (context.recommendedCycle) {
        lines.push(
          `Recommended cycle: "${context.recommendedCycle.title}" (status ${context.recommendedCycle.status}, packet freshness ${context.recommendedCycle.packetFreshnessLabel}, ${context.recommendedCycle.packetReportCount} packet reports)`
        );
      }
      lines.push(...operationsSummaryLines(context.operationsSummary));
      break;
    }

    case "rtp_cycle": {
      const cycle = context.rtpCycle;
      const horizon =
        cycle.horizonStartYear && cycle.horizonEndYear ? `${cycle.horizonStartYear}–${cycle.horizonEndYear}` : null;
      lines.push(
        `RTP cycle: "${cycle.title}", status ${cycle.status}${horizon ? `, horizon ${horizon}` : ""}${cycle.geographyLabel ? `, geography ${cycle.geographyLabel}` : ""}${cycle.adoptionTargetDate ? `, adoption target ${day(cycle.adoptionTargetDate)}` : ""}`
      );
      if (cycle.summary) lines.push(`Cycle summary: ${cycle.summary}`);
      lines.push(
        `Cycle counts: ${context.counts.chapters} chapters (${context.counts.readyForReviewChapters} ready for review, ${context.counts.completeChapters} complete) · ${context.counts.linkedProjects} linked projects · ${context.counts.engagementCampaigns} engagement campaigns · ${context.counts.packetReports} packet reports`
      );
      lines.push(
        `Packet posture: ${context.packetSummary.linkedReportCount} linked reports · ${context.packetSummary.noPacketCount} without packets · ${context.packetSummary.refreshRecommendedCount} refresh recommended · ${context.packetSummary.unassessedCount ?? 0} unverified`
      );
      lines.push(...operationsSummaryLines(context.operationsSummary));
      break;
    }

    case "plan": {
      lines.push(
        `Plan: "${context.plan.title}", status ${context.plan.status}, type ${context.plan.planType}${context.plan.horizonYear ? `, horizon ${context.plan.horizonYear}` : ""}${context.plan.geographyLabel ? `, geography ${context.plan.geographyLabel}` : ""}`
      );
      if (context.plan.summary) lines.push(`Plan summary: ${context.plan.summary}`);
      if (context.project) lines.push(`Parent project: "${context.project.name}"`);
      lines.push(
        `Plan linkages: ${context.linkageCounts.scenarios} scenario sets · ${context.linkageCounts.engagementCampaigns} engagement campaigns · ${context.linkageCounts.reports} reports · ${context.linkageCounts.relatedProjects} related projects`
      );
      lines.push(...operationsSummaryLines(context.operationsSummary));
      break;
    }

    case "program": {
      lines.push(
        `Program: "${context.program.title}", status ${context.program.status}, type ${context.program.programType}, cycle ${context.program.cycleName}${context.program.sponsorAgency ? `, sponsor ${context.program.sponsorAgency}` : ""}`
      );
      if (context.program.summary) lines.push(`Program summary: ${context.program.summary}`);
      if (context.project) lines.push(`Parent project: "${context.project.name}"`);
      lines.push(...fundingSummaryLines(context, day));
      lines.push(
        `Program linkages: ${context.linkageCounts.plans} plans · ${context.linkageCounts.reports} reports · ${context.linkageCounts.engagementCampaigns} engagement campaigns`
      );
      lines.push(
        `Packet posture: ${context.packetSummary.linkedReportCount} linked reports · ${context.packetSummary.attentionCount} needing attention · ${context.packetSummary.refreshRecommendedCount} refresh recommended`
      );
      lines.push(...operationsSummaryLines(context.operationsSummary));
      break;
    }

    case "scenario_set": {
      lines.push(
        `Scenario set: "${context.scenarioSet.title}", status ${context.scenarioSet.status}${context.scenarioSet.planningQuestion ? `, planning question: ${context.scenarioSet.planningQuestion}` : ""}`
      );
      if (context.scenarioSet.summary) lines.push(`Scenario summary: ${context.scenarioSet.summary}`);
      if (context.project) lines.push(`Parent project: "${context.project.name}"`);
      lines.push(
        `Scenario structure: baseline ${context.baselineEntry ? `"${context.baselineEntry.label}"${context.baselineEntry.attachedRunId ? " (run attached)" : " (no run attached)"}` : "not defined"} · ${context.alternativeCount} alternatives · ${context.linkedReports.length} linked reports`
      );
      break;
    }

    case "model": {
      lines.push(
        `Model: "${context.model.title}", status ${context.model.status}, family ${context.model.modelFamily}${context.schemaPending ? " (schema pending: modeling tables not yet applied)" : ""}`
      );
      if (context.model.summary) lines.push(`Model summary: ${context.model.summary}`);
      if (context.scenarioEntryOptions.length) {
        lines.push(
          `Scenario entries available: ${context.scenarioEntryOptions
            .slice(0, 4)
            .map((entry) => `"${entry.label}" (${entry.entryType}, ${entry.assumptionCount} assumptions)`)
            .join(", ")}`
        );
      }
      if (context.recentModelRuns.length) {
        lines.push(
          `Recent model runs: ${context.recentModelRuns
            .slice(0, 3)
            .map((run) => `"${run.runTitle}" (${run.status})`)
            .join(", ")}`
        );
      }
      break;
    }

    case "report":
    case "rtp_packet_report": {
      lines.push(
        `Report: "${context.report.title}", status ${context.report.status}, type ${context.report.reportType}, ${context.enabledSections}/${context.sectionCount} sections enabled, ${context.artifactCount} artifacts${context.latestArtifact ? `, latest artifact ${context.latestArtifact.artifactKind} generated ${day(context.latestArtifact.generatedAt)}` : ", no artifact generated yet"}`
      );
      lines.push(`Packet check: ${context.report.packetFreshness?.label ?? "Unverified"}. ${context.report.packetFreshness?.detail ?? "Check the sources before release."}`);
      if (context.report.summary) lines.push(`Report summary: ${context.report.summary}`);
      if (context.project) lines.push(`Linked project: "${context.project.name}"`);
      if (context.rtpCycle) lines.push(`Linked RTP cycle: "${context.rtpCycle.title}" (status ${context.rtpCycle.status})`);
      if (context.runs.length) {
        lines.push(
          `Evidence runs: ${context.runs
            .slice(0, 3)
            .map((run) => `"${run.title}"${run.summaryText ? `: ${run.summaryText}` : ""}`)
            .join(" | ")}`
        );
      }
      break;
    }

    case "run": {
      lines.push(
        `Analysis run: "${context.run.title}" (created ${day(context.run.createdAt) ?? "unknown"})${context.run.queryText ? `, query: ${context.run.queryText}` : ""}`
      );
      const pair = context.baselineRun ? comparisonFacts(context.run, context.baselineRun) : null;
      if (pair) lines.push(pair.note);
      // The saved prose quotes the run's own crash figures, so it goes when they do.
      if (!pair?.crashesWithheld && context.run.summary) lines.push(`Run summary: ${context.run.summary}`);
      lines.push(`Run metrics: ${compactJson(pair?.current ?? printedMetrics(context.run.metrics), 900)}`);
      if (context.baselineRun) {
        lines.push(
          `Baseline run: "${context.baselineRun.title}"${baselineMetrics(pair, context.baselineRun, 900)}`
        );
      }
      break;
    }
  }

  return lines;
}

/** At most this many KB excerpts are folded into the system prompt. */
export const ASSISTANT_CHAT_MAX_KB_EXCERPTS = 5;

/** Render retrieved KB excerpts as cite-able, provenance-labeled prompt lines. */
export function renderKnowledgeBaseExcerptLines(excerpts: KnowledgeBaseExcerpt[]): string[] {
  return excerpts.slice(0, ASSISTANT_CHAT_MAX_KB_EXCERPTS).map((excerpt) => {
    const page = excerptPageLabel(excerpt.pageFrom, excerpt.pageTo);
    // An OCR'd excerpt tells the model it was machine-transcribed, so it does
    // not present a possibly-misread scanned figure to the planner as fact.
    const ocrNotice = excerpt.extractionSource === "ocr" ? ` [${KB_OCR_PROVENANCE_NOTICE}]` : "";
    return `- "${excerpt.documentTitle}"${page ? ` (${page})` : ""}: ${excerpt.snippet}${ocrNotice}`;
  });
}

/** Where the prompt's TODAY came from: the workspace's own calendar, the planner's browser, or UTC. */
export type AssistantTodaySource = WorkspaceTimeZoneSource | "browser";

/**
 * Today's date for the planner asking. The workspace's zone comes first when
 * it has one (a saved setting, or the single zone of its home country), then
 * the browser's reported zone when `Intl` accepts it, then the UTC date. The
 * UTC date runs a day ahead of the Americas every evening, which is how a
 * planner was told at 5 p.m. that a deadline due that day had passed.
 */
export function assistantToday(
  now: Date,
  requestedTimeZone?: string | null,
  workspace?: WorkspaceCalendar | null
): { today: string; timeZone: string | null; timeZoneSource: AssistantTodaySource } {
  if (workspace && workspace.source !== "utc_fallback") {
    const workspaceZone = validTimeZone(workspace.timeZone);
    if (workspaceZone) {
      return { today: todayIn(workspaceZone, now), timeZone: workspaceZone, timeZoneSource: workspace.source };
    }
  }
  const timeZone = validTimeZone(requestedTimeZone);
  return timeZone
    ? { today: todayIn(timeZone, now), timeZone, timeZoneSource: "browser" }
    : { today: todayIn(UTC_TIME_ZONE, now), timeZone: null, timeZoneSource: "utc_fallback" };
}

/**
 * The line that tells the model what day it is. Without it the model dates
 * itself from training and called a funding call that closed eleven days
 * earlier "still open for about three more weeks" (live test, 2026-10-11).
 * A deadline dated today stays open: most records carry a date, not a close
 * time.
 */
export function assistantTodayLine(
  today: string,
  timeZone: string | null = null,
  source: AssistantTodaySource = timeZone ? "browser" : "utc_fallback"
): string {
  const sameDay = "A deadline dated today is still open unless its recorded close time has passed.";
  if (timeZone) {
    const whose = source === "workspace_setting" || source === "home_country" ? "the workspace's time zone" : "the planner's time zone";
    return `TODAY: ${today} (calendar date in ${timeZone}, ${whose}). Compare every date you report with today: a deadline, close date or due date before today has passed, so say it has passed and never call it upcoming. ${sameDay}`;
  }
  return `TODAY: ${today} (UTC calendar date). The planner's time zone is not known. Compare every date you report with today: a deadline, close date or due date before today has passed, so say it has passed and never call it upcoming, except that one dated the day before today may still be open where the planner is, so say it may have passed. ${sameDay}`;
}

export function buildAssistantChatSystemPrompt(
  context: AssistantContext,
  options: {
    today: string;
    timeZone?: string | null;
    timeZoneSource?: AssistantTodaySource;
    maxContextChars?: number;
    knowledgeBaseExcerpts?: KnowledgeBaseExcerpt[];
  }
): string {
  const maxContextChars = options.maxContextChars ?? ASSISTANT_CHAT_CONTEXT_MAX_CHARS;
  const lines = buildAssistantChatContextLines(context, { timeZone: options.timeZone ?? null });

  const kept: string[] = [];
  let used = 0;
  let truncated = false;

  for (const line of lines) {
    const cost = line.length + 1;
    if (used + cost > maxContextChars) {
      truncated = true;
      break;
    }
    kept.push(line);
    used += cost;
  }

  if (truncated) {
    kept.push(ASSISTANT_CHAT_CONTEXT_TRUNCATION_MARKER);
  }

  const sections = [
    ASSISTANT_CHAT_INSTRUCTIONS,
    assistantTodayLine(options.today, options.timeZone ?? null, options.timeZoneSource),
    "",
    "WORKSPACE CONTEXT (RLS-scoped, current surface):",
    ...kept.map((line) => `- ${line}`),
  ];

  const kbLines = renderKnowledgeBaseExcerptLines(options.knowledgeBaseExcerpts ?? []);
  if (kbLines.length > 0) {
    sections.push(
      "",
      "KNOWLEDGE BASE EXCERPTS (uploaded documents, keyword-matched, cite by title/page; not independently verified):",
      ...kbLines
    );
  }

  return sections.join("\n");
}
