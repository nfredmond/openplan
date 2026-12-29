import { formatMoney } from "@/lib/money/format";
import { formatInvoiceFigure, formatInvoiceMoney } from "@/lib/invoicing/invoice-currency";

/**
 * A contract amount in its own currency. Agreements and invoices keep hundredths for every currency.
 * With no agreement yet there is no currency to show, so the figure stands alone. An invoice that
 * states none says so ("unassessed" is how a position marks it).
 */
export function contractMoney(amount: string | null | undefined, currency: string | null | undefined, absent = "Not known yet"): string {
  if (amount == null) return absent;
  if (!currency) return formatInvoiceFigure(amount);
  if (/^[A-Z]{3}$/.test(currency)) return formatMoney(amount, { precision: "hundredths", currency });
  return formatInvoiceMoney(amount, currency === "unassessed" ? null : currency);
}
