import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InvoiceRecordComposer } from "@/components/invoicing/invoice-record-composer";
import { InvoiceStatusAdvanceButton } from "@/components/invoicing/invoice-status-advance-button";
import type { WorkspaceCalendar } from "@/lib/time/workspace-calendar";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
const WORKSPACE = "11111111-1111-4111-8111-111111111111";
const INVOICE = "99999999-9999-4999-8999-999999999999";
const PACIFIC: WorkspaceCalendar = { timeZone: "America/Los_Angeles", source: "workspace_setting" };
const FALLBACK: WorkspaceCalendar = { timeZone: "UTC", source: "utc_fallback" };
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(new Date("2026-12-15T06:36:00Z"));
  // Force a UTC browser even on a developer machine in another zone. Intl's
  // explicit-zone formatting remains real, including daylight saving rules.
  const resolved = Intl.DateTimeFormat.prototype.resolvedOptions;
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockImplementation(function (this: Intl.DateTimeFormat) {
    return { ...resolved.call(this), timeZone: "UTC" };
  });
  fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({}) }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function payment(calendar: WorkspaceCalendar | null = PACIFIC) {
  return <InvoiceStatusAdvanceButton invoiceId={INVOICE} workspaceId={WORKSPACE} currentStatus="approved_for_payment" canWrite workspaceCalendar={calendar} />;
}
function openPayment() {
  fireEvent.click(screen.getByRole("button", { name: "Mark paid" }));
  return screen.getByLabelText("Payment date") as HTMLInputElement;
}
function postBody() {
  const call = fetchMock.mock.calls.find(([, init]) => init?.method === "POST" || init?.method === "PATCH") as [string, RequestInit];
  expect(call).toBeDefined();
  return JSON.parse(String(call[1].body));
}
function refocusAt(instant: string) {
  vi.setSystemTime(new Date(instant));
  act(() => window.dispatchEvent(new Event("focus")));
}
function composer(calendar: WorkspaceCalendar | null = PACIFIC) {
  return <InvoiceRecordComposer workspaceId={WORKSPACE} workspaceCalendar={calendar} projects={[]} canWrite defaultInvoiceNumber="INV-2A" defaultAmount="100" resubmits={{ invoiceId: INVOICE, invoiceNumber: "INV-2" }} />;
}
function reachInvoiceDate() {
  for (let index = 0; index < 3; index += 1) fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
  return screen.getByLabelText("Invoice date");
}

