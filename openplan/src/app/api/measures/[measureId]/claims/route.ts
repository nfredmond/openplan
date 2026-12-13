/**
 * Filing a claim against a measure fund.
 *
 * ============================================================================
 * ELIGIBILITY IS THE MEASURE'S OWN ANSWER
 * ============================================================================
 *
 * There is no category list in this file, in `claims.ts`, or anywhere else in
 * the repository. The categories come from the allocation rule version IN FORCE
 * AT THE CLAIM'S OWN PERIOD — not the newest rule, because an ordinance amended
 * in July does not retroactively change what June's money could be spent on.
 *
 * When the measure's rule is narrative text (an ordinance the descriptor's
 * closed vocabulary cannot express), the categories are the distinct ones a
 * person has already entered by hand for the selected period. That keeps an
 * unusual ordinance usable rather than blocked, and it is still the measure's
 * own answer rather than this route's.
 *
 * A refusal names what the measure DOES declare. "Invalid category" and nothing
 * else sends a clerk to read an ordinance PDF and guess at a spelling.
 *
 * ============================================================================
 * WHAT THIS ROUTE MAY NOT DO
 * ============================================================================
 *
 * It cannot approve, deny or pay. `status` accepts only `draft` or `submitted`
 * — filing is the claimant's act; deciding is the agency's, needs an owner or
 * admin, and lives in `claims/[claimId]/route.ts` where the decision author is
 * recorded. A create endpoint that accepted `status: "paid"` would be a way to
 * pay a claim with no decision on the record, which is exactly the shape the
 * agent refusal for this lane is written against.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { BODY_LIMITS, readJsonWithLimit } from "@/lib/http/body-limit";
import { unconfirmedInsertResponse, isWriteFailure, writeMatchedNoRows } from "@/lib/http/write-outcome";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { createClient } from "@/lib/supabase/server";
import { MEASURE_CLAIM_COLUMNS } from "@/lib/measures/claims";
import { checkClaimFiling } from "@/lib/measures/claim-filing";
import { authorizeMeasureWrite } from "@/lib/measures/write-authorization";
import { todayInWorkspace } from "@/lib/time/workspace-calendar";

const POSTGRES_UNIQUE_VIOLATION = "23505";

const paramsSchema = z.object({ measureId: z.string().uuid() });

const createClaimSchema = z.object({
  recipientId: z.string().uuid(),
  periodId: z.string().uuid(),
  // No enum: the vocabulary belongs to the measure's own ordinance, and a list
  // here would be a second, wrong one.
  categoryId: z.string().trim().min(1).max(64),
  claimReference: z.string().trim().max(120).optional(),
  description: z.string().trim().max(4000).optional(),
  amount: z.coerce.number().min(0),
  retentionPercent: z.coerce.number().min(0).max(100).optional(),
  retentionAmount: z.coerce.number().min(0).optional(),
  /** Filing only. Deciding is a different route with a stricter gate. */
  status: z.enum(["draft", "submitted"]).optional(),
  submittedOn: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export async function POST(request: NextRequest, context: { params: Promise<{ measureId: string }> }) {
  const audit = createApiAuditLogger("measures.claims.create", request);
  const startedAt = Date.now();

  try {
    const parsedParams = paramsSchema.safeParse(await context.params);
    if (!parsedParams.success) return NextResponse.json({ error: "Invalid measure id" }, { status: 400 });

    const body = await readJsonWithLimit(request, BODY_LIMITS.normalJson);
    if (!body.ok) return body.response;
    if (body.parseError) return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });

    const payload = createClaimSchema.safeParse(body.data);
    if (!payload.success) {
      audit.warn("validation_failed", { issues: payload.error.issues });
      return NextResponse.json({ error: "Invalid claim payload" }, { status: 400 });
    }

    const status = payload.data.status ?? "draft";

    const supabase = await createClient();
    const authorization = await authorizeMeasureWrite(supabase as unknown as Parameters<typeof authorizeMeasureWrite>[0], audit, parsedParams.data.measureId);
    if (!authorization.ok) return authorization.response;

    // A submitted claim with no stated date is dated today in the workspace's
    // own zone, not the server's UTC day.
    let submittedOn: string | null = null;
    if (status !== "draft") {
      submittedOn = payload.data.submittedOn ?? null;
      if (!submittedOn) {
        const calendar = await todayInWorkspace(supabase, authorization.workspaceId);
        if (calendar.readError) audit.warn("workspace_calendar_unreadable", { message: calendar.readError });
        submittedOn = calendar.today;
      }
    }

    const filing = await checkClaimFiling(supabase, audit, authorization.fund.id, payload.data);
    if (!filing.ok) return filing.response;
    const { period, recipient, categories, eligibility } = filing;

    const { data, error } = await supabase
      .from("measure_claims")
      .insert({
        workspace_id: authorization.workspaceId,
        measure_fund_id: authorization.fund.id,
        recipient_id: recipient.id,
        period_id: period.id,
        // Denormalized from the PERIOD, never from the body: a claim that named
        // its own fiscal year could be bucketed against a year its period does
        // not belong to, and every annual total would quietly disagree with the
        // receipt ledger.
        fiscal_year_label: period.fiscal_year_label,
        category_id: eligibility.category.id,
        claim_reference: payload.data.claimReference?.trim() || null,
        description: payload.data.description?.trim() || null,
        amount: payload.data.amount,
        retention_percent: payload.data.retentionPercent ?? 0,
        retention_amount: payload.data.retentionAmount ?? 0,
        status,
        submitted_on: submittedOn,
        created_by: authorization.userId,
      })
      .select(MEASURE_CLAIM_COLUMNS)
      .single();

    if (error && isWriteFailure(error)) {
      if (error.code === POSTGRES_UNIQUE_VIOLATION) {
        return NextResponse.json(
          {
            error: "This recipient already has a claim with that reference number",
            details: "Two claims sharing a reference could both be paid against one request.",
          },
          { status: 409 }
        );
      }
      audit.error("insert_failed", { error: error.message, code: error.code ?? null });
      return NextResponse.json({ error: "Failed to file the claim" }, { status: 500 });
    }

    if (writeMatchedNoRows({ data, error })) {
      audit.warn("insert_unconfirmed", { measureId: parsedParams.data.measureId });
      return unconfirmedInsertResponse({ subject: "claim" });
    }

    audit.info("created", {
      measureId: parsedParams.data.measureId,
      claimId: (data as { id?: string } | null)?.id ?? null,
      recipientId: recipient.id,
      categoryId: eligibility.category.id,
      categorySource: categories.source,
      status,
      durationMs: Date.now() - startedAt,
    });
    return NextResponse.json({ claim: data, categorySource: categories.source }, { status: 201 });
  } catch (error) {
    audit.error("unhandled_error", { error: error instanceof Error ? error.message : String(error) });
    return NextResponse.json({ error: "Failed to file the claim" }, { status: 500 });
  }
}
