import type { BillingInvoiceRow, FundingAwardRow } from "@/lib/grants/page-helpers";
import { awardBalancesByAward, computeInvoiceRetentionWithheld } from "@/lib/invoicing/invoice-records";
import { buildProjectFundingStackSummary, type ProjectFundingReimbursementStatus } from "@/lib/projects/funding";
import { moneyCents } from "@/lib/money/optional-amount";

type ReimbursementSummary = {
  reimbursementStatus: ProjectFundingReimbursementStatus;
  reimbursementLabel: string;
  reimbursementReason: string;
  uninvoicedAwardAmount: number;
  outstandingReimbursementAmount: number;
};

/** Interpret closure evidence without turning an imported status into a financial finding. */
export function summarizeGrantsReimbursement({
  awards, linkedInvoices, summary,
}: {
  awards: FundingAwardRow[];
  linkedInvoices: BillingInvoiceRow[];
  summary: ReimbursementSummary;
}) {
  const closedAwards = awards.filter((award) => award.spending_status === "fully_spent");
  const openAwards = awards.filter((award) => award.spending_status !== "fully_spent");
  const hasClosedAwards = closedAwards.length > 0;
  const unchanged = {
    ...summary, hasClosedAwards, financiallyClosed: false, closureUnassessed: false,
    releasedAmount: null as number | null, hasReleasedBalance: false,
    openAwardIds: openAwards.map((award) => award.id),
  };
  // A legacy project total cannot compare version-bound currencies or invoice applicability.
  if (!hasClosedAwards || awards.some((award) => award.latest_handoff_revision_id || award.current_handoff_revision_id)
    || linkedInvoices.some((invoice) => invoice.award_handoff_revision_id)
    || !Number.isFinite(summary.outstandingReimbursementAmount)) return unchanged;

  const closureUnassessed = closedAwards.some((award) => {
    const closedAt = Date.parse(award.closed_at ?? "");
    const reopenedAt = award.reopened_at == null ? null : Date.parse(award.reopened_at);
    const invoices = linkedInvoices.filter((invoice) => invoice.funding_award_id === award.id);
    return !["earned_coverage", "reconciled_with_balance"].includes(award.closure_basis ?? "")
      || !Number.isFinite(closedAt)
      || (reopenedAt !== null && (!Number.isFinite(reopenedAt) || reopenedAt >= closedAt))
      || invoices.some((invoice) => !["paid", "rejected"].includes(invoice.status)
        || (invoice.status === "paid" && computeInvoiceRetentionWithheld(invoice.amount, invoice.retention_amount, invoice.retention_percent) > 0));
  });
  const releasedAwards = closedAwards.filter((award) => award.closure_basis === "reconciled_with_balance");
  let releasedCents: bigint | null = BigInt(0);
  for (const award of releasedAwards) {
    try {
      const cents = moneyCents(award.closure_released_amount);
      if (cents <= BigInt(0)) throw new Error("The recorded release must be positive.");
      releasedCents += cents;
    } catch { releasedCents = null; break; }
  }
  const openInvoices = linkedInvoices.filter((invoice) => openAwards.some((award) => award.id === invoice.funding_award_id));
  const openSummary = buildProjectFundingStackSummary(null, openAwards, [], openInvoices);
  const financiallyClosed = !closureUnassessed && openAwards.length === 0;
  return {
    ...unchanged,
    reimbursementStatus: openAwards.length ? openSummary.reimbursementStatus : "unknown" as const,
    reimbursementLabel: financiallyClosed ? "Financially closed"
      : openAwards.length ? openSummary.reimbursementLabel : "Closure needs verification",
    reimbursementReason: financiallyClosed
      ? "All awards have a recorded financial close-out. Released balances are excluded from Uninvoiced. Paid amounts remain separate from released amounts."
      : openAwards.length
        ? `Open awards: ${openSummary.reimbursementReason} ${closureUnassessed ? "Other awards have unverified closure evidence. Their remaining availability is unassessed." : "Closed awards are excluded from reimbursement follow-up and Uninvoiced."}`
        : "The awards are marked closed, but financial closure is not established by the loaded evidence. Review the closure records. Remaining availability is unassessed.",
    uninvoicedAwardAmount: closureUnassessed ? Number.NaN : awardBalancesByAward(openAwards, openInvoices).uninvoicedAmount,
    financiallyClosed, closureUnassessed,
    releasedAmount: closureUnassessed || releasedCents === null || releasedCents > BigInt(Number.MAX_SAFE_INTEGER)
      ? null : Number(releasedCents) / 100,
    hasReleasedBalance: releasedAwards.length > 0,
  };
}
