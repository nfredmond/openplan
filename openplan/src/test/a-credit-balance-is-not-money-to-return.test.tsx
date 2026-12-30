import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ cash: vi.fn(), positions: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/programs/work-program/reimbursement-panel", () => ({ ReimbursementPanel: () => null }));
vi.mock("@/lib/invoicing/contracts/cash-summary-server", () => ({ readDocumentedCash: mocks.cash }));
vi.mock("@/lib/invoicing/contracts/invoice-position-server", () => ({ readAssignmentInvoicePosition: mocks.positions, assignmentInvoicePositionRestricted: async () => false }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/time/workspace-calendar", async (original) => ({ ...(await original<typeof import("@/lib/time/workspace-calendar")>()), todayInWorkspace: async () => ({ today: "2026-09-08", timeZone: "UTC" }) }));

import { ContractCashPosition } from "@/components/invoicing/contracts/cash-position";
import { ContractManagement } from "@/components/invoicing/contracts/contract-management";
import { InvoiceBalance } from "@/components/invoicing/contracts/invoice-balance";
import { SettlementManagement } from "@/components/invoicing/contracts/settlement-closeout";
import { overpaymentFrom, settlementPosition, splitBalance } from "@/lib/invoicing/contracts/closeout";
import type { SettlementEvent } from "@/lib/invoicing/contracts/closeout-schema";
import type { ContractCommand } from "@/lib/invoicing/contracts/schema";
import { cents } from "@/lib/programs/work-program/reporting";
import { deliveryFixture } from "./fixtures/contract-delivery";

/**
 * A $100 invoice with a $110 credit and no payment read as $10 overpaid, to be
 * returned, and staff were told to record a refund of cash nobody had received.
 */

type Entry = [kind: SettlementEvent["kind"], amount: string];
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const issued = "2026-09-01T00:00:00Z";

function event([kind, amount]: Entry, n: number) {
  return {
    id: id(100 + n), version: 1, created_at: issued,
    content: { eventId: id(200 + n), sourceKey: `ENTRY-${n}`, direction: "outgoing" as const, invoiceId: id(2), invoiceVersion: issued, date: "2026-09-02", kind, amount, currency: "USD", state: "recorded" as const, documentId: id(3), sourceReference: "Bank notice", correctionEvidence: "", legacyActualId: null },
    source_receipt: { id: id(3), checksum: "a".repeat(64), storageRef: "synthetic", bytes: 1 },
  };
}
function contract(entries: Entry[]) {
  const { state } = deliveryFixture();
  state.role = "owner";
  state.engagement.id = id(1);
  state.baselines[0].content.billingDirection = "outgoing";
  state.invoices = [{ id: id(2), invoice_number: "INV-7", status: "sent", subtotal_amount: "100.00", retention_amount: "0.00", currency_code: "USD", invoice_date: "2026-09-01", sent_date: "2026-09-01", updated_at: issued }];
  state.closeout = { settlements: entries.map(event), deliverableEvents: [], versions: [], inputHash: "c".repeat(64) };
  return state;
}
const split = (entries: Entry[]) => { const { overpaid, creditBalance } = splitBalance(settlementPosition(contract(entries))[0]); return { overpaid, creditBalance }; };
const save = (entry: Entry, n = 50) => ({ kind: "settlement", requestId: id(900), expectedVersion: 0, content: event(entry, n).content }) as ContractCommand;

beforeEach(() => { localStorage.clear(); vi.stubGlobal("fetch", vi.fn(async () => Response.json([]))); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

const cases: [string, Entry[], string | null, string | null][] = [
  ["a credit alone", [["credit", "110.00"]], null, "10.00"],
  ["an adjustment alone", [["adjustment_credit", "100.01"]], null, "0.01"],
  ["a full payment, then a credit", [["payment", "100.00"], ["credit", "20.00"]], "20.00", null],
  ["a payment and a credit larger than the invoice", [["credit", "110.00"], ["payment", "50.00"]], "50.00", "10.00"],
  ["the same after the payment was refunded", [["credit", "110.00"], ["payment", "50.00"], ["refund", "50.00"]], null, "10.00"],
  ["a payment over the invoice, partly refunded", [["payment", "150.00"], ["refund", "20.00"]], "30.00", null],
  ["an invoice settled exactly", [["payment", "80.00"], ["credit", "20.00"]], null, null],
  ["more refunded than was received", [["credit", "130.00"], ["refund", "20.00"]], null, "10.00"],
];

describe("money to return and a credit balance", () => {
  it.each(cases)("tells them apart for %s", (_label, entries, overpaid, creditBalance) => {
    expect(split(entries)).toEqual({ overpaid, creditBalance });
  });

  it.each(cases)("never asks back more than was received, and adds up to the stored balance, for %s", (_label, entries) => {
    const position = settlementPosition(contract(entries))[0], { overpaid, creditBalance } = splitBalance(position);
    const back = cents(overpaid ?? "0"), signed = cents(position.open), zero = BigInt(0);
    expect(back + cents(creditBalance ?? "0")).toBe(signed < zero ? -signed : zero);
    // Recording the refund the screen asks for never trips the rule that refuses to refund more than was paid.
    if (back > zero) expect(settlementPosition(contract([...entries, ["refund", overpaid!]]))[0].warnings.join(" ")).not.toContain("refund is more than");
  });

  it("names what a save would leave, before it is saved", () => {
    expect(overpaymentFrom(contract([]), save(["credit", "110.00"]))).toMatchObject({ open: "100.00", overpaid: null, creditBalance: "10.00" });
    expect(overpaymentFrom(contract([["credit", "110.00"]]), save(["payment", "50.00"]))).toMatchObject({ open: "0.00", overpaid: "50.00", creditBalance: "10.00" });
    expect(overpaymentFrom(contract([]), save(["credit", "100.00"]))).toBeNull();
  });
});

/** Every place that shows the balance of one contract, client or invoice. */
async function shown(entries: Entry[]) {
  const state = contract(entries), positions = settlementPosition(state);
  mocks.positions.mockResolvedValue(positions);
  mocks.cash.mockResolvedValue({ rows: [{ id: id(2), engagement_id: id(1), client_id: "client", due_date: null, updated_at: issued }], positions: positions.map((p) => ({ ...p, clientId: "client", dueOn: null })), restrictedIds: [], unreadIds: [], failed: false });
  const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  return {
    contract: text(renderToStaticMarkup(<ContractManagement userId="planner" initial={state} />)),
    settlement: text(renderToStaticMarkup(<SettlementManagement state={state} send={vi.fn()} busy={false} />)),
    workspace: text(renderToStaticMarkup(await ContractCashPosition({ workspaceId: "synthetic" }))),
    client: text(renderToStaticMarkup(await ContractCashPosition({ workspaceId: "synthetic", clientId: "client", details: true }))),
    invoice: text(renderToStaticMarkup(await InvoiceBalance({ engagementId: id(1), invoiceId: id(2) }))),
  };
}

describe("the same balance on every screen", () => {
  it("calls a credit larger than the invoice a credit balance, and never asks for a refund", async () => {
    const page = await shown([["credit", "110.00"]]);
    expect(page.contract).toContain("Credit balance, to be reviewed $10.00");
    expect(page.settlement).toContain("INV-7: Credit balance of $10.00. Credits and adjustments are more than the invoice. Review the credit.");
    expect(page.workspace).toContain("$10.00 credit balance, to be reviewed");
    expect(page.client).toContain("$10.00 credit balance, to be reviewed");
    expect(page.invoice).toContain("credit balance of $10.00;");
    for (const [name, text] of Object.entries(page)) expect(text, name).not.toMatch(/overpaid|to be returned|record a refund/i);
  });

  it("still asks for cash received over the balance to be returned", async () => {
    const page = await shown([["payment", "100.00"], ["credit", "20.00"]]);
    expect(page.contract).toContain("Overpaid, to be returned $20.00");
    expect(page.settlement).toContain("INV-7: Overpaid by $20.00. Record a refund when it is returned.");
    expect(page.workspace).toContain("$20.00 overpaid, to be returned");
    expect(page.client).toContain("$20.00 overpaid, to be returned");
    expect(page.invoice).toContain("overpaid by $20.00;");
    for (const [name, text] of Object.entries(page)) expect(text, name).not.toMatch(/credit balance/i);
  });

  it("shows both amounts when an invoice has both", async () => {
    const page = await shown([["credit", "110.00"], ["payment", "50.00"]]);
    for (const [name, text] of Object.entries(page)) {
      expect(text, name).toMatch(/\$50\.00/);
      expect(text, name).toMatch(/\$10\.00 credit balance|credit balance,? (of|to be reviewed) \$10\.00/i);
    }
  });

  it("names a credit balance on an invoice that states no currency", async () => {
    const [position] = settlementPosition(contract([["credit", "110.00"]]));
    mocks.cash.mockResolvedValue({ rows: [{ id: id(2), engagement_id: id(1), client_id: "client", due_date: null, updated_at: issued }], positions: [{ ...position, currency: "unassessed", clientId: "client", dueOn: null }], restrictedIds: [], unreadIds: [], failed: false });
    const html = renderToStaticMarkup(await ContractCashPosition({ workspaceId: "synthetic", details: true }));
    expect(html).toContain("INV-7: no currency stated. Credit balance of 10.00;");
    expect(html).not.toMatch(/overpaid/i);
  });

  it("asks before a credit larger than the invoice is saved, in the same words", async () => {
    const state = contract([]);
    state.originalDocumentIds = [id(3)];
    state.documents = [{ id: id(3), title: "Bank notice", checksum: "a".repeat(64) }];
    render(<ContractManagement userId="planner" initial={state} />);
    fireEvent.click(screen.getByRole("button", { name: "Settlement" }));
    const form = document.querySelector<HTMLFormElement>("form")!;
    for (const [name, value] of Object.entries({ invoiceId: `outgoing:${id(2)}`, kind: "credit", sourceKey: "CREDIT-1", date: "2026-09-02", amount: "110.00", sourceReference: "Credit note", documentId: id(3) })) fireEvent.change(form.querySelector(`[name="${name}"]`)!, { target: { value } });
    fireEvent.submit(form);
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Saving this leaves a credit balance of $10.00.");
    expect(dialog).not.toHaveTextContent(/overpaid/i);
  });
});
