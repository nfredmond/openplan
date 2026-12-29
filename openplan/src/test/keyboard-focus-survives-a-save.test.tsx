import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { confirmDestructiveAction, openConfirmDialog, pressOutsideAct } from "./helpers/confirm-dialog";

const refreshMock = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: refreshMock }) }));

import { ProjectSpendEntryControls } from "@/components/projects/project-spend-entry-controls";
import { WorkspaceTimeZonePanel } from "@/components/workspaces/workspace-time-zone-panel";
import { RtpFinancialLedgerEditor } from "@/components/rtp/rtp-financial-ledger-editor";
import { RtpHorizonBandEditor } from "@/components/rtp/rtp-horizon-band-editor";
import { ClientComposer } from "@/components/invoicing/client-composer";
import { ProjectFundingProfileEditor } from "@/components/projects/project-funding-profile-editor";
import { FocusKeeper } from "@/components/ui/focus-keeper";
import type { ProjectSpendEntryRow } from "@/lib/projects/budget-queries";

/**
 * A browser moves focus to the page when the focused control is disabled.
 * jsdom does not, and refuses to blur a disabled control, so the blur comes first.
 */
async function disableAsABrowserWould(control: HTMLButtonElement) {
  control.blur();
  control.disabled = true;
  await Promise.resolve();
  expect(document.activeElement).toBe(document.body);
}

function renderForm() {
  render(
    <>
      <FocusKeeper />
      <input aria-label="Amount" />
      <button type="button">Save</button>
    </>
  );
  return { save: screen.getByRole<HTMLButtonElement>("button", { name: "Save" }), amount: screen.getByLabelText("Amount") };
}

afterEach(() => vi.unstubAllGlobals());

