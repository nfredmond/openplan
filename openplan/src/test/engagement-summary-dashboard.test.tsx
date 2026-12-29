import { beforeEach, describe, expect, it, vi } from "vitest";
import { Children, isValidElement, type ReactNode } from "react";
import { EngagementNteBar } from "@/components/invoicing/engagement-nte-bar";
import { ClientInvoiceComposer } from "@/components/invoicing/client-invoice-composer";
import { ClientInvoiceStatusControl } from "@/components/invoicing/client-invoice-status-control";
import type { EngagementBilledSummary } from "@/lib/invoicing/receivables";
import { resolveHourlyRate, type RateTableLike } from "@/lib/invoicing/time-billing";
import { COUNTED_INVOICE_COLUMNS, countedInvoicesQuery, type CountedInvoiceFixture } from "./helpers/counted-invoices-fake";

const { rpc, calls, results } = vi.hoisted(() => ({
  rpc: vi.fn(), calls: [] as Array<{ table: string; method: string; args: unknown[] }>,
  results: new Map<string, { data: unknown; error: { message: string } | null }>(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc, from: (table: string) => {
  const chain: Record<string, unknown> = {};
  let tableIds: string[] | undefined;
  let limit = 1000;
  for (const method of ["select", "eq", "in", "order", "limit"]) chain[method] = (...args: unknown[]) => {
    // The summary's own read of every counted invoice, apart from the page's 500-row register.
    if (table === "client_invoices" && method === "select" && args[0] === COUNTED_INVOICE_COLUMNS) {
      return countedInvoicesQuery((results.get(table)?.data ?? []) as CountedInvoiceFixture[]);
    }
    if (method === "limit") limit = Math.min(limit, Number(args[0]));
    if (method === "in" && args[0] === "rate_table_id") tableIds = args[1] as string[];
    calls.push({ table, method, args }); return chain;
  };
  chain.maybeSingle = async () => ({ data: null, error: null });
  // A paged read: the server gives at most 300 rows a page, and a page may fail.
  chain.range = async (from: number, to: number) => {
    const result = results.get(table) ?? { data: [], error: null };
    if (result.error || !Array.isArray(result.data)) return result;
    const rows = tableIds ? result.data.filter((row) => tableIds?.includes(row.rate_table_id)) : result.data;
    return { data: rows.slice(from, Math.min(to + 1, from + 300)), error: null };
  };
  // A read that does not page is cut off at the server's 1,000 rows, with no error.
  chain.then = (resolve: (value: unknown) => unknown) => {
    const result = results.get(table) ?? { data: [], error: null };
    return Promise.resolve(Array.isArray(result.data) ? { ...result, data: result.data.slice(0, limit) } : result).then(resolve);
  };
  return chain;
} }) }));
import { ReceivablesLane } from "@/app/(app)/invoicing/_components/receivables-lane";

function summaries(node: ReactNode): EngagementBilledSummary[] {
  return Children.toArray(node).flatMap((child) => {
    if (!isValidElement<{ summary?: EngagementBilledSummary; children?: ReactNode }>(child)) return [];
    return child.type === EngagementNteBar && child.props.summary ? [child.props.summary] : summaries(child.props.children);
  });
}


/** The rate tables the invoice form was handed. */
function composerRateTables(node: ReactNode): Array<RateTableLike[] | null> {
  return Children.toArray(node).flatMap((child) => {
    if (!isValidElement<{ rateTables?: RateTableLike[] | null; children?: ReactNode }>(child)) return [];
    return child.type === ClientInvoiceComposer ? [child.props.rateTables ?? null] : composerRateTables(child.props.children);
  });
}

