import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isUuid } from "@/lib/uuid";
import { RECEIPT_ENTRY_NOTICE } from "@/lib/invoicing/receipt-entry";
import { readAssistantExecutionSource } from "@/lib/assistant/action-approval-server";
import { BODY_LIMITS, readJsonOrNullWithLimit } from "@/lib/http/body-limit";
import { SIGNED_IN_AS_ANOTHER, signedInAsAnother } from "@/lib/http/expected-user";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { createClient } from "@/lib/supabase/server";

const id = z.string().uuid();
const money = z.string().regex(/^\d{1,10}(\.\d{1,2})?$/);
const reason = z.string().trim().min(1).max(500);
const row = z.object({
  kind: z.enum(["payment", "retention"]),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  amount: money,
  disallowed: money.optional(),
  reference: z.string().trim().max(200).optional(),
  note: z.string().trim().max(1000).optional(),
  corrects: id.optional(),
  reason: reason.optional(),
}).strict().refine(entry => Boolean(entry.corrects) === Boolean(entry.reason));
const withdrawal = z.object({ corrects: id, withdrawn: z.literal(true), reason }).strict();
const command = z.object({
  requestId: id,
  seen: z.string().datetime({ offset: true }),
  entry: z.object({ rows: z.array(z.union([row, withdrawal])).min(1).max(50) }).strict(),
}).strict();

type Context = { params: Promise<{ invoiceId: string }> };
const failure = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function POST(request: NextRequest, { params }: Context) {
  const audit = createApiAuditLogger("invoicing.request_receipts", request);
  if (readAssistantExecutionSource(request) !== "manual") return failure("Only a person can record deposits.", 403);
  const { invoiceId } = await params;
  if (!isUuid(invoiceId)) return failure("Check the request number.", 400);
  const body = await readJsonOrNullWithLimit(request, BODY_LIMITS.normalJson);
  if (!body.ok) return body.response;
  const parsed = command.safeParse(body.data);
  if (!parsed.success) return failure("Check the dates, amounts and reasons. Save up to 50 entries at once.", 422);
  const client = await createClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) return failure("Sign in to save deposits.", 401);
  if (signedInAsAnother(request.headers, user.id)) return NextResponse.json(SIGNED_IN_AS_ANOTHER, { status: 403 });
  if (RECEIPT_ENTRY_NOTICE) return failure(RECEIPT_ENTRY_NOTICE, 403);
  const { requestId, seen, entry } = parsed.data;
  // record_writer checks and locks the caller's finance role on the actual invoice workspace.
  const { data, error } = await client.rpc("record_request_receipts", {
    p_invoice: invoiceId, p_seen: seen, p_request: requestId, p_entry: entry,
  });
  if (error || !data) {
    audit.warn("request_receipts_refused", { invoiceId, code: error?.code });
    if (error?.code === "PT404") return failure("Record not found", 404);
    if (error?.code === "PT409") return failure(error.message, 409);
    if (error?.code === "22023" || error?.code === "23514") return failure(error.message, 422);
    return failure("Could not confirm the save. Retry it.", 503);
  }
  audit.info("request_receipts_saved", { invoiceId, requestId, userId: user.id });
  return NextResponse.json({ updatedAt: data });
}
