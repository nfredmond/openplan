import { MONEY_DISPLAY_LOCALE, formatMoney, isSupportedCurrency } from "@/lib/money/format";
import { moneyCents } from "@/lib/money/optional-amount";

export const ENGAGEMENT_CURRENCY_DISCLOSURE = "These contract figures have no recorded currency, and invoices may use different currencies. Amounts are compared as numbers only. Check the approved terms in the contract.";

/** Legacy engagement context has no assessed currency, regardless of the current invoice. */
export function formatEngagementMoney(amount: number | string | null | undefined): string {
  return formatInvoiceMoney(amount, null);
}

/** Invoice previews and retained documents keep the stated currency and exact cents. */
export function formatInvoiceMoney(amount: number | string | null | undefined, currencyCode: string | null | undefined): string {
  if (amount == null) return "Not recorded";
  const code = currencyCode?.trim();
  if (!code || !isSupportedCurrency(code)) {
    return formatInvoiceFigure(amount, code || "(currency unknown)");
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
