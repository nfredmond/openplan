import type { ProjectRtpPosture } from "@/lib/projects/rtp-posture-writeback";
import type { RtpEvidenceRunDisclosure, RtpModelingEvidence } from "@/lib/rtp/modeling-evidence";
import type { ModelingClaimStatus } from "@/lib/models/evidence-backbone";
import type { RunCitation } from "@/lib/stage-gates/summary";

export type AvailableModelRun = {
  id: string;
  title: string;
  engineKey: string;
  /** Run status + strongest recorded claim tier — disclosed beside every citation offer. */
  status: string | null;
  claimStatus: ModelingClaimStatus | null;
  claimReadFailed: boolean;
};

export type ProjectRow = {
  id: string;
  workspace_id: string;
  name: string;
  summary: string | null;
  status: string;
  plan_type: string;
  delivery_phase: string;
  estimated_cost_amount: number | string | null;
  estimated_cost_currency: string | null;
  estimated_cost_basis_year: number | null;
  estimated_cost_source_document_id: string | null;
  estimated_cost_recorded_at: string | null;
  created_at: string;
  updated_at: string;
  rtp_posture: ProjectRtpPosture | null;
  rtp_posture_updated_at: string | null;
  /** Selected raw JSON; null is legacy context. Validate before interpreting. */
  jurisdiction_context: unknown;
  /** Backdrop marker position — the project SITE. Null until a planner places the project. */
  latitude: number | null;
  longitude: number | null;
  /**
   * The AREA this project studies (20260728000009), which is a different fact
   * from the marker above and is the one downstream modules inherit.
   */
  place_source: string | null;
  place_kind: string | null;
  place_ref: string | null;
  place_label: string | null;
  place_country_code: string | null;
  place_subdivision_code: string | null;
  place_min_lon: number | null;
  place_min_lat: number | null;
  place_max_lon: number | null;
  place_max_lat: number | null;
  place_geometry_geojson: unknown;
  place_set_at: string | null;
};

export type ProjectReportRow = {
  id: string;
  title: string;
  summary: string | null;
  report_type: string;
  status: string;
  updated_at: string;
  generated_at: string | null;
  latest_artifact_kind: string | null;
};

export type TimelineItem = {
  id: string;
  type: string;
  title: string;
  description: string;
  /** Where the whole run is, when the description is a short form of its summary. */
  runHref?: string;
  /** The run a gate decision cites. */
  citedRun?: RunCitation | null;
  /** The figures the run did not measure, in words. */
  notMeasured?: string | null;
  at: string | null;
  /** The moment stands for a day somebody named, so its time of day is not shown. */
  dayOnly?: boolean;
  badge: string;
  tone: "info" | "success" | "warning" | "danger" | "neutral";
};

export type LinkedDatasetItem = {
  datasetId: string;
  name: string;
  status: string;
  relationshipType: string;
  connectorLabel: string | null;
  vintageLabel: string | null;
  lastRefreshedAt: string | null;
};

export type ProjectRtpLinkRow = {
  id: string;
  rtp_cycle_id: string;
  portfolio_role: string;
  priority_rationale: string | null;
  priority_scores: Record<string, number> | null;
  evidence_model_run_id: string | null;
  created_at: string;
  horizon_band_id: string | null;
  /** NUMERIC arrives as a string from PostgREST. Null means unpriced, never 0. */
  estimated_cost: number | string | null;
  cost_basis_year: number | null;
};

export type RtpCycleRow = {
  id: string;
  title: string;
  status: string;
  geography_label: string | null;
  horizon_start_year: number | null;
  horizon_end_year: number | null;
};

/**
 * THE TWO OWNER LANES, on every record type that has them.
 *
 * `owner_label` is free text — a consultant, a partner agency, a name with no
 * account. `assignee_user_id` is an accountable teammate in this workspace
 * (20260811000006). Both render, side by side; neither is ever shown as the
 * other, and an assignee id that no longer resolves to a member renders the
 * explicit departed sentence rather than a stale name or a blank.
 *
 * Optional, not `| null`, on purpose: a deployment that has not applied
 * 20260811000006 yet returns rows without the key at all, and that is a
 * different fact from an unassigned row.
 */
