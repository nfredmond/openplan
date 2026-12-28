import { assertCompleteFundingRead } from "@/lib/grants/award-handoff";
import { redirect } from "next/navigation";
import { EmptyState, StateBlock } from "@/components/ui/state-block";
import { OperatorDetail } from "@/components/ui/read-failure-notice";
import { ReadOnlyAccessNote } from "@/components/workspaces/read-only-access-note";
import { WorkspaceMembershipRequired } from "@/components/workspaces/workspace-membership-required";
import { ReadFailureLog } from "@/lib/ui/read-failures";
import { buildProjectFundingStackSummary } from "@/lib/projects/funding";
import { resolveRtpFundingFollowThrough } from "@/lib/operations/grants-links";
import {
  getReportNavigationHref,
  getReportPacketFreshness,
  getRtpPacketPresetAlignment,
} from "@/lib/reports/catalog";
import { buildProjectGrantModelingEvidenceByProjectId } from "@/lib/grants/modeling-evidence";
import { canAccessWorkspaceAction } from "@/lib/auth/role-matrix";
import { createClient } from "@/lib/supabase/server";
import { loadWorkspaceCalendar } from "@/lib/time/workspace-calendar";
import {
  buildRtpCycleReadiness,
  buildRtpCycleWorkflowSummary,
} from "@/lib/rtp/catalog";
import { PACKET_FRESHNESS_LABELS } from "@/lib/reports/packet-labels";
import { looksLikePendingSchema } from "@/lib/supabase/pending-schema";
import {
  loadCurrentWorkspaceMembership,
} from "@/lib/workspaces/current";
import { RtpCycleCreator } from "@/components/rtp/rtp-cycle-creator";
import { RtpRegistryOverview } from "./_components/rtp-registry-overview";
import { RtpCycleRegistryTable } from "./_components/rtp-cycle-registry-table";
import {
  BOARD_PACKET_FILTERS,
  boardPacketState,
  PLAN_STAGE_FILTERS,
  readFilter,
} from "./_components/_helpers";
import type { PacketAttention, RtpPacketReportRow } from "./_components/_types";
import { moduleMetadata } from "@/lib/ui/page-title";

export const metadata = moduleMetadata("Regional plan (RTP)");

type RtpPageSearchParams = Promise<{
  status?: string;
  packet?: string;
  archived?: string;
}>;

/**
 * How many staged transcription rows the registry will read across every cycle
 * in the workspace before it stops counting.
 *
 * An agency that transcribes a decade of prior plans can hold thousands of
 * them, and this page is already a heavy read. When the ceiling is reached the
 * counts on the rows are DISCLOSED as partial rather than shown as if they were
 * whole — a truncated count that looks complete is the same defect as a failed
 * read that looks empty.
 */
const TRANSCRIPTION_COUNT_SCAN_LIMIT = 2000;

type RtpCycleRow = {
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
};

type ProjectRtpLinkRow = {
  id: string;
  project_id: string;
  rtp_cycle_id: string;
  portfolio_role: string;
};

type ProjectFundingProfileRow = {
  project_id: string;
  funding_need_amount: number | null;
  local_match_need_amount: number | null;
};

type FundingAwardRow = import("@/lib/projects/funding").FundingAwardLike & {
  project_id: string;
  awarded_amount: number | string;
  match_amount: number | string;
  risk_flag: string;
  obligation_due_at: string | null;
};

type FundingOpportunityRow = {
  project_id: string;
  decision_state: string;
  opportunity_status: string;
  expected_award_amount: number | string | null;
};

type BillingInvoiceRow = {
  project_id: string;
  funding_award_id: string | null;
  status: string;
  amount: number | string | null;
  retention_percent: number | string | null;
  retention_amount: number | string | null;
  net_amount: number | string | null;
  due_date: string | null;
};

type ReportSectionRow = {
  id: string;
  report_id: string;
  section_key: string;
  enabled: boolean;
  sort_order: number;
};

type ProjectReportRow = {
  id: string;
  project_id: string;
  title: string;
  updated_at: string;
  generated_at: string | null;
  latest_artifact_kind: string | null;
};

type ProjectReportArtifactRow = {
  report_id: string;
  generated_at: string;
  metadata_json: Record<string, unknown> | null;
};

type ModelingClaimDecisionDefaultRow = {
  county_run_id: string | null;
};

