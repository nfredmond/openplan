import Link from "next/link";
import { redirect } from "next/navigation";
import { Download } from "lucide-react";
import { ProjectStatusDecisions } from "@/components/reports/project-status-decisions";
import { ProjectStatusTable } from "@/components/reports/project-status-table";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { PrintButton } from "@/components/ui/print-button";
import { ReadFailureNotice } from "@/components/ui/read-failure-notice";
import { EmptyState, ErrorState } from "@/components/ui/state-block";
import { WorkspaceMembershipRequired } from "@/components/workspaces/workspace-membership-required";
import { arrangeDecisions, arrangeProjectStatus, decisionsSince } from "@/lib/projects/status-report";
import {
  loadProjectStatusReport,
  loadStatusReportDecisions,
  STATUS_REPORT_UNREADABLE,
  statusReportOverLimit,
} from "@/lib/projects/status-report-data";
import { createClient } from "@/lib/supabase/server";
import { formatWorkspaceRecordTime, timeZoneInputLabel } from "@/lib/time/workspace-calendar";
import { moduleMetadata } from "@/lib/ui/page-title";
import { loadCurrentWorkspaceMembership } from "@/lib/workspaces/current";

const TITLE = "Project status report";

export const metadata = moduleMetadata(TITLE);

export default async function ProjectStatusReportPage({
  searchParams,
}: {
  searchParams: Promise<{ since?: string | string[] }>;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/sign-in");

  const { membership, workspace } = await loadCurrentWorkspaceMembership(supabase, user.id);
  if (!membership || !workspace) {
    return (
      <WorkspaceMembershipRequired
        moduleLabel="Reports"
        title="Workspace access required"
        description="Join or create a workspace to see its projects."
      />
    );
  }

  const [report, { decisions, error: decisionsError }] = await Promise.all([
    loadProjectStatusReport(supabase, membership.workspace_id),
    loadStatusReportDecisions(supabase, membership.workspace_id),
  ]);
  const back = <Link href="/reports" className="text-sm underline underline-offset-2">Back to Reports</Link>;

  if (report.state !== "ready") {
    return (
      <section className="module-page">
        {back}
        <PageHeader title={TITLE} description={workspace.name} />
        <ErrorState
          title="No report"
          description={report.state === "over_limit" ? statusReportOverLimit(report.projectCount) : STATUS_REPORT_UNREADABLE}
        />
      </section>
    );
  }

  const { calendar, reads, rows } = report;
  reads.check("project decisions", { error: decisionsError });
  const { overdue, all } = arrangeProjectStatus(rows);
  const since = decisionsSince((await searchParams).since, calendar.today);
  // A date on UTC can be a day off the workspace's own, so the page says so.
  const zoneNote = calendar.readError
    ? " (UTC, workspace calendar unavailable)"
    : calendar.source === "utc_fallback" ? ` (${timeZoneInputLabel(calendar)})` : "";

  return (
    <section className="module-page">
      {back}
      <ReadFailureNotice reads={reads} />
      {/* The class prints this sheet and nothing else on the page. */}
      <div className="safety-print-sheet space-y-6">
        <PageHeader
          title={TITLE}
          description={`${workspace.name ?? "Workspace"} · ${formatWorkspaceRecordTime(calendar.today, calendar)}${zoneNote}`}
          actions={all.length > 0 ? (
            <>
              <PrintButton />
              <Button asChild variant="outline" className="print:hidden">
                <a href="/api/projects/export/status" download>
                  <Download className="h-4 w-4" />
                  Download CSV
                </a>
              </Button>
            </>
          ) : undefined}
        />
        {all.length === 0 ? (
          <EmptyState
            title="No projects yet"
            action={<Link href="/projects#create-project" className="underline">Add a project</Link>}
          />
        ) : (
          <>
            {overdue.length > 0 ? (
              <article className="module-section-surface">
                <h2 className="module-section-title">Projects with overdue work ({overdue.length})</h2>
                <ProjectStatusTable caption="Projects with overdue work" rows={overdue} timeZone={calendar.timeZone} />
              </article>
            ) : null}
            <article className="module-section-surface">
              <h2 className="module-section-title">All projects ({all.length})</h2>
              <ProjectStatusTable caption="All projects" rows={all} timeZone={calendar.timeZone} />
            </article>
            <ProjectStatusDecisions
              since={since}
              decisions={decisions && arrangeDecisions(decisions, { since, timeZone: calendar.timeZone })}
            />
          </>
        )}
      </div>
    </section>
  );
}
