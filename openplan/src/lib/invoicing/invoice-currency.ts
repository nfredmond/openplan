import { MONEY_DISPLAY_LOCALE, formatMoney, isSupportedCurrency } from "@/lib/money/format";
import { moneyCents } from "@/lib/money/optional-amount";

/** Said once beside an engagement's sums, which are written as plain figures. */
export const ENGAGEMENT_CURRENCY_DISCLOSURE = "These figures state no currency, and invoices on the engagement may state different ones. They compare the numbers only, not the terms of the agreement.";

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
 * The one currency an engagement's invoices state, or null.
 *
 * An engagement's not-to-exceed states no currency of its own. Its billed and
 * draft figures are sums across invoices, so they are money in a currency only
 * when every invoice counted states the same known code. Void invoices are not
 * counted, as in the sums. `complete` is false when the invoice list was cut
 * off, because an invoice not read could state another currency.
 */
export function sharedInvoiceCurrency(
  invoices: ReadonlyArray<{ engagement_id?: string | null; status?: string | null; currency_code?: string | null }>,
  engagementId: string,
  complete: boolean
): string | null {
  if (!complete) return null;
  let shared: string | null = null;
  for (const invoice of invoices) {
    if (invoice.engagement_id !== engagementId || invoice.status === "void") continue;
    const code = invoice.currency_code?.trim().toUpperCase();
    if (!code || !isSupportedCurrency(code)) return null;
    if (shared !== null && shared !== code) return null;
    shared = code;
  }
  return shared;
}
