import type { EngagementBilledSummary } from "@/lib/invoicing/receivables";
import { formatCurrencySubtotals, formatInvoiceFigure, formatInvoiceMoney, NO_CURRENCY_STATED } from "@/lib/invoicing/invoice-currency";
import { compareMoney } from "@/lib/money/optional-amount";

/**
 * What an engagement has billed against its not-to-exceed, in the form's own
 * words.
 *
 * `summary.currencies` says which currencies the counted invoices state. The
 * billed and draft figures are sums of those invoices, so with one currency
 * they are written the way the invoice rows are, and with more than one there
 * is no sum: each currency gets its own subtotal (`currencyMix`).
 * The not-to-exceed is a figure the engagement record holds with no currency,
 * and no invoice can give it one: it gets no symbol, and the sentence sends
 * the reader to the agreement. A missing currency is said once.
 */
export function EngagementNteBar({ summary }: { summary: EngagementBilledSummary }) {
  const sourceUnavailable = summary.source && summary.source.state !== "complete";
  const currency = summary.currencies?.currency ?? undefined;
  const money = (value: number | string) => currency ? formatInvoiceMoney(value, currency) : formatInvoiceFigure(value);
  const ceiling = summary.unavailable?.notToExceed
    ? "The not-to-exceed on record is not a valid amount."
    : summary.notToExceed === null
      ? "No not-to-exceed recorded."
      : `Not-to-exceed ${formatInvoiceFigure(summary.notToExceed, currency || summary.byCurrency ? NO_CURRENCY_STATED : "")}. Check it against the agreement in contract management.`;
  if (summary.byCurrency) {
    const billed = formatCurrencySubtotals(summary.byCurrency, "billedToDate");
    const draft = formatCurrencySubtotals(summary.byCurrency, "draftedUnbilled");
    return <p className="text-xs text-muted-foreground">
      {billed ? `${billed} gross billed before retention.` : "Nothing billed yet."}{draft ? ` ${draft} gross remains in draft.` : ""} Different currencies are not added. {ceiling}
    </p>;
  }
  if (summary.currencies && !summary.currencies.addable) {
    return <p className="text-xs text-muted-foreground">An invoice has no verified currency. Billed and draft totals are unavailable. {ceiling}</p>;
  }
  const billed = summary.billedToDate === null
    ? sourceUnavailable
      ? `Engagement invoice summary ${summary.source?.state === "pending" ? "pending schema upgrade" : "source unavailable"}. Gross billed and draft positions are unknown.`
      : `Gross billed calculation unavailable (${summary.unavailable?.billedToDate ?? "unavailable"} amount).`
    : `${money(summary.billedToDate)} gross billed before retention.`;
  const hasDraft = !sourceUnavailable && summary.draftedUnbilled !== null && compareMoney(summary.draftedUnbilled, 0) > 0;
  const draft = sourceUnavailable ? "" : summary.draftedUnbilled === null
    ? ` Draft calculation unavailable (${summary.unavailable?.draftedUnbilled ?? "unavailable"} amount).`
    : hasDraft
      ? ` ${money(summary.draftedUnbilled)} gross remains in draft.`
      : "";
  const hasFigures = summary.billedToDate !== null || summary.notToExceed !== null || hasDraft;
  return <p className="text-xs text-muted-foreground">
    {billed} {ceiling}{draft}{!currency && hasFigures ? " No currency stated." : ""}
  </p>;
}
