import type { EngagementBilledSummary } from "@/lib/invoicing/receivables";
import { formatEngagementMoney, formatInvoiceMoney } from "@/lib/invoicing/invoice-currency";
import { formatMoney, isSupportedCurrency } from "@/lib/money/format";
import { compareMoney, type ExactMoneyAmount } from "@/lib/money/optional-amount";

/**
 * What an engagement has billed against its not-to-exceed, in the form's own
 * words.
 *
 * `currencyCode` is the one currency every counted invoice of the engagement
 * states (`sharedInvoiceCurrency`), or null. The billed and draft figures are
 * sums of those invoices, so they are written as money in that currency, with
 * stored hundredths kept. The not-to-exceed is a figure the engagement record
 * holds with no currency, and no invoice can give it one: it keeps its plain
 * digits and the sentence sends the reader to the agreement.
 */
export function EngagementNteBar({ summary, currencyCode }: { summary: EngagementBilledSummary; currencyCode?: string | null }) {
  const invoiced = (amount: ExactMoneyAmount) =>
    isSupportedCurrency(currencyCode)
      ? formatMoney(amount, { precision: "hundredths", currency: currencyCode })
      : formatInvoiceMoney(amount, currencyCode);
  const sourceUnavailable = summary.source && summary.source.state !== "complete";
  const billed = summary.billedToDate === null
    ? sourceUnavailable
      ? `Engagement invoice summary ${summary.source?.state === "pending" ? "pending schema upgrade" : "source unavailable"}. Gross billed and draft positions are unknown.`
      : `Gross billed calculation unavailable (${summary.unavailable?.billedToDate ?? "unavailable"} amount).`
    : `${invoiced(summary.billedToDate)} gross billed before retention.`;
  const ceiling = summary.unavailable?.notToExceed
    ? "The not-to-exceed on record is not a valid amount."
    : summary.notToExceed === null
      ? "No not-to-exceed recorded."
      : `Not-to-exceed ${formatEngagementMoney(summary.notToExceed)}. Check it against the agreement in contract management.`;
  const draft = sourceUnavailable ? "" : summary.draftedUnbilled === null
    ? ` Draft calculation unavailable (${summary.unavailable?.draftedUnbilled ?? "unavailable"} amount).`
    : compareMoney(summary.draftedUnbilled, 0) > 0
      ? ` ${invoiced(summary.draftedUnbilled)} gross remains in draft.`
      : "";
  return <p className="text-xs text-muted-foreground">{billed} {ceiling}{draft}</p>;
}
