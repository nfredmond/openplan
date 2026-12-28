import {
  FUNDING_OPPORTUNITY_DECISION_OPTIONS,
  type FundingOpportunityStatus,
  type FundingOpportunityDecision,
} from "@/lib/programs/catalog";
import { isFundingDecisionOutstanding } from "@/lib/operations/funding-decision-status";
import {
  type ProjectGrantModelingEvidence,
  compareProjectGrantModelingEvidenceForQueue,
  describeProjectGrantModelingReadiness,
} from "@/lib/grants/modeling-evidence";
import type { buildProjectFundingStackSummary } from "@/lib/projects/funding";
import { buildInvoiceTriageHref } from "@/lib/invoicing/triage-links";
import { formatMoney } from "@/lib/money/format";
import { isAwardedFundingOpportunity, isFundingWindowClosingSoon } from "@/lib/operations/funding-decision-status";
import { UTC_TIME_ZONE, formatRecordedMoment } from "@/lib/time/workspace-calendar";
import { isDeadlinePast, validTimeZone } from "@/lib/work/deadlines";

export type GrantsPageSearchParams = Promise<{
  status?: string;
  decision?: string;
  kind?: string;
  projectId?: string;
  focusProjectId?: string;
  focusOpportunityId?: string;
  focusInvoiceId?: string;
  relinkedInvoiceId?: string;
  /** Which part of the page is open: opportunities, funding gaps or awards. */
  tab?: string;
}>;

export type FundingOpportunityRow = {
  awardRecorded?: boolean;
  has_source_backed_issuance?: boolean;
  id: string;
  workspace_id: string;
  program_id: string | null;
  project_id: string | null;
  title: string;
  opportunity_status: FundingOpportunityStatus;
  decision_state: FundingOpportunityDecision;
  agency_name: string | null;
  owner_label: string | null;
  cadence_label: string | null;
  expected_award_amount: number | string | null;
  opens_at: string | null;
  closes_at: string | null;
  decision_due_at: string | null;
  fit_notes: string | null;
  readiness_notes: string | null;
  decision_rationale: string | null;
  decided_at: string | null;
  summary: string | null;
  /** Pursuit fields (migration 20260727000015); absent on older deployments = grant. */
  pursuit_kind?: string | null;
  solicitation_number?: string | null;
  updated_at: string;
  created_at: string;
  programs:
    | {
        id: string;
        title: string;
        funding_classification: string | null;
      }
    | Array<{
        id: string;
        title: string;
        funding_classification: string | null;
      }>
    | null;
  projects:
    | {
        id: string;
        name: string;
      }
    | Array<{
        id: string;
        name: string;
      }>
    | null;
};

export type ProjectOption = {
  id: string;
  name: string;
};

export type ProgramOption = {
  id: string;
  title: string;
};

export type FundingAwardRow = import("@/lib/grants/award-handoff").ComparableAward & {
  current_handoff_revision_id?: string | null; latest_handoff_revision_id?: string | null; currency_code?: string | null; has_source_backed_issuance?: boolean;
  id: string;
  funding_opportunity_id: string | null;
  project_id: string | null;
  program_id: string | null;
  title: string;
  awarded_amount: number | string | null;
  match_amount: number | string | null;
  obligation_due_at: string | null;
  obligated_on?: string | null;
  spending_status: string | null;
  closure_basis?: string | null;
  closed_at?: string | null;
  closure_note?: string | null;
  closure_released_amount?: number | string | null;
  reopened_at?: string | null;
  risk_flag: string | null;
  notes: string | null;
  updated_at: string;
  created_at: string;
  funding_opportunities:
    | {
        id: string;
        title: string;
      }
    | Array<{
        id: string;
        title: string;
      }>
    | null;
  programs:
    | {
        id: string;
        title: string;
      }
    | Array<{
        id: string;
        title: string;
      }>
    | null;
  projects:
    | {
        id: string;
        name: string;
      }
    | Array<{
        id: string;
        name: string;
      }>
    | null;
};

export type BillingInvoiceRow = import("@/lib/grants/award-handoff").ManagedInvoice & {
  id: string;
  project_id: string | null;
  funding_award_id: string | null;
  invoice_number: string | null;
  over_ceiling_note?: string | null;
  status: string;
  due_date: string | null;
  amount: number | string | null;
  retention_percent: number | string | null;
  retention_amount: number | string | null;
  net_amount: number | string | null;
};

export type ProjectFundingProfileRow = {
  project_id: string;
  funding_need_amount: number | string | null;
  local_match_need_amount: number | string | null;
  notes?: string | null;
};

