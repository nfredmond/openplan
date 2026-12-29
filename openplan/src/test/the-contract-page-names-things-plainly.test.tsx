import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ActualForm, emptyActual } from "@/components/invoicing/contracts/actual-form";
import { ContractManagement } from "@/components/invoicing/contracts/contract-management";
import type { ActualVersion, ContractState } from "@/lib/invoicing/contracts/schema";
import { deliveryFixture } from "./fixtures/contract-delivery";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
beforeEach(() => vi.stubGlobal("fetch", vi.fn(() => new Promise(() => undefined))));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); });

const SOURCE_ID = "time:75dc006f-0000-4000-8000-000000000000";
const TIME_ID = "8c1f0f52-0000-4000-8000-000000000000";
const SPEND_ID = "9d2a1b63-0000-4000-8000-000000000000";
/** Words from inside the product that a planner should never have to decode. */
const INTERNAL = /\bretain(ed|s)?\b(?! invoice)|legacy|unassessed|unvalued|basis points|convention|SHA-?256: [0-9a-f]/i;

function contract(patch: Partial<ContractState> = {}): { state: ContractState; staff: string; task: string } {
  const { state, staff, task, delivery } = deliveryFixture();
  return {
    staff, task,
    state: {
      ...state, role: "owner", schemaVersion: 6, delivery,
      closeout: { settlements: [], deliverableEvents: [], versions: [], inputHash: "b".repeat(64) },
      invoices: [{ id: "invoice-1", invoice_number: "INV-1", status: "sent", subtotal_amount: "4032.45", retention_amount: "0.00", currency_code: "USD", invoice_date: "2026-09-01", sent_date: "2026-09-01", updated_at: "v1" }],
      ...patch,
    },
  };
}
function entry(staff: string, task: string, patch: Partial<ActualVersion["command"]> = {}, amount: string | null = "1250.50"): ActualVersion {
  const command = { ...emptyActual(staff), sourceKey: SOURCE_ID, sourceReference: "Timesheet", entryDate: "2026-09-08", description: "Survey plan", hours: "8.00", ...patch };
  return { id: "version-1", entry_id: "entry-1", version: 1, created_at: "2026-09-08T00:00:00Z", command, amount, hours: "8.00", allocations: amount ? [{ taskId: task, deliverableId: null, amount, hours: "8.00", share: 10000 }] : [], time_entry_id: null, spend_entry_id: null } as ActualVersion;
}
const open = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const cell = (label: string) => screen.getByText(label).nextElementSibling;

