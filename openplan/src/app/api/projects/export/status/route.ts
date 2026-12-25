import { NextRequest, NextResponse } from "next/server";
import { workspaceFileSlug } from "@/lib/export/workspace-slug";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { projectStatusCsv } from "@/lib/projects/status-report";
import {
  loadProjectStatusReport,
  STATUS_REPORT_UNREADABLE,
  statusReportOverLimit,
} from "@/lib/projects/status-report-data";
import { createClient } from "@/lib/supabase/server";
import { loadCurrentWorkspaceMembership } from "@/lib/workspaces/current";

export const runtime = "nodejs";

/** Download the project status report for the active workspace, or say why there is none. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const audit = createApiAuditLogger("projects.export.status", request);
  const startedAt = Date.now();
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { membership, workspace } = await loadCurrentWorkspaceMembership(supabase, user.id);
    if (!membership || !workspace) {
      return NextResponse.json({ error: "Workspace not found" }, { status: 404 });
    }

    const report = await loadProjectStatusReport(supabase, membership.workspace_id);
    if (report.state === "unreadable") {
      audit.error("project_status_read_failed", { workspaceId: membership.workspace_id, code: report.code });
      return NextResponse.json({ error: STATUS_REPORT_UNREADABLE }, { status: 500 });
    }
    if (report.state === "over_limit") {
      audit.warn("project_status_row_limit", {
        workspaceId: membership.workspace_id,
        projectCount: report.projectCount,
      });
      return NextResponse.json(
        { error: statusReportOverLimit(report.projectCount), code: "row_limit" },
        { status: 409 }
      );
    }

    const { today, timeZone } = report.calendar;
    const csv = projectStatusCsv(report.rows, { today, timeZone });
    const filename = `openplan-${workspaceFileSlug(workspace.name ?? "")}-project-status-${today}.csv`;
    audit.info("project_status_exported", {
      workspaceId: membership.workspace_id,
      userId: user.id,
      projectCount: report.rows.length,
      unreadableLanes: report.reads.all.map((failure) => failure.label),
      durationMs: Date.now() - startedAt,
    });
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    audit.error("project_status_export_failed", {
      code: error instanceof Error ? error.name : "unknown_error",
      durationMs: Date.now() - startedAt,
    });
    return NextResponse.json({ error: "Unexpected error while exporting the project status report" }, { status: 500 });
  }
}
