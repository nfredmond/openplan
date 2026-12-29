import { NextRequest, NextResponse } from "next/server";
import { workspaceFileSlug } from "@/lib/export/workspace-slug";
import { deadlineSheetCsv } from "@/lib/grants/deadline-sheet";
import { DEADLINE_SHEET_UNREADABLE, loadDeadlineSheetData } from "@/lib/grants/deadline-sheet-data";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { createClient } from "@/lib/supabase/server";
import { todayIn } from "@/lib/time/workspace-calendar";
import { loadCurrentWorkspaceMembership } from "@/lib/workspaces/current";

export const runtime = "nodejs";

/** Download every open award in the active workspace, or say why there is no file. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const audit = createApiAuditLogger("funding-awards.deadline-sheet", request);
  const startedAt = Date.now();
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { membership, workspace } = await loadCurrentWorkspaceMembership(supabase, user.id);
    if (!membership || !workspace) {
      return NextResponse.json({ error: "Workspace not found" }, { status: 404 });
    }

    const data = await loadDeadlineSheetData(supabase, membership.workspace_id);
    if (!data.ok) {
      audit.error("deadline_sheet_read_failed", {
        workspaceId: membership.workspace_id,
        message: data.message,
        code: data.code,
      });
      return NextResponse.json({ error: DEADLINE_SHEET_UNREADABLE }, { status: 500 });
    }

    const now = new Date();
    const { timeZone, source } = data.calendar;
    const csv = deadlineSheetCsv(data.awards, { now, timeZone, source });
    const filename = `openplan-${workspaceFileSlug(workspace.name ?? "")}-award-deadlines-${todayIn(timeZone, now)}.csv`;
    audit.info("deadline_sheet_exported", {
      workspaceId: membership.workspace_id,
      userId: user.id,
      awardCount: data.awards.length,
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
    audit.error("deadline_sheet_export_failed", {
      code: error instanceof Error ? error.name : "unknown_error",
      durationMs: Date.now() - startedAt,
    });
    return NextResponse.json({ error: "Unexpected error while exporting the award deadlines" }, { status: 500 });
  }
}
