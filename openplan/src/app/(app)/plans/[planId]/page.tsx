import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CartographicSurfaceWide } from "@/components/cartographic/cartographic-surface-wide";
import {
  Database,
  FolderKanban,
  GitBranch,
  MessagesSquare,
  Radar,
  ScrollText,
  ShieldCheck,
} from "lucide-react";
import { PlanDetailControls } from "@/components/plans/plan-detail-controls";
import { PageTabNav } from "@/components/ui/page-tab-nav";
import { PageTabPanel } from "@/components/ui/page-tab-panel";
import { RecordHubHeader } from "@/components/ui/record-hub-header";
import { StatusBadge } from "@/components/ui/status-badge";
import { EmptyState, StateBlock } from "@/components/ui/state-block";
import { titleizeEngagementValue, engagementStatusTone } from "@/lib/engagement/catalog";
import { resolvePageTab } from "@/lib/ui/page-tabs";
import { buildPlanTabs } from "./_tabs";
import { formatWorkspaceRecordTime, loadWorkspaceCalendar, verifiedCalendar } from "@/lib/time/workspace-calendar";
import { ReadFailureLog } from "@/lib/ui/read-failures";
import { canAccessWorkspaceAction, isReadOnlyWorkspaceRole } from "@/lib/auth/role-matrix";
import { readRecordWorkspaceRole } from "@/lib/workspaces/membership";
import { ReadOnlyAccessNote } from "@/components/workspaces/read-only-access-note";
import { createClient } from "@/lib/supabase/server";
import {
  buildPlanArtifactCoverage,
  buildPlanReadiness,
  buildPlanWorkflowSummary,
  formatPlanLinkTypeLabel,
  formatPlanStatusLabel,
  formatPlanTypeLabel,
  planStatusTone,
} from "@/lib/plans/catalog";
import {
  buildModelWorkspaceSummary,
  formatModelFamilyLabel,
  formatModelStatusLabel,
  modelStatusTone,
} from "@/lib/models/catalog";
import { formatReportStatusLabel, formatReportTypeLabel, reportStatusTone } from "@/lib/reports/catalog";
import { scenarioStatusTone } from "@/lib/scenarios/catalog";
import { CAMPAIGN_ITEM_STATUS_COLUMNS, readEveryCampaignItem } from "@/lib/engagement/campaign-item-reads";
import { isUuid } from "@/lib/uuid";
import { loadPlanRowForRequest } from "./_components/plan-row-for-request";
import { titleize } from "@/lib/ui/value-label";

type LinkedArtifactBase = {
  id: string;
  title: string | null;
  status: string | null;
  project_id: string | null;
  updated_at: string | null;
};

type ScenarioArtifactBase = LinkedArtifactBase & {
  summary: string | null;
  planning_question: string | null;
  baseline_entry_id: string | null;
  entryCount: number;
  readyEntryCount: number;
  attachedRunCount: number;
};

type CampaignArtifactBase = LinkedArtifactBase & {
  summary: string | null;
  engagement_type: string | null;
  categoryCount: number;
  itemCount: number;
  approvedItemCount: number;
  pendingItemCount: number;
  flaggedItemCount: number;
};

type ReportArtifactBase = LinkedArtifactBase & {
  summary: string | null;
  report_type: string | null;
  generated_at: string | null;
  latest_artifact_kind: string | null;
  linkedRunCount: number;
  enabledSectionCount: number;
  artifactCount: number;
};

type LinkedProjectBase = LinkedArtifactBase & {
  summary?: string | null;
  plan_type?: string | null;
  delivery_phase?: string | null;
};

