import type { RtpPacketAttention } from "@/lib/reports/catalog";

export type PacketAttention = RtpPacketAttention;
export type PlanStageFilter = "draft" | "public_review" | "adopted" | "archived";
export type BoardPacketFilter = "none" | "outdated" | "made";

export type StatusBadgeTone = "neutral" | "info" | "success" | "warning" | "danger";

export type RtpPacketReportRow = {
  id: string;
  rtp_cycle_id: string;
  title: string;
  report_type: string;
  status: string;
  generated_at: string | null;
  latest_artifact_kind: string | null;
  updated_at: string;
};

export type RtpReadiness = {
  ready: boolean;
  label: string;
  tone: StatusBadgeTone;
  detail?: string;
};

export type RtpWorkflowSummary = {
  label: string;
  detail: string;
  actionItems: string[];
};

export type GrantsFollowThrough = {
  href: string;
  actionLabel: string;
} | null;

export type RtpRegistryCycle = {
  id: string;
  workspace_id: string;
  title: string;
  status: string;
  geography_label: string | null;
  horizon_start_year: number | null;
  horizon_end_year: number | null;
  adoption_target_date: string | null;
  public_review_open_at: string | null;
  public_review_close_at: string | null;
  summary: string | null;
  created_at: string;
  updated_at: string;
  linkedProjectCount: number;
  /** "9 linked: 6 constrained, 2 illustrative, 1 candidate". The parts add up. */
  linkedProjectSummary: string;
  fundedProjectCount: number;
  likelyCoveredProjectCount: number;
  unfundedProjectCount: number;
  /** A pursued call has no amount, so fewer projects may have a gap. */
  gapCountAtMost: boolean;
  /** Left out of the gap count: nobody has set what these projects need. */
  needNotSetProjectCount: number;
  paidReimbursementAmount: number;
  outstandingReimbursementAmount: number;
  uninvoicedAwardAmount: number;
  packetReport: RtpPacketReportRow | null;
  packetAttention: PacketAttention;
  /** False when the packet could not be compared with the plan, so nothing says it is up to date. */
  packetCompared: boolean;
  packetNavigationHref: string;
  grantsFollowThrough: GrantsFollowThrough;
  readiness: RtpReadiness;
  workflow: RtpWorkflowSummary;
  modelingCountyRunId: string | null;
  comparisonBackedProjectCount: number;
  staleModelingProjectCount: number;
  /**
   * What has been copied out of a plan DOCUMENT into this cycle.
   *
   * `null` means the question could not be answered — the staging table could
   * not be read, or the migration has not run — and a surface must say so
   * rather than showing "nothing was copied", which is a different answer.
   */
  transcription: RtpCycleTranscriptionCounts | null;
};

/** Counts of transcribed proposals staged against one cycle. Never a score. */
export type RtpCycleTranscriptionCounts = {
  /** Copied out of a document and saved into this plan by a person. */
  acceptedCount: number;
  /** Copied out and still waiting for somebody to decide. */
  waitingCount: number;
};
