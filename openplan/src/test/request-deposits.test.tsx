import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RequestDeposits } from "@/components/invoicing/request-deposits";
import { depositReferenceTotals, requestPosition, summarizeBillingInvoiceRecords, type RequestReceipt } from "@/lib/invoicing/invoice-records";
import { buildProjectFundingStackSummary } from "@/lib/projects/funding";
import { requestTotals, summarizeAwardBalances } from "@/lib/grants/reimbursement-summary";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
const owner = crypto.randomUUID();
const seen = "2026-04-20T08:04:10.123456+00:00";
const first: RequestReceipt = {
  id: crypto.randomUUID(), kind: "payment", day: "2025-01-02", amount: "400.00", disallowed: "0.00",
  reference: "Shared", note: null, corrects: null, withdrawn: false, reason: null, recorded_at: seen, line: 1,
};
const invoice = { id: crypto.randomUUID(), amount: "1100", retention_amount: "100", updated_at: seen,
  status: "approved_for_payment", request_receipts: [first] };
const props = { calendar: { timeZone: "UTC", source: "workspace_setting" as const }, totals: { [first.id]: "$400.00" }, invoice, owner };
const fetcher = vi.fn();
beforeEach(() => { vi.stubGlobal("fetch", fetcher); fetcher.mockReset(); localStorage.clear(); });
afterEach(() => vi.unstubAllGlobals());

it("applies only current entries, leaves open claims whole and totals shared references across requests", () => {
  const second = { ...first, id: "next", reference: "shared", amount: "580", disallowed: "20" };
  const paid = { ...invoice, status: "paid", request_receipts: [first, second,
    { ...first, id: "correct", corrects: first.id, amount: "399.99", disallowed: "0.01" },
    { ...first, id: "release", kind: "retention" as const, amount: "50", disallowed: "10", reference: null }] };
  expect(requestPosition(paid)).toMatchObject({ paid: 1029.99, held: 40, stillDue: 0, disallowed: 30.01 });
  expect(requestPosition(invoice)).toMatchObject({ paid: 0, received: 400, stillDue: 600 });
  expect(summarizeBillingInvoiceRecords([invoice, paid])).toMatchObject({ paidNetAmount: 1029.99, outstandingNetAmount: 1000, claimedGrossAmount: 2200 });
  expect(requestTotals([invoice, paid], "paid", [])).toMatchObject({ totals: [{ amount: 1029.99 }] });
  expect(depositReferenceTotals([invoice, paid]).get("shared")).toBe(BigInt(137999));
  expect(summarizeAwardBalances([{ id: "award", awarded_amount: 1100 }], [{ ...paid, funding_award_id: "award" }]))
    .toMatchObject({ retentionHeld: 40, coveredPaid: 1029.99, grossClaimedAmount: 1100 });
  const short = { ...paid, funding_award_id: "award", retention_amount: 0, amount: 1000, request_receipts: [first, second] };
  expect(buildProjectFundingStackSummary(null, [{ id: "award", awarded_amount: 1000 }], [], [short]))
    .toMatchObject({ reimbursementStatus: "partially_paid", paidReimbursementAmount: 980, uninvoicedAwardAmount: 0 });
  expect(requestPosition({ ...invoice, request_receipts: [first, { ...first, id: "x", corrects: first.id, withdrawn: true }] }).stillDue).toBe(1000);
});

it("keeps the form on refusal, resends a lost response unchanged and stays open across a register refresh", async () => {
  const view = render(<RequestDeposits {...props} />);
  fireEvent.click(screen.getByText(/Deposits ·/));
  fireEvent.click(screen.getByText("Record deposit"));
  fireEvent.change(screen.getByLabelText("Amount received"), { target: { value: "600.00" } });
  const save = () => fireEvent.click(screen.getByText("Save entries"));
  fetcher.mockResolvedValueOnce(Response.json({ error: "Check the date" }, { status: 422 }));
  save();
  expect(await screen.findByText("Check the date")).toBeInTheDocument();
  expect(screen.getByLabelText("Amount received")).toHaveValue("600.00");
  fetcher.mockRejectedValueOnce(new Error("lost"));
  save();
  fetcher.mockResolvedValueOnce(Response.json({ updatedAt: seen }));
  fireEvent.click(await screen.findByText("Retry save"));
  await waitFor(() => expect(screen.getByText("Saved.")).toBeVisible());
  expect(fetcher.mock.calls[1][1].body).toBe(fetcher.mock.calls[2][1].body);
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toMatchObject({ seen, entry: { rows: [{ amount: "600.00" }] } });
  view.rerender(<RequestDeposits {...props} invoice={{ ...invoice, updated_at: "changed", status: "paid" }} />);
  expect(screen.getByText("Record released retention")).toBeVisible();
});

it("gives viewers history without controls and distinguishes an unreadable ledger from a one-step payment", () => {
  const view = render(<RequestDeposits {...props} owner={undefined} />);
  expect(screen.getByText("Deposit history")).toBeInTheDocument();
  expect(screen.queryByText("Correct")).toBeNull();
  expect(screen.queryByText("Record deposit")).toBeNull();
  view.rerender(<RequestDeposits {...props} invoice={{ ...invoice, request_receipts: undefined }} />);
  expect(screen.getByRole("alert")).toHaveTextContent("could not be loaded");
  view.rerender(<RequestDeposits {...props} invoice={{ ...invoice, status: "paid", request_receipts: [] }} />);
  expect(screen.getByText("No deposit detail recorded")).toBeInTheDocument();
});