export type ProjectGrantModelingReportRow = {
  id: string;
  project_id: string;
  title: string;
  updated_at: string;
  generated_at: string | null;
  latest_artifact_kind: string | null;
};

export type ReportArtifactRow = {
  report_id: string;
  generated_at: string;
  metadata_json: Record<string, unknown> | null;
};

export type StatusFilter = "all" | FundingOpportunityStatus;
export type DecisionFilter = "all" | FundingOpportunityDecision;
export type KindFilter = "all" | "grant" | "proposal";

export const STATUS_FILTERS: StatusFilter[] = [
  "all",
  "open",
  "upcoming",
  "awarded",
  "closed",
  "archived",
];
export const DECISION_FILTERS: DecisionFilter[] = ["all", ...FUNDING_OPPORTUNITY_DECISION_OPTIONS.map((option) => option.value)];
export const KIND_FILTERS: KindFilter[] = ["all", "grant", "proposal"];

/** Per-kind display copy: what the pursuit is, as an operator names it. */
export const PURSUIT_KIND_LABELS: Record<"grant" | "proposal", string> = {
  grant: "Grant application",
  proposal: "Proposal",
};

/** A row's pursuit kind; rows predating migration 20260727000015 are grants. */
export function resolveOpportunityPursuitKind(
  opportunity: Pick<FundingOpportunityRow, "pursuit_kind">
): "grant" | "proposal" {
  return opportunity.pursuit_kind === "proposal" ? "proposal" : "grant";
}

export function normalizeJoinedRecord<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) {
    return value[0] ?? null;
  }
  return value ?? null;
}

export function normalizeStatusFilter(value: string | undefined): StatusFilter {
  return STATUS_FILTERS.includes(value as StatusFilter) ? (value as StatusFilter) : "all";
}

export function normalizeDecisionFilter(value: string | undefined): DecisionFilter {
  return DECISION_FILTERS.includes(value as DecisionFilter) ? (value as DecisionFilter) : "all";
}

export function normalizeKindFilter(value: string | undefined): KindFilter {
  return KIND_FILTERS.includes(value as KindFilter) ? (value as KindFilter) : "all";
}

export function normalizeFocusedProjectId(value: string | undefined): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

export function normalizeFocusedOpportunityId(value: string | undefined): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

export function normalizeFocusedInvoiceId(value: string | undefined): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

export function normalizeRelinkedInvoiceId(value: string | undefined): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

export function buildGrantsFilterHref(filters: {
  status: StatusFilter;
  decision: DecisionFilter;
  kind?: KindFilter;
}) {
  const params = new URLSearchParams();
  if (filters.status !== "all") {
    params.set("status", filters.status);
  }
  if (filters.decision !== "all") {
    params.set("decision", filters.decision);
  }
  if (filters.kind && filters.kind !== "all") {
    params.set("kind", filters.kind);
  }

  const query = params.toString();
  return query ? `/grants?${query}` : "/grants";
}

export function formatFilterLabel(value: StatusFilter | DecisionFilter) {
  if (value === "all") return "All";
  return FUNDING_OPPORTUNITY_DECISION_OPTIONS.find((option) => option.value === value)?.label ?? titleize(value);
}

export type GrantsModelingTriageProject = {
  project: ProjectOption;
  opportunityCount: number;
  leadOpportunityId: string;
  modelingEvidence: ProjectGrantModelingEvidence | null;
  modelingReadiness: ReturnType<typeof describeProjectGrantModelingReadiness>;
};

export function compareGrantModelingTriageProjects(
  left: GrantsModelingTriageProject,
  right: GrantsModelingTriageProject
) {
  const modelingDifference = compareProjectGrantModelingEvidenceForQueue(
    left.modelingEvidence,
    right.modelingEvidence,
    {
      left: !left.modelingEvidence && left.modelingReadiness?.key === "unassessed",
      right: !right.modelingEvidence && right.modelingReadiness?.key === "unassessed",
    }
  );
  if (modelingDifference !== 0) {
    return modelingDifference;
  }

  if (left.opportunityCount !== right.opportunityCount) {
    return right.opportunityCount - left.opportunityCount;
  }

  return left.project.name.localeCompare(right.project.name);
}

