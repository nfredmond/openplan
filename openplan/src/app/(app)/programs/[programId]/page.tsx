import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CartographicSurfaceWide } from "@/components/cartographic/cartographic-surface-wide";
import {
  CalendarClock,
  ClipboardList,
  Database,
  FileStack,
  MessagesSquare,
} from "lucide-react";
import { FundingOpportunityCreator } from "@/components/programs/funding-opportunity-creator";
import { likelyFundingOpportunities } from "@/lib/projects/funding";
import { ProgramDetailControls } from "@/components/programs/program-detail-controls";
import { ProgramProjectList } from "@/components/programs/program-project-list";
import { ReportPacketCommandQueue } from "@/components/reports/report-packet-command-queue";
import { MetaItem, MetaList } from "@/components/ui/meta-item";
import { PageTabNav } from "@/components/ui/page-tab-nav";
import { PageTabPanel } from "@/components/ui/page-tab-panel";
import { RecordHubHeader } from "@/components/ui/record-hub-header";
import { StatusBadge } from "@/components/ui/status-badge";
import { EmptyState, StateBlock } from "@/components/ui/state-block";
import { canAccessWorkspaceAction } from "@/lib/auth/role-matrix";
import { createClient } from "@/lib/supabase/server";
import { formatDeadline } from "@/lib/grants/deadline-edit";
import { formatWorkspaceRecordTime, loadWorkspaceCalendar, verifiedCalendar } from "@/lib/time/workspace-calendar";
import { ProgramCycleMetadataCard, ProgramReadinessCard } from "./_components/program-overview-cards";
import { resolvePageTab, unreadableLanes, type PageTabDefinition } from "@/lib/ui/page-tabs";
import { ReadFailureLog } from "@/lib/ui/read-failures";
import {
  buildProgramReadiness,
  buildProgramWorkflowSummary,
  formatFundingOpportunityDecisionLabel,
  formatFundingOpportunityStatusLabel,
  formatFiscalWindow,
  formatProgramStatusLabel,
  formatProgramTypeLabel,
  fundingOpportunityDecisionTone,
  fundingOpportunityStatusTone,
  programStatusTone,
  summarizePursuedDollars,
} from "@/lib/programs/catalog";
import {
  buildModelWorkspaceSummary,
  formatModelFamilyLabel,
  formatModelStatusLabel,
  modelStatusTone,
} from "@/lib/models/catalog";
import { formatPlanStatusLabel, formatPlanTypeLabel, planStatusTone } from "@/lib/plans/catalog";
import { titleizeEngagementValue, engagementStatusTone } from "@/lib/engagement/catalog";
import {
  formatReportStatusLabel,
  formatReportTypeLabel,
  getReportNavigationHref,
  getReportPacketFreshness,
  getReportPacketPriority,
  reportStatusTone,
} from "@/lib/reports/catalog";
import { PACKET_FRESHNESS_LABELS } from "@/lib/reports/packet-labels";
import { formatMoney } from "@/lib/money/format";
import { readLinkedRecords } from "@/lib/programs/links";
import { readProgramProjectRows } from "@/lib/programs/project-list-read";
import { readEveryPageAsResult } from "@/lib/supabase/paged-read";
import { CAMPAIGN_ITEM_STATUS_COLUMNS, readEveryCampaignItem } from "@/lib/engagement/campaign-item-reads";
import { isUuid } from "@/lib/uuid";
import { loadProgramRowForRequest } from "./_components/program-row-for-request";

function mergeRecords<T extends { id: string }>(
  projectItems: T[],
  explicitItems: T[]
): Array<T & { linkBasis: "project" | "program_link" | "both" }> {
  const merged = new Map<string, T & { linkBasis: "project" | "program_link" | "both" }>();

  for (const item of projectItems) {
    merged.set(item.id, { ...item, linkBasis: "project" });
  }

  for (const item of explicitItems) {
    const current = merged.get(item.id);
    if (current) {
      merged.set(item.id, { ...current, ...item, linkBasis: "both" });
      continue;
    }
    merged.set(item.id, { ...item, linkBasis: "program_link" });
  }

  return [...merged.values()];
}

function linkBasisLabel(value: "project" | "program_link" | "both"): string {
  if (value === "both") return "Project + program link";
  if (value === "project") return "From primary project";
  return "Explicit program link";
}

type SupportingProgramModelBase = {
  id: string;
  project_id: string | null;
  scenario_set_id: string | null;
  title: string | null;
  model_family: string | null;
  status: string | null;
  config_version: string | null;
  owner_label: string | null;
  summary: string | null;
  last_validated_at: string | null;
  last_run_recorded_at: string | null;
  updated_at: string | null;
};

function mergeSupportingProgramModels<T extends { id: string }>(
  projectItems: T[],
  planItems: T[]
): Array<T & { supportBasis: "project" | "plan" | "both" }> {
  const merged = new Map<string, T & { supportBasis: "project" | "plan" | "both" }>();

  for (const item of projectItems) {
    merged.set(item.id, { ...item, supportBasis: "project" });
  }

  for (const item of planItems) {
    const current = merged.get(item.id);
    if (current) {
      merged.set(item.id, { ...current, ...item, supportBasis: "both" });
      continue;
    }
    merged.set(item.id, { ...item, supportBasis: "plan" });
  }

  return [...merged.values()];
}

function modelSupportBasisLabel(value: "project" | "plan" | "both"): string {
  if (value === "both") return "Project + linked plan";
  if (value === "project") return "From project context";
  return "From linked plan";
}

