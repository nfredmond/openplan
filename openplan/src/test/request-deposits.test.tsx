import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FundingAwardRow } from "@/lib/grants/page-helpers";
import { InvoiceRegisterAmounts } from "@/components/invoicing/invoice-register-amounts";
import { RequestDeposits } from "@/components/invoicing/request-deposits";
import * as entry from "@/lib/invoicing/receipt-entry";
import { depositReferenceTotals, requestPosition, summarizeBillingInvoiceRecords, type RequestReceipt } from "@/lib/invoicing/invoice-records";
import { buildProjectFundingStackSummary } from "@/lib/projects/funding";
import { requestTotals, summarizeAwardBalances, uninvoicedByCurrency } from "@/lib/grants/reimbursement-summary";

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
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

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

it("retains the final correction after 1,000 entries in paid, held and shared-reference totals", () => {
  const rows = Array.from({ length: 1000 }, (_, index) => ({
    ...first, id: String(index), corrects: index ? String(index - 1) : null, amount: "1000",
  }));
  const corrected = { ...first, corrects: "999", amount: "980", disallowed: "20", note: "Excluded costs" };
  const paid = { ...invoice, status: "paid", funding_award_id: "award", request_receipts: [...rows, corrected] };
  expect(depositReferenceTotals([paid]).get("shared")).toBe(BigInt(98000));
  expect(requestPosition(paid)).toMatchObject({ paid: 980, held: 100, disallowed: 20, received: 980 });
  expect(summarizeAwardBalances([{ id: "award", awarded_amount: 1000 }], [paid]))
    .toMatchObject({ coveredPaid: 980, retentionHeld: 100 });
});

it("counts explicit USD exactly like implicit dollars without guessing unresolved award terms", () => {
  const usd = { ...invoice, currency_code: "USD", net_amount: "0" };
  const mixed = [usd, invoice];
  expect(requestTotals(mixed, "received", [])).toEqual({ totals: [{ amount: 800, currency: "USD" }], leftOut: [] });
  expect(requestTotals(mixed, "due", []).totals).toEqual([{ amount: 1200, currency: "USD" }]);
  expect(summarizeBillingInvoiceRecords(mixed).outstandingNetAmount).toEqual(2000);
  expect(requestTotals([{ ...usd, funding_award_id: "award" }], "received", [{ id: "award", latest_handoff_revision_id: "terms" }]).totals).toEqual([]);
  expect(requestTotals([{ ...usd, currency_code: "CAD" }], "received", []).totals).toEqual([]);
  expect(summarizeBillingInvoiceRecords([{ ...usd, handoff_applicable_revision_id: "unknown" }]).totalNetAmount).toBeNaN();
  const award = { id: "award", awarded_amount: "2000.00" };
  const linked = { ...usd, funding_award_id: award.id, project_id: null, invoice_number: null, due_date: null, retention_percent: null };
  expect(summarizeAwardBalances([award], [linked])?.grossClaimedAmount).toBe(1100);
  expect(uninvoicedByCurrency([award as FundingAwardRow], [linked]).totals).toEqual([{ currency: "USD", amount: 900 }]);
  render(<InvoiceRegisterAmounts invoice={usd} />);
  expect(screen.getByText("$1,000.00")).toBeInTheDocument();
});

it("shows history without entry, corrections or retries during the reader upgrade", async () => {
  const key = `request-deposits:${owner}:${invoice.id}`;
  const pending = JSON.stringify({ requestId: crypto.randomUUID(), seen, entry: { rows: [] } });
  localStorage.setItem(key, pending);
  const view = render(<RequestDeposits {...props} />);
  fireEvent.click(screen.getByText(/Deposits ·/));
  expect(await screen.findByText(/read-only until the upgrade is complete/)).toBeVisible();
  expect(screen.getByText("Deposit history")).toBeVisible();
  expect(screen.getByText(/Received so far/)).toHaveTextContent("$400.00");
  expect(screen.queryAllByRole("button", { hidden: true })).toHaveLength(0);
  view.rerender(<RequestDeposits {...props} invoice={{ ...invoice, status: "paid", request_receipts: [] }} />);
  expect(screen.getByText("No deposit detail recorded")).toBeVisible();
  expect(screen.queryByText("Record released retention")).toBeNull();
  expect(localStorage.getItem(key)).toBe(pending);
  expect(fetcher).not.toHaveBeenCalled();
});

it("keeps an unsent draft separate from a held save until the refreshed request is reviewed", async () => {
  vi.spyOn(entry, "RECEIPT_ENTRY_NOTICE", "get").mockReturnValue(null);
  const view = render(<RequestDeposits {...props} />);
  fireEvent.click(screen.getByText(/Deposits ·/));
  fireEvent.click(screen.getByText("Record deposit"));
  fireEvent.change(screen.getByLabelText("Amount received"), { target: { value: "200.00" } });
  const other = { requestId: crypto.randomUUID(), seen, entry: { rows: [{ amount: "400.00" }] } };
  localStorage.setItem(`request-deposits:${owner}:${invoice.id}`, JSON.stringify(other));
  fireEvent.click(screen.getByText("Save entries"));
  const retry = await screen.findByText("Retry save");
  expect(fetcher).not.toHaveBeenCalled();
  fetcher.mockRejectedValueOnce(new Error("lost"));
  fireEvent.click(retry);
  await waitFor(() => expect(retry).toBeEnabled());
  const updatedAt = "2026-04-21T00:00:00Z";
  fetcher.mockResolvedValueOnce(Response.json({ updatedAt }));
  fireEvent.click(retry);
  expect(await screen.findByLabelText("Amount received")).toHaveValue("200.00");
  expect(screen.getByRole("status")).toHaveTextContent(/unsaved/i);
  expect(screen.queryByText("Saved.")).toBeNull();
  expect(screen.getByText("Save entries")).toBeDisabled();
  for (const [, init] of fetcher.mock.calls) expect(JSON.parse(init.body)).toEqual(other);
  view.rerender(<RequestDeposits {...props} invoice={{ ...invoice, updated_at: updatedAt }} />);
  fireEvent.click(screen.getByText("Review complete"));
  expect(fetcher).toHaveBeenCalledTimes(2);
  fetcher.mockResolvedValueOnce(Response.json({ updatedAt }));
  fireEvent.click(screen.getByText("Save entries"));
  await screen.findByText("Saved.");
  expect(JSON.parse(fetcher.mock.calls[2][1].body)).toMatchObject({ seen: updatedAt, entry: { rows: [{ amount: "200.00" }] } });
});

it("keeps the form on refusal, resends a lost response unchanged and stays open across a register refresh", async () => {
  vi.spyOn(entry, "RECEIPT_ENTRY_NOTICE", "get").mockReturnValue(null);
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
