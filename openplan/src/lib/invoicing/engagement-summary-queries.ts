import { z } from "zod";
import { currencyMix, groupByCurrency } from "@/lib/money/currency-mix";
import { compareMoney, parseOptionalMoney, type ExactMoneyAmount } from "@/lib/money/optional-amount";
import { readEveryPageAsResult } from "@/lib/supabase/paged-read";
import {
  buildEngagementBilledPosition,
  buildEngagementBilledSummary,
  type EngagementBilledSummary,
  type InvoicingEngagementLike,
} from "./receivables";

export type EngagementSummaryScope = {
  workspaceId: string;
  engagementId?: string;
  excludeInvoiceId?: string;
};
type CountedInvoice = { engagement_id: string | null; invoice_number: string; status: string | null; currency_code: string | null; subtotal_amount: number | string | null };
type CountedInvoiceQuery = PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }> & {
  eq(column: string, value: string): CountedInvoiceQuery;
  neq(column: string, value: string): CountedInvoiceQuery;
  in(column: string, values: readonly string[]): CountedInvoiceQuery;
  order(column: string, options: { ascending: boolean }): CountedInvoiceQuery;
  range(from: number, to: number): CountedInvoiceQuery;
};
export type EngagementSummaryClient = {
  rpc: (name: "engagement_billed_summaries_v1", args: {
    p_workspace_id: string; p_engagement_id: string | null; p_exclude_invoice_id: string | null;
  }) => PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>;
  /** Left loose: the real client's own type recurses when matched against a query shape. */
  from: (table: "client_invoices") => unknown;
};
/** The invoices the database function adds up: every status but void. */
const COUNTED_INVOICE_STATUSES = ["sent", "paid", "draft"] as const;

/**
 * The database function adds subtotals without looking at their currency, so
 * the currency of every invoice it counted is read here, in full. A read that
 * fails or is cut off leaves the sums unverified, and they are not shown.
 */
async function readCountedInvoices(client: EngagementSummaryClient, scope: EngagementSummaryScope) {
  return readEveryPageAsResult<CountedInvoice>((from, to) => {
    let query = (client.from("client_invoices") as { select: (columns: string) => CountedInvoiceQuery })
      .select("engagement_id, invoice_number, status, currency_code, subtotal_amount")
      .eq("workspace_id", scope.workspaceId).in("status", COUNTED_INVOICE_STATUSES);
    if (scope.engagementId !== undefined) query = query.eq("engagement_id", scope.engagementId);
    if (scope.excludeInvoiceId !== undefined) query = query.neq("id", scope.excludeInvoiceId);
    return query.order("id", { ascending: true }).range(from, to) as PromiseLike<{ data: CountedInvoice[] | null; error: { message: string } | null }>;
  }, "The invoice currencies could not be read in full.");
}

/** One currency: the sums stand. More than one: no sum, and a subtotal for each currency instead. */
function withCurrencies(summary: EngagementBilledSummary, engagementId: string, invoices: CountedInvoice[]): EngagementBilledSummary {
  const currencies = currencyMix(invoices.map((invoice) => invoice.currency_code));
  if (currencies.addable) {
    // The RPC and the paged read are separate snapshots. Never attach a currency to
    // a stale amount if a contributing row changed or disappeared between them.
    const check = buildEngagementBilledSummary({ id: engagementId }, invoices);
    for (const side of ["billedToDate", "draftedUnbilled"] as const) {
      const total = summary[side];
      const verified = check[side];
      if (total !== null && (verified === null || compareMoney(total, verified) !== 0)) {
        throw new Error("Invoices changed while their currencies were read. Reload to see the totals.");
      }
    }
    return { ...summary, currencies, draftInvoiceNumbers: invoices.filter((invoice) => invoice.status === "draft").map((invoice) => invoice.invoice_number) };
  }
  const { unavailable, ...rest } = summary;
  return {
    ...rest, billedToDate: null, draftedUnbilled: null, remaining: null, isOverNte: null, currencies,
    ...(unavailable?.notToExceed ? { unavailable: { notToExceed: unavailable.notToExceed } } : {}),
    byCurrency: groupByCurrency(invoices, (invoice) => invoice.currency_code).map(({ currency, rows }) => {
      const subtotal = buildEngagementBilledSummary({ id: engagementId }, rows);
      return { currency, billedToDate: subtotal.billedToDate, draftedUnbilled: subtotal.draftedUnbilled };
    }),
  };
}
type SourceError = { code?: string; message: string };
export type EngagementSummaryRead = {
  state: "complete" | "pending" | "unavailable";
  summaries: ReadonlyMap<string, EngagementBilledSummary>;
  error?: SourceError;
};

const bucket = z.object({ amount: z.string().nullable(), missing: z.string().regex(/^\d+$/), invalid: z.string().regex(/^\d+$/) });
const row = z.object({
  engagement_id: z.string().min(1), not_to_exceed_amount: z.string().nullable(), billed: bucket, draft: bucket,
});
const envelope = z.object({
  version: z.literal(1), workspace_id: z.string(), engagement_id: z.string().nullable(), exclude_invoice_id: z.string().nullable(),
}).and(z.discriminatedUnion("complete", [
  z.object({ complete: z.literal(true), data: z.array(row), error: z.null() }),
  z.object({ complete: z.literal(false), data: z.unknown(), error: z.object({ code: z.string().optional(), message: z.string() }) }),
]));

