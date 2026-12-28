import { formatMoney, isSupportedCurrency, MONEY_DISPLAY_LOCALE } from "@/lib/money/format";
import { moneyCents } from "@/lib/money/optional-amount";

export const ENGAGEMENT_CURRENCY_DISCLOSURE = "The not-to-exceed states no currency, and invoices on this engagement may state different ones. These figures compare the numbers only, not the terms of the agreement.";

/** What stands in for a currency no record states. One wording across the page, the form and the PDF. */
export const NO_CURRENCY_STATED = "(no currency stated)";

/** An engagement's own figures state no currency, whatever the current invoice states. */
export function formatEngagementMoney(amount: number | string | null | undefined): string {
  return formatInvoiceMoney(amount, null);
}

/** Invoice previews and retained documents keep the stated currency and exact cents. */
export function formatInvoiceMoney(amount: number | string | null | undefined, currencyCode: string | null | undefined): string {
  if (amount == null) return "Not recorded";
  let cents: bigint;
  try {
    cents = moneyCents(amount);
  } catch {
    return "Amount unavailable";
  }
  const code = currencyCode?.trim();
  if (code && isSupportedCurrency(code)) {
    return formatMoney(amount, { precision: "cents", currency: code });
  }
  // A figure with no currency gets no symbol and says so. No number
  // conversion may discard aggregate cents on this fallback path.
  const magnitude = cents < BigInt(0) ? -cents : cents;
  const text = `${cents < BigInt(0) ? "-" : ""}${new Intl.NumberFormat(MONEY_DISPLAY_LOCALE).format(magnitude / BigInt(100))}.${String(magnitude % BigInt(100)).padStart(2, "0")}`;
  return `${text} ${code || NO_CURRENCY_STATED}`;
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
