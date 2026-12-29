/**
 * The one rule for adding money from several records.
 *
 * Amounts add only when the records that state a currency all state the same
 * one. A record that states none does not stop the total, because older records
 * state none, but the total then carries no currency. Two different stated
 * currencies never add: the caller shows a subtotal for each, or says why there
 * is no total. No exchange rate is applied anywhere.
 */
export type CurrencyMix = {
  addable: boolean;
  /** The currency every record states. Null when any record states none, or when they differ. */
  currency: string | null;
  /** Each different currency stated, in code order. */
  stated: string[];
};

export function currencyMix(codes: Iterable<string | null | undefined>): CurrencyMix {
  const stated = new Set<string>();
  let unstated = false;
  for (const raw of codes) {
    const code = raw?.trim().toUpperCase();
    if (code) stated.add(code);
    else unstated = true;
  }
  const sorted = [...stated].sort();
  return { addable: sorted.length <= 1, currency: sorted.length === 1 && !unstated ? sorted[0] : null, stated: sorted };
}

/** Rows grouped by the currency each states, in code order, with the rows that state none last. */
export function groupByCurrency<Row>(rows: Iterable<Row>, codeOf: (row: Row) => string | null | undefined): Array<{ currency: string | null; rows: Row[] }> {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const code = codeOf(row)?.trim().toUpperCase() ?? "";
    groups.set(code, [...(groups.get(code) ?? []), row]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)))
    .map(([code, grouped]) => ({ currency: code || null, rows: grouped }));
}
