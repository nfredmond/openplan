import { GAP_LEAVES_OUT } from "@/lib/projects/funding";
import { formatWorkspaceRecordTime, loadWorkspaceCalendar, verifiedCalendar } from "@/lib/time/workspace-calendar";
import { loadReportPacketFreshness, packetEvidenceUnavailable, UNASSESSED_PACKET_FRESHNESS } from "@/lib/reports/packet-freshness-loader";
import { canAccessWorkspaceAction } from "@/lib/auth/role-matrix";
import { loadReportSafetyIngestOptions, loadReportSafetyIngestOptionsByProject } from "@/lib/reports/safety-evidence-selection";
import { ReadFailureLog } from "@/lib/ui/read-failures";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  ArrowRight,
  FileStack,
  Sparkles,
} from "lucide-react";
import { CartographicSelectionLink } from "@/components/cartographic/cartographic-selection-link";
import { navLabel } from "@/components/nav/nav-registry";
import { ReportPacketCommandQueue } from "@/components/reports/report-packet-command-queue";
import { ReportCreator, type ModelingCountyRunOption, type ProjectReportGuidance } from "@/components/reports/report-creator";
import { Button } from "@/components/ui/button";
import { FigureRow } from "@/components/ui/figure-row";
import { PageHeader } from "@/components/ui/page-header";
import { StatusBadge } from "@/components/ui/status-badge";
import { EmptyState } from "@/components/ui/state-block";
import { WorkspaceMembershipRequired } from "@/components/workspaces/workspace-membership-required";
import {
  buildGrantDecisionModelingSupport,
  describeProjectGrantModelingReadiness,
} from "@/lib/grants/modeling-evidence";
import {
  buildRtpReleaseReviewSummary,
  parseStoredRtpPublicReviewSummary,
} from "@/lib/rtp/catalog";
import { parseStoredRtpFundingReview } from "@/lib/operations/workspace-summary";
import {
  loadReportRegistryRows,
  loadReportProjectScope,
  type ReportRegistryRow as ReportRow,
} from "@/lib/reports/api";
import { createClient } from "@/lib/supabase/server";
import { loadCurrentWorkspaceMembership } from "@/lib/workspaces/current";
import {
  describeComparisonSnapshotAggregate,
  describeFundingSnapshot,
  describeEvidenceChainSummary,
  formatReportStatusLabel,
  formatReportTypeLabel,
  getReportNavigationHref,
  getReportPacketActionLabel,
  getReportPacketPriority,
  matchesReportFreshnessFilter,
  matchesReportPostureFilter,
  normalizeReportFreshnessFilter,
  normalizeReportPostureFilter,
  parseStoredComparisonSnapshotAggregate,
  parseStoredEvidenceChainSummary,
  parseStoredFundingSnapshot,
  parseStoredScenarioSpineSummary,
  reportStatusTone,
  titleize,
  type ReportFreshnessFilter,
  type ReportPostureFilter,
} from "@/lib/reports/catalog";
import { PACKET_FRESHNESS_LABELS, getReportPacketWorkStatus } from "@/lib/reports/packet-labels";
import {
  describeReportSourceReviewPosture,
  reportRecordsProjectEvidence,
} from "@/lib/reports/source-review-posture";
import { resolveRtpFundingFollowThrough } from "@/lib/operations/grants-links";
import {
  countyRunDisplayableClaim,
  countyRunValidationFromBasisRow,
  type CountyRunScientificBasisRow,
  type ModelingClaimStatus,
} from "@/lib/models/evidence-backbone";
import { moduleMetadata } from "@/lib/ui/page-title";
import { ReadFailureNotice } from "@/components/ui/read-failure-notice";
import { formatMoney } from "@/lib/money/format";
import { PlanningContextStrip } from "@/components/projects/planning-context-strip";
import {
  planningProjectId,
  resolvePlanningContext,
  withPlanningContext,
} from "@/lib/projects/planning-context";

const FUNDING_NOT_CHECKED = "Funding not checked here. Open the report to compare it.";

export const metadata = moduleMetadata("Reports");

type ReportsPageSearchParams = Promise<{
  freshness?: string;
  posture?: string;
  projectId?: string | string[];
}>;

/** How many runs the new-report lists read. The form says when a list is full. */
const RUN_LIST_LIMIT = 30;
const COUNTY_RUN_LIST_LIMIT = 20;

type CountyRunModelingOptionRow = CountyRunScientificBasisRow & {
  id: string;
  workspace_id: string;
  project_id: string | null;
  run_name: string;
  geography_label: string | null;
  stage: string | null;
  updated_at: string | null;
};

type ModelingClaimDecisionOptionRow = {
  county_run_id: string | null;
  claim_status: ModelingClaimStatus;
  status_reason: string | null;
  validation_summary_json: Record<string, unknown> | null;
  decided_at: string | null;
};

function buildReportsFilterHref(filters: {
  freshness: ReportFreshnessFilter;
  posture: ReportPostureFilter;
  projectId?: string | null;
}) {
  const params = new URLSearchParams();
  if (filters.freshness !== "all") {
    params.set("freshness", filters.freshness);
  }
  if (filters.posture !== "all") {
    params.set("posture", filters.posture);
  }
  if (filters.projectId) {
    params.set("projectId", filters.projectId);
  }

  const query = params.toString();
  return query ? `/reports?${query}` : "/reports";
}

