import Link from "next/link";
import { redirect } from "next/navigation";
import { BuildIdentityLine } from "@/components/dashboard/build-identity-line";
import { ComingUpRail } from "@/components/dashboard/coming-up-rail";
import { DashboardFigures, type DashboardFigure } from "@/components/dashboard/dashboard-figures";
import { DashboardInsights } from "@/components/dashboard/dashboard-insights";
import { DashboardProjects, type DashboardProjectRow } from "@/components/dashboard/dashboard-projects";
import { DashboardDayRefresh } from "@/components/dashboard/dashboard-day-refresh";
import {
  DashboardScopeSwitch,
  normalizeDashboardScope,
} from "@/components/dashboard/dashboard-scope-switch";
import { NeedsYouList } from "@/components/dashboard/needs-you-list";
import { FirstRunChecklist } from "@/components/onboarding/first-run-checklist";
import { GettingStartedCard } from "@/components/onboarding/getting-started-card";
import { WorkspaceMembershipRequired } from "@/components/workspaces/workspace-membership-required";
import { buildWorkspaceKpis } from "@/lib/metrics/workspace-kpis";
import { recentOverallScores, runsPerMonth } from "@/lib/dashboard/insights";
import {
  awardDrawdown,
  awardDrawdownTotals,
  commentsReceivedOverTime,
  COMMENT_WINDOW_WEEKS,
} from "@/lib/dashboard/chart-series";
import { loadDashboardChartRows, type DashboardChartSupabaseLike } from "@/lib/dashboard/chart-reads";
import {
  addDays,
  cappedSourcesSentence,
  comingUpFromMyWork,
  deadlinesByMonth,
  isCalendarDayPast,
  needsYouFromMyWork,
  sortComingUp,
  withCommandActions,
  withinWindow,
  type ComingUpItem,
} from "@/lib/dashboard/coming-up";
import { deadlinesByMonthSeries } from "@/lib/dashboard/deadline-series";
import { loadWorkspaceDates, type WorkspaceDatesSupabaseLike } from "@/lib/dashboard/workspace-dates";
import {
  loadWorkspaceOperationsSummaryForWorkspace,
  workspaceReadNotice,
  type WorkspaceOperationsSupabaseLike,
} from "@/lib/operations/workspace-summary";
import { resolveWorkspaceCommandHref } from "@/lib/operations/grants-links";
import { hasAnthropicAccess } from "@/lib/integrations/anthropic-access";
import { withWorkspaceIntegrationContext } from "@/lib/integrations/workspace-keys";
import { formatMoney } from "@/lib/money/format";
import { isReadOnlyWorkspaceRole } from "@/lib/auth/role-matrix";
import { loadMyWork, MY_WORK_SOURCES_BY_ID } from "@/lib/my-work/query";
import type { MyWorkResult } from "@/lib/my-work/types";
import { createClient } from "@/lib/supabase/server";
import { loadCurrentWorkspaceMembership } from "@/lib/workspaces/current";
import {
  homeGeographyLabel,
  HOME_GEOGRAPHY_SCOPE_COLUMNS,
  parseWorkspaceHomeGeography,
} from "@/lib/workspaces/home-geography";
import { calendarDayOf, loadWorkspaceCalendar, todayIn, workspaceCalendarNotice } from "@/lib/time/workspace-calendar";
import { moduleMetadata } from "@/lib/ui/page-title";
import { ReadFailureLog } from "@/lib/ui/read-failures";

export const metadata = moduleMetadata("Dashboard");

/** How far ahead Coming up looks, and how far the deadline chart counts. */
const COMING_UP_DAYS = 60;
const DEADLINE_CHART_MONTHS = 3;
const NEEDS_YOU_LIMIT = 6;
const UPCOMING_CAP_PER_SOURCE = 10;
const BACKLOG_CAP_PER_SOURCE = 20;
const DATED_READ_LABELS = new Set(
  Object.values(MY_WORK_SOURCES_BY_ID)
    .filter((source) => source.block === "deadlines" || source.block === "workspace_deadlines")
    .map((source) => source.readLabel)
);

