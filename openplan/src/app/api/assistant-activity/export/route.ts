import { type NextRequest, NextResponse } from "next/server";
import { activityFilters, loadAssistantActivityRows, recordedApproval } from "@/lib/assistant/activity-summary";
import { escapeCsvField } from "@/lib/export/csv";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { createClient } from "@/lib/supabase/server";
import { loadWorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { loadCurrentWorkspaceMembership } from "@/lib/workspaces/current";

export async function GET(request: NextRequest) {
  const audit = createApiAuditLogger("assistant-activity.export", request);
  const unavailable = () => {
    audit.error("activity_read_failed", {});
    return NextResponse.json({ error: "The action history could not be read in full. Try again." }, { status: 503 });
  };
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Sign in to download activity." }, { status: 401 });

    // Match the page and the execution ledger's member read policy. A stale
    // link must never download the newly selected workspace's register.
    const { membership, workspace } = await loadCurrentWorkspaceMembership(supabase, user.id);
    const search = request.nextUrl.searchParams;
    if (!membership || !workspace || search.get("workspaceId") !== membership.workspace_id) {
      return NextResponse.json({ error: "Open activity in the selected workspace." }, { status: 403 });
    }
    for (const key of search.keys()) {
      if (!["workspaceId", "from", "to", "outcome"].includes(key) || search.getAll(key).length !== 1) {
        return NextResponse.json({ error: "Check the activity filters." }, { status: 400 });
      }
    }
    const workspaceId = membership.workspace_id;
    const calendar = await loadWorkspaceCalendar(supabase, workspaceId);
    if (calendar.readError) return unavailable();
    const filters = activityFilters(Object.fromEntries(search), calendar.timeZone);
    if (!filters) return NextResponse.json({ error: "Check the dates and outcome." }, { status: 400 });
    const { data, error } = await loadAssistantActivityRows(supabase, { workspaceId, filters, limit: null });
    if (error || !data) return unavailable();

    const lines = ["Action,Started,Completed,Outcome,Approved by (user ID),Approved at"];
    for (const row of data) {
      const approval = recordedApproval(row);
      lines.push([
        row.action_kind, row.started_at, row.completed_at, row.outcome,
        approval?.by ?? "Not recorded", approval?.at,
      ].map(escapeCsvField).join(","));
    }
    audit.info("activity_exported", { workspaceId, count: data.length });
    return new NextResponse(lines.join("\r\n") + "\r\n", {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="planner-agent-activity.csv"',
        "Cache-Control": "private, no-store",
      },
    });
  } catch {
    return unavailable();
  }
}
