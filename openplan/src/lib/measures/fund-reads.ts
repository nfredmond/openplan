import { computeInvoiceRetentionWithheld } from "@/lib/invoicing/invoice-records";
import type { MeasureClaimRecord } from "./claims";
import type { RetentionPayment } from "./retention";
import type { createClient } from "@/lib/supabase/server";
import { readEveryPageAsResult } from "@/lib/supabase/paged-read";
import {
  MEASURE_ALLOCATION_COLUMNS,
  MEASURE_ALLOCATION_RULE_COLUMNS,
  MEASURE_RECIPIENT_COLUMNS,
  type MeasureAllocationRecord,
  type MeasureAllocationRuleRecord,
  type MeasureRecipientRecord,
} from "./fund";

export type MeasureClient = Awaited<ReturnType<typeof createClient>>;

type Page = { data: unknown[] | null; error: { message: string } | null; count: number | null };

/** Refuse a partial ledger, including a repeated row or a changed count between requests. */
export async function readMeasureRows<Row>(
  fetchPage: (from: number, to: number) => PromiseLike<Page>
) {
  const incomplete = { message: "The measure records could not be read in full. Refresh the page and try again." };
  let total: number | null = null;
  const ids = new Set<string>();
  const result = await readEveryPageAsResult<Row>(async (from, to) => {
    // A validated exact count proves exhaustion even under a smaller server cap.
    // Do not ask PostgREST for a range past the rows we have already received.
    if (total !== null && from === total) return { data: [], error: null };
    const { data, error, count } = await fetchPage(from, to);
    if (error) return { data: null, error };
    if (!Array.isArray(data) || count === null || !Number.isSafeInteger(count) ||
        count < from + data.length || (total !== null && total !== count)) {
      return { data: null, error: incomplete };
    }
    total = count;
    for (const row of data) {
      const id = (row as { id?: unknown } | null)?.id;
      if (typeof id !== "string" || !id || ids.has(id)) return { data: null, error: incomplete };
      ids.add(id);
    }
    return { data: data as Row[], error: null };
  }, incomplete.message);
  if (!result.error && result.data?.length !== total) return { data: null, error: incomplete };
  return result;
}

export function readFundRules(client: MeasureClient, fundId: string) {
  return readMeasureRows<MeasureAllocationRuleRecord>((from, to) =>
    client.from("measure_allocation_rules").select(MEASURE_ALLOCATION_RULE_COLUMNS, { count: "exact" })
      .eq("measure_fund_id", fundId).order("id").range(from, to)
  );
}

export function readFundAllocations(client: MeasureClient, fundId: string, periodId?: string) {
  return readMeasureRows<MeasureAllocationRecord>((from, to) => {
    const query = client.from("measure_allocations").select(MEASURE_ALLOCATION_COLUMNS, { count: "exact" })
      .eq("measure_fund_id", fundId);
    const scoped = periodId === undefined ? query : query.eq("period_id", periodId);
    return scoped.order("id").range(from, to);
  });
}

export function readFundRecipients(client: MeasureClient, fundId: string) {
  return readMeasureRows<MeasureRecipientRecord>((from, to) =>
    client.from("measure_recipients").select(MEASURE_RECIPIENT_COLUMNS, { count: "exact" })
      .eq("measure_fund_id", fundId).order("name").order("id").range(from, to)
  );
}

/** Keep the request URL bounded as the number of claims and recipients grows. */
export async function readMeasureBatches<Row>(
  parentIds: readonly string[],
  fetchPage: (batch: string[], from: number, to: number) => PromiseLike<Page>
) {
  const data: Row[] = [];
  const parents = [...new Set(parentIds)];
  const seen = new Set<string>();
  for (let offset = 0; offset < parents.length; offset += 80) {
    const batch = parents.slice(offset, offset + 80);
    const result = await readMeasureRows<Row>((from, to) => fetchPage(batch, from, to));
    if (result.error || !result.data) return result;
    for (const row of result.data) {
      const { id } = row as { id: string };
      if (seen.has(id)) return { data: null, error: { message: "A measure record appeared in more than one group. Refresh the page." } };
      seen.add(id);
      data.push(row);
    }
  }
  return { data, error: null };
}

// Public and printed records need only the links that resolve corrections, the day and the amount.
export function readRetentionPayments(client: MeasureClient, claims: MeasureClaimRecord[], access: "workspace" | "report") {
  const fields = "id, claim_id, day, amount::text, corrects, withdrawn";
  return readMeasureLinks<RetentionPayment>(client, "measure_retention_payments",
    access === "workspace" ? fields + ", reference, note, reason, recorded_at" : fields,
    // A fund that never held anything back has no payments to miss when this read fails.
    claims.flatMap(c => c.id && c.status === "paid" &&
      computeInvoiceRetentionWithheld(c.amount, c.retention_amount, c.retention_percent) > 0 ? [c.id] : []));
}

// Only the final entry in each annual chain can have a successor outside
// that year's claims or one added since the payment read. No private fields.
export async function annualCorrectionError(client: MeasureClient, payments: RetentionPayment[] | null) {
  if (!payments?.length) return null;
  const corrected = new Set(payments.map(row => row.corrects));
  const last = payments.filter(row => !corrected.has(row.id)).map(row => row.id);
  const later = await readMeasureBatches<{ id: string }>(last, (ids, from, to) =>
    client.from("measure_retention_payments").select("id", { count: "exact" })
      .in("corrects", ids).order("id").range(from, to));
  return later.error ?? (later.data?.length === 0 ? null : { message: "Retention payments could not be reconciled." });
}

export function readMeasureLinks<Row>(
  client: MeasureClient,
  table: "measure_retention_payments" | "measure_claim_documents" | "measure_recipient_basis_values",
  columns: string,
  parentIds: string[]
) {
  const column = table === "measure_recipient_basis_values" ? "recipient_id" : "claim_id";
  return readMeasureBatches<Row>(parentIds, (batch, from, to) =>
    client.from(table).select(columns, { count: "exact" }).in(column, batch).order("id").range(from, to)
  );
}
