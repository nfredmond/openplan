import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { confirmDestructiveAction, openConfirmDialog, pressOutsideAct } from "./helpers/confirm-dialog";

const refreshMock = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: refreshMock }) }));

import { ProjectSpendEntryControls } from "@/components/projects/project-spend-entry-controls";
import { WorkspaceTimeZonePanel } from "@/components/workspaces/workspace-time-zone-panel";
import { RtpFinancialLedgerEditor } from "@/components/rtp/rtp-financial-ledger-editor";
import { RtpHorizonBandEditor } from "@/components/rtp/rtp-horizon-band-editor";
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

  it("moves to the period's name when a line is removed", async () => {
    ok();
    render(<RtpFinancialLedgerEditor rtpCycleId="cycle" bands={BANDS} lines={[line("a", "Sales tax", "far")]} canWrite />);
    fireEvent.click(button("Remove Sales tax"));
    await confirmDestructiveAction("Remove this line");
    await waitFor(() => expect(screen.getByText("Far term", { selector: "p" })).toHaveFocus());
    expect(screen.getByRole("status")).toHaveTextContent("Removed.");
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
