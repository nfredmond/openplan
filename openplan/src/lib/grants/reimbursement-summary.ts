import type { BillingInvoiceRow, FundingAwardRow } from "@/lib/grants/page-helpers";
import {
  awardBalancesByAward, computeInvoiceRetentionWithheld, roundCurrencyAmount, summarizeBillingInvoiceRecords,
} from "@/lib/invoicing/invoice-records";
import type { FundingAwardLike, FundingInvoiceLike, ProjectFundingReimbursementStatus } from "@/lib/projects/funding";
import { moneyCents } from "@/lib/money/optional-amount";

export type AwardClosureFacts = {
  spending_status?: string | null;
  closure_basis?: string | null;
  closure_released_amount?: number | string | null;
  closed_at?: string | null;
  reopened_at?: string | null;
};

/** An award may have a closure label from an import without financial reconciliation. */
function hasFinancialClosure(award: FundingAwardLike, invoices: FundingInvoiceLike[]) {
  const closedAt = Date.parse(award.closed_at ?? "");
  const reopenedAt = award.reopened_at == null ? null : Date.parse(award.reopened_at);
  return ["earned_coverage", "reconciled_with_balance"].includes(award.closure_basis ?? "")
    && Number.isFinite(closedAt)
    && (reopenedAt === null || (Number.isFinite(reopenedAt) && reopenedAt < closedAt))
    && invoices.every((row) => row.status === "rejected" || (row.status === "paid"
      && computeInvoiceRetentionWithheld(row.amount, row.retention_amount, row.retention_percent) === 0));
}

function cents(value: number | string | null | undefined) {
  try {
    const result = moneyCents(value);
    return result >= BigInt(0) && result <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(result) : null;
  } catch {
    return null;
  }
}

/**
 * Use the gross claim against its own ceiling. A paid request contributes the
 * net payment and any retention separately. A closed award contributes no new
 * billing authority, even when its release left the ceiling partly unused.
 */
export function summarizeAwardBalances(awards: FundingAwardLike[], invoices: FundingInvoiceLike[]) {
  if (awards.some((award) => award.latest_handoff_revision_id || award.current_handoff_revision_id)
      || invoices.some((row) => row.award_handoff_revision_id)) return null;

  // Some single-award calculations already receive scoped rows with no keys
  // on either side. Never infer a link to a named award or across several.
  const singleScoped = awards.length === 1 && awards[0].id === undefined;
  const byId = new Map<string, FundingInvoiceLike[]>();
  const keyed = [];
  for (const [index, award] of awards.entries()) {
    const id = award.id ?? (invoices.length === 0 || singleScoped ? String(index) : null);
    if (!id || byId.has(id) || cents(award.awarded_amount) === null) return null;
    keyed.push({ ...award, id });
    byId.set(id, []);
  }
  const linked = [];
  for (const row of invoices) {
    if (row.funding_award_id === null) continue;
    const id = row.funding_award_id ?? (singleScoped ? keyed[0].id : undefined);
    const group = id ? byId.get(id) : null;
    if (!group || !id || (singleScoped && row.funding_award_id !== undefined) || cents(row.amount) === null) return null;
    group.push(row);
    linked.push({ ...row, funding_award_id: id });
  }
  const open = keyed.filter((award) => award.spending_status !== "fully_spent");
  const closed = keyed.filter((award) => award.spending_status === "fully_spent");
  const closureUnassessed = closed.some((award) => !hasFinancialClosure(award, byId.get(award.id)!));
  const releases = closed.filter((award) => award.closure_basis === "reconciled_with_balance");
  let releasedCents: number | null = 0;
  for (const award of releases) {
    const value = cents(award.closure_released_amount);
    if (!value || !Number.isSafeInteger(releasedCents + value)) {
      releasedCents = null;
      break;
    }
    releasedCents += value;
  }
  const openInvoices = open.flatMap((award) => byId.get(award.id)!);
  const totals = summarizeBillingInvoiceRecords(linked);
  const openTotals = summarizeBillingInvoiceRecords(openInvoices);
  const balances = awardBalancesByAward(open, linked);
  const all = closed.length ? awardBalancesByAward(keyed, linked) : balances;
  let coveredPaid = 0;
  for (const award of keyed) {
    const paid = summarizeBillingInvoiceRecords(byId.get(award.id)!).paidNetAmount;
    coveredPaid = roundCurrencyAmount(coveredPaid + Math.min(Number(award.awarded_amount), paid));
  }
  const retentionHeld = linked.reduce((sum, row) => row.status === "paid"
    ? roundCurrencyAmount(sum + computeInvoiceRetentionWithheld(row.amount, row.retention_amount, row.retention_percent))
    : sum, 0);
  return {
    totals, openTotals, coveredPaid, retentionHeld,
    grossClaimedAmount: totals.claimedGrossAmount,
    overClaimedAmount: all.overClaimedAmount,
    coveredGross: roundCurrencyAmount(totals.claimedGrossAmount - all.overClaimedAmount),
    uninvoicedAwardAmount: closureUnassessed ? Number.NaN : balances.uninvoicedAmount,
    hasClosedAwards: closed.length > 0, closureUnassessed,
    financiallyClosed: closed.length > 0 && !closureUnassessed && open.length === 0,
    releasedAmount: closureUnassessed || releasedCents === null ? null : releasedCents / 100,
    hasReleasedBalance: releases.length > 0,
    openAwardIds: open.map((award) => award.id),
  };
}

type ReimbursementSummary = {
  reimbursementStatus: ProjectFundingReimbursementStatus;
  reimbursementLabel: string;
  reimbursementReason: string;
  uninvoicedAwardAmount: number;
  outstandingReimbursementAmount: number;
};

/** Preserve the page's read refusal and keep the composer scoped to open awards. */
export function summarizeGrantsReimbursement({
  awards, linkedInvoices, summary,
}: {
  awards: FundingAwardRow[];
  linkedInvoices: BillingInvoiceRow[];
  summary: ReimbursementSummary;
}) {
  const balances = Number.isFinite(summary.outstandingReimbursementAmount)
    ? summarizeAwardBalances(awards, linkedInvoices) : null;
  return {
    ...summary,
    hasClosedAwards: awards.some((award) => award.spending_status === "fully_spent"),
    financiallyClosed: balances?.financiallyClosed ?? false,
    closureUnassessed: balances?.closureUnassessed ?? false,
    hasReleasedBalance: balances?.hasReleasedBalance ?? false,
    releasedAmount: balances?.releasedAmount ?? null,
    retentionHeld: balances?.retentionHeld ?? null,
    overClaimedAmount: balances?.overClaimedAmount ?? null,
    uninvoicedAwardAmount: balances?.uninvoicedAwardAmount ?? Number.NaN,
    openAwardIds: awards.filter((award) => award.spending_status !== "fully_spent").map((award) => award.id),
  };
}