type SupportingModelBase = {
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

function mergeSupportingModels<T extends { id: string }>(
  projectItems: T[],
  explicitItems: T[]
): Array<T & { linkBasis: "project" | "plan_link" | "both" }> {
  const merged = new Map<string, T & { linkBasis: "project" | "plan_link" | "both" }>();

  for (const item of projectItems) {
    merged.set(item.id, { ...item, linkBasis: "project" });
  }

  for (const item of explicitItems) {
    const current = merged.get(item.id);
    if (current) {
      merged.set(item.id, { ...current, ...item, linkBasis: "both" });
      continue;
    }
    merged.set(item.id, { ...item, linkBasis: "plan_link" });
  }

  return [...merged.values()];
}

function modelLinkBasisLabel(value: "project" | "plan_link" | "both"): string {
  if (value === "both") return "Project + plan link";
  if (value === "project") return "From primary project";
  return "Explicit model link";
}

function mergeArtifacts<T extends { id: string }>(
  projectItems: T[],
  explicitItems: T[]
): Array<T & { linkBasis: "project" | "plan_link" | "both" }> {
  const merged = new Map<string, T & { linkBasis: "project" | "plan_link" | "both" }>();

  for (const item of projectItems) {
    merged.set(item.id, { ...item, linkBasis: "project" });
  }

  for (const item of explicitItems) {
    const current = merged.get(item.id);
    if (current) {
      merged.set(item.id, { ...current, ...item, linkBasis: "both" });
      continue;
    }
    merged.set(item.id, { ...item, linkBasis: "plan_link" });
  }

  return [...merged.values()];
}

function linkBasisLabel(value: "project" | "plan_link" | "both"): string {
  if (value === "both") return "Project + plan link";
  if (value === "project") return "From primary project";
  return "Explicit plan link";
}

function pluralize(count: number, singular: string, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}

/**
 * What a section says INSTEAD of its empty state when the read behind it failed.
 *
 * "No scenario sets linked" is a claim about this plan. A 400, an RLS refusal or
 * a dropped column is not evidence for it, and a planner who reads that sentence
 * will go and re-link work that is already there. So the section says what is
 * actually true — the read failed — and nothing about how many records exist.
 */
function SectionReadFailure({ title, noun }: { title: string; noun: string }) {
  return (
    <div className="mt-5">
      <StateBlock
        tone="danger"
        title={title}
        description={`The ${noun} for this plan could not be read, so this section cannot say whether any are linked. It is not a statement that none exist. Retry, and tell your operator if it persists.`}
        compact
      />
    </div>
  );
}

/** A count that cannot be trusted is shown as unknown, never as zero. */
const UNKNOWN_COUNT = "—";

export default async function PlanDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ planId: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { planId } = await params;
  if (!isUuid(planId)) notFound();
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
  // empty table — stated the failure as a fact about the planner's workspace.
  const reads = new ReadFailureLog();

  // Shared with `layout.tsx`, which answers 404 for an absent plan first.
  const planResult = await loadPlanRowForRequest(planId);

  // The one load-bearing read on this page, and the one place where "could not
  // read it" and "it is not there" must not be merged: `notFound()` tells the
  // planner this plan does not exist, and a 400 or a policy failure is not
  // evidence of that. It raises instead, so the route's error boundary says
  // something a retry can act on.
  if (planResult.error) {
    throw new Error(`Could not read this plan: ${planResult.error.message}`);
  }

  const plan = planResult.data;

  if (!plan) {
    notFound();
  }

  // plans.write, as the plan update route checks.
  const workspaceRole = await readRecordWorkspaceRole(supabase, user.id, plan.workspace_id, reads);
  const canEdit = canAccessWorkspaceAction("plans.write", workspaceRole);

  const calendarRead = loadWorkspaceCalendar(supabase, plan.workspace_id);
  const [
    projectsResult,
    projectResult,
    planLinksResult,
    projectScenariosResult,
    projectCampaignsResult,
    projectReportsResult,
  ] = await Promise.all([
      supabase
        .from("projects")
        .select("id, name, status, delivery_phase, updated_at")
        .eq("workspace_id", plan.workspace_id)
        .order("updated_at", { ascending: false }),
      plan.project_id
        ? supabase
            .from("projects")
            .select("id, workspace_id, name, summary, status, plan_type, delivery_phase, updated_at")
            .eq("id", plan.project_id)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null }),
      supabase
        .from("plan_links")
        .select("id, plan_id, link_type, linked_id, label, created_at, updated_at")
        .eq("plan_id", plan.id),
      plan.project_id
        ? supabase
            .from("scenario_sets")
            .select("id, project_id, title, summary, planning_question, status, baseline_entry_id, updated_at")
            .eq("project_id", plan.project_id)
            .order("updated_at", { ascending: false })
        : Promise.resolve({ data: [], error: null }),
      plan.project_id
        ? supabase
            .from("engagement_campaigns")
            .select("id, project_id, title, summary, status, engagement_type, updated_at")
            .eq("project_id", plan.project_id)
            .order("updated_at", { ascending: false })
        : Promise.resolve({ data: [], error: null }),
      plan.project_id
        ? supabase
            .from("reports")
            .select("id, project_id, title, report_type, status, summary, generated_at, latest_artifact_kind, updated_at")
            .eq("project_id", plan.project_id)
            .order("updated_at", { ascending: false })
        : Promise.resolve({ data: [], error: null }),
    ]);
  const workspaceCalendar = verifiedCalendar(await calendarRead);

  reads.check("selectable projects", projectsResult);
  const primaryProjectUnreadable = reads.check("this plan's primary project", projectResult);
  const planLinksUnreadable = reads.check("this plan's link set", planLinksResult);
  const projectScenariosUnreadable = reads.check("scenario sets on the primary project", projectScenariosResult);
  const projectCampaignsUnreadable = reads.check("engagement campaigns on the primary project", projectCampaignsResult);
  const projectReportsUnreadable = reads.check("reports on the primary project", projectReportsResult);

  const planLinks = planLinksResult.data ?? [];
  const scenarioLinkIds = planLinks.filter((link) => link.link_type === "scenario_set").map((link) => link.linked_id);
  const campaignLinkIds = planLinks.filter((link) => link.link_type === "engagement_campaign").map((link) => link.linked_id);
  const reportLinkIds = planLinks.filter((link) => link.link_type === "report").map((link) => link.linked_id);
  const projectLinkIds = planLinks.filter((link) => link.link_type === "project_record").map((link) => link.linked_id);

  const [explicitScenariosResult, explicitCampaignsResult, explicitReportsResult, explicitProjectsResult] = await Promise.all([
    scenarioLinkIds.length
      ? supabase
          .from("scenario_sets")
          .select("id, project_id, title, summary, planning_question, status, baseline_entry_id, updated_at")
          .in("id", scenarioLinkIds)
      : Promise.resolve({ data: [], error: null }),
    campaignLinkIds.length
      ? supabase
          .from("engagement_campaigns")
          .select("id, project_id, title, summary, status, engagement_type, updated_at")
          .in("id", campaignLinkIds)
      : Promise.resolve({ data: [], error: null }),
    reportLinkIds.length
      ? supabase
          .from("reports")
          .select("id, project_id, title, report_type, status, summary, generated_at, latest_artifact_kind, updated_at")
          .in("id", reportLinkIds)
      : Promise.resolve({ data: [], error: null }),
    projectLinkIds.length
      ? supabase
          .from("projects")
          .select("id, workspace_id, name, summary, status, plan_type, delivery_phase, updated_at")
          .in("id", projectLinkIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const explicitScenariosUnreadable = reads.check("scenario sets linked to this plan", explicitScenariosResult);
  const explicitCampaignsUnreadable = reads.check("engagement campaigns linked to this plan", explicitCampaignsResult);
  const explicitReportsUnreadable = reads.check("reports linked to this plan", explicitReportsResult);
  const explicitProjectsUnreadable = reads.check("related project records", explicitProjectsResult);

  const [projectModelsResult, modelPlanLinksResult] = await Promise.all([
    plan.project_id
      ? supabase
          .from("models")
          .select(
            "id, project_id, scenario_set_id, title, model_family, status, config_version, owner_label, summary, last_validated_at, last_run_recorded_at, updated_at"
          )
          .eq("project_id", plan.project_id)
          .order("updated_at", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
    supabase.from("model_links").select("model_id, link_type, linked_id").eq("link_type", "plan").eq("linked_id", plan.id),
  ]);

  const projectModelsUnreadable = reads.check("models on the primary project", projectModelsResult);
  const modelPlanLinksUnreadable = reads.check("models linked to this plan", modelPlanLinksResult);

  const explicitModelIds = Array.from(
    new Set(((modelPlanLinksResult.data ?? []) as Array<{ model_id: string }>).map((link) => link.model_id))
  );

  const [explicitModelsResult, supportingModelLinksResult] = await Promise.all([
    explicitModelIds.length
      ? supabase
          .from("models")
          .select(
            "id, project_id, scenario_set_id, title, model_family, status, config_version, owner_label, summary, last_validated_at, last_run_recorded_at, updated_at"
          )
          .in("id", explicitModelIds)
      : Promise.resolve({ data: [], error: null }),
    (projectModelsResult.data ?? []).length || explicitModelIds.length
      ? supabase
          .from("model_links")
          .select("model_id, link_type, linked_id")
          .in(
            "model_id",
            Array.from(
              new Set([
                ...((projectModelsResult.data ?? []) as Array<{ id: string }>).map((model) => model.id),
                ...explicitModelIds,
              ])
            )
          )
      : Promise.resolve({ data: [], error: null }),
  ]);

  const explicitModelsUnreadable = reads.check("model records linked to this plan", explicitModelsResult);
  /**
   * The models themselves may have loaded while THEIR link sets did not. That is
   * a narrower failure than `supportingModelsUnreadable` and must stay separate:
   * suppressing the whole section would deny a planner model records that were
   * read perfectly well. But `buildModelWorkspaceSummary` is handed
   * `modelLinksByModel.get(id) ?? []`, so a failed read arrives as an empty link
   * set and comes back out as "0 datasets · 0 runs · 0 reports" and a per-model
   * "Missing basis: …" — a readiness verdict computed from records that were
   * never seen. Disclose those, keep the rest.
   */
  const supportingModelLinksUnreadable = reads.check(
    "the supporting models' own link sets",
    supportingModelLinksResult
  );

  const scenarioIds = Array.from(
    new Set([
      ...(projectScenariosResult.data ?? []).map((item) => item.id),
      ...(explicitScenariosResult.data ?? []).map((item) => item.id),
    ])
  );
  const campaignIds = Array.from(
    new Set([
      ...(projectCampaignsResult.data ?? []).map((item) => item.id),
      ...(explicitCampaignsResult.data ?? []).map((item) => item.id),
    ])
  );
  const reportIds = Array.from(
    new Set([
      ...(projectReportsResult.data ?? []).map((item) => item.id),
      ...(explicitReportsResult.data ?? []).map((item) => item.id),
    ])
  );

  const [
    scenarioEntriesResult,
    engagementCategoriesResult,
    engagementItemsResult,
    reportRunsResult,
    reportSectionsResult,
    reportArtifactsResult,
  ] = await Promise.all([
    scenarioIds.length
      ? supabase.from("scenario_entries").select("scenario_set_id, status, attached_run_id").in("scenario_set_id", scenarioIds)
      : Promise.resolve({ data: [], error: null }),
    campaignIds.length
      ? supabase.from("engagement_categories").select("campaign_id").in("campaign_id", campaignIds)
      : Promise.resolve({ data: [], error: null }),
    // Paged: a single read stops at PostgREST's 1,000-row cap with no error.
    readEveryCampaignItem<{ campaign_id: string; status: string | null }>(
      supabase,
      campaignIds,
      CAMPAIGN_ITEM_STATUS_COLUMNS
    ),
    reportIds.length
      ? supabase.from("report_runs").select("report_id").in("report_id", reportIds)
      : Promise.resolve({ data: [], error: null }),
    reportIds.length
      ? supabase.from("report_sections").select("report_id, enabled").in("report_id", reportIds)
      : Promise.resolve({ data: [], error: null }),
    reportIds.length
      ? supabase.from("report_artifacts").select("report_id").in("report_id", reportIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  // Each `check` is called unconditionally and combined afterwards — `||` would
  // short-circuit and leave the second failure out of the disclosure.
  const scenarioStatsUnreadable = reads.check("scenario entries", scenarioEntriesResult);
  const engagementCategoriesUnreadable = reads.check("engagement categories", engagementCategoriesResult);
  const engagementItemsUnreadable = reads.check("engagement items", engagementItemsResult);
  const campaignStatsUnreadable = engagementCategoriesUnreadable || engagementItemsUnreadable;
  const reportRunsUnreadable = reads.check("report runs", reportRunsResult);
  const reportSectionsUnreadable = reads.check("report sections", reportSectionsResult);
  const reportArtifactsUnreadable = reads.check("stored report artifacts", reportArtifactsResult);
  const reportStatsUnreadable = reportRunsUnreadable || reportSectionsUnreadable || reportArtifactsUnreadable;

  // A section is untrustworthy if ANY read feeding it failed — including the
  // link set, because a plan's records arrive through two doors (the primary
  // project and an explicit plan link) and losing either one is enough to make
  // "none linked" false.
  const linkedProjectsUnreadable = primaryProjectUnreadable || explicitProjectsUnreadable || planLinksUnreadable;
  const linkedScenariosUnreadable = projectScenariosUnreadable || explicitScenariosUnreadable || planLinksUnreadable;
  const linkedCampaignsUnreadable = projectCampaignsUnreadable || explicitCampaignsUnreadable || planLinksUnreadable;
  const linkedReportsUnreadable = projectReportsUnreadable || explicitReportsUnreadable || planLinksUnreadable;
  const supportingModelsUnreadable = projectModelsUnreadable || modelPlanLinksUnreadable || explicitModelsUnreadable;

  // The readiness checklist, the artifact-coverage line and the workflow verdict
  // are all computed FROM those counts. A zero that came from a failed read
  // produces a confident "nothing is linked yet" verdict, which is the same lie
  // one level up. Withhold the verdict rather than restate the failure as it.
  const readinessBasisUnreadable =
    linkedProjectsUnreadable || linkedScenariosUnreadable || linkedCampaignsUnreadable || linkedReportsUnreadable;

  const scenarioStatsById = new Map<string, { entryCount: number; readyEntryCount: number; attachedRunCount: number }>();
  for (const row of scenarioEntriesResult.data ?? []) {
    const current = scenarioStatsById.get(row.scenario_set_id) ?? {
      entryCount: 0,
      readyEntryCount: 0,
      attachedRunCount: 0,
    };
    current.entryCount += 1;
    if (row.status === "ready") current.readyEntryCount += 1;
    if (row.attached_run_id) current.attachedRunCount += 1;
    scenarioStatsById.set(row.scenario_set_id, current);
  }

  const campaignCategoryCounts = new Map<string, number>();
  for (const row of engagementCategoriesResult.data ?? []) {
    campaignCategoryCounts.set(row.campaign_id, (campaignCategoryCounts.get(row.campaign_id) ?? 0) + 1);
  }

  const campaignItemStats = new Map<
    string,
    { itemCount: number; approvedItemCount: number; pendingItemCount: number; flaggedItemCount: number }
  >();
  for (const row of engagementItemsResult.data ?? []) {
    const current = campaignItemStats.get(row.campaign_id) ?? {
      itemCount: 0,
      approvedItemCount: 0,
      pendingItemCount: 0,
      flaggedItemCount: 0,
    };
    current.itemCount += 1;
    if (row.status === "approved") current.approvedItemCount += 1;
    if (row.status === "pending") current.pendingItemCount += 1;
    if (row.status === "flagged") current.flaggedItemCount += 1;
    campaignItemStats.set(row.campaign_id, current);
  }

  const reportRunCounts = new Map<string, number>();
  for (const row of reportRunsResult.data ?? []) {
    reportRunCounts.set(row.report_id, (reportRunCounts.get(row.report_id) ?? 0) + 1);
  }

  const reportEnabledSectionCounts = new Map<string, number>();
  for (const row of reportSectionsResult.data ?? []) {
    if (!row.enabled) continue;
    reportEnabledSectionCounts.set(row.report_id, (reportEnabledSectionCounts.get(row.report_id) ?? 0) + 1);
  }

  const reportArtifactCounts = new Map<string, number>();
  for (const row of reportArtifactsResult.data ?? []) {
    reportArtifactCounts.set(row.report_id, (reportArtifactCounts.get(row.report_id) ?? 0) + 1);
  }

  const linkedScenarios = mergeArtifacts<ScenarioArtifactBase>(
    (projectScenariosResult.data ?? []).map((item) => ({
      id: item.id,
      title: item.title,
      summary: item.summary,
      planning_question: item.planning_question,
      status: item.status,
      baseline_entry_id: item.baseline_entry_id,
      project_id: item.project_id,
      updated_at: item.updated_at,
      entryCount: scenarioStatsById.get(item.id)?.entryCount ?? 0,
      readyEntryCount: scenarioStatsById.get(item.id)?.readyEntryCount ?? 0,
      attachedRunCount: scenarioStatsById.get(item.id)?.attachedRunCount ?? 0,
    })),
    (explicitScenariosResult.data ?? []).map((item) => ({
      id: item.id,
      title: item.title,
      summary: item.summary,
      planning_question: item.planning_question,
      status: item.status,
      baseline_entry_id: item.baseline_entry_id,
      project_id: item.project_id,
      updated_at: item.updated_at,
      entryCount: scenarioStatsById.get(item.id)?.entryCount ?? 0,
      readyEntryCount: scenarioStatsById.get(item.id)?.readyEntryCount ?? 0,
      attachedRunCount: scenarioStatsById.get(item.id)?.attachedRunCount ?? 0,
    }))
  );

  const linkedCampaigns = mergeArtifacts<CampaignArtifactBase>(
    (projectCampaignsResult.data ?? []).map((item) => ({
      id: item.id,
      title: item.title,
      summary: item.summary,
      status: item.status,
      engagement_type: item.engagement_type,
      project_id: item.project_id,
      updated_at: item.updated_at,
      categoryCount: campaignCategoryCounts.get(item.id) ?? 0,
      itemCount: campaignItemStats.get(item.id)?.itemCount ?? 0,
      approvedItemCount: campaignItemStats.get(item.id)?.approvedItemCount ?? 0,
      pendingItemCount: campaignItemStats.get(item.id)?.pendingItemCount ?? 0,
      flaggedItemCount: campaignItemStats.get(item.id)?.flaggedItemCount ?? 0,
    })),
    (explicitCampaignsResult.data ?? []).map((item) => ({
      id: item.id,
      title: item.title,
      summary: item.summary,
      status: item.status,
      engagement_type: item.engagement_type,
      project_id: item.project_id,
      updated_at: item.updated_at,
      categoryCount: campaignCategoryCounts.get(item.id) ?? 0,
      itemCount: campaignItemStats.get(item.id)?.itemCount ?? 0,
      approvedItemCount: campaignItemStats.get(item.id)?.approvedItemCount ?? 0,
      pendingItemCount: campaignItemStats.get(item.id)?.pendingItemCount ?? 0,
      flaggedItemCount: campaignItemStats.get(item.id)?.flaggedItemCount ?? 0,
    }))
  );

  const linkedReports = mergeArtifacts<ReportArtifactBase>(
    (projectReportsResult.data ?? []).map((item) => ({
      id: item.id,
      title: item.title,
      summary: item.summary,
      status: item.status,
      report_type: item.report_type,
      generated_at: item.generated_at,
      latest_artifact_kind: item.latest_artifact_kind,
      project_id: item.project_id,
      updated_at: item.updated_at,
      linkedRunCount: reportRunCounts.get(item.id) ?? 0,
      enabledSectionCount: reportEnabledSectionCounts.get(item.id) ?? 0,
      artifactCount: reportArtifactCounts.get(item.id) ?? 0,
    })),
    (explicitReportsResult.data ?? []).map((item) => ({
      id: item.id,
      title: item.title,
      summary: item.summary,
      status: item.status,
      report_type: item.report_type,
      generated_at: item.generated_at,
      latest_artifact_kind: item.latest_artifact_kind,
      project_id: item.project_id,
      updated_at: item.updated_at,
      linkedRunCount: reportRunCounts.get(item.id) ?? 0,
      enabledSectionCount: reportEnabledSectionCounts.get(item.id) ?? 0,
      artifactCount: reportArtifactCounts.get(item.id) ?? 0,
    }))
  );

  const linkedProjects = mergeArtifacts<LinkedProjectBase>(
    projectResult.data
      ? [
          {
            id: projectResult.data.id,
            title: projectResult.data.name,
            status: projectResult.data.status,
            project_id: projectResult.data.id,
            updated_at: projectResult.data.updated_at,
            summary: projectResult.data.summary,
            plan_type: projectResult.data.plan_type,
            delivery_phase: projectResult.data.delivery_phase,
          },
        ]
      : [],
    (explicitProjectsResult.data ?? []).map((item) => ({
      id: item.id,
      title: item.name,
      status: item.status,
      project_id: item.id,
      updated_at: item.updated_at,
      summary: item.summary,
      plan_type: item.plan_type,
      delivery_phase: item.delivery_phase,
    }))
  );

  const modelLinksByModel = new Map<string, Array<{ model_id: string; link_type: string; linked_id: string }>>();
  for (const link of (supportingModelLinksResult.data ?? []) as Array<{ model_id: string; link_type: string; linked_id: string }>) {
    const current = modelLinksByModel.get(link.model_id) ?? [];
    current.push(link);
    modelLinksByModel.set(link.model_id, current);
  }

  const supportingModels = mergeSupportingModels<SupportingModelBase>(
    (projectModelsResult.data ?? []) as SupportingModelBase[],
    (explicitModelsResult.data ?? []) as SupportingModelBase[]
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
      links: modelLinksByModel.get(model.id) ?? [],
    });

    return {
      ...model,
      ...workspaceSummary,
    };
  });

  const readiness = buildPlanReadiness({
    hasProject: linkedProjects.length > 0,
    scenarioCount: linkedScenarios.length,
    engagementCampaignCount: linkedCampaigns.length,
    reportCount: linkedReports.length,
    geographyLabel: plan.geography_label,
    horizonYear: plan.horizon_year,
  });
  const artifactCoverage = buildPlanArtifactCoverage({
    scenarioCount: linkedScenarios.length,
    engagementCampaignCount: linkedCampaigns.length,
    reportCount: linkedReports.length,
  });
  const explicitScenarioCount = planLinks.filter((link) => link.link_type === "scenario_set").length;
  const explicitCampaignCount = planLinks.filter((link) => link.link_type === "engagement_campaign").length;
  const explicitReportCount = planLinks.filter((link) => link.link_type === "report").length;
  const explicitProjectCount = planLinks.filter((link) => link.link_type === "project_record").length;
  const inheritedScenarioCount = linkedScenarios.filter((item) => item.linkBasis === "project").length;
  const inheritedCampaignCount = linkedCampaigns.filter((item) => item.linkBasis === "project").length;
  const inheritedReportCount = linkedReports.filter((item) => item.linkBasis === "project").length;
  const inheritedProjectCount = linkedProjects.filter((item) => item.linkBasis === "project").length;
  const readyScenarioCount = linkedScenarios.filter((item) => item.readyEntryCount > 0).length;
  const pendingEngagementItemCount = linkedCampaigns.reduce((sum, item) => sum + item.pendingItemCount, 0);
  const flaggedEngagementItemCount = linkedCampaigns.reduce((sum, item) => sum + item.flaggedItemCount, 0);
  const generatedReportCount = linkedReports.filter((item) => Boolean(item.generated_at)).length;
  const reportArtifactCount = linkedReports.reduce((sum, item) => sum + item.artifactCount, 0);
  const supportingModelReadyCount = supportingModels.filter((model) => model.readiness.ready).length;
  const projectBasedModelCount = supportingModels.filter((model) => model.linkBasis !== "plan_link").length;
  const explicitModelCount = supportingModels.filter((model) => model.linkBasis !== "project").length;
  const workflow = buildPlanWorkflowSummary({
    planStatus: plan.status,
    readiness,
    linkedProjectCount: linkedProjects.length,
    explicitLinkCount: planLinks.length,
    relatedProjectCount: linkedProjects.length,
    scenarioCount: linkedScenarios.length,
    readyScenarioCount,
    engagementCampaignCount: linkedCampaigns.length,
    pendingEngagementItemCount,
    flaggedEngagementItemCount,
    reportCount: linkedReports.length,
    generatedReportCount,
    reportArtifactCount,
  });

  /*
    A RECORD HUB: breadcrumb, title, one status line, then tabs. The page used to
    be one scroll of ten section cards under a two-card header, with the
    workspace-wide command board repeated beside the plan's own controls.
  */
  const planTabs = buildPlanTabs({
    overview: { readinessBasis: readinessBasisUnreadable, planLinks: planLinksUnreadable },
    linked: {
      projects: linkedProjectsUnreadable, planLinks: planLinksUnreadable,
      scenarios: linkedScenariosUnreadable || scenarioStatsUnreadable,
      campaigns: linkedCampaignsUnreadable || campaignStatsUnreadable,
      reports: linkedReportsUnreadable || reportStatsUnreadable,
      supportingModels: supportingModelsUnreadable,
      supportingModelLinks: supportingModelLinksUnreadable,
    },
  }).filter((tab) => tab.key !== "edit" || canEdit);
  const activeTab = resolvePageTab(planTabs, resolvedSearchParams.tab, "overview");

  return (
    <section className="module-page space-y-6">
      <CartographicSurfaceWide />
      <RecordHubHeader
        parentHref="/plans"
        parentLabel="Plans"
        title={plan.title}
        status={
          <>
            <StatusBadge tone={planStatusTone(plan.status)}>{formatPlanStatusLabel(plan.status)}</StatusBadge>
            <span className="module-record-chip"><span>Type</span><strong>{formatPlanTypeLabel(plan.plan_type)}</strong></span>
          </>
        }
        description={
          plan.summary ||
          "Keep policy intent, linked scenarios, engagement, and report outputs together in one clear record."
        }
      />
      {isReadOnlyWorkspaceRole(workspaceRole) ? <ReadOnlyAccessNote /> : null}

      {reads.any ? (
        <StateBlock
          tone="danger"
          title="Partial plan data unavailable"
          description={`${reads.describe()} ${reads.messages().join(" · ")}`}
        />
      ) : null}

      <PageTabNav
        tabs={planTabs}
        activeKey={activeTab}
        basePath={`/plans/${plan.id}`}
        searchParams={resolvedSearchParams}
        ariaLabel="Plan sections"
      />

      <PageTabPanel tabKey="overview" active={activeTab === "overview"}>
        <div className="space-y-6">
          <p className="text-label text-muted-foreground">
            {readinessBasisUnreadable
              ? "Readiness, coverage and workflow posture are withheld: part of this plan's basis could not be read, so any verdict here would be computed from counts that are not known to be complete."
              : `${readiness.label} · ${artifactCoverage.label} · ${workflow.label}`}
          </p>
          <div className="module-summary-grid cols-3">
            <div className="module-summary-card">
              <p className="module-summary-label">Linked scenarios</p>
              <p className="module-summary-value">
                {linkedScenariosUnreadable ? UNKNOWN_COUNT : linkedScenarios.length}
              </p>
              <p className="module-summary-detail">
                {linkedScenariosUnreadable
                  ? "Scenario linkage could not be read, so this count is unknown rather than zero."
                  : "Scenarios linked directly to this plan or inherited from the project."}
              </p>
            </div>
            <div className="module-summary-card">
              <p className="module-summary-label">Engagement campaigns</p>
              <p className="module-summary-value">
                {linkedCampaignsUnreadable ? UNKNOWN_COUNT : linkedCampaigns.length}
              </p>
              <p className="module-summary-detail">
                {linkedCampaignsUnreadable
                  ? "Campaign linkage could not be read, so this count is unknown rather than zero."
                  : "Engagement campaigns connected to this plan."}
              </p>
            </div>
            <div className="module-summary-card">
              <p className="module-summary-label">Linked outputs</p>
              <p className="module-summary-value">
                {linkedReportsUnreadable ? UNKNOWN_COUNT : generatedReportCount}
              </p>
              <p className="module-summary-detail">
                {linkedReportsUnreadable
                  ? "Report linkage could not be read, so this count is unknown rather than zero."
                  : generatedReportCount > 0
                    ? `${reportArtifactCount} stored artifact${reportArtifactCount === 1 ? "" : "s"} visible across linked reports.`
                    : workflow.planningOutputDetail}
              </p>
            </div>
          </div>
          <div className="grid gap-6 xl:grid-cols-2">
          <article className="module-operator-card">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] border border-white/10 bg-white/[0.05]">
                <ShieldCheck className="h-5 w-5 text-emerald-200" />
              </span>
              <div>
                <p className="module-operator-eyebrow">Readiness basis</p>
                <h2 className="min-w-0 break-words [overflow-wrap:anywhere] module-operator-title">
                  {readinessBasisUnreadable ? "Readiness assessment unavailable" : "Plan readiness"}
                </h2>
              </div>
            </div>
            {!readinessBasisUnreadable && readiness.ready ? <p className="module-operator-copy">{readiness.reason}</p> : null}
            {readinessBasisUnreadable ? (
              <p className="module-operator-copy">
                Part of this plan&apos;s linked basis could not be read on this page load. The checklist below is derived
                from those links, so it is withheld rather than shown as gaps you would then go and try to fill.
              </p>
            ) : (
              <>
                <p className="module-operator-copy">{workflow.reason}</p>
                <div className="module-operator-list">
                  {readiness.checks.map((check) => (
                    <div key={check.key} className="module-operator-item">
                      <strong>{check.label}:</strong> {check.detail}
                    </div>
                  ))}
                </div>
                <div className="mt-5 rounded-[0.5rem] border border-border/70 bg-background/30 p-4">
                  <p className="text-label font-semibold text-muted-foreground">
                    Planning output status
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <StatusBadge tone={workflow.planningOutputTone}>{workflow.planningOutputLabel}</StatusBadge>
                  </div>
                  <p className="mt-3 text-sm text-muted-foreground">{workflow.planningOutputDetail}</p>
                </div>
              </>
            )}
            {!readinessBasisUnreadable && workflow.actionItems.length > 0 ? (
              <div className="mt-5 rounded-[0.5rem] border border-border/70 bg-background/30 p-4">
                <p className="text-label font-semibold text-muted-foreground">
                  Next actions
                </p>
                <div className="mt-3 space-y-2 text-sm">
                  {workflow.actionItems.map((step) => (
                    <p key={step}>{step}</p>
                  ))}
                </div>
              </div>
            ) : null}
          </article>
          <article className="module-section-surface">
            <div className="module-section-header">
              <div className="module-section-heading">
                <h2 className="min-w-0 break-words [overflow-wrap:anywhere] module-section-title">Plan review status</h2>
                <p className="module-section-description">
                  Keep this page focused on the formal planning record: what is linked, what is ready, and what still needs operator action.
                </p>
              </div>
              <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-emerald-500/12 text-emerald-700 dark:text-emerald-300">
                <GitBranch className="h-5 w-5" />
              </span>
            </div>

            <div className="mt-5 space-y-4">
              <div className="rounded-[0.5rem] border border-border/70 bg-background/70 p-4">
                {readinessBasisUnreadable ? (
                  <p className="text-sm text-muted-foreground">
                    A review verdict is not available on this page load, because part of the linked basis it is computed
                    from could not be read. See the disclosure at the top of the page.
                  </p>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge tone={workflow.tone}>{workflow.label}</StatusBadge>
                      <StatusBadge tone={workflow.planningOutputTone}>{workflow.planningOutputLabel}</StatusBadge>
                    </div>
                    <p className="mt-3 text-sm text-muted-foreground">{workflow.reason}</p>
                  </>
                )}
              </div>

              <div className="grid gap-3 md:grid-cols-2">
                <div className="rounded-[0.5rem] border border-border/70 bg-background/70 p-4">
                  <p className="text-label font-semibold text-muted-foreground">Readiness checklist</p>
                  <p className="mt-2 text-2xl font-semibold tracking-tight">
                    {readinessBasisUnreadable ? UNKNOWN_COUNT : `${readiness.readyCheckCount}/${readiness.totalCheckCount}`}
                  </p>
                  <p className="mt-2 text-sm text-muted-foreground">
                    {readinessBasisUnreadable
                      ? "The checks are computed from linked records this page could not read."
                      : readiness.missingCheckCount === 0
                        ? "All explicit basis checks are visible."
                        : `${readiness.missingCheckCount} checklist gap${readiness.missingCheckCount === 1 ? "" : "s"} remain.`}
                  </p>
                </div>

                <div className="rounded-[0.5rem] border border-border/70 bg-background/70 p-4">
                  <p className="text-label font-semibold text-muted-foreground">Linkage ledger</p>
                  <p className="mt-2 text-2xl font-semibold tracking-tight">
                    {planLinksUnreadable ? UNKNOWN_COUNT : planLinks.length}
                  </p>
                  <p className="mt-2 text-sm text-muted-foreground">
                    {planLinksUnreadable
                      ? "The plan's link set could not be read, so the number of stored links is unknown, not zero."
                      : planLinks.length === 0
                        ? "No explicit links stored on the plan yet."
                        : `${explicitProjectCount} project, ${explicitScenarioCount} scenario, ${explicitCampaignCount} campaign, ${explicitReportCount} report links are recorded.`}
                  </p>
                </div>
              </div>

              {!readinessBasisUnreadable && workflow.reviewNotes.length > 0 ? (
                <div className="rounded-[0.5rem] border border-border/70 bg-background/70 p-4">
                  <p className="text-label font-semibold text-muted-foreground">Review notes</p>
                  <div className="mt-3 space-y-2 text-sm text-muted-foreground">
                    {workflow.reviewNotes.map((note) => (
                      <p key={note}>{note}</p>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </article>
          </div>
          <article className="module-section-surface">
            <div className="module-section-header">
              <div className="module-section-heading">
                <h2 className="min-w-0 break-words [overflow-wrap:anywhere] module-section-title">Plan scope and context</h2>
                <p className="module-section-description">What this plan is, where it applies, and how it is currently classified.</p>
              </div>
            </div>

            <div className="mt-5 grid gap-3 md:grid-cols-2">
              <div className="rounded-[0.5rem] border border-border/70 bg-background/70 p-4">
                <p className="text-label font-semibold text-muted-foreground">Geography</p>
                <p className="mt-2 text-sm">{plan.geography_label ?? "Not set"}</p>
              </div>
              <div className="rounded-[0.5rem] border border-border/70 bg-background/70 p-4">
                <p className="text-label font-semibold text-muted-foreground">Horizon year</p>
                <p className="mt-2 text-sm">{plan.horizon_year ?? "Not set"}</p>
              </div>
              <div className="rounded-[0.5rem] border border-border/70 bg-background/70 p-4">
                <p className="text-label font-semibold text-muted-foreground">Created</p>
                <p className="mt-2 text-sm">{formatWorkspaceRecordTime(plan.created_at, workspaceCalendar)}</p>
              </div>
              <div className="rounded-[0.5rem] border border-border/70 bg-background/70 p-4">
                <p className="text-label font-semibold text-muted-foreground">Updated</p>
                <p className="mt-2 text-sm">{formatWorkspaceRecordTime(plan.updated_at, workspaceCalendar)}</p>
              </div>
              <div className="rounded-[0.5rem] border border-border/70 bg-background/70 p-4 md:col-span-2">
                <p className="text-label font-semibold text-muted-foreground">Record posture</p>
                <p className="mt-2 text-sm text-muted-foreground">
                  Formal planning record only. Use linked scenarios, engagement, and reports to review basis and outputs; do not treat this surface as chapter authoring.
                </p>
              </div>
            </div>
          </article>
        </div>
      </PageTabPanel>

      <PageTabPanel tabKey="linked" active={activeTab === "linked"}>
        <div className="space-y-6">
          <article className="module-section-surface">
            <div className="module-section-header">
              <div className="module-section-heading">
                <h2 className="min-w-0 break-words [overflow-wrap:anywhere] module-section-title">Primary and related projects</h2>
                <p className="module-section-description">Plans can inherit planning context from a primary project and carry extra project cross-links.</p>
              </div>
            </div>

            {linkedProjectsUnreadable ? (
              <SectionReadFailure title="Project links unavailable" noun="linked project records" />
            ) : linkedProjects.length === 0 ? (
              <div className="mt-5">
                <EmptyState title="No linked projects" description="Attach a primary project or related project record to anchor this plan." compact />
              </div>
            ) : (
              <div className="mt-5 space-y-3">
                {linkedProjects.map((project) => (
                  <Link
                    key={project.id}
                    href={`/projects/${project.id}`}
                    className="block rounded-[0.5rem] border border-border/80 bg-background/80 p-5 transition hover:border-primary/35"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-2">
                        <h3 className="min-w-0 break-words [overflow-wrap:anywhere] text-lg font-semibold tracking-tight">{project.title}</h3>
                        <p className="text-sm text-muted-foreground">
                          {project.summary || "No project summary captured yet."}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <StatusBadge tone={project.linkBasis === "project" ? "success" : "neutral"}>
                          {project.linkBasis === "project" ? "Primary project" : linkBasisLabel(project.linkBasis)}
                        </StatusBadge>
                        {project.status ? <StatusBadge tone="info">{project.status}</StatusBadge> : null}
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </article>
        <div className="grid gap-6 xl:grid-cols-3">
          <article className="module-section-surface">
            <div className="module-section-header">
              <div className="module-section-heading">
                <h2 className="min-w-0 break-words [overflow-wrap:anywhere] module-section-title">Scenario evidence</h2>
              </div>
              <Radar className="h-5 w-5 text-muted-foreground" />
            </div>

            {linkedScenariosUnreadable ? (
              <SectionReadFailure title="Scenario links unavailable" noun="linked scenario sets" />
            ) : linkedScenarios.length === 0 ? (
              <div className="mt-5">
                <EmptyState title="No scenario sets linked" description="Link scenarios directly or through the primary project." compact />
              </div>
            ) : (
              <div className="mt-5 space-y-3">
                {linkedScenarios.map((scenario) => (
                  <Link key={scenario.id} href={`/scenarios/${scenario.id}`} className="block rounded-[0.5rem] border border-border/70 bg-background/70 p-4">
                    <div className="flex flex-wrap gap-2">
                      {scenario.status ? (
                        <StatusBadge tone={scenarioStatusTone(scenario.status)}>{titleize(scenario.status)}</StatusBadge>
                      ) : null}
                      <span className="module-record-chip"><span>Via</span><strong>{linkBasisLabel(scenario.linkBasis)}</strong></span>
                    </div>
                    <h3 className="min-w-0 break-words [overflow-wrap:anywhere] mt-3 font-semibold tracking-tight">{scenario.title}</h3>
                    <p className="mt-2 text-sm text-muted-foreground">
                      {scenario.summary || scenario.planning_question || "No scenario summary captured yet."}
                    </p>
                    <p className="mt-2 text-label text-muted-foreground">
                      {scenarioStatsUnreadable
                        ? "Entry counts unavailable: the scenario entries could not be read"
                        : `${pluralize(scenario.entryCount, "entry")} · ${pluralize(scenario.readyEntryCount, "ready alternative", "ready alternatives")} · ${pluralize(scenario.attachedRunCount, "attached run")}`}
                      {" · "}
                      {scenario.baseline_entry_id ? "Baseline set" : "Baseline missing"}
                    </p>
                    <p className="mt-2 text-xs text-muted-foreground">
                      {scenario.linkBasis === "project"
                        ? "Inherited from the primary project."
                        : scenario.linkBasis === "both"
                          ? "Visible through both the primary project and an explicit plan link."
                          : "Stored as an explicit plan link on this record."}
                    </p>
                    <p className="mt-2 text-sm text-muted-foreground">Updated {formatWorkspaceRecordTime(scenario.updated_at, workspaceCalendar)}</p>
                  </Link>
                ))}
              </div>
            )}
          </article>

          <article className="module-section-surface">
            <div className="module-section-header">
              <div className="module-section-heading">
                <h2 className="min-w-0 break-words [overflow-wrap:anywhere] module-section-title">Engagement campaigns</h2>
              </div>
              <MessagesSquare className="h-5 w-5 text-muted-foreground" />
            </div>

            {linkedCampaignsUnreadable ? (
              <SectionReadFailure title="Campaign links unavailable" noun="linked engagement campaigns" />
            ) : linkedCampaigns.length === 0 ? (
              <div className="mt-5">
                <EmptyState title="No campaigns linked" description="Link engagement campaigns to expose intake basis for this plan." compact />
              </div>
            ) : (
              <div className="mt-5 space-y-3">
                {linkedCampaigns.map((campaign) => (
                  <Link key={campaign.id} href={`/engagement/${campaign.id}`} className="block rounded-[0.5rem] border border-border/70 bg-background/70 p-4">
                    <div className="flex flex-wrap gap-2">
                      {campaign.status ? (
                        <StatusBadge tone={engagementStatusTone(campaign.status)}>{titleizeEngagementValue(campaign.status)}</StatusBadge>
                      ) : null}
                      {campaign.engagement_type ? <span className="module-record-chip"><span>Type</span><strong>{titleizeEngagementValue(campaign.engagement_type)}</strong></span> : null}
                    </div>
                    <h3 className="min-w-0 break-words [overflow-wrap:anywhere] mt-3 font-semibold tracking-tight">{campaign.title}</h3>
                    <p className="mt-2 text-sm text-muted-foreground">{campaign.summary || "No campaign summary captured yet."}</p>
                    <p className="mt-2 text-label text-muted-foreground">
                      {campaignStatsUnreadable
                        ? "Category and item counts unavailable: the engagement records could not be read"
                        : `${pluralize(campaign.categoryCount, "category", "categories")} · ${pluralize(campaign.itemCount, "item")} · ${campaign.approvedItemCount} approved · ${campaign.pendingItemCount} pending${campaign.flaggedItemCount > 0 ? ` · ${campaign.flaggedItemCount} flagged` : ""}`}
                      {" · via "}
                      {linkBasisLabel(campaign.linkBasis)}
                    </p>
                    <p className="mt-2 text-xs text-muted-foreground">
                      {campaign.linkBasis === "project"
                        ? "Inherited from the primary project."
                        : campaign.linkBasis === "both"
                          ? "Visible through both the primary project and an explicit plan link."
                          : "Stored as an explicit plan link on this record."}
                    </p>
                    <p className="mt-2 text-sm text-muted-foreground">Updated {formatWorkspaceRecordTime(campaign.updated_at, workspaceCalendar)}</p>
                  </Link>
                ))}
              </div>
            )}
          </article>

          <article className="module-section-surface">
            <div className="module-section-header">
              <div className="module-section-heading">
                <h2 className="min-w-0 break-words [overflow-wrap:anywhere] module-section-title">Linked reports</h2>
              </div>
              <ScrollText className="h-5 w-5 text-muted-foreground" />
            </div>

            {linkedReportsUnreadable ? (
              <SectionReadFailure title="Report links unavailable" noun="linked reports" />
            ) : linkedReports.length === 0 ? (
              <div className="mt-5">
                <EmptyState title="No reports linked" description="Link reports directly or via the primary project to show what outputs already exist." compact />
              </div>
            ) : (
              <div className="mt-5 space-y-3">
                {linkedReports.map((report) => (
                  <Link key={report.id} href={`/reports/${report.id}`} className="block rounded-[0.5rem] border border-border/70 bg-background/70 p-4">
                    <div className="flex flex-wrap gap-2">
                      {report.status ? <StatusBadge tone={reportStatusTone(report.status)}>{formatReportStatusLabel(report.status)}</StatusBadge> : null}
                      {report.report_type ? <span className="module-record-chip"><span>Type</span><strong>{formatReportTypeLabel(report.report_type)}</strong></span> : null}
                    </div>
                    <h3 className="min-w-0 break-words [overflow-wrap:anywhere] mt-3 font-semibold tracking-tight">{report.title}</h3>
                    <p className="mt-2 text-sm text-muted-foreground">{report.summary || "No report summary captured yet."}</p>
                    <p className="mt-2 text-label text-muted-foreground">
                      {reportStatsUnreadable
                        ? "Run, section and artifact counts unavailable: those records could not be read"
                        : `${pluralize(report.linkedRunCount, "linked run")} · ${pluralize(report.enabledSectionCount, "enabled section")} · ${pluralize(report.artifactCount, "artifact")}`}
                      {report.latest_artifact_kind ? ` · ${report.latest_artifact_kind.toUpperCase()}` : ""}
                      {" · "}
                      {report.generated_at ? `Generated ${formatWorkspaceRecordTime(report.generated_at, workspaceCalendar)}` : "Not generated yet"}
                      {" · via "}
                      {linkBasisLabel(report.linkBasis)}
                    </p>
                    <p className="mt-2 text-xs text-muted-foreground">
                      {report.linkBasis === "project"
                        ? "Inherited from the primary project."
                        : report.linkBasis === "both"
                          ? "Visible through both the primary project and an explicit plan link."
                          : "Stored as an explicit plan link on this record."}
                    </p>
                    <p className="mt-2 text-sm text-muted-foreground">Updated {formatWorkspaceRecordTime(report.updated_at, workspaceCalendar)}</p>
                  </Link>
                ))}
              </div>
            )}
          </article>
        </div>
        <article className="module-section-surface">
          <div className="module-section-header">
            <div className="module-section-heading">
              <h2 className="min-w-0 break-words [overflow-wrap:anywhere] module-section-title">Supporting models</h2>
            </div>
            <span className="inline-flex items-center gap-2 rounded-full border border-border/70 bg-background/80 px-3 py-1 text-xs font-semibold text-muted-foreground">
              <Database className="h-3.5 w-3.5" />
              {supportingModelsUnreadable
                ? "Supporting models unavailable"
                : `${supportingModels.length} supporting model${supportingModels.length === 1 ? "" : "s"}`}
            </span>
          </div>

          {supportingModelsUnreadable ? (
            <SectionReadFailure title="Supporting models unavailable" noun="supporting model records" />
          ) : supportingModels.length === 0 ? (
            <div className="mt-5">
              <EmptyState
                title="No supporting models linked"
                description="Attach models to this plan or anchor them to the primary project so the planning record carries an explicit modeling basis."
                compact
              />
            </div>
          ) : (
            <div className="mt-5 space-y-4">
              <div className="grid gap-3 md:grid-cols-3">
                <div className="rounded-[0.5rem] border border-border/70 bg-background/70 p-4">
                  <p className="text-label font-semibold text-muted-foreground">Supporting models</p>
                  <p className="mt-2 text-2xl font-semibold tracking-tight">{supportingModels.length}</p>
                  <p className="mt-2 text-sm text-muted-foreground">
                    {supportingModelLinksUnreadable
                      ? "How many pass every readiness check is unknown. Each model's link set could not be read."
                      : `${supportingModelReadyCount} currently pass every explicit readiness check.`}
                  </p>
                </div>
                <div className="rounded-[0.5rem] border border-border/70 bg-background/70 p-4">
                  <p className="text-label font-semibold text-muted-foreground">With project basis</p>
                  <p className="mt-2 text-2xl font-semibold tracking-tight">{projectBasedModelCount}</p>
                  <p className="mt-2 text-sm text-muted-foreground">Models that arrive through or remain anchored to the primary project context.</p>
                </div>
                <div className="rounded-[0.5rem] border border-border/70 bg-background/70 p-4">
                  <p className="text-label font-semibold text-muted-foreground">Explicit plan links</p>
                  <p className="mt-2 text-2xl font-semibold tracking-tight">{explicitModelCount}</p>
                  <p className="mt-2 text-sm text-muted-foreground">Direct model references stored on or uniquely tied to this plan.</p>
                </div>
              </div>

              <div className="module-record-list">
                {supportingModels.map((model) => (
                  <Link key={model.id} href={`/models/${model.id}`} className="module-record-row is-interactive group block">
                    <div className="module-record-head">
                      <div className="module-record-main">
                        <div className="module-record-kicker">
                          <StatusBadge tone={modelStatusTone(model.status)}>{formatModelStatusLabel(model.status)}</StatusBadge>
                          <span className="module-record-chip"><span>Family</span><strong>{formatModelFamilyLabel(model.model_family)}</strong></span>
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <h3 className="min-w-0 break-words [overflow-wrap:anywhere] module-record-title text-[1.02rem] transition group-hover:text-primary">{model.title ?? "Untitled model"}</h3>
                            <p className="module-record-stamp">Updated {formatWorkspaceRecordTime(model.updated_at, workspaceCalendar)}</p>
                          </div>
                          <p className="module-record-summary line-clamp-2">
                            {model.summary || "No model summary captured yet. Open the model record to review assumptions, provenance, and outputs."}
                          </p>
                        </div>
                      </div>
                    </div>

                    <p className="mt-1.5 text-label text-muted-foreground">
                      {supportingModelLinksUnreadable
                        ? "Readiness and linkage counts unavailable: this model's link set could not be read"
                        : `${model.readiness.label} · ${model.linkageCounts.datasets} datasets · ${model.linkageCounts.runs} runs · ${model.linkageCounts.reports} reports`}
                      {" · "}
                      {model.config_version ? `Config ${model.config_version}` : "Config pending"}
                      {" · via "}
                      {modelLinkBasisLabel(model.linkBasis)}
                    </p>

                    <p className="mt-3 text-sm text-muted-foreground">
                      {supportingModelLinksUnreadable
                        ? "No readiness verdict is shown for this model: it is computed from datasets, runs and reports this page could not read, so any gap listed here would describe the failed read rather than the model."
                        : model.readiness.missingCheckLabels.length > 0
                          ? `Missing basis: ${model.readiness.missingCheckLabels.join(", ")}.`
                          : model.workflow.reason}
                    </p>
                  </Link>
                ))}
              </div>
            </div>
          )}
        </article>
        <article className="module-section-surface">
          <div className="module-section-header">
            <div className="module-section-heading">
              <h2 className="min-w-0 break-words [overflow-wrap:anywhere] module-section-title">Direct record links</h2>
              <p className="module-section-description">These are the direct links stored on the plan record itself, separate from anything inherited through the primary project.</p>
            </div>
            <FolderKanban className="h-5 w-5 text-muted-foreground" />
          </div>

          {planLinksUnreadable ? (
            <SectionReadFailure title="Direct record links unavailable" noun="explicit plan links" />
          ) : planLinks.length === 0 ? (
            <div className="mt-5">
              <EmptyState title="No explicit links yet" description="Work shown above comes through the primary project. To link a project, program, report or scenario set to this plan directly, use the Edit plan tab." compact />
            </div>
          ) : (
            <div className="mt-5 space-y-4">
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                <div className="rounded-[0.5rem] border border-border/70 bg-background/70 p-4">
                  <p className="text-label font-semibold text-muted-foreground">Projects</p>
                  <p className="mt-2 text-2xl font-semibold tracking-tight">{explicitProjectCount}</p>
                  <p className="mt-2 text-sm text-muted-foreground">
                    {inheritedProjectCount > 0 ? `${inheritedProjectCount} more inherited from the primary project.` : "No inherited project context."}
                  </p>
                </div>
                <div className="rounded-[0.5rem] border border-border/70 bg-background/70 p-4">
                  <p className="text-label font-semibold text-muted-foreground">Scenarios</p>
                  <p className="mt-2 text-2xl font-semibold tracking-tight">{explicitScenarioCount}</p>
                  <p className="mt-2 text-sm text-muted-foreground">{inheritedScenarioCount} inherited from project linkage.</p>
                </div>
                <div className="rounded-[0.5rem] border border-border/70 bg-background/70 p-4">
                  <p className="text-label font-semibold text-muted-foreground">Campaigns</p>
                  <p className="mt-2 text-2xl font-semibold tracking-tight">{explicitCampaignCount}</p>
                  <p className="mt-2 text-sm text-muted-foreground">{inheritedCampaignCount} inherited from project linkage.</p>
                </div>
                <div className="rounded-[0.5rem] border border-border/70 bg-background/70 p-4">
                  <p className="text-label font-semibold text-muted-foreground">Reports</p>
                  <p className="mt-2 text-2xl font-semibold tracking-tight">{explicitReportCount}</p>
                  <p className="mt-2 text-sm text-muted-foreground">{inheritedReportCount} inherited from project linkage.</p>
                </div>
              </div>

              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
              {planLinks.map((link) => (
                <div key={link.id} className="rounded-[0.5rem] border border-border/70 bg-background/70 p-4">
                  <p className="text-label font-semibold text-muted-foreground">
                    {formatPlanLinkTypeLabel(link.link_type)}
                  </p>
                  <p className="mt-2 text-sm font-medium">{link.label || link.linked_id}</p>
                  <p className="mt-2 text-xs text-muted-foreground">Updated {formatWorkspaceRecordTime(link.updated_at, workspaceCalendar)}</p>
                </div>
              ))}
              </div>
            </div>
          )}
        </article>
        </div>
      </PageTabPanel>

      {canEdit ? (
        <PageTabPanel tabKey="edit" active={activeTab === "edit"}>
          <PlanDetailControls
            plan={plan}
            projects={(projectsResult.data ?? []).map((project) => ({ id: project.id, name: project.name }))}
          />
        </PageTabPanel>
      ) : null}
    </section>
  );
}