type FundingOpportunityDetailRow = {
  has_source_backed_issuance: boolean;
  id: string;
  workspace_id: string;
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
  summary: string | null;
  updated_at: string;
  created_at: string;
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

type ReportArtifactRow = {
  report_id: string;
  generated_at: string | null;
};

/**
 * What a section says INSTEAD of its empty state when the read behind it failed.
 *
 * "No linked plans" is a claim about this programming cycle, and a planner
 * who believes it will go and re-link work that is already there — or, worse,
 * report the package as lacking a basis it actually has. A failed query is not
 * evidence for that sentence, so the section says what is true instead.
 */
function SectionReadFailure({ title, noun, compact = true }: { title: string; noun: string; compact?: boolean }) {
  return (
    <StateBlock
      tone="danger"
      title={title}
      description={`The ${noun} for this program could not be read, so this section cannot say whether any are linked. It is not a statement that none exist. Retry, and tell your operator if it persists.`}
      compact={compact}
    />
  );
}

/** A count that cannot be trusted is shown as unknown, never as zero. */
const UNKNOWN_COUNT = "—";

type ProgramTabKey = "overview" | "funding" | "linked" | "edit";

export default async function ProgramDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ programId: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { programId } = await params;
  if (!isUuid(programId)) notFound();
  const resolvedSearchParams = (await searchParams) ?? {};
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/sign-in");
  }

  // Every read below is registered here, and anything that failed is disclosed
  // by name at the top of the page. Before this, a failed read and an empty
  // table were the same `null`, and the empty-state copy — written for the
  // empty table — stated the failure as a fact about the planner's package.
  const reads = new ReadFailureLog();

  // Shared with `layout.tsx`, which answers 404 for an absent program first.
  const programResult = await loadProgramRowForRequest(programId);

  // The one load-bearing read on this page, and the one place where "could not
  // read it" and "it is not there" must not be merged: `notFound()` tells the
  // planner this program does not exist, and a 400 or a policy failure is not
  // evidence of that. It raises instead, so the route's error boundary says
  // something a retry can act on.
  if (programResult.error) {
    throw new Error(`Could not read this program: ${programResult.error.message}`);
  }

  const program = programResult.data;

  if (!program) {
    notFound();
  }

  // The controls are hidden from a role the server would refuse. A failed read
  // hides them too, and is named at the top of the page.
  const membershipResult = await supabase
    .from("workspace_members")
    .select("role")
    .eq("workspace_id", program.workspace_id)
    .eq("user_id", user.id)
    .maybeSingle();
  const canEdit =
    !reads.check("your role in this workspace", membershipResult) &&
    canAccessWorkspaceAction("programs.write", membershipResult.data?.role);

  // The work program is offered on an Overall Work Program, and on any other
  // program that already holds work program records (an uploaded source, a
  // saved version or a reporting period), so none of those becomes unreachable.
  // A failed read offers it rather than hide records that may exist.
  const workProgramRecordResults =
    program.program_type === "owp_upwp"
      ? []
      : await Promise.all([
          supabase.from("program_work_program_sources").select("id").eq("program_id", program.id).limit(1),
          supabase.from("program_work_program_revisions").select("id").eq("program_id", program.id).limit(1),
          supabase.from("work_program_reporting_periods").select("id").eq("program_id", program.id).limit(1),
        ]);
  const workProgramRecordLabels = ["work program sources", "work program versions", "work program reporting periods"];
  const workProgramRecordsUnreadable = workProgramRecordResults
    .map((result, index) => reads.check(workProgramRecordLabels[index], result))
    .some(Boolean);
  const offersWorkProgram =
    program.program_type === "owp_upwp" ||
    workProgramRecordsUnreadable ||
    workProgramRecordResults.some((result) => (result.data ?? []).length > 0);

  const [projectsResult, primaryProjectResult, linksResult, projectPlansResult, projectReportsResult, projectCampaignsResult, fundingOpportunitiesResult, calendar] =
    await Promise.all([
      // Paged: a single read stops at PostgREST's 1,000-row cap with no error.
      readEveryPageAsResult<{ id: string; name: string }>(
        (from, to) =>
          supabase
            .from("projects")
            .select("id, name")
            .eq("workspace_id", program.workspace_id)
            .order("updated_at", { ascending: false })
            .order("id", { ascending: true })
            .range(from, to),
        "The project list read stopped before its last page."
      ),
      program.project_id
        ? supabase
            .from("projects")
            .select("id, workspace_id, name, summary, status, plan_type, delivery_phase, updated_at")
            .eq("id", program.project_id)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      supabase.from("program_links").select("id, program_id, link_type, linked_id, label").eq("program_id", program.id),
      program.project_id
        ? supabase
            .from("plans")
            .select("id, project_id, title, plan_type, status, summary, geography_label, horizon_year, updated_at")
            .eq("project_id", program.project_id)
            .order("updated_at", { ascending: false })
        : Promise.resolve({ data: [], error: null }),
      program.project_id
        ? supabase
            .from("reports")
            .select("id, project_id, title, report_type, status, summary, generated_at, latest_artifact_kind, updated_at")
            .eq("project_id", program.project_id)
            .order("updated_at", { ascending: false })
        : Promise.resolve({ data: [], error: null }),
      program.project_id
        ? supabase
            .from("engagement_campaigns")
            .select("id, project_id, title, summary, status, engagement_type, updated_at")
            .eq("project_id", program.project_id)
            .order("updated_at", { ascending: false })
        : Promise.resolve({ data: [], error: null }),
      // Paged: a single read stops at PostgREST's 1,000-row cap with no error.
      readEveryPageAsResult<FundingOpportunityDetailRow>(
        (from, to) =>
          supabase
            .from("funding_opportunities")
            .select(
              "id, workspace_id, program_id, project_id, title, opportunity_status, decision_state, agency_name, owner_label, cadence_label, expected_award_amount, opens_at, closes_at, decision_due_at, summary, created_at, updated_at, projects(id, name), has_source_backed_issuance"
            )
            .eq("program_id", program.id)
            .order("updated_at", { ascending: false })
            .order("id", { ascending: true })
            .range(from, to),
        "The funding opportunity read stopped before its last page."
      ),
      // An opportunity's dates are shown on the workspace's clock, as on Grants.
      loadWorkspaceCalendar(supabase, program.workspace_id),
    ]);

  const workspaceCalendar = verifiedCalendar(calendar);
  const selectableProjectsUnreadable = reads.check("selectable projects", projectsResult);
  const primaryProjectUnreadable = reads.check("this program's primary project", primaryProjectResult);
  const linksUnreadable = reads.check("this program's link set", linksResult);
  const projectPlansUnreadable = reads.check("plans on the primary project", projectPlansResult);
  const projectReportsUnreadable = reads.check("reports on the primary project", projectReportsResult);
  const projectCampaignsUnreadable = reads.check("engagement campaigns on the primary project", projectCampaignsResult);
  const fundingOpportunitiesUnreadable = reads.check("funding opportunities on this cycle", fundingOpportunitiesResult);

  const links = linksResult.data ?? [];
  const planLinkIds = links.filter((link) => link.link_type === "plan").map((link) => link.linked_id);
  const reportLinkIds = links.filter((link) => link.link_type === "report").map((link) => link.linked_id);
  const campaignLinkIds = links.filter((link) => link.link_type === "engagement_campaign").map((link) => link.linked_id);
  const projectLinkIds = links.filter((link) => link.link_type === "project_record").map((link) => link.linked_id);

  const [
    allPlansResult,
    allReportsResult,
    allCampaignsResult,
    explicitPlansResult,
    explicitReportsResult,
    explicitCampaignsResult,
    explicitProjectsResult,
  ] = await Promise.all([
      readEveryPageAsResult<{ id: string; title: string }>(
        (from, to) =>
          supabase
            .from("plans")
            .select("id, title")
            .eq("workspace_id", program.workspace_id)
            .order("updated_at", { ascending: false })
            .order("id", { ascending: true })
            .range(from, to),
        "The plan choices stopped before their last page."
      ),
      readEveryPageAsResult<{ id: string; title: string }>(
        (from, to) =>
          supabase
            .from("reports")
            .select("id, title")
            .eq("workspace_id", program.workspace_id)
            .order("updated_at", { ascending: false })
            .order("id", { ascending: true })
            .range(from, to),
        "The report choices stopped before their last page."
      ),
      readEveryPageAsResult<{ id: string; title: string }>(
        (from, to) =>
          supabase
            .from("engagement_campaigns")
            .select("id, title")
            .eq("workspace_id", program.workspace_id)
            .order("updated_at", { ascending: false })
            .order("id", { ascending: true })
            .range(from, to),
        "The campaign choices stopped before their last page."
      ),
      readLinkedRecords(planLinkIds, (ids) =>
        supabase
          .from("plans")
          .select("id, project_id, title, plan_type, status, summary, geography_label, horizon_year, updated_at")
          .in("id", ids)
      ),
      readLinkedRecords(reportLinkIds, (ids) =>
        supabase
          .from("reports")
          .select("id, project_id, title, report_type, status, summary, generated_at, latest_artifact_kind, updated_at")
          .in("id", ids)
      ),
      readLinkedRecords(campaignLinkIds, (ids) =>
        supabase
          .from("engagement_campaigns")
          .select("id, project_id, title, summary, status, engagement_type, updated_at")
          .in("id", ids)
      ),
      readLinkedRecords(projectLinkIds, (ids) =>
        supabase
          .from("projects")
          .select("id, workspace_id, name, summary, status, plan_type, delivery_phase, updated_at")
          .in("id", ids)
      ),
    ]);

  const selectablePlansUnreadable = reads.check("selectable plans", allPlansResult);
  const selectableReportsUnreadable = reads.check("selectable reports", allReportsResult);
  const selectableCampaignsUnreadable = reads.check("selectable engagement campaigns", allCampaignsResult);
  const explicitPlansUnreadable = reads.check("plans linked to this program", explicitPlansResult);
  const explicitReportsUnreadable = reads.check("reports linked to this program", explicitReportsResult);
  const explicitCampaignsUnreadable = reads.check("engagement campaigns linked to this program", explicitCampaignsResult);
  const explicitProjectsUnreadable = reads.check("related project records", explicitProjectsResult);

  const campaignIds = Array.from(
    new Set([
      ...((projectCampaignsResult.data ?? []) as Array<{ id: string }>).map((item) => item.id),
      ...((explicitCampaignsResult.data ?? []) as Array<{ id: string }>).map((item) => item.id),
    ])
  );
  const reportIds = Array.from(
    new Set([
      ...((projectReportsResult.data ?? []) as Array<{ id: string }>).map((item) => item.id),
      ...((explicitReportsResult.data ?? []) as Array<{ id: string }>).map((item) => item.id),
    ])
  );

  const [engagementItemsResult, reportArtifactsResult, projectListResult] = await Promise.all([
    // Paged: a single read stops at PostgREST's 1,000-row cap with no error.
    readEveryCampaignItem<{ campaign_id: string; status: string | null }>(
      supabase,
      campaignIds,
      CAMPAIGN_ITEM_STATUS_COLUMNS
    ),
    reportIds.length
      ? supabase
          .from("report_artifacts")
          .select("report_id, generated_at")
          .in("report_id", reportIds)
          .order("generated_at", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
    readProgramProjectRows(supabase, program),
  ]);

  const engagementItemsUnreadable = reads.check("engagement items", engagementItemsResult);
  const reportArtifactsUnreadable = reads.check("stored report artifacts", reportArtifactsResult);
  const projectListUnreadable = reads.check("the project list", projectListResult);

  // A section is untrustworthy if ANY read feeding it failed — including the
  // link set, because a program's records arrive through two doors (the primary
  // project and an explicit program link) and losing either one is enough to
  // make "none linked" false.
  const linkedProjectsUnreadable = primaryProjectUnreadable || explicitProjectsUnreadable || linksUnreadable;
  const linkedPlansUnreadable = projectPlansUnreadable || explicitPlansUnreadable || linksUnreadable;
  const linkedReportsUnreadable = projectReportsUnreadable || explicitReportsUnreadable || linksUnreadable;
  const linkedCampaignsUnreadable = projectCampaignsUnreadable || explicitCampaignsUnreadable || linksUnreadable;

  const engagementStatsByCampaign = new Map<string, { approved: number; pending: number }>();
  for (const row of engagementItemsResult.data ?? []) {
    const current = engagementStatsByCampaign.get(row.campaign_id) ?? { approved: 0, pending: 0 };
    if (row.status === "approved") current.approved += 1;
    if (row.status === "pending") current.pending += 1;
    engagementStatsByCampaign.set(row.campaign_id, current);
  }

  const artifactCountsByReport = new Map<string, number>();
  const latestArtifactByReportId = new Map<string, ReportArtifactRow>();
  for (const row of (reportArtifactsResult.data ?? []) as ReportArtifactRow[]) {
    artifactCountsByReport.set(row.report_id, (artifactCountsByReport.get(row.report_id) ?? 0) + 1);
    if (!latestArtifactByReportId.has(row.report_id)) {
      latestArtifactByReportId.set(row.report_id, row);
    }
  }

  const linkedPlans = mergeRecords(
    (projectPlansResult.data ?? []) as Array<{
      id: string;
      project_id: string | null;
      title: string | null;
      plan_type: string | null;
      status: string | null;
      summary: string | null;
      geography_label: string | null;
      horizon_year: number | null;
      updated_at: string | null;
    }>,
    (explicitPlansResult.data ?? []) as Array<{
      id: string;
      project_id: string | null;
      title: string | null;
      plan_type: string | null;
      status: string | null;
      summary: string | null;
      geography_label: string | null;
      horizon_year: number | null;
      updated_at: string | null;
    }>
  );

  const linkedReports = mergeRecords(
    ((projectReportsResult.data ?? []) as Array<{
      id: string;
      project_id: string | null;
      title: string | null;
      report_type: string | null;
      status: string | null;
      summary: string | null;
      generated_at: string | null;
      latest_artifact_kind: string | null;
      updated_at: string | null;
    }>).map((report) => ({
      ...report,
      generated_at: latestArtifactByReportId.get(report.id)?.generated_at ?? report.generated_at,
      artifactCount: artifactCountsByReport.get(report.id) ?? 0,
      packetFreshness: getReportPacketFreshness({
        latestArtifactKind: report.latest_artifact_kind,
        generatedAt: latestArtifactByReportId.get(report.id)?.generated_at ?? report.generated_at,
        updatedAt: report.updated_at,
      }),
    })),
    ((explicitReportsResult.data ?? []) as Array<{
      id: string;
      project_id: string | null;
      title: string | null;
      report_type: string | null;
      status: string | null;
      summary: string | null;
      generated_at: string | null;
      latest_artifact_kind: string | null;
      updated_at: string | null;
    }>).map((report) => ({
      ...report,
      generated_at: latestArtifactByReportId.get(report.id)?.generated_at ?? report.generated_at,
      artifactCount: artifactCountsByReport.get(report.id) ?? 0,
      packetFreshness: getReportPacketFreshness({
        latestArtifactKind: report.latest_artifact_kind,
        generatedAt: latestArtifactByReportId.get(report.id)?.generated_at ?? report.generated_at,
        updatedAt: report.updated_at,
      }),
    }))
  ).sort((left, right) => {
    const freshnessPriority =
      getReportPacketPriority(left.packetFreshness.label) -
      getReportPacketPriority(right.packetFreshness.label);
    if (freshnessPriority !== 0) {
      return freshnessPriority;
    }

    return new Date(right.updated_at ?? 0).getTime() - new Date(left.updated_at ?? 0).getTime();
  });

  const linkedCampaigns = mergeRecords(
    ((projectCampaignsResult.data ?? []) as Array<{
      id: string;
      project_id: string | null;
      title: string | null;
      summary: string | null;
      status: string | null;
      engagement_type: string | null;
      updated_at: string | null;
    }>).map((campaign) => ({
      ...campaign,
      approvedItemCount: engagementStatsByCampaign.get(campaign.id)?.approved ?? 0,
      pendingItemCount: engagementStatsByCampaign.get(campaign.id)?.pending ?? 0,
    })),
    ((explicitCampaignsResult.data ?? []) as Array<{
      id: string;
      project_id: string | null;
      title: string | null;
      summary: string | null;
      status: string | null;
      engagement_type: string | null;
      updated_at: string | null;
    }>).map((campaign) => ({
      ...campaign,
      approvedItemCount: engagementStatsByCampaign.get(campaign.id)?.approved ?? 0,
      pendingItemCount: engagementStatsByCampaign.get(campaign.id)?.pending ?? 0,
    }))
  );

  const linkedProjects = mergeRecords(
    primaryProjectResult.data ? [primaryProjectResult.data] : [],
    (explicitProjectsResult.data ?? []) as Array<{
      id: string;
      workspace_id: string;
      name: string | null;
      summary: string | null;
      status: string | null;
      plan_type: string | null;
      delivery_phase: string | null;
      updated_at: string | null;
    }>
  );

  const linkedPlanTitleById = new Map(
    linkedPlans.map((plan) => [plan.id, plan.title ?? "Untitled plan"] as const)
  );
  const linkedPlanIds = [...linkedPlanTitleById.keys()];

  const [projectModelsResult, planModelLinksResult] = await Promise.all([
    program.project_id
      ? supabase
          .from("models")
          .select(
            "id, project_id, scenario_set_id, title, model_family, status, config_version, owner_label, summary, last_validated_at, last_run_recorded_at, updated_at"
          )
          .eq("project_id", program.project_id)
          .order("updated_at", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
    linkedPlanIds.length
      ? supabase.from("model_links").select("model_id, link_type, linked_id").eq("link_type", "plan").in("linked_id", linkedPlanIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const projectModelsUnreadable = reads.check("models on the primary project", projectModelsResult);
  const planModelLinksUnreadable = reads.check("models linked to this program's plans", planModelLinksResult);

  const planBasedModelIds = Array.from(
    new Set(((planModelLinksResult.data ?? []) as Array<{ model_id: string }>).map((link) => link.model_id))
  );

  const [planBasedModelsResult, supportingModelLinksResult] = await Promise.all([
    planBasedModelIds.length
      ? supabase
          .from("models")
          .select(
            "id, project_id, scenario_set_id, title, model_family, status, config_version, owner_label, summary, last_validated_at, last_run_recorded_at, updated_at"
          )
          .in("id", planBasedModelIds)
      : Promise.resolve({ data: [], error: null }),
    (projectModelsResult.data ?? []).length || planBasedModelIds.length
      ? supabase
          .from("model_links")
          .select("model_id, link_type, linked_id")
          .in(
            "model_id",
            Array.from(
              new Set([
                ...((projectModelsResult.data ?? []) as Array<{ id: string }>).map((model) => model.id),
                ...planBasedModelIds,
              ])
            )
          )
      : Promise.resolve({ data: [], error: null }),
  ]);

  const planBasedModelsUnreadable = reads.check("model records linked through this program's plans", planBasedModelsResult);
  /**
   * Narrower than `supportingModelsUnreadable` on purpose: the model records can
   * load while their link sets do not. Suppressing the whole section would deny
   * a planner models that were read fine — but the per-model readiness verdict
   * and run/report counts are built from `supportingModelLinksByModel.get(id) ??
   * []`, so a failed read reappears as a confident "0 runs" and a "Missing
   * basis: …" describing the failure rather than the model.
   */
  const supportingModelLinksUnreadable = reads.check(
    "the supporting models' own link sets",
    supportingModelLinksResult
  );

  // The plan lane feeds the model lane: if the plans could not be read, the
  // model ids derived from them are missing too, so "no supporting models" would
  // be a second-order lie.
  const supportingModelsUnreadable =
    projectModelsUnreadable || planModelLinksUnreadable || planBasedModelsUnreadable || linkedPlansUnreadable;

  const supportingModelLinksByModel = new Map<string, Array<{ model_id: string; link_type: string; linked_id: string }>>();
  for (const link of (supportingModelLinksResult.data ?? []) as Array<{ model_id: string; link_type: string; linked_id: string }>) {
    const current = supportingModelLinksByModel.get(link.model_id) ?? [];
    current.push(link);
    supportingModelLinksByModel.set(link.model_id, current);
  }

  const planTitlesByModel = new Map<string, string[]>();
  for (const link of (planModelLinksResult.data ?? []) as Array<{ model_id: string; linked_id: string }>) {
    const title = linkedPlanTitleById.get(link.linked_id);
    if (!title) continue;
    const current = planTitlesByModel.get(link.model_id) ?? [];
    if (!current.includes(title)) current.push(title);
    planTitlesByModel.set(link.model_id, current);
  }

  const supportingModels = mergeSupportingProgramModels<SupportingProgramModelBase>(
    (projectModelsResult.data ?? []) as SupportingProgramModelBase[],
    (planBasedModelsResult.data ?? []) as SupportingProgramModelBase[]
  ).map((model) => {
    const workspaceSummary = buildModelWorkspaceSummary({
      modelStatus: model.status,
      projectId: model.project_id,
      scenarioSetId: model.scenario_set_id,
      configVersion: model.config_version,
      ownerLabel: model.owner_label,
      assumptionsSummary: null,
      inputSummary: null,
      outputSummary: null,
      lastValidatedAt: model.last_validated_at,
      lastRunRecordedAt: model.last_run_recorded_at,
      links: supportingModelLinksByModel.get(model.id) ?? [],
    });

    return {
      ...model,
      ...workspaceSummary,
      linkedPlanTitles: planTitlesByModel.get(model.id) ?? [],
    };
  });

  const fundingOpportunities = (fundingOpportunitiesResult.data ?? []).map((item) => ({
    ...item,
    project: Array.isArray(item.projects) ? (item.projects[0] ?? null) : item.projects ?? null,
  }));
  // A pursued call with a recorded award is committed money, not likely money, the
  // same as on the project page. Only awards naming a pursued call can change the total.
  const pursuedCallIds = likelyFundingOpportunities(fundingOpportunities, []).map((opportunity) => opportunity.id);
  const awardLinksResult =
    pursuedCallIds.length > 0 && !fundingOpportunitiesUnreadable
      ? await supabase
          .from("funding_awards")
          .select("funding_opportunity_id", { count: "exact" })
          .eq("workspace_id", program.workspace_id)
          .in("funding_opportunity_id", pursuedCallIds)
      : { data: [], error: null, count: 0 };
  // A failed or cut-short read cannot say which calls have an award.
  const awardLinksUnreadable =
    reads.check("awards recorded for these calls", awardLinksResult) ||
    awardLinksResult.count !== (awardLinksResult.data ?? []).length;
  const pursuedDollars = summarizePursuedDollars(fundingOpportunities, awardLinksResult.data ?? []);

  // The readiness checklist and the workflow verdict are computed FROM those
  // counts. A zero that came from a failed read produces a confident "nothing is
  // linked yet" verdict, which is the same lie one level up. Withhold the
  // verdict rather than restate the failure as it.
  const readinessBasisUnreadable =
    linkedProjectsUnreadable || linkedPlansUnreadable || linkedReportsUnreadable || linkedCampaignsUnreadable;

  const readiness = buildProgramReadiness({
    cycleName: program.cycle_name,
    hasProject: linkedProjects.length > 0,
    planCount: linkedPlans.length,
    reportCount: linkedReports.length,
    engagementCampaignCount: linkedCampaigns.length,
    sponsorAgency: program.sponsor_agency,
    fiscalYearStart: program.fiscal_year_start,
    fiscalYearEnd: program.fiscal_year_end,
    nominationDueAt: program.nomination_due_at,
    adoptionTargetAt: program.adoption_target_at,
  });

  const supportingModelReadyCount = supportingModels.filter((model) => model.readiness.ready).length;
  const projectBasedModelCount = supportingModels.filter((model) => model.supportBasis !== "plan").length;
  const planBasedModelCount = supportingModels.filter((model) => model.supportBasis !== "project").length;
  const linkedBasisCount = linkedPlans.length + linkedReports.length + linkedCampaigns.length + supportingModels.length;

  const workflow = buildProgramWorkflowSummary({
    programStatus: program.status,
    readiness,
    planCount: linkedPlans.length,
    reportCount: linkedReports.length,
    generatedReportCount: linkedReports.filter((report) => report.status === "generated").length,
    engagementCampaignCount: linkedCampaigns.length,
    approvedEngagementItemCount: linkedCampaigns.reduce((sum, item) => sum + item.approvedItemCount, 0),
    pendingEngagementItemCount: linkedCampaigns.reduce((sum, item) => sum + item.pendingItemCount, 0),
  });
  const programReportAttentionCount = linkedReports.filter(
    (report) => report.packetFreshness.label === PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED || report.packetFreshness.label === PACKET_FRESHNESS_LABELS.NO_PACKET
  ).length;
  const programReportQueueItems = linkedReports.slice(0, 4).map((report) => {
    const badges: Array<{ label: string; value?: string | number | null }> = [
      { label: report.packetFreshness.label },
      { label: "Artifacts", value: report.artifactCount },
    ];

    return {
      key: report.id,
      href: getReportNavigationHref(report.id, report.packetFreshness.label),
      title: report.title ?? "Untitled report",
      subtitle: `${linkBasisLabel(report.linkBasis)} · ${formatReportTypeLabel(report.report_type)}`,
      detail: report.packetFreshness.detail,
      badges,
    };
  });

  /*
    A RECORD HUB: breadcrumb, title, one status line, then tabs. The page used to
    be one scroll of section cards under a two-card header, with the
    workspace-wide command board repeated beside the program's own controls.

    Each tab names the reads that failed behind it, so a failure inside a closed
    tab is announced above the strip. A sub-read (artifacts, engagement items,
    a model's own link set) is listed under its own name: the records it
    belongs to can load while the counts drawn from it do not.
  */
  const programTabs: PageTabDefinition<ProgramTabKey>[] = [
    {
      key: "overview",
      label: "Overview",
      unreadable: unreadableLanes([
        ["readiness checks", readinessBasisUnreadable],
        ["linked basis count", readinessBasisUnreadable || supportingModelsUnreadable],
      ]),
    },
    {
      key: "funding",
      label: "Funding",
      // Assistant quick links, the grants registry and the workspace summary all
      // deep-link to this section by fragment.
      anchors: ["program-funding-opportunities"],
      unreadable: unreadableLanes([
        ["funding opportunities", fundingOpportunitiesUnreadable],
        ["project choices", selectableProjectsUnreadable],
      ]),
    },
    {
      key: "linked",
      label: "Linked work",
      unreadable: unreadableLanes([
        ["projects", projectListUnreadable],
        ["plans", linkedPlansUnreadable],
        ["supporting models", supportingModelsUnreadable],
        ["supporting model link sets", supportingModelLinksUnreadable],
        ["reports", linkedReportsUnreadable],
        ["stored report artifacts", reportArtifactsUnreadable],
        ["engagement campaigns", linkedCampaignsUnreadable],
        ["engagement items", engagementItemsUnreadable],
      ]),
    },
    {
      key: "edit",
      label: "Edit program",
      anchors: ["program-projects"],
      unreadable: unreadableLanes([
        ["linked records", linksUnreadable],
        ["project choices", selectableProjectsUnreadable],
        ["plan choices", selectablePlansUnreadable],
        ["report choices", selectableReportsUnreadable],
        ["engagement campaign choices", selectableCampaignsUnreadable],
      ]),
    },
  ];
  const offeredTabs = programTabs.filter((tab) => tab.key !== "edit" || canEdit);
  const activeTab = resolvePageTab(offeredTabs, resolvedSearchParams.tab, "overview");

  return (
    <section className="module-page space-y-6">
      <CartographicSurfaceWide />
      <RecordHubHeader
        parentHref="/programs"
        parentLabel="Programming cycles"
        title={program.title}
        status={
          <>
            <StatusBadge tone={programStatusTone(program.status)}>{formatProgramStatusLabel(program.status)}</StatusBadge>
            <span className="module-record-chip"><span>Type</span><strong>{formatProgramTypeLabel(program.program_type)}</strong></span>
          </>
        }
        description={
          program.summary ||
          "Track scope, timing, delivery relationships, and linked work in a single record for the program."
        }
      />

      {reads.any ? (
        <StateBlock
          tone="danger"
          title="Some program records unavailable"
          description={`${reads.describe()} ${reads.messages().join(" · ")}`}
        />
      ) : null}

      <PageTabNav
        tabs={offeredTabs}
        activeKey={activeTab}
        basePath={`/programs/${program.id}`}
        searchParams={resolvedSearchParams}
        ariaLabel="Program sections"
      />

      <PageTabPanel tabKey="overview" active={activeTab === "overview"}>
        <div className="space-y-6">
          <p className="text-label text-muted-foreground">
            {readinessBasisUnreadable
              ? "Readiness is withheld: part of this package's linked basis could not be read, so any verdict here would be computed from counts that are not known to be complete."
              : readiness.label}
          </p>

          {/* The doors to this record's sub-routes. They sat in the old header and
              stay on the default tab so a planner still reaches them in one click. */}
          <div className="flex flex-wrap items-center gap-2">
            {offersWorkProgram ? (
              <>
                <Link href={`/programs/${programId}/work-program`} className="module-record-chip">
                  <span>Work program</span><strong>Prepare OWP / UPWP</strong>
                </Link>
                <Link href={`/programs/${programId}/work-program#actual-work`} className="module-record-chip">Administer a reporting period</Link>
              </>
            ) : null}
            {/* The only door to the measure fund, and shown for a local measure alone:
                an RTIP row has no ordinance, receipts or sub-recipients. */}
            {program.program_type === "local_measure" ? (
              <Link href={`/programs/${programId}/measure`} className="module-record-chip">
                <span>Measure fund</span><strong>Receipts, allocations &amp; claims</strong>
              </Link>
            ) : null}
          </div>

          <div className="module-summary-grid cols-3">
            <div className="module-summary-card">
              <p className="module-summary-label">Cycle</p>
              <p className="module-summary-value text-xl">{program.cycle_name}</p>
              <p className="module-summary-detail">{formatFiscalWindow(program.fiscal_year_start, program.fiscal_year_end)}</p>
            </div>
            <div className="module-summary-card">
              <p className="module-summary-label">Linked basis</p>
              <p className="module-summary-value">
                {readinessBasisUnreadable || supportingModelsUnreadable ? UNKNOWN_COUNT : linkedBasisCount}
              </p>
              <p className="module-summary-detail">
                {readinessBasisUnreadable || supportingModelsUnreadable
                  ? "Part of the linked basis could not be read, so this count is unknown rather than zero."
                  : "Plans, models, reports, and engagement records tied into this package."}
              </p>
            </div>
            <div className="module-summary-card">
              <p className="module-summary-label">Schedule</p>
              <p className="module-summary-value">
                {readinessBasisUnreadable ? UNKNOWN_COUNT : `${readiness.readyCheckCount}/${readiness.totalCheckCount}`}
              </p>
              <p className="module-summary-detail">
                {readinessBasisUnreadable
                  ? "The checks are computed from linked records this page could not read."
                  : "Readiness checks satisfied across metadata and supporting evidence."}
              </p>
            </div>
          </div>

      <div className="grid gap-6 xl:grid-cols-[0.9fr_1.1fr]">
        <ProgramReadinessCard readiness={readiness} workflow={workflow} basisUnreadable={readinessBasisUnreadable} />
        <ProgramCycleMetadataCard program={program} linkedProjectCount={linkedProjects.length} calendar={workspaceCalendar} />
      </div>
        </div>
      </PageTabPanel>

      <PageTabPanel tabKey="funding" active={activeTab === "funding"}>
        <div className="space-y-6">
          <article id="program-funding-opportunities" className="module-section-surface">
            <div className="module-section-header">
              <div className="module-section-heading">
                <h2 className="module-section-title">Linked funding opportunities</h2>
                <p className="module-section-description">
                  Track open and upcoming calls against this funding cycle.
                </p>
              </div>
              <span className="module-inline-item">
                <CalendarClock className="h-3.5 w-3.5" />
                <strong>{fundingOpportunitiesUnreadable ? UNKNOWN_COUNT : fundingOpportunities.length}</strong> linked
              </span>
            </div>

            <div className="module-summary-grid cols-2 mt-5">
              <div className="module-summary-card">
                <p className="module-summary-label">Tracked opportunities</p>
                <p className="module-summary-value">
                  {fundingOpportunitiesUnreadable ? UNKNOWN_COUNT : fundingOpportunities.length}
                </p>
                <p className="module-summary-detail">
                  {fundingOpportunitiesUnreadable
                    ? "The opportunities on this cycle could not be read, so this count is unknown rather than zero."
                    : "Open, upcoming, and awarded opportunities tied to this cycle."}
                </p>
              </div>
              <div className="module-summary-card">
                <p className="module-summary-label">Likely dollars</p>
                <p className="module-summary-value text-base leading-tight">
                  {fundingOpportunitiesUnreadable || awardLinksUnreadable
                    ? UNKNOWN_COUNT
                    : formatMoney(pursuedDollars.amount, { precision: "whole", absent: "Not set" })}
                </p>
                <p className="module-summary-detail">
                  {fundingOpportunitiesUnreadable
                    ? "A dollar total cannot be shown when the opportunities behind it could not be read. A $0 here would read as a finding."
                    : awardLinksUnreadable
                      ? "Unknown. The awards recorded for these calls could not be read."
                      : pursuedDollars.note}
                </p>
              </div>
            </div>

            <div className="mt-5 space-y-5">
              {canEdit ? (
                <FundingOpportunityCreator
                  programs={[{ id: program.id, title: program.title }]}
                  projects={(projectsResult.data ?? []).map((project) => ({ id: project.id, name: project.name }))}
                  defaultProgramId={program.id}
                  defaultProjectId={program.project_id}
                  calendar={workspaceCalendar}
                  title="New cycle opportunity"
                  description="Log a specific grant or formula opportunity tied to this program record."
                />
              ) : null}

              {fundingOpportunitiesUnreadable ? (
                <SectionReadFailure title="Funding opportunities unavailable" noun="funding opportunities" compact={false} />
              ) : fundingOpportunities.length === 0 ? (
                <EmptyState
                  title="No linked funding opportunities"
                  description={canEdit ? "Add the first open or upcoming opportunity so the cycle record can carry real pursuit timing and ownership." : undefined}
                />
              ) : (
                <div className="space-y-3">
                  {fundingOpportunities.map((opportunity) => (
                    <div key={opportunity.id} className="module-record-row">
                      <div className="module-record-head">
                        <div className="module-record-main">
                          <div className="module-record-kicker">
                            <StatusBadge tone={fundingOpportunityStatusTone(opportunity.opportunity_status)}>
                              {formatFundingOpportunityStatusLabel(opportunity.opportunity_status)}
                            </StatusBadge>
                            <StatusBadge tone={fundingOpportunityDecisionTone(opportunity.decision_state)}>
                              {formatFundingOpportunityDecisionLabel(opportunity.decision_state)}
                            </StatusBadge>
                          </div>

                          <div className="space-y-1.5">
                            <div className="flex flex-wrap items-start justify-between gap-3">
                              <h3 className="module-record-title text-[1.02rem]">{opportunity.title}</h3>
                              <Link className="text-sm underline" href={`/grants/award-conditions?opportunityId=${opportunity.id}`}>Award conditions</Link>
                              {opportunity.has_source_backed_issuance?<p className="text-sm">Source-backed issuance is documented, independent of pursuit status.</p>:null}
                              <p className="module-record-stamp">Updated {formatWorkspaceRecordTime(opportunity.updated_at, workspaceCalendar)}</p>
                            </div>
                            <p className="module-record-summary line-clamp-2">
                              {opportunity.summary || "No summary on file yet for this funding opportunity."}
                            </p>
                            <MetaList>
                              <MetaItem>Agency {opportunity.agency_name || "Not set"}</MetaItem>
                              <MetaItem>Lead contact {opportunity.owner_label || "Not set"}</MetaItem>
                              <MetaItem>Application frequency {opportunity.cadence_label || "Not set"}</MetaItem>
                              <MetaItem>Likely {formatMoney(opportunity.expected_award_amount, { precision: "whole", absent: "Not set" })}</MetaItem>
                              <MetaItem>Opens {formatDeadline(opportunity.opens_at, "opens", calendar.timeZone)}</MetaItem>
                              <MetaItem>Closes {formatDeadline(opportunity.closes_at, "closes", calendar.timeZone)}</MetaItem>
                              <MetaItem>Decision due {formatDeadline(opportunity.decision_due_at, "decision", calendar.timeZone)}</MetaItem>
                              {opportunity.project?.name ? <MetaItem>Project {opportunity.project.name}</MetaItem> : null}
                            </MetaList>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </article>
        </div>
      </PageTabPanel>

      <PageTabPanel tabKey="linked" active={activeTab === "linked"}>
        <div className="space-y-6">
          <article className="module-section-surface">
            <div className="module-section-header">
              <div className="module-section-heading">
                <h2 className="module-section-title">Supporting records and evidence</h2>
                <p className="module-section-description">
                  Programs inherit context from the primary project and linked plans, so model support stays visible alongside the rest of the package evidence.
                </p>
              </div>
            </div>

            <div className="mt-5 space-y-5">
              <ProgramProjectList programId={program.id} rows={projectListResult.data} canEdit={canEdit} />

              <div>
                <div className="mb-3 flex items-center gap-2">
                  <ClipboardList className="h-4 w-4 text-muted-foreground" />
                  <h3 className="text-sm font-semibold text-muted-foreground">Plans</h3>
                </div>
                {linkedPlansUnreadable ? (
                  <SectionReadFailure title="Plan links unavailable" noun="linked plan records" />
                ) : linkedPlans.length === 0 ? (
                  <EmptyState title="No linked plans" description="Attach plan records that justify why this package belongs in the cycle." />
                ) : (
                  <div className="space-y-3">
                    {linkedPlans.map((plan) => (
                      <Link key={plan.id} href={`/plans/${plan.id}`} className="module-record-row is-interactive group block">
                        <div className="module-record-head">
                          <div className="module-record-main">
                            <div className="module-record-kicker">
                              <StatusBadge tone={planStatusTone(plan.status)}>{formatPlanStatusLabel(plan.status)}</StatusBadge>
                              <span className="module-record-chip"><span>Type</span><strong>{formatPlanTypeLabel(plan.plan_type)}</strong></span>
                            </div>
                            <div className="space-y-1.5">
                              <h4 className="module-record-title text-[1.02rem] transition group-hover:text-primary">
                                {plan.title ?? "Untitled plan"}
                              </h4>
                              <p className="module-record-summary line-clamp-2">
                                {plan.summary || "No summary on file for this linked plan record."}
                              </p>
                            </div>
                          </div>
                        </div>
                      </Link>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <div className="mb-3 flex items-center gap-2">
                  <Database className="h-4 w-4 text-muted-foreground" />
                  <h3 className="text-sm font-semibold text-muted-foreground">Models</h3>
                </div>
                {supportingModelsUnreadable ? (
                  <SectionReadFailure title="Supporting models unavailable" noun="supporting model records" />
                ) : supportingModels.length === 0 ? (
                  <EmptyState
                    title="No supporting models visible"
                    description="Anchor models to the primary project or linked plans so the package carries an explicit modeling basis."
                  />
                ) : (
                  <div className="space-y-3">
                    <div className="grid gap-3 md:grid-cols-3">
                      <div className="rounded-[0.5rem] border border-border/70 bg-background/80 px-4 py-3">
                        <p className="text-label font-semibold text-muted-foreground">Supporting models</p>
                        <p className="mt-1 text-sm font-semibold text-foreground">{supportingModels.length}</p>
                        <p className="mt-1 text-xs text-muted-foreground">{supportingModelReadyCount} fully ready.</p>
                      </div>
                      <div className="rounded-[0.5rem] border border-border/70 bg-background/80 px-4 py-3">
                        <p className="text-label font-semibold text-muted-foreground">Project context</p>
                        <p className="mt-1 text-sm font-semibold text-foreground">{projectBasedModelCount}</p>
                        <p className="mt-1 text-xs text-muted-foreground">Models anchored to the package project.</p>
                      </div>
                      <div className="rounded-[0.5rem] border border-border/70 bg-background/80 px-4 py-3">
                        <p className="text-label font-semibold text-muted-foreground">Linked plan basis</p>
                        <p className="mt-1 text-sm font-semibold text-foreground">{planBasedModelCount}</p>
                        <p className="mt-1 text-xs text-muted-foreground">Models surfaced through linked plans.</p>
                      </div>
                    </div>

                    <div className="space-y-3">
                      {supportingModels.map((model) => (
                        <Link key={model.id} href={`/models/${model.id}`} className="module-record-row is-interactive group block">
                          <div className="module-record-head">
                            <div className="module-record-main">
                              <div className="module-record-kicker">
                                <StatusBadge tone={modelStatusTone(model.status)}>{formatModelStatusLabel(model.status)}</StatusBadge>
                                <span className="module-record-chip"><span>Family</span><strong>{formatModelFamilyLabel(model.model_family)}</strong></span>
                              </div>
                              <div className="space-y-1.5">
                                <h4 className="module-record-title text-[1.02rem] transition group-hover:text-primary">
                                  {model.title ?? "Untitled model"}
                                </h4>
                                <p className="module-record-summary line-clamp-2">
                                  {model.summary || "No summary on file for this supporting model record."}
                                </p>
                                <MetaList>
                                  {supportingModelLinksUnreadable ? (
                                    <MetaItem>Readiness and linkage counts unavailable: link set unreadable</MetaItem>
                                  ) : (
                                    <MetaItem>{model.readiness.label}</MetaItem>
                                  )}
                                  <MetaItem>Via {modelSupportBasisLabel(model.supportBasis)}</MetaItem>
                                  <MetaItem>{model.config_version ? `Config ${model.config_version}` : "Config pending"}</MetaItem>
                                  <MetaItem>{model.owner_label ? `Owner ${model.owner_label}` : "Owner pending"}</MetaItem>
                                  {supportingModelLinksUnreadable ? null : (
                                    <>
                                      <MetaItem>{model.linkageCounts.runs} runs</MetaItem>
                                      <MetaItem>{model.linkageCounts.reports} reports</MetaItem>
                                    </>
                                  )}
                                  {model.linkedPlanTitles.map((title) => (
                                    <MetaItem key={`${model.id}-${title}`}>Plan {title}</MetaItem>
                                  ))}
                                </MetaList>
                                <p className="text-sm text-muted-foreground">
                                  {supportingModelLinksUnreadable
                                    ? "No readiness verdict is shown for this model: it is computed from runs and reports this page could not read, so any gap listed here would describe the failed read rather than the model."
                                    : model.readiness.missingCheckLabels.length > 0
                                      ? `Missing basis: ${model.readiness.missingCheckLabels.join(", ")}.`
                                      : model.workflow.reason}
                                </p>
                              </div>
                            </div>
                          </div>
                        </Link>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div>
                <div className="mb-3 flex items-center gap-2">
                  <FileStack className="h-4 w-4 text-muted-foreground" />
                  <h3 className="text-sm font-semibold text-muted-foreground">Reports</h3>
                </div>
                {linkedReportsUnreadable ? (
                  <SectionReadFailure title="Report links unavailable" noun="linked report packets" />
                ) : linkedReports.length === 0 ? (
                  <EmptyState title="No linked reports or packets" description="Attach reports or packet records that support the programming narrative." />
                ) : (
                  <div className="space-y-3">
                    <ReportPacketCommandQueue
                      title="Program packet queue"
                      description="The next report packet actions supporting this programming record."
                      total={linkedReports.length}
                      items={programReportQueueItems}
                      emptyLabel="No queued packet work is linked to this program right now."
                    />
                    <div className="flex flex-wrap gap-2">
                      {reportArtifactsUnreadable ? (
                        // "Packets current" is an all-clear, and packet freshness
                        // is computed from the artifact rows. An all-clear from a
                        // read that failed is the worst possible direction to be
                        // wrong in, so it is withheld.
                        <StatusBadge tone="warning">Packet freshness unavailable</StatusBadge>
                      ) : programReportAttentionCount > 0 ? (
                        <StatusBadge tone="warning">{programReportAttentionCount} need attention</StatusBadge>
                      ) : (
                        <StatusBadge tone="success">Packets current</StatusBadge>
                      )}
                    </div>
                    {linkedReports.map((report) => (
                      <Link key={report.id} href={getReportNavigationHref(report.id, report.packetFreshness.label)} className="module-record-row is-interactive group block">
                        <div className="module-record-head">
                          <div className="module-record-main">
                            <div className="module-record-kicker">
                              <StatusBadge tone={reportStatusTone(report.status)}>{formatReportStatusLabel(report.status)}</StatusBadge>
                              <StatusBadge tone={report.packetFreshness.tone}>{report.packetFreshness.label}</StatusBadge>
                            </div>
                            <div className="space-y-1.5">
                              <h4 className="module-record-title text-[1.02rem] transition group-hover:text-primary">
                                {report.title ?? "Untitled report"}
                              </h4>
                              <p className="module-record-summary line-clamp-2">
                                {report.summary || "No summary on file for this linked packet record."}
                              </p>
                              <MetaList>
                                <MetaItem>
                                  {reportArtifactsUnreadable
                                    ? "Artifact count unavailable: the stored artifacts could not be read"
                                    : `${report.artifactCount} artifacts`}
                                </MetaItem>
                                <MetaItem>
                                  {report.generated_at ? `Generated ${formatWorkspaceRecordTime(report.generated_at, workspaceCalendar)}` : "Not generated"}
                                </MetaItem>
                                <MetaItem>{report.packetFreshness.detail}</MetaItem>
                              </MetaList>
                            </div>
                          </div>
                        </div>
                      </Link>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <div className="mb-3 flex items-center gap-2">
                  <MessagesSquare className="h-4 w-4 text-muted-foreground" />
                  <h3 className="text-sm font-semibold text-muted-foreground">Engagement</h3>
                </div>
                {linkedCampaignsUnreadable ? (
                  <SectionReadFailure title="Engagement links unavailable" noun="linked engagement campaigns" />
                ) : linkedCampaigns.length === 0 ? (
                  <EmptyState title="No engagement evidence linked" description="Attach outreach campaigns so the package carries a visible public record basis." />
                ) : (
                  <div className="space-y-3">
                    {linkedCampaigns.map((campaign) => (
                      <Link key={campaign.id} href={`/engagement/${campaign.id}`} className="module-record-row is-interactive group block">
                        <div className="module-record-head">
                          <div className="module-record-main">
                            <div className="module-record-kicker">
                              <StatusBadge tone={engagementStatusTone(campaign.status ?? "draft")}>
                                {titleizeEngagementValue(campaign.status)}
                              </StatusBadge>
                              <span className="module-record-chip"><span>Type</span><strong>{titleizeEngagementValue(campaign.engagement_type)}</strong></span>
                            </div>
                            <div className="space-y-1.5">
                              <h4 className="module-record-title text-[1.02rem] transition group-hover:text-primary">
                                {campaign.title ?? "Untitled campaign"}
                              </h4>
                              <p className="module-record-summary line-clamp-2">
                                {campaign.summary || "No summary on file for this linked engagement campaign."}
                              </p>
                              <MetaList>
                                {engagementItemsUnreadable ? (
                                  <MetaItem>Item counts unavailable: the engagement items could not be read</MetaItem>
                                ) : (
                                  <>
                                    <MetaItem>{campaign.approvedItemCount} approved items</MetaItem>
                                    <MetaItem>{campaign.pendingItemCount} pending items</MetaItem>
                                  </>
                                )}
                              </MetaList>
                            </div>
                          </div>
                        </div>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </article>
        </div>
      </PageTabPanel>

      {canEdit ? (
        <PageTabPanel tabKey="edit" active={activeTab === "edit"}>
          <ProgramDetailControls
            calendar={workspaceCalendar}
            // The form keeps its choices between reloads, so choices left empty by a failed read must not survive it.
            key={linksUnreadable ? "links-unreadable" : "links-read"}
            program={program}
            projects={projectsResult.data ?? []}
            projectsUnreadable={selectableProjectsUnreadable}
            plans={allPlansResult.data ?? []}
            reports={allReportsResult.data ?? []}
            engagementCampaigns={allCampaignsResult.data ?? []}
            selectedLinks={{
              plans: planLinkIds,
              reports: reportLinkIds,
              engagementCampaigns: campaignLinkIds,
              relatedProjects: projectLinkIds,
            }}
            linksUnreadable={linksUnreadable}
          />
        </PageTabPanel>
      ) : null}
    </section>
  );
}