function ProjectReportsUnavailable({ missing = false }: { missing?: boolean }) {
  return (
    <section className="module-page">
      <PageHeader
        title="Project reports unavailable"
        description={missing
          ? "Check the project link and your access to the project."
          : "OpenPlan could not verify the project or its reports. Try again before creating a report."}
      />
      <Link href="/projects" className="underline">Open projects</Link>
    </section>
  );
}

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: ReportsPageSearchParams;
}) {
  const filters = await searchParams;
  const selectedFreshnessFilter = normalizeReportFreshnessFilter(filters.freshness);
  const selectedPostureFilter = normalizeReportPostureFilter(filters.posture);
  const projectFilterId = planningProjectId(filters.projectId)?.toLowerCase() ?? null;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/sign-in");
  }

  if (filters.projectId !== undefined && !projectFilterId) return <ProjectReportsUnavailable missing />;
  const scope = projectFilterId
    ? await loadReportProjectScope(supabase, user.id, projectFilterId)
    : await loadCurrentWorkspaceMembership(supabase, user.id);
  if ("status" in scope && scope.status !== "ready") {
    return <ProjectReportsUnavailable missing={scope.status === "rejected"} />;
  }
  const { membership, workspace } = scope;

  if (!membership || !workspace) {
    return (
      <WorkspaceMembershipRequired
        moduleLabel="Reports"
        title="Workspace access required"
        description="Report packets, run attachments, and artifact history only exist inside a workspace. You are signed in, but this account is not attached to one yet."
      />
    );
  }

  const canCreate = canAccessWorkspaceAction("reports.write", membership.role);
  const projects = supabase
    .from("projects")
    .select("workspace_id, name, id, updated_at, jurisdiction_context, place_label, place_country_code, place_subdivision_code")
    .eq("workspace_id", membership.workspace_id);
  const choices = projectFilterId ? projects.eq("id", projectFilterId) : projects;
  const results = await Promise.all([
    loadReportRegistryRows(supabase, membership.workspace_id, projectFilterId),
    choices.order("updated_at", { ascending: false }),
    supabase
      .from("runs")
      .select("id, workspace_id, project_id, title, created_at")
      .eq("workspace_id", membership.workspace_id)
      .order("created_at", { ascending: false })
      .limit(RUN_LIST_LIMIT),
    supabase
      .from("county_runs")
      // The basis columns let a stored claim tier be shown only as far as
      // the run's rules-v4 outcome supports it (countyRunDisplayableClaim).
      .select(
        "id, workspace_id, run_name, project_id, geography_label, stage, updated_at, basis_rules_version:validation_summary_json->validation_rules_version, basis_outcome:validation_summary_json->model_validation_assessment->>scientific_outcome, basis_evidence_write:validation_summary_json->model_validation_assessment->>validation_evidence_write, basis_reasons:validation_summary_json->model_validation_assessment->reasons"
      )
      .eq("workspace_id", membership.workspace_id)
      .order("updated_at", { ascending: false })
      .limit(COUNTY_RUN_LIST_LIMIT),
    supabase
      .from("modeling_claim_decisions")
      .select("county_run_id, claim_status, status_reason, validation_summary_json, decided_at")
      .eq("workspace_id", membership.workspace_id)
      .eq("track", "assignment")
      .not("county_run_id", "is", null)
      .order("decided_at", { ascending: false })
      .limit(100),
    loadWorkspaceCalendar(supabase, membership.workspace_id),
  ]).catch((error: unknown) => {
    if (!projectFilterId) throw error;
    return null;
  });
  if (!results) return <ProjectReportsUnavailable />;
  const [reportsRead, projectsRead, runsRead, countyRunsRead, modelingClaimDecisionsRead, loadedCalendar] = results;
  const calendar = verifiedCalendar(loadedCalendar);
  if (projectFilterId && (
    reportsRead.error || projectsRead.error || projectsRead.data?.length !== 1 ||
    projectsRead.data[0]?.id !== projectFilterId || projectsRead.data[0]?.workspace_id !== membership.workspace_id
  )) {
    return <ProjectReportsUnavailable />;
  }

  /**
   * WHAT COULD NOT BE READ ON THIS PAGE.
   *
   * The registry's empty state invites a planner to generate their first report.
   * Rendered after a failed read it invites them to regenerate work the workspace
   * already holds — and the evidence pickers below it (runs, county runs, claim
   * decisions) would silently offer a shorter list, so a report could be composed
   * citing less evidence than exists without anything saying so.
   */
  const reads = new ReadFailureLog();
  const reportsReadFailed = reads.check("this workspace's reports", reportsRead);
  const projectsReadFailed = reads.check("this workspace's projects", projectsRead);
  reads.check("model runs available as evidence", runsRead);
  reads.check("county runs available as evidence", countyRunsRead);
  reads.check("recorded modeling claim decisions", modelingClaimDecisionsRead);

  const reportsData = reportsRead.data;
  const projectsData = projectsRead.data;
  const runsData = runsRead.data;
  const countyRunsData = countyRunsRead.data;
  const modelingClaimDecisionsData = modelingClaimDecisionsRead.data;
  const planningContext = resolvePlanningContext(
    projectFilterId,
    projectFilterId
      ? ((projectsData ?? []) as Array<{ id: string; name: string }>).find(
          (project) => project.id === projectFilterId
        ) ?? null
      : null,
    projectFilterId && projectsReadFailed
      ? projectsRead.error ?? { message: "Project context could not be read." }
      : null
  );

  // Each project's ready crash acquisitions, so a new report can start with
  // its Safety evidence chosen (KI-2026-08-31-015).
  const reportIds = ((reportsData ?? []) as ReportRow[]).map((report) => report.id);
  const [safetyEvidenceRead, packetLoad] = await Promise.all([
    projectFilterId
      ? loadReportSafetyIngestOptions(supabase, membership.workspace_id, projectFilterId)
        .then(({ data, error }) => ({ data: error ? null : { [projectFilterId]: data ?? [] }, error }))
      : loadReportSafetyIngestOptionsByProject(supabase, membership.workspace_id),
    loadReportPacketFreshness(supabase, { workspaceId: membership.workspace_id, reportIds }),
  ]);
  reads.check("project crash evidence offered to new reports", safetyEvidenceRead);
  for (const failure of packetLoad.failures) reads.check(failure.label, { error: failure });
  const packetsById = new Map(packetLoad.entries.map((entry) => [entry.reportId, entry]));
  const modelingClaimByCountyRunId = new Map<string, ModelingClaimDecisionOptionRow>();
  for (const decision of (modelingClaimDecisionsData ?? []) as ModelingClaimDecisionOptionRow[]) {
    if (decision.county_run_id && !modelingClaimByCountyRunId.has(decision.county_run_id)) {
      modelingClaimByCountyRunId.set(decision.county_run_id, decision);
    }
  }
  const modelingCountyRuns: ModelingCountyRunOption[] = ((countyRunsData ?? []) as CountyRunModelingOptionRow[]).map(
    (run) => {
      const claimDecision = modelingClaimByCountyRunId.get(run.id) ?? null;
      const displayable = claimDecision
        ? countyRunDisplayableClaim(
            { claimStatus: claimDecision.claim_status, statusReason: claimDecision.status_reason, reasons: [] },
            countyRunValidationFromBasisRow(run)
          )
        : null;

      return {
        id: run.id,
        workspace_id: run.workspace_id,
        project_id: run.project_id ?? null,
        runName: run.run_name,
        geographyLabel: run.geography_label,
        stage: run.stage,
        updatedAt: run.updated_at,
        claimStatus: displayable?.claimStatus ?? null,
        statusReason: displayable?.statusReason ?? null,
        validationSummary: claimDecision?.validation_summary_json ?? null,
        decidedAt: claimDecision?.decided_at ?? null,
      };
    }
  );

  const reports = ((reportsData ?? []) as ReportRow[])
    .filter((report) => (projectFilterId ? report.project_id === projectFilterId : true))
    .map((report) => {
      const packet = packetsById.get(report.id);
      const latestArtifact = packet?.latestArtifact ?? null;
      const evidenceChainSummary = parseStoredEvidenceChainSummary(
        latestArtifact?.metadata_json ?? null
      );
      const scenarioSpineSummary = parseStoredScenarioSpineSummary(
        latestArtifact?.metadata_json ?? null
      );
      const comparisonSnapshotAggregate = parseStoredComparisonSnapshotAggregate(
        latestArtifact?.metadata_json ?? null
      );
      const fundingSnapshot = parseStoredFundingSnapshot(
        latestArtifact?.metadata_json ?? null
      );
      const storedRtpFundingReview = parseStoredRtpFundingReview(
        latestArtifact?.metadata_json ?? null
      );
      const storedRtpPublicReviewSummary = parseStoredRtpPublicReviewSummary(
        latestArtifact?.metadata_json ?? null
      );
      const rtpCycle = Array.isArray(report.rtp_cycles)
        ? report.rtp_cycles[0] ?? null
        : report.rtp_cycles ?? null;
      const packetFreshness = packet?.freshness ?? UNASSESSED_PACKET_FRESHNESS;
      const guidedComparison = packet?.evaluation.guidedComparison;
      const sourceReviewDriftSummary = packet?.evaluation.sourceReviewDriftSummary ?? {
        changedCount: 0, totalCount: 0, labels: [], unassessedLabels: ["Packet evidence unavailable"],
      };
      const grantsFollowThrough = resolveRtpFundingFollowThrough(fundingSnapshot);
      const evidenceChainDigest = describeEvidenceChainSummary(evidenceChainSummary);
      const hasGeneratedArtifact = Boolean(report.latest_artifact_kind || report.generated_at || latestArtifact);
      const packetMetadataUnavailable = packetEvidenceUnavailable(packet) || (hasGeneratedArtifact && !latestArtifact);
      const sourceReviewPosture = describeReportSourceReviewPosture({
        hasGeneratedArtifact,
        packetMetadataUnavailable,
        evidenceSummary: evidenceChainDigest,
        evidenceChainApplies: reportRecordsProjectEvidence(report),
        partialComparison: reportRecordsProjectEvidence(report),
        driftSummary: sourceReviewDriftSummary,
        guidedComparison,
      });
      const reviewNow = packet?.livePlan?.reviewNow;
      const rtpReleaseReviewSummary = storedRtpPublicReviewSummary || (rtpCycle && latestArtifact && packet?.livePlan)
        ? buildRtpReleaseReviewSummary({
            packetFreshnessLabel: packetFreshness.label,
            publicReviewSummary: packet?.livePlan?.publicReview ?? (reviewNow ? null : storedRtpPublicReviewSummary),
            savedSource: latestArtifact?.metadata_json?.sourceContext,
            campaignCounts: packet?.livePlan?.campaignCounts,
            reviewNow,
          })
        : null;
      const project = Array.isArray(report.projects)
        ? report.projects[0] ?? null
        : report.projects ?? null;
      const engagementCampaign = Array.isArray(report.engagement_campaigns)
        ? report.engagement_campaigns[0] ?? null
        : report.engagement_campaigns ?? null;
      const landUsePlan = Array.isArray(report.land_use_plans)
        ? report.land_use_plans[0] ?? null
        : report.land_use_plans ?? null;
      const targetLabel = rtpCycle ? `RTP cycle · ${rtpCycle.title}` : engagementCampaign ? `Campaign · ${engagementCampaign.title}` : landUsePlan ? `Land use plan · ${landUsePlan.title}` : project?.name ?? "No project";
      const comparisonSnapshotDigest = describeComparisonSnapshotAggregate(
        comparisonSnapshotAggregate, calendar
      );
      const grantModelingEvidence =
        project && comparisonSnapshotAggregate && comparisonSnapshotDigest
          ? {
              projectId: project.id,
              comparisonBackedCount: 1,
              leadComparisonReport: {
                id: report.id,
                title: report.title,
                href: `/reports/${report.id}#packet-release-review`,
                packetFreshness,
                comparisonAggregate: comparisonSnapshotAggregate,
                comparisonDigest: comparisonSnapshotDigest,
              },
            }
          : null;
      const grantModelingReadiness = describeProjectGrantModelingReadiness(
        grantModelingEvidence
      );
      const grantModelingSupport = buildGrantDecisionModelingSupport(
        grantModelingEvidence,
        project?.name ?? null
      );

      // This list never reads live funding, so a packet that carries some is not known to be current.
      const fundingUnchecked = Boolean(
        report.project_id && fundingSnapshot && packetFreshness.label === PACKET_FRESHNESS_LABELS.CURRENT
      );

      return {
        ...report,
        latestArtifact,
        packetMetadataUnavailable,
        fundingUnchecked,
        packetWorkStatus: fundingUnchecked
          ? { ...getReportPacketWorkStatus(packetFreshness.label), label: "Compare funding", detail: FUNDING_NOT_CHECKED }
          : getReportPacketWorkStatus(packetFreshness.label),
        project,
        rtpCycle,
        engagementCampaign,
        landUsePlan,
        targetLabel,
        packetFreshness,
        evidenceChainSummary,
        scenarioSpineSummary,
        comparisonSnapshotAggregate,
        comparisonSnapshotDigest,
        fundingSnapshot,
        storedRtpFundingReview,
        storedRtpPublicReviewSummary,
        rtpReleaseReviewSummary,
        evidenceChainDigest,
        sourceReviewDriftSummary,
        sourceReviewPosture,
        fundingDigest: describeFundingSnapshot(fundingSnapshot, calendar),
        grantsFollowThrough,
        grantModelingEvidence,
        grantModelingReadiness,
        grantModelingSupport,
      };
    })
    .sort((left, right) => {
      const freshnessPriority =
        getReportPacketPriority(left.packetFreshness.label) -
        getReportPacketPriority(right.packetFreshness.label);
      if (freshnessPriority !== 0) {
        return freshnessPriority;
      }

      return new Date(right.updated_at).getTime() - new Date(left.updated_at).getTime();
    });
  const generatedCount = reports.filter(
    (report) => report.status === "generated"
  ).length;
  const draftCount = reports.filter(
    (report) => report.status === "draft"
  ).length;
  // The figures, filters, rows, queue and project guidance all ask this one question.
  const matchesFreshness = (report: (typeof reports)[number], filter: ReportFreshnessFilter) =>
    matchesReportFreshnessFilter(filter, report.packetFreshness.label, report.fundingUnchecked);
  const countFreshness = (filter: ReportFreshnessFilter) =>
    reports.filter((report) => matchesFreshness(report, filter)).length;
  const refreshRecommendedCount = countFreshness("refresh");
  const noPacketCount = countFreshness("missing");
  const currentPacketCount = countFreshness("current");
  const evidenceBackedCount = reports.filter(
    (report) => report.evidenceChainDigest?.hasEvidence === true
  ).length;
  const blockedGovernanceCount = reports.filter(
    (report) => Boolean(report.evidenceChainDigest?.blockedGateDetail)
  ).length;
  const comparisonSnapshotVisibleCount = reports.filter(
    (report) => (report.comparisonSnapshotAggregate?.comparisonSnapshotCount ?? 0) > 0
  ).length;
  const unreadablePacketCount = reports.filter((report) => report.packetMetadataUnavailable).length;
  const evidenceTotalsUnavailable = reportsReadFailed || unreadablePacketCount > 0;
  const filteredReports = reports.filter(
    (report) =>
      matchesFreshness(report, selectedFreshnessFilter) &&
      (selectedPostureFilter === "all" || !report.packetMetadataUnavailable) &&
      matchesReportPostureFilter(selectedPostureFilter, {
        hasEvidenceChain: report.evidenceChainDigest?.hasEvidence === true,
        hasComparisonBacked:
          (report.comparisonSnapshotAggregate?.comparisonSnapshotCount ?? 0) > 0,
        hasBlockedGovernance: Boolean(report.evidenceChainDigest?.blockedGateDetail),
      })
  );
  const hasOtherWork = (report: (typeof reports)[number]) =>
    (!report.fundingUnchecked && !matchesFreshness(report, "current")) ||
    Boolean(report.grantsFollowThrough) ||
    Boolean(report.storedRtpFundingReview?.needsAttention) ||
    report.rtpReleaseReviewSummary?.state === "review-loop-open" ||
    report.rtpReleaseReviewSummary?.state === "comment-basis-forming" ||
    Boolean(report.evidenceChainDigest?.blockedGateDetail) ||
    (report.comparisonSnapshotAggregate?.comparisonSnapshotCount ?? 0) > 0;
  // Every current packet with funding stays unchecked here, so those follow the packets with other work.
  const queuedReports = [
    ...reports.filter(hasOtherWork),
    ...reports.filter((report) => report.fundingUnchecked && !hasOtherWork(report)),
  ];
  const reportQueueItems = queuedReports
    .slice(0, 5)
    .map((report) => {
      const { packetWorkStatus } = report;
      const releaseReviewSummary = report.rtpReleaseReviewSummary;
      const grantsFollowThroughFirst =
        packetWorkStatus.key === "release-review" ? report.grantsFollowThrough : null;
      const badges: Array<{ label: string; value?: string | number | null }> = [];
      badges.push({ label: releaseReviewSummary?.label ?? packetWorkStatus.label });
      if (report.packetFreshness.label !== PACKET_FRESHNESS_LABELS.CURRENT) {
        badges.push({ label: report.packetFreshness.label });
      }
      if (report.storedRtpFundingReview?.needsAttention) {
        badges.push({ label: report.storedRtpFundingReview.label });
      }
      if (grantsFollowThroughFirst) {
        badges.push({ label: "Grants follow-through" });
      }
      if ((report.comparisonSnapshotAggregate?.comparisonSnapshotCount ?? 0) > 0) {
        badges.push({
          label: "With comparisons",
          value: report.comparisonSnapshotAggregate?.comparisonSnapshotCount ?? 0,
        });
      }
      if (report.evidenceChainDigest?.blockedGateDetail) {
        badges.push({ label: "Awaiting sign-off" });
      }

      return {
        key: report.id,
        href: grantsFollowThroughFirst
          ? grantsFollowThroughFirst.href
          : getReportNavigationHref(report.id, report.packetFreshness.label),
        title: report.title,
        subtitle: packetWorkStatus.key === "review-evidence"
          ? `First action: ${packetWorkStatus.label.toLowerCase()} for ${report.title}`
          : grantsFollowThroughFirst
            ? `First action: ${grantsFollowThroughFirst.actionLabel.toLowerCase()} in Grants for ${report.title}`
            : report.storedRtpFundingReview?.needsAttention
              ? `First action: review funding for ${report.title}`
              : releaseReviewSummary && releaseReviewSummary.state !== "ready"
                ? `First action: ${releaseReviewSummary.nextActionLabel.toLowerCase()} for ${report.title}`
              : report.evidenceChainDigest?.blockedGateDetail
                ? `First action: check sign-off for ${report.title}`
              : report.fundingUnchecked
                ? `First action: compare funding for ${report.title}`
                : packetWorkStatus.key === "generate-first"
                  ? `First action: generate the first packet for ${report.title}`
                  : packetWorkStatus.key === "refresh"
                    ? `First action: refresh ${report.title}`
                    : `First action: review ${report.title}`,
        detail: packetWorkStatus.key === "review-evidence"
          ? report.packetFreshness.detail
          : (grantsFollowThroughFirst ? grantsFollowThroughFirst.title : null) ??
          report.storedRtpFundingReview?.detail ??
          (releaseReviewSummary ? releaseReviewSummary.detail : null) ??
          report.evidenceChainDigest?.blockedGateDetail ??
          (report.fundingUnchecked ? FUNDING_NOT_CHECKED : null) ??
          ((report.comparisonSnapshotAggregate?.comparisonSnapshotCount ?? 0) > 0 &&
          report.grantModelingEvidence
            ? report.grantModelingSupport.recommendedNextActionSummary
            : (report.comparisonSnapshotAggregate?.comparisonSnapshotCount ?? 0) > 0
              ? `${report.comparisonSnapshotAggregate?.comparisonSnapshotCount ?? 0} saved comparison${(report.comparisonSnapshotAggregate?.comparisonSnapshotCount ?? 0) === 1 ? " can" : "s can"} support grant planning language or prioritization framing for this packet. Treat it as planning support, not proof of award likelihood or a replacement for funding-source review.`
              : packetWorkStatus.detail),
        badges,
      };
    });
  const distinctProjects = new Set(
    reports.map((report) => report.project_id).filter(Boolean)
  ).size;
  const freshnessFilters: Array<{
    value: ReportFreshnessFilter;
    label: string;
    count: number;
    href: string;
  }> = [
    {
      value: "all",
      label: "All packets",
      count: reports.length,
      href: buildReportsFilterHref({
        freshness: "all",
        posture: selectedPostureFilter,
        projectId: projectFilterId,
      }),
    },
    {
      value: "refresh",
      label: "Needs refresh",
      count: refreshRecommendedCount,
      href: buildReportsFilterHref({
        freshness: "refresh",
        posture: selectedPostureFilter,
        projectId: projectFilterId,
      }),
    },
    {
      value: "missing",
      label: PACKET_FRESHNESS_LABELS.NO_PACKET,
      count: noPacketCount,
      href: buildReportsFilterHref({
        freshness: "missing",
        posture: selectedPostureFilter,
        projectId: projectFilterId,
      }),
    },
    {
      value: "current",
      label: PACKET_FRESHNESS_LABELS.CURRENT,
      count: currentPacketCount,
      href: buildReportsFilterHref({
        freshness: "current",
        posture: selectedPostureFilter,
        projectId: projectFilterId,
      }),
    },
    {
      value: "funding",
      label: "Funding not checked",
      count: countFreshness("funding"),
      href: buildReportsFilterHref({
        freshness: "funding",
        posture: selectedPostureFilter,
        projectId: projectFilterId,
      }),
    },
  ];

  const postureFilters: Array<{
    value: ReportPostureFilter;
    label: string;
    count: number;
    href: string;
  }> = [
    {
      value: "all",
      label: "All reports",
      count: reports.length,
      href: buildReportsFilterHref({
        freshness: selectedFreshnessFilter,
        posture: "all",
        projectId: projectFilterId,
      }),
    },
    {
      value: "evidence-backed",
      label: "With evidence",
      count: evidenceBackedCount,
      href: buildReportsFilterHref({
        freshness: selectedFreshnessFilter,
        posture: "evidence-backed",
        projectId: projectFilterId,
      }),
    },
    {
      value: "comparison-backed",
      label: "With comparisons",
      count: comparisonSnapshotVisibleCount,
      href: buildReportsFilterHref({
        freshness: selectedFreshnessFilter,
        posture: "comparison-backed",
        projectId: projectFilterId,
      }),
    },
    {
      value: "governance-hold",
      label: "Awaiting sign-off",
      count: blockedGovernanceCount,
      href: buildReportsFilterHref({
        freshness: selectedFreshnessFilter,
        posture: "governance-hold",
        projectId: projectFilterId,
      }),
    },
    {
      value: "no-evidence",
      label: "No evidence attached",
      count: reports.length - unreadablePacketCount - evidenceBackedCount,
      href: buildReportsFilterHref({
        freshness: selectedFreshnessFilter,
        posture: "no-evidence",
        projectId: projectFilterId,
      }),
    },
  ];

  // Reports are already sorted by the next step and then by most recent update.
  const reportGuidanceByProject = reports.reduce<Record<string, ProjectReportGuidance>>((acc, report) => {
    const projectId = report.project_id;
    if (!projectId) {
      return acc;
    }

    const current =
      acc[projectId] ??
      {
        reportCount: 0,
        refreshRecommendedCount: 0,
        noPacketCount: 0,
        comparisonBackedCount: 0,
        currentPacketCount: 0,
        unavailablePacketCount: 0,
        unassessedPacketCount: 0,
        recommendedReportId: report.id,
        recommendedReportTitle: report.title,
      };

    current.reportCount += 1;
    const finding = report.packetFreshness.label;
    // A missing read cannot establish that a packet is current or absent.
    if (report.packetMetadataUnavailable) {
      current.unavailablePacketCount += 1;
    } else if (matchesFreshness(report, "current")) {
      current.currentPacketCount += 1;
    } else if (finding === PACKET_FRESHNESS_LABELS.NO_PACKET) {
      current.noPacketCount += 1;
    } else if (finding !== PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED) {
      current.unassessedPacketCount += 1;
    }

    // A known change still warrants a refresh if another source is unreadable.
    if (finding === PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED) {
      current.refreshRecommendedCount += 1;
    }
    if ((report.comparisonSnapshotAggregate?.comparisonSnapshotCount ?? 0) > 0) {
      current.comparisonBackedCount += 1;
    }

    acc[projectId] = current;
    return acc;
  }, {});

  return (
    <section className="module-page">
      <PlanningContextStrip context={planningContext} className="mb-4" />
      {/* Internal, membership-gated: the database's own words stay on the page,
          inside the notice's operator disclosure. The public surfaces omit them
          entirely. */}
      <ReadFailureNotice className="mb-4" reads={reads} />
      <PageHeader
        title={navLabel("/reports")}
        description={projectFilterId
          ? `Project reports in ${workspace.name}. Your active workspace stays the same.`
          : "Report packets for your projects, and the evidence each one rests on."}
        actions={
          <>
            {/* The report covers the active workspace, so one project's own
                report list does not offer it. */}
            {projectFilterId ? null : (
              <Button asChild variant="outline">
                <Link href="/reports/project-status">Project status report</Link>
              </Button>
            )}
            {/* The id stays on this wrapper, which the page owns, so the empty
                state's link to #create-report still lands on the button. */}
            {canCreate ? (
              <div id="create-report" className="scroll-mt-24">
                <ReportCreator
                  calendar={calendar}
                  key={projectFilterId ?? membership.workspace_id}
                  projects={projectsData ?? []}
                  projectsUnreadable={projectsReadFailed}
                  initialProjectId={planningContext.status === "active" ? planningContext.project.id : null}
                  runs={runsData ?? []}
                  modelingCountyRuns={modelingCountyRuns}
                  runListLimit={RUN_LIST_LIMIT}
                  countyRunListLimit={COUNTY_RUN_LIST_LIMIT}
                  reportGuidanceByProject={reportGuidanceByProject}
                  safetyIngestOptionsByProject={safetyEvidenceRead.data ?? {}}
                />
              </div>
            ) : null}
          </>
        }
      >
        <FigureRow
          label="Report figures"
          figures={[
            { label: "Reports", value: reportsReadFailed ? null : reports.length, note: reportsReadFailed ? undefined : `${distinctProjects} project${distinctProjects === 1 ? "" : "s"} covered` },
            { label: "Generated", value: reportsReadFailed ? null : generatedCount, note: reportsReadFailed ? undefined : `${currentPacketCount} current` },
            { label: "Needs refresh", value: reportsReadFailed ? null : refreshRecommendedCount },
            { label: "Awaiting sign-off", value: evidenceTotalsUnavailable ? null : blockedGovernanceCount },
          ]}
        />
      </PageHeader>

      <article className="module-section-surface">
        <div className="module-section-header">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[0.5rem] bg-[color:var(--pine)]/10 text-[color:var(--pine)]">
              <FileStack className="h-5 w-5" />
            </span>
            <div className="module-section-heading">
              <h2 className="module-section-title">Report records</h2>
              <p className="module-section-description">Filter by how current the packet is, and by what evidence sits behind it.</p>
            </div>
          </div>
          <div className="module-inline-list">
            {draftCount > 0 ? <span className="module-inline-item"><Sparkles className="h-3 w-3" /> {draftCount} draft{draftCount !== 1 ? "s" : ""}</span> : null}
            {noPacketCount > 0 ? <span className="module-inline-item"><Sparkles className="h-3 w-3" /> {noPacketCount} without packet</span> : null}
          </div>
        </div>

        <div className="mt-5 module-filter-stack">
          <div>
            <p className="module-section-label mb-2">Packet freshness</p>
            <div className="module-filter-rail">
              {freshnessFilters.map((filter) => {
                const active = filter.value === selectedFreshnessFilter;

                return (
                  <Link
                    key={filter.value}
                    href={filter.href}
                    className={["module-filter-link", active ? "is-active" : ""].filter(Boolean).join(" ")}
                  >
                    <span className="module-filter-label">{filter.label}</span>
                    <span className="module-filter-count">{reportsReadFailed ? "Unavailable" : filter.count}</span>
                  </Link>
                );
              })}
            </div>
          </div>
          <div>
            <p className="module-section-label mb-2">Report evidence</p>
            <div className="module-filter-rail">
              {postureFilters.map((filter) => {
                const active = filter.value === selectedPostureFilter;
                const warningActive = active && filter.value === "governance-hold";

                return (
                  <Link
                    key={filter.value}
                    href={filter.href}
                    className={[
                      "module-filter-link",
                      active ? "is-active" : "",
                      warningActive ? "is-warning-active" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  >
                    <span className="module-filter-label">{filter.label}</span>
                    <span className="module-filter-count">
                      {reportsReadFailed ? "Unavailable" : filter.value !== "all" && unreadablePacketCount > 0
                        ? filter.count > 0 ? `${filter.count} known` : "Unavailable"
                        : filter.count}
                    </span>
                  </Link>
                );
              })}
            </div>
          </div>
        </div>
        {unreadablePacketCount > 0 ? (
          <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
            Evidence filters omit reports when their saved evidence cannot be read. Select All reports to review them.
          </p>
        ) : null}
        {!reportsReadFailed ? (
          <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
            Showing {filteredReports.length} of {reports.length} report{reports.length === 1 ? "" : "s"}
            {selectedFreshnessFilter === "all" && selectedPostureFilter === "all"
              ? "."
              : `. Filtered by: ${[
                  selectedFreshnessFilter === "all"
                    ? null
                    : freshnessFilters.find((filter) => filter.value === selectedFreshnessFilter)?.label,
                  selectedPostureFilter === "all"
                    ? null
                    : postureFilters.find((filter) => filter.value === selectedPostureFilter)?.label,
                ]
                  .filter(Boolean)
                  .join(", ")}.`}
          </p>
        ) : null}

        <div className="mt-5">
          <ReportPacketCommandQueue
            title="Report packet queue"
            description="These reports need review or updated files."
            total={queuedReports.length}
            items={reportQueueItems}
            emptyLabel={reportsReadFailed ? "Report queue unavailable." : "No reports need work right now."}
          />
        </div>

        {reports.length === 0 ? (
          <div className="mt-5">
            {/* "No reports yet" invites a planner to create work the workspace
                may already hold. A failed read cannot make that invitation. */}
            <EmptyState
              title={reportsReadFailed ? "Report list unavailable" : "No reports yet"}
              description={reportsReadFailed
                ? "Your reports could not be read, so none are listed. This does not mean there are none. Reload the page before making a new one."
                : !canCreate || !projectsData?.length ? "No reports are available to view here yet."
                : "Reports turns work from across OpenPlan into a shareable document, with every number traceable back to its source. Create your first report to assemble findings for a board, a funder, or the public."}
              action={reportsReadFailed || !canCreate || projectsReadFailed || !projectsData?.length ? undefined : (
                <a href="#create-report" className="inline-flex items-center rounded border border-border px-3 py-1.5 text-sm font-medium text-foreground hover:bg-muted/40">Create a report</a>
              )}
            />
          </div>
        ) : filteredReports.length === 0 ? (
          <div className="mt-5">
            <EmptyState
              title={selectedPostureFilter !== "all" && unreadablePacketCount > 0 ? "No matches found for this filter" : "No reports match this filter"}
              description="Choose another filter, or choose All packets and All reports to see everything."
            />
          </div>
        ) : (
          <div className="mt-5 module-record-list">
            {filteredReports.map((report) => {
              const { packetWorkStatus } = report;
              const freshness = report.fundingUnchecked
                ? { label: "Checked sources match", tone: "neutral" as const, detail: FUNDING_NOT_CHECKED }
                : report.packetFreshness;
              const releaseReviewSummary = report.rtpReleaseReviewSummary;
              const reviewInProgress = packetWorkStatus.key === "release-review" && releaseReviewSummary && releaseReviewSummary.state !== "ready";
              const actionLabel = releaseReviewSummary
                ? releaseReviewSummary.state === "ready"
                  ? "Open release review"
                  : releaseReviewSummary.nextActionLabel
                : report.fundingUnchecked
                  ? "Next action: open this report and compare its funding."
                  : getReportPacketActionLabel(report.packetFreshness.label);

              return (
              <CartographicSelectionLink
                key={report.id}
                href={withPlanningContext(
                  getReportNavigationHref(report.id, report.packetFreshness.label),
                  planningContext.status === "active" ? planningContext.project.id : null
                )}
                className="module-record-row is-interactive group block"
                selection={{
                  kind: "report",
                  title: report.title,
                  kicker: `${formatReportStatusLabel(report.status)} · ${freshness.label}`,
                  avatarChar: report.title[0],
                  meta: [
                    ...(report.project?.name ? [{ label: "project", value: report.project.name }] : []),
                    ...(report.engagementCampaign
                      ? [{ label: "campaign", value: report.engagementCampaign.title }]
                      : []),
                    { label: "next", value: actionLabel.replace(/^Next action: /i, "") },
                  ],
                }}
              >
                <div className="module-record-head">
                  <div className="module-record-main">
                    <div className="module-record-kicker">
                      <StatusBadge tone={reportStatusTone(report.status)}>
                        {formatReportStatusLabel(report.status)}
                      </StatusBadge>
                      <StatusBadge tone={freshness.tone}>{freshness.label}</StatusBadge>
                    </div>
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <h3 className="module-record-title transition group-hover:text-primary">{report.title}</h3>
                        <p className="module-record-stamp shrink-0">Updated {formatWorkspaceRecordTime(report.updated_at, calendar)}</p>
                      </div>
                      <p className="text-sm text-muted-foreground">{freshness.detail}</p>
                      <p className="module-record-summary line-clamp-2">
                        {report.summary || "No summary provided."}
                      </p>
                      <p className="text-label text-muted-foreground">
                        {report.targetLabel}
                        {` · ${formatReportTypeLabel(report.report_type, report.engagement_campaign_id)}`}
                        {report.latest_artifact_kind ? ` · ${report.latest_artifact_kind.toUpperCase()}` : ""}
                        {(report.latestArtifact?.generated_at ?? report.generated_at) ? ` · Generated ${formatWorkspaceRecordTime(report.latestArtifact?.generated_at ?? report.generated_at, calendar)}` : ""}
                        {(report.comparisonSnapshotAggregate?.comparisonSnapshotCount ?? 0) > 0 ? ` · ${report.comparisonSnapshotAggregate!.comparisonSnapshotCount} comparison${report.comparisonSnapshotAggregate!.comparisonSnapshotCount === 1 ? "" : "s"}` : ""}
                      </p>
                    </div>
                  </div>
                  <ArrowRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition group-hover:text-primary" />
                </div>

                <div className="module-record-meta">
                  <span className="module-record-chip">
                    {report.targetLabel}
                  </span>
                  <span className="module-record-chip">Next step {releaseReviewSummary?.label ?? packetWorkStatus.label}</span>
                  <span className="module-record-chip">{actionLabel}</span>
                  {report.evidenceChainSummary && report.evidenceChainSummary.scenarioSetLinkCount > 0 ? (
                    <span className="module-record-chip">
                      {report.evidenceChainSummary.scenarioSetLinkCount} scenario set{report.evidenceChainSummary.scenarioSetLinkCount === 1 ? "" : "s"}
                    </span>
                  ) : null}
                  {report.scenarioSpineSummary ? (
                    report.scenarioSpineSummary.pendingCount > 0 ? (
                      <span className="module-record-chip">Scenario details not available yet</span>
                    ) : (
                      <>
                        {(report.scenarioSpineSummary.assumptionSetCount > 0 || report.evidenceChainSummary?.scenarioSetLinkCount) ? (
                          <span className="module-record-chip">
                            {report.scenarioSpineSummary.assumptionSetCount} assumptions
                          </span>
                        ) : null}
                        {(report.scenarioSpineSummary.dataPackageCount > 0 || report.evidenceChainSummary?.scenarioSetLinkCount) ? (
                          <span className="module-record-chip">
                            {report.scenarioSpineSummary.dataPackageCount} packages
                          </span>
                        ) : null}
                        {(report.scenarioSpineSummary.indicatorSnapshotCount > 0 || report.evidenceChainSummary?.scenarioSetLinkCount) ? (
                          <span className="module-record-chip">
                            {report.scenarioSpineSummary.indicatorSnapshotCount} indicators
                          </span>
                        ) : null}
                      </>
                    )
                  ) : null}
                  {report.comparisonSnapshotAggregate &&
                  report.comparisonSnapshotAggregate.comparisonSnapshotCount > 0 ? (
                    <>
                      <span className="module-record-chip">
                        {report.comparisonSnapshotAggregate.comparisonSnapshotCount} saved comparison{report.comparisonSnapshotAggregate.comparisonSnapshotCount === 1 ? "" : "s"}
                      </span>
                      <span className="module-record-chip">
                        {report.comparisonSnapshotAggregate.indicatorDeltaCount} indicator{report.comparisonSnapshotAggregate.indicatorDeltaCount === 1 ? "" : "s"} compared
                      </span>
                      {report.grantModelingReadiness ? (
                        <span className="module-record-chip">{report.grantModelingReadiness.label}</span>
                      ) : null}
                      {report.grantModelingEvidence ? (
                        <span className="module-record-chip">
                          Suggested {titleize(report.grantModelingSupport.recommendedDecisionState)}
                        </span>
                      ) : null}
                    </>
                  ) : null}
                  {report.fundingSnapshot ? (
                    <>
                      <span className="module-record-chip">
                        {report.fundingSnapshot.label}
                      </span>
                      {(report.fundingSnapshot.unfundedAfterLikelyAmount ?? 0) > 0 ? (
                        <span className="module-record-chip">
                          Uncovered {report.fundingSnapshot.gapAtMost ? "at most " : ""}{formatMoney(report.fundingSnapshot.unfundedAfterLikelyAmount, { precision: "auto" })}, {GAP_LEAVES_OUT}
                        </span>
                      ) : report.fundingSnapshot.hasTargetNeed &&
                        report.fundingSnapshot.unfundedAfterLikelyAmount === null ? (
                        <span className="module-record-chip">Funding gap unknown</span>
                      ) : null}
                    </>
                  ) : null}
                  {report.latestArtifact?.generated_at ?? report.generated_at ? (
                    <span className="module-record-chip">
                      Generated {formatWorkspaceRecordTime(report.latestArtifact?.generated_at ?? report.generated_at, calendar)}
                    </span>
                  ) : null}
                </div>

                {/* Two lines instead of four boxes (October 10, 2026). The
                    whole card is a link, so the packet, evidence and funding
                    detail lives on the report page it opens. */}
                <div className="mt-3 grid gap-1.5 text-sm">
                  {/* Why a packet is or is not current stays on the row: the
                      changed sources and a failed evidence read are the facts
                      that decide whether to rebuild. */}
                  {(report.fundingUnchecked || reviewInProgress) && report.sourceReviewPosture.state === "ready" ? null : (
                    <p className="flex flex-wrap items-center gap-2">
                      <StatusBadge tone={report.sourceReviewPosture.state === "ready" ? "success" : "warning"}>
                        {report.sourceReviewPosture.label}
                      </StatusBadge>
                      <span className="text-foreground/90">{report.sourceReviewPosture.headline}</span>
                      {report.project_id && report.fundingSnapshot ? (
                        <span className="text-muted-foreground">Funding is compared in the report.</span>
                      ) : null}
                      {report.sourceReviewPosture.changedSourceText ? (
                        <span className="text-muted-foreground">
                          Changed sources: {report.sourceReviewPosture.changedSourceText}.
                        </span>
                      ) : null}
                    </p>
                  )}
                  {report.sourceReviewPosture.state === "ready" ? null : (
                    <p className="text-muted-foreground">{report.sourceReviewPosture.detail}</p>
                  )}
                  {report.fundingUnchecked || reviewInProgress ? null : <p className="text-muted-foreground">{packetWorkStatus.label}</p>}
                  {report.comparisonSnapshotAggregate?.comparisonSnapshotCount ? (
                    <p className="text-muted-foreground">
                      Grant release review: {report.grantModelingEvidence ? report.grantModelingReadiness?.label ?? "No visible support" : "Saved comparisons attached"}.
                      {" "}Planning support only, not proof of award likelihood or a replacement for funding-source review.
                    </p>
                  ) : null}
                  <p className="text-muted-foreground">
                    {report.packetMetadataUnavailable
                      ? "Funding information could not be checked."
                      : report.fundingDigest?.headline ?? report.storedRtpFundingReview?.label ?? "The latest packet has no funding figures."}
                    {report.grantsFollowThrough ? ` ${report.grantsFollowThrough.actionLabel} in Grants.` : ""}
                  </p>
                </div>
              </CartographicSelectionLink>
              );
            })}
          </div>
        )}
      </article>

    </section>
  );
}