/**
 * Sources that returned their full cap: more rows may exist than were read.
 * `"every"` counts every source the read touched, for the dated-only read.
 */
function cappedLabels(result: MyWorkResult, cap: number, blocks: readonly string[] | "every"): string[] {
  return Object.entries(result.rowsRead).flatMap(([sourceId, rows]) => {
    const source = MY_WORK_SOURCES_BY_ID[sourceId as keyof typeof MY_WORK_SOURCES_BY_ID];
    if (!source || rows === undefined || (blocks !== "every" && !blocks.includes(source.block))) return [];
    return rows >= cap ? [source.label.toLowerCase()] : [];
  });
}

function pendingLabels(result: MyWorkResult, datedOnly = false): string[] {
  return Object.entries(result.perSource).flatMap(([id, outcome]) => {
    const source = MY_WORK_SOURCES_BY_ID[id as keyof typeof MY_WORK_SOURCES_BY_ID];
    return outcome?.pending && source && (!datedOnly || DATED_READ_LABELS.has(source.readLabel))
      ? [source.readLabel] : [];
  });
}

function unavailableSentence(labels: readonly string[]): string | null {
  return labels.length ? `This installation does not yet include ${[...new Set(labels)].join(", ")}.` : null;
}

function failedSentence(labels: readonly string[]): string | null {
  if (labels.length === 0) return null;
  return `Could not check ${[...new Set(labels)].join(", ")}. Anything due there is not shown.`;
}

