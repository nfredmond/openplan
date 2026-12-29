import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { confirmDestructiveAction, openConfirmDialog, pressOutsideAct } from "./helpers/confirm-dialog";

const refreshMock = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: refreshMock }) }));

import { ProjectSpendEntryControls } from "@/components/projects/project-spend-entry-controls";
import { WorkspaceTimeZonePanel } from "@/components/workspaces/workspace-time-zone-panel";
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