describe("keyboard focus through a save", () => {
  it("returns to the button that was disabled while it saved", async () => {
    const { save } = renderForm();
    save.focus();
    await disableAsABrowserWould(save);
    const focus = vi.spyOn(save, "focus");

    save.disabled = false;
    await waitFor(() => expect(document.activeElement).toBe(save));
    // Without this the page jumps back to the button from wherever it was scrolled.
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it("returns when a fieldset around the button was disabled", async () => {
    render(
      <>
        <FocusKeeper />
        <fieldset>
          <button type="button">Save</button>
        </fieldset>
      </>
    );
    const save = screen.getByRole<HTMLButtonElement>("button", { name: "Save" });
    const fieldset = save.closest("fieldset")!;
    save.focus();
    save.blur();
    fieldset.disabled = true;
    await Promise.resolve();

    fieldset.disabled = false;
    await waitFor(() => expect(document.activeElement).toBe(save));
  });

  it("stays where the person moved to while it saved", async () => {
    const { save, amount } = renderForm();
    save.focus();
    await disableAsABrowserWould(save);
    amount.focus();

    save.disabled = false;
    await Promise.resolve();
    expect(document.activeElement).toBe(amount);
  });

  it("stays on the page after the person tabbed or clicked away", async () => {
    for (const leave of [() => fireEvent.keyDown(document.body, { key: "Tab" }), () => fireEvent.pointerDown(document.body)]) {
      const { save } = renderForm();
      save.focus();
      await disableAsABrowserWould(save);
      leave();

      save.disabled = false;
      await Promise.resolve();
      expect(document.activeElement).toBe(document.body);
      document.body.innerHTML = "";
    }
  });

  it("goes to the field when a finished save leaves nothing to save", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ timeZone: "America/Denver" }), { status: 200 })));
    const calendar = { timeZone: "UTC", source: "utc_fallback" as const };
    render(
      <>
        <FocusKeeper />
        <input aria-label="Find a page" />
        <WorkspaceTimeZonePanel workspaceId="w-1" canManage savedTimeZone={null} effective={calendar} fallback={calendar} unreadable={false} />
      </>
    );
    const zone = screen.getByRole("combobox");
    fireEvent.change(zone, { target: { value: "America/Denver" } });
    zone.focus();
    const save = screen.getByRole("button", { name: "Save" });
    save.focus();
    fireEvent.click(save);
    expect(await screen.findByText("Dates use America/Denver.")).toBeInTheDocument();
    expect(save).toBeDisabled();
    await waitFor(() => expect(document.activeElement).toBe(zone));
  });

  function renderNamedForm() {
    render(
      <>
        <FocusKeeper />
        <form><input aria-label="Name" /><button type="button">Save</button></form>
      </>
    );
    const save = screen.getByRole<HTMLButtonElement>("button", { name: "Save" });
    const name = screen.getByLabelText("Name");
    name.focus();
    save.focus();
    return { save, name };
  }

  it("waits for the button's own label before moving to the field", async () => {
    const { save, name } = renderNamedForm();
    save.textContent = "Saving…";
    await disableAsABrowserWould(save);
    expect(document.activeElement).toBe(document.body);
    save.textContent = "Save";
    await waitFor(() => expect(document.activeElement).toBe(name));
  });

  it("moves on when the refreshed record disables the button it returned to", async () => {
    const { save, name } = renderNamedForm();
    await disableAsABrowserWould(save);
    save.disabled = false;
    await waitFor(() => expect(document.activeElement).toBe(save));
    save.disabled = true;
    await waitFor(() => expect(document.activeElement).toBe(name));
  });

  it("does not jump to a field outside the button's own form", async () => {
    const { save, amount } = renderForm();
    amount.focus();
    save.focus();
    save.textContent = "Saving…";
    await disableAsABrowserWould(save);
    save.textContent = "Save";
    await Promise.resolve();
    expect(document.activeElement).toBe(document.body);
  });

  it("leaves alone a button that never had focus", async () => {
    const { save } = renderForm();
    save.disabled = true;
    await Promise.resolve();

    save.disabled = false;
    await Promise.resolve();
    expect(document.activeElement).toBe(document.body);
  });

  function entryControls() {
    const entry = { id: "entry-1", description: "Traffic counts", amount: 1250 } as ProjectSpendEntryRow;
    return (
      <>
        <h3 id="entries-heading" tabIndex={-1}>Spending entries</h3>
        <ProjectSpendEntryControls projectId="project-1" entry={entry} deliverableOptions={[]} listHeadingId="entries-heading" />
      </>
    );
  }

  it("moves to the list heading when a spending entry is deleted", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
    render(entryControls());

    fireEvent.click(screen.getByRole("button", { name: "Delete Traffic counts" }));
    await confirmDestructiveAction("Delete entry");

    await waitFor(() => expect(refreshMock).toHaveBeenCalled());
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Spending entries" }));
  });

  it("returns to the Delete button when the delete fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "A contract uses this entry." }), { status: 409 })));
    const view = render(entryControls());
    const remove = screen.getByRole<HTMLButtonElement>("button", { name: "Delete Traffic counts" });
    remove.focus();
    fireEvent.click(remove);
    const dialog = await openConfirmDialog();
    // The page renders again while the question is open, as refreshed data does.
    view.rerender(entryControls());

    await pressOutsideAct(within(dialog).getByRole("button", { name: "Delete entry" }), () =>
      expect(screen.getByRole("alert")).toHaveTextContent("A contract uses this entry.")
    );
    // The dialog returned focus before the button was disabled, so it was kept.
    expect(remove).toBeEnabled();
    expect(document.activeElement).toBe(remove);
  });
});

