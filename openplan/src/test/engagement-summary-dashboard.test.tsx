import { beforeEach, describe, expect, it, vi } from "vitest";
import { Children, isValidElement, type ReactNode } from "react";
import { EngagementNteBar } from "@/components/invoicing/engagement-nte-bar";
import type { EngagementBilledSummary } from "@/lib/invoicing/receivables";

const { rpc, calls, results } = vi.hoisted(() => ({
  rpc: vi.fn(), calls: [] as Array<{ table: string; method: string; args: unknown[] }>,
  results: new Map<string, { data: unknown; error: null }>(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc, from: (table: string) => {
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "eq", "in", "order", "limit"]) chain[method] = (...args: unknown[]) => {
    calls.push({ table, method, args }); return chain;
  };
  chain.maybeSingle = async () => ({ data: null, error: null });
  chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve(results.get(table) ?? { data: [], error: null }).then(resolve);
  return chain;
} }) }));
import { ReceivablesLane } from "@/app/(app)/invoicing/_components/receivables-lane";

function summaries(node: ReactNode): EngagementBilledSummary[] {
  return Children.toArray(node).flatMap((child) => {
    if (!isValidElement<{ summary?: EngagementBilledSummary; children?: ReactNode }>(child)) return [];
    return child.type === EngagementNteBar && child.props.summary ? [child.props.summary] : summaries(child.props.children);
  });
}

/** The currency each engagement bar was handed, in page order. */
function barCurrencies(node: ReactNode): Array<string | null | undefined> {
  return Children.toArray(node).flatMap((child) => {
    if (!isValidElement<{ summary?: EngagementBilledSummary; currencyCode?: string | null; children?: ReactNode }>(child)) return [];
    return child.type === EngagementNteBar ? [child.props.currencyCode] : barCurrencies(child.props.children);
  });
}

describe("ESComplete dashboard caller", () => {
  beforeEach(() => {
    calls.length = 0; results.clear(); rpc.mockReset();
    results.set("invoicing_clients", { data: [{ id: "client-1", name: "Client", client_kind: "agency" }], error: null });
    results.set("invoicing_engagements", { data: [{ id: "eng-1", client_id: "client-1", title: "Legacy engagement", status: "active", engagement_kind: "contract", not_to_exceed_amount: "1" }], error: null });
    results.set("client_invoices", { data: Array.from({ length: 500 }, (_, i) => ({ id: `invoice-${i}`, client_id: "client-1", engagement_id: "eng-1", status: "draft", subtotal_amount: 0 })), error: null });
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
  it("hands the bar its invoices' currency only when a complete register shows they all state the same one", async () => {
    const invoice = (id: string, currency_code: string | null, status = "sent") =>
      ({ id, client_id: "client-1", engagement_id: "eng-1", status, subtotal_amount: 1, total_amount: 1, invoice_number: id, currency_code });
    const lane = async (rows: unknown[]) => {
      results.set("client_invoices", { data: rows, error: null });
      return barCurrencies(await ReceivablesLane({ workspaceId: "workspace-1", canWriteInvoices: false, canOpenContracts: true }));
    };
    expect(await lane([invoice("a", "USD"), invoice("b", "USD", "draft"), invoice("c", "CAD", "void")])).toEqual(["USD"]);
    expect(await lane([invoice("a", "USD"), invoice("b", "CAD")])).toEqual([null]);
    expect(await lane([invoice("a", "USD"), invoice("b", null)])).toEqual([null]);
    // A register cut off at its limit may hide an invoice in another currency.
    expect(await lane(Array.from({ length: 500 }, (_, i) => invoice(`i-${i}`, "USD")))).toEqual([null]);
    expect(await lane(Array.from({ length: 499 }, (_, i) => invoice(`i-${i}`, "USD")))).toEqual(["USD"]);
  });
  it("links the contract page only for a reader it does not refuse", async () => {
    results.set("invoicing_engagements", { data: [{ id: "eng-1", client_id: "client-1", project_id: "project-1", title: "Corridor contract", status: "active", engagement_kind: "contract" }], error: null });
    const hrefs = (node: ReactNode): string[] => Children.toArray(node).flatMap((child) =>
      isValidElement<{ href?: string; children?: ReactNode }>(child) ? [...(child.props.href ? [child.props.href] : []), ...hrefs(child.props.children)] : []);
    const lane = async (canOpenContracts: boolean) => hrefs(await ReceivablesLane({ workspaceId: "workspace-1", canWriteInvoices: false, canOpenContracts }));
    expect(await lane(true)).toContain("/invoicing/engagements/eng-1");
    expect(await lane(false)).not.toContain("/invoicing/engagements/eng-1");
  });
  it("does not turn a failed workspace summary into totals from the visible register", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: "42501", message: "permission denied" } });
    const tree = await ReceivablesLane({ workspaceId: "workspace-1", canWriteInvoices: false, canOpenContracts: true });
    expect(summaries(tree)).toEqual([expect.objectContaining({ billedToDate: null, draftedUnbilled: null, remaining: null, source: { state: "unavailable", error: { code: "42501", message: "permission denied" } } })]);
  });
});
