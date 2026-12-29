import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, FolderKanban } from "lucide-react";
import { CartographicSelectionLink } from "@/components/cartographic/cartographic-selection-link";
import { cn } from "@/lib/utils";

function buildFilterHref(params: { projectId?: string; planType?: string; status?: string }) {
  const search = new URLSearchParams();
  if (params.projectId) search.set("projectId", params.projectId);
  if (params.planType) search.set("planType", params.planType);
  if (params.status) search.set("status", params.status);
  const qs = search.toString();
  return `/plans${qs ? `?${qs}` : ""}`;
}
import { navLabel } from "@/components/nav/nav-registry";
import { PlanCreator } from "@/components/plans/plan-creator";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState, StateBlock } from "@/components/ui/state-block";
import { ReadOnlyAccessNote } from "@/components/workspaces/read-only-access-note";
import { WorkspaceMembershipRequired } from "@/components/workspaces/workspace-membership-required";
import { canAccessWorkspaceAction } from "@/lib/auth/role-matrix";
import { formatWorkspaceRecordTime, loadWorkspaceCalendar, verifiedCalendar } from "@/lib/time/workspace-calendar";
import { ReadFailureLog } from "@/lib/ui/read-failures";
import { createClient } from "@/lib/supabase/server";
import { loadCurrentWorkspaceMembership } from "@/lib/workspaces/current";
import {
  buildPlanArtifactCoverage,
  buildPlanReadiness,
  buildPlanWorkflowSummary,
  formatPlanStatusLabel,
  formatPlanTypeLabel,
  PLAN_STATUS_OPTIONS,
  PLAN_TYPE_OPTIONS,
} from "@/lib/plans/catalog";
import { moduleMetadata } from "@/lib/ui/page-title";

export const metadata = moduleMetadata("Plans");

type PlansPageSearchParams = Promise<{
  projectId?: string;
  planType?: string;
  status?: string;
}>;