// An engagement's $150 table sat past the response limit, behind 1,000 newer tables, and its hours took a $90 default.
describe("rate tables that price pulled hours", () => {
  const table = (id: string, engagement_id: string | null, rate: number, updated_at: string) =>
    ({ id, name: id, engagement_id, effective_date: "2026-01-01", updated_at, invoicing_rate_entries: [{ labor_category: "Planner", hourly_rate: rate }] });
  const hours = { engagement_id: "eng-1", entry_date: "2026-06-01", labor_category: "Planner" };
  beforeEach(() => {
    results.clear(); rpc.mockReset().mockResolvedValue({ data: null, error: { message: "not under test" } });
    results.set("invoicing_clients", { data: [{ id: "client-1", name: "Client", client_kind: "agency" }], error: null });
  });

  it("reads every table, so the engagement's own rate is the one used", async () => {
    results.set("invoicing_rate_tables", { data: [
      ...Array.from({ length: 1100 }, (_, i) => table(`a-other-${String(i).padStart(4, "0")}`, `eng-${i + 2}`, 60, "2026-12-02T00:00:00+00:00")),
      table("b-default", null, 90, "2026-12-03T00:00:00+00:00"),
      table("z-engagement", "eng-1", 150, "2026-01-01T00:00:00+00:00"),
    ], error: null });
    results.set("invoicing_rate_entries", { data: [
      ...Array.from({ length: 300 }, (_, i) => ({ rate_table_id: "z-engagement", labor_category: "Other " + i, hourly_rate: 50 })),
      { rate_table_id: "z-engagement", labor_category: "Planner", hourly_rate: 150 },
      { rate_table_id: "b-default", labor_category: "Planner", hourly_rate: 90 },
    ], error: null });
    const [rateTables] = composerRateTables(await ReceivablesLane({ workspaceId: "workspace-1", canWriteInvoices: true, canOpenContracts: true }));
    expect(rateTables).toHaveLength(1102);
    expect(calls).toContainEqual({ table: "invoicing_rate_entries", method: "select", args: ["id, rate_table_id, labor_category, hourly_rate"] });
    expect(calls).toContainEqual({ table: "invoicing_rate_entries", method: "in", args: ["rate_table_id", ["b-default", "z-engagement"]] });
    expect((rateTables![0] as RateTableLike & { id: string }).id).toBe("b-default");
    expect(resolveHourlyRate(hours, rateTables!).rate).toBe(150);
  });

  it("does not fall back to a default when the rate entries cannot be read", async () => {
    results.set("invoicing_rate_tables", { data: [table("default", null, 90, "2026-01-01")], error: null });
    results.set("invoicing_rate_entries", { data: null, error: { message: "offline" } });
    expect(composerRateTables(await ReceivablesLane({ workspaceId: "workspace-1", canWriteInvoices: true, canOpenContracts: true }))).toEqual([null]);
  });

  it("hands the form no rates at all when the read fails, so it prices nothing", async () => {
    results.set("invoicing_rate_tables", { data: null, error: { message: "connection reset" } });
    expect(composerRateTables(await ReceivablesLane({ workspaceId: "workspace-1", canWriteInvoices: true, canOpenContracts: true }))).toEqual([null]);
  });
});