/**
 * Classify first, collect what is left. `pending_schema` is a deployment that
 * has not run a migration — already classified, with its own fallback — so it
 * stays out of the failure log. Every other error is collected, because each of
 * these reads ends up as a number on the registry board and a zero from a
 * broken query is indistinguishable from a zero that is true.
 */
function classifyRead(
  reads: ReadFailureLog,
  label: string,
  result: { error?: { message?: string | null } | null } | null | undefined
): "ok" | "pending_schema" | "failed" {
  if (looksLikePendingSchema(result?.error?.message)) return "pending_schema";
  return reads.check(label, result) ? "failed" : "ok";
}

/** The failed reads, listed in a sentence. See the disclosure block for why this
 *  page composes its own notice instead of using `ReadFailureLog.describe()`. */
function listFailedReadLabels(reads: ReadFailureLog): string {
  const labels = reads.all.map((failure) => failure.label);
  if (labels.length <= 1) return labels[0] ?? "part of this registry";
  return `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
}

export default async function RtpPage({ searchParams }: { searchParams: RtpPageSearchParams }) {
  const filters = await searchParams;
  const stage = readFilter(PLAN_STAGE_FILTERS, filters.status);
  const packetFilter = readFilter(BOARD_PACKET_FILTERS, filters.packet);
  /*
    ARCHIVED PLANS ARE OFF BY DEFAULT (2026-08-11).

    A prior adopted plan lives in this registry as an ARCHIVED cycle — that is
    the whole of the vocabulary, and no fifth status was added for it: the four
    the schema has (draft, public_review, adopted, archived) already say what a
    previous plan is. What changed is the default view. An agency that loads its
    last three plan updates in to read figures out of them ends up with a
    registry where the plan they are actually writing is the fourth row down.
    They are one explicit click away, with their count beside the link, and
    `?status=archived` lists only them.
  */
  const showArchived = filters.archived === "1" || filters.status === "archived";
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/sign-in");
  }

  const { membership, workspace } = await loadCurrentWorkspaceMembership(supabase, user.id);

  if (!membership || !workspace) {
    return (
      <WorkspaceMembershipRequired
        moduleLabel="RTP"
        title="Workspace membership required"
        description="RTP cycles only appear inside a workspace. You are signed in, but no workspace membership was found for this account. That is why the registry is empty here, not a missing cycle."
      />
    );
  }

  // plans.write, as the plan create route checks.
  const canCreateCycle = canAccessWorkspaceAction("plans.write", membership.role);

  const [rtpCyclesResult, defaultModelingClaimResult, calendar] = await Promise.all([
    // Scoped to the active workspace — RLS grants ALL memberships, so the
    // filter-free version merged every workspace's cycles into one registry
    // (2026-08-04: caught by the scoping guard after a hand review had
    // wrongly marked this page scoped, citing the NEIGHBORING query's .eq).
    supabase
      .from("rtp_cycles")
      .select(
        "id, workspace_id, title, status, geography_label, horizon_start_year, horizon_end_year, adoption_target_date, public_review_open_at, public_review_close_at, summary, created_at, updated_at"
      )
      .eq("workspace_id", membership.workspace_id)
      .order("updated_at", { ascending: false }),
    supabase
      .from("modeling_claim_decisions")
      .select("county_run_id")
      .eq("workspace_id", membership.workspace_id)
      .eq("track", "assignment")
      .not("county_run_id", "is", null)
      .order("decided_at", { ascending: false })
      .limit(1),
    loadWorkspaceCalendar(supabase, membership.workspace_id),
  ]);

  // A read that failed may not be rendered as an answer. The page's own
  // empty state says "No regional plans yet" — a claim about the workspace that a
  // broken query cannot make, and one that would send a planner off to re-create
  // a plan update that already exists. Classify first (a pending migration has a
  // truer thing to say), then collect and disclose what is left.
  const reads = new ReadFailureLog();
  const rtpCyclesReadFailed = classifyRead(reads, "the RTP cycles in this workspace", rtpCyclesResult) === "failed";
  const rtpCyclesData = rtpCyclesResult.error ? [] : (rtpCyclesResult.data ?? []);
  classifyRead(reads, "the default modeling run for this workspace", defaultModelingClaimResult);
  const defaultModelingCountyRunId = defaultModelingClaimResult.error
    ? null
    : (((defaultModelingClaimResult.data ?? []) as ModelingClaimDecisionDefaultRow[])[0]?.county_run_id ?? null);
  const rtpCycleIds = ((rtpCyclesData ?? []) as RtpCycleRow[]).map((cycle) => cycle.id);
  const [projectRtpLinksResult, packetReportsResult, transcriptionCandidatesResult] = await Promise.all([
    rtpCycleIds.length
      ? supabase
          .from("project_rtp_cycle_links")
          .select("id, project_id, rtp_cycle_id, portfolio_role")
          .in("rtp_cycle_id", rtpCycleIds)
      : Promise.resolve({ data: [], error: null }),
    rtpCycleIds.length
      ? supabase
          .from("reports")
          .select("id, rtp_cycle_id, title, report_type, status, generated_at, latest_artifact_kind, updated_at")
          .in("rtp_cycle_id", rtpCycleIds)
          .eq("report_type", "board_packet")
          .order("updated_at", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
    // What has been copied out of a plan DOCUMENT into each cycle. Two columns
    // and nothing else: the registry says how many and how many are waiting,
    // never what any of them say.
    rtpCycleIds.length
      ? supabase
          .from("rtp_extraction_candidates")
          .select("rtp_cycle_id, status")
          .in("rtp_cycle_id", rtpCycleIds)
          .limit(TRANSCRIPTION_COUNT_SCAN_LIMIT)
      : Promise.resolve({ data: [], error: null }),
  ]);

  /*
    A read that FAILED leaves every cycle's transcription counts NULL, and the
    row then says the question could not be answered. Rendering zeroes would
    tell a planner nothing has been copied out of their documents, which is a
    finding this query is in no position to make.
  */
  const transcriptionReadFailed =
    classifyRead(reads, "what has been copied out of this workspace's plan documents", transcriptionCandidatesResult) !==
    "ok";
  const transcriptionRows = transcriptionReadFailed
    ? []
    : ((transcriptionCandidatesResult.data ?? []) as Array<{ rtp_cycle_id: string; status: string }>);
  const transcriptionCountsTruncated = transcriptionRows.length >= TRANSCRIPTION_COUNT_SCAN_LIMIT;
  const transcriptionByCycleId = new Map<string, { acceptedCount: number; waitingCount: number }>();
  for (const row of transcriptionRows) {
    const current = transcriptionByCycleId.get(row.rtp_cycle_id) ?? { acceptedCount: 0, waitingCount: 0 };
    if (row.status === "accepted") current.acceptedCount += 1;
    if (row.status === "pending") current.waitingCount += 1;
    transcriptionByCycleId.set(row.rtp_cycle_id, current);
  }

  classifyRead(reads, "the projects linked to these cycles", projectRtpLinksResult);
  const projectRtpLinks = projectRtpLinksResult.error
    ? []
    : ((projectRtpLinksResult.data ?? []) as ProjectRtpLinkRow[]);
  const linkedProjectIds = [...new Set(projectRtpLinks.map((link) => link.project_id))];

  const [fundingProfilesResult, fundingAwardsResult, fundingOpportunitiesResult, billingInvoicesResult, linkedProjectReportsResult] = await Promise.all([
    linkedProjectIds.length
      ? supabase
          .from("project_funding_profiles")
          .select("project_id, funding_need_amount, local_match_need_amount")
          .in("project_id", linkedProjectIds)
      : Promise.resolve({ data: [], error: null }),
    linkedProjectIds.length
      ? supabase
          .from("funding_awards")
          .select("project_id, awarded_amount, match_amount, risk_flag, obligation_due_at, obligated_on, id, latest_handoff_revision_id, current_handoff_revision_id, currency_code, has_source_backed_issuance, spending_status, closure_basis, closure_released_amount, closed_at, reopened_at",{count:"exact"})
          .in("project_id", linkedProjectIds)
      : Promise.resolve({ data: [], error: null }),
    linkedProjectIds.length
      ? supabase
          .from("funding_opportunities")
          .select("project_id, decision_state, opportunity_status, expected_award_amount, has_source_backed_issuance",{count:"exact"})
          .in("project_id", linkedProjectIds)
      : Promise.resolve({ data: [], error: null }),
    linkedProjectIds.length
      ? supabase
          .from("billing_invoice_records")
          .select("project_id, funding_award_id, status, amount, retention_percent, retention_amount, net_amount, due_date, award_handoff_revision_id, currency_code, handoff_applicable_revision_id",{count:"exact"})
          .in("project_id", linkedProjectIds)
      : Promise.resolve({ data: [], error: null }),
    linkedProjectIds.length
      ? supabase
          .from("reports")
          .select("id, project_id, title, updated_at, generated_at, latest_artifact_kind")
          .in("project_id", linkedProjectIds)
          .order("updated_at", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
  ]);

  const fundingStates = [
    classifyRead(reads, "funding records for the linked projects", fundingProfilesResult),
    classifyRead(reads, "committed awards for the linked projects", fundingAwardsResult),
    classifyRead(reads, "pursued funding for the linked projects", fundingOpportunitiesResult),
    classifyRead(reads, "reimbursement invoices for the linked projects", billingInvoicesResult),
  ];
  const fundingSchemaPending = fundingStates.includes("pending_schema");
  classifyRead(reads, "reports for the linked projects", linkedProjectReportsResult);
  const fundingProfiles = fundingProfilesResult.error
    ? []
    : ((fundingProfilesResult.data ?? []) as ProjectFundingProfileRow[]);
  // Failed reads keep their disclosure; successful reads still require complete source sets.
  if (linkedProjectIds.length) {
    assertCompleteFundingRead(
      ...[fundingAwardsResult, fundingOpportunitiesResult, billingInvoicesResult].filter((result) => !result.error)
    );
  }
  const fundingAwards = fundingAwardsResult.error
    ? []
    : ((fundingAwardsResult.data ?? []) as FundingAwardRow[]);
  const fundingOpportunities = fundingOpportunitiesResult.error
    ? []
    : ((fundingOpportunitiesResult.data ?? []) as FundingOpportunityRow[]);
  const billingInvoices = billingInvoicesResult.error
    ? []
    : ((billingInvoicesResult.data ?? []) as BillingInvoiceRow[]);

  const linkedProjectReports = linkedProjectReportsResult.error
    ? []
    : ((linkedProjectReportsResult.data ?? []) as ProjectReportRow[]);
  const linkedProjectReportIds = linkedProjectReports.map((r) => r.id);
  const linkedProjectReportArtifactsResult = linkedProjectReportIds.length
    ? await supabase
        .from("report_artifacts")
        .select("report_id, generated_at, metadata_json")
        .in("report_id", linkedProjectReportIds)
        .order("generated_at", { ascending: false })
    : { data: [], error: null };
  classifyRead(reads, "the generated report artifacts", linkedProjectReportArtifactsResult);
  const linkedProjectReportArtifacts = linkedProjectReportArtifactsResult.error
    ? []
    : ((linkedProjectReportArtifactsResult.data ?? []) as ProjectReportArtifactRow[]);
  const projectGrantModelingEvidenceByProjectId = buildProjectGrantModelingEvidenceByProjectId(
    linkedProjectReports,
    linkedProjectReportArtifacts
  );

  const fundingProfileByProjectId = new Map(fundingProfiles.map((profile) => [profile.project_id, profile]));
  const fundingAwardsByProjectId = new Map<string, FundingAwardRow[]>();
  const fundingOpportunitiesByProjectId = new Map<string, FundingOpportunityRow[]>();
  const fundingInvoicesByProjectId = new Map<string, BillingInvoiceRow[]>();
  for (const award of fundingAwards) {
    const current = fundingAwardsByProjectId.get(award.project_id) ?? [];
    current.push(award);
    fundingAwardsByProjectId.set(award.project_id, current);
  }
  for (const opportunity of fundingOpportunities) {
    const current = fundingOpportunitiesByProjectId.get(opportunity.project_id) ?? [];
    current.push(opportunity);
    fundingOpportunitiesByProjectId.set(opportunity.project_id, current);
  }
  for (const invoice of billingInvoices) {
    if (!invoice.funding_award_id) continue;
    const current = fundingInvoicesByProjectId.get(invoice.project_id) ?? [];
    current.push(invoice);
    fundingInvoicesByProjectId.set(invoice.project_id, current);
  }

  const linksByCycleId = new Map<string, ProjectRtpLinkRow[]>();
  for (const link of projectRtpLinks) {
    const current = linksByCycleId.get(link.rtp_cycle_id) ?? [];
    current.push(link);
    linksByCycleId.set(link.rtp_cycle_id, current);
  }

  // Without this read nobody can say which plans have a packet, so the page
  // must not offer to make one: it could be a second copy.
  const packetsUnavailable =
    classifyRead(reads, "the board packet records for these cycles", packetReportsResult) !== "ok";
  const packetReports = packetReportsResult.error
    ? []
    : ((packetReportsResult.data ?? []) as RtpPacketReportRow[]);
  const latestPacketReportByCycleId = new Map<string, RtpPacketReportRow>();
  for (const report of packetReports) {
    if (!latestPacketReportByCycleId.has(report.rtp_cycle_id)) {
      latestPacketReportByCycleId.set(report.rtp_cycle_id, report);
    }
  }

  const latestPacketReportIds = [...latestPacketReportByCycleId.values()].map((report) => report.id);
  const packetSectionsResult = latestPacketReportIds.length
    ? await supabase
        .from("report_sections")
        .select("id, report_id, section_key, enabled, sort_order")
        .in("report_id", latestPacketReportIds)
    : { data: [], error: null };

  classifyRead(reads, "the section layout of those packets", packetSectionsResult);
  const packetSections = packetSectionsResult.error
    ? []
    : ((packetSectionsResult.data ?? []) as ReportSectionRow[]);
  const packetSectionsByReportId = new Map<string, ReportSectionRow[]>();
  for (const section of packetSections) {
    const current = packetSectionsByReportId.get(section.report_id) ?? [];
    current.push(section);
    packetSectionsByReportId.set(section.report_id, current);
  }

  const allCycles = ((rtpCyclesData ?? []) as RtpCycleRow[])
    .map((cycle) => {
      const cycleLinks = linksByCycleId.get(cycle.id) ?? [];
      const packetReport = latestPacketReportByCycleId.get(cycle.id) ?? null;
      const packetSectionsForReport = packetReport ? packetSectionsByReportId.get(packetReport.id) ?? [] : [];
      const readiness = buildRtpCycleReadiness({
        geographyLabel: cycle.geography_label,
        horizonStartYear: cycle.horizon_start_year,
        horizonEndYear: cycle.horizon_end_year,
        adoptionTargetDate: cycle.adoption_target_date,
        publicReviewOpenAt: cycle.public_review_open_at,
        publicReviewCloseAt: cycle.public_review_close_at,
      });
      const packetFreshness = packetReport
        ? getReportPacketFreshness({
            latestArtifactKind: packetReport.latest_artifact_kind,
            generatedAt: packetReport.generated_at,
            // Report row writes happen during generation; compare freshness to the upstream RTP source.
            updatedAt: cycle.updated_at,
          }).label
        : null;
      // A layout that could not be read is not a changed layout. Only a layout
      // known to differ is put back to the standard one.
      const layoutChanged =
        packetReport && !packetSectionsResult.error
          ? !getRtpPacketPresetAlignment({
              cycleStatus: cycle.status,
              sections: packetSectionsForReport.map((section) => ({
                sectionKey: section.section_key,
                enabled: section.enabled,
                sortOrder: section.sort_order,
              })),
            }).aligned
          : false;
      const packetAttention: PacketAttention =
        packetFreshness === null
          ? "missing"
          : packetFreshness === PACKET_FRESHNESS_LABELS.NO_PACKET
            ? "generate"
            : packetFreshness === PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED
              ? layoutChanged
                ? "reset"
                : "refresh"
              : "current";
      const packetNavigationHref =
        packetReport && packetFreshness
          ? getReportNavigationHref(packetReport.id, packetFreshness)
          : `/rtp/${cycle.id}`;
      const cycleFundingSummaries = cycleLinks.map((link) =>
        buildProjectFundingStackSummary(
          fundingProfileByProjectId.get(link.project_id) ?? null,
          fundingAwardsByProjectId.get(link.project_id) ?? [],
          fundingOpportunitiesByProjectId.get(link.project_id) ?? [],
          fundingInvoicesByProjectId.get(link.project_id) ?? []
        )
      );
      const grantsFollowThrough = resolveRtpFundingFollowThrough({
        unfundedAfterLikelyAmount: cycleFundingSummaries.reduce(
          (sum, summary) => sum + summary.unfundedAfterLikelyAmount,
          0
        ),
        outstandingReimbursementAmount: cycleFundingSummaries.reduce(
          (sum, summary) => sum + summary.outstandingReimbursementAmount,
          0
        ),
        uninvoicedAwardAmount: cycleFundingSummaries.reduce(
          (sum, summary) => sum + summary.uninvoicedAwardAmount,
          0
        ),
        likelyCoveredProjectCount: cycleFundingSummaries.filter(
          (summary) => summary.status !== "funded" && summary.pipelineStatus === "likely_covered"
        ).length,
      });

      return {
        ...cycle,
        linkedProjectCount: cycleLinks.length,
        constrainedProjectCount: cycleLinks.filter((link) => link.portfolio_role === "constrained").length,
        illustrativeProjectCount: cycleLinks.filter((link) => link.portfolio_role === "illustrative").length,
        fundedProjectCount: cycleFundingSummaries.filter((summary) => summary.status === "funded").length,
        likelyCoveredProjectCount: cycleFundingSummaries.filter(
          (summary) => summary.status !== "funded" && summary.pipelineStatus === "likely_covered"
        ).length,
        unfundedProjectCount: cycleFundingSummaries.filter(
          (summary) => summary.pipelineStatus === "unfunded" || summary.pipelineStatus === "partially_covered"
        ).length,
        paidReimbursementAmount: cycleFundingSummaries.reduce(
          (sum, summary) => sum + summary.paidReimbursementAmount,
          0
        ),
        outstandingReimbursementAmount: cycleFundingSummaries.reduce(
          (sum, summary) => sum + summary.outstandingReimbursementAmount,
          0
        ),
        uninvoicedAwardAmount: cycleFundingSummaries.reduce(
          (sum, summary) => sum + summary.uninvoicedAwardAmount,
          0
        ),
        packetReport,
        packetAttention,
        packetNavigationHref,
        grantsFollowThrough,
        readiness,
        workflow: buildRtpCycleWorkflowSummary({ status: cycle.status, readiness }),
        modelingCountyRunId: defaultModelingCountyRunId,
        comparisonBackedProjectCount: cycleLinks.filter(
          (link) => Boolean(projectGrantModelingEvidenceByProjectId.get(link.project_id))
        ).length,
        staleModelingProjectCount: cycleLinks.filter((link) => {
          const evidence = projectGrantModelingEvidenceByProjectId.get(link.project_id);
          return evidence?.leadComparisonReport.packetFreshness.label === PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED;
        }).length,
        transcription: transcriptionReadFailed
          ? null
          : transcriptionByCycleId.get(cycle.id) ?? { acceptedCount: 0, waitingCount: 0 },
      };
    });

  // Each filter's counts say what choosing it would show, given the ones above it.
  const archivedCycleCount = allCycles.filter((cycle) => cycle.status === "archived").length;
  const listedCycles = showArchived ? allCycles : allCycles.filter((cycle) => cycle.status !== "archived");
  const stageCycles = stage ? listedCycles.filter((cycle) => cycle.status === stage) : listedCycles;
  // Newest change first, the order the query returned.
  const typedCycles =
    packetFilter && !packetsUnavailable
      ? stageCycles.filter((cycle) => boardPacketState(cycle.packetAttention) === packetFilter)
      : stageCycles;

  const draftCount = typedCycles.filter((cycle) => cycle.status === "draft").length;
  const publicReviewCount = typedCycles.filter((cycle) => cycle.status === "public_review").length;
  const adoptedCount = typedCycles.filter((cycle) => cycle.status === "adopted").length;
  const readyFoundationCount = typedCycles.filter((cycle) => cycle.readiness.ready).length;
  const linkedProjectCount = typedCycles.reduce((sum, cycle) => sum + cycle.linkedProjectCount, 0);
  const fundedProjectCount = typedCycles.reduce((sum, cycle) => sum + cycle.fundedProjectCount, 0);
  const likelyCoveredProjectCount = typedCycles.reduce((sum, cycle) => sum + cycle.likelyCoveredProjectCount, 0);
  const unfundedProjectCount = typedCycles.reduce((sum, cycle) => sum + cycle.unfundedProjectCount, 0);
  const paidReimbursementTotal = typedCycles.reduce((sum, cycle) => sum + cycle.paidReimbursementAmount, 0);
  const outstandingReimbursementTotal = typedCycles.reduce(
    (sum, cycle) => sum + cycle.outstandingReimbursementAmount,
    0
  );
  const uninvoicedAwardTotal = typedCycles.reduce((sum, cycle) => sum + cycle.uninvoicedAwardAmount, 0);
  const noPlansYet = !rtpCyclesReadFailed && allCycles.length === 0;

  return (
    <section className="module-page">
      {/*
        Disclosed above the registry, because everything below it is counted
        from these reads. "No regional plans yet" is a claim about this
        workspace, so when the cycle read is the one that failed the notice says
        so in its own words and that sentence is not shown. The database's message is
        on the page for an operator to act on, folded into OperatorDetail.

        WHY THIS DOES NOT USE `reads.describe()`. That sentence promises
        "anything below that depends on it is shown as unavailable rather than
        as zero", which is true of the two cycle pages and NOT true here: the
        summary cards below take `number` props, so a failed read still renders
        "Cycles 0", "Linked projects 0" and "$0 outstanding". Until those props
        can carry an unavailable state, the disclosure has to describe the page
        that exists rather than the one the shared copy assumes — a notice that
        over-claims is the same defect one level up.
      */}
      {reads.any ? (
        <StateBlock
          tone="danger"
          title={
            rtpCyclesReadFailed
              ? "RTP cycle list unavailable"
              : "Partial registry data unavailable"
          }
          description={`${
            rtpCyclesReadFailed
              ? "No cycle is listed below because the query failed, not because this workspace has none. "
              : ""
          }This registry could not read ${listFailedReadLabels(reads)}. The summary counts and dollar totals below are computed only from what did load, so a zero or an empty list there is not a finding about this workspace. Do not create a cycle, a link, or an invoice on the strength of this page until this notice clears. Reload the page to try again.`}
          detail={
            <OperatorDetail>
              <ul className="space-y-0.5">
                {reads.messages().map((message) => (
                  <li key={message} className="break-words font-mono">
                    {message}
                  </li>
                ))}
              </ul>
            </OperatorDetail>
          }
        />
      ) : null}

      {fundingSchemaPending ? (
        <StateBlock
          tone="warning"
          title="Funding records unavailable"
          description="Part of the linked-project funding record is pending a database update. Funding counts and dollar totals below use only what did load. A zero or an empty list is not a finding about this workspace."
        />
      ) : null}

      <RtpRegistryOverview
        actions={
          canCreateCycle ? (
            <div id="create-rtp-cycle" className="scroll-mt-24">
              <RtpCycleCreator />
            </div>
          ) : (
            <ReadOnlyAccessNote />
          )
        }
        showFigures={!noPlansYet}
        cycleCount={typedCycles.length}
        draftCount={draftCount}
        publicReviewCount={publicReviewCount}
        adoptedCount={adoptedCount}
        readyFoundationCount={readyFoundationCount}
        linkedProjectCount={linkedProjectCount}
        fundedProjectCount={fundedProjectCount}
        likelyCoveredProjectCount={likelyCoveredProjectCount}
        unfundedProjectCount={unfundedProjectCount}
        paidReimbursementTotal={paidReimbursementTotal}
        outstandingReimbursementTotal={outstandingReimbursementTotal}
        uninvoicedAwardTotal={uninvoicedAwardTotal}
      />

      {noPlansYet ? (
        <EmptyState
          title="No regional plans yet"
          description={canCreateCycle ? "Start one with a name." : "Nothing is recorded here yet."}
        />
      ) : rtpCyclesReadFailed ? null : (
        <RtpCycleRegistryTable
          typedCycles={typedCycles}
          listedCycles={listedCycles}
          stageCycles={stageCycles}
          stage={stage}
          packetFilter={packetFilter}
          showArchived={showArchived}
          archivedCycleCount={archivedCycleCount}
          packetsUnavailable={packetsUnavailable}
          canMakePackets={canAccessWorkspaceAction("reports.write", membership.role)}
          calendar={calendar.readError ? null : calendar}
          transcriptionCountsUnavailable={transcriptionReadFailed}
          transcriptionCountsTruncated={transcriptionCountsTruncated}
        />
      )}
    </section>
  );
}
