import type { EngagementBilledSummary } from "@/lib/invoicing/receivables";
import { formatInvoiceFigure, formatInvoiceMoney } from "@/lib/invoicing/invoice-currency";
import { compareMoney } from "@/lib/money/optional-amount";

/** Legacy scalar ceilings carry no retained agreement interpretation. Assess them in contract management. */
export function EngagementNteBar({ summary, currencyCode }: { summary: EngagementBilledSummary; currencyCode?: string | null }) {
  const sourceUnavailable = summary.source && summary.source.state !== "complete";
  const money = (value: number | string) => currencyCode?.trim()
    ? formatInvoiceMoney(value, currencyCode)
    : formatInvoiceFigure(value);
  const billed = summary.billedToDate === null
    ? sourceUnavailable
      ? `Engagement invoice summary ${summary.source?.state === "pending" ? "pending schema upgrade" : "source unavailable"}. Gross billed and draft positions are unknown.`
      : `Gross billed calculation unavailable (${summary.unavailable?.billedToDate ?? "unavailable"} amount).`
    : `${money(summary.billedToDate)} gross billed before retention.`;
  const ceiling = summary.unavailable?.notToExceed
    ? "Contract limit unavailable (invalid amount)."
    : summary.notToExceed === null
      ? "No contract limit recorded."
      : `Recorded limit ${money(summary.notToExceed)}. Check the approved terms in the contract.`;
  const hasDraft = !sourceUnavailable && summary.draftedUnbilled !== null && compareMoney(summary.draftedUnbilled, 0) > 0;
  const draft = sourceUnavailable ? "" : summary.draftedUnbilled === null
    ? ` Draft calculation unavailable (${summary.unavailable?.draftedUnbilled ?? "unavailable"} amount).`
    : hasDraft
      ? ` ${money(summary.draftedUnbilled)} gross remains in draft.`
      : "";
  const hasFigures = summary.billedToDate !== null || summary.notToExceed !== null || hasDraft;
  return <p className="text-xs text-muted-foreground">
    {billed} {ceiling}{draft}{!currencyCode?.trim() && hasFigures ? " Currency unknown." : ""}
  </p>;
}
