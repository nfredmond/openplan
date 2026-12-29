import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

/*
  The Planner Agent button ships with every page and fetches the drawer's code
  on the first press. This file stands a small drawer in for the real one and
  holds its code back, so the cold press, the wait and a failed fetch can each
  be seen. Blind category: it does not prove the bundler splits the drawer into
  its own file; the import below being dynamic is what that rests on.
*/
const panelCode = vi.hoisted(() => {
  const state = { fail: false, release: () => {}, ready: Promise.resolve() };
  state.ready = new Promise<void>((resolve) => { state.release = resolve; });
  return state;
});

vi.mock("@/components/assistant/app-copilot-panel", async () => {
  if (panelCode.fail) throw new Error("the drawer's code did not arrive");
  await panelCode.ready;
  return {
    AppCopilotPanel: ({ open, onClose, workspaceName }: { open: boolean; onClose: () => void; workspaceName: string }) =>
      open ? (
        <div role="dialog" aria-label={`Drawer for ${workspaceName}`}>
          <button type="button" onClick={onClose}>Close</button>
        </div>
      ) : (
        <p>Drawer kept while closed</p>
      ),
  };
});

import { AppCopilot } from "@/components/assistant/app-copilot";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

// One test, in order: the module-level code cache is the thing under test, and
// it only goes from failed to cold to loaded once.
it("fetches the drawer on the first press, says so while waiting, and recovers from a failed fetch", async () => {
  panelCode.fail = true;
  render(<AppCopilot userId="planner" workspaceId={null} workspaceName="Foothill COG" />);
  const launcher = screen.getByRole("button", { name: "Planner Agent" });
  expect(launcher).toHaveClass("op-cart-copilot-launch");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

  await act(async () => { fireEvent.click(launcher); });
  expect(await screen.findByRole("alert")).toHaveTextContent("Planner Agent did not load. Try again.");
  expect(launcher, "what a sighted planner reads still names the button").toHaveTextContent(/^Planner Agent: try again$/);
  expect(launcher).toHaveAccessibleName("Planner Agent: try again");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

  panelCode.fail = false;
  fireEvent.click(launcher);
  expect(launcher, "the press shows it is working while the code arrives").toHaveAttribute("aria-busy", "true");
  expect(launcher).toHaveAccessibleName("Planner Agent");
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

  await act(async () => { panelCode.release(); });
  expect(await screen.findByRole("dialog", { name: "Drawer for Foothill COG" })).toBeInTheDocument();
  expect(launcher).not.toHaveAttribute("aria-busy");

  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(screen.getByText("Drawer kept while closed"), "closing hides the drawer without unmounting it").toBeInTheDocument();
  fireEvent.click(launcher);
  expect(screen.getByRole("dialog"), "a warm press opens in the same tick").toBeInTheDocument();
  expect(fetchMock, "the button itself asks the server for nothing").not.toHaveBeenCalled();
});