export type MilestoneRow = {
  id: string;
  title: string;
  summary: string | null;
  milestone_type: string;
  phase_code: string;
  status: string;
  owner_label: string | null;
  assignee_user_id?: string | null;
  target_date: string | null;
  actual_date: string | null;
  notes: string | null;
  funding_award_id?: string | null;
  funding_awards?: SubmittalRow["funding_awards"];
  /** Set when an award's terms made this row: the award owns its title and dates. */
  handoff_origin_revision_id?: string | null;
  /** Made by award terms that have since changed and no longer hold it, or by an award the funder rescinded. */
  withdrawn?: boolean | "rescinded" | "closed";
  created_at: string;
  /** What is stored, when the award's obligated date is what completes this milestone. */
  recorded?: { status: string; actual_date: string | null };
};

export type SubmittalRow = {
  id: string;
  title: string;
  submittal_type: string;
  status: string;
  agency_label: string | null;
  /** See MilestoneRow: agency_label names the REVIEWER, this names the teammate. */
  assignee_user_id?: string | null;
  reference_number: string | null;
  due_date: string | null;
  submitted_at: string | null;
  review_cycle: number;
  updated_at?: string;
  notes: string | null;
  /** The award it went out under, and that award's name. */
  funding_award_id?: string | null;
  funding_awards?: { title: string } | Array<{ title: string }> | null;
  /** See MilestoneRow. */
  handoff_origin_revision_id?: string | null;
  withdrawn?: boolean;
  created_at: string;
};

export type BillingInvoiceRow = import("@/lib/grants/award-handoff").ManagedInvoice & {
  id: string;
  funding_award_id: string | null;
  invoice_number: string;
  consultant_name: string | null;
  billing_basis: string;
  status: string;
  invoice_date: string | null;
  due_date: string | null;
  amount: number | string | null;
  retention_percent: number | string | null;
  retention_amount: number | string | null;
  net_amount: number | string | null;
  supporting_docs_status: string;
  submitted_to: string | null;
  /** Legacy column, kept selected as the read fallback for rows that predate the profile backfill. */
  caltrans_posture: string;
  /**
   * Reimbursement-profile columns (20260727000009). Optional because the page
   * retries with the legacy select on a database that has not applied the
   * migration yet, and rows from that path do not carry them.
   */
  reimbursement_profile_id?: string | null;
  reimbursement_posture?: string | null;
  reimbursement_profile_selection?: string | null;
  over_ceiling_note?: string | null;
  notes: string | null;
  created_at: string;
  funding_awards: InvoiceAward | InvoiceAward[] | null;
};

/** The award a request is on, with the terms its currency depends on. */
type InvoiceAward = { id: string; title: string; latest_handoff_revision_id?: string | null; current_handoff_revision_id?: string | null };

export type FundingOpportunityRow = {
  has_source_backed_issuance: boolean;
  id: string;
  program_id: string | null;
  project_id: string | null;
  title: string;
  opportunity_status: string;
  decision_state: string;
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
  updated_at: string;
  created_at: string;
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
};

export type ProjectFundingProfileRow = {
  id: string;
  project_id: string;
  funding_need_amount: number | null;
  local_match_need_amount: number | null;
  notes: string | null;
  updated_at: string;
};

export type FundingAwardRow = import("@/lib/grants/award-handoff").ComparableAward & {
  id: string;
  project_id: string;
  program_id: string | null;
  funding_opportunity_id: string | null;
  title: string;
  awarded_amount: number | string;
  match_amount: number | string;
  match_posture: string;
  obligation_due_at: string | null;
  /**
   * The lapse date: when an unspent balance returns to the funder
   * (`expenditure_deadline_at`, 20260812000010). Optional because whether it
   * arrives is a property of the caller's `.select()`; `undefined` is a page
   * that did not ask, `null` is an award with no lapse date recorded.
   */
  expenditure_deadline_at?: string | null;
  /** When the award was obligated, authorized or allocated (20261117000200); undefined when not selected. */
  obligated_on?: string | null;
  spending_status: string;
  risk_flag: string;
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
};

export type FundingAward = FundingAwardRow & {
  opportunity: { id: string; title: string } | null;
  program: { id: string; title: string } | null;
};

export type FundingOpportunity = FundingOpportunityRow & {
  program: { id: string; title: string } | null;
};

