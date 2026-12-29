import type { ComparableAward, ManagedInvoice } from "@/lib/grants/award-handoff";
import type { ExactMoneyAmount } from "@/lib/money/optional-amount";
import { DEFAULT_MONEY_CURRENCY, formatMoney, isSupportedCurrency } from "@/lib/money/format";

/**
 * A grant or award amount to the cent, or "Unassessed" when none is recorded.
 *
 * Kept apart from `page-helpers.ts` so a browser component that prints an
 * amount does not also download the Grants page's queue and evidence helpers.
 */
export function formatCurrency(value: number | string | null | undefined) {
  if (value === null || value === undefined || value === "" || !Number.isFinite(Number(value))) return "Unassessed";
  return formatMoney(value, { precision: "cents", absent: "Unassessed" });
}

/** One amount for each currency, never added together: "$3,497,000.00 and CA$500.00". */
export function formatCurrencyTotals(totals: ReadonlyArray<{ amount: ExactMoneyAmount; currency: string }>): string {
  return totals.map(({ amount, currency }) => formatMoney(amount, { precision: "cents", currency })).join(" and ") || "Unassessed";
}

export type RequestAward = Pick<ComparableAward, "id" | "latest_handoff_revision_id" | "current_handoff_revision_id"> | null | undefined;

/**
 * The currency one reimbursement request is shown in, or null when it is not
 * known. An ordinary request is in the register's dollars. One under award terms
 * needs its own terms and currency, and a linked award that could not be read
 * may have terms.
 */
export function requestCurrency(request: ManagedInvoice, award: RequestAward): string | null {
  const managed = Boolean(request.award_handoff_revision_id || request.handoff_applicable_revision_id || request.currency_code
    || award?.latest_handoff_revision_id || award?.current_handoff_revision_id);
  if (!managed) return request.funding_award_id && !award ? null : DEFAULT_MONEY_CURRENCY;
  return request.award_handoff_revision_id && isSupportedCurrency(request.currency_code) ? request.currency_code! : null;
}

export const REQUEST_AMOUNT_NOT_KNOWN = "Amount not known: award terms or currency missing";
/** A request's amount in its own currency for a list row, or null when its currency is not known. */
export function requestAmount(request: ManagedInvoice, award: RequestAward, value: ExactMoneyAmount | null | undefined = request.net_amount): string | null {
  const currency = requestCurrency(request, award);
  return currency && formatMoney(value, { precision: "cents", currency });
}