type PlanRow = {
  id: string;
  workspace_id: string;
  project_id: string | null;
  title: string;
  plan_type: string;
  status: string;
  geography_label: string | null;
  horizon_year: number | null;
  summary: string | null;
  created_at: string;
  updated_at: string;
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

type PlanLinkRow = {
  plan_id: string;
  link_type: string;
};

export default async function PlansPage({
  searchParams,
}: {
  searchParams: PlansPageSearchParams;
}) {
  const filters = await searchParams;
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
        moduleLabel="Plans"
        title="Workspace membership required"
        description="Plans only appear inside a workspace. You are signed in, but this account is not in a workspace yet. That is why nothing is listed here. It does not mean a plan is missing."
      />
    );
  }

  // plans.write, as the plan create route checks.
  const canWritePlans = canAccessWorkspaceAction("plans.write", membership.role);

  // Scoped to the active workspace — RLS grants ALL memberships, so without
  // the filter a multi-workspace member saw every workspace's plans merged,
  // and the .in() follow-ups below inherited the cross-workspace id set
  // (2026-08-03 review, unscoped-list-page class).
  // Every read below is registered here. Destructuring only the data half of a
  // Supabase result cannot tell "this workspace has no plans" from "the plans
  // query failed", and the catalog empty state — "No plans yet. Create the first
  // plan record" — states the second as the first to a planner whose registry is
  // perfectly intact. (Written without the literal destructuring shape on
  // purpose: `a-page-may-not-discard-a-read-error` scans file TEXT, and a guard
  // that its own explanatory comment trips is a guard nobody keeps.)
  const reads = new ReadFailureLog();
  const calendarRead = loadWorkspaceCalendar(supabase, membership.workspace_id);

  const [plansResult, projectsResult] = await Promise.all([
    supabase
      .from("plans")
      .select(
        "id, workspace_id, project_id, title, plan_type, status, geography_label, horizon_year, summary, created_at, updated_at, projects(id, name)"
      )
      .eq("workspace_id", membership.workspace_id)
      .order("updated_at", { ascending: false }),
    supabase
      .from("projects")
      .select("id, workspace_id, name, status, delivery_phase, updated_at")
      .eq("workspace_id", membership.workspace_id)
      .order("updated_at", { ascending: false }),
  ]);
  const workspaceCalendar = verifiedCalendar(await calendarRead);

  const plansUnreadable = reads.check("your plans", plansResult);
  reads.check("the list of projects to choose from", projectsResult);

  const plansData = plansResult.data;
  const projectsData = projectsResult.data;
  const plans = (plansData ?? []) as PlanRow[];
  const planIds = plans.map((plan) => plan.id);
  const projectIds = [...new Set(plans.map((plan) => plan.project_id).filter((value): value is string => Boolean(value)))];

  const [planLinksResult, scenarioResult, campaignResult, reportResult] = await Promise.all([
    planIds.length
      ? supabase.from("plan_links").select("plan_id, link_type").in("plan_id", planIds)
      : Promise.resolve({ data: [], error: null }),
    projectIds.length
      ? supabase.from("scenario_sets").select("id, project_id").in("project_id", projectIds)
      : Promise.resolve({ data: [], error: null }),
    projectIds.length
      ? supabase.from("engagement_campaigns").select("id, project_id").in("project_id", projectIds)
      : Promise.resolve({ data: [], error: null }),
    projectIds.length
      ? supabase.from("reports").select("id, project_id").in("project_id", projectIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  // Each `check` runs unconditionally — `||` would short-circuit and leave the
  // later failures out of the disclosure.
  const planLinksUnreadable = reads.check("what each plan is connected to", planLinksResult);
  const scenarioCountsUnreadable = reads.check("scenario sets on the linked projects", scenarioResult);
  const campaignCountsUnreadable = reads.check("public engagement on the linked projects", campaignResult);
  const reportCountsUnreadable = reads.check("reports on the linked projects", reportResult);

  // Readiness, artifact coverage and the workflow verdict for every row are all
  // computed from these counts. A zero from a failed read becomes a confident
  // per-plan "missing basis" line, which sends a planner to re-link work that is
  // already linked.
  const rowBasisUnreadable =
    planLinksUnreadable || scenarioCountsUnreadable || campaignCountsUnreadable || reportCountsUnreadable;

  const linksByPlan = new Map<string, PlanLinkRow[]>();
  for (const link of (planLinksResult.data ?? []) as PlanLinkRow[]) {
    const current = linksByPlan.get(link.plan_id) ?? [];
    current.push(link);
    linksByPlan.set(link.plan_id, current);
  }

  const scenarioCountsByProject = new Map<string, number>();
  for (const row of scenarioResult.data ?? []) {
    if (!row.project_id) continue;
    scenarioCountsByProject.set(row.project_id, (scenarioCountsByProject.get(row.project_id) ?? 0) + 1);
  }

  const campaignCountsByProject = new Map<string, number>();
  for (const row of campaignResult.data ?? []) {
    if (!row.project_id) continue;
    campaignCountsByProject.set(row.project_id, (campaignCountsByProject.get(row.project_id) ?? 0) + 1);
  }

  const reportCountsByProject = new Map<string, number>();
  for (const row of reportResult.data ?? []) {
    if (!row.project_id) continue;
    reportCountsByProject.set(row.project_id, (reportCountsByProject.get(row.project_id) ?? 0) + 1);
  }

  const allTypedPlans = plans
    .map((plan) => {
      const project = Array.isArray(plan.projects) ? plan.projects[0] ?? null : plan.projects ?? null;
      const planLinks = linksByPlan.get(plan.id) ?? [];
      const explicitProjectCount = planLinks.filter((link) => link.link_type === "project_record").length;
      const explicitScenarioCount = planLinks.filter((link) => link.link_type === "scenario_set").length;
      const explicitCampaignCount = planLinks.filter((link) => link.link_type === "engagement_campaign").length;
      const explicitReportCount = planLinks.filter((link) => link.link_type === "report").length;
      const scenarioCount = explicitScenarioCount + (plan.project_id ? scenarioCountsByProject.get(plan.project_id) ?? 0 : 0);
      const engagementCampaignCount =
        explicitCampaignCount + (plan.project_id ? campaignCountsByProject.get(plan.project_id) ?? 0 : 0);
      const reportCount = explicitReportCount + (plan.project_id ? reportCountsByProject.get(plan.project_id) ?? 0 : 0);

      return {
        ...plan,
        project,
        readiness: buildPlanReadiness({
          hasProject: Boolean(plan.project_id || explicitProjectCount > 0),
          scenarioCount,
          engagementCampaignCount,
          reportCount,
          geographyLabel: plan.geography_label,
          horizonYear: plan.horizon_year,
        }),
        artifactCoverage: buildPlanArtifactCoverage({
          scenarioCount,
          engagementCampaignCount,
          reportCount,
        }),
        linkageCounts: {
          scenarios: scenarioCount,
          engagementCampaigns: engagementCampaignCount,
          reports: reportCount,
        },
      };
    })
    .map((plan) => ({
      ...plan,
      workflow: buildPlanWorkflowSummary({
        planStatus: plan.status,
        readiness: plan.readiness,
        linkedProjectCount: plan.project ? 1 : 0,
        explicitLinkCount: (linksByPlan.get(plan.id) ?? []).length,
        relatedProjectCount: plan.project ? 1 : 0,
        scenarioCount: plan.linkageCounts.scenarios,
        readyScenarioCount: 0,
        engagementCampaignCount: plan.linkageCounts.engagementCampaigns,
        pendingEngagementItemCount: 0,
        flaggedEngagementItemCount: 0,
        reportCount: plan.linkageCounts.reports,
        generatedReportCount: 0,
        reportArtifactCount: 0,
      }),
    }));

  const typedPlans = allTypedPlans
    .filter((plan) => (filters.projectId ? plan.project_id === filters.projectId : true))
    .filter((plan) => (filters.planType ? plan.plan_type === filters.planType : true))
    .filter((plan) => (filters.status ? plan.status === filters.status : true));

  const activeCount = typedPlans.filter((plan) => plan.status === "active").length;
  const adoptedCount = typedPlans.filter((plan) => plan.status === "adopted").length;
  const readyFoundationCount = typedPlans.filter((plan) => plan.readiness.ready).length;

  return (
    <section className="module-page">
      {reads.any ? (
        <div className="mb-6">
          <StateBlock
            tone="danger"
            title="Partial plan data unavailable"
            description={`${reads.describe()} ${reads.messages().join(" · ")}`}
          />
        </div>
      ) : null}

      <PageHeader
        title={navLabel("/plans")}
        description="Organize corridor plans, ATPs, safety plans, and regional plans alongside the rest of your project work."
        actions={
          // The id stays on this wrapper, which the page owns, so links to
          // #create-plan from the empty state still land on the button.
          canWritePlans ? (
            <div id="create-plan" className="scroll-mt-24">
              <PlanCreator projects={projectsData ?? []} />
            </div>
          ) : (
            <ReadOnlyAccessNote />
          )
        }
      >
        <div className="module-summary-grid cols-3">
          <div className="module-summary-card">
            <p className="module-summary-label">Plans</p>
            <p className="module-summary-value">{plansUnreadable ? "—" : typedPlans.length}</p>
            <p className="module-summary-detail">
              {plansUnreadable
                ? "Your plans could not be read, so this number is unknown. It is not zero."
                : "The planning documents this account tracks."}
            </p>
          </div>
          <div className="module-summary-card">
            <p className="module-summary-label">Active or adopted</p>
            <p className="module-summary-value">{plansUnreadable ? "—" : activeCount + adoptedCount}</p>
            <p className="module-summary-detail">
              {plansUnreadable
                ? "Unavailable while your plans cannot be read."
                : `${adoptedCount} already marked as adopted.`}
            </p>
          </div>
          <div className="module-summary-card">
            <p className="module-summary-label">Foundation ready</p>
            <p className="module-summary-value">{plansUnreadable || rowBasisUnreadable ? "—" : readyFoundationCount}</p>
            <p className="module-summary-detail">
              {plansUnreadable || rowBasisUnreadable
                ? "This is worked out from linked projects and reports this page could not read, so it is unknown. It is not zero."
                : "Plans with the core information in place, ready to review."}
            </p>
          </div>
        </div>
      </PageHeader>

      <article className="module-section-surface">
        <div className="module-section-header">
          <div className="module-section-heading">
            <h2 className="min-w-0 break-words [overflow-wrap:anywhere] module-section-title">Planning documents</h2>
            <p className="module-section-description">
              Filter by project, type, or status to isolate the plans that are ready for attention.
            </p>
          </div>
          <span className="module-record-chip">
            <FolderKanban className="h-3.5 w-3.5" />
            <span>Total</span>
            <strong>{plansUnreadable ? "—" : typedPlans.length}</strong>
          </span>
        </div>

        {/* Filter rows */}
        <div className="mt-4 space-y-2 border-b border-border/60 pb-3 text-compact">
          <div className="flex flex-wrap items-center gap-1">
            <span className="mr-1 text-muted-foreground">Status:</span>
            <Link
              href={buildFilterHref({ ...filters, status: undefined })}
              className={cn("rounded px-2 py-0.5 transition-colors", !filters.status ? "bg-emerald-500/10 font-semibold text-emerald-700 dark:text-emerald-300" : "text-muted-foreground hover:text-foreground")}
            >
              All
            </Link>
            {PLAN_STATUS_OPTIONS.map((option) => (
              <Link
                key={option.value}
                href={buildFilterHref({ ...filters, status: option.value })}
                className={cn("rounded px-2 py-0.5 transition-colors", filters.status === option.value ? "bg-emerald-500/10 font-semibold text-emerald-700 dark:text-emerald-300" : "text-muted-foreground hover:text-foreground")}
              >
                {option.label}
              </Link>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <span className="mr-1 text-muted-foreground">Type:</span>
            <Link
              href={buildFilterHref({ ...filters, planType: undefined })}
              className={cn("rounded px-2 py-0.5 transition-colors", !filters.planType ? "bg-emerald-500/10 font-semibold text-emerald-700 dark:text-emerald-300" : "text-muted-foreground hover:text-foreground")}
            >
              All types
            </Link>
            {PLAN_TYPE_OPTIONS.map((option) => (
              <Link
                key={option.value}
                href={buildFilterHref({ ...filters, planType: option.value })}
                className={cn("rounded px-2 py-0.5 transition-colors", filters.planType === option.value ? "bg-emerald-500/10 font-semibold text-emerald-700 dark:text-emerald-300" : "text-muted-foreground hover:text-foreground")}
              >
                {option.label}
              </Link>
            ))}
          </div>
        </div>

        {plansUnreadable ? (
          <div className="mt-5">
            <StateBlock
              tone="danger"
title="Plan records unavailable"
              description="This page could not read your plans, so it cannot list them and cannot say whether any exist. This is not a finding that you have none, and nothing has been deleted. Try again, and if it keeps happening tell whoever installed OpenPlan for your agency."
            />
          </div>
        ) : typedPlans.length === 0 ? (
          <div className="mt-5">
            <EmptyState
              title="No plans yet"
              description={`Plans is the list of your agency's planning documents (general plans, corridor plans, active transportation plans) with what each one covers and where it stands, in one place.${canWritePlans ? " Add your first plan to connect it to the projects that carry it out." : ""}`}
              action={canWritePlans ? (
                <a href="#create-plan" className="inline-flex items-center rounded border border-border px-3 py-1.5 text-sm font-medium text-foreground hover:bg-muted/40">
                  Add a plan
                </a>
              ) : undefined}
            />
          </div>
        ) : (
          <div className="mt-5 module-record-list">
            {typedPlans.map((plan) => (
              <CartographicSelectionLink
                key={plan.id}
                href={`/plans/${plan.id}`}
                className="module-record-row is-interactive group block"
                selection={{
                  kind: "project",
                  title: plan.title,
                  kicker: `${formatPlanTypeLabel(plan.plan_type)} · ${formatPlanStatusLabel(plan.status)}`,
                  avatarChar: plan.title[0],
                  meta: [
                    ...(plan.project?.name ? [{ label: "project", value: plan.project.name }] : []),
                    ...(plan.geography_label ? [{ label: "area", value: plan.geography_label }] : []),
                    ...(plan.horizon_year ? [{ label: "horizon", value: String(plan.horizon_year) }] : []),
                  ],
                }}
              >
                <div className="module-record-head">
                  <div className="module-record-main">
                    <div className="module-record-kicker">
                      <span className="module-record-chip"><span>Status</span><strong>{formatPlanStatusLabel(plan.status)}</strong></span>
                      <span className="module-record-chip"><span>Type</span><strong>{formatPlanTypeLabel(plan.plan_type)}</strong></span>
                    </div>

                    <div className="space-y-1">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <h3 className="min-w-0 break-words [overflow-wrap:anywhere] module-record-title transition group-hover:text-primary">
                          {plan.title}
                        </h3>
                        <p className="module-record-stamp shrink-0">Updated {formatWorkspaceRecordTime(plan.updated_at, workspaceCalendar)}</p>
                      </div>
                      <p className="module-record-summary line-clamp-2">
                        {plan.summary || "No summary yet."}
                      </p>
                      <p className="text-label text-muted-foreground">
                        {plan.project?.name ?? "No project linked"}
                        {plan.geography_label ? ` · ${plan.geography_label}` : ""}
                        {plan.horizon_year ? ` · ${plan.horizon_year}` : ""}
                        {rowBasisUnreadable
                          ? " · linkage counts unavailable"
                          : `${` · ${plan.linkageCounts.scenarios} scenario${plan.linkageCounts.scenarios === 1 ? "" : "s"}`}${` · ${plan.linkageCounts.reports} report${plan.linkageCounts.reports === 1 ? "" : "s"}`}${
                              plan.readiness.missingCheckCount > 0
                                ? ` · ${plan.readiness.missingCheckCount} readiness gap${plan.readiness.missingCheckCount === 1 ? "" : "s"}`
                                : ""
                            }`}
                      </p>
                    </div>
                  </div>

                  <ArrowRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition group-hover:text-primary" />
                </div>

                {rowBasisUnreadable ? (
                  // "Missing basis: …" would be a fact about the failed read,
                  // not about this plan, and it is exactly the sentence that
                  // sends a planner off to re-link work already linked.
                  <p className="mt-2.5 border-t border-border/50 pt-2.5 text-label text-muted-foreground">
                    Readiness withheld: the linked records it is computed from could not be read.
                  </p>
                ) : plan.readiness.missingCheckLabels.length > 0 ? (
                  <p className="mt-2.5 border-t border-border/50 pt-2.5 text-label text-muted-foreground">
                    Missing basis: {plan.readiness.missingCheckLabels.join(", ")}.
                  </p>
                ) : (
                  <p className="mt-2.5 border-t border-border/50 pt-2.5 text-label text-muted-foreground">{plan.workflow.reason}</p>
                )}
              </CartographicSelectionLink>
            ))}
          </div>
        )}
      </article>
    </section>
  );
}