describe("the contract page", () => {
  it("writes every amount with its currency", () => {
    const { state, staff, task } = contract();
    state.actuals = [entry(staff, task, { status: "approved" })];
    render(<ContractManagement userId="planner" initial={state} />);
    expect(cell("Billed to the client")).toHaveTextContent(/^\$4,032\.45$/);
    expect(cell("Internal cost to date")).toHaveTextContent(/^\$1,250\.50$/);
    expect(screen.getByRole("row", { name: /^Synthetic staff/ })).toHaveTextContent("$1,250.50");
    open("Settlement");
    // Each figure carries its column's name, for a phone, where the header row is hidden.
    expect(within(screen.getByRole("row", { name: /^INV-1/ })).getAllByRole("cell").map((shown) => [...shown.children].map((part) => part.textContent))).toEqual([
      ["Direction", "Sent"], ["Billed", "$4,032.45"], ["Payments", "$0.00"], ["Credits", "$0.00"], ["Refunds", "$0.00"], ["Adjustments", "$0.00"],
      ["Retention", "$0.00"], ["Disputed", "$0.00"], ["Open balance", "$4,032.45"], ["Due now", "$4,032.45"],
    ]);
  });

  it("says when no baseline states who bills whom, and what the totals then count", () => {
    const rest = "These totals count invoices sent to the client. If a supplier bills you, set this in a new baseline.";
    const { state } = contract();
    render(<ContractManagement userId="planner" initial={state} />);
    expect(screen.getByText(new RegExp(`^The baseline does not say who bills whom. ${rest}`))).toBeVisible();
    cleanup();
    render(<ContractManagement userId="planner" initial={{ ...state, baselines: [] }} />);
    expect(screen.getByText(new RegExp(`^No approved baseline says who bills whom. ${rest}`))).toBeVisible();
    cleanup();
    state.baselines[0].content.billingDirection = "outgoing";
    render(<ContractManagement userId="planner" initial={state} />);
    expect(screen.getByText(/^Billing: invoices sent to the client\./)).toBeVisible();
    expect(screen.queryByText(/who bills whom/)).toBeNull();
  });

  describe("with no project", () => {
    const tabs = () => screen.getAllByRole("option", { hidden: true }).map((o) => o.textContent);
    const hrefs = () => screen.getAllByRole("link").map((a) => a.getAttribute("href"));
    function unlinked(patch: Partial<ContractState> = {}) {
      const { state } = contract({ baselines: [], actuals: [], rates: [], snapshots: [], ...patch });
      return { ...state, engagement: { ...state.engagement, project_id: null } };
    }
    it("says so first, links to where it is set, and leaves out what could not be saved", () => {
      const state = unlinked();
      render(<ContractManagement userId="planner" initial={state} />);
      expect(tabs()).toEqual(["Position", "Master terms", "Received invoices", "Accounting", "Access", "Settlement", "Closeout"]);
      expect(screen.getByRole("link", { name: "Choose one in Edit contract" })).toHaveAttribute("href", `/invoicing?direction=receivables&workspaceId=${state.engagement.workspace_id}#contract-${state.engagement.id}`);
      expect(hrefs().filter((href) => /null|\/projects\//.test(href!))).toEqual([]);
      open("Master terms");
      expect(screen.getByRole("button", { name: "Propose master terms" })).toBeEnabled();
      expect(screen.queryByRole("button", { name: "Create task order" })).toBeNull();
      // A payment needs an invoice, not a project.
      open("Settlement");
      expect(document.querySelector("form")).toBeInTheDocument();
    });
    it("keeps what was saved earlier readable, and saves nothing to it", () => {
      const { state, staff, task } = contract();
      state.actuals = [entry(staff, task, { status: "approved" })];
      state.engagement = { ...state.engagement, project_id: null };
      render(<ContractManagement userId="planner" initial={state} />);
      open("Actuals");
      expect(screen.getByRole("button", { name: /^Correct / })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Save entry" })).toBeDisabled();
    });
    it("sends someone who cannot edit the contract to an owner", () => {
      render(<ContractManagement userId="planner" initial={unlinked({ role: "pm" })} />);
      expect(screen.getByText(/A workspace owner or administrator must choose one/)).toBeVisible();
      expect(screen.queryByRole("link", { name: "Choose one in Edit contract" })).toBeNull();
    });
    it("shows every tab and no notice once a project is linked", () => {
      const { state } = contract({ baselines: [] });
      render(<ContractManagement userId="planner" initial={state} />);
      expect(tabs()).toHaveLength(14);
      expect(screen.queryByText(/This contract has no project/)).toBeNull();
      expect(hrefs()).toContain(`/projects/${state.engagement.project_id}`);
    });
  });

  it("adds up invoices before a baseline is approved, and says why when it cannot", () => {
    const { state } = contract({ baselines: [] });
    const view = render(<ContractManagement userId="planner" initial={state} />);
    expect(cell("Billed to the client")).toHaveTextContent(/^\$4,032\.45$/);
    view.unmount();
    render(<ContractManagement userId="planner" initial={{ ...state, invoices: [{ ...state.invoices[0], sent_date: null }] }} />);
    expect(cell("Billed to the client")).toHaveTextContent("Not known yet");
    expect(screen.getByRole("alert")).toHaveTextContent("An invoice was sent without an invoice date or a sent date");
  });

  it("does not add up invoices in two currencies", () => {
    const { state } = contract({ baselines: [] });
    render(<ContractManagement userId="planner" initial={{ ...state, invoices: [state.invoices[0], { ...state.invoices[0], id: "invoice-2", currency_code: "CAD" }] }} />);
    expect(cell("Billed to the client")).toHaveTextContent("Not known yet");
    expect(screen.getByRole("alert")).toHaveTextContent("Invoices state a different currency");
  });

  it("names unfinished entries, time and spending instead of printing their ids", () => {
    const { state, staff, task } = contract();
    state.actuals = [entry(staff, task, {}, null)];
    state.unmappedTime = [{ id: TIME_ID, staff_id: staff, entry_date: "2026-09-09", hours: "2.00", notes: "Site visit" }] as ContractState["unmappedTime"];
    state.unmappedSpend = [{ id: SPEND_ID, entry_date: "2026-09-10", amount: "1040.00", description: "Traffic counts" }] as ContractState["unmappedSpend"];
    const { container } = render(<ContractManagement userId="planner" initial={state} />);
    expect(screen.getByText("Synthetic staff · 2026-09-08 · Survey plan: check its cost and tasks, then approve it.")).toBeVisible();
    expect(screen.getByText("Synthetic staff · 2026-09-09 · 2.00 hours · Site visit: not matched to a contract task yet.")).toBeVisible();
    expect(screen.getByText("Traffic counts · 2026-09-10 · $1,040.00: not on this contract yet.")).toBeVisible();
    for (const id of [SOURCE_ID, TIME_ID, SPEND_ID]) expect(container).not.toHaveTextContent(id);
  });

  it("shows one sentence in place of empty tables", () => {
    render(<ContractManagement userId="planner" initial={contract().state} />);
    expect(screen.getByText("No approved work or costs yet.")).toBeVisible();
    expect(screen.queryByRole("table")).toBeNull();
    cleanup();
    render(<ContractManagement userId="planner" initial={contract({ invoices: [] }).state} />);
    open("Settlement");
    expect(screen.getByText("No sent or approved invoices yet.")).toBeVisible();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("uses no internal word on any tab", () => {
    const { state, staff, task } = contract();
    state.actuals = [entry(staff, task, { status: "approved" })];
    render(<ContractManagement userId="planner" initial={state} />);
    const tabs = Array.from(screen.getByLabelText("Contract section").querySelectorAll("option"), (option) => option.value);
    expect(tabs).toHaveLength(14);
    for (const tab of tabs) {
      fireEvent.change(screen.getByLabelText("Contract section"), { target: { value: tab } });
      const sections = tab === "Remaining work" ? ["Updates", "Schedule", "Capacity", "Forecasts", "Responses"] : [""];
      for (const section of sections) {
        if (section) fireEvent.change(screen.getByLabelText("Remaining work section"), { target: { value: section } });
        expect(document.body.textContent, `${tab} ${section}`).not.toMatch(INTERNAL);
      }
    }
  });

  it("takes a share in percent and saves the same share as before", async () => {
    const { state, staff, task } = contract(), send = vi.fn().mockResolvedValue(true);
    const correcting = { ...entry(staff, task), command: { ...entry(staff, task).command, allocations: [{ taskId: task, deliverableId: null, share: 10000 }] } } as ActualVersion;
    render(<ActualForm state={state} correcting={correcting} send={send} busy={false} onSaved={() => undefined} />);
    const share = screen.getByLabelText("Share (%)");
    expect(share).toHaveValue("100");
    for (const typed of ["33", "33.", "33.3"]) {
      fireEvent.change(share, { target: { value: typed } });
      expect(share).toHaveValue(typed);
    }
    fireEvent.change(screen.getByLabelText("Correction reason"), { target: { value: "Split" } });
    fireEvent.click(screen.getByRole("button", { name: "Save correction" }));
    await waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(send.mock.calls[0][0].allocations).toEqual([{ taskId: task, deliverableId: null, share: 3330 }]);
  });
});
