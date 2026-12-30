import { analysisRunHref } from "@/lib/analysis/run-link";
import { REQUEST_AMOUNT_NOT_KNOWN, requestAmount } from "@/lib/grants/award-currency";
import { submittalAwardTitle } from "@/lib/projects/submittal-award";
import { runCitationOf } from "@/lib/stage-gates/summary";
import {
  withdrawnLabel,
  recordCodeLabel,
  toneForDecision,
  toneForDeliverableStatus,
  toneForInvoiceStatus,
  toneForMilestoneStatus,
  toneForRiskSeverity,
  toneForSubmittalStatus,
} from "./_helpers";
import type {
  BillingInvoice,
  DecisionRow,
  DeliverableRow,
  IssueRow,
  MeetingRow,
  MilestoneRow,
  RecentRun,
  RiskRow,
  SubmittalRow,
  TimelineItem,
} from "./_types";

/** "CA$300.00 net", or why the amount is not shown. */
function requestNet(item: BillingInvoice): string {
  const net = requestAmount(item, item.fundingAward);
  return net ? `${net} net` : REQUEST_AMOUNT_NOT_KNOWN;
}

type StageGateDecisionRow = {
  id: string;
  gate_id: string;
  decision: string;
  rationale: string | null;
  decided_at: string | null;
  run_id?: string | null;
  model_run_id?: string | null;
  county_run_id?: string | null;
};

type CitedModelRunItem = {
  id: string;
  run_title: string;
  status: string;
  created_at?: string | null;
};

type CitedCountyRunItem = {
  id: string;
  run_name: string | null;
  stage: string | null;
  updated_at?: string | null;
};

/**
 * The timeline's own window on each lane. The lanes are read in full now, and
 * the timeline keeps looking at the rows it always did: the first 8 dated rows
 * and the 6 most recently changed of everything else.
 */
const DATED_LANE_WINDOW = 8;
const LANE_WINDOW = 6;
export const TIMELINE_LIMIT = 12;

/**
 * Assembles the project activity timeline from every record lane, newest
 * first, capped. Extracted from the page (which sits at the max-lines cap) —
 * pure presentation shaping, no I/O.
 */