export function compareFundingOpportunitiesForGrantsQueue(
  left: FundingOpportunityRow & { project: ProjectOption | null },
  right: FundingOpportunityRow & { project: ProjectOption | null },
  modelingEvidenceByProjectId: Map<string, ProjectGrantModelingEvidence>,
  unavailableProjects: ReadonlySet<string>
) {
  const priorityDifference = getOpportunityPriority(left) - getOpportunityPriority(right);
  if (priorityDifference !== 0) {
    return priorityDifference;
  }

  const leftModelingEvidence = left.project?.id
    ? modelingEvidenceByProjectId.get(left.project.id) ?? null
    : null;
  const rightModelingEvidence = right.project?.id
    ? modelingEvidenceByProjectId.get(right.project.id) ?? null
    : null;
  const modelingDifference = compareProjectGrantModelingEvidenceForQueue(
    leftModelingEvidence,
    rightModelingEvidence,
    {
      left: Boolean(left.project && unavailableProjects.has(left.project.id)),
      right: Boolean(right.project && unavailableProjects.has(right.project.id)),
    }
  );
  if (modelingDifference !== 0) {
    return modelingDifference;
  }

  return new Date(right.updated_at).getTime() - new Date(left.updated_at).getTime();
}

export function buildFocusedOpportunityCardHref(opportunityId: string | null | undefined) {
  if (!opportunityId) {
    return "/grants";
  }

  const params = new URLSearchParams({ focusOpportunityId: opportunityId });
  return `/grants?${params.toString()}#funding-opportunity-${opportunityId}`;
}

export function formatCurrency(value: number | string | null | undefined) {
  if (value === null || value === undefined || value === "" || !Number.isFinite(Number(value))) return "Unassessed";
  return formatMoney(value, { precision: "cents", absent:"Unassessed" });
}

