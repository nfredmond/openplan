import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refreshMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: refreshMock }),
}));

import { ProjectBudgetPanel } from "@/app/(app)/projects/[projectId]/_components/project-budget-panel";
import { buildProjectBudgetSnapshot } from "@/lib/projects/budget";
import type { ProjectSpendEntryRow } from "@/lib/projects/budget-queries";

/**
 * EVERY SPENDING ENTRY IS LISTED, AND A WRONG ONE CAN BE FIXED.
 *
 * The budget panel printed a total and an add form. An entry typed ten times
 * too large could not be seen, corrected or removed.
 */

const PROJECT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MEMO = { id: "11111111-1111-4111-8111-111111111111", title: "Existing conditions memo" };

function entry(id: string, over: Partial<ProjectSpendEntryRow> = {}): ProjectSpendEntryRow {
  return {
    id, deliverable_id: null, entry_date: "2026-10-01", amount: "10.00", description: `Entry ${id}`, vendor_label: null,
    created_at: "2026-10-01T12:00:00+00:00", ...over,
  };
}

const COUNTS = entry("e-1", {
  description: "Traffic counts", amount: "150000.00", vendor_label: "Counts Co", deliverable_id: MEMO.id, entry_date: "2026-11-03",
});

const fetchMock = vi.fn();

function renderPanel(spendEntries: ProjectSpendEntryRow[], canWriteSpend = true) {
  return render(
    <ProjectBudgetPanel
      projectId={PROJECT_ID}
      snapshot={buildProjectBudgetSnapshot({ project: null, deliverables: [], spendEntries, billedLines: [] })}
      pendingSchema={{ deliverableBudgetColumns: false, spendEntries: false, clientInvoices: false }}
      deliverableOptions={[MEMO]}
      spendEntries={spendEntries}
      canWriteSpend={canWriteSpend}
    />
  );
}

const list = () => screen.getByRole("region", { name: "Spending entries" });

beforeEach(() => {
  refreshMock.mockReset();
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({}) });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