/** A missing named public RPC is pending. Dependency or permission failures are not. */
function missingRpc(error: SourceError): boolean {
  const name = '(?:public|"public")\\.(?:engagement_billed_summaries_v1|"engagement_billed_summaries_v1")';
  return error.code === "42883"
    ? new RegExp(`^function ${name}\\(uuid, uuid, uuid\\) does not exist$`).test(error.message)
    : error.code === "PGRST202" && new RegExp(`^Could not find the function ${name}(?:\\(p_engagement_id, p_exclude_invoice_id, p_workspace_id\\)| with parameters p_engagement_id, p_exclude_invoice_id, p_workspace_id)? in the schema cache$`).test(error.message);
}

function failed(error: SourceError): EngagementSummaryRead {
  return { state: missingRpc(error) ? "pending" : "unavailable", summaries: new Map(), error };
}

/** Aggregate NUMERIC text has no per-row ceiling and never passes through Number. */
function amount(value: z.infer<typeof bucket>): { amount: ExactMoneyAmount | null; unavailable?: "missing" | "invalid" } {
  if (BigInt(value.missing) > BigInt(0)) return { amount: null, unavailable: "missing" };
  if (BigInt(value.invalid) > BigInt(0)) return { amount: null, unavailable: "invalid" };
  if (value.amount === null) return { amount: null, unavailable: "missing" };
  try {
    if (!/^\d+(?:\.\d{1,2})?$/.test(value.amount)) throw new Error("Invalid aggregate amount");
    return { amount: parseOptionalMoney(value.amount) };
  } catch {
    return { amount: null, unavailable: "invalid" };
  }
}

/** No fallback to a capped register. The RPC's scope echo binds every response. */
export async function loadEngagementBilledSummaries(client: EngagementSummaryClient, scope: EngagementSummaryScope): Promise<EngagementSummaryRead> {
  try {
    const result = await client.rpc("engagement_billed_summaries_v1", {
      p_workspace_id: scope.workspaceId, p_engagement_id: scope.engagementId ?? null, p_exclude_invoice_id: scope.excludeInvoiceId ?? null,
    });
    if (result.error) return failed({ message: result.error.message ?? "Engagement summary source failed.", ...(result.error.code === undefined ? {} : { code: result.error.code }) });
    const parsed = envelope.safeParse(result.data);
    if (!parsed.success || parsed.data.workspace_id !== scope.workspaceId || parsed.data.engagement_id !== (scope.engagementId ?? null) ||
      parsed.data.exclude_invoice_id !== (scope.excludeInvoiceId ?? null)) {
      return failed({ message: "Engagement summary snapshot is incomplete, invalid or outside the requested scope." });
    }
    if (!parsed.data.complete) return { state: "unavailable", summaries: new Map(), error: parsed.data.error };
    const counted = await readCountedInvoices(client, scope);
    if (counted.error) return failed({ message: counted.error.message });
    const invoicesByEngagement = new Map<string, CountedInvoice[]>();
    for (const invoice of counted.data ?? []) {
      const id = invoice.engagement_id ?? "";
      if (!id) continue;
      const rows = invoicesByEngagement.get(id);
      if (rows) rows.push(invoice);
      else invoicesByEngagement.set(id, [invoice]);
    }
    const summaries = new Map<string, EngagementBilledSummary>();
    for (const entry of parsed.data.data) {
      if (summaries.has(entry.engagement_id) || (scope.engagementId !== undefined && entry.engagement_id !== scope.engagementId)) {
        return failed({ message: "Engagement summary snapshot contains duplicate or foreign identities." });
      }
      const billed = amount(entry.billed);
      const draft = amount(entry.draft);
      const summary = buildEngagementBilledPosition({ not_to_exceed_amount: entry.not_to_exceed_amount }, billed.amount, draft.amount, {
        ...(billed.unavailable ? { billedToDate: billed.unavailable } : {}),
        ...(draft.unavailable ? { draftedUnbilled: draft.unavailable } : {}),
      });
      summaries.set(entry.engagement_id, withCurrencies({ ...summary, source: { state: "complete" } }, entry.engagement_id, invoicesByEngagement.get(entry.engagement_id) ?? []));
    }
    if (scope.engagementId !== undefined && !summaries.has(scope.engagementId)) return failed({ message: "Requested engagement summary is absent from the snapshot." });
    return { state: "complete", summaries };
  } catch (error) {
    const parsed = z.object({ message: z.string(), code: z.string().optional() }).safeParse(error);
    return failed(parsed.success ? parsed.data : { message: "Engagement summary snapshot could not be read." });
  }
}

/** Missing source is unknown money, even when the visible invoice register is empty. */
export function engagementSummaryFor(read: EngagementSummaryRead, engagement: InvoicingEngagementLike): EngagementBilledSummary {
  const summary = engagement.id ? read.summaries.get(engagement.id) : undefined;
  if (read.state === "complete" && summary) return summary;
  return { ...buildEngagementBilledPosition(engagement, null, null), source: {
    state: read.state === "pending" ? "pending" : "unavailable",
    error: read.error ?? { message: "Engagement summary is absent from the complete snapshot." },
  } };
}
