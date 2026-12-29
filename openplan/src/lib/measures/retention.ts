import { amountToCents, centsToAmount } from "./allocation";
import type { MeasureFundPeriodRecord } from "./fund";

export type RetentionPayment = {
  id: string;
  claim_id: string;
  day: string;
  amount: string;
  corrects: string | null;
  withdrawn: boolean;
  reference?: string | null;
  note?: string | null;
  reason?: string | null;
  recorded_at?: string;
};

export type PaymentHistory = (RetentionPayment & { current: boolean; year: string })[];

function paymentYear(day: string, periods: readonly MeasureFundPeriodRecord[] | null) {
  if (!periods) return "Reporting periods unavailable";
  const matches = periods.filter(p => p.period_start && p.period_end && p.period_start <= day && day <= p.period_end);
  if (!matches.length) return "Outside recorded periods";
  const years = new Set(matches.map(p => p.fiscal_year_label));
  return years.size === 1 && matches[0].fiscal_year_label ? matches[0].fiscal_year_label : "Fiscal year unclear";
}

export function paymentHistories(rows: RetentionPayment[], periods: readonly MeasureFundPeriodRecord[] | null) {
  const histories = new Map<string, PaymentHistory>();
  const corrected = new Set(rows.map(row => row.corrects));
  for (const row of rows) {
    const history = histories.get(row.claim_id) ?? [];
    history.push({ ...row, current: !row.withdrawn && !corrected.has(row.id), year: paymentYear(row.day, periods) });
    histories.set(row.claim_id, history);
  }
  for (const history of histories.values()) {
    history.sort((a, b) => (a.recorded_at ?? a.day).localeCompare(b.recorded_at ?? b.day));
  }
  return histories;
}

type RetainedClaim = { retentionWithheld: number; payments: PaymentHistory | null };

// The original net belongs to the claim. Only current payments reduce the remaining hold.
// Null means the payments could not be read. A null hold means a claim's payments exceed what it withheld.
export function retentionBalance(claims: RetainedClaim[]) {
  let withheld = BigInt(0);
  let paid = BigInt(0);
  let exceeded = false;
  for (const claim of claims) {
    if (!claim.payments) return null;
    const initial = amountToCents(claim.retentionWithheld);
    if (initial === null) return null;
    let released = BigInt(0);
    for (const payment of claim.payments) {
      if (!payment.current) continue;
      const cents = amountToCents(payment.amount);
      if (!cents || !payment.day) return null;
      released += cents;
    }
    exceeded ||= released > initial;
    withheld += initial;
    paid += released;
  }
  if (withheld > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return { withheld: centsToAmount(withheld), paid: centsToAmount(paid), held: exceeded ? null : centsToAmount(withheld - paid) };
}
