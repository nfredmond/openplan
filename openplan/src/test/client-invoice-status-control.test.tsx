import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  confirmDestructiveAction,
  confirmDialogText,
  declineConfirmation,
} from "./helpers/confirm-dialog";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceCalendar } from "@/lib/time/workspace-calendar";

const refreshMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: refreshMock,
  }),
}));

import { ClientInvoiceStatusControl } from "@/components/invoicing/client-invoice-status-control";

const WORKSPACE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const LOS_ANGELES: WorkspaceCalendar = { timeZone: "America/Los_Angeles", source: "workspace_setting" };

function renderControl(
  status: string,
  canWrite = true,
  overrides: Partial<Parameters<typeof ClientInvoiceStatusControl>[0]> = {}
) {
  return render(
    <ClientInvoiceStatusControl
      workspaceId={WORKSPACE_ID}
      invoiceId="inv-1"
      invoiceNumber="INV-2026-001"
      status={status}
      canWrite={canWrite}
      workspaceCalendar={LOS_ANGELES}
      invoiceDate="2026-11-28"
      dueDate="2027-02-28"
      sentDate={status === "draft" ? null : "2026-12-01"}
      {...overrides}
    />
  );
}

function sentBody(fetchMock: ReturnType<typeof vi.fn>) {
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, { method: string; body: string }];
  expect(url).toBe("/api/invoicing/client-invoices/inv-1");
  expect(init.method).toBe("PATCH");
  return JSON.parse(init.body) as Record<string, unknown>;
}

