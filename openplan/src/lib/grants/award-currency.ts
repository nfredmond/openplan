import { comparableFundingText, comparableFundingTotals, releasedAtCloseoutAside, type ComparableFunding, storageMoney, type ComparableAward, type ManagedInvoice } from "@/lib/grants/award-handoff";
import { computeInvoiceRetentionWithheld, computeNetInvoiceAmount, type BillingInvoiceRecordLike } from "@/lib/invoicing/invoice-records";
import { moneyCents, moneyFromCents, type ExactMoneyAmount } from "@/lib/money/optional-amount";
import { DEFAULT_MONEY_CURRENCY, formatMoney, isSupportedCurrency } from "@/lib/money/format";

/**
 * A grant or award amount to the cent, or "Unassessed" when none is recorded.
 *
 * Kept apart from `page-helpers.ts` so a browser component that prints an
 * amount does not also download the Grants page's queue and evidence helpers.
 */
export function formatCurrency(value: number | string | null | undefined) {
  if (value === null || value === undefined || value === "" || !Number.isFinite(Number(value))) return "Unassessed";
  return formatMoney(value, { precision: "cents", absent: "Unassessed" });
}

/** One amount for each currency, never added together: "$3,497,000.00 and CA$500.00". */
export function formatCurrencyTotals(totals: ReadonlyArray<{ amount: ExactMoneyAmount; currency: string }>, precision: "auto" | "cents" = "cents"): string {
  return totals.map(({ amount, currency }) => formatMoney(amount, { precision, currency })).join(" and ") || "Unassessed";
}

/** The limit may include amendments. Add back only releases in the same currency. */
export function awardLimitsBeforeReleaseText(committed: ExactMoneyAmount, released: ExactMoneyAmount, currency = DEFAULT_MONEY_CURRENCY) {
  try {
    const amount = moneyFromCents(moneyCents(committed) + moneyCents(released));
    return `${formatMoney(amount, { currency, precision: "auto" })} in recorded award limits before releases`;
  } catch {
    return "Award limits before releases unavailable";
  }
}

/** Plan and project comparisons use the amounts saved on each side, including old snapshots without releases. */
export function comparableFundingChanges(saved: ComparableFunding, live: ComparableFunding): string[] {
  const changes: string[] = [];
  for (const field of ["ceiling", "match"] as const) {
    if (comparableFundingText(saved, field) === comparableFundingText(live, field)) continue;
    const from = formatCurrencyTotals(comparableFundingTotals(saved, field), "auto");
    const to = formatCurrencyTotals(comparableFundingTotals(live, field), "auto");
    const release = field === "ceiling" ? releasedAtCloseoutAside(live) : "";
    const label = field === "match" ? "Recorded match" : release || saved.released?.length ? "Committed" : "Recorded award ceilings";
    changes.push((from === to ? `${label} changed in scope` : `${label}: ${from} to ${to}`) + release + ".");
  }
  return changes;
}

/**
 * What screens and plans say about award amounts. Keeps separate currencies and
 * every exclusion. A snapshot saved earlier holds reasons with no closing period.
 * Drafting facts use `comparableFundingDisclosure`, whose words are hashed.
 */
export function planAwardAmounts(facts: ComparableFunding): string {
  const awards = comparableFundingTotals(facts, "ceiling");
  const match = comparableFundingTotals(facts, "match");
  const amounts = [
    awards.length ? `${formatCurrencyTotals(awards, "auto")} ${facts.released?.length ? "committed" : "awarded"}` : "Award amount not assessed",
    match.length ? `${formatCurrencyTotals(match, "auto")} match` : "match not assessed",
  ];
  for (const { currency, amount } of facts.released ?? []) {
    const net = awards.find(total => total.currency === currency);
    if (net) amounts.push(awardLimitsBeforeReleaseText(net.amount, amount, currency));
  }
  return [`${amounts.join(", ")}.`, ...facts.reasons.map((reason) => reason.replace(/\.?$/, ".")), "The funding gap has not been assessed."].join(" ");
}

export type RequestAward = Pick<ComparableAward, "id" | "latest_handoff_revision_id" | "current_handoff_revision_id"> | null | undefined;

/**
 * The currency one reimbursement request is shown in, or null when it is not
 * known. An ordinary request is in the register's dollars. One under award terms
 * needs its own terms and currency, and a linked award that could not be read
 * may have terms.
 */
export function requestCurrency(request: ManagedInvoice, award: RequestAward): string | null {
  const managed = Boolean(request.award_handoff_revision_id || request.handoff_applicable_revision_id || request.currency_code
    || award?.latest_handoff_revision_id || award?.current_handoff_revision_id);
  if (!managed) return request.funding_award_id && !award ? null : DEFAULT_MONEY_CURRENCY;
  return request.award_handoff_revision_id && isSupportedCurrency(request.currency_code) ? request.currency_code! : null;
}

export const REQUEST_AMOUNT_NOT_KNOWN = "Amount not known: award terms or currency missing";
/**
 * What a request asks to be paid, for its row and for every total. An ordinary
 * request's is worked out from its gross and retention, because the stored
 * column can still hold its default of 0. One under award terms keeps the net
 * recorded with those terms. Throws when an amount is missing or not valid.
 */
export function requestNet(request: BillingInvoiceRecordLike): ExactMoneyAmount {
  if (request.award_handoff_revision_id) return storageMoney(request.net_amount!, "invoice");
  return computeNetInvoiceAmount(storageMoney(request.amount!, "invoice"), request.retention_amount, request.retention_percent);
}

/** What is held back from a request, by the same rule as `requestNet`, so gross less this is the net beside it. */
export function requestRetention(request: BillingInvoiceRecordLike): ExactMoneyAmount {
  return request.award_handoff_revision_id ? request.retention_amount ?? 0
    : computeInvoiceRetentionWithheld(request.amount, request.retention_amount, request.retention_percent);
}

/** A request's amount in its own currency for a list row, its net unless `value` is given, or null when its currency is not known. */
export function requestAmount(request: BillingInvoiceRecordLike, award: RequestAward, value?: ExactMoneyAmount | null): string | null {
  const currency = requestCurrency(request, award);
  if (!currency) return null;
  let amount = value;
  if (amount === undefined) try { amount = requestNet(request); } catch { amount = null; }
  return formatMoney(amount, { precision: "cents", currency });
}