export type BillingInvoice = BillingInvoiceRow & {
  fundingAward: InvoiceAward | null;
};

export type WorkspaceRow = {
  id: string;
  name: string;
  slug: string | null;
  stage_gate_template_id: string | null;
  stage_gate_template_version: string | null;
  stage_gate_template_selection?:
    | "explicitly_requested"
    | "jurisdiction_matched"
    | "interim_unconfigured_default"
    | null;
  created_at: string;
  // Home-geography identity columns, carried so the stage-gate binding can say
  // whether the template above was matched to this workspace's jurisdiction or
  // assumed for it. Optional because a deployment predating those columns falls
  // back to a narrower select — see the page's workspace read.
  home_geography_source?: string | null;
  home_geography_kind?: string | null;
  home_geography_ref?: string | null;
  home_country_code?: string | null;
  home_subdivision_code?: string | null;
};

export type ExistingRtpLink = {
  id: string;
  rtpCycleId: string;
  title: string;
  status: string;
  geographyLabel: string | null;
  horizonStartYear: number | null;
  horizonEndYear: number | null;
  portfolioRole: string;
  priorityRationale: string | null;
  priorityScores: Record<string, number>;
  evidenceModelRunId: string | null;
  modelingEvidence: RtpModelingEvidence | null;
  /** Engine + status + claim tier of the cited run. Disclosure only — never a reason to refuse the citation. */
  evidenceRunDisclosure: RtpEvidenceRunDisclosure | null;
  /** What this project costs in THIS plan. Null means unpriced, never zero. */
  estimatedCost: number | string | null;
  costBasisYear: number | null;
  horizonBandId: string | null;
  /** The periods this link's own cycle declares, for assigning the cost to one. */
  horizonBands: ReadonlyArray<{ id: string; label: string; startYear: number; endYear: number }>;
};

export type AerialMission = {
  id: string;
  title: string;
  status: string;
  mission_type: string;
  geography_label: string | null;
  collected_at: string | null;
  updated_at: string;
};

export type AerialPackage = {
  id: string;
  mission_id: string;
  title: string;
  package_type: string;
  status: string;
  verification_readiness: string;
  updated_at: string;
};

export type RecentRun = {
  id: string;
  title: string;
  created_at: string;
  summary_text: string | null;
  /** The figures the run did not measure, in words. Shown in full beside a shortened summary. */
  not_measured?: string | null;
};

export type DeliverableRow = {
  id: string;
  title: string;
  summary: string | null;
  owner_label: string | null;
  /** See MilestoneRow. */
  assignee_user_id?: string | null;
  due_date: string | null;
  status: string;
  created_at: string;
  /** Read values remain independent of financial calculation availability. */
  budget_amount?: number | string | null;
  percent_complete?: number | string | null;
};

export type RiskRow = {
  id: string;
  title: string;
  description: string | null;
  severity: string;
  status: string;
  mitigation: string | null;
  created_at: string;
};

export type IssueRow = {
  id: string;
  title: string;
  description: string | null;
  severity: string;
  status: string;
  owner_label: string | null;
  /** See MilestoneRow. */
  assignee_user_id?: string | null;
  created_at: string;
};

export type DecisionRow = {
  id: string;
  title: string;
  rationale: string;
  status: string;
  impact_summary: string | null;
  decided_at: string | null;
  created_at: string;
};

export type MeetingRow = {
  id: string;
  title: string;
  notes: string | null;
  meeting_at: string | null;
  attendees_summary: string | null;
  created_at: string;
};

/**
 * The `safety_crash_ingests` columns this page's coverage board renders.
 *
 * A SUBSET of what the query asks for: the read uses
 * `SAFETY_CRASH_EVIDENCE_INGEST_PROJECTION` because the RTP safety criterion
 * needs the rest of the row, and this type names only the fields the board
 * itself reads. It lives here rather than inline in the page for the ordinary
 * reason — the page is at its line ceiling — and naming it makes the board's
 * actual dependency legible.
 */
export type ProjectSafetyIngestRow = {
  id: string;
  status: string;
  source_label: string | null;
  coverage_state: string;
  crash_count: number | null;
  geocoded_count: number | null;
  created_at: string;
};
