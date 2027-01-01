import { moneyFromCents } from "@/lib/money/optional-amount";
import { amountToCents } from "./allocation";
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

// Each original payment starts one chain on one claim. Walk from the originals
// so input order doesn't matter. Orphans and cycles have no reachable original.
function indexCorrections(rows: RetentionPayment[]) {
  const ids = new Set<string>();
  const corrections = new Map<string, RetentionPayment>();
  for (const row of rows) {
    if (!row.id?.trim() || !row.claim_id?.trim() || ids.has(row.id)) return null;
    ids.add(row.id);
    if (row.corrects == null) {
      if (row.withdrawn) return null;
    } else {
      if (corrections.has(row.corrects)) return null;
      corrections.set(row.corrects, row);
    }
  }

  let visited = 0;
  for (const original of rows) {
    if (original.corrects != null) continue;
    let payment: RetentionPayment | undefined = original;
    while (payment) {
      visited++;
      const next = corrections.get(payment.id);
      if (next && (payment.withdrawn || next.claim_id !== payment.claim_id)) return null;
      payment = next;
    }
  }
  return visited === rows.length ? corrections : null;
}

export function paymentHistories(rows: RetentionPayment[], periods: readonly MeasureFundPeriodRecord[] | null) {
  const corrected = indexCorrections(rows);
  if (!corrected) return null;
  const histories = new Map<string, PaymentHistory>();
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
  return { withheld: moneyFromCents(withheld), paid: moneyFromCents(paid), held: exceeded ? null : moneyFromCents(withheld - paid) };
}