// Blind category: jsdom does not prove native picker validation, browser layout,
// database custody or API permission/date checks. The page suites cover the
// workspace read and propagation; the lead owns API and real-browser evidence.
describe("reimbursement payment dates use the workspace calendar", () => {
  it.each([
    [PACIFIC, "2026-12-14", "America/Los_Angeles"],
    [{ timeZone: "Asia/Tokyo", source: "workspace_setting" } as WorkspaceCalendar, "2026-12-15", "Asia/Tokyo"],
    [FALLBACK, "2026-12-15", "UTC, no workspace time zone set"],
  ])("defaults and limits payment on %j to %s", async (calendar, day, label) => {
    render(payment(calendar));
    const date = openPayment();
    expect(date).toHaveValue(day);
    expect(date).toHaveAttribute("max", day);
    expect(date).toHaveAccessibleDescription(`Dates use ${label}.`);
    fireEvent.click(screen.getByRole("button", { name: "Mark paid" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(postBody()).toEqual({ workspaceId: WORKSPACE, status: "paid", paidDate: day });
  });

  it("opens payment on the current workspace day after the page crosses midnight", () => {
    render(payment());
    vi.setSystemTime(new Date("2026-12-15T08:01:00Z"));
    const date = openPayment();
    expect(date).toHaveValue("2026-12-15");
    expect(date).toHaveAttribute("max", "2026-12-15");
  });

  it("refreshes an open automatic payment date and maximum at workspace midnight", () => {
    render(payment());
    const date = openPayment();
    refocusAt("2026-12-15T08:01:00Z");
    expect(date).toHaveValue("2026-12-15");
    expect(date).toHaveAttribute("max", "2026-12-15");
  });

  it("refreshes the payment date when staff focus the field before the next clock tick", () => {
    vi.setSystemTime(new Date("2026-12-15T07:59:59Z"));
    render(payment());
    const date = openPayment();
    act(() => date.blur());
    vi.setSystemTime(new Date("2026-12-15T08:00:01Z"));
    expect(date).toHaveValue("2026-12-14");
    act(() => date.focus());
    expect(date).toHaveFocus();
    expect(date).toHaveValue("2026-12-15");
    expect(date).toHaveAttribute("max", "2026-12-15");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reads a changed workspace zone without waiting for the clock", () => {
    const view = render(payment());
    const date = openPayment();
    expect(date).toHaveValue("2026-12-14");
    view.rerender(payment(FALLBACK));
    expect(date).toHaveValue("2026-12-15");
    expect(date).toHaveAttribute("max", "2026-12-15");
    view.rerender(payment());
    expect(date).toHaveValue("2026-12-14");
  });

  it("updates the payment day on return to a sleeping form", () => {
    render(payment());
    const date = openPayment();
    vi.setSystemTime(new Date("2026-12-15T08:01:00Z"));
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(date).toHaveValue("2026-12-15");
  });

  it("only watches for midnight while recording payment", () => {
    const timers = vi.getTimerCount();
    render(payment());
    expect(vi.getTimerCount()).toBe(timers);
    openPayment();
    expect(vi.getTimerCount()).toBe(timers + 1);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(vi.getTimerCount()).toBe(timers);
  });

  it("refreshes a visible open payment form without a focus event", () => {
    vi.setSystemTime(new Date("2026-12-15T07:59:50Z"));
    render(payment());
    const date = openPayment();
    act(() => vi.advanceTimersByTime(30_000));
    expect(date).toHaveValue("2026-12-15");
    expect(date).toHaveAttribute("max", "2026-12-15");
  });

  it("preserves a typed payment date while its maximum advances", async () => {
    render(payment());
    const date = openPayment();
    fireEvent.change(date, { target: { value: "2026-12-12" } });
    refocusAt("2026-12-15T08:01:00Z");
    expect(date).toHaveValue("2026-12-12");
    expect(date).toHaveAttribute("max", "2026-12-15");
    fireEvent.click(screen.getByRole("button", { name: "Mark paid" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(postBody().paidDate).toBe("2026-12-12");
  });

  it("asks staff to check the changed payment day before saving", async () => {
    render(payment());
    const date = openPayment();
    vi.setSystemTime(new Date("2026-12-15T08:01:00Z"));
    expect(date).toHaveValue("2026-12-14");
    fireEvent.submit(date.closest("form")!);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Check the payment date");
    expect(date).toHaveValue("2026-12-15");
    fireEvent.submit(date.closest("form")!);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(postBody().paidDate).toBe("2026-12-15");
  });

  it("refuses unavailable calendars without hiding rejection or leaking a raw error", () => {
    render(payment(null));
    expect(screen.getByRole("button", { name: "Mark paid" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Mark rejected" })).toBeEnabled();
    expect(screen.getByText("The workspace calendar is unavailable. Reload before recording payment.")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses payment if its calendar becomes unavailable while the form is open", () => {
    const view = render(payment());
    openPayment();
    view.rerender(payment(null));
    expect(screen.getByRole("button", { name: "Mark paid" })).toBeDisabled();
    fireEvent.submit(screen.getByLabelText("Payment date").closest("form")!);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("The workspace calendar is unavailable.");
  });

  it("refuses a retained payment retry if its calendar becomes unavailable", async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 422, json: async () => ({
      code: "over_award_ceiling", overCeilingReview: { requestId: INVOICE, awardId: "award-1", gross: 100.01, ceiling: 100, claimedAfter: 100.01 },
    }) });
    const view = render(payment());
    openPayment();
    fireEvent.click(screen.getByRole("button", { name: "Mark paid" }));
    const note = await screen.findByRole("textbox");
    fireEvent.change(note, { target: { value: "Retained payment explanation" } });
    view.rerender(payment(null));
    fireEvent.click(screen.getByRole("button", { name: "Save with note" }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText("The workspace calendar is unavailable. Reload before recording payment.", { selector: '[role="alert"]' })).toBeInTheDocument();
  });

  it("does not restore a cleared payment date at midnight", () => {
    render(payment());
    const date = openPayment();
    fireEvent.change(date, { target: { value: "" } });
    refocusAt("2026-12-15T08:01:00Z");
    expect(date).toHaveValue("");
    fireEvent.submit(date.closest("form")!);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Enter the payment date.");
  });
});

describe("resubmission invoice dates use the workspace calendar", () => {
  it.each([
    [PACIFIC, "2026-12-14", "America/Los_Angeles"],
    [{ timeZone: "Asia/Tokyo", source: "home_country" } as WorkspaceCalendar, "2026-12-15", "Asia/Tokyo"],
    [FALLBACK, "2026-12-15", "UTC, no workspace time zone set"],
  ])("defaults the resubmission on %j to %s", async (calendar, day, label) => {
    render(composer(calendar));
    expect(reachInvoiceDate()).toHaveValue(day);
    expect(screen.getByText(`Dates use ${label}.`)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save the invoice record" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(postBody()).toMatchObject({ invoiceDate: day, resubmitsInvoiceId: INVOICE });
  });

  it("refreshes the resubmission date when staff focus the field before the next clock tick", () => {
    vi.setSystemTime(new Date("2026-12-15T07:59:59Z"));
    render(composer());
    const date = reachInvoiceDate();
    act(() => date.blur());
    vi.setSystemTime(new Date("2026-12-15T08:00:01Z"));
    expect(date).toHaveValue("2026-12-14");
    act(() => date.focus());
    expect(date).toHaveFocus();
    expect(date).toHaveValue("2026-12-15");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("updates an open automatic resubmission at workspace midnight", () => {
    render(composer());
    const date = reachInvoiceDate();
    expect(date).toHaveValue("2026-12-14");
    refocusAt("2026-12-15T08:01:00Z");
    expect(date).toHaveValue("2026-12-15");
  });

  it("preserves a typed resubmission date across midnight and calendar changes", async () => {
    const view = render(composer());
    const date = reachInvoiceDate();
    fireEvent.change(date, { target: { value: "2026-12-12" } });
    refocusAt("2026-12-15T08:01:00Z");
    view.rerender(composer(FALLBACK));
    expect(screen.getByLabelText("Invoice date")).toHaveValue("2026-12-12");
    fireEvent.click(screen.getByRole("button", { name: "Save the invoice record" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(postBody().invoiceDate).toBe("2026-12-12");
  });

  it("asks staff to check the changed resubmission day before saving", async () => {
    render(composer());
    const date = reachInvoiceDate();
    expect(date).toHaveValue("2026-12-14");
    vi.setSystemTime(new Date("2026-12-15T08:01:00Z"));
    fireEvent.click(screen.getByRole("button", { name: "Save the invoice record" }));
    await screen.findByText(/Check the invoice date and save again/);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(date).toHaveValue("2026-12-15");
    fireEvent.click(screen.getByRole("button", { name: "Save the invoice record" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(postBody().invoiceDate).toBe("2026-12-15");
  });

  it("keeps a cleared resubmission date empty instead of restoring today's default", async () => {
    render(composer());
    const date = reachInvoiceDate();
    fireEvent.change(date, { target: { value: "" } });
    refocusAt("2026-12-15T08:01:00Z");
    expect(date).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: "Save the invoice record" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(postBody()).not.toHaveProperty("invoiceDate");
  });

  it("leaves a resubmission blank when the workspace calendar cannot be read", () => {
    render(composer(null));
    expect(reachInvoiceDate()).toHaveValue("");
    expect(screen.getByText(/The workspace calendar is unavailable. Enter the invoice date/)).toBeInTheDocument();
  });
});
