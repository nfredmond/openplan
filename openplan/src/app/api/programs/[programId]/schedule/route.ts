import { NextRequest, NextResponse } from "next/server";
import { readAssistantExecutionSource } from "@/lib/assistant/action-approval-server";
import { readJsonOrNullWithLimit } from "@/lib/http/body-limit";
import { signedInAsAnother, SIGNED_IN_AS_ANOTHER } from "@/lib/http/expected-user";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { loadProgramAccess } from "@/lib/programs/api";
import { scheduleCommand, scheduleRead } from "@/lib/programs/schedule";
import { looksLikePendingSchema } from "@/lib/supabase/pending-schema";
import { createClient } from "@/lib/supabase/server";
import { isUuid } from "@/lib/uuid";

type Context = { params: Promise<{ programId: string }> };
function refuse(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

async function authorize(request: NextRequest, context: Context, action: "programs.read" | "programs.write") {
  const { programId } = await context.params;
  const audit = createApiAuditLogger("programs.schedule", request);
  audit.info("schedule_requested", { programId, method: request.method });
  if (readAssistantExecutionSource(request) !== "manual") return { response: refuse("Open the program to review its schedule.", 403) };
  if (!isUuid(programId)) return { response: refuse("Program not found", 404) };
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) return { response: refuse("Sign in and try again.", 401) };
  if (signedInAsAnother(request.headers, user.id)) return { response: NextResponse.json(SIGNED_IN_AS_ANOTHER, { status: 403 }) };
  const access = await loadProgramAccess(client, programId, user.id, action);
  if (access.error) return { response: refuse("Program access could not be checked. Try again.", 503) };
  if (!access.program || !access.membership || !access.allowed) return { response: refuse("Program not found", 404) };
  return { client, programId, workspaceId: access.program.workspace_id, audit, role: access.membership.role, title: access.program.title };
}

export async function GET(request: NextRequest, context: Context) {
  const access = await authorize(request, context, "programs.read");
  if (access.response) return access.response;
  const { client, programId, audit } = access;
  if (request.nextUrl.searchParams.get("workspaceId") !== access.workspaceId) return refuse("Program not found", 404);
  const revision = request.nextUrl.searchParams.get("revision");
  if (revision !== null && (!/^[1-9]\d*$/.test(revision) || Number(revision) > 2147483647)) return refuse("Edition not found", 404);
  const result = await client.rpc("read_program_schedule", {
    p_program: programId, p_workspace: access.workspaceId, p_revision: revision === null ? null : Number(revision),
  });
  const read = scheduleRead.safeParse(result.data);
  if (result.error || !read.success || (!revision && read.data.latest > 0 && !read.data.current)) {
    audit.warn("schedule_unavailable", { programId, pendingSchema: looksLikePendingSchema(result.error?.message) });
    return refuse("Schedule records could not be loaded. Try again.", 503);
  }
  if (revision && read.data.selected?.revision !== Number(revision)) return refuse("Edition not found", 404);
  return NextResponse.json({ ...read.data, title: access.title }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: NextRequest, context: Context) {
  const access = await authorize(request, context, "programs.write");
  if (access.response) return access.response;
  const body = await readJsonOrNullWithLimit(request, 2_100_000);
  if (!body.ok) return body.response;
  const parsed = scheduleCommand.safeParse(body.data);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return NextResponse.json({ error: "Check the schedule fields and decision details.", field: issue.path.slice(1).join(".") }, { status: 422 });
  }
  const { client, programId, audit, role } = access;
  const { requestId, expected, entry } = parsed.data;
  if (parsed.data.workspaceId !== access.workspaceId) return refuse("Program not found", 404);
  if (role !== "owner" && role !== "admin" && !["draft","discarded"].includes(entry.kind)) return refuse("Program not found", 404);
  const { data, error } = await client.rpc("save_program_schedule", {
    p_program: programId, p_workspace: access.workspaceId, p_expected: expected, p_request: requestId, p_entry: entry,
  });
  if (error || !data) {
    audit.warn("schedule_refused", { programId, code: error?.code });
    // This specific PT404 follows the RPC's authority, program lock and
    // replay checks. Other PT404s cannot settle an earlier attempt.
    if (error?.code === "PT404" && error.message === "Project not found") {
      return refuse("A project link is unavailable. Edit the schedule and choose another project or Keep name only.", 422);
    }
    if (error?.code === "PT404") return refuse("Program not found", 404);
    if (error?.code === "PT409") return refuse(error.message, 409);
    if (error?.code === "22023" || error?.code === "23514") return refuse(error.message, 422);
    return refuse("The save could not be confirmed. Try again.", 503);
  }
  audit.info("schedule_recorded", { programId, revision: data, kind: entry.kind });
  return NextResponse.json({ revision: data });
}
