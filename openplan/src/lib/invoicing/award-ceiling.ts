import {
  isClaimedInvoiceStatus,
  isOrdinaryUsdRequest,
  parseCurrencyAmount,
  roundCurrencyAmount,
} from "@/lib/invoicing/invoice-records";
import { isOrdinaryUsdAward, type ComparableAward, type ManagedInvoice } from "@/lib/grants/award-handoff";

/**
 * Whether counting one more request as claimed would take an award's claims
 * above its recorded ceiling (KI-2026-11-16-131).
 *
 * Claimed means the drawdown ledger's own statuses (`CLAIMED_INVOICE_STATUSES`)
 * and gross amounts, so the refusal and the worksheet's "Claimed to date
 * (gross)" use one definition. `otherInvoices` is the award's complete
 * invoice set; the request being moved is passed separately and left out of
 * that set by id, so a request already counted is never counted twice.
 *
 * An award with no ceiling entered (0 or empty, which the column cannot tell
 * apart) has nothing to exceed, and answers null. An incomparable claim
 * needs review before it can count, even if someone supplies a note.
 */
export type AwardCeilingCheck = {
  ceiling: number;
  claimedBefore: number;
  claimedAfter: number;
  excess: number;
};

/** Figures shown before recording an exception. The write must still match them. */
export type AwardCeilingReview = {
  requestId: string;
  awardId: string;
  gross: number;
  ceiling: number;
  claimedAfter: number;
};

function grossAmount(value: number | string | null | undefined): number {
  return roundCurrencyAmount(Math.max(0, parseCurrencyAmount(value)));
}

export function checkClaimAgainstAwardCeiling({
  award,
  invoice,
  otherInvoices,
}: {
  award: ComparableAward;
  invoice: ManagedInvoice & { id: string };
  otherInvoices: ManagedInvoice[];
}): AwardCeilingCheck | "incompatible" | null {
  const ceiling = roundCurrencyAmount(parseCurrencyAmount(award.awarded_amount));
  if (!(ceiling > 0)) return null;
  const claims = otherInvoices.filter(row => row.id !== invoice.id && isClaimedInvoiceStatus(row.status ?? ""));
  if (!isOrdinaryUsdAward(award) || !isOrdinaryUsdRequest(invoice) || !claims.every(isOrdinaryUsdRequest)) {
    return "incompatible";
  }
  const claimedBefore = claims.reduce((sum, row) => roundCurrencyAmount(sum + grossAmount(row.amount)), 0);
  const claimedAfter = roundCurrencyAmount(claimedBefore + grossAmount(invoice.amount));
  if (claimedAfter <= ceiling) return null;
  return { ceiling, claimedBefore, claimedAfter, excess: roundCurrencyAmount(claimedAfter - ceiling) };
}
