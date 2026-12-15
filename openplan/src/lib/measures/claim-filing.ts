import { NextResponse } from "next/server";
import { classifyRouteReadFailure } from "@/lib/http/read-outcome";
import type { createApiAuditLogger } from "@/lib/observability/audit";
import { checkMeasureClaimEligibility } from "./claims";
import { categoriesForPeriod, manualCategoriesByPeriod, needsManualCategories, readPeriodRule } from "./claim-period";
import { MEASURE_FUND_PERIOD_COLUMNS, MEASURE_RECIPIENT_COLUMNS } from "./fund";
import { readFundAllocations, readFundRules, type MeasureClient } from "./fund-reads";

/** Recheck the period and recipient when filing, including when a saved draft leaves draft. */
export async function checkClaimFiling(
  client: MeasureClient,
  audit: ReturnType<typeof createApiAuditLogger>,
  fundId: string,
  request: { periodId: string; recipientId: string; categoryId: string }
) {
  const failedRead = (event: string, failure: NonNullable<ReturnType<typeof classifyRouteReadFailure>>) => {
    audit.error(event, { message: failure.message });
    return { ok: false as const, response: NextResponse.json(failure.body, { status: failure.status }) };
  };
  const refused = (status: number, body: { error: string } & Record<string, unknown>) =>
    ({ ok: false as const, response: NextResponse.json(body, { status }) });

  const periodResult = await client.from("measure_fund_periods").select(MEASURE_FUND_PERIOD_COLUMNS)
    .eq("id", request.periodId).eq("measure_fund_id", fundId).maybeSingle();
  const periodFailure = classifyRouteReadFailure("the period", periodResult);
  if (periodFailure) return failedRead("period_lookup_failed", periodFailure);
  const period = periodResult.data as { id: string; period_start: string; fiscal_year_label: string } | null;
  if (!period) return refused(404, { error: "Period not found" });

  const recipientResult = await client.from("measure_recipients").select(MEASURE_RECIPIENT_COLUMNS)
    .eq("id", request.recipientId).eq("measure_fund_id", fundId).maybeSingle();
  const recipientFailure = classifyRouteReadFailure("the recipient", recipientResult);
  if (recipientFailure) return failedRead("recipient_lookup_failed", recipientFailure);
  const recipient = recipientResult.data as { id: string; name: string; is_active: boolean } | null;
  if (!recipient) return refused(404, { error: "Recipient not found" });
  if (!period.period_start || !period.fiscal_year_label || typeof recipient.is_active !== "boolean") {
    return refused(409, { error: "Check the period and the recipient's active status before filing." });
  }

  const versions = await readFundRules(client, fundId);
  const ruleFailure = classifyRouteReadFailure("the allocation rules", versions);
  if (ruleFailure) return failedRead("rule_lookup_failed", ruleFailure);
  const result = readPeriodRule(versions.data ?? [], period.period_start);
  const allocations = needsManualCategories(result)
    ? await readFundAllocations(client, fundId, period.id)
    : { data: [], error: null };
  const allocationFailure = classifyRouteReadFailure("the recorded allocations", allocations);
  if (allocationFailure) return failedRead("allocation_lookup_failed", allocationFailure);

  const categories = categoriesForPeriod(period.id, result, manualCategoriesByPeriod(allocations.data ?? []));
  if (!categories.ok) {
    if (categories.reason === "rule_unreadable") audit.error("stored_rule_unreadable", { periodId: period.id });
    else audit.warn("no_categories_recorded", { measureId: fundId, periodId: period.id });
    return refused(409, { error: categories.message, reason: categories.reason });
  }

  const eligibility = checkMeasureClaimEligibility({ categories: categories.categories, categoryId: request.categoryId, recipient });
  if (!eligibility.ok) {
    audit.warn("claim_ineligible", { measureId: fundId, reason: eligibility.reason, categoryId: request.categoryId });
    return refused(400, {
      error: eligibility.message,
      reason: eligibility.reason,
      declaredCategoryIds: eligibility.declaredCategoryIds,
      categorySource: categories.source,
    });
  }
  return { ok: true as const, recipient, period, eligibility, categories };
}