describe("the regional plan's money lines and periods", () => {
  const BANDS = [
    { id: "near", label: "Near term", startYear: 2026, endYear: 2035, escalationTargetYear: null, costEstimateBasis: "itemized" as const, sortOrder: 0 },
    { id: "far", label: "Far term", startYear: 2036, endYear: 2050, escalationTargetYear: null, costEstimateBasis: "itemized" as const, sortOrder: 1 },
  ];
  const line = (id: string, sourceName: string, horizonBandId = "near") => ({
    id, horizonBandId, entryKind: "revenue" as const, sourceName, amount: "100.00", amountBasisYear: 2026, notes: null,
  });
  const button = (name: string | RegExp) => screen.getByRole("button", { name });
  const ok = () => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ projectLinksUnassigned: 0 }), { status: 200 })));

  it("returns focus to the period where a new line was saved", async () => {
    ok();
    render(<RtpFinancialLedgerEditor rtpCycleId="cycle" bands={BANDS} lines={[]} canWrite />);
    const far = () => screen.getAllByRole("button", { name: "Add a line" })[1];
    fireEvent.click(far());
    fireEvent.change(screen.getByLabelText("Source or cost name"), { target: { value: "Sales tax" } });
    fireEvent.change(screen.getByLabelText("Amount (US dollars)"), { target: { value: "12.34" } });
    fireEvent.change(screen.getByLabelText(/^Base year of this amount/), { target: { value: "2026" } });
    fireEvent.click(button("Add line"));
    expect(await screen.findByRole("status")).toHaveTextContent("Saved.");
    expect(far()).toHaveFocus();
  });

  it("returns to the line that was edited, says Saved., and comes back on Escape", async () => {
    ok();
    render(<RtpFinancialLedgerEditor rtpCycleId="cycle" bands={BANDS} lines={[line("a", "Sales tax"), line("b", "Gas tax")]} canWrite />);
    fireEvent.click(button("Edit Gas tax"));
    expect(document.activeElement?.closest("form")).not.toBeNull();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(button("Edit Gas tax")).toHaveFocus();

    fireEvent.click(button("Edit Gas tax"));
    fireEvent.change(screen.getByDisplayValue("Gas tax"), { target: { value: "Fuel tax" } });
    fireEvent.submit(document.querySelector("form")!);
    expect(await screen.findByRole("status")).toHaveTextContent("Saved.");
    expect(button("Edit Gas tax")).toHaveFocus();
    // The next form starts clean.
    fireEvent.click(button("Edit Sales tax"));
    expect(screen.queryByText("Saved.")).not.toBeInTheDocument();
  });

  it("keeps typed words on Escape, and closes a form nobody typed in", () => {
    const typeThenEscape = (label: RegExp, value: string) => {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
      fireEvent.keyDown(screen.getByLabelText(label), { key: "Escape" });
      expect(screen.getByLabelText(label)).toHaveValue(value);
    };
    const ledger = render(<RtpFinancialLedgerEditor rtpCycleId="cycle" bands={BANDS} lines={[line("a", "Sales tax")]} canWrite />);
    fireEvent.click(button("Edit Sales tax"));
    typeThenEscape(/^Notes/, "Voters renewed it.");
    fireEvent.click(button("Cancel"));

    const add = () => screen.getAllByRole("button", { name: /^Add/ })[0];
    fireEvent.click(add());
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(document.querySelector("form")).toBeNull();
    fireEvent.click(add());
    typeThenEscape(/^Notes/, "Not adopted yet.");
    ledger.unmount();

    render(<RtpHorizonBandEditor rtpCycleId="cycle" bands={BANDS} canWrite />);
    const edit = () => screen.getAllByRole("button", { name: /^Edit/ })[0];
    fireEvent.click(edit());
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(document.querySelector("form")).toBeNull();
    fireEvent.click(edit());
    typeThenEscape(/^What this period is called/, "First ten years");
  });

  it("moves to the period's name when a line is removed", async () => {
    ok();
    render(<RtpFinancialLedgerEditor rtpCycleId="cycle" bands={BANDS} lines={[line("a", "Sales tax", "far")]} canWrite />);
    fireEvent.click(button("Remove Sales tax"));
    expect(await screen.findByText("Funding source removal")).toBeInTheDocument();
    await confirmDestructiveAction("Remove this line");
    await waitFor(() => expect(screen.getByText("Far term", { selector: "p" })).toHaveFocus());
    expect(screen.getByRole("status")).toHaveTextContent("Removed.");
  });

  it("calls a cost a cost when it asks before removing one", async () => {
    render(<RtpFinancialLedgerEditor rtpCycleId="cycle" bands={BANDS} lines={[{ ...line("a", "Road upkeep"), entryKind: "operations_maintenance" }]} canWrite />);
    fireEvent.click(button("Remove Road upkeep"));
    expect(await screen.findByText("Cost removal")).toBeInTheDocument();
    expect(screen.queryByText("Funding source removal")).toBeNull();
  });

  it("keeps the typed line and explains a lost connection in plain words", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    render(<RtpFinancialLedgerEditor rtpCycleId="cycle" bands={BANDS} lines={[line("a", "Sales tax")]} canWrite />);
    fireEvent.click(button("Edit Sales tax"));
    fireEvent.change(screen.getByDisplayValue("Sales tax"), { target: { value: "Transit tax" } });
    fireEvent.submit(document.querySelector("form")!);
    expect(await screen.findByRole("alert")).toHaveTextContent("OpenPlan did not receive a response while trying to save this line.");
    expect(screen.getByDisplayValue("Transit tax")).toBeInTheDocument();
  });

  it("returns to the period that was edited, and to the heading when one is removed", async () => {
    ok();
    render(<RtpHorizonBandEditor rtpCycleId="cycle" bands={BANDS} canWrite />);
    const edit = () => screen.getAllByRole("button", { name: /^Edit/ })[1];
    fireEvent.click(edit());
    expect(screen.getByDisplayValue("Far term")).toHaveFocus();
    fireEvent.change(screen.getByDisplayValue("Far term"), { target: { value: "Later" } });
    fireEvent.submit(document.querySelector("form")!);
    expect(await screen.findByRole("status")).toHaveTextContent("Saved.");
    expect(edit()).toHaveFocus();

    fireEvent.click(screen.getAllByRole("button", { name: /^Remove/ })[1]);
    await confirmDestructiveAction("Remove this period");
    await waitFor(() => expect(screen.getByRole("heading", { name: "Planning periods" })).toHaveFocus());
    expect(screen.getByText("Period removed.")).toBeInTheDocument();
  });
});

