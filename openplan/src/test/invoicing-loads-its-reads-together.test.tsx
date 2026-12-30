import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Invoices & Reimbursements read eight things one after another before showing
 * the register, and one client contract at a time for the balances. These
 * hold every read open and look at which ones have started.
 */
const held = vi.hoisted(() => ({ started: [] as string[], release: [] as Array<() => void>, inFlight: 0, most: 0 }));
function hold<T>(name: string, value: T): Promise<T> {
  held.started.push(name);
  held.inFlight += 1;
  held.most = Math.max(held.most, held.inFlight);
  return new Promise((resolve) => held.release.push(() => { held.inFlight -= 1; resolve(value); }));
}
/** Let everything that can start do so, then report and answer it. */
async function nextWave() {
  await new Promise((resolve) => setTimeout(resolve, 0));
  const started = held.started.splice(0);
  for (const release of held.release.splice(0)) release();
  return started.sort();
}

const contracts = Array.from({ length: 14 }, (_, index) => `contract-${index + 1}`);
// Contract 1 has two invoices, the last contract cannot be read, and one invoice changed during the read.
const invoices = [...contracts, "contract-1"].map((engagement_id, index) => ({
  id: `invoice-${index + 1}`, engagement_id, client_id: "client-1", due_date: null, updated_at: "v1",
}));

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/operations/workspace-summary", () => ({
  loadWorkspaceOperationsSummaryForWorkspace: () => hold("operations summary", { nextCommand: null }),
}));
vi.mock("@/lib/invoicing/contracts/invoice-position-server", () => ({
  assignmentInvoicePositionRestricted: async (engagementId: string) => engagementId === "contract-14",
  readAssignmentInvoicePosition: (engagementId: string) =>
    hold(engagementId, engagementId === "contract-14" ? null : invoices
      .filter((invoice) => invoice.engagement_id === engagementId)
      .map((invoice) => ({ id: invoice.id, direction: "outgoing", version: invoice.id === "invoice-3" ? "v2" : "v1" }))),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      const rows = table === "funding_awards" ? [{ id: "award-1", project_id: "project-1", title: "Award" }] : [];
      let read: Promise<unknown> | null = null;
      const answer = (value: unknown) => (read ??= hold(table, value));
      const query = {
        select: () => query, eq: () => query, in: () => query, order: () => query,
        range: async (from: number) => table === "client_invoices"
          ? { data: from === 0 ? invoices : [], error: null }
          : hold(table, { data: [], error: null }),
        maybeSingle: () => answer({ data: {}, error: null }),
        then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
          answer({ data: rows, count: rows.length, error: null }).then(resolve, reject),
      };
      return query;
    },
  }),
}));

import { ReimbursementLane } from "@/app/(app)/invoicing/_components/reimbursement-lane";
import { readDocumentedCash } from "@/lib/invoicing/contracts/cash-summary-server";

beforeEach(() => Object.assign(held, { started: [], release: [], inFlight: 0, most: 0 }));

describe("Invoices & Reimbursements loads its reads together", () => {
  it("opens the register in two rounds without reading workspace advice", async () => {
    const lane = ReimbursementLane({ workspaceId: "w1", canWriteInvoices: true, resolvedParams: {} });
    expect(await nextWave()).toEqual([
      "billing_invoice_records", "funding_awards", "projects", "workspaces", "workspaces",
    ]);
    expect(await nextWave()).toEqual(["active_project_milestones", "funding_award_handoff_fulfillment", "project_submittals"]);
    await expect(lane).resolves.toBeTruthy();
  });

  it("reads each client contract once, six at a time, with the same answer as reading them in turn", async () => {
    const reading = readDocumentedCash("w1");
    const rounds = [await nextWave(), await nextWave(), await nextWave()];
    expect(rounds.map((round) => round.length)).toEqual([6, 6, 2]);
    expect(new Set(rounds.flat())).toEqual(new Set(contracts));
    expect(held.most).toBe(6);
    const cash = await reading;
    // Order follows the invoices, and an unread contract or a changed invoice has no position. Only the refused contract is named as restricted.
    expect(cash.positions.map((position) => position.id)).toEqual(
      invoices.map((invoice) => invoice.id).filter((id) => id !== "invoice-3" && id !== "invoice-14")
    );
    expect(cash).toMatchObject({ restrictedIds: ["invoice-14"], unreadIds: [], failed: false });
  });
});