export default async function DashboardPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  // What the person said they came for on the public page, carried through
  // sign-up. It steers one checklist step and is never stored.
  const resolvedSearchParams = (await searchParams) ?? {};
  const intentParam = resolvedSearchParams.intent;
  const intent = intentParam === "modeling" || intentParam === "engagement" ? intentParam : null;
  const scope = normalizeDashboardScope(resolvedSearchParams.scope);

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
        moduleLabel="Dashboard"
        title="Workspace access required"
        description="Create a project workspace, or ask an owner or admin to add you to one."
        primaryHref="/projects"
        primaryLabel="Create or open project workspace"
      />
    );
  }

  const workspaceId = membership.workspace_id ?? "";
  const workspaceRole = membership.role ?? "member";
  const isViewer = isReadOnlyWorkspaceRole(workspaceRole);
  const canManageWorkspace = workspaceRole === "owner" || workspaceRole === "admin";

  // One clock and one calendar for the whole render, so every window agrees
  // where it starts and every date lands on the workspace's day.
  const now = new Date();
  const calendar = await loadWorkspaceCalendar(supabase, workspaceId);
  const { timeZone } = calendar;
  const calendarNotice = workspaceCalendarNotice(calendar);
  const workspaceToday = todayIn(timeZone, now);
  // A day more than the chart's weeks: its first week starts at midnight on
  // the workspace's calendar, which a daylight-saving hour can put just
  // before an exact twelve-week cut.
  const commentWindowStart = new Date(now);
  commentWindowStart.setUTCDate(commentWindowStart.getUTCDate() - (COMMENT_WINDOW_WEEKS * 7 + 1));
  // Both reads meet on the same workspace day that the rail and chart show.
  const boundary = workspaceToday;
  const windowEnd = addDays(boundary, COMING_UP_DAYS);
  const chartEnd = addDays(boundary, DEADLINE_CHART_MONTHS * 31);
  const myWorkScope = scope === "mine" ? "assigned" : "all_projects";
  // The roster only matters to the unassigned scope, which the dashboard does not offer.
  const roster = { ok: true as const, members: [] };

  const [
    operationsSummary,
    homeGeographyResult,
    chartRows,
    backlog,
    upcoming,
    workspaceDates,
    projectsResult,
  ] = await Promise.all([
    loadWorkspaceOperationsSummaryForWorkspace(
      supabase as unknown as WorkspaceOperationsSupabaseLike,
      workspaceId
    ),
    // Identity columns only: the boundary polygon can be megabytes.
    supabase.from("workspaces").select(HOME_GEOGRAPHY_SCOPE_COLUMNS).eq("id", workspaceId).maybeSingle(),
    loadDashboardChartRows(supabase as unknown as DashboardChartSupabaseLike, workspaceId, commentWindowStart),
    // Undated work and the overdue backlog, oldest first.
    loadMyWork(supabase, {
      workspaceId,
      userId: user.id,
      scope: myWorkScope,
      roster,
      limitPerSource: BACKLOG_CAP_PER_SOURCE,
      dueBefore: boundary,
      now,
      timeZone,
      readOnly: isViewer,
    }),
    // Dated work from the boundary forward, soonest first. Read separately so
    // a long overdue backlog cannot push every upcoming item past the cap.
    loadMyWork(supabase, {
      workspaceId,
      userId: user.id,
      scope: myWorkScope,
      roster,
      limitPerSource: UPCOMING_CAP_PER_SOURCE,
      dueOnOrAfter: boundary,
      dueOnOrBefore: chartEnd,
      datedOnly: true,
      now,
      timeZone,
    }),
    loadWorkspaceDates(
      supabase as unknown as WorkspaceDatesSupabaseLike,
      workspaceId,
      boundary,
      chartEnd,
      now,
      timeZone
    ),
    supabase
      .from("projects")
      .select("id, name, status, delivery_phase")
      .eq("workspace_id", workspaceId)
      .in("status", ["active", "on_hold", "draft"])
      .order("updated_at", { ascending: false })
      .limit(8),
  ]);

  const aiKeyConfigured = await withWorkspaceIntegrationContext(workspaceId, async () => hasAnthropicAccess());

  const reads = new ReadFailureLog();
  const homeGeographyUnreadable = reads.check("where your agency works", homeGeographyResult);
  const homeGeography = homeGeographyUnreadable ? null : parseWorkspaceHomeGeography(homeGeographyResult.data);
  const homeGeographyIsSet = homeGeography !== null;
  const projectsUnreadable = Boolean(projectsResult.error);
  const projects = (projectsUnreadable ? [] : projectsResult.data ?? []) as DashboardProjectRow[];

  const runsRead = chartRows.runs;
  const kpis = buildWorkspaceKpis({
    workspaceCreatedAt: workspace.created_at ?? null,
    runs: runsRead.rows as Parameters<typeof buildWorkspaceKpis>[0]["runs"],
  });

  // ── Needs you ──
  // Every workspace next step changes a record, so a viewer is offered none.
  const nextSteps = isViewer ? [] : operationsSummary.fullCommandQueue;
  const needsYou = withCommandActions(
    // The dated read adds a returned packet whose original date has not passed.
    needsYouFromMyWork([...backlog.items, ...upcoming.items]),
    nextSteps.map((action) => ({ ...action, href: resolveWorkspaceCommandHref(action) }))
  );
  const needsYouFailed = [
    failedSentence(backlog.reads.all.map((failure) => failure.label)),
    unavailableSentence(pendingLabels(backlog)),
    operationsSummary.moduleObservations
      ? workspaceReadNotice(operationsSummary.moduleObservations)
      : "Workspace actions were not checked.",
    operationsSummary.reimbursementNotice,
  ].filter(Boolean).join(" ") || null;
  const needsYouCapped = cappedSourcesSentence(
    cappedLabels(backlog, BACKLOG_CAP_PER_SOURCE, ["blocked_projects", "needs_review", "undated"]).map((label) => ({
      label,
      shown: BACKLOG_CAP_PER_SOURCE,
    }))
  );

  // ── Coming up ──
  const datedItems = sortComingUp([
    ...comingUpFromMyWork([...backlog.items, ...upcoming.items], timeZone),
    ...workspaceDates.missed,
    ...workspaceDates.items,
  ]);
  const overdue = datedItems.filter((item) => isCalendarDayPast(item.dueOn, workspaceToday));
  const allUpcoming = datedItems.filter((item) => !isCalendarDayPast(item.dueOn, workspaceToday));
  const nextDays = withinWindow(allUpcoming, windowEnd);
  const comingUpCapped = cappedSourcesSentence(
    [
      ...cappedLabels(upcoming, UPCOMING_CAP_PER_SOURCE, "every"),
      ...cappedLabels(backlog, BACKLOG_CAP_PER_SOURCE, ["deadlines", "workspace_deadlines"]),
      ...workspaceDates.capped,
    ].map((label) => ({ label, shown: UPCOMING_CAP_PER_SOURCE }))
  );
  const comingUpFailed = failedSentence([
    ...backlog.reads.all.filter((failure) => DATED_READ_LABELS.has(failure.label)).map((failure) => failure.label),
    ...upcoming.reads.all.map((failure) => failure.label),
    ...workspaceDates.failed,
  ]);

  const pendingUpcoming = pendingLabels(upcoming);
  const comingUpUnavailable = unavailableSentence([
    ...pendingLabels(backlog, true),
    ...pendingUpcoming,
    ...workspaceDates.pending,
  ]);
  const nextDateByProject = new Map<string, ComingUpItem>();
  for (const entry of comingUpFromMyWork(upcoming.items, timeZone)) {
    const projectId = upcoming.items.find((row) => `${row.sourceId}:${row.id}` === entry.key)?.projectId;
    if (projectId && !nextDateByProject.has(projectId)) nextDateByProject.set(projectId, entry);
  }

  // ── Figures ──
  const drawdown = awardDrawdownTotals(chartRows.awards, chartRows.invoices);
  const moderation = operationsSummary.moduleObservations?.engagement.moderationActionableItems ?? null;
  // The year on the workspace's calendar, and each run counted in the year of its own day there.
  const [thisYear] = workspaceToday.split("-");
  const runsThisYear = runsRead.failed || runsRead.pending
    ? null
    : runsRead.rows.filter((row) => calendarDayOf(row.created_at, timeZone)?.startsWith(`${thisYear}-`)).length;
  const figures: DashboardFigure[] = [
    {
      key: "awarded",
      label: "Awarded",
      value: drawdown ? formatMoney(drawdown.authorised, { precision: "whole" }) : null,
      qualifier: drawdown
        ? [`${drawdown.percent}% drawn`, drawdown.disclosure].filter(Boolean).join(". ")
        : null,
      href: "/grants",
    },
    {
      key: "comments",
      label: "Comments to review",
      value: moderation === null ? null : moderation.toLocaleString("en-US"),
      qualifier: moderation === 0 ? "None waiting" : "Pending or flagged",
      href: "/engagement",
    },
    {
      key: "runs",
      label: `Corridor runs in ${thisYear}`,
      value: runsThisYear === null ? null : `${runsThisYear}${runsRead.truncated ? "+" : ""}`,
      qualifier: runsRead.truncated ? "At least this many" : null,
      href: "/explore",
    },
  ];

  // The chart starts on the same workspace day as the dated reads and rail.
  const deadlineCounts = deadlinesByMonth(allUpcoming, workspaceToday, DEADLINE_CHART_MONTHS);

  // ── Setup ──
  // The operations summary reads every project in the workspace, whatever its
  // status; this page's own list keeps only open ones, so it cannot say "none".
  const projectCountUnreadable = (operationsSummary.moduleObservations?.unreadable ?? []).some(
    (failure) => failure.label === "projects"
  );
  const projectCount = projectCountUnreadable ? null : operationsSummary.counts.projects;
  // The AI key is optional, so it is not one of the steps counted here.
  const setupSteps = [projectCount !== null && projectCount > 0, homeGeographyIsSet, kpis.totalRuns > 0];
  const setupDone = setupSteps.filter(Boolean).length;
  const checklist = (
    <FirstRunChecklist
      projectCount={projectCount}
      aiKeyConfigured={aiKeyConfigured}
      homeGeographyIsSet={homeGeographyIsSet}
      homeGeographyUnreadable={homeGeographyUnreadable}
      homeGeographyLabel={homeGeographyLabel(homeGeography)}
      hasRuns={kpis.totalRuns > 0}
      runsUnreadable={runsRead.failed}
      canManageWorkspace={canManageWorkspace}
      intent={intent}
      engagementCampaignCount={operationsSummary.moduleObservations?.engagement.campaigns ?? null}
    />
  );

  return (
    <section className="module-page dashboard">
      <DashboardDayRefresh today={workspaceToday} timeZone={timeZone} />
      <header className="dashboard-head">
        <div>
          <h1 className="dashboard-title">Dashboard</h1>
          {calendarNotice && <p className="dashboard-place">{calendarNotice}</p>}
          {homeGeography ? <p className="dashboard-place">{homeGeographyLabel(homeGeography)}</p> : null}
        </div>
        <DashboardScopeSwitch scope={scope} />
      </header>

      {reads.any ? (
        <p className="dashboard-read-failed" role="alert">
          {reads.describe()}
        </p>
      ) : null}

      {homeGeographyIsSet ? (
        <GettingStartedCard userId={user.id} workspaceId={workspaceId} dismissible inline>
          <details className="dashboard-setup" open={setupDone < setupSteps.length}>
            <summary>
              <h2 className="flex flex-wrap items-baseline gap-x-4 gap-y-2">
                Setup checklist
                <span className="font-normal text-muted-foreground">
                  {setupDone} of {setupSteps.length} done
                </span>
              </h2>
            </summary>
            {checklist}
          </details>
        </GettingStartedCard>
      ) : (
        <section aria-labelledby="dashboard-setup-title" className="dashboard-panel">
          <header className="dashboard-panel-header">
            <h2 id="dashboard-setup-title" className="dashboard-panel-title">
              Workspace setup
            </h2>
            <Link href="/help" className="dashboard-panel-aside dashboard-link">
              Help
            </Link>
          </header>
          {checklist}
        </section>
      )}

      <div className="dashboard-lead">
        <NeedsYouList
          items={needsYou}
          limit={NEEDS_YOU_LIMIT}
          failedSentence={needsYouFailed}
          incompleteSentence={needsYouCapped}
          moreHref="/my-work?scope=all_projects"
          emptySentence={isViewer ? "Nothing here needs you." : undefined}
        />
        <ComingUpRail
          today={workspaceToday}
          overdue={overdue.slice(0, 3)}
          overdueTotal={overdue.length}
          upcoming={nextDays}
          windowDays={COMING_UP_DAYS}
          incompleteSentence={comingUpCapped}
          failedSentence={[comingUpFailed, comingUpUnavailable].filter(Boolean).join(" ") || null}
          moreHref="/my-work?scope=all_projects"
        />
      </div>

      <DashboardProjects
        projects={projects}
        nextDates={nextDateByProject}
        datesKnown={!upcoming.reads.any && !pendingUpcoming.length && !comingUpCapped}
        unreadable={projectsUnreadable}
      />

      <DashboardFigures figures={figures} />

      <DashboardInsights
        userId={user.id}
        workspaceId={workspaceId}
        series={{
          "award-drawdown": awardDrawdown(chartRows.awards, chartRows.invoices),
          "comments-received": commentsReceivedOverTime(chartRows.comments, now, timeZone),
          "deadlines-by-month": deadlinesByMonthSeries(
            deadlineCounts, Boolean(comingUpFailed), Boolean(comingUpCapped), Boolean(comingUpUnavailable)
          ),
          "runs-per-month": runsPerMonth(runsRead),
          "composite-scores": recentOverallScores(runsRead),
        }}
      />

      <footer className="dashboard-foot">
        <Link href="/assistant-activity" className="dashboard-more-link">
          Planner Agent activity
        </Link>
        <BuildIdentityLine />
      </footer>
    </section>
  );
}
