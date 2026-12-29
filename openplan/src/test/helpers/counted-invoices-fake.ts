/**
 * The `client_invoices` read the engagement summary makes to learn the currency
 * of every invoice the database function added up.
 *
 * It applies the filters and the range it is given, so a loader that dropped
 * the engagement, the status list or the excluded invoice would read the wrong
 * rows here as it would in the database. The workspace filter is recorded but
 * not applied, because these fixtures seldom carry a workspace id.
 */
export const COUNTED_INVOICE_COLUMNS = "engagement_id, invoice_number, status, currency_code, subtotal_amount";

export type CountedInvoiceFixture = {
  id?: string;
  engagement_id?: string | null;
  invoice_number?: string;
  status?: string | null;
  currency_code?: string | null;
  subtotal_amount?: number | string | null;
};

export function countedInvoicesQuery(
  rows: readonly CountedInvoiceFixture[],
  error: { code?: string; message: string } | null = null,
  filters: Array<[string, string, unknown]> = []
) {
  let kept = [...rows] as Array<Record<string, unknown>>;
  let page: [number, number] = [0, Number.MAX_SAFE_INTEGER];
  const query = {
    eq(column: string, value: string) {
      filters.push(["eq", column, value]);
      if (column !== "workspace_id") kept = kept.filter((row) => row[column] === value);
      return query;
    },
    neq(column: string, value: string) {
      filters.push(["neq", column, value]);
      kept = kept.filter((row) => row[column] !== value);
      return query;
    },
    in(column: string, values: readonly string[]) {
      filters.push(["in", column, values]);
      kept = kept.filter((row) => values.includes(String(row[column] ?? "draft")));
      return query;
    },
    order: () => query,
    range(from: number, to: number) {
      page = [from, to];
      return query;
    },
    then<Result>(resolve: (value: { data: unknown[] | null; error: { code?: string; message: string } | null }) => Result) {
      return Promise.resolve(error ? { data: null, error } : { data: kept.slice(page[0], page[1] + 1), error: null }).then(resolve);
    },
  };
  return query;
}
