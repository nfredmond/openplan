import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const refreshMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: refreshMock, push: vi.fn() }),
}));

import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import { WorkspaceSwitchButton, WorkspaceSwitcher } from "@/components/workspaces/workspace-switcher";

const TWO = [
  { id: "ws-1", name: "Nevada County" },
  { id: "ws-2", name: "Foothills MPO" },
];

function mockFetch(response: { ok?: boolean; status?: number; body?: unknown }) {
  const calls: Array<{ url: string; body: unknown }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? JSON.parse(init.body as string) : null });
      return {
        ok: response.ok ?? true,
        status: response.status ?? 200,
        json: async () => response.body ?? {},
      } as Response;
    })
  );
  return calls;
}

describe("WorkspaceSwitcher", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("waits for consent on either switch until the last unsaved form clears", async () => {
    const calls = mockFetch({});
    function Page({ edits }: { edits: number }) {
      useLeaveWarning(edits > 0);
      useLeaveWarning(edits > 1);
      return <>
        <WorkspaceSwitcher workspaces={TWO} currentWorkspaceId="ws-1" currentWorkspaceName="Nevada County" />
        <WorkspaceSwitchButton workspaceId="ws-2" workspaceName="Foothills MPO" />
      </>;
    }
    const { rerender } = render(<Page edits={2} />);
    fireEvent.click(screen.getByRole("button", { name: "Nevada County" }));
    fireEvent.click(screen.getByRole("button", { name: "Foothills MPO" }));
    const stay = screen.getByRole("button", { name: "Keep editing" });
    expect(stay).toHaveFocus();
    fireEvent.click(stay);
    expect(calls).toHaveLength(0);
    rerender(<Page edits={1} />);
    const open = screen.getByRole("button", { name: "Open Foothills MPO" });
    fireEvent.click(open);
    expect(calls).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Switch workspace" }));
    await waitFor(() => expect(refreshMock).toHaveBeenCalledOnce());
    rerender(<Page edits={0} />);
    fireEvent.click(open);
    await waitFor(() => expect(calls).toHaveLength(2));
  });

  it("closes the menu and returns to its button when a planner keeps editing", async () => {
    const calls = mockFetch({});
    function Page() {
      useLeaveWarning(true);
      return <WorkspaceSwitcher workspaces={TWO} currentWorkspaceId="ws-1" currentWorkspaceName="Nevada County" />;
    }
    render(<Page />);
    const trigger = screen.getByRole("button", { name: "Nevada County" });
    const leave = [
      () => fireEvent.click(screen.getByRole("button", { name: "Keep editing" })),
      // Escape in a modal dialog arrives as its cancel event.
      () => fireEvent(screen.getByRole("alertdialog"), new Event("cancel", { cancelable: true })),
    ];
    for (const stay of leave) {
      fireEvent.click(trigger);
      const choice = screen.getByRole("button", { name: "Foothills MPO" });
      choice.focus();
      fireEvent.click(choice);
      stay();
      await waitFor(() => expect(trigger).toHaveFocus());
      expect(screen.queryByRole("list", { name: "Switch workspace" })).toBeNull();
    }
    expect(calls).toHaveLength(0);
  });

  it("renders plain text when there is only one workspace", () => {
    render(
      <WorkspaceSwitcher
        workspaces={[{ id: "ws-1", name: "Nevada County" }]}
        currentWorkspaceId="ws-1"
        currentWorkspaceName="Nevada County"
      />
    );
    expect(screen.getByText("Nevada County")).toBeInTheDocument();
    // No trigger button to open a menu.
    expect(screen.queryByRole("button", { name: /Nevada County/i })).not.toBeInTheDocument();
  });

  it("switches the active workspace and refreshes", async () => {
    const calls = mockFetch({ ok: true, body: { workspaceId: "ws-2" } });

    render(
      <WorkspaceSwitcher workspaces={TWO} currentWorkspaceId="ws-1" currentWorkspaceName="Nevada County" />
    );

    fireEvent.click(screen.getByRole("button", { name: /Nevada County/i }));
    const listbox = await screen.findByRole("list", { name: "Switch workspace" });
    fireEvent.click(within(listbox).getByRole("button", { name: /Foothills MPO/i }));

    await waitFor(() => expect(calls.length).toBe(1));
    expect(calls[0]!.url).toBe("/api/workspaces/active");
    expect(calls[0]!.body).toEqual({ workspaceId: "ws-2" });
    await waitFor(() => expect(refreshMock).toHaveBeenCalled());
  });

  it("returns focus to the replacement workspace button after the frame remounts", async () => {
    mockFetch({ body: { workspaceId: "ws-2" } });
    const frame = (index: number) => (
      <WorkspaceSwitcher key={TWO[index].id} workspaces={TWO} currentWorkspaceId={TWO[index].id} currentWorkspaceName={TWO[index].name} />
    );
    const { rerender } = render(frame(0));
    expect(screen.getByRole("button", { name: TWO[0].name })).not.toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: TWO[0].name }));
    fireEvent.click(screen.getByRole("button", { name: TWO[1].name }));
    await waitFor(() => expect(refreshMock).toHaveBeenCalledOnce());
    rerender(frame(1));
    await waitFor(() => expect(screen.getByRole("button", { name: TWO[1].name })).toHaveFocus());
    rerender(frame(0));
    expect(screen.getByRole("button", { name: TWO[0].name })).not.toHaveFocus();
  });

  it("surfaces a switch failure instead of silently refreshing", async () => {
    mockFetch({ ok: false, status: 404, body: { error: "Workspace not found" } });

    render(
      <WorkspaceSwitcher workspaces={TWO} currentWorkspaceId="ws-1" currentWorkspaceName="Nevada County" />
    );

    fireEvent.click(screen.getByRole("button", { name: /Nevada County/i }));
    const listbox = await screen.findByRole("list", { name: "Switch workspace" });
    fireEvent.click(within(listbox).getByRole("button", { name: /Foothills MPO/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/Workspace not found/i);
    expect(refreshMock).not.toHaveBeenCalled();
  });

  it("does not call the API when re-selecting the current workspace", async () => {
    const calls = mockFetch({ ok: true });

    render(
      <WorkspaceSwitcher workspaces={TWO} currentWorkspaceId="ws-1" currentWorkspaceName="Nevada County" />
    );

    fireEvent.click(screen.getByRole("button", { name: /Nevada County/i }));
    const listbox = await screen.findByRole("list", { name: "Switch workspace" });
    await act(async () => {
      fireEvent.click(within(listbox).getByRole("button", { name: /Nevada County/i }));
    });

    expect(calls.length).toBe(0);
  });

  it("opens a known workspace directly from a waiting-work notice", async () => {
    const calls = mockFetch({ ok: true, body: { workspaceId: "ws-2" } });

    render(<WorkspaceSwitchButton workspaceId="ws-2" workspaceName="Foothills MPO" />);
    fireEvent.click(screen.getByRole("button", { name: "Open Foothills MPO" }));

    await waitFor(() => expect(calls).toEqual([{
      url: "/api/workspaces/active",
      body: { workspaceId: "ws-2" },
    }]));
    expect(refreshMock).toHaveBeenCalled();
  });

  it("keeps a direct waiting-work switch failure visible", async () => {
    mockFetch({ ok: false, status: 404, body: { error: "Workspace not found" } });

    render(<WorkspaceSwitchButton workspaceId="ws-2" workspaceName="Foothills MPO" />);
    fireEvent.click(screen.getByRole("button", { name: "Open Foothills MPO" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Workspace not found");
    expect(refreshMock).not.toHaveBeenCalled();
  });

  it("closes on Escape and puts focus back on the button that opened it", async () => {
    render(
      <WorkspaceSwitcher workspaces={TWO} currentWorkspaceId="ws-1" currentWorkspaceName="Nevada County" />
    );
    const trigger = screen.getByRole("button", { name: /Nevada County/i });
    fireEvent.click(trigger);
    const list = await screen.findByRole("list", { name: "Switch workspace" });
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    // The current workspace is marked for assistive technology.
    expect(within(list).getByRole("button", { name: /Nevada County/i }).getAttribute("aria-current")).toBe("true");

    within(list).getByRole("button", { name: /Foothills MPO/i }).focus();
    fireEvent.keyDown(list, { key: "Escape" });

    expect(screen.queryByRole("list", { name: "Switch workspace" })).toBeNull();
    expect(document.activeElement).toBe(trigger);

    // Escape also works before focus has moved into the list.
    fireEvent.click(trigger);
    fireEvent.keyDown(trigger, { key: "Escape" });
    expect(screen.queryByRole("list", { name: "Switch workspace" })).toBeNull();
  });

  it("closes when focus leaves it, and stays open while focus moves inside it", async () => {
    render(
      <>
        <WorkspaceSwitcher workspaces={TWO} currentWorkspaceId="ws-1" currentWorkspaceName="Nevada County" />
        <button type="button">Next control</button>
      </>
    );
    const trigger = screen.getByRole("button", { name: /Nevada County/i });
    act(() => trigger.focus());
    fireEvent.click(trigger);
    const list = await screen.findByRole("list", { name: "Switch workspace" });

    act(() => within(list).getByRole("button", { name: /Foothills MPO/i }).focus());
    expect(list).toBeInTheDocument();

    act(() => screen.getByRole("button", { name: "Next control" }).focus());
    expect(screen.queryByRole("list", { name: "Switch workspace" })).toBeNull();
    expect(screen.getByRole("button", { name: "Next control" })).toHaveFocus();
  });

  it.each([
    ["after switching", true],
    ["after a refused switch", false],
  ])("puts focus back on the button %s", async (_label, ok) => {
    mockFetch({ ok, status: ok ? 200 : 404, body: ok ? {} : { error: "Workspace not found" } });
    render(
      <WorkspaceSwitcher workspaces={TWO} currentWorkspaceId="ws-1" currentWorkspaceName="Nevada County" />
    );
    const trigger = screen.getByRole("button", { name: /Nevada County/i });
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("button", { name: /Foothills MPO/i }));

    await waitFor(() => expect(trigger).toHaveFocus());
    expect(trigger).toHaveAttribute("aria-expanded", String(!ok));
  });
});
