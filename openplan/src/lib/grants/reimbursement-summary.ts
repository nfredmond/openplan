import type { BillingInvoiceRow, FundingAwardRow } from "@/lib/grants/page-helpers";
import {
  awardBalancesByAward, BILLING_INVOICE_STATUSES, requestRetentionHeld, requestPaidAmount, requestPosition,
  isClaimedInvoiceStatus, roundCurrencyAmount, summarizeBillingInvoiceRecords, type BillingInvoiceRecordLike,
} from "@/lib/invoicing/invoice-records";
import type { FundingAwardLike, FundingInvoiceLike, ProjectFundingReimbursementStatus } from "@/lib/projects/funding";
import {
  awardLeftOutReason, awardMoneyCurrency, awardsLeftOutText, countLeftOut, isRescindedAward, managedInvoiceTotals, storageMoney,
  type AwardsLeftOut,
} from "@/lib/grants/award-handoff";
import { formatCurrencyTotals, requestCurrency, requestNet, type RequestAward } from "@/lib/grants/award-currency";
import { groupByCurrency } from "@/lib/money/currency-mix";
import { DEFAULT_MONEY_CURRENCY } from "@/lib/money/format";
import { moneyCents, moneyFromCents, type ExactMoneyAmount } from "@/lib/money/optional-amount";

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
      && requestRetentionHeld(row) === 0));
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
    ? roundCurrencyAmount(sum + requestRetentionHeld(row))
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

/**
 * What is left to bill on the open awards, added only within one currency. An
 * award that cannot be assessed is counted with its reason, so it does not
 * blank the others. One award's claims above its ceiling never reduce another's.
 */
export function uninvoicedByCurrency(awards: readonly FundingAwardRow[], invoices: readonly BillingInvoiceRow[]): {
  totals: Array<{ amount: ExactMoneyAmount; currency: string }>; leftOut: AwardsLeftOut[];
} {
  const skipped: string[] = [];
  const none: string[] = [];
  const open: Array<{ currency: string; left: bigint }> = [];
  for (const award of awards) {
    const rows = invoices.filter((row) => row.funding_award_id === award.id);
    const reason = awardLeftOutReason(award);
    const currency = awardMoneyCurrency(award);
    if (reason || !currency) {
      if (reason) skipped.push(reason);
      // Nothing is left to bill on a rescinded award, which is zero, not unknown.
      if (currency && isRescindedAward(award)) none.push(currency);
      continue;
    }
    const managed = Boolean(award.current_handoff_revision_id);
    // A managed award's requests must be on its current terms. Another's must carry no terms or currency of their own.
    const claimed = managed ? managedInvoiceTotals(rows, award).grossClaimed
      : rows.some((row) => row.award_handoff_revision_id || row.currency_code) ? null
        : summarizeBillingInvoiceRecords(rows).claimedGrossAmount;
    try {
      if (claimed === null) throw new Error("unmatched");
      const closed = award.spending_status === "fully_spent";
      if (closed && !hasFinancialClosure(award, rows)) { skipped.push("closure not verified"); continue; }
      const left = closed ? BigInt(0) : moneyCents(award.awarded_amount) - moneyCents(claimed);
      open.push({ currency, left: left > BigInt(0) ? left : BigInt(0) });
    } catch { skipped.push("requests not matched to the current award terms"); }
  }
  if (open.length === 0 && none.length === awards.length) open.push(...none.slice(0, 1).map((currency) => ({ currency, left: BigInt(0) })));
  return {
    totals: groupByCurrency(open, (award) => award.currency).map(({ currency, rows }) => ({
      currency: currency!, amount: moneyFromCents(rows.reduce((sum, row) => sum + row.left, BigInt(0))),
    })),
    leftOut: countLeftOut(skipped),
  };
}

export type RequestFigure = "requested" | "outstanding" | "paid" | "unsettled" | "rejected" | "received" | "due";

function requestCounts(figure: RequestFigure, status: string): boolean {
  if (figure === "requested") return isClaimedInvoiceStatus(status);
  if (figure === "outstanding" || figure === "received" || figure === "due") return isClaimedInvoiceStatus(status) && status !== "paid";
  if (figure === "unsettled") return requestCounts("outstanding", status) || status === "draft";
  return status === figure;
}

/**
 * Net request money, added only within one currency, by the rule each row uses
 * (`requestCurrency`). `awards` holds the awards the requests are linked to; a
 * request whose award is not among them may be under its terms. A request whose
 * money cannot be added is counted with its reason and never blanks the others.
 * A rescinded award's requests stay in: they were still asked for and paid.
 */
export function requestTotals(records: readonly BillingInvoiceRecordLike[], figure: RequestFigure, awards: readonly RequestAward[]): {
  totals: Array<{ amount: ExactMoneyAmount; currency: string }>; leftOut: AwardsLeftOut[];
} {
  const awardById = new Map(awards.map((award) => [award?.id, award]));
  const skipped: string[] = [];
  const usable: Array<{ currency: string; net: bigint }> = [];
  for (const row of records) {
    const status = row.status ?? "draft";
    const known = (BILLING_INVOICE_STATUSES as readonly string[]).includes(status);
    const counted = requestCounts(figure, status);
    const leaveOut = (reason: string) => { if (counted || !known) skipped.push(reason); };
    if (!known) { leaveOut("status not recognized"); continue; }
    const currency = requestCurrency(row, row.funding_award_id ? awardById.get(row.funding_award_id) : null);
    if (!currency) { leaveOut("no award terms or currency to add it under"); continue; }
    try {
      const gross = storageMoney(row.amount!, "invoice");
      const net = requestNet(row);
      if (row.award_handoff_revision_id && moneyCents(gross) - moneyCents(storageMoney(row.retention_amount!, "invoice")) !== moneyCents(net)) throw new Error("disagree");
      const amount = row.award_handoff_revision_id ? (figure === "received" ? 0 : net)
        : figure === "paid" ? requestPaidAmount(row)
        : figure === "received" ? requestPosition(row).received
        : figure === "due" ? requestPosition(row).stillDue : net;
      usable.push({ currency, net: counted ? moneyCents(amount) : BigInt(0) });
    } catch { leaveOut("amount missing or not valid"); }
  }
  if (usable.length === 0 && skipped.length === 0) usable.push({ currency: DEFAULT_MONEY_CURRENCY, net: BigInt(0) });
  return {
    totals: groupByCurrency(usable, (row) => row.currency).map(({ currency, rows }) => ({
      currency: currency!, amount: moneyFromCents(rows.reduce((sum, row) => sum + row.net, BigInt(0))),
    })),
    leftOut: countLeftOut(skipped),
  };
}

/** "$3,000.00 and CA$500.00", or "Unassessed" when no request could be added. */
export function requestTotalsText(records: readonly BillingInvoiceRecordLike[], figure: RequestFigure, awards: readonly RequestAward[]): string {
  return formatCurrencyTotals(requestTotals(records, figure, awards).totals);
}

/** "1 request left out: amount missing or not valid." for a line that shows these figures, or nothing. */
export function requestsLeftOutText(records: readonly BillingInvoiceRecordLike[], awards: readonly RequestAward[]): string {
  return requestTotals(records, "requested", awards).leftOut.map((item) => awardsLeftOutText(item, "request")).join(" ");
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
