import type { EngagementBilledSummary } from "@/lib/invoicing/receivables";
import { formatInvoiceFigure, formatInvoiceMoney, NO_CURRENCY_STATED } from "@/lib/invoicing/invoice-currency";
import { compareMoney } from "@/lib/money/optional-amount";

/**
 * What an engagement has billed against its not-to-exceed, in the form's own
 * words.
 *
 * `currencyCode` is the one currency every counted invoice of the engagement
 * states (`sharedInvoiceCurrency`), or null. The billed and draft figures are
 * sums of those invoices, so they are written the way the invoice rows are.
 * The not-to-exceed is a figure the engagement record holds with no currency,
 * and no invoice can give it one: it gets no symbol, and the sentence sends
 * the reader to the agreement. A missing currency is said once.
 */
export function EngagementNteBar({ summary, currencyCode }: { summary: EngagementBilledSummary; currencyCode?: string | null }) {
  const sourceUnavailable = summary.source && summary.source.state !== "complete";
  const currency = currencyCode?.trim();
  const money = (value: number | string) => currency ? formatInvoiceMoney(value, currency) : formatInvoiceFigure(value);
  const billed = summary.billedToDate === null
    ? sourceUnavailable
      ? `Engagement invoice summary ${summary.source?.state === "pending" ? "pending schema upgrade" : "source unavailable"}. Gross billed and draft positions are unknown.`
      : `Gross billed calculation unavailable (${summary.unavailable?.billedToDate ?? "unavailable"} amount).`
    : `${money(summary.billedToDate)} gross billed before retention.`;
  const ceiling = summary.unavailable?.notToExceed
    ? "The not-to-exceed on record is not a valid amount."
    : summary.notToExceed === null
      ? "No not-to-exceed recorded."
      : `Not-to-exceed ${formatInvoiceFigure(summary.notToExceed, currency && NO_CURRENCY_STATED)}. Check it against the agreement in contract management.`;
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