describe("a billing client", () => {
  const client = { id: "client-1", name: "River County", clientKind: "public_agency", billingAddress: null, contactName: null, contactEmail: null, notes: null };

  it("returns to Edit client after a save and says Saved., and after Escape", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
    render(<ClientComposer workspaceId="workspace" canWrite client={client} />);
    const edit = () => screen.getByRole("button", { name: "Edit client" });

    fireEvent.click(edit());
    expect(screen.getByDisplayValue("River County")).toHaveFocus();
    fireEvent.keyDown(screen.getByDisplayValue("River County"), { key: "Escape" });
    expect(edit()).toHaveFocus();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    fireEvent.click(edit());
    fireEvent.change(screen.getByDisplayValue("River County"), { target: { value: "River County Roads" } });
    fireEvent.submit(document.querySelector("form")!);
    expect(await screen.findByRole("status")).toHaveTextContent("Saved.");
    expect(edit()).toHaveFocus();
  });

  it.each([["Edit client", client], ["Add client", null]])("keeps typed notes on Escape in %s", (name, record) => {
    render(<ClientComposer workspaceId="workspace" canWrite client={record} />);
    fireEvent.click(screen.getByRole("button", { name }));
    const notes = screen.getByLabelText("Notes");
    fireEvent.change(notes, { target: { value: "Bills in March." } });
    fireEvent.keyDown(notes, { key: "Escape" });
    expect(screen.getByLabelText("Notes")).toHaveValue("Bills in March.");
  });
});

describe("the first save of a funding need", () => {
  it("brings the answer back into view when the refreshed page adds cards above it, once", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    try {
      const form = (need: number | null) => <ProjectFundingProfileEditor projectId="project" initialFundingNeedAmount={need} />;
      const { rerender } = render(form(null));
      fireEvent.change(screen.getByLabelText("Funding need"), { target: { value: "2500000" } });
      fireEvent.click(screen.getByRole("button", { name: /Save funding profile/ }));
      expect(await screen.findByText("Funding profile saved.")).toBeInTheDocument();
      expect(scrolled).not.toHaveBeenCalled();

      rerender(form(2500000));
      expect(scrolled).toHaveBeenCalledTimes(1);
      expect(scrolled.mock.contexts[0]).toContainElement(screen.getByText("Funding profile saved."));

      // A colleague's change arriving later must not move the page.
      rerender(form(3000000));
      expect(scrolled).toHaveBeenCalledTimes(1);
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });
});
