import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isUuid } from "@/lib/uuid";
import { readAssistantExecutionSource } from "@/lib/assistant/action-approval-server";
import { BODY_LIMITS, readJsonOrNullWithLimit } from "@/lib/http/body-limit";
import { SIGNED_IN_AS_ANOTHER, signedInAsAnother } from "@/lib/http/expected-user";
import { readRequestCosts } from "@/lib/invoicing/request-costs-server";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { createClient } from "@/lib/supabase/server";

const id = z.string().uuid();
const command = z.object({
  requestId: id,
  seen: z.string().datetime({ offset: true }),
  entry: z.union([
    z.object({ lines: z.array(z.object({
      spendEntryId: id, amount: z.string().regex(/^\d{1,10}(\.\d{1,2})?$/),
    }).strict()).max(500) }).strict(),
    z.object({ release: z.string().trim().min(1).max(500) }).strict(),
  ]),
}).strict();

type Context = { params: Promise<{ invoiceId: string }> };
const failure = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function GET(request: NextRequest, { params }: Context) {
  const { invoiceId } = await params;
  if (!isUuid(invoiceId)) return failure("Check the request number.", 400);
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) return failure("Sign in to view costs.", 401);
  const records = await readRequestCosts(client, [{ id: invoiceId }], true);
  if (!records) return failure("Costs could not be loaded. Try again.", 503);
  return NextResponse.json({ record: records.get(invoiceId), owner: user.id }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: NextRequest, { params }: Context) {
  const audit = createApiAuditLogger("invoicing.request_costs", request);
  if (readAssistantExecutionSource(request) !== "manual") return failure("Only a person can list or release costs.", 403);
  const { invoiceId } = await params;
  if (!isUuid(invoiceId)) return failure("Check the request number.", 400);
  const body = await readJsonOrNullWithLimit(request, BODY_LIMITS.normalJson);
  if (!body.ok) return body.response;
  const parsed = command.safeParse(body.data);
  if (!parsed.success) return failure("Check the costs and amounts. Use at most 500 costs.", 422);
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) return failure("Sign in to save costs.", 401);
  if (signedInAsAnother(request.headers, user.id)) return NextResponse.json(SIGNED_IN_AS_ANOTHER, { status: 403 });
  const { requestId, seen, entry } = parsed.data;
  // record_writer checks and locks the caller's finance role on the actual invoice workspace.
  const { data, error } = await client.rpc("set_request_costs", {
    p_invoice: invoiceId, p_seen: seen, p_request: requestId, p_entry: entry,
  });
  if (error || !data) {
    audit.warn("request_costs_refused", { invoiceId, code: error?.code });
    if (error?.code === "PT404") return failure("Record not found", 404);
    if (error?.code === "PT409") return failure(error.message, 409);
    if (error?.code === "22023" || error?.code === "23514") return failure(error.message, 422);
    return failure("Could not confirm the save. Retry it.", 503);
  }
  audit.info("request_costs_saved", { invoiceId, requestId, userId: user.id });
  return NextResponse.json({ updatedAt: data });
}
