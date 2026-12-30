import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import definitions from "../../../schemas/proven_job_definitions.v1.json";

const refreshMock = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: refreshMock }) }));

import { InvoiceStatusAdvanceButton } from "@/components/invoicing/invoice-status-advance-button";
import { FundingAwardCloseoutPanel } from "@/components/grants/funding-award-closeout-control";
import { resubmissionInvoiceNumber } from "@/app/(app)/invoicing/_components/invoicing-page-helpers";
import { requestCostsBeforeObligation } from "@/lib/invoicing/request-dates";
import { buildAwardDrawdownLedger, type DrawdownInvoiceLike } from "@/lib/invoicing/drawdown-ledger";
import {
  buildReimbursementWorksheetHtml,
  orderResubmissionsAfterOriginals,
  summarizeWorksheetCostEntries,
} from "@/lib/invoicing/reimbursement-worksheet";
import { resolveReimbursementProfile } from "@/lib/invoicing/reimbursement-profile-binding";

/**
 * The screens and documents for reimbursement request custody
 * (KI-2026-11-16-130, -135, -136, -139; KL-2026-09-04-024). The database rules
 * are proved live in award-reimbursement-custody-rls.test.ts; these check that
 * the planner is asked for what the rules require and that the worksheet
 * prints what was recorded, with "Not recorded" for what was not.
 */

const reviewedAt = "2026-12-29T20:00:00.123456+00:00";
const WORKSPACE = "11111111-1111-4111-8111-111111111111";
const INVOICE = "99999999-9999-4999-8999-999999999999";

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({}) }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

