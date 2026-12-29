import { type NextRequest, NextResponse } from "next/server";
import {
  activityAuthor,
  activityFilters,
  approvalNeeded,
  formatActionKindLabel,
  loadActivityNames,
  loadActivityRecords,
  loadAssistantActivityRows,
  recordedApproval,
} from "@/lib/assistant/activity-summary";
import { escapeCsvField } from "@/lib/export/csv";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { createClient } from "@/lib/supabase/server";
import { dateTimeInputOf, loadWorkspaceCalendar, workspaceZoneLabel } from "@/lib/time/workspace-calendar";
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
    const { filters, error: filterError } = activityFilters(Object.fromEntries(search), calendar.timeZone);
    if (!filters) return NextResponse.json({ error: filterError }, { status: 400 });
    const { data, error } = await loadAssistantActivityRows(supabase, {
      workspaceId, filters, limit: null, includeRecordNames: true,
    });
    if (error || !data) return unavailable();

    // The table also holds what members save by hand. Say who acted and
    // whether an approval was needed, so a missing one is never implied.
    const [memberName, records] = await Promise.all([
      loadActivityNames(user.id, workspaceId, data),
      loadActivityRecords(supabase, workspaceId, data),
    ]);
    if (!records.complete) return unavailable();
    const personLabel = (userId: string | null | undefined) => {
      const person = memberName(userId);
      return person.email ?? (person.former ? "Former member" : "Name unavailable");
    };
    const zone = workspaceZoneLabel(calendar);
    const local = (value: string | null | undefined) => dateTimeInputOf(value, calendar.timeZone).replace("T", " ");
    const lines = [[
      "Action", "Record", "Author", `Started (${zone})`, `Completed (${zone})`, "Outcome", "Approval",
      "Approved by", `Approved at (${zone})`, "Started (exact)", "Approver account ID",
    ].map(escapeCsvField).join(",")];
    for (const row of data) {
      const approval = recordedApproval(row);
      const author = activityAuthor(row);
      const needed = approvalNeeded(row);
      lines.push([
        formatActionKindLabel(row.action_kind),
        records.names.get(row.id) ?? "Record name unavailable",
        author === "planner_agent" ? "Planner Agent" : author === "member" ? personLabel(row.user_id) : "Not recorded",
        local(row.started_at), local(row.completed_at),
        row.outcome === "succeeded" ? "Succeeded" : "Failed",
        needed === null ? "Not recorded" : needed ? "Required" : "Not required",
        approval ? personLabel(approval.by) : needed === false ? "Not required" : "Not recorded",
        local(approval?.at), row.started_at, approval?.by,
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
