import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { readAssistantExecutionSource } from "@/lib/assistant/action-approval-server";
import { BODY_LIMITS, readJsonWithLimit } from "@/lib/http/body-limit";
import { SIGNED_IN_AS_ANOTHER, signedInAsAnother } from "@/lib/http/expected-user";
import { authorizeMeasureWrite } from "@/lib/measures/write-authorization";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { createClient } from "@/lib/supabase/server";

const params = z.object({ measureId: z.string().uuid(), claimId: z.string().uuid() });
const version = {
  requestId: z.string().uuid(),
  expectedUpdatedAt: z.string().datetime({ offset: true }),
  expectedCount: z.number().int().nonnegative(),
};
const correction = { corrects: z.string().uuid(), reason: z.string().trim().min(1).max(500) };
const payment = {
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  amount: z.string().regex(/^\d{1,10}(?:\.\d{1,2})?$/),
  reference: z.string().trim().max(200).optional(),
  note: z.string().trim().max(1000).optional(),
};
const command = z.union([
  z.object({ ...version, ...payment }).strict(),
  z.object({ ...version, ...payment, ...correction }).strict(),
  z.object({ ...version, ...correction, withdrawn: z.literal(true) }).strict(),
]);

export async function POST(request: NextRequest, context: { params: Promise<z.infer<typeof params>> }) {
  const audit = createApiAuditLogger("measures.claims.retention", request);
  try {
    if (readAssistantExecutionSource(request) !== "manual") {
      audit.warn("planner_agent_execution_refused", {});
      return NextResponse.json({ error: "Record retention payments on the measure page." }, { status: 403 });
    }
    const scope = params.safeParse(await context.params);
    if (!scope.success) return NextResponse.json({ error: "Invalid measure or claim" }, { status: 400 });
    const { measureId, claimId } = scope.data;
    const body = await readJsonWithLimit(request, BODY_LIMITS.normalJson);
    if (!body.ok) return body.response;
    if (body.parseError) return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    const parsed = command.safeParse(body.data);
    if (!parsed.success) {
      return NextResponse.json({ error: "Check the payment details and give a reason for any correction or withdrawal." }, { status: 422 });
    }
    const client = await createClient();
    const auth = await authorizeMeasureWrite(client as unknown as Parameters<typeof authorizeMeasureWrite>[0],
      audit, measureId, { action: "invoices.write", intent: "The retention payment" });
    if (!auth.ok) return auth.response;
    if (signedInAsAnother(request.headers, auth.userId)) {
      return NextResponse.json(SIGNED_IN_AS_ANOTHER, { status: 409 });
    }
    const { requestId, ...entry } = parsed.data;
    const { data, error } = await client.rpc("record_measure_retention_payment", {
      p_claim: claimId, p_request: requestId, p_entry: { ...entry, measureId, workspaceId: auth.workspaceId },
    });
    if (error) {
      audit.warn("retention_refused", { measureId, claimId, code: error.code });
      const status = ({ PT404: 404, PT409: 409, "22023": 422, "23514": 422 } as Record<string, number>)[error.code];
      if (status) return NextResponse.json({ error: error.message }, { status });
    }
    if (error || !data) throw new Error();
    audit.info("retention_recorded", { measureId, claimId, paymentId: data, userId: auth.userId });
    return NextResponse.json({ id: data });
  } catch {
    audit.error("retention_save_failed", {});
    return NextResponse.json({ error: "The payment could not be confirmed. Retry the save." }, { status: 500 });
  }
}