describe("ESComplete dashboard caller", () => {
  beforeEach(() => {
    calls.length = 0; results.clear(); rpc.mockReset();
    results.set("invoicing_clients", { data: [{ id: "client-1", name: "Client", client_kind: "agency" }], error: null });
    results.set("invoicing_engagements", { data: [{ id: "eng-1", client_id: "client-1", title: "Legacy engagement", status: "active", engagement_kind: "contract", not_to_exceed_amount: "1" }], error: null });
    const row = { client_id: "client-1", engagement_id: "eng-1", status: "draft", currency_code: "USD" };
    results.set("client_invoices", { data: [
      ...Array.from({ length: 500 }, (_, i) => ({ ...row, id: `invoice-${i}`, subtotal_amount: 0 })),
      { ...row, id: "late", status: "paid", subtotal_amount: 501 },
      { ...row, id: "later", subtotal_amount: 7 },
    ], error: null });
    rpc.mockResolvedValue({ data: { version: 1, workspace_id: "workspace-1", engagement_id: null, exclude_invoice_id: null, complete: true, error: null,
      data: [{ engagement_id: "eng-1", not_to_exceed_amount: "1", billed: { amount: "501", missing: "0", invalid: "0" }, draft: { amount: "7", missing: "0", invalid: "0" } }] }, error: null });
  });
  it("uses the workspace snapshot independently of its 500-row register and asserts actual list projection", async () => {
    const tree = await ReceivablesLane({ workspaceId: "workspace-1", canWriteInvoices: false, canOpenContracts: true });
    expect(summaries(tree)).toEqual([expect.objectContaining({ billedToDate: 501, draftedUnbilled: 7, remaining: -500, source: { state: "complete" } })]);
    expect(rpc).toHaveBeenCalledExactlyOnceWith("engagement_billed_summaries_v1", { p_workspace_id: "workspace-1", p_engagement_id: null, p_exclude_invoice_id: null });
    expect(calls.filter((call) => call.table === "client_invoices")).toEqual([
      { table: "client_invoices", method: "select", args: ["id, client_id, engagement_id, project_id, invoice_number, status, sent_date, paid_date, period_start, period_end, invoice_date, due_date, subtotal_amount, retention_percent, retention_amount, total_amount, payment_terms, currency_code, notes, created_at"] },
      { table: "client_invoices", method: "eq", args: ["workspace_id", "workspace-1"] },
      { table: "client_invoices", method: "order", args: ["created_at", { ascending: false }] },
      { table: "client_invoices", method: "limit", args: [500] },
    ]);
  });
  // The bar once printed every figure as "4032.45 (currency unassessed)" beside invoices that all said USD.
  it("hands the bar its invoices' currency from every counted invoice, not from the register the page lists", async () => {
    const invoice = (id: string, currency_code: string | null, status = "sent") =>
      ({ id, client_id: "client-1", engagement_id: "eng-1", status, subtotal_amount: 1, total_amount: 1, invoice_number: id, currency_code });
    const lane = async (rows: ReturnType<typeof invoice>[]) => {
      const snapshot = (await rpc()).data;
      snapshot.data[0].billed.amount = String(rows.filter((r) => r.status === "sent").length);
      snapshot.data[0].draft.amount = String(rows.filter((r) => r.status === "draft").length);
      results.set("client_invoices", { data: rows, error: null });
      return summaries(await ReceivablesLane({ workspaceId: "workspace-1", canWriteInvoices: false, canOpenContracts: true })).map((summary) => summary.currencies);
    };
    expect(await lane([invoice("a", "USD"), invoice("b", "USD", "draft"), invoice("c", "CAD", "void")])).toEqual([{ addable: true, currency: "USD", stated: ["USD"] }]);
    expect(await lane([invoice("a", "USD"), invoice("b", "CAD")])).toEqual([{ addable: false, currency: null, stated: ["CAD", "USD"] }]);
    expect(await lane([invoice("a", "USD"), invoice("b", null)])).toEqual([{ addable: true, currency: null, stated: ["USD"] }]);
    // The register the page lists stops at 500 rows. The currencies are read past it.
    expect(await lane(Array.from({ length: 500 }, (_, i) => invoice(`i-${i}`, "USD")))).toEqual([{ addable: true, currency: "USD", stated: ["USD"] }]);
    expect(await lane([...Array.from({ length: 700 }, (_, i) => invoice(`i-${i}`, "USD")), invoice("late", "CAD")])).toEqual([{ addable: false, currency: null, stated: ["CAD", "USD"] }]);
  });
  it("marks the due date fixed only on drafts billed from contract entries, and asks only about undated drafts", async () => {
    const draft = (id: string, more: object = {}) => ({ id, client_id: "client-1", engagement_id: "eng-1", status: "draft", due_date: null, total_amount: 1, invoice_number: id, currency_code: "USD", ...more });
    results.set("client_invoices", { data: [draft("billed"), draft("typed"), draft("dated", { due_date: "2026-12-31" }), draft("sent", { status: "sent" })], error: null });
    results.set("contract_billing_sources", { data: [{ id: "s1", invoice_id: "billed" }, { id: "s2", invoice_id: "billed" }], error: null });
    const fixed = (node: ReactNode): Array<[string, unknown]> => Children.toArray(node).flatMap((child) => {
      if (!isValidElement<{ invoiceId: string; dueDateFixed?: boolean; children?: ReactNode }>(child)) return [];
      return child.type === ClientInvoiceStatusControl ? [[child.props.invoiceId, child.props.dueDateFixed] as [string, unknown]] : fixed(child.props.children);
    });
    const lane = async (canWriteInvoices: boolean) => fixed(await ReceivablesLane({ workspaceId: "workspace-1", canWriteInvoices, canOpenContracts: true }));
    expect(await lane(true)).toEqual([["billed", true], ["typed", false], ["dated", false], ["sent", false]]);
    expect(calls).toContainEqual({ table: "contract_billing_sources", method: "in", args: ["invoice_id", ["billed", "typed"]] });
    results.set("contract_billing_sources", { data: null, error: { message: "timed out" } });
    expect((await lane(true)).every(([, fixedState]) => fixedState === "unreadable")).toBe(true);
    calls.length = 0;
    await lane(false);
    expect(calls.some((call) => call.table === "contract_billing_sources")).toBe(false);
  });
  it("links the contract page only for a reader it does not refuse", async () => {
    results.set("invoicing_engagements", { data: [{ id: "eng-1", client_id: "client-1", project_id: "project-1", title: "Corridor contract", status: "active", engagement_kind: "contract" }], error: null });
    const hrefs = (node: ReactNode): string[] => Children.toArray(node).flatMap((child) =>
      isValidElement<{ href?: string; children?: ReactNode }>(child) ? [...(child.props.href ? [child.props.href] : []), ...hrefs(child.props.children)] : []);
    const lane = async (canOpenContracts: boolean) => hrefs(await ReceivablesLane({ workspaceId: "workspace-1", canWriteInvoices: false, canOpenContracts }));
    expect(await lane(true)).toContain("/invoicing/engagements/eng-1");
    expect(await lane(false)).not.toContain("/invoicing/engagements/eng-1");
    // The contract page itself says what a contract with no project still needs.
    results.set("invoicing_engagements", { data: [{ id: "eng-1", client_id: "client-1", project_id: null, title: "Corridor contract", status: "active", engagement_kind: "contract" }], error: null });
    expect(await lane(true)).toContain("/invoicing/engagements/eng-1");
  });
  it("does not turn a failed workspace summary into totals from the visible register", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: "42501", message: "permission denied" } });
    const tree = await ReceivablesLane({ workspaceId: "workspace-1", canWriteInvoices: false, canOpenContracts: true });
    expect(summaries(tree)).toEqual([expect.objectContaining({ billedToDate: null, draftedUnbilled: null, remaining: null, source: { state: "unavailable", error: { code: "42501", message: "permission denied" } } })]);
  });
});
