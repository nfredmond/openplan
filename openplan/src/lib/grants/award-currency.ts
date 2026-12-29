import type { ExactMoneyAmount } from "@/lib/money/optional-amount";
import { formatMoney } from "@/lib/money/format";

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
