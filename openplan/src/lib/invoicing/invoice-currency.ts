import { MONEY_DISPLAY_LOCALE, formatMoney, isSupportedCurrency } from "@/lib/money/format";
import { compareMoney, moneyCents, type ExactMoneyAmount } from "@/lib/money/optional-amount";
import type { EngagementBilledSummary } from "./receivables";

/** Said once beside an engagement's sums, which are written as plain figures. */
export const ENGAGEMENT_CURRENCY_DISCLOSURE = "These figures state no currency, and invoices on the contract may state different ones. They compare the numbers only, not the terms of the agreement.";

/** What stands in for a currency no record states. One wording across the page, the form and the PDF. */
export const NO_CURRENCY_STATED = "(no currency stated)";

/** Invoice previews and retained documents keep the stated currency and exact cents. */
export function formatInvoiceMoney(amount: number | string | null | undefined, currencyCode: string | null | undefined): string {
  if (amount == null) return "Not recorded";
  const code = currencyCode?.trim();
  if (!code || !isSupportedCurrency(code)) {
    return formatInvoiceFigure(amount, code || NO_CURRENCY_STATED);
  }
  try {
    moneyCents(amount);
    return formatMoney(amount, { precision: "cents", currency: code });
  } catch {
    return "Amount unavailable";
  }
}

/** Exact hundredths for figures with a shared currency note or an unfamiliar unit. */
export function formatInvoiceFigure(amount: string | number, label = ""): string {
  let cents: bigint;
  try {
    cents = moneyCents(amount);
  } catch {
    return "Amount unavailable";
  }
  const magnitude = cents < BigInt(0) ? -cents : cents;
  const text = `${cents < BigInt(0) ? "-" : ""}${(magnitude / BigInt(100)).toLocaleString(MONEY_DISPLAY_LOCALE)}.${String(magnitude % BigInt(100)).padStart(2, "0")}`;
  return label ? `${text} ${label}` : text;
}

/**
 * One side of an engagement's subtotals by currency, as a short list. Each
 * subtotal keeps its own currency and is never added to the next. Empty when
 * that side holds no money.
 */
export function formatCurrencySubtotals(
  byCurrency: NonNullable<EngagementBilledSummary["byCurrency"]>,
  side: "billedToDate" | "draftedUnbilled"
): string {
  const parts = byCurrency.flatMap((entry) => {
    const amount = entry[side];
    if (amount === null) return [`an unavailable amount in ${entry.currency ?? "no stated currency"}`];
    return compareMoney(amount, 0) > 0 ? [formatInvoiceMoney(amount, entry.currency)] : [];
  });
  return joinAmounts(parts);
}

function joinAmounts(parts: string[]): string {
  return parts.length <= 2 ? parts.join(" and ") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

/** One client invoice amount for each currency, never added together: "CA$500.00, $20.00 and 6.00 (no currency stated)". */
export function formatInvoiceTotals(totals: ReadonlyArray<{ amount: ExactMoneyAmount; currency: string | null }>): string {
  return joinAmounts(totals.map(({ amount, currency }) => formatInvoiceMoney(amount, currency)));
}
