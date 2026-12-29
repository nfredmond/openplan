import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { readAssistantExecutionSource } from "@/lib/assistant/action-approval-server";
import { canAccessWorkspaceAction } from "@/lib/auth/role-matrix";
import { readJsonOrNullWithLimit } from "@/lib/http/body-limit";
import { signedInAsAnother, SIGNED_IN_AS_ANOTHER } from "@/lib/http/expected-user";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { loadProjectAccess } from "@/lib/programs/api";
import { createClient } from "@/lib/supabase/server";

const id = z.string().uuid();
const amount = z.string().regex(/^\d{1,10}(?:\.\d{1,2})?$/);
const version = {
  workspaceId: id, projectId: id, requestId: id,
  expectedUpdatedAt: z.string().datetime({ offset: true }),
  expectedCount: z.number().int().nonnegative(),
};
const details = {
  contributor: z.string().trim().min(1).max(200),
  form: z.enum(["cash", "in_kind"]),
  status: z.enum(["proposed", "confirmed"]),
  amount, receivedAmount: amount.optional(),
  receivedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  reference: z.string().trim().max(200).optional(),
  evidence: z.string().trim().max(1000).optional(),
};
const change = { corrects: id, reason: z.string().trim().min(1).max(500) };
const command = z.union([
  z.object({ ...version, ...details }).strict(),
  z.object({ ...version, ...details, ...change }).strict(),
  z.object({ ...version, ...change, withdrawn: z.literal(true) }).strict(),
]);

function refuse(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

export async function POST(request: NextRequest, context: { params: Promise<{ awardId: string }> }) {
  const audit = createApiAuditLogger("funding-awards.contributions", request);
  if (readAssistantExecutionSource(request) !== "manual") return refuse("Open the award to record a contribution.", 403);
  const { awardId } = await context.params;
  if (!z.string().uuid().safeParse(awardId).success) return refuse("Award not found", 404);
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) return refuse("Sign in and try again.", 401);
  if (signedInAsAnother(request.headers, user.id)) return NextResponse.json(SIGNED_IN_AS_ANOTHER, { status: 403 });

  const body = await readJsonOrNullWithLimit(request, 16384);
  if (!body.ok) return body.response;
  const parsed = command.safeParse(body.data);
  if (!parsed.success) return refuse("Check the contributor, amounts, date and reason for any change.", 422);
  const { requestId, ...entry } = parsed.data;
  const access = await loadProjectAccess(client, entry.projectId, user.id, "programs.write");
  if (access.error) return refuse("Project access could not be checked. Try again.", 503);
  if (!access.allowed || !access.membership || access.project?.workspace_id !== entry.workspaceId
      || !canAccessWorkspaceAction("awards.close", access.membership.role)) return refuse("Award not found", 404);

  const { data, error } = await client.rpc("record_award_contribution", {
    p_award: awardId, p_request: requestId, p_entry: entry,
  });
  if (error || !data) {
    audit.warn("contribution_refused", { awardId, code: error?.code });
    if (error?.code === "PT404") return refuse("Award not found", 404);
    if (error?.code === "PT409") return refuse(error.message, 409);
    if (error?.code === "22023" || error?.code === "23514") return refuse(error.message, 422);
    return refuse("The contribution could not be confirmed. Try again.", 503);
  }
  audit.info("contribution_recorded", { awardId, contributionId: data });
  return NextResponse.json({ id: data });
}