describe("ClientInvoiceStatusControl", () => {
  beforeEach(() => {
    refreshMock.mockReset();
    // 02:00 UTC on December 25 is still 6 p.m. on December 24 in Los Angeles.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-25T02:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("offers only the next lifecycle step for each status", () => {
    const { unmount } = renderControl("draft");
    expect(screen.getByRole("button", { name: "Mark sent" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark paid" })).toBeNull();
    expect(screen.getByRole("button", { name: "Void…" })).toBeInTheDocument();
    unmount();

    const second = renderControl("sent");
    expect(screen.queryByRole("button", { name: "Mark sent" })).toBeNull();
    expect(screen.getByRole("button", { name: "Mark paid" })).toBeInTheDocument();
    second.unmount();

    const third = renderControl("void");
    expect(screen.queryByRole("button", { name: /Mark|Void/ })).toBeNull();
    third.unmount();

    renderControl("sent", false);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("always links the on-demand PDF for the invoice", () => {
    renderControl("draft", false);
    const link = screen.getByRole("link", { name: "Download PDF" });
    expect(link).toHaveAttribute("href", "/api/invoicing/client-invoices/inv-1/pdf");
  });

  it.each(["2027-01-31",null])("asks about a missing due date before sending (%s)",async(dueDate)=>{
    const request=vi.fn(async()=>({ok:true,json:async()=>({})}));
    vi.stubGlobal("fetch",request);
    renderControl("draft",true,{dueDate:null});
    const send=()=>fireEvent.click(screen.getByRole("button",{name:"Mark sent"}));
    send();
    expect(screen.getByLabelText("Due date")).toBeRequired();
    send();
    expect(request).not.toHaveBeenCalled();
    if(dueDate)fireEvent.change(screen.getByLabelText("Due date"),{target:{value:dueDate}});
    else fireEvent.click(screen.getByLabelText("No due date"));
    send();
    await waitFor(()=>expect(request).toHaveBeenCalledOnce());
    expect(sentBody(request)).toMatchObject({status:"sent",dueDate});
  });

  it("does not offer a due date a contract-billed draft cannot take", async () => {
    const request = vi.fn(async () => ({ ok: true, json: async () => ({}) }));
    vi.stubGlobal("fetch", request);
    renderControl("draft", true, { dueDate: null, dueDateFixed: true });
    fireEvent.click(screen.getByRole("button", { name: "Mark sent" }));
    expect(screen.queryByLabelText("Due date")).toBeNull();
    expect(screen.getByText("No due date. To add one, void this draft and prepare it again under Billing.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Mark sent" }));
    await waitFor(() => expect(request).toHaveBeenCalledOnce());
    expect(sentBody(request)).toEqual({ workspaceId: WORKSPACE_ID, status: "sent", sentDate: "2026-12-24", dueDate: null });
  });

  it("says when it could not check for contract billing, and still asks for a due date", () => {
    renderControl("draft", true, { dueDate: null, dueDateFixed: "unreadable" });
    fireEvent.click(screen.getByRole("button", { name: "Mark sent" }));
    expect(screen.getByLabelText("Due date")).toBeRequired();
    expect(screen.getByText("Could not check whether this invoice was billed from a contract. If it was, choose No due date.")).toBeInTheDocument();
  });

  it("asks for the sent date before sending anything, starting on the workspace's day", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({}) }));
    vi.stubGlobal("fetch", fetchMock);

    renderControl("draft");
    fireEvent.click(screen.getByRole("button", { name: "Mark sent" }));
    expect(fetchMock).not.toHaveBeenCalled();

    // The workspace's December 24, not the December 25 the UTC clock reads.
    const date = screen.getByLabelText("Sent date");
    expect(date).toHaveValue("2026-12-24");
    expect(date).toHaveAttribute("max", "2026-12-24");
    expect(date).toHaveAttribute("min", "2026-11-28");
    expect(screen.getByText("Dates use America/Los_Angeles.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Mark sent" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(sentBody(fetchMock)).toEqual({ workspaceId: WORKSPACE_ID, status: "sent", sentDate: "2026-12-24" });
    await waitFor(() => expect(refreshMock).toHaveBeenCalled());
  });

  it("moves the keyboard to the date, and back to the invoice when the form closes", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({}) })));
    renderControl("sent");
    const invoice = screen.getByRole("group", { name: "Actions for invoice INV-2026-001" });

    fireEvent.click(screen.getByRole("button", { name: "Mark paid" }));
    expect(screen.getByLabelText("Paid date")).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(invoice).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: "Mark paid" }));
    fireEvent.click(screen.getByRole("button", { name: "Mark paid" }));
    await waitFor(() => expect(refreshMock).toHaveBeenCalled());
    await waitFor(() => expect(invoice).toHaveFocus());
  });

  it("sends the sent date the planner entered", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({}) }));
    vi.stubGlobal("fetch", fetchMock);

    renderControl("draft");
    fireEvent.click(screen.getByRole("button", { name: "Mark sent" }));
    fireEvent.change(screen.getByLabelText("Sent date"), { target: { value: "2026-12-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Mark sent" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(sentBody(fetchMock)).toEqual({ workspaceId: WORKSPACE_ID, status: "sent", sentDate: "2026-12-01" });
  });

  it("asks for the invoice date too when the draft has none, starting on the workspace's day", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({}) }));
    vi.stubGlobal("fetch", fetchMock);

    renderControl("draft", true, { invoiceDate: null });
    fireEvent.click(screen.getByRole("button", { name: "Mark sent" }));
    const invoiceDay = screen.getByLabelText("Invoice date");
    expect(invoiceDay).toHaveValue("2026-12-24");
    expect(invoiceDay).toBeRequired();
    fireEvent.change(invoiceDay, { target: { value: "2026-12-20" } });
    expect(screen.getByLabelText("Sent date")).toHaveAttribute("min", "2026-12-20");

    fireEvent.click(screen.getByRole("button", { name: "Mark sent" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(sentBody(fetchMock)).toEqual({ workspaceId: WORKSPACE_ID, status: "sent", sentDate: "2026-12-24", invoiceDate: "2026-12-20" });
  });

  it("does not ask for an invoice date the invoice has, or when it is being marked paid", () => {
    const draft = renderControl("draft");
    fireEvent.click(screen.getByRole("button", { name: "Mark sent" }));
    expect(screen.queryByLabelText("Invoice date")).toBeNull();
    draft.unmount();
    renderControl("sent", true, { invoiceDate: null });
    fireEvent.click(screen.getByRole("button", { name: "Mark paid" }));
    expect(screen.queryByLabelText("Invoice date")).toBeNull();
  });

  it("lets a draft dated after today be marked sent, with no earliest day", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({}) }));
    vi.stubGlobal("fetch", fetchMock);

    renderControl("draft", true, { invoiceDate: "2027-01-01" });
    fireEvent.click(screen.getByRole("button", { name: "Mark sent" }));

    // A min after the max would leave no valid day and block every submit.
    const date = screen.getByLabelText("Sent date") as HTMLInputElement;
    expect(date).not.toHaveAttribute("min");
    expect(date).toHaveAttribute("max", "2026-12-24");
    expect(date.validity.valid).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Mark sent" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(sentBody(fetchMock)).toEqual({ workspaceId: WORKSPACE_ID, status: "sent", sentDate: "2026-12-24" });
  });

  it("keeps an invoice dated today as the earliest sent day", () => {
    renderControl("draft", true, { invoiceDate: "2026-12-24" });
    fireEvent.click(screen.getByRole("button", { name: "Mark sent" }));
    expect(screen.getByLabelText("Sent date")).toHaveAttribute("min", "2026-12-24");
  });

  it("sends the paid date the planner entered, no earlier than the sent date", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({}) }));
    vi.stubGlobal("fetch", fetchMock);

    renderControl("sent");
    fireEvent.click(screen.getByRole("button", { name: "Mark paid" }));
    const date = screen.getByLabelText("Paid date");
    expect(date).toHaveAttribute("min", "2026-12-01");
    expect(date).toHaveAttribute("max", "2026-12-24");
    fireEvent.change(date, { target: { value: "2026-12-15" } });
    fireEvent.click(screen.getByRole("button", { name: "Mark paid" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(sentBody(fetchMock)).toEqual({ workspaceId: WORKSPACE_ID, status: "paid", paidDate: "2026-12-15" });
  });

  it("sends nothing when the planner cancels the date step", () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({}) }));
    vi.stubGlobal("fetch", fetchMock);

    renderControl("sent");
    fireEvent.click(screen.getByRole("button", { name: "Mark paid" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByLabelText("Paid date")).toBeNull();
    expect(screen.getByRole("button", { name: "Mark paid" })).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("waits for a reload when the workspace calendar could not be verified", () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({}) }));
    vi.stubGlobal("fetch", fetchMock);

    renderControl("sent", true, { workspaceCalendar: null });
    const markPaid = screen.getByRole("button", { name: "Mark paid" });
    expect(markPaid).toBeDisabled();
    fireEvent.click(markPaid);
    expect(screen.queryByLabelText("Paid date")).toBeNull();
    expect(screen.getByText("The workspace calendar is unavailable. Reload before marking this invoice.")).toBeInTheDocument();
    // Voiding records no date, so it stays available.
    expect(screen.getByRole("button", { name: "Void…" })).toBeEnabled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("confirms void in the app's own dialog, naming the un-stamping consequence, and respects a decline", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({}) }));
    vi.stubGlobal("fetch", fetchMock);

    renderControl("sent");
    fireEvent.click(screen.getByRole("button", { name: "Void…" }));

    // The wording that used to live in a browser dialog is now on the page,
    // where it can be themed, read by a screen reader, and asserted on as text.
    const copy = await confirmDialogText();
    expect(copy).toContain("INV-2026-001");
    expect(copy).toContain("returns to the unbilled pool");
    expect(copy).toContain("number stays claimed");

    await declineConfirmation();
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Void…" }));
    await confirmDestructiveAction("Void this invoice");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(sentBody(fetchMock)).toEqual({ workspaceId: WORKSPACE_ID, status: "void" });
  });

  it("surfaces a refusal, keeps what was typed and does not refresh", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: false,
      json: async () => ({ error: "Could not verify the workspace calendar. Check the time zone and try again." }),
    }));
    vi.stubGlobal("fetch", fetchMock);

    renderControl("draft");
    fireEvent.click(screen.getByRole("button", { name: "Mark sent" }));
    fireEvent.change(screen.getByLabelText("Sent date"), { target: { value: "2026-12-10" } });
    fireEvent.click(screen.getByRole("button", { name: "Mark sent" }));

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Could not verify the workspace calendar.")
    );
    expect(screen.getByLabelText("Sent date")).toHaveValue("2026-12-10");
    expect(refreshMock).not.toHaveBeenCalled();
  });
});
