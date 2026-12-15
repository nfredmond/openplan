import { currentModelResultRows } from "@/lib/models/attempt-output-read";
import { loadReportPacketFreshness, packetEvidenceUnavailable, UNASSESSED_PACKET_FRESHNESS } from "@/lib/reports/packet-freshness-loader";
import { notFound, redirect } from "next/navigation";
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { CartographicSurfaceWide } from "@/components/cartographic/cartographic-surface-wide";
import { WorkspaceMembershipRequired } from "@/components/workspaces/workspace-membership-required";
import { ProjectRecordComposer } from "@/components/projects/project-record-composer";
import { ProjectEstimatedCostEditor } from "@/components/projects/project-estimated-cost-editor";
import { buildStageGateRunOptions, type StageGateEvidenceRunRow } from "./_components/_helpers";
import { summarizeBillingInvoiceRecords } from "@/lib/invoicing/invoice-records";
import { buildGrantDecisionModelingSupport, describeProjectGrantModelingReadiness } from "@/lib/grants/modeling-evidence";
import { buildAerialProjectPosture, describeAerialProjectPosture } from "@/lib/aerial/public";
import { loadAerialMissionsAndPackagesForProject, loadAerialProjectPosture } from "@/lib/aerial/queries";
import { buildProjectBudgetSnapshot, type DeliverableBudgetSummary } from "@/lib/projects/budget";
import { loadProjectBudgetInputs, projectDeliverableReadState, type ProjectBudgetQuerySupabaseLike } from "@/lib/projects/budget-queries";
import { buildProjectControlsSummary } from "@/lib/projects/controls";
import { awardForNextObligation, buildProjectFundingStackSummary } from "@/lib/projects/funding";
import { buildProjectSpineCrosslinkSummary, geographyLaneInput } from "@/lib/projects/project-spine-crosslinks";
import { buildProjectSpineReadinessRollup } from "@/lib/projects/spine-readiness";
import {
  describeComparisonSnapshotAggregate,
  describeEvidenceChainSummary,
  getReportNavigationHref,
  getReportPacketPriority,
  parseStoredComparisonSnapshotAggregate,
  parseStoredEvidenceChainSummary,
} from "@/lib/reports/catalog";
import type { PacketFreshnessStanding } from "@/lib/reports/packet-freshness-rules";
import { PACKET_FRESHNESS_LABELS } from "@/lib/reports/packet-labels";
import { loadReportRunCitationLinksForReports, resolveCitedRuns } from "@/lib/reports/run-citations";
import { RTP_EVIDENCE_KPI_NAMES, loadRtpEvidenceRunDisclosures, summarizeRtpModelingEvidence, type RtpEvidenceSupabaseLike, type RtpModelingEvidenceKpiRow } from "@/lib/rtp/modeling-evidence";
import { COVERAGE_STATE_COPY } from "@/lib/safety/client-types";
import { SAFETY_CRASH_EVIDENCE_INGEST_PROJECTION, type SafetyCrashEvidenceSupabaseLike } from "@/lib/safety/crash-evidence";
import { loadProjectRtpSafetyEvidence } from "@/lib/rtp/safety-evidence";
import { POSTGREST_NO_ROWS_MATCHED } from "@/lib/http/write-outcome";
import { StateBlock } from "@/components/ui/state-block";
import { PageTabNav } from "@/components/ui/page-tab-nav";
import { PageTabPanel } from "@/components/ui/page-tab-panel";
import { PAGE_TAB_QUERY_KEY, resolvePageTab } from "@/lib/ui/page-tabs";
import { buildProjectTabs } from "./_components/_tabs";
import { ReadFailureLog } from "@/lib/ui/read-failures";
import { collectUnlessPending, laneOutcome, laneRows, looksLikePendingSchema } from "./_components/_read-lanes";
import { countedReadWithheldReason, loadObligationCompletedOnByAwardId } from "./_components/_funding-reads";
import { loadEngagementCampaignsCoveringProject } from "@/lib/engagement/campaign-projects";
import { compareDateValues, invoicePriority, latestKnownDate, milestonePriority, submittalPriority } from "./_components/_ordering";
import { isDeadlinePast } from "@/lib/work/deadlines";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { loadProjectAssigneeRoster } from "@/lib/projects/assignee-roster";
import { resolveRtpPriorityFrameworkForWorkspace } from "@/lib/rtp/priority-framework-binding";
import { loadRtpHorizonBandsByCycle } from "@/lib/rtp/financial-element-queries";
import { loadProjectStageGateBoard, type StageGateDecisionQuerySupabaseLike } from "@/lib/stage-gates/decision-queries";
import { resolveBoundStageGateTemplate } from "@/lib/stage-gates/bound-template";
import { buildProjectTimelineItems } from "./_components/_timeline";
import { loadProjectDocumentsLane } from "./_components/_documents-lane";
import { ProjectDocumentsPanel } from "./_components/project-documents-panel";
import { buildProjectReportQueueItems } from "./_components/_report-queue";
import {
  loadProjectRecordLanes,
  loadProjectScheduleLanes,
  type ProjectRecordLaneSupabaseLike,
} from "./_components/_record-lanes";
import { ProjectUnreadableNotice } from "./_components/project-unreadable-notice";
import { ProjectBudgetPanel } from "./_components/project-budget-panel";
import { ProjectFundingPanel } from "./_components/project-funding-panel";
import { ProjectDeliveryBoard } from "./_components/project-delivery-board";
import { ProjectRiskAndDecisionLog } from "./_components/project-risk-decision-log";
import { ProjectEvidenceAndActivity } from "./_components/project-evidence-activity";
import { ProjectOverviewTab, ProjectContracts } from "./_components/project-overview-tab";
import { ProjectInvoiceRegister } from "./_components/project-invoice-register";
import { ProjectActivityTimeline } from "./_components/project-activity-timeline";
import { ProjectMapPresencePanel } from "./_components/project-map-presence-panel";
import { ProjectJurisdictionReadiness } from "./_components/project-jurisdiction-readiness";
import { placeIdentityOnly } from "@/lib/geographies/place-of-record";
import { placeOfRecordFromProject } from "@/lib/projects/project-place";
import {
  CORRIDOR_COLUMNS,
  serializeProjectCorridor,
  type ProjectCorridorRow,
} from "@/lib/cartographic/project-corridor-record";
import { deriveHomeMapView, HOME_GEOGRAPHY_VIEW_COLUMNS, homeGeographyLabel, parseWorkspaceHomeGeography } from "@/lib/workspaces/home-geography";
import { canAccessWorkspaceAction } from "@/lib/auth/role-matrix";
import type {
  BillingInvoiceRow,
  FundingAwardRow,
  FundingOpportunityRow,
  LinkedDatasetItem,
  ProjectFundingProfileRow,
  ProjectReportRow,
  ProjectRow,
  ProjectRtpLinkRow,
  ProjectSafetyIngestRow,
  RecentRun,
  RtpCycleRow,
  TimelineItem,
  WorkspaceRow,
} from "./_components/_types";
import { isUuid } from "@/lib/uuid";
import { loadProjectRecordForRequest } from "./_components/project-record-for-request";

