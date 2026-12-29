import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { confirmDestructiveAction } from "./helpers/confirm-dialog";

const refreshMock = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: refreshMock }) }));

import { ProjectSpendEntryControls } from "@/components/projects/project-spend-entry-controls";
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

    save.disabled = false;
    await waitFor(() => expect(document.activeElement).toBe(save));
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

  it("leaves alone a button that never had focus", async () => {
    const { save } = renderForm();
    save.disabled = true;
    await Promise.resolve();

    save.disabled = false;
    await Promise.resolve();
    expect(document.activeElement).toBe(document.body);
  });

  it("moves to the list heading when a spending entry is deleted", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
    const entry = { id: "entry-1", description: "Traffic counts", amount: 1250 } as ProjectSpendEntryRow;
    render(
      <>
        <h3 id="entries-heading" tabIndex={-1}>Spending entries</h3>
        <ProjectSpendEntryControls projectId="project-1" entry={entry} deliverableOptions={[]} listHeadingId="entries-heading" />
      </>
    );

    fireEvent.click(screen.getByRole("button", { name: "Delete Traffic counts" }));
    await confirmDestructiveAction("Delete entry");

    await waitFor(() => expect(refreshMock).toHaveBeenCalled());
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Spending entries" }));
  });
});