describe("the project's spending entries", () => {
  it("lists each entry with its date, vendor, deliverable and exact amount, newest first", () => {
    renderPanel([entry("old", { entry_date: "2026-01-05" }), COUNTS, entry("later", { entry_date: "2026-11-03", created_at: "2026-11-04T00:00:00+00:00" })]);

    expect(within(list()).getAllByRole("heading", { level: 4 }).map((heading) => heading.textContent)).toEqual([
      "Entry later", "Traffic counts", "Entry old",
    ]);
    expect(within(list()).getByText("$150,000.00")).toBeInTheDocument();
    expect(within(list()).getByText("Nov 3, 2026 · Counts Co · Existing conditions memo")).toBeInTheDocument();
  });

  it("keeps every entry past the tenth behind one control", () => {
    renderPanel(Array.from({ length: 12 }, (_, index) => entry(String(index))));

    expect(within(list()).getByText("Show all 12")).toBeInTheDocument();
    expect(list().querySelectorAll(".module-record-row")).toHaveLength(12);
    expect(list().querySelectorAll("details .module-record-row")).toHaveLength(2);
  });

  it("sends only the corrected amount", async () => {
    renderPanel([COUNTS]);
    fireEvent.click(screen.getByRole("button", { name: "Edit Traffic counts" }));
    const amount = within(list()).getByLabelText("Amount");
    expect(amount).toHaveValue("150000.00");
    fireEvent.change(amount, { target: { value: "15000" } });
    fireEvent.click(within(list()).getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(refreshMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as [string, { method: string; body: string }];
    expect([url, init.method, JSON.parse(init.body)]).toEqual([
      `/api/projects/${PROJECT_ID}/spend-entries`, "PATCH", { entryId: "e-1", amount: 15000 },
    ]);
    expect(within(list()).queryByLabelText("Amount")).toBeNull();
  });

  it("moves focus into a correction, and back to Edit on Escape unless the save is on its way", async () => {
    let answer: (value: unknown) => void = () => {};
    fetchMock.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    renderPanel([COUNTS]);
    const edit = () => screen.getByRole("button", { name: "Edit Traffic counts" });
    const amount = () => within(list()).getByLabelText("Amount");
    fireEvent.click(edit());
    expect(amount()).toHaveFocus();
    fireEvent.keyDown(amount(), { key: "Escape" });
    expect(edit()).toHaveFocus();

    fireEvent.click(edit());
    fireEvent.change(amount(), { target: { value: "15000" } });
    fireEvent.click(within(list()).getByRole("button", { name: "Save changes" }));
    fireEvent.keyDown(amount(), { key: "Escape" });
    expect(amount()).toHaveValue("15000");
    answer({ ok: true, json: async () => ({}) });
    await waitFor(() => expect(edit()).toHaveFocus());
  });

  it("clears a vendor and a deliverable as nothing, and sends nothing when nothing changed", async () => {
    renderPanel([COUNTS]);
    fireEvent.click(screen.getByRole("button", { name: "Edit Traffic counts" }));
    fireEvent.click(within(list()).getByRole("button", { name: "Save changes" }));
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Edit Traffic counts" }));
    fireEvent.change(within(list()).getByLabelText("Vendor"), { target: { value: "" } });
    fireEvent.change(within(list()).getByLabelText("Deliverable"), { target: { value: "" } });
    fireEvent.click(within(list()).getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(JSON.parse((fetchMock.mock.calls[0] as [string, { body: string }])[1].body)).toEqual({
      entryId: "e-1", vendorLabel: null, deliverableId: null,
    });
  });

  it("refuses an amount the ledger would round or cannot read", () => {
    renderPanel([COUNTS]);
    fireEvent.click(screen.getByRole("button", { name: "Edit Traffic counts" }));
    for (const [value, reason] of [
      ["15000.005", "Give the amount to the cent, with no more than two decimal places."],
      ["-5", "The amount cannot be less than zero."],
      ["fifteen", "Give the amount in dollars and cents, such as $1,250.50."],
    ]) {
      fireEvent.change(within(list()).getByLabelText("Amount"), { target: { value } });
      fireEvent.click(within(list()).getByRole("button", { name: "Save changes" }));
      expect(within(list()).getByRole("alert"), value).toHaveTextContent(reason);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("marks the amount wrong, says why beside it and moves the keyboard there", () => {
    renderPanel([]);
    const amount = screen.getByLabelText("Amount");
    fireEvent.change(amount, { target: { value: "-5" } });
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Traffic counts" } });
    const record = screen.getByRole("button", { name: "Record spend" });
    record.focus();
    fireEvent.click(record);

    expect(amount).toHaveFocus();
    expect(amount).toBeInvalid();
    expect(amount).toHaveAccessibleDescription("The amount cannot be less than zero.");
    expect(amount.parentElement).toContainElement(screen.getByRole("alert"));
    expect(amount).toHaveValue("-5");

    // The mark goes once the person starts on it.
    fireEvent.input(amount, { target: { value: "5" } });
    expect(amount).toBeValid();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps the typed correction and says why when the entry belongs to another record", async () => {
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({ error: "This entry is already part of a contract or work program. Correct it there." }) });
    renderPanel([COUNTS]);
    fireEvent.click(screen.getByRole("button", { name: "Edit Traffic counts" }));
    fireEvent.change(within(list()).getByLabelText("Amount"), { target: { value: "15000" } });
    fireEvent.click(within(list()).getByRole("button", { name: "Save changes" }));

    expect(await within(list()).findByRole("alert")).toHaveTextContent("Correct it there.");
    expect(within(list()).getByLabelText("Amount")).toHaveValue("15000");
    expect(refreshMock).not.toHaveBeenCalled();
  });

  it("asks before deleting, then deletes that entry", async () => {
    renderPanel([COUNTS, entry("other")]);
    fireEvent.click(screen.getByRole("button", { name: "Delete Traffic counts" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Delete “Traffic counts” ($150,000.00)?");
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete entry" }));
    await waitFor(() => expect(refreshMock).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith(`/api/projects/${PROJECT_ID}/spend-entries?entryId=e-1`, { method: "DELETE" });
  });

  it("shows the list and no controls to a member who cannot change spending", () => {
    renderPanel([COUNTS], false);

    expect(within(list()).getByText("Traffic counts")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says so when nothing is recorded", () => {
    renderPanel([]);
    expect(within(list()).getByText("No spending yet.")).toBeInTheDocument();
  });
});