function sentBody(): Record<string, unknown> {
  const [url, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
  expect(url).toBe(`/api/invoicing/invoices/${INVOICE}`);
  return JSON.parse(String(init.body));
}

describe("the request status control", () => {
  // Exercise each declared transition through the rendered button. A shared
  // mistake in the definition and its example would pass a record-only test.
  it("can send every step in all three award demonstration histories", async () => {
    const rule = definitions.jobs.find((job) => job.id === "grant-award-to-reimbursement-record-in-three-places")?.award;
    if (!rule) throw new Error("Missing award demonstration");
    const labels: Record<string, string> = rule.controls.moves;
    expect(rule.fixed.requests.map((request) => request.number)).toEqual(["INV-1", "INV-2", "INV-2A"]);
    for (const { number, path } of rule.fixed.requests) {
      expect(path[0]).toBe("draft");
      expect(path.at(-1)).toBe(number === "INV-2" ? "rejected" : "paid");
      for (const [index, to] of path.slice(1).entries()) {
        const from = path[index];
        const { unmount } = render(
          <InvoiceStatusAdvanceButton workspaceCalendar={{ timeZone: "UTC", source: "utc_fallback" }} invoiceId={INVOICE} workspaceId={WORKSPACE} updatedAt={reviewedAt} currentStatus={from} canWrite />
        );
        const click = () => fireEvent.click(screen.getByRole("button", { name: labels[to] }));
        fetchMock.mockClear();
        click();
        if (to === "rejected") {
          fireEvent.change(screen.getByLabelText("Reason the funder gave (required)"), { target: { value: "Missing progress report" } });
          click();
        } else if (to === "paid") {
          fireEvent.change(screen.getByLabelText("Payment date"), { target: { value: "2026-11-20" } });
          click();
        }
        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
        expect(sentBody(), `${number} from ${from}`).toMatchObject({ workspaceId: WORKSPACE, status: to });
        if (to === "submitted" || to === "internal_review") expect(sentBody().reviewedAt).toBe(reviewedAt);
        unmount();
      }
    }
  });

  it("carries the figures the planner reviewed into the note printed on the worksheet", async () => {
    const review = { requestId: INVOICE, awardId: "award-1", gross: 100.01, ceiling: 100, claimedAfter: 100.01 };
    fetchMock.mockResolvedValueOnce({ ok: false, status: 422, json: async () => ({
      code: "over_award_ceiling", error: "One cent over the ceiling.", overCeilingReview: review,
    }) });
    const button = (updatedAt: string) => <InvoiceStatusAdvanceButton workspaceCalendar={{ timeZone: "UTC", source: "utc_fallback" }} invoiceId={INVOICE} workspaceId={WORKSPACE} updatedAt={updatedAt} currentStatus="draft" canWrite />;
    const view = render(button(reviewedAt));
    fireEvent.click(screen.getByRole("button", { name: "Move to internal review" }));
    const message = await screen.findByLabelText(/Why claim above the award .*appears on the worksheet/);
    expect(refreshMock).not.toHaveBeenCalled();
    await waitFor(() => expect(message).toHaveFocus());
    view.rerender(button("2026-12-29T20:00:00.123457+00:00"));
    fireEvent.change(message, { target: { value: "  See agreement 3  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save with note" }));
    await waitFor(() => expect(refreshMock).toHaveBeenCalledTimes(1));
    expect(sentBody()).toEqual({ workspaceId: WORKSPACE, status: "internal_review", reviewedAt, overCeilingReview: review, overCeilingNote: "See agreement 3" });
  });

  it("does not offer stale terms when a race needs another review", async () => {
    const review = { requestId: INVOICE, awardId: "award-1", gross: 100.01, ceiling: 100, claimedAfter: 110.01 };
    const answer = (status: number, body: object) => ({ ok: false, status, json: async () => body });
    fetchMock.mockResolvedValueOnce(answer(422, { code: "over_award_ceiling", error: "Try the action again to review the current figures." }))
      .mockResolvedValueOnce(answer(422, { code: "over_award_ceiling", overCeilingReview: review, error: "Review this amount." }))
      .mockResolvedValueOnce(answer(409, { error: "The request changed again." }))
      .mockResolvedValueOnce(answer(422, { code: "over_award_ceiling", overCeilingReview: { ...review, claimedAfter: 120 }, error: "Updated figures." }));
    render(<InvoiceStatusAdvanceButton workspaceCalendar={{ timeZone: "UTC", source: "utc_fallback" }} invoiceId={INVOICE} workspaceId={WORKSPACE} updatedAt={reviewedAt} currentStatus="draft" canWrite />);
    const retry = () => fireEvent.click(screen.getByRole("button", { name: "Move to internal review" }));
    retry();
    expect(await screen.findByRole("alert")).toHaveTextContent("Try the action again");
    expect(screen.queryByRole("textbox")).toBeNull();
    retry();
    fireEvent.change(await screen.findByRole("textbox"), { target: { value: "First review" } });
    fireEvent.click(screen.getByRole("button", { name: "Save with note" }));
    expect(await screen.findByText("The request changed again.")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(refreshMock).not.toHaveBeenCalled();
    retry();
    expect(await screen.findByRole("textbox")).toHaveValue("");
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Fresh review" } });
    fireEvent.click(screen.getByRole("button", { name: "Save with note" }));
    await waitFor(() => expect(refreshMock).toHaveBeenCalledTimes(1));
    expect(sentBody()).toMatchObject({ overCeilingNote: "Fresh review", overCeilingReview: { ...review, claimedAfter: 120 } });
  });

  // Walk defect 254: the saving button is disabled, and the last move removes
  // it, so a keyboard user was sent to the top of the page.
  it("keeps keyboard focus on the request after a move, including the last one", async () => {
    const calendar = { timeZone: "UTC", source: "utc_fallback" } as const;
    const show = (currentStatus: string) => <InvoiceStatusAdvanceButton workspaceCalendar={calendar} invoiceId={INVOICE} workspaceId={WORKSPACE} updatedAt={reviewedAt} currentStatus={currentStatus} canWrite />;
    const { rerender } = render(show("draft"));
    const group = screen.getByRole("group", { name: "Request status" });
    expect(group).not.toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Move to internal review" }));
    await waitFor(() => expect(group).toHaveFocus());
    expect(screen.getByRole("status")).toHaveTextContent("Moved to internal review.");

    rerender(show("approved_for_payment"));
    fireEvent.click(screen.getByRole("button", { name: "Mark paid" }));
    fireEvent.change(screen.getByLabelText("Payment date"), { target: { value: "2026-11-02" } });
    fireEvent.click(screen.getByRole("button", { name: "Mark paid" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Marked paid on 2026-11-02."));
    // The page reloads the row as paid, which has no next move.
    rerender(show("paid"));
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Marked paid on 2026-11-02.");
    expect(screen.getByRole("group", { name: "Request status" })).toHaveFocus();
  });

  // Review of 254: a slow save pulled focus back from wherever the user had gone, and their typing with it.
  it("leaves focus where the user went during a slow save", async () => {
    render(<>
      <input aria-label="Another request" />
      <InvoiceStatusAdvanceButton workspaceCalendar={{ timeZone: "UTC", source: "utc_fallback" }} invoiceId={INVOICE} workspaceId={WORKSPACE} updatedAt={reviewedAt} currentStatus="draft" canWrite />
    </>);
    fireEvent.click(screen.getByRole("button", { name: "Move to internal review" }));
    screen.getByLabelText("Another request").focus();
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Moved to internal review."));
    expect(screen.getByLabelText("Another request")).toHaveFocus();
  });

  it("shows nothing for a paid request that was not just moved", () => {
    const { container } = render(<InvoiceStatusAdvanceButton workspaceCalendar={{ timeZone: "UTC", source: "utc_fallback" }} invoiceId={INVOICE} workspaceId={WORKSPACE} currentStatus="paid" canWrite />);
    expect(container).toBeEmptyDOMElement();
  });

  it("asks for the payment date before marking an approved request paid", async () => {
    render(<InvoiceStatusAdvanceButton workspaceCalendar={{ timeZone: "UTC", source: "utc_fallback" }} invoiceId={INVOICE} workspaceId={WORKSPACE} currentStatus="approved_for_payment" canWrite />);
    fireEvent.click(screen.getByRole("button", { name: "Mark paid" }));
    expect(fetchMock).not.toHaveBeenCalled();
    const date = screen.getByLabelText("Payment date");
    expect(date).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("group", { name: "Request status" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Mark paid" }));
    // Prefilled on the explicitly supplied workspace calendar.
    expect((screen.getByLabelText("Payment date") as HTMLInputElement).value).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    fireEvent.change(screen.getByLabelText("Payment date"), { target: { value: "2026-11-02" } });
    fireEvent.click(screen.getByRole("button", { name: "Mark paid" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(sentBody()).toEqual({ workspaceId: WORKSPACE, status: "paid", paidDate: "2026-11-02" });
  });

  it("asks for the funder's reason before marking a submitted request rejected", async () => {
    render(<InvoiceStatusAdvanceButton workspaceCalendar={{ timeZone: "UTC", source: "utc_fallback" }} invoiceId={INVOICE} workspaceId={WORKSPACE} currentStatus="submitted" canWrite />);
    fireEvent.click(screen.getByRole("button", { name: "Mark rejected" }));
    expect(screen.getByLabelText("Reason the funder gave (required)")).toHaveFocus();
    fireEvent.change(screen.getByLabelText("Reason the funder gave (required)"), { target: { value: "  Revise the invoice date  " } });
    fireEvent.click(screen.getByRole("button", { name: "Mark rejected" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(sentBody()).toEqual({ workspaceId: WORKSPACE, status: "rejected", rejectionReason: "Revise the invoice date" });
  });

  it("offers rejection only on submitted and approved requests", () => {
    for (const status of ["draft", "internal_review"]) {
      const { unmount } = render(<InvoiceStatusAdvanceButton workspaceCalendar={{ timeZone: "UTC", source: "utc_fallback" }} invoiceId={INVOICE} workspaceId={WORKSPACE} currentStatus={status} canWrite />);
      expect(screen.queryByRole("button", { name: "Mark rejected" })).toBeNull();
      unmount();
    }
    const { unmount } = render(<InvoiceStatusAdvanceButton workspaceCalendar={{ timeZone: "UTC", source: "utc_fallback" }} invoiceId={INVOICE} workspaceId={WORKSPACE} currentStatus="approved_for_payment" canWrite />);
    expect(screen.getByRole("button", { name: "Mark rejected" })).toBeInTheDocument();
    unmount();
  });

  it("offers Resubmit on a rejected request with none yet, and nothing on a paid one", () => {
    const { unmount } = render(<InvoiceStatusAdvanceButton workspaceCalendar={{ timeZone: "UTC", source: "utc_fallback" }} invoiceId={INVOICE} workspaceId={WORKSPACE} currentStatus="rejected" canWrite canResubmit />);
    expect(screen.getByRole("link", { name: "Resubmit" })).toHaveAttribute("href", `/invoicing?resubmit=${INVOICE}#record-invoice`);
    unmount();
    const second = render(<InvoiceStatusAdvanceButton workspaceCalendar={{ timeZone: "UTC", source: "utc_fallback" }} invoiceId={INVOICE} workspaceId={WORKSPACE} currentStatus="rejected" canWrite canResubmit={false} />);
    expect(second.container).toBeEmptyDOMElement();
    second.unmount();
    const paid = render(<InvoiceStatusAdvanceButton workspaceCalendar={{ timeZone: "UTC", source: "utc_fallback" }} invoiceId={INVOICE} workspaceId={WORKSPACE} currentStatus="paid" canWrite canResubmit />);
    expect(paid.container).toBeEmptyDOMElement();
  });

  it("shows the server's refusal instead of claiming the move", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, json: async () => ({ error: "A request is marked paid only after it is approved for payment" }) });
    render(<InvoiceStatusAdvanceButton workspaceCalendar={{ timeZone: "UTC", source: "utc_fallback" }} invoiceId={INVOICE} workspaceId={WORKSPACE} currentStatus="submitted" canWrite />);
    fireEvent.click(screen.getByRole("button", { name: "Mark approved for payment" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("A request is marked paid only after it is approved for payment");
    expect(refreshMock).not.toHaveBeenCalled();
  });
});

describe("a resubmission's number", () => {
  it.each([
    ["INV-2", "INV-2A"],
    ["1", "1A"],
    ["1A", "1B"],
    ["2026-14B", "2026-14C"],
    ["E-DUP", "E-DUPA"],
    ["7Z", "7ZA"],
  ])("%s becomes %s", (rejected, next) => {
    expect(resubmissionInvoiceNumber(rejected)).toBe(next);
  });
});

describe("costs before the award was obligated", () => {
  it("warns on a period that starts before the obligated date, and on an earlier invoice date with no period", () => {
    expect(requestCostsBeforeObligation({ obligatedOn: "2026-06-30", periodStart: "2026-06-29", invoiceDate: "2026-07-15" })).toHaveLength(1);
    expect(requestCostsBeforeObligation({ obligatedOn: "2026-06-30", periodStart: null, invoiceDate: "2026-01-15" })[0].message).toBe(
      "This request is dated Jan 15, 2026, before the award was obligated on Jun 30, 2026. Costs before that date are generally not reimbursable unless the agreement allows them."
    );
  });

  it("stays quiet on the obligated day itself, after it, and when no date is recorded", () => {
    expect(requestCostsBeforeObligation({ obligatedOn: "2026-06-30", periodStart: "2026-06-30", invoiceDate: null })).toEqual([]);
    expect(requestCostsBeforeObligation({ obligatedOn: null, periodStart: "2020-01-01", invoiceDate: null })).toEqual([]);
    expect(requestCostsBeforeObligation({ obligatedOn: "2026-06-30", periodStart: null, invoiceDate: null })).toEqual([]);
  });
});

const INVOICES: DrawdownInvoiceLike[] = [
  { id: "r-1", invoice_number: "INV-1", status: "paid", amount: "60000.00", retention_percent: 0, retention_amount: 0, invoice_date: "2026-02-01", paid_date: "2026-03-01" },
  { id: "r-2", invoice_number: "INV-2", status: "rejected", amount: "45000.00", retention_percent: 0, retention_amount: 0, invoice_date: "2026-03-01", rejection_reason: "Revise the invoice date" },
  { id: "r-3", invoice_number: "INV-3", status: "paid", amount: "10000.00", retention_percent: 0, retention_amount: 0, invoice_date: "2026-03-05", paid_date: null },
  { id: "r-2a", invoice_number: "INV-2A", status: "paid", amount: "45000.00", retention_percent: 0, retention_amount: 0, invoice_date: "2026-04-01", paid_date: "2026-04-20", resubmits_invoice_id: "r-2" },
];

function worksheet(award: Parameters<typeof buildReimbursementWorksheetHtml>[0]["award"]) {
  const built = buildAwardDrawdownLedger({
    award: { awarded_amount: "200000.00", match_amount: "0", match_posture: "not_required" },
    invoiceRead: { ok: true, invoices: INVOICES },
  });
  if (!built.ok) throw new Error("ledger failed");
  const profile = resolveReimbursementProfile({ workspaceJurisdiction: null });
  if (profile.kind !== "resolved") throw new Error("profile failed");
  return {
    html: buildReimbursementWorksheetHtml({
      workspace: { name: "Synthetic county" },
      award,
      period: null,
      ledger: built.ledger,
      profile: profile.binding,
      costs: summarizeWorksheetCostEntries({ ok: true, entries: [] }),
    }),
    lines: built.ledger.lines,
  };
}

describe("the worksheet", () => {
  it("lists a resubmission right after the request it replaces", () => {
    const { lines } = worksheet({ title: "Award" });
    expect(orderResubmissionsAfterOriginals(lines).map((line) => line.invoiceNumber)).toEqual(["INV-1", "INV-2", "INV-2A", "INV-3"]);
  });

  it("prints the payment date, the rejection reason and what a resubmission replaces", () => {
    const { html } = worksheet({ title: "Award" });
    const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    expect(text).toContain("INV-2 Rejected Revise the invoice date");
    expect(text).toContain("INV-2A resubmits INV-2 Paid 2026-04-01");
    expect(text).toContain("2026-04-20");
    expect(text).toMatch(/INV-3 Paid 2026-03-05 Not recorded Not recorded/);
    // The rendered table, not only the helper: INV-2A sits under INV-2, above INV-3.
    const rows = ["<td>INV-1<", "<td>INV-2<", "<td>INV-2A<", "<td>INV-3<"].map((cell) => html.indexOf(cell));
    expect(rows.every((at) => at > -1)).toBe(true);
    expect([...rows].sort((a, b) => a - b)).toEqual(rows);
  });

  it("prints the obligated date, and Not recorded when there is none", () => {
    expect(worksheet({ title: "Award", obligatedOn: "2026-01-20" }).html).toMatch(/Obligated, authorized or allocated on[\s\S]*?<td class="num">2026-01-20<\/td>/);
    expect(worksheet({ title: "Award", obligatedOn: null }).html).toMatch(/Obligated, authorized or allocated on[\s\S]*?<td class="num">Not recorded<\/td>/);
  });

  it("states a close with the balance released, and the amount released", () => {
    const { html } = worksheet({
      title: "Award",
      closure: { basis: "reconciled_with_balance", closedOn: "2026-11-16", note: "Finished under budget", releasedAmount: 85000 },
    });
    expect(html).toMatch(/Award close-out[\s\S]*?closed 2026-11-16: Finished under budget[\s\S]*?Closed with balance released/);
    expect(html).toMatch(/Balance released at close-out[\s\S]*?\$85,000\.00/);
  });

  it("prints no close-out lines for an open award", () => {
    const { html } = worksheet({ title: "Award", closure: null });
    expect(html).not.toContain("Award close-out");
    expect(html).not.toContain("Balance released");
  });
});

describe("the close-out panel", () => {
  it("sends a close with the balance released when the planner says the award finished under its ceiling", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ awardId: "award-1", closureBasis: "reconciled_with_balance", closedAt: "2026-11-17T03:00:00.000Z", releasedAmount: 600000, coverage: null }),
    });
    render(<FundingAwardCloseoutPanel projectName="Synthetic corridor" awards={[{ id: "award-1", title: "Synthetic award", spendingStatus: "active" }]} canClose />);
    fireEvent.click(screen.getByRole("button", { name: "Close out award" }));
    fireEvent.click(screen.getByLabelText(/Under the ceiling/));
    expect(screen.getByLabelText("Close-out note (required)")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Close-out note (required)"), { target: { value: "Finished under budget" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm close-out" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/funding-awards/award-1/closeout");
    expect(JSON.parse(String(init.body))).toEqual({ notes: "Finished under budget", basis: "reconciled_with_balance" });
    expect(await screen.findByText("$600,000.00 recorded as released.")).toBeInTheDocument();
  });

  it("shows an open-request refusal in the server's words, not as a coverage shortfall", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 422,
      json: async () => ({
        error: "Close-out needs every linked request paid or rejected",
        details: "1 linked request is still a draft, in review, submitted or approved for payment.",
        openCount: 1,
        coverage: { awardedAmount: 1000, paidAmount: 1000, outstandingAmount: 0, invoiceStatusBreakdown: { paidCount: 1, paidAmount: 1000, activeCount: 0, activeAmount: 0, draftCount: 1, draftAmount: 50 } },
      }),
    });
    render(<FundingAwardCloseoutPanel projectName="Synthetic corridor" awards={[{ id: "award-1", title: "Synthetic award", spendingStatus: "active" }]} canClose />);
    fireEvent.click(screen.getByRole("button", { name: "Close out award" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm close-out" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Close-out needs every linked request paid or rejected");
    expect(alert).not.toHaveTextContent("coverage is short");
  });
});