export function buildProjectTimelineItems({
  milestones,
  submittals,
  projectInvoices,
  deliverables,
  risks,
  issues,
  decisions,
  meetings,
  recentRuns,
  citedModelRuns,
  citedCountyRuns,
  recentGateDecisions,
  gates,
  limit = TIMELINE_LIMIT,
}: {
  milestones: MilestoneRow[];
  submittals: SubmittalRow[];
  projectInvoices: BillingInvoice[];
  deliverables: DeliverableRow[] | null;
  risks: RiskRow[] | null;
  issues: IssueRow[] | null;
  decisions: DecisionRow[] | null;
  meetings: MeetingRow[] | null;
  recentRuns: RecentRun[] | null;
  citedModelRuns: CitedModelRunItem[];
  citedCountyRuns: CitedCountyRunItem[];
  recentGateDecisions: StageGateDecisionRow[] | null;
  /** The review process's gates, for their names. */
  gates?: ReadonlyArray<{ gateId: string; name: string }> | null;
  limit?: number;
}): TimelineItem[] {
  return [
    ...milestones.slice(0, DATED_LANE_WINDOW).map((item) => ({
      id: `milestone-${item.id}`,
      type: "milestone",
      title: item.title,
      description: [item.summary || item.notes || "Milestone added to project.", item.funding_award_id ? `Award ${submittalAwardTitle(item)}` : null].filter(Boolean).join(" · "),
      at: item.actual_date || item.target_date || item.created_at,
      badge: `Milestone · ${item.withdrawn ? withdrawnLabel(item.withdrawn) : recordCodeLabel(item.status)}`,
      tone: item.withdrawn ? "neutral" : toneForMilestoneStatus(item.status),
    })),
    ...submittals.slice(0, DATED_LANE_WINDOW).map((item) => ({
      id: `submittal-${item.id}`,
      type: "submittal",
      title: item.title,
      description:
        item.notes ||
        `${recordCodeLabel(item.submittal_type)}${item.agency_label ? ` · ${item.agency_label}` : ""}${item.funding_award_id ? ` · Award ${submittalAwardTitle(item)}` : ""}`,
      at: item.submitted_at || item.due_date || item.created_at,
      dayOnly: Boolean(item.submitted_at),
      badge: `Submittal · ${item.withdrawn ? withdrawnLabel(item.withdrawn) : recordCodeLabel(item.status)}`,
      tone: item.withdrawn ? "neutral" : toneForSubmittalStatus(item.status),
    })),
    ...projectInvoices.slice(0, LANE_WINDOW).map((item) => ({
      id: `invoice-${item.id}`,
      type: "invoice",
      title: item.invoice_number,
      description: `${requestNet(item)}${item.submitted_to ? ` · ${item.submitted_to}` : ""}`,
      at: item.invoice_date || item.created_at,
      badge: `Invoice · ${recordCodeLabel(item.status)}`,
      tone: toneForInvoiceStatus(item.status),
    })),
    ...(deliverables ?? []).slice(0, LANE_WINDOW).map((item) => ({
      id: `deliverable-${item.id}`,
      type: "deliverable",
      title: item.title,
      description: item.summary || "Deliverable added to project.",
      at: item.created_at,
      badge: `Deliverable · ${recordCodeLabel(item.status)}`,
      tone: toneForDeliverableStatus(item.status),
    })),
    ...(risks ?? []).slice(0, LANE_WINDOW).map((item) => ({
      id: `risk-${item.id}`,
      type: "risk",
      title: item.title,
      description: item.description || "Risk recorded for this project.",
      at: item.created_at,
      badge: `Risk · ${recordCodeLabel(item.severity)}`,
      tone: toneForRiskSeverity(item.severity),
    })),
    ...(issues ?? []).slice(0, LANE_WINDOW).map((item) => ({
      id: `issue-${item.id}`,
      type: "issue",
      title: item.title,
      description: item.description || "Issue logged for this project.",
      at: item.created_at,
      badge: `Issue · ${recordCodeLabel(item.status)}`,
      tone: toneForRiskSeverity(item.severity),
    })),
    ...(decisions ?? []).slice(0, LANE_WINDOW).map((item) => ({
      id: `decision-${item.id}`,
      type: "decision",
      title: item.title,
      description: item.rationale,
      at: item.decided_at || item.created_at,
      dayOnly: Boolean(item.decided_at),
      badge: `Decision · ${recordCodeLabel(item.status)}`,
      tone: toneForDecision(item.status),
    })),
    ...(meetings ?? []).slice(0, LANE_WINDOW).map((item) => ({
      id: `meeting-${item.id}`,
      type: "meeting",
      title: item.title,
      description: item.notes || item.attendees_summary || "Meeting logged for this project.",
      at: item.meeting_at || item.created_at,
      badge: "Meeting",
      tone: "info" as const,
    })),
    ...(recentRuns ?? []).map((item) => ({
      id: `run-${item.id}`,
      type: "run",
      title: item.title,
      description: item.summary_text || "Analysis run created.",
      runHref: analysisRunHref(item.id),
      notMeasured: item.not_measured,
      at: item.created_at,
      badge: "Analysis run",
      tone: "success" as const,
    })),
    ...citedModelRuns.map((item) => ({
      id: `cited-model-run-${item.id}`,
      type: "run",
      title: item.run_title,
      description: "Model run cited by a project report. Screening-grade.",
      at: item.created_at ?? null,
      badge: `Cited model run · ${recordCodeLabel(item.status)}`,
      tone: "info" as const,
    })),
    ...citedCountyRuns.map((item) => ({
      id: `cited-county-run-${item.id}`,
      type: "run",
      title: item.run_name ?? "County run",
      description: "County validation run cited by a project report.",
      at: item.updated_at ?? null,
      badge: `Cited county run · ${recordCodeLabel(item.stage ?? "unknown")}`,
      tone: "info" as const,
    })),
    ...(recentGateDecisions ?? []).map((item) => ({
      id: `gate-${item.id}`,
      type: "gate",
      // The gate's name from the review process, never its stored id.
      title: gates?.find((gate) => gate.gateId === item.gate_id)?.name ?? "Gate decision",
      description: item.rationale ?? "",
      citedRun: runCitationOf(item),
      at: item.decided_at,
      badge: `Stage gate · ${item.decision}`,
      tone: toneForDecision(item.decision),
    })),
  ]
    .sort((a, b) => {
      const aTime = a.at ? new Date(a.at).getTime() : 0;
      const bTime = b.at ? new Date(b.at).getTime() : 0;
      return bTime - aTime;
    })
    .slice(0, limit);
}
