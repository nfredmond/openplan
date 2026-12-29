import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refreshMock = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: refreshMock }) }));

import { RegisterWithNotice } from "@/components/invoicing/register-with-notice";
import { InvoiceRequestEditor, type EditableInvoiceRequest } from "@/components/invoicing/invoice-request-editor";

const openedAt = "2026-12-20T18:00:00.123456+00:00";
const request: EditableInvoiceRequest = {
  id: "99999999-9999-4999-8999-999999999999", status: "draft", updated_at: openedAt, invoice_number: "INV-1",
  consultant_name: null, billing_basis: "lump_sum", amount: 10500, retention_percent: 5,
  period_start: "2026-10-01", period_end: "2026-10-31", invoice_date: "2026-11-02", due_date: null,
  submitted_to: "Funder office", notes: null, supporting_docs_status: "pending", currency_code: null,
};

let fetchMock: ReturnType<typeof vi.fn>;
function answer(body: unknown, ok = true) {
  fetchMock.mockResolvedValueOnce({ ok, json: async () => body });
}
function sent() {
  return JSON.parse((fetchMock.mock.calls.at(-1) as [string, RequestInit])[1].body as string) as Record<string, unknown>;
}
function show(overrides: Partial<EditableInvoiceRequest> = {}, canWrite = true) {
  return render(<InvoiceRequestEditor workspaceId="w1" request={{ ...request, ...overrides }} canWrite={canWrite} />);
}
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const openForm = () => fireEvent.click(screen.getByRole("button", { name: "Edit INV-1" }));
const saveButton = () => screen.getByRole("button", { name: "Save changes" });

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("correcting a saved reimbursement request", () => {
  it("takes a refused edit back to the box and keeps the draft", async () => {
    show();
    openForm();
    type("Consultant", "a".repeat(161));
    answer({ field: "consultantName", problem: "Shorten this to 160 characters.", error: "Consultant name: Shorten this to 160 characters." }, false);
    fireEvent.submit(screen.getByRole("form", { name: "Edit INV-1" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Consultant: Shorten this to 160 characters.");
    expect(screen.getByLabelText("Consultant")).toHaveFocus();
    expect(screen.getByLabelText("Consultant")).toHaveValue("a".repeat(161));
  });

  it("opens on the saved values and sends only the corrected amount", async () => {
    show();
    openForm();
    expect(screen.getByLabelText("Request number")).toHaveFocus();
    expect(screen.getByLabelText("Period start")).toHaveValue("2026-10-01");
    expect(saveButton()).toBeDisabled();

    type("Gross amount", "$1,050.00");
    expect(screen.getByText("Retention $52.50 · Net $997.50")).toBeInTheDocument();
    answer({ warnings: [{ message: "Check the obligation date." }] });
    fireEvent.click(saveButton());

    await waitFor(() => expect(refreshMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0][0]).toBe(`/api/invoicing/invoices/${request.id}`);
    expect(sent()).toEqual({ workspaceId: "w1", edit: { amount: "1050.00" }, editedFrom: openedAt });
    expect(await screen.findByRole("status")).toHaveTextContent("Changes saved. Check the obligation date.");
    expect(screen.queryByLabelText("Gross amount")).toBeNull();
  });

  it("keeps keyboard focus on the request when a form closes", async () => {
    show();
    openForm();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("group", { name: "Actions for INV-1" })).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: "Update document status" }));
    expect(screen.getByLabelText("Supporting documents")).toHaveFocus();
    fireEvent.change(screen.getByLabelText("Supporting documents"), { target: { value: "complete" } });
    answer({});
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByRole("group", { name: "Actions for INV-1" })).toHaveFocus());
  });

  it("does not count the same amount written another way as a change", () => {
    show();
    openForm();
    type("Gross amount", "10500.00");
    type("Retention %", "5.0");
    expect(saveButton()).toBeDisabled();
  });

  it("keeps what was typed when the save is refused", async () => {
    show();
    openForm();
    type("Gross amount", "1050");
    type("Notes", "Typed again");
    answer({ error: "This request changed. Reload and try again." }, false);
    fireEvent.click(saveButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("Reload and try again.");
    expect(screen.getByLabelText("Gross amount")).toHaveValue("1050");
    expect(screen.getByLabelText("Notes")).toHaveValue("Typed again");
    expect(refreshMock).not.toHaveBeenCalled();
  });

  it("compares with the request as it was opened, even after the page refreshes", async () => {
    const view = show();
    openForm();
    type("Notes", "Mine");
    view.rerender(
      <InvoiceRequestEditor workspaceId="w1" canWrite request={{ ...request, amount: 700, updated_at: "2026-12-20T19:00:00+00:00" }} />
    );
    answer({ error: "This request changed. Reload and try again." }, false);
    fireEvent.click(saveButton());
    await screen.findByRole("alert");
    // The untouched amount is not sent back over the newer one.
    expect(sent()).toEqual({ workspaceId: "w1", edit: { notes: "Mine" }, editedFrom: openedAt });
  });

  it.each([
    ["Gross amount", "0", "Give a gross amount above zero."],
    // Walk defect 253: one sentence used to blame the gross amount for a retention mistake.
    ["Retention %", "150", "Give the retention as a percentage from 0 to 100, with no more than two decimal places."],
    ["Retention %", "5.125", "Give the retention as a percentage from 0 to 100, with no more than two decimal places."],
    ["Retention %", "-1", "The retention percentage cannot be less than zero."],
    ["Gross amount", "1,05", "Give the gross amount in dollars and cents, such as $1,250.50."],
    ["Request number", " ", "Enter the request number."],
    ["Period end", "2026-09-01", "The billing period cannot end before it starts."],
    ["Due date", "2026-11-01", "The due date cannot be before the invoice date."],
  ])("asks for a correction when %s is %j", (label, value, problem) => {
    show();
    openForm();
    type(label, value);
    expect(screen.getByText(problem)).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
  });

  it("still saves the other fields of a request already due before it was dated", async () => {
    show({ due_date: "2026-11-01" });
    openForm();
    type("Notes", "Revised");
    expect(saveButton()).toBeEnabled();
    answer({});
    fireEvent.click(saveButton());
    await waitFor(() => expect(refreshMock).toHaveBeenCalledTimes(1));
    expect(sent()).toMatchObject({ edit: { notes: "Revised" } });
  });

  it("shows the currency of a request bound to award terms", () => {
    show({ currency_code: "EUR" });
    openForm();
    expect(screen.getByText(/Retention EUR\s525\.00 · Net EUR\s9,975\.00/)).toBeInTheDocument();
  });

  it("offers no amount once the request leaves draft, but still takes the document status", async () => {
    const view = show();
    openForm();
    view.rerender(<InvoiceRequestEditor workspaceId="w1" canWrite request={{ ...request, status: "submitted" }} />);
    expect(screen.queryByLabelText("Gross amount")).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit INV-1" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Update document status" }));
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    type("Supporting documents", "complete");
    answer({});
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Document status saved.");
    expect(sent()).toEqual({ workspaceId: "w1", supportingDocsStatus: "complete" });
  });

  describe("deleting a draft", () => {
    const openDialog = async () => {
      fireEvent.click(screen.getByRole("button", { name: "Delete draft INV-1" }));
      return within(await screen.findByRole("alertdialog"));
    };

    it("deletes the version on screen only after the planner confirms", async () => {
      const view = render(
        <RegisterWithNotice label="Requests">
          <InvoiceRequestEditor workspaceId="w1" request={request} canWrite />
        </RegisterWithNotice>
      );
      fireEvent.click((await openDialog()).getByRole("button", { name: "Keep it" }));
      await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
      expect(fetchMock).not.toHaveBeenCalled();

      // The sentence itself is brought into view: a long list leaves its own top off the screen.
      const shown = vi.fn();
      Element.prototype.scrollIntoView = function () { shown(this.textContent); };
      answer({ deleted: true });
      fireEvent.click((await openDialog()).getByRole("button", { name: "Delete draft" }));
      expect(await screen.findByText("Draft INV-1 deleted.")).toBeInTheDocument();
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(init.method).toBe("DELETE");
      const target = new URL(url, "http://localhost");
      expect(target.pathname).toBe(`/api/invoicing/invoices/${request.id}`);
      expect(Object.fromEntries(target.searchParams)).toEqual({ workspaceId: "w1", updatedAt: openedAt });
      expect(refreshMock).toHaveBeenCalledTimes(1);
      expect(shown.mock.calls).toEqual([["Draft INV-1 deleted."]]);
      Reflect.deleteProperty(Element.prototype, "scrollIntoView");
      expect(screen.getByText("Draft INV-1 deleted.")).toHaveFocus();
      expect(screen.queryByRole("button", { name: "Edit INV-1" })).toBeNull();

      // The refresh takes the row away. What happened stays on the page.
      view.rerender(<RegisterWithNotice label="Requests">No requests yet.</RegisterWithNotice>);
      expect(screen.getByRole("status")).toHaveTextContent("Draft INV-1 deleted.");
      expect(screen.getByText("Draft INV-1 deleted.")).toHaveFocus();
    });

    it("keeps the draft and says why when the server refuses", async () => {
      show();
      answer({ error: "This award is closed. Reopen it before deleting the draft." }, false);
      fireEvent.click((await openDialog()).getByRole("button", { name: "Delete draft" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("This award is closed.");
      expect(screen.getByRole("button", { name: "Delete draft INV-1" })).toBeEnabled();
    });

    it("says the draft may already be gone when no reply came back", async () => {
      show();
      fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
      fireEvent.click((await openDialog()).getByRole("button", { name: "Delete draft" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("OpenPlan did not receive a response while trying to delete the draft. The action may have completed");
    });

    it("is not offered once the request leaves draft", () => {
      show({ status: "submitted" });
      expect(screen.queryByRole("button", { name: /Delete draft/ })).toBeNull();
    });
  });

  it.each([["paid", true], ["rejected", true], ["draft", false]] as const)("offers nothing on a %s request when canWrite is %s", (status, canWrite) => {
    expect(show({ status }, canWrite).container).toBeEmptyDOMElement();
  });
});