// The project shows up to four reports. Only a complete, scoped response can
// establish that the list is empty or that every packet in that sample is current.
async function recentProjectReports(
  client: Awaited<ReturnType<typeof createClient>>,
  project: { id: string; workspace_id: string }
) {
  const unavailable = { data: [], count: null, error: { message: "The recent report list could not be verified." } };
  try {
    const result = await client
      .from("reports")
      .select(
        "id, workspace_id, project_id, title, summary, report_type, status, updated_at, generated_at, latest_artifact_kind",
        { count: "exact" }
      )
      .eq("workspace_id", project.workspace_id)
      .eq("project_id", project.id)
      .order("updated_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(4);
    if (result.error) return { ...unavailable, error: result.error };
    const { data, count } = result;
    if (count === null || !Number.isSafeInteger(count) || count < 0 || !Array.isArray(data) ||
        data.length !== Math.min(4, count)) return unavailable;
    const ids = new Set<string>();
    for (const row of data) {
      if (row?.workspace_id !== project.workspace_id || row.project_id !== project.id ||
          typeof row.id !== "string" || !row.id.trim() || ids.has(row.id)) return unavailable;
      ids.add(row.id);
    }
    return result;
  } catch {
    return unavailable;
  }
}

// A pending COLUMN is a pending schema too, and looksLikePendingSchema used to
// recognise only a pending TABLE. PostgREST answers a select naming a column the
// deployed schema lacks with `column funding_awards.closure_basis does not
// exist` (42703), which matched none of the table-shaped alternatives — so every
// read on this page that outruns the database returned `data: null` with its
// `*Pending` flag false, and the lane rendered its empty state: "No funding
// awards are recorded for this project yet." over a project that has several.
// An absence stated as a fact, produced by the page asking for more than the
// database carries. The column form is what the rest of the repo already treats
// as pending (src/lib/grants/pursuit.ts, src/lib/stage-gates/decision-queries.ts).

export default async function ProjectDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  /**
   * Optional so a caller that renders the page without a query string — Next's
   * own prefetch, and the page's tests — still type-checks. Absent resolves to
   * the default tab, which is the same thing an unrecognised tab does.
   */
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { projectId } = await params;
  if (!isUuid(projectId)) notFound();
  const resolvedSearchParams = searchParams ? await searchParams : {};
  const requestedTab = resolvedSearchParams[PAGE_TAB_QUERY_KEY];
  const supabase = await createClient();

  // The user, the workspace membership and the project row come from one
  // request-cached read shared with `layout.tsx`, which answers 404 for an
  // absent project before `loading.tsx` starts the stream.
  const { user, membership, projectResult } = await loadProjectRecordForRequest(projectId);

  if (!user) {
    redirect("/sign-in");
  }

  if (!membership || !projectResult) {
    return (
      <WorkspaceMembershipRequired
        moduleLabel="Project workbench"
        title="Project access needs a workspace"
        description="Projects belong to a workspace. You are signed in, but your account is not in one yet. Reload, or ask an owner or admin to add you to the workspace that owns this project."
        primaryHref="/projects"
        primaryLabel="Back to projects"
      />
    );
  }

  // The project row is read through the caller's RLS client (see
  // `loadProjectRecordForRequest`): the projects_read policy already
  // restricts this SELECT to workspaces the caller is a member of, so a
  // non-member gets no row and falls through to notFound() below. There is no
  // separate "must equal my CURRENT workspace" check — that older gate stranded
  // every project outside the newest-first current workspace (all of a
  // multi-workspace member's other projects, and every project created before
  // the workspace-per-project fork was removed). Access = membership of the
  // project's own workspace, which RLS enforces; the page scopes every
  // subsequent query to project.workspace_id, not the current one.
  const projectData = projectResult.data ?? null;

  // A 404 IS A CLAIM, AND A FAILED READ MAY NOT MAKE IT. `.single()` reports
  // "no row matched" as PGRST116 with a null row — that is a genuine absence
  // (including the RLS case: a non-member simply sees no row), and notFound()
  // is the truthful answer. Any OTHER error is the query FAILING, and "this
  // project does not exist" is a different fact from "this project could not be
  // read". Both used to arrive here as `data: null` and both rendered as a
  // 404, so a dropped column or a broken policy told a planner their project
  // was gone. The distinction is drawn on the error, never on the empty row.
  if (!projectData) {
    if (projectResult.error && projectResult.error.code !== POSTGREST_NO_ROWS_MATCHED) {
      return <ProjectUnreadableNotice message={projectResult.error.message} />;
    }

    notFound();
  }

  const project = projectData as ProjectRow;

  // Project controls follow the workspace that owns the RLS-readable project.
  // The active workspace remains the navigation context, not write authority.
  const projectMembershipResult = await supabase.from("workspace_members").select("role").eq("workspace_id", project.workspace_id).eq("user_id", user.id).maybeSingle();
  const projectRole = projectMembershipResult.error ? null : projectMembershipResult.data?.role;

  // Every optional read on this page registers here so an empty panel can be
  // told apart from a panel whose query failed. See src/lib/ui/read-failures.ts.
  const reads = new ReadFailureLog();
  reads.check("your role in this project's workspace", projectMembershipResult);

  // Older installations can still identify their template without the home
  // geography columns. Never infer one from an unreadable or unrelated row.
  const workspaceCoreColumns = "id, name, slug, stage_gate_template_id, stage_gate_template_version, created_at";
  const readWorkspace = async (columns: string) => {
    try {
      return await supabase.from("workspaces").select(columns).eq("id", project.workspace_id).single();
    } catch {
      return { data: null, error: { message: "Workspace details unavailable" } };
    }
  };
  const extended = await readWorkspace(`${workspaceCoreColumns}, stage_gate_template_selection, ${HOME_GEOGRAPHY_VIEW_COLUMNS}`);
  const workspaceRead = extended.error ? await readWorkspace(workspaceCoreColumns) : extended;
  const row = workspaceRead.data as WorkspaceRow | null;
  const workspaceData = !workspaceRead.error && row?.id === project.workspace_id ? row : null;
  const { binding: stageGateBinding, unavailableReason: reviewUnavailableReason } =
    resolveBoundStageGateTemplate(workspaceData, workspaceRead.error);

  // The project's own corridors, for the backdrop-presence panel. Read through
  // the pending-schema fallback like every other optional table on this page, so
  // a deployment that has not applied the corridor migration renders a stated
  // limitation rather than an error.
  const projectCorridorResult = await supabase
    .from("project_corridors")
    .select(CORRIDOR_COLUMNS)
    .eq("project_id", project.id)
    .order("created_at", { ascending: true });

  const corridorLane = laneOutcome(reads, "corridors drawn on this project", projectCorridorResult);
  const projectCorridorsPending = corridorLane.pending;
  const projectCorridors = (corridorLane.rows as ProjectCorridorRow[]).map(serializeProjectCorridor);

  // Open the picker over the workspace's own geography when it has one. A null
  // here is the point: the component falls back to the neutral continental view
  // rather than showing an unset workspace somebody else's town.
  const workspaceHomeGeography = parseWorkspaceHomeGeography(workspaceData);
  const projectMapHomeView = deriveHomeMapView(workspaceHomeGeography);
  // Named so an unset project can state the REAL fallback instead of inventing one.
  const workspaceHomeGeographyLabel = homeGeographyLabel(workspaceHomeGeography);

  const projectRtpLinkResult = await supabase
    .from("project_rtp_cycle_links")
    .select("id, rtp_cycle_id, portfolio_role, priority_rationale, priority_scores, evidence_model_run_id, horizon_band_id, estimated_cost, cost_basis_year, created_at")
    .eq("project_id", project.id)
    .order("created_at", { ascending: false });

  const rtpLinkLane = laneOutcome(reads, "RTP cycles this project is linked to", projectRtpLinkResult);
  const projectRtpLinkRows = rtpLinkLane.rows as ProjectRtpLinkRow[];
  const projectRtpLinksPending = rtpLinkLane.pending;

  const linkedRtpCycleIds = projectRtpLinkRows.map((item) => item.rtp_cycle_id);
  const linkedRtpCyclesResult = linkedRtpCycleIds.length
    ? await supabase
        .from("rtp_cycles")
        .select("id, title, status, geography_label, horizon_start_year, horizon_end_year")
        .in("id", linkedRtpCycleIds)
    : { data: [], error: null };
  const linkedRtpCycleLane = laneOutcome(reads, "the linked RTP cycles themselves", linkedRtpCyclesResult);
  const linkedRtpCyclesPending = linkedRtpCycleLane.pending;
  const linkedRtpCycles = linkedRtpCycleLane.rows as RtpCycleRow[];

  const workspaceRtpCyclesResult = await supabase
    .from("rtp_cycles")
    .select("id, title, status, geography_label, horizon_start_year, horizon_end_year")
    .eq("workspace_id", project.workspace_id)
    .order("updated_at", { ascending: false });
  const workspaceRtpCycleLane = laneOutcome(reads, "this workspace's RTP cycles", workspaceRtpCyclesResult);
  const workspaceRtpCyclesPending = workspaceRtpCycleLane.pending;
  const workspaceRtpCycles = workspaceRtpCycleLane.rows as RtpCycleRow[];

  // RTP "why" engine: attributed modeling evidence. Load the workspace's succeeded
  // runs for the evidence-run picker, plus the VMT/GHG KPIs of any run already
  // attached to an RTP entry (the run is always named alongside its numbers).
  const evidenceRunIds = Array.from(
    new Set(projectRtpLinkRows.map((link) => link.evidence_model_run_id).filter((id): id is string => Boolean(id)))
  );
  const [availableRunsResult, evidenceKpisResult] = await Promise.all([
    supabase
      .from("model_runs")
      .select("id, run_title, engine_key, status, created_at")
      .eq("workspace_id", project.workspace_id)
      .eq("status", "succeeded").order("created_at", { ascending: false }).limit(50),
    evidenceRunIds.length
      ? supabase
          .from("model_run_kpis")
          .select("id, run_id, attempt_id, kpi_name, value, geometry_ref")
          .in("run_id", evidenceRunIds)
          .in("kpi_name", [...RTP_EVIDENCE_KPI_NAMES])
      : Promise.resolve({ data: [], error: null }),
  ]);
  const availableRunRows = laneRows(reads, "model runs available as evidence", availableRunsResult) as StageGateEvidenceRunRow[];
  // Engine + status + claim tier for every offered and cited run — even one outside
  // the 50-succeeded-run picker window. Disclosure only; nothing here writes a tier.
  const evidenceDisclosures = await loadRtpEvidenceRunDisclosures(supabase as unknown as RtpEvidenceSupabaseLike, evidenceRunIds, { knownRuns: availableRunRows });
  const availableModelRuns = evidenceDisclosures.pickerRuns;
  const runTitleById = evidenceDisclosures.titleByRunId;
  const currentKpis = evidenceKpisResult.error ? { data: [], error: evidenceKpisResult.error }
    : await currentModelResultRows(supabase, project.workspace_id, evidenceRunIds, "kpi", evidenceKpisResult.data ?? [], false, RTP_EVIDENCE_KPI_NAMES);
  const evidenceKpiRows = currentKpis.data as RtpModelingEvidenceKpiRow[];
  // A failed read renders as "could not be read", never "No VMT/GHG KPIs".
  const evidenceKpiOptions = { kpiReadFailed: Boolean(evidenceKpisResult.error || currentKpis.error) };
  const modelingEvidenceByRunId = new Map(
    evidenceRunIds.map((runId) => [runId, summarizeRtpModelingEvidence(runId, runTitleById.get(runId) ?? null, evidenceKpiRows, evidenceKpiOptions)])
  );

  // The periods each linked plan declares, so a programmed cost can be assigned
  // to one. Loaded through the shared helper because the options offered
  // against a link must come from THAT link's own cycle.
  const rtpHorizonBands = await loadRtpHorizonBandsByCycle(
    supabase as unknown as Parameters<typeof loadRtpHorizonBandsByCycle>[0],
    linkedRtpCycleIds
  );
  laneOutcome(reads, "the horizon periods of the linked plans", rtpHorizonBands.result);

  const rtpCycleById = new Map(linkedRtpCycles.map((cycle) => [cycle.id, cycle]));
  const existingRtpLinks = projectRtpLinkRows
    .map((link) => {
      const cycle = rtpCycleById.get(link.rtp_cycle_id);
      if (!cycle) return null;
      return {
        id: link.id,
        rtpCycleId: cycle.id,
        title: cycle.title,
        status: cycle.status,
        geographyLabel: cycle.geography_label,
        horizonStartYear: cycle.horizon_start_year,
        horizonEndYear: cycle.horizon_end_year,
        portfolioRole: link.portfolio_role,
        priorityRationale: link.priority_rationale,
        priorityScores: link.priority_scores ?? {},
        evidenceModelRunId: link.evidence_model_run_id ?? null,
        modelingEvidence: link.evidence_model_run_id
          ? modelingEvidenceByRunId.get(link.evidence_model_run_id) ?? null
          : null,
        evidenceRunDisclosure: link.evidence_model_run_id ? evidenceDisclosures.disclosureFor(link.evidence_model_run_id) : null,
        horizonBandId: link.horizon_band_id ?? null,
        estimatedCost: link.estimated_cost ?? null,
        costBasisYear: link.cost_basis_year ?? null,
        horizonBands: rtpHorizonBands.byCycleId.get(cycle.id) ?? [],
      };
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item));

  // The documents lane: the posture header's exact KB head-count (null on any
  // failed read, never zero) plus the project's slice of the Document Library,
  // with per-source read outcomes, and the estimate's exact linked source.
  const documentsLane = await loadProjectDocumentsLane(supabase, project.id, project.workspace_id, project.estimated_cost_source_document_id);

  // Prefer runs attributed to THIS project (run-provenance migration). A
  // deployment without the project_id column falls back to the workspace-wide
  // recency view this page always had — attribution is additive, not required.
  const projectRunsResult = await supabase
    .from("runs")
    .select("id, title, created_at, summary_text")
    .eq("project_id", project.id)
    .order("created_at", { ascending: false })
    .limit(5);
  // Falling back is fine; falling back SILENTLY is not. When the attributed read
  // fails for anything but a pending column, this page stops knowing how much
  // analysis belongs to THIS project — the workspace-recency list that replaces
  // it answers a different question — so the failure is disclosed and the
  // analysis lane refuses rather than counting the substitute as project work.
  const projectRunsPending = looksLikePendingSchema(projectRunsResult.error?.message);
  const projectRunsReadFailed = collectUnlessPending(reads, "analysis runs attributed to this project", projectRunsResult);
  const projectRunsAvailable = !projectRunsResult.error;
  const attributedRuns = projectRunsAvailable ? (projectRunsResult.data ?? []) : [];

  const recentRunsResult =
    attributedRuns.length > 0
      ? projectRunsResult
      : await supabase
          .from("runs")
          .select("id, title, created_at, summary_text")
          .eq("workspace_id", project.workspace_id)
          .order("created_at", { ascending: false })
          .limit(5);
  const recentRunLane = laneOutcome(reads, "recent analysis runs for this project", recentRunsResult);
  const recentRunsPending = recentRunLane.pending;
  const recentRuns = recentRunLane.rows as RecentRun[];

  // Worker model runs attributed to this project — counted for the spine
  // crosslink board. THE ZERO WAS THE DEFECT: `error ? 0 : rows.length` is the
  // whole read-failure-as-absence class in one line, and this count is the only
  // input distinguishing "no worker run is bound to this project" from "the
  // model_runs read failed". A zero here, with no attributed analysis runs
  // either, makes the analysis lane say "No analysis link · Add a model run".
  const projectModelRunsResult = await supabase
    .from("model_runs")
    .select("id")
    .eq("project_id", project.id)
    .limit(50);
  const projectModelRunsPending = looksLikePendingSchema(projectModelRunsResult.error?.message);
  const projectModelRunsReadFailed = collectUnlessPending(reads, "model runs attributed to this project", projectModelRunsResult);
  const projectModelRunCount = projectModelRunsResult.error
    ? 0
    : (projectModelRunsResult.data ?? []).length;

  const projectReportResult = await recentProjectReports(supabase, project);
  const projectReportLane = laneOutcome(reads, "report packets linked to this project", projectReportResult);
  const projectReportsPending = projectReportLane.pending;
  const projectReportData = projectReportsPending || projectReportLane.failed ? [] : projectReportLane.rows;
  const projectReportCount = projectReportsPending ? 0 : projectReportResult.count;

  const scenarioSetsResult = await supabase
    .from("scenario_sets")
    .select("id, title, status, planning_question, updated_at")
    .eq("project_id", project.id)
    .order("updated_at", { ascending: false })
    .limit(8);
  const scenarioSetLane = laneOutcome(reads, "this project's scenario sets", scenarioSetsResult);
  const scenarioSets = scenarioSetLane.rows as Array<{
        id: string;
        title: string;
        status: string;
        planning_question: string | null;
        updated_at: string;
      }>;
  const scenarioSetsPending = scenarioSetLane.pending;
  const scenarioSetIds = scenarioSets.map((set) => set.id);
  const scenarioEntriesResult = scenarioSetIds.length
    ? await supabase
        .from("scenario_entries")
        .select("id, scenario_set_id, entry_type, status, attached_run_id")
        .in("scenario_set_id", scenarioSetIds)
    : { data: [], error: null };
  const scenarioEntryLane = laneOutcome(reads, "this project's scenario entries", scenarioEntriesResult);
  const scenarioEntries = scenarioEntryLane.rows as Array<{
        id: string;
        scenario_set_id: string;
        entry_type: string;
        status: string;
        attached_run_id: string | null;
      }>;
  const scenarioEntriesPending = scenarioEntryLane.pending;

  const stageGateBoard = stageGateBinding
    ? await loadProjectStageGateBoard(supabase as unknown as StageGateDecisionQuerySupabaseLike, {
        workspaceId: project.workspace_id,
        projectId: project.id,
        templateId: stageGateBinding.templateId,
      })
    : null;
  const recentGateDecisions = stageGateBoard?.decisions ?? [];
  const stageGateSummary = stageGateBoard?.summary ?? null;

  // The two dated control lanes. Projections, caps and the pending-vs-failed
  // distinction all live in the loader — see _record-lanes.ts.
  const {
    milestones,
    milestonesPending: projectMilestonesPending,
    milestonesReadFailed: projectMilestonesReadFailed,
    submittals,
    submittalsPending: projectSubmittalsPending,
    submittalsReadFailed: projectSubmittalsReadFailed,
  } = await loadProjectScheduleLanes(
    supabase as unknown as ProjectRecordLaneSupabaseLike,
    project.id,
    reads
  );

  // Read every budget source from one caller-scoped snapshot. The server
  // retains the deliverable schema fallbacks and classifies each source error.
  const budgetInputs = await loadProjectBudgetInputs(
    supabase as unknown as ProjectBudgetQuerySupabaseLike,
    project.id
  );
  // Disclose failed sources and withhold financial totals and pace until the
  // full financial input is readable. Missing assignee alone is not a money gap.
  budgetInputs.readFailures.forEach((failure) => reads.check(failure.label, { error: failure }));
  const budgetInputsUnavailable = Object.values(budgetInputs.unreadable).some(Boolean) ||
    Object.entries(budgetInputs.pending).some(([key, pending]) => key !== "deliverableAssigneeColumn" && pending);
  const projectBudgetSnapshot = buildProjectBudgetSnapshot({
    project: { budget_amount: budgetInputs.statedBudgetAmount },
    deliverables: budgetInputs.deliverables,
    spendEntries: budgetInputs.spendEntries,
    billedLines: budgetInputs.billedLines,
  });
  const budgetSummaryByDeliverableId = new Map<string, DeliverableBudgetSummary>(
    (budgetInputsUnavailable ? [] : projectBudgetSnapshot.deliverables)
      .filter((summary): summary is DeliverableBudgetSummary & { deliverableId: string } => Boolean(summary.deliverableId))
      .map((summary) => [summary.deliverableId, summary])
  );
  // The board and timeline keep their original six-row recency window; the
  // budget snapshot above deliberately sees the full deliverable list.
  const deliverables = budgetInputs.deliverables.slice(0, 6);
  const deliverableReadState = projectDeliverableReadState(budgetInputs);

  // WHO IS ON THIS TEAM, so an assignee id on a deliverable, milestone,
  // submittal or issue becomes a person. Service role behind the loader's own
  // caller-membership check, and a failed read comes back as an explicit
  // failure rather than an empty team — see src/lib/projects/assignee-roster.ts
  // for why those two must not be conflated.
  const assigneeRoster = await loadProjectAssigneeRoster(
    createServiceRoleClient(),
    user.id,
    project.workspace_id,
    reads
  );

  // The four narrative record lanes, each of which renders its own
  // "No X recorded yet." and feeds a header count. See _record-lanes.ts for why
  // they carry an explicit per-lane failure flag rather than an empty array.
  const {
    risks,
    issues,
    decisions,
    meetings,
    risksReadFailed,
    issuesReadFailed,
    decisionsReadFailed,
    meetingsReadFailed,
  } = await loadProjectRecordLanes(
    supabase as unknown as ProjectRecordLaneSupabaseLike,
    project.id,
    reads
  );

  // A campaign covers this project either as its LEAD (`project_id`) or as a
  // member of its coverage set (engagement_campaign_projects, 20260810000003).
  // The loader owns the coverage read, its deploy-window tolerance, and the
  // disclosure of a real coverage failure — see campaign-projects.ts.
  const engagementCampaignsResult = await loadEngagementCampaignsCoveringProject(supabase, project.id, reads);
  const engagementCoverageReadFailed = reads.all.some(failure => failure.label === "campaigns covering this project");
  const engagementCampaignLane = laneOutcome(reads, "engagement campaigns for this project", engagementCampaignsResult);
  const engagementCampaigns = engagementCampaignLane.rows as Array<{
        id: string;
        title: string;
        status: string;
        updated_at: string;
        created_at: string;
      }>;
  const engagementCampaignIds = engagementCampaigns.map((campaign) => campaign.id);
  const engagementItemsResult = engagementCampaignIds.length
    ? await supabase
        .from("engagement_items")
        .select("campaign_id, updated_at, created_at")
        .in("campaign_id", engagementCampaignIds)
        .order("updated_at", { ascending: false })
        .limit(20)
    : { data: [], error: null };
  const engagementItems = laneRows(reads, "public comments on this project", engagementItemsResult) as Array<{
        campaign_id: string;
        updated_at: string;
        created_at: string;
      }>;

  // caltrans_posture stays selected as the legacy read fallback for rows that
  // predate the reimbursement-profile backfill (20260727000009).
  const projectInvoiceSelectLegacy =
    "id, funding_award_id, invoice_number, consultant_name, billing_basis, status, invoice_date, due_date, amount, retention_percent, retention_amount, net_amount, award_handoff_revision_id, currency_code, handoff_applicable_revision_id, supporting_docs_status, submitted_to, caltrans_posture, notes, over_ceiling_note, created_at, funding_awards(id, title)";
  const projectInvoiceSelect = projectInvoiceSelectLegacy.replace(
    "caltrans_posture,",
    "caltrans_posture, reimbursement_profile_id, reimbursement_posture, reimbursement_profile_selection,"
  );

  // Cast to one loose shape: the two select strings would otherwise infer
  // different structural types (Supabase clients are untyped by convention).
  // One complete, count-checked read (KI-2026-11-16-132). The register lists
  // the six newest rows, but every total on the page sums the whole set, and a
  // set whose length differs from its exact count is withheld, never summed.
  // 1,000 is the PostgREST row cap: a longer history fails the count check.
  const selectProjectInvoices = async (columns: string) =>
    (await supabase
      .from("billing_invoice_records")
      .select(columns, { count: "exact" })
      .eq("project_id", project.id)
      .order("created_at", { ascending: false })
      .limit(1000)) as { count: number | null; data: unknown[] | null; error: { message?: string } | null };

  let invoiceResult = await selectProjectInvoices(projectInvoiceSelect);
  if (invoiceResult.error && looksLikePendingSchema(invoiceResult.error.message)) {
    // A database that has the register but not the profile columns yet still
    // gets its invoices; rows from this path simply carry no profile fields.
    invoiceResult = await selectProjectInvoices(projectInvoiceSelectLegacy);
  }

  const projectInvoicesPending = looksLikePendingSchema(invoiceResult.error?.message);
  const invoiceLabel = "reimbursement invoices for this project";
  const projectInvoicesReadFailed = projectInvoicesPending ? false : reads.check(invoiceLabel, invoiceResult);
  const projectInvoicesAll = looksLikePendingSchema(invoiceResult.error?.message)
    ? []
    : ((invoiceResult.data ?? []) as BillingInvoiceRow[]).map((invoice) => ({
        ...invoice,
        fundingAward: Array.isArray(invoice.funding_awards) ? (invoice.funding_awards[0] ?? null) : invoice.funding_awards ?? null,
      }));
  const projectInvoiceTotalsWithheldReason = projectInvoicesPending ? null : countedReadWithheldReason(invoiceResult, projectInvoicesAll.length, { failed: "Invoice records could not be read, so no invoice totals are shown.", withheld: "Invoice totals withheld", records: "invoice records" });
  // The display list: the six newest records, as before.
  const projectInvoices = projectInvoicesAll.slice(0, 6);

  // Claim-progress math must not run on the display-capped recent-6 query
  // above — an award with a longer history would show an understated
  // claimed-to-date as if it were fact. Award-scoped, effectively uncapped.
  const selectAwardInvoices = async (columns: string, awardIds: string[]) =>
    (await supabase
      .from("billing_invoice_records")
      .select(columns,{count:"exact"})
      .in("funding_award_id", awardIds)
      .order("created_at", { ascending: false })) as { count:number|null; data: unknown[] | null; error: { message?: string } | null };

  const projectFundingProfileResult = await supabase
    .from("project_funding_profiles")
    .select("id, project_id, funding_need_amount, local_match_need_amount, notes, updated_at")
    .eq("project_id", project.id)
    .maybeSingle();
  const projectFundingProfilePending = looksLikePendingSchema(projectFundingProfileResult.error?.message);
  // No panel asserts "no funding profile", but the crosslink board's funding
  // lane does — so the flag this used to throw away is what stops that lane
  // reading "Funding target missing" over a profile nobody could load.
  const projectFundingProfileReadFailed = collectUnlessPending(reads, "this project's funding profile", projectFundingProfileResult);
  const projectFundingProfile = projectFundingProfilePending
    ? null
    : ((projectFundingProfileResult.data ?? null) as ProjectFundingProfileRow | null);

  // The closure-provenance columns (20260729000001) are selected here because
  // the funding panel cannot tell an earned close-out from one asserted on
  // import without them — and a `.select()` string is not schema-checked, so a
  // column left out arrives as `undefined` with no error anywhere. The panel
  // renders that absence as "closure basis not loaded"; it is the pages that
  // decide whether a planner ever sees the real answer. On a deployment behind
  // this migration the read fails the pending-schema test below, which is the
  // page's existing disclosed degrade rather than a silent empty list.
  const fundingAwardsResult = await supabase
    .from("funding_awards")
    .select(
      "id, project_id, program_id, funding_opportunity_id, title, awarded_amount, match_amount, match_posture, obligation_due_at, expenditure_deadline_at, obligated_on, spending_status, closure_basis, closed_at, closure_note, closure_released_amount, reopened_at, risk_flag, notes, updated_at, created_at, funding_opportunities(id, title), programs(id, title), latest_handoff_revision_id, current_handoff_revision_id, currency_code, has_source_backed_issuance", {count:"exact"}
    )
    .eq("project_id", project.id)
    .order("updated_at", { ascending: false });
  if(!fundingAwardsResult.error && fundingAwardsResult.count!==fundingAwardsResult.data?.length)return <p>Complete project funding details are unavailable. Totals remain unassessed.</p>;
  const fundingAwards = looksLikePendingSchema(fundingAwardsResult.error?.message)
    ? []
    : ((fundingAwardsResult.data ?? []) as FundingAwardRow[]).map((item) => ({
        ...item,
        opportunity: Array.isArray(item.funding_opportunities)
          ? (item.funding_opportunities[0] ?? null)
          : item.funding_opportunities ?? null,
        program: Array.isArray(item.programs) ? (item.programs[0] ?? null) : item.programs ?? null,
      }));
  const fundingAwardsPending = looksLikePendingSchema(fundingAwardsResult.error?.message);
  // CLASSIFY FIRST, THEN COLLECT WHAT IS LEFT. `looksLikePendingSchema` answers
  // exactly one question — is this deployment behind a migration — and every
  // other error falls through it into `data ?? []`, which the panel renders as
  // "No funding awards are recorded for this project yet." and the tiles total
  // to $0. A revoked grant or a changed policy is not a finding about an
  // agency's money, so anything the classifier does not own is collected here.
  const fundingAwardsReadFailed = fundingAwardsPending
    ? false
    : reads.check("project funding awards", fundingAwardsResult);

  const fundingOpportunitiesResult = await supabase
    .from("funding_opportunities")
    .select(
      "id, program_id, project_id, title, opportunity_status, decision_state, agency_name, owner_label, cadence_label, expected_award_amount, opens_at, closes_at, decision_due_at, fit_notes, readiness_notes, decision_rationale, decided_at, summary, updated_at, created_at, programs(id, title), has_source_backed_issuance", {count:"exact"}
    )
    .eq("project_id", project.id)
    .order("updated_at", { ascending: false });
  if(!fundingOpportunitiesResult.error && fundingOpportunitiesResult.count!==fundingOpportunitiesResult.data?.length)return <p>Complete project funding details are unavailable. Totals remain unassessed.</p>;
  const fundingOpportunities = looksLikePendingSchema(fundingOpportunitiesResult.error?.message)
    ? []
    : ((fundingOpportunitiesResult.data ?? []) as FundingOpportunityRow[]).map((item) => ({
        ...item,
        program: Array.isArray(item.programs) ? (item.programs[0] ?? null) : item.programs ?? null,
      }));
  const fundingOpportunitiesPending = looksLikePendingSchema(fundingOpportunitiesResult.error?.message);
  const fundingOpportunitiesReadFailed = fundingOpportunitiesPending ? false : reads.check("funding opportunities linked to this project", fundingOpportunitiesResult);

  const datasetLinksResult = await supabase
    .from("data_dataset_project_links")
    .select("dataset_id, relationship_type, linked_at")
    .eq("project_id", project.id)
    .order("linked_at", { ascending: false });

  const datasetLinkLane = laneOutcome(reads, "datasets linked to this project", datasetLinksResult);
  const datasetLinkRows = datasetLinkLane.rows as Array<{
        dataset_id: string;
        relationship_type: string;
        linked_at: string;
      }>;

  const linkedDatasetIds = datasetLinkRows.map((item) => item.dataset_id);

  const datasetsResult = linkedDatasetIds.length
    ? await supabase
        .from("data_datasets")
        .select("id, connector_id, name, status, vintage_label, last_refreshed_at")
        .in("id", linkedDatasetIds)
    : { data: [], error: null };

  const linkedDatasetRows = laneRows(reads, "the linked datasets themselves", datasetsResult) as Array<{
        id: string;
        connector_id: string | null;
        name: string;
        status: string;
        vintage_label: string | null;
        last_refreshed_at: string | null;
      }>;

  const linkedConnectorIds = linkedDatasetRows
    .map((item) => item.connector_id)
    .filter((value): value is string => Boolean(value));

  const connectorsResult = linkedConnectorIds.length
    ? await supabase.from("data_connectors").select("id, display_name").in("id", linkedConnectorIds)
    : { data: [], error: null };

  collectUnlessPending(reads, "this workspace's data connectors", connectorsResult);
  const connectorMap = new Map(
    (looksLikePendingSchema(connectorsResult.error?.message)
      ? []
      : ((connectorsResult.data ?? []) as Array<{ id: string; display_name: string }>)).map((connector) => [
      connector.id,
      connector.display_name,
    ])
  );

  const datasetMap = new Map(linkedDatasetRows.map((dataset) => [dataset.id, dataset]));
  const linkedDatasets: LinkedDatasetItem[] = datasetLinkRows
    .map((link) => {
      const dataset = datasetMap.get(link.dataset_id);
      if (!dataset) return null;
      return {
        datasetId: dataset.id,
        name: dataset.name,
        status: dataset.status,
        relationshipType: link.relationship_type,
        connectorLabel: dataset.connector_id ? connectorMap.get(dataset.connector_id) ?? null : null,
        vintageLabel: dataset.vintage_label,
        lastRefreshedAt: dataset.last_refreshed_at,
      } satisfies LinkedDatasetItem;
    })
    .filter((item): item is LinkedDatasetItem => Boolean(item))
    .slice(0, 6);

  const dataHubMigrationPending = looksLikePendingSchema(datasetLinksResult.error?.message);

  const now = new Date();
  const prioritizedMilestones = [...milestones].sort((left, right) => {
    const priorityDiff = milestonePriority(left, now) - milestonePriority(right, now);
    if (priorityDiff !== 0) return priorityDiff;
    return compareDateValues(left.target_date, right.target_date);
  });
  const prioritizedSubmittals = [...submittals].sort((left, right) => {
    const priorityDiff = submittalPriority(left, now) - submittalPriority(right, now);
    if (priorityDiff !== 0) return priorityDiff;
    return compareDateValues(left.due_date, right.due_date);
  });
  const prioritizedProjectInvoices = [...projectInvoices].sort((left, right) => {
    const priorityDiff = invoicePriority(left, now) - invoicePriority(right, now);
    if (priorityDiff !== 0) return priorityDiff;
    return compareDateValues(left.due_date, right.due_date);
  });
  const firstBlockedMilestone = prioritizedMilestones.find((milestone) => milestone.status === "blocked") ?? null;
  const firstOverdueMilestone =
    prioritizedMilestones.find(
      (milestone) => milestone.status !== "complete" && isDeadlinePast(milestone.target_date, now)
    ) ?? null;
  const firstOverdueSubmittal =
    prioritizedSubmittals.find(
      (submittal) => submittal.status !== "accepted" && isDeadlinePast(submittal.due_date, now)
    ) ?? null;
  const firstOverdueInvoice =
    prioritizedProjectInvoices.find(
      (invoice) => !["paid", "rejected"].includes(invoice.status) && isDeadlinePast(invoice.due_date, now)
    ) ?? null;
  const fundingAwardIds = fundingAwards.map((award) => award.id);
  let awardInvoicesResult = fundingAwardIds.length
    ? await selectAwardInvoices(projectInvoiceSelect, fundingAwardIds)
    : { data: [], error: null, count:0 };
  if (awardInvoicesResult.error && looksLikePendingSchema(awardInvoicesResult.error.message)) {
    awardInvoicesResult = await selectAwardInvoices(projectInvoiceSelectLegacy, fundingAwardIds);
  }
  if(fundingAwards.some((a)=>a.latest_handoff_revision_id) && (awardInvoicesResult.error || awardInvoicesResult.count!==awardInvoicesResult.data?.length))return <p>Complete managed award invoice history is unavailable. Claim coverage remains unassessed.</p>;
  // Every award total on the Funding tab sums this read, never the six-row
  // display list (KI-2026-11-16-132). A failed read or a length that differs
  // from the exact count withholds the totals with the reason; nothing falls
  // back to the six newest rows.
  const awardInvoiceRows = awardInvoicesResult.error
    ? []
    : ((awardInvoicesResult.data ?? []) as BillingInvoiceRow[]).map((invoice) => ({
        ...invoice,
        fundingAward: Array.isArray(invoice.funding_awards)
          ? (invoice.funding_awards[0] ?? null)
          : invoice.funding_awards ?? null,
      }));
  const awardInvoiceTotalsWithheldReason = countedReadWithheldReason(awardInvoicesResult, awardInvoiceRows.length, { failed: "Award invoice records could not be read, so no reimbursement totals are shown.", withheld: "Reimbursement totals withheld", records: "award invoice records" });
  const obligationCompletedOnByAwardId = await loadObligationCompletedOnByAwardId(supabase, project.id, fundingAwardIds.length > 0, reads);
  const awardsWithObligations = fundingAwards.map((award) => ({
    ...award,
    obligation_completed_on: obligationCompletedOnByAwardId.get(award.id) ?? null,
  }));
  const fundingStackSummary = buildProjectFundingStackSummary(
    projectFundingProfile,
    awardsWithObligations,
    fundingOpportunities,
    awardInvoiceRows,
    { reimbursementWithheldReason: awardInvoiceTotalsWithheldReason }
  );
  // One destructure of one object, rather than six aliasing assignments. Two of
  // them rename (`unfundedAfterLikelyAmount` is the gap the panel calls
  // remaining; `awardRiskCount` is the watch count), which is the only reason
  // the aliases existed at all.
  const { fundingNeedAmount, committedFundingAmount, committedMatchAmount, likelyFundingAmount, unfundedAfterLikelyAmount: remainingFundingGap, awardRiskCount: awardWatchCount } = fundingStackSummary;
  const nextObligationAward = awardForNextObligation(awardsWithObligations, fundingStackSummary.nextObligationAt);
  const pursueFundingCount = fundingOpportunities.filter((item) => item.decision_state === "pursue").length;
  const monitorFundingCount = fundingOpportunities.filter((item) => item.decision_state === "monitor").length;
  const skipFundingCount = fundingOpportunities.filter((item) => item.decision_state === "skip").length;
  const openFundingCount = fundingOpportunities.filter((item) => item.opportunity_status === "open").length;
  const pursuedFundingAmount = fundingOpportunities.reduce((sum, item) => {
    if (item.has_source_backed_issuance || item.decision_state !== "pursue" || item.opportunity_status === "awarded" || item.opportunity_status === "archived") {
      return sum;
    }
    return sum + Number(item.expected_award_amount ?? 0);
  }, 0);
  const linkedRtpCycleCount = existingRtpLinks.length;
  const constrainedRtpLinkCount = existingRtpLinks.filter((link) => link.portfolioRole === "constrained").length;
  const illustrativeRtpLinkCount = existingRtpLinks.filter((link) => link.portfolioRole === "illustrative").length;
  const candidateRtpLinkCount = existingRtpLinks.filter((link) => link.portfolioRole === "candidate").length;
  const invoiceSummary = summarizeBillingInvoiceRecords(projectInvoiceTotalsWithheldReason ? [] : projectInvoicesAll);
  const invoiceSummaryByFundingAwardId = new Map(
    fundingAwards.map((award) => [
      award.id,
      summarizeBillingInvoiceRecords(awardInvoiceRows.filter((invoice) => invoice.funding_award_id === award.id)),
    ])
  );
  const invoiceRecordsByFundingAwardId = new Map(
    fundingAwards.map((award) => [award.id, awardInvoiceRows.filter((invoice) => invoice.funding_award_id === award.id)])
  );
  const unlinkedProjectInvoices = projectInvoicesAll.filter((invoice) => !invoice.funding_award_id);
  const unlinkedProjectInvoiceSummary = summarizeBillingInvoiceRecords(unlinkedProjectInvoices);
  const projectReportIds = ((projectReportData ?? []) as ProjectReportRow[]).map(
    (report) => report.id
  );
  const packetLoad = await loadReportPacketFreshness(supabase, {
    workspaceId: project.workspace_id, projectId: project.id, reportIds: projectReportIds,
  });
  for (const failure of packetLoad.failures) reads.check(failure.label, { error: failure });
  const reportArtifactsPending = packetLoad.failures.some((failure) => failure.pending);
  const reportPacketsReadFailed = packetLoad.failures.length > 0;
  const packetsById = new Map(packetLoad.entries.map((entry) => [entry.reportId, entry]));
  // Widened for typed evidence citations (legacy fallback inside); typed
  // citations resolve so they render alongside legacy linked-run evidence with
  // a kind label and an honest status.
  const { links: linkedReportRuns } = await loadReportRunCitationLinksForReports(supabase, projectReportIds);
  const linkedReportRunIds = Array.from(
    new Set(linkedReportRuns.map((item) => item.run_id).filter((value): value is string => Boolean(value)))
  );
  const { citedModelRuns, citedCountyRuns } = await resolveCitedRuns(supabase, linkedReportRuns);
  const typedCitationCount = citedModelRuns.length + citedCountyRuns.length;
  const linkedRunsResult = linkedReportRunIds.length
    ? await supabase
        .from("runs")
        .select("id, created_at")
        .in("id", linkedReportRunIds)
    : { data: [], error: null };
  const linkedRuns = laneRows(reads, "model runs linked to this project", linkedRunsResult) as Array<{ id: string; created_at: string }>;

  const projectReports = ((projectReportData ?? []) as ProjectReportRow[])
    .map((report) => {
      const packet = packetsById.get(report.id);
      const metadata = packet?.latestArtifact?.metadata_json ?? null;
      const evidenceChainSummary = parseStoredEvidenceChainSummary(metadata);
      const comparisonAggregate = parseStoredComparisonSnapshotAggregate(metadata);
      const comparisonDigest = describeComparisonSnapshotAggregate(comparisonAggregate);
      const evidenceChainDigest = describeEvidenceChainSummary(evidenceChainSummary);

      return {
        ...report,
        packetFreshness: packet?.freshness ?? UNASSESSED_PACKET_FRESHNESS,
        packetStanding: packet?.standing ?? { state: "unassessed", reasons: [UNASSESSED_PACKET_FRESHNESS.detail] } as PacketFreshnessStanding,
        comparisonAggregate,
        comparisonDigest,
        evidenceChainSummary,
        evidenceChainDigest,
      };
    })
    .sort((left, right) => {
      const leftFreshnessPriority = getReportPacketPriority(left.packetFreshness.label);
      const rightFreshnessPriority = getReportPacketPriority(right.packetFreshness.label);
      const leftPriority =
        leftFreshnessPriority < 2
          ? leftFreshnessPriority
          : left.evidenceChainDigest?.blockedGateDetail
            ? 2
            : left.packetFreshness.label !== PACKET_FRESHNESS_LABELS.CURRENT ? 3 : 4;
      const rightPriority =
        rightFreshnessPriority < 2
          ? rightFreshnessPriority
          : right.evidenceChainDigest?.blockedGateDetail
            ? 2
            : right.packetFreshness.label !== PACKET_FRESHNESS_LABELS.CURRENT ? 3 : 4;
      const freshnessPriority = leftPriority - rightPriority;
      if (freshnessPriority !== 0) {
        return freshnessPriority;
      }

      return new Date(right.updated_at).getTime() - new Date(left.updated_at).getTime();
    });
  const reportRecordCount = projectReportCount ?? projectReports.length;
  const refreshRecommendedReportCount = projectReports.filter(
    (report) => report.packetFreshness.label === PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED
  ).length;
  const noPacketReportCount = projectReports.filter(
    (report) => report.packetFreshness.label === PACKET_FRESHNESS_LABELS.NO_PACKET
  ).length;
  const evidenceBackedReportCount = projectReports.filter(
    (report) => report.evidenceChainDigest?.hasEvidence === true
  ).length;
  const comparisonBackedReportCount = projectReports.filter(
    (report) => Boolean(report.comparisonDigest)
  ).length;
  const governanceHoldReportCount = projectReports.filter(
    (report) => Boolean(report.evidenceChainDigest?.blockedGateDetail)
  ).length;
  const unassessedReportCount = projectReports.filter((report) => report.packetStanding.state === "unassessed").length;
  // One saved comparison can support a funding review. Evidence and hold totals
  // still require readable metadata for every report in the sample.
  const incompletePacketEvidence = projectReports.some((report) => packetEvidenceUnavailable(packetsById.get(report.id)));
  const reportEvidenceUnavailable = projectReportsPending || projectReportLane.failed || reportPacketsReadFailed ||
    (comparisonBackedReportCount === 0 && incompletePacketEvidence);
  const reportAttentionCount = projectReports.filter(
    (report) =>
      report.packetFreshness.label !== PACKET_FRESHNESS_LABELS.CURRENT ||
      Boolean(report.evidenceChainDigest?.blockedGateDetail)
  ).length;
  const recommendedReport = projectReports[0] ?? null;
  const comparisonBackedFundingReport =
    projectReports.find((report) => Boolean(report.comparisonDigest)) ?? null;
  const projectGrantModelingEvidence =
    comparisonBackedFundingReport?.comparisonAggregate && comparisonBackedFundingReport.comparisonDigest
      ? {
          projectId: project.id,
          comparisonBackedCount: comparisonBackedReportCount,
          leadComparisonReport: {
            id: comparisonBackedFundingReport.id,
            title: comparisonBackedFundingReport.title,
            href: getReportNavigationHref(
              comparisonBackedFundingReport.id,
              comparisonBackedFundingReport.packetFreshness.label
            ),
            packetFreshness: comparisonBackedFundingReport.packetFreshness,
            comparisonAggregate: comparisonBackedFundingReport.comparisonAggregate,
            comparisonDigest: comparisonBackedFundingReport.comparisonDigest,
          },
        }
      : null;
  const projectGrantModelingReadiness = describeProjectGrantModelingReadiness(projectGrantModelingEvidence, reportEvidenceUnavailable);
  const projectGrantModelingSupport = buildGrantDecisionModelingSupport(projectGrantModelingEvidence, project.name, reportEvidenceUnavailable);
  const strongestEngagementEvidence = projectReports
    .map((report) => report.evidenceChainSummary)
    .filter((summary): summary is NonNullable<typeof summary> => Boolean(summary))
    .sort((left, right) => right.engagementItemCount - left.engagementItemCount)[0] ?? null;
  const projectReportQueueItems = buildProjectReportQueueItems(projectReports).map((item, index) => {
    const report = projectReports[index];
    return [PACKET_FRESHNESS_LABELS.CURRENT, PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED,
      PACKET_FRESHNESS_LABELS.NO_PACKET].some((label) => label === report.packetFreshness.label)
      ? item : { ...item, subtitle: `Review the evidence in ${report.title} before reuse` };
  });
  const projectControlsSummary = buildProjectControlsSummary(
    milestones,
    submittals,
    projectInvoices,
    {
      attentionCount: reportAttentionCount, unassessedCount: unassessedReportCount, reviewedReportCount: projectReports.length,
      readState: projectReportLane.failed || reportPacketsReadFailed ? "unreadable" : projectReportsPending ? "schema_pending" : "readable",
      refreshRecommendedCount: refreshRecommendedReportCount,
      noPacketCount: noPacketReportCount,
      governanceHoldCount: governanceHoldReportCount,
      comparisonBackedCount: comparisonBackedReportCount,
      recommendedReportId: recommendedReport?.id ?? null,
      recommendedReportTitle: recommendedReport?.title ?? null,
    },
    now
  );

  // Safety evidence lane: crash acquisitions linked to this project, newest
  // first. The ingest row already carries the honest reported-vs-geocoded
  // counts, so no crash-point rows are read here.
  const safetyIngestResult = await supabase
    .from("safety_crash_ingests")
    // The shared evidence projection plus `coverage_state`, which only the
    // crosslink board below reads. Generated rather than hand-written: a
    // `.select()` string is not type-checked in this codebase, and a consumer
    // that silently omitted `party_completeness` would print "person records
    // were not retrieved" onto an acquisition that has them.
    .select(`${SAFETY_CRASH_EVIDENCE_INGEST_PROJECTION}, coverage_state`)
    .eq("project_id", project.id)
    .order("created_at", { ascending: false })
    .limit(8);
  const safetyLane = laneOutcome(reads, "crash acquisitions linked to this project", safetyIngestResult);
  const safetyIngestsPending = safetyLane.pending;
  const projectSafetyIngests = safetyLane.rows as ProjectSafetyIngestRow[];
  const latestProjectSafetyIngest = projectSafetyIngests[0] ?? null;

  // The observed collisions the RTP safety criterion shows beside its rating.
  // Counted in ONE grouped round-trip through `safety_crash_evidence_counts`,
  // whose SECURITY INVOKER definition means this reader's own RLS scopes every
  // counted row. A failed count yields null counts — never zeros, which on a
  // safety screen read as good news. Null overall means nothing has been
  // retrieved for this project, which renders as a gap, not as an absence of
  // collisions.
  const rtpSafetyEvidence = await loadProjectRtpSafetyEvidence(
    supabase as unknown as SafetyCrashEvidenceSupabaseLike,
    { workspaceId: project.workspace_id, projectId: project.id, ingestRows: safetyLane.rows }
  );

  const {
    missions: aerialMissions,
    packages: aerialPackages,
    pending: aerialEvidencePending,
    unreadableReason: aerialUnreadableReason,
  } = await loadAerialMissionsAndPackagesForProject(supabase, project.id);
  // The loader has already classified the pending-migration case, so anything
  // it hands back here is the half the banner owes the reader by name.
  if (aerialUnreadableReason) reads.check("aerial missions and evidence packages", { error: { message: aerialUnreadableReason } });
  const aerialProjectPosture = buildAerialProjectPosture(aerialMissions, aerialPackages);
  const aerialProjectPostureDetail = describeAerialProjectPosture(aerialProjectPosture);
  // Cached posture now lives in the aerial-owned aerial_project_posture table
  // (no longer a column on projects).
  const { posture: aerialCachedPosture, updatedAt: aerialCachedPostureUpdatedAt } =
    await loadAerialProjectPosture(supabase, project.id);
  const projectPlaceOfRecord = placeOfRecordFromProject(project);
  // ONE ANSWER PER LANE, SHARED BY BOTH BOARDS ON THIS SCREEN. The crosslink
  // board and the readiness rollup are built from the same reads and render
  // three inches apart, so a lane that is unreadable on one and "Not linked" on
  // the other is the product contradicting itself in front of a planner. The
  // keys are `ProjectSpineReadinessLaneKey`, which the rollup takes verbatim;
  // the crosslink board maps them onto its own eight lanes below.
  const lanePendingSchema = {
    rtp: projectRtpLinksPending || linkedRtpCyclesPending || workspaceRtpCyclesPending,
    reports: projectReportsPending || reportArtifactsPending,
    grants: projectFundingProfilePending || fundingAwardsPending || fundingOpportunitiesPending || projectInvoicesPending,
    engagement: engagementCampaignLane.pending,
    analysis: recentRunsPending || projectRunsPending || projectModelRunsPending,
    aerial: aerialEvidencePending,
  };
  const laneUnreadable = {
    rtp: rtpLinkLane.failed || linkedRtpCycleLane.failed || workspaceRtpCycleLane.failed,
    reports: projectReportLane.failed || reportPacketsReadFailed,
    grants:
      projectFundingProfileReadFailed || fundingAwardsReadFailed || fundingOpportunitiesReadFailed || projectInvoicesReadFailed,
    engagement: engagementCampaignLane.failed,
    analysis: recentRunLane.failed || projectRunsReadFailed || projectModelRunsReadFailed || projectReportLane.failed,
    aerial: Boolean(aerialUnreadableReason),
  };

  const projectSpineCrosslinkSummary = buildProjectSpineCrosslinkSummary({
    projectId: project.id,
    geography: geographyLaneInput(projectPlaceOfRecord, workspaceHomeGeographyLabel),
    linkedRtpCycleCount,
    reportRecordCount,
    reportAttentionCount, unassessedReportCount, reviewedReportCount: projectReports.length,
    evidenceBackedReportCount,
    comparisonBackedReportCount,
    rtpLinks: {
      constrainedCount: constrainedRtpLinkCount,
      illustrativeCount: illustrativeRtpLinkCount,
      candidateCount: candidateRtpLinkCount,
    },
    scenarios: {
      scenarioSetCount: scenarioSets.length,
      activeScenarioSetCount: scenarioSets.filter((set) => set.status === "active").length,
      baselineCount: scenarioEntries.filter((entry) => entry.entry_type === "baseline").length,
      readyAlternativeCount: scenarioEntries.filter(
        (entry) => entry.entry_type === "alternative" && entry.status === "ready"
      ).length,
      attachedRunCount: scenarioEntries.filter((entry) => Boolean(entry.attached_run_id)).length,
    },
    funding: {
      hasTargetNeed: fundingStackSummary.hasTargetNeed,
      label: fundingStackSummary.label,
      reason: fundingStackSummary.reason,
      awardCount: fundingStackSummary.awardCount,
      opportunityCount: fundingStackSummary.opportunityCount,
      reimbursementPacketCount: fundingStackSummary.reimbursementPacketCount,
      unfundedAfterLikelyAmount: fundingStackSummary.unfundedAfterLikelyAmount,
      awardRiskCount: fundingStackSummary.awardRiskCount,
    },
    engagement: {
      campaignCount: engagementCampaigns.length,
      label: strongestEngagementEvidence?.engagementLabel ?? "Not linked",
      itemCount: strongestEngagementEvidence?.engagementItemCount ?? 0,
      handoffReadyCount: strongestEngagementEvidence?.engagementReadyForHandoffCount ?? 0,
    },
    analysis: {
      // Project-attributed runs (analysis + worker) when provenance is
      // available; the workspace-recency fallback otherwise.
      recentRunCount:
        attributedRuns.length > 0 || projectModelRunCount > 0
          ? attributedRuns.length + projectModelRunCount
          : (recentRuns?.length ?? 0),
      comparisonBackedReportCount,
    },
    safety: {
      ingestCount: projectSafetyIngests.length,
      crashCount: Number(latestProjectSafetyIngest?.crash_count ?? 0),
      geocodedCount: Number(latestProjectSafetyIngest?.geocoded_count ?? 0),
      coverageLabel: latestProjectSafetyIngest
        ? COVERAGE_STATE_COPY[latestProjectSafetyIngest.coverage_state] ??
          latestProjectSafetyIngest.coverage_state
        : null,
      sourceLabel: latestProjectSafetyIngest?.source_label ?? null,
    },
    aerial: aerialProjectPosture,
    pendingSchema: {
      rtp_packets: lanePendingSchema.rtp || lanePendingSchema.reports,
      scenario_sets: scenarioSetsPending || scenarioEntriesPending,
      funding_profile: lanePendingSchema.grants,
      engagement_evidence: lanePendingSchema.reports || engagementCampaignLane.pending,
      analysis_modeling: lanePendingSchema.analysis || lanePendingSchema.reports,
      safety_evidence: safetyIngestsPending,
      aerial_evidence: lanePendingSchema.aerial,
    },
    // The other half of the same question. Every flag here is a read this page
    // has ALREADY disclosed in its banner; without them the board answers "Not
    // linked" for a lane the banner has just called unreadable, and the board is
    // the surface a planner acts on.
    unreadable: {
      rtp_packets: laneUnreadable.rtp || laneUnreadable.reports,
      scenario_sets: scenarioSetLane.failed || scenarioEntryLane.failed,
      funding_profile: laneUnreadable.grants,
      engagement_evidence: laneUnreadable.reports || engagementCampaignLane.failed || engagementCoverageReadFailed,
      analysis_modeling: laneUnreadable.analysis,
      safety_evidence: safetyLane.failed,
      aerial_evidence: laneUnreadable.aerial,
    },
  });

  const latestPacketGeneratedAt = latestKnownDate(
    ...projectReports.map((report) => packetsById.get(report.id)?.latestArtifact?.generated_at ?? report.generated_at)
  );
  const latestFundingUpdatedAt = latestKnownDate(
    projectFundingProfile?.updated_at,
    ...fundingAwards.map((award) => award.updated_at ?? award.created_at),
    ...fundingOpportunities.map((opportunity) => opportunity.updated_at ?? opportunity.created_at),
    ...projectInvoices.map((invoice) => invoice.created_at)
  );
  const fundingSpineRecordCount =
    (projectFundingProfile ? 1 : 0) + fundingAwards.length + fundingOpportunities.length + projectInvoices.length;
  const latestEngagementUpdatedAt = latestKnownDate(
    ...engagementCampaigns.map((campaign) => campaign.updated_at ?? campaign.created_at),
    ...engagementItems.map((item) => item.updated_at ?? item.created_at)
  );
  const latestAnalysisUpdatedAt = latestKnownDate(
    ...linkedRuns.map((run) => run.created_at),
    ...linkedReportRuns.map((link) => link.updated_at ?? link.created_at)
  );
  const latestAerialUpdatedAt = latestKnownDate(
    ...aerialMissions.map((mission) => mission.updated_at ?? mission.collected_at),
    ...aerialPackages.map((pkg) => pkg.updated_at)
  );
  const projectSpineReadiness = buildProjectSpineReadinessRollup({
    projectUpdatedAt: project.updated_at,
    latestPacketGeneratedAt,
    rtp: {
      count: existingRtpLinks.length,
      latestUpdatedAt: latestKnownDate(...projectRtpLinkRows.map((link) => link.created_at)),
      postureUpdatedAt: project.rtp_posture_updated_at,
    },
    reports: {
      count: reportRecordCount, unassessedCount: unassessedReportCount, reviewedCount: projectReports.length,
      latestUpdatedAt: latestKnownDate(...projectReports.map((report) => report.updated_at)),
      refreshRecommendedCount: refreshRecommendedReportCount,
      noPacketCount: noPacketReportCount,
      governanceHoldCount: governanceHoldReportCount,
      evidenceBackedCount: evidenceBackedReportCount,
      comparisonBackedCount: comparisonBackedReportCount,
    },
    grants: {
      count: fundingSpineRecordCount,
      latestUpdatedAt: latestFundingUpdatedAt,
    },
    engagement: {
      count: engagementCampaigns.length,
      latestUpdatedAt: latestEngagementUpdatedAt,
    },
    analysis: {
      // Legacy linked runs plus typed model/county citations — all three are
      // report-cited analysis evidence.
      count: linkedReportRunIds.length + typedCitationCount,
      latestUpdatedAt: latestAnalysisUpdatedAt,
      evidenceBackedReportCount,
    },
    aerial: {
      count: aerialMissions.length + aerialPackages.length,
      latestUpdatedAt: latestAerialUpdatedAt,
      missionCount: aerialProjectPosture.missionCount,
      packageCount: aerialPackages.length,
      readyPackageCount: aerialProjectPosture.readyPackageCount,
      verificationReadiness: aerialProjectPosture.verificationReadiness,
    },
    // Same two maps the crosslink board above is built from. This rollup had no
    // failure channel at all, so a failed aerial read rendered "No aerial
    // mission or evidence package is linked." directly under a board that had
    // just called the same lane unreadable.
    pendingSchema: lanePendingSchema,
    unreadable: laneUnreadable,
  });

  const timelineItems: TimelineItem[] = buildProjectTimelineItems({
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
  });

  // Null, not 0, when the read failed: a count is an assertion about the
  // project, and "we counted none" is not what a broken query established. The
  // header renders null the way it already renders an unreadable Knowledge Base
  // count — as "—" with the reason, never as a number.
  const openRiskCount = risksReadFailed
    ? null
    : risks.filter((risk) => risk.status !== "closed" && risk.status !== "mitigated").length;
  const openIssueCount = issuesReadFailed
    ? null
    : issues.filter((issue) => issue.status !== "resolved").length;

  const projectTabs = buildProjectTabs({
    overview: { reports: projectReportLane.failed, stageGates: !stageGateSummary?.decisionsRead.readable },
    delivery: { milestones: projectMilestonesReadFailed, submittals: projectSubmittalsReadFailed },
    funding: { profile: projectFundingProfileReadFailed, awards: fundingAwardsReadFailed, opportunities: fundingOpportunitiesReadFailed, invoices: projectInvoicesReadFailed },
    evidence: { datasets: datasetLinkLane.failed, runs: recentRunLane.failed, aerial: Boolean(aerialUnreadableReason) },
    record: { risks: risksReadFailed, issues: issuesReadFailed, decisions: decisionsReadFailed, meetings: meetingsReadFailed },
  });

  const activeTab = resolvePageTab(projectTabs, requestedTab, "overview");

  // TWO THINGS IN THE JSX BELOW THAT LOOK ARBITRARY AND ARE NOT.
  //
  // The `<h1>` sits ABOVE `<PageTabNav>`, not inside a panel. It used to live
  // in `ProjectPostureHeader`, which only the Overview tab renders, so the
  // other four tabs had no accessible name and started their outline at `h2`.
  //
  // `ProjectRecordComposer` appears TWICE, split by record type: what is owed
  // in Delivery, what was decided in Record. One composer serving all seven
  // types sat in Delivery only, so the Record tab listed risks, issues,
  // decisions and meetings with no way to add one — and its declared
  // `risk-`/`issue-`/`decision-`/`meeting-` anchors, which are that composer's
  // own form-field ids, pointed at elements rendered on another tab. The two
  // lists partition all seven when deliverables are readable. Pending or failed
  // deliverables withhold only their creation type. The page composition and
  // `page-tabs-page-header-and-record-creation.test.ts` protect both states.
  return (
    <section className="module-page min-w-0 grid-cols-[minmax(0,1fr)]">
      <CartographicSurfaceWide />
      <div className="module-breadcrumb">
        <Link href="/projects" className="transition hover:text-foreground">
          Projects
        </Link>
        <ArrowRight className="h-4 w-4" />
        <span className="text-foreground">{project.name}</span>
      </div>

      <h1 className="module-intro-title">{project.name}</h1>

      {reads.any ? (
        <StateBlock
          tone="danger"
          title="Part of this page could not be read"
          description={`${reads.describe()} ${reads.messages().join(" · ")}`}
        />
      ) : null}

      <ProjectJurisdictionReadiness project={project} />

      <PageTabNav tabs={projectTabs} activeKey={activeTab} basePath={`/projects/${project.id}`} searchParams={resolvedSearchParams} ariaLabel="Project sections" />

      <PageTabPanel tabKey="overview" active={activeTab === "overview"}>
        <ProjectOverviewTab contractSection={await ProjectContracts({projectId:project.id,workspaceId:project.workspace_id})}
          postureHeader={{
            project,
            workspaceName: workspaceData?.name ?? null,
            stageGateBinding,
            projectControlsSummary,
            linkedRtpCycleCount,
            constrainedRtpLinkCount,
            illustrativeRtpLinkCount,
            candidateRtpLinkCount,
            projectRtpLinksPending,
            workspaceRtpCycles,
            existingRtpLinks,
            availableModelRuns,
            rtpSafetyEvidence,
            rtpPriorityCriteria: resolveRtpPriorityFrameworkForWorkspace(workspaceHomeGeography).criteria,
            canWriteProjects: canAccessWorkspaceAction("plans.write", projectRole),
            deliverableCount: deliverableReadState === "readable" ? budgetInputs.deliverables.length : null,
            deliverableReadState,
            openRiskCount,
            openIssueCount,
            kbDocumentCount: documentsLane.kbCount,
            reportRecordCount,
            reportListReadState: projectReportsPending ? "pending" : projectReportLane.failed ? "unreadable" : "readable",
            reportEvidenceReadUnavailable: reportPacketsReadFailed || incompletePacketEvidence,
            reportAttentionCount,
            evidenceBackedReportCount,
            refreshRecommendedReportCount,
            governanceHoldReportCount,
            comparisonBackedReportCount,
            projectReports,
            projectReportQueueItems,
            recommendedReport,
            projectGrantModelingEvidence,
            projectGrantModelingReadiness,
            projectGrantModelingSupport,
          }}
          aerialCachedPosture={aerialCachedPosture}
          aerialCachedPostureUpdatedAt={aerialCachedPostureUpdatedAt}
          spineSummary={projectSpineCrosslinkSummary}
          spineRollup={projectSpineReadiness}
          stageGateSummary={stageGateSummary}
          reviewUnavailableReason={reviewUnavailableReason}
          stageGateRunOptions={buildStageGateRunOptions(availableRunRows, recentRuns)}
          canRecordDecision={Boolean(stageGateBinding) && canAccessWorkspaceAction("stage_gates.decisions.write", projectRole)}
          identity={{
            id: project.id,
            name: project.name,
            summary: project.summary ?? null,
            status: project.status,
            planType: project.plan_type,
            deliveryPhase: project.delivery_phase,
            place: placeIdentityOnly(projectPlaceOfRecord),
            jurisdiction: { context: project.jurisdiction_context, revision: project.updated_at, userId: user.id, workspaceId: project.workspace_id },
          }}
          canWriteIdentity={canAccessWorkspaceAction("plans.write", projectRole)}
          workspaceHomeGeographyLabel={workspaceHomeGeographyLabel ?? ""}
        />
      </PageTabPanel>

      <PageTabPanel tabKey="delivery" active={activeTab === "delivery"}>
          <ProjectRecordComposer projectId={project.id} workspaceId={project.workspace_id} recordTypes={deliverableReadState === "readable" ? ["milestone", "submittal", "deliverable"] : ["milestone", "submittal"]} />

          <ProjectDeliveryBoard
            project={project}
            projectControlsSummary={projectControlsSummary}
            invoiceSummary={invoiceSummary}
            invoiceTotalsWithheldReason={projectInvoiceTotalsWithheldReason}
            recommendedReport={recommendedReport}
            firstBlockedMilestone={firstBlockedMilestone}
            firstOverdueMilestone={firstOverdueMilestone}
            firstOverdueSubmittal={firstOverdueSubmittal}
            firstOverdueInvoice={firstOverdueInvoice}
            projectMilestonesPending={projectMilestonesPending}
            milestones={milestones}
            milestonesReadFailed={projectMilestonesReadFailed}
            prioritizedMilestones={prioritizedMilestones}
            projectSubmittalsPending={projectSubmittalsPending}
            submittals={submittals}
            submittalsReadFailed={projectSubmittalsReadFailed}
            prioritizedSubmittals={prioritizedSubmittals}
            invoicesReadFailed={projectInvoicesReadFailed}
            deliverables={deliverables}
            deliverableReadState={deliverableReadState}
            budgetSummaryByDeliverableId={budgetSummaryByDeliverableId}
            assigneeRoster={assigneeRoster}
            deliverableAssigneeColumnPending={budgetInputs.pending.deliverableAssigneeColumn}
            canWrite={canAccessWorkspaceAction("plans.write", projectRole)}
          />
      </PageTabPanel>

      <PageTabPanel tabKey="funding" active={activeTab === "funding"}>
          <ProjectEstimatedCostEditor project={project} canWrite={canAccessWorkspaceAction("plans.write", projectRole)} documents={documentsLane.library.entries} estimateSource={documentsLane.estimateSource} />
          <ProjectFundingPanel
            projectId={project.id}
            workspaceId={project.workspace_id}
            canWriteAwards={canAccessWorkspaceAction("programs.write", projectRole)}
            canCloseAwards={canAccessWorkspaceAction("awards.close", projectRole)}
            projectFundingProfile={projectFundingProfile}
            projectFundingProfilePending={projectFundingProfilePending}
            fundingAwardsPending={fundingAwardsPending}
            fundingAwardsReadFailed={fundingAwardsReadFailed}
            fundingOpportunitiesPending={fundingOpportunitiesPending}
            fundingAwards={fundingAwards}
            fundingOpportunities={fundingOpportunities}
            fundingOpportunitiesReadFailed={fundingOpportunitiesReadFailed}
            fundingStackSummary={fundingStackSummary}
            awardInvoiceTotalsWithheldReason={awardInvoiceTotalsWithheldReason}
            projectInvoiceTotalsWithheldReason={projectInvoiceTotalsWithheldReason}
            fundingNeedAmount={fundingNeedAmount}
            committedFundingAmount={committedFundingAmount}
            committedMatchAmount={committedMatchAmount}
            likelyFundingAmount={likelyFundingAmount}
            remainingFundingGap={remainingFundingGap}
            awardWatchCount={awardWatchCount}
            nextObligationAward={nextObligationAward}
            pursueFundingCount={pursueFundingCount}
            monitorFundingCount={monitorFundingCount}
            skipFundingCount={skipFundingCount}
            pursuedFundingAmount={pursuedFundingAmount}
            openFundingCount={openFundingCount}
            invoiceSummaryByFundingAwardId={invoiceSummaryByFundingAwardId}
            invoiceRecordsByFundingAwardId={invoiceRecordsByFundingAwardId}
            unlinkedProjectInvoices={unlinkedProjectInvoices}
            unlinkedProjectInvoiceSummary={unlinkedProjectInvoiceSummary}
            comparisonBackedFundingReport={comparisonBackedFundingReport}
            reportEvidenceUnavailable={reportEvidenceUnavailable}
            reviewedReportCount={projectReports.length}
          />

          <ProjectInvoiceRegister
            invoiceSummary={invoiceSummary}
            projectInvoicesPending={projectInvoicesPending}
            projectInvoices={projectInvoices}
            invoicesReadFailed={projectInvoicesReadFailed}
            prioritizedProjectInvoices={prioritizedProjectInvoices}
            totalsWithheldReason={projectInvoiceTotalsWithheldReason}
          />

          <ProjectBudgetPanel
            projectId={project.id}
            snapshot={projectBudgetSnapshot}
            inputsUnavailable={budgetInputsUnavailable}
            pendingSchema={budgetInputs.pending}
            deliverableOptions={budgetInputs.deliverables.map((deliverable) => ({
              id: deliverable.id,
              title: deliverable.title,
            }))}
          />
      </PageTabPanel>
      <PageTabPanel tabKey="evidence" active={activeTab === "evidence"}>
          <ProjectMapPresencePanel
            projectId={project.id} projectAreaGeometry={project.place_geometry_geojson}
            latitude={project.latitude}
            longitude={project.longitude}
            corridors={projectCorridors}
            corridorsPending={projectCorridorsPending}
            {...(projectMapHomeView ? { homeCenter: projectMapHomeView.center, homeZoom: projectMapHomeView.zoom } : {})}
            canWrite={canAccessWorkspaceAction("plans.write", projectRole)}
          />

          <ProjectEvidenceAndActivity
            dataHubMigrationPending={dataHubMigrationPending}
            linkedDatasets={linkedDatasets}
            linkedDatasetsReadFailed={datasetLinkLane.failed}
            recentRuns={recentRuns}
            recentRunsReadFailed={recentRunLane.failed}
            aerialProjectPosture={aerialProjectPosture}
            aerialProjectPostureDetail={aerialProjectPostureDetail}
            aerialMissions={aerialMissions}
            aerialPackages={aerialPackages}
            aerialReadFailed={Boolean(aerialUnreadableReason)}
            aerialSchemaPending={aerialEvidencePending}
            projectId={project.id}
            projectPlaceLabel={project.place_label ?? null}
          />

          <ProjectDocumentsPanel library={documentsLane.library} projectId={project.id} canGenerateEvidenceBundle={canAccessWorkspaceAction("programs.write", projectRole)} />
      </PageTabPanel>

      <PageTabPanel tabKey="record" active={activeTab === "record"}>
          <ProjectRecordComposer projectId={project.id} workspaceId={project.workspace_id} recordTypes={["risk", "issue", "decision", "meeting"]} />

          <ProjectRiskAndDecisionLog
            projectId={project.id}
            workspaceId={project.workspace_id}
            canWrite={canAccessWorkspaceAction("plans.write", projectRole)}
            risks={risks}
            issues={issues}
            decisions={decisions}
            meetings={meetings}
            risksReadFailed={risksReadFailed}
            issuesReadFailed={issuesReadFailed}
            decisionsReadFailed={decisionsReadFailed}
            meetingsReadFailed={meetingsReadFailed}
            assigneeRoster={assigneeRoster}
          />

          <ProjectActivityTimeline timelineItems={timelineItems} deliverableReadState={deliverableReadState} />
      </PageTabPanel>
    </section>
  );
}