export function titleize(value: string | null | undefined): string {
  if (!value) return "Unknown";
  return value
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

export function toneForInvoiceStatus(
  status: string
): "info" | "success" | "warning" | "danger" | "neutral" {
  if (status === "paid") return "success";
  if (status === "submitted" || status === "approved_for_payment") return "info";
  if (status === "internal_review") return "warning";
  if (status === "rejected") return "danger";
  return "neutral";
}

/** Unsettled and past its due date, by the shared {@link isDeadlinePast} rule. */
export function isInvoiceOverdue(
  status: string,
  dueDate: string | null | undefined,
  now: Date = new Date()
): boolean {
  if (status === "paid" || status === "rejected") {
    return false;
  }

  return isDeadlinePast(dueDate, now);
}

export function formatInvoiceQueueReason(reason: string) {
  return reason.replace(/^Exact award relink is ready now:\s*/i, "");
}

export function formatDateTime(value: string | null | undefined) {
  if (!value) return "Not set";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString("en-US");
}

/**
 * Deadline-aware variant of formatDateTime. Records created from grants.gov
 * synopses carry synthetic sentinel times (00:00:00Z opens, 23:59:59Z closes)
 * because the API publishes dates only — rendering those as precise local
 * timestamps would fabricate a deadline time. Sentinels render date-only,
 * with closes flagged to check the NOFO.
 *
 * A time a planner entered is shown on the workspace's clock with the zone
 * named: "March 4, 2027 at 17:00 (America/Chicago)". Printed on the server's
 * own clock with no zone, a 5:00 PM deadline read as 3:00 PM on one machine
 * and 11:00 PM on a UTC host, which is after the real deadline. A caller with
 * no workspace zone gets UTC, said out loud.
 *
 * A pursue-or-skip decision date ("decision") is always one a planner entered,
 * so it has no sentinel and always carries its time and zone. Shown as a day
 * alone, 6:00 PM on January 20 in Chicago read "Jan 21" in a workspace with
 * no saved zone, with nothing to say the day was a UTC one.
 */
export function formatDeadline(
  value: string | null | undefined,
  kind: "opens" | "closes" | "decision",
  timeZone: string = UTC_TIME_ZONE
) {
  if (!value) return "Not set";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  const isSentinel =
    kind === "decision"
      ? false
      : kind === "opens"
        ? parsed.getUTCHours() === 0 && parsed.getUTCMinutes() === 0 && parsed.getUTCSeconds() === 0
        : parsed.getUTCHours() === 23 && parsed.getUTCMinutes() === 59 && parsed.getUTCSeconds() === 59;
  if (!isSentinel) return formatRecordedMoment(value, validTimeZone(timeZone) ?? UTC_TIME_ZONE) ?? value;
  const dateOnly = parsed.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
  return kind === "closes" ? `${dateOnly} (deadline time per NOFO)` : dateOnly;
}

/** The badge, the count and the list order all ask this one question. */
export function isOpportunityClosingSoon(
  opportunity: Pick<FundingOpportunityRow, "opportunity_status" | "decision_state" | "closes_at" | "has_source_backed_issuance" | "awardRecorded">,
  now: Date = new Date()
) {
  return isFundingWindowClosingSoon(
    {
      opportunityStatus: opportunity.opportunity_status,
      decisionState: opportunity.decision_state,
      closesAt: opportunity.closes_at,
      awardRecorded: opportunity.awardRecorded,
      has_source_backed_issuance: opportunity.has_source_backed_issuance,
    },
    now
  );
}

export function isDecisionSoon(value: string | null | undefined) {
  if (!value) return false;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return false;
  const now = Date.now();
  const diffMs = parsed.getTime() - now;
  return diffMs >= 0 && diffMs <= 14 * 24 * 60 * 60 * 1000;
}

/**
 * Whether a grant's decision date is soon or past, by the rule My Work and the
 * dashboard list it by. Null once the decision is recorded.
 */
export function opportunityDecisionTiming(
  opportunity: Pick<FundingOpportunityRow, "opportunity_status" | "decision_state" | "decision_due_at" | "awardRecorded" | "has_source_backed_issuance">
): "soon" | "overdue" | null {
  const outstanding = isFundingDecisionOutstanding({
    awardRecorded: opportunity.awardRecorded,
    has_source_backed_issuance: opportunity.has_source_backed_issuance,
    opportunityStatus: opportunity.opportunity_status,
    decisionState: opportunity.decision_state,
  });
  if (!outstanding) return null;
  if (isDeadlinePast(opportunity.decision_due_at, new Date())) return "overdue";
  return isDecisionSoon(opportunity.decision_due_at) ? "soon" : null;
}

export function getOpportunityPriority(opportunity: {
  awardRecorded?: boolean;
  has_source_backed_issuance?: boolean;
  opportunity_status: FundingOpportunityStatus;
  decision_state: FundingOpportunityDecision;
  closes_at: string | null;
  decision_due_at: string | null;
}) {
  if (opportunity.awardRecorded || opportunity.has_source_backed_issuance) return 5;
  const timing = opportunityDecisionTiming(opportunity);
  if (timing === "overdue") return -1;
  if (isOpportunityClosingSoon(opportunity)) return 0;
  if (opportunity.opportunity_status === "open" && opportunity.decision_state === "pursue") return 1;
  if (timing === "soon") return 2;
  // Before the status: an awarded call's status may still say open or upcoming.
  if (
    isAwardedFundingOpportunity({
      opportunityStatus: opportunity.opportunity_status,
      decisionState: opportunity.decision_state,
      has_source_backed_issuance: opportunity.has_source_backed_issuance,
    })
  ) return 5;
  if (opportunity.opportunity_status === "open") return 3;
  if (opportunity.opportunity_status === "upcoming") return 4;
  return 6;
}

export function getReimbursementPriority(
  status: ReturnType<typeof buildProjectFundingStackSummary>["reimbursementStatus"]
) {
  switch (status) {
    case "not_started":
      return 0;
    case "drafting":
      return 1;
    case "in_review":
      return 2;
    case "partially_paid":
      return 3;
    case "paid":
      return 4;
    default:
      return 5;
  }
}

export function getReimbursementActionLabel(
  status: ReturnType<typeof buildProjectFundingStackSummary>["reimbursementStatus"]
) {
  switch (status) {
    case "not_started":
      return "Start reimbursement packet";
    case "drafting":
      return "Advance draft reimbursement";
    case "in_review":
      return "Review in-flight reimbursement";
    case "partially_paid":
      return "Review remaining reimbursement";
    case "paid":
      return "Review paid billing record";
    default:
      return "Open billing register";
  }
}

export function resolveProjectExactBillingTriageTarget(invoices: BillingInvoiceRow[]) {
  const actionableInvoices = invoices.filter(
    (invoice) =>
      Boolean(invoice.funding_award_id) && invoice.status !== "paid" && invoice.status !== "rejected"
  );

  if (actionableInvoices.length !== 1) {
    return null;
  }

  return actionableInvoices[0] ?? null;
}

export function buildFocusedGrantsFundingNeedHref(projectId: string | null | undefined) {
  if (!projectId) {
    return "/grants#grants-funding-need-editor";
  }

  const params = new URLSearchParams({ focusProjectId: projectId });
  return `/grants?${params.toString()}#grants-funding-need-editor`;
}

export function buildFocusedGrantsGapResolutionHref(projectId: string | null | undefined) {
  if (!projectId) {
    return "/grants#grants-gap-resolution-lane";
  }

  const params = new URLSearchParams({ focusProjectId: projectId });
  return `/grants?${params.toString()}#grants-gap-resolution-lane`;
}

export function buildFocusedGrantsOpportunityCreationHref(projectId: string | null | undefined) {
  if (!projectId) {
    return "/grants#grants-opportunity-creator";
  }

  const params = new URLSearchParams({ focusProjectId: projectId });
  return `/grants?${params.toString()}#grants-opportunity-creator`;
}

export function buildFocusedGrantsReimbursementHref(projectId: string | null | undefined) {
  if (!projectId) {
    return "/grants#grants-awards-reimbursement";
  }

  const params = new URLSearchParams({ focusProjectId: projectId });
  return `/grants?${params.toString()}#grants-reimbursement-composer`;
}

export function buildFocusedGrantsOpportunityHref(opportunityId: string | null | undefined) {
  if (!opportunityId) {
    return "/grants";
  }

  const params = new URLSearchParams({ focusOpportunityId: opportunityId });
  return `/grants?${params.toString()}#funding-opportunity-${opportunityId}`;
}

export function buildFocusedGrantsAwardConversionHref(opportunityId: string | null | undefined) {
  if (!opportunityId) {
    return "/grants#grants-award-conversion-lane";
  }

  const params = new URLSearchParams({ focusOpportunityId: opportunityId });
  return `/grants?${params.toString()}#grants-award-conversion-composer`;
}

/**
 * Where to record the award for a call decided as awarded: the award form, or,
 * with no linked project, the opportunity's row in the Awards tab, which offers
 * the project link first.
 */
export function buildRecordAwardHref(opportunityId: string, projectId: string | null) {
  if (projectId) return buildFocusedGrantsAwardConversionHref(opportunityId);
  const params = new URLSearchParams({ tab: "awards", focusOpportunityId: opportunityId });
  return `/grants?${params.toString()}#award-opportunity-${opportunityId}`;
}

export function resolveGrantsQueueHref(
  item: {
    key: string;
    href: string;
    targetProjectId?: string | null;
    targetOpportunityId?: string | null;
    targetInvoiceId?: string | null;
  },
  workspaceId: string,
  exactBillingTriageInvoiceByProjectId: Map<string, BillingInvoiceRow>,
  invoiceById: Map<string, BillingInvoiceRow>
) {
  if (
    item.key === "relink-project-invoice-awards" &&
    item.targetProjectId &&
    item.targetInvoiceId
  ) {
    const targetInvoice = invoiceById.get(item.targetInvoiceId) ?? null;
    if (targetInvoice) {
      return buildInvoiceTriageHref({
        workspaceId,
        invoiceId: targetInvoice.id,
        linkage: "unlinked",
        overdue: isInvoiceOverdue(targetInvoice.status, targetInvoice.due_date) ? "overdue" : "all",
        projectId: item.targetProjectId,
      });
    }
  }

  if (item.key === "advance-project-reimbursement-invoicing" && item.targetProjectId) {
    const targetInvoice = exactBillingTriageInvoiceByProjectId.get(item.targetProjectId) ?? null;
    if (targetInvoice) {
      return buildInvoiceTriageHref({
        workspaceId,
        invoiceId: targetInvoice.id,
        linkage: "linked",
        overdue: isInvoiceOverdue(targetInvoice.status, targetInvoice.due_date) ? "overdue" : "all",
        projectId: item.targetProjectId,
      });
    }
  }

  if (item.key === "anchor-project-funding-needs") {
    return buildFocusedGrantsFundingNeedHref(item.targetProjectId);
  }

  if (item.key === "close-project-funding-gaps") {
    return buildFocusedGrantsGapResolutionHref(item.targetProjectId);
  }

  if (item.key === "source-project-funding-opportunities") {
    return buildFocusedGrantsOpportunityCreationHref(item.targetProjectId);
  }

  if (item.key === "funding-windows-closing" || item.key === "advance-project-funding-decisions") {
    return buildFocusedGrantsOpportunityHref(item.targetOpportunityId);
  }

  if (item.key === "start-project-reimbursement-packets") {
    return buildFocusedGrantsReimbursementHref(item.targetProjectId);
  }

  if (item.key === "record-awarded-funding") {
    return buildFocusedGrantsAwardConversionHref(item.targetOpportunityId);
  }

  return item.href;
}
