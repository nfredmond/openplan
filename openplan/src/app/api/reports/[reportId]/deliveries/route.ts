import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { readAssistantExecutionSource } from "@/lib/assistant/action-approval-server";
import { canAccessWorkspaceAction } from "@/lib/auth/role-matrix";
import { readJsonOrNullWithLimit } from "@/lib/http/body-limit";
import { signedInAsAnother, SIGNED_IN_AS_ANOTHER } from "@/lib/http/expected-user";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { loadReportAccess } from "@/lib/reports/api";
import { readEveryPage } from "@/lib/supabase/paged-read";
import { looksLikePendingSchema } from "@/lib/supabase/pending-schema";
import { createClient } from "@/lib/supabase/server";

type Context = { params: Promise<{ reportId: string }> };
const ids = {
  workspaceId: z.string().uuid(),
  fileIdentity: z.object({
    kind: z.string(), generatedAt: z.string(), digest: z.string().regex(/^[a-f0-9]{64}$/),
  }).strict(),
  artifactId: z.string().uuid(), requestId: z.string().uuid(),
};
const details = {
  organization: z.string().trim().min(1).max(200),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  note: z.string().trim().max(1000).optional(),
};
const change = { corrects: z.string().uuid(), reason: z.string().trim().min(1).max(500) };
const command = z.union([
  z.object({ ...ids, ...details }).strict(),
  z.object({ ...ids, ...details, ...change }).strict(),
  z.object({ ...ids, ...change, withdrawn: z.literal(true) }).strict(),
]);

function refuse(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}
async function authorize(request: NextRequest, context: Context) {
  const { reportId } = await context.params;
  const audit = createApiAuditLogger("reports.deliveries", request);
  audit.info("report_deliveries_requested", { reportId, method: request.method });
  if (readAssistantExecutionSource(request) !== "manual") return { response: refuse("Open this report to review deliveries.", 403) };
  if (!z.string().uuid().safeParse(reportId).success) return { response: refuse("Report not found", 404) };
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) return { response: refuse("Sign in and try again.", 401) };
  if (signedInAsAnother(request.headers, user.id)) return { response: NextResponse.json(SIGNED_IN_AS_ANOTHER, { status: 403 }) };
  const access = await loadReportAccess(client, reportId, user.id);
  if (access.error) return { response: refuse("Report access could not be checked. Try again.", 503) };
  if (!access.report || !access.membership || !canAccessWorkspaceAction("reports.write", access.membership.role)) {
    return { response: refuse("Report not found", 404) };
  }
  return { client, reportId, workspaceId: access.report.workspace_id, userId: user.id, audit };
}

export async function GET(request: NextRequest, context: Context) {
  const access = await authorize(request, context);
  if (access.response) return access.response;
  const { client, reportId, workspaceId, userId, audit } = access;
  const headers = { "Cache-Control": "private, no-store" };
  const artifactId = request.nextUrl.searchParams.get("artifactId");
  if (artifactId !== null) {
    // Bind a new entry to the selected download without reading every preview.
    if (!z.string().uuid().safeParse(artifactId).success) return refuse("Report file not found", 404);
    const file = await client.from("report_artifacts").select("report_delivery_identity")
      .eq("report_id", reportId).eq("id", artifactId).maybeSingle();
    if (file.error || !file.data?.report_delivery_identity) return refuse("Report file could not be checked.", 503);
    return NextResponse.json({ workspaceId, fileIdentity: file.data.report_delivery_identity }, { headers });
  }
  const history = await readEveryPage(async (from, to) => {
    const result = await client.from("report_deliveries")
      .select("id, artifact_id, file_identity, organization, day, note, corrects, withdrawn, reason, recorded_at", { count: "exact" })
      .eq("report_id", reportId).eq("workspace_id", workspaceId)
      .order("day", { ascending: false }).order("recorded_at", { ascending: false }).order("id")
      .range(from, to);
    if (!result.data && !result.error) throw new Error("Missing delivery records");
    return result;
  }, { exactCount: true }).catch(() => null);
  if (!history?.complete) {
    audit.warn("report_deliveries_unavailable", { pendingSchema: looksLikePendingSchema(history?.error?.message) });
    return refuse("Delivery records could not be loaded. Try again.", 503);
  }
  return NextResponse.json({ userId, workspaceId, rows: history.rows }, { headers });
}

export async function POST(request: NextRequest, context: Context) {
  const access = await authorize(request, context);
  if (access.response) return access.response;
  const body = await readJsonOrNullWithLimit(request, 16_384);
  if (!body.ok) return body.response;
  const parsed = command.safeParse(body.data);
  if (!parsed.success) return refuse("Check the organization, date and reason for any change.", 422);
  const { client, reportId, audit } = access;
  const { artifactId, requestId, ...entry } = parsed.data;
  if (entry.workspaceId !== access.workspaceId) return refuse("The report moved. Reload and try again.", 409);
  const { data, error } = await client.rpc("record_report_delivery", {
    p_report: reportId, p_artifact: artifactId, p_request: requestId, p_entry: entry,
  });
  if (error || !data) {
    audit.warn("report_delivery_refused", { reportId, artifactId, code: error?.code });
    if (error?.code === "PT404") return refuse("Report file not found", 404);
    if (error?.code === "PT409") return refuse(error.message, 409);
    if (error?.code === "22023" || error?.code === "23514") return refuse(error.message, 422);
    return refuse("The save could not be confirmed. Try again.", 503);
  }
  audit.info("report_delivery_recorded", { reportId, artifactId, deliveryId: data });
  return NextResponse.json({ id: data });
}
