import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { readAssistantExecutionSource } from "@/lib/assistant/action-approval-server";
import { requireWorkspaceWriteAccess } from "@/lib/auth/workspace-write-gate";
import { BODY_LIMITS, readJsonOrNullWithLimit } from "@/lib/http/body-limit";
import { SIGNED_IN_AS_ANOTHER, signedInAsAnother } from "@/lib/http/expected-user";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { recordDaySchema } from "@/lib/projects/record-outcome-day";
import { readEveryPage } from "@/lib/supabase/paged-read";
import { isMissingPublicTable } from "@/lib/supabase/pending-schema";
import { createClient } from "@/lib/supabase/server";

const ids = z.object({ projectId: z.string().uuid(), recordId: z.string().uuid() });
type Context = { params: Promise<z.infer<typeof ids>> };
const entry = z.object({
  kind: z.enum(["sent", "returned", "accepted"]),
  day: recordDaySchema.optional(),
  agency: z.string().trim().max(200).optional(),
  reference: z.string().trim().max(200).optional(),
  returnReason: z.string().trim().max(2000).optional(),
  documentId: z.string().uuid().nullable().optional(),
  corrects: z.string().uuid().optional(),
  withdrawn: z.boolean().optional(),
  reason: z.string().trim().max(500).optional(),
}).strict().superRefine((value, ctx) => {
  const issue = (field: string, message: string) => ctx.addIssue({ code: "custom", path: [field], message });
  if (value.withdrawn && !value.corrects) issue("corrects", "Choose a step to withdraw.");
  if (value.corrects && !value.reason) issue("reason", "Give a reason for this change.");
  if (!value.withdrawn && !value.day) issue("day", "Enter a date.");
  if (!value.withdrawn && value.kind === "returned" && !value.returnReason) issue("returnReason", "Say why it was returned.");
});
const command = z.object({
  requestId: z.string().uuid(),
  seen: z.string().datetime({ offset: true }),
  entry,
}).strict();

const failure = (status: number, error: string) => NextResponse.json({ error }, { status });
const unavailable = () => failure(503, "Review history could not be loaded. Try again.");

export async function GET(request: NextRequest, { params }: Context) {
  const audit = createApiAuditLogger("projects.submittals.history", request);
  try {
    const parsed = ids.safeParse(await params);
    if (!parsed.success) return failure(400, "Check the submittal link.");
    const { projectId, recordId } = parsed.data;
    const db = await createClient();
    const { data: { user } } = await db.auth.getUser();
    if (!user) return failure(401, "Sign in to see review history.");
    const parent = await db.from("project_submittals").select("id, updated_at")
      .eq("id", recordId).eq("project_id", projectId).maybeSingle();
    if (parent.error) return unavailable();
    if (!parent.data) return failure(404, "Submittal not found.");
    const history = await readEveryPage(async (from, to) => {
      const page = await db.from("submittal_steps")
        .select("id, kind, step, cycle, from_cycle, from_submitted_at, day, agency, reference, return_reason, document_title, corrects, withdrawn, reason, recorded_at", { count: "exact" })
        .eq("submittal_id", recordId).order("step").order("recorded_at").order("id").range(from, to);
      if (!page.data && !page.error) return { data: null, error: { message: "Missing history" } };
      return page;
    }, { exactCount: true });
    if (!history.complete) {
      const notInstalled = isMissingPublicTable(history.error, "submittal_steps");
      audit.warn("submittal_history_unavailable", { recordId, notInstalled });
      return notInstalled ? NextResponse.json({
        error: "Review history needs a database update on this installation. Ask whoever runs OpenPlan here.", notInstalled,
      }, { status: 503 }) : unavailable();
    }
    return NextResponse.json({ steps: history.rows, userId: user.id, seen: parent.data.updated_at }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    audit.error("submittal_history_failed", {});
    return unavailable();
  }
}

export async function POST(request: NextRequest, { params }: Context) {
  const audit = createApiAuditLogger("projects.submittals.record", request);
  try {
    if (readAssistantExecutionSource(request) !== "manual") {
      audit.warn("planner_agent_execution_refused", {});
      return failure(403, "Record the review on the project.");
    }
    const parsed = ids.safeParse(await params);
    if (!parsed.success) return failure(400, "Check the submittal link.");
    const { projectId, recordId } = parsed.data;
    const body = await readJsonOrNullWithLimit(request, BODY_LIMITS.normalJson);
    if (!body.ok) return body.response;
    const save = command.safeParse(body.data);
    if (!save.success) {
      const issue = save.error.issues[0];
      return NextResponse.json({
        field: issue.path.at(-1),
        error: issue.code === "custom" ? issue.message : "Check the review entry and date.",
      }, { status: 422 });
    }
    const db = await createClient();
    const { data: { user } } = await db.auth.getUser();
    if (!user) return failure(401, "Sign in to record a review.");
    if (signedInAsAnother(request.headers, user.id)) return NextResponse.json(SIGNED_IN_AS_ANOTHER, { status: 409 });
    const project = await db.from("projects").select("workspace_id").eq("id", projectId).maybeSingle();
    if (project.error) return failure(503, "Could not verify this project. Try again.");
    if (!project.data) return failure(404, "Project not found.");
    const access = await requireWorkspaceWriteAccess(db, user.id, project.data.workspace_id);
    if (!access.ok) return access.response;
    const { data, error } = await db.rpc("record_submittal_step", {
      p_project: projectId, p_submittal: recordId, p_seen: save.data.seen,
      p_request: save.data.requestId, p_entry: save.data.entry,
    });
    if (error || !data) {
      audit.warn("submittal_step_refused", { projectId, recordId, code: error?.code });
      if (error?.code === "PT404") return failure(404, "Submittal not found.");
      if (error?.code === "PT409") return failure(409, error.message);
      if (error?.code === "22023" || error?.code === "23514") return failure(422, error.message);
      return failure(503, "Could not confirm the save. Retry it.");
    }
    audit.info("submittal_step_recorded", { projectId, recordId, userId: user.id, requestId: save.data.requestId });
    return NextResponse.json({ updatedAt: data });
  } catch {
    audit.error("submittal_step_failed", {});
    return failure(500, "Could not confirm the save. Retry it.");
  }
}
