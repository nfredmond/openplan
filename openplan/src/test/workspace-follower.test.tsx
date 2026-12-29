import { useState, type ReactNode } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
const route = { pathname: "/projects" };
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => route.pathname,
  useSearchParams: () => new URLSearchParams(),
}));
const router = { refresh };

import { WorkspaceFollower } from "@/components/workspaces/workspace-follower";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import { ACTIVE_WORKSPACE_COOKIE, isMovingTo, readChosenWorkspaceId } from "@/lib/workspaces/page-workspace";

const CEDAR = { id: "11111111-1111-4111-8111-111111111111", name: "Cedar Bend" };
const WILLOW = { id: "22222222-2222-4222-8222-222222222222", name: "Willow Prairie" };
const LIST = [CEDAR, WILLOW];
const choose = (id: string) => { document.cookie = `${ACTIVE_WORKSPACE_COOKIE}=${id}; path=/`; };
const type = (label: string, value: string) => {
  const field = screen.getByLabelText(label);
  act(() => field.focus());
  fireEvent.change(field, { target: { value } });
};
const showTab = () => act(() => { window.dispatchEvent(new Event("focus")); });

const inTab = (page: ReactNode, workspaces = LIST) => (
  <WorkspaceFollower currentWorkspaceId={CEDAR.id} workspaces={workspaces}>{page}</WorkspaceFollower>
);
const Form = () => <form><label>Name<input defaultValue="" /></label></form>;

describe("a tab left open while another tab switches workspace", () => {
  beforeEach(() => {
    refresh.mockReset();
    route.pathname = "/projects";
    choose(CEDAR.id);
    vi.stubGlobal("fetch", vi.fn(async () => { choose(CEDAR.id); return new Response("{}"); }));
  });

  it("does nothing while the choice is the workspace it shows", () => {
    render(inTab(<Form />));
    showTab();
    expect(refresh).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("reads the whole frame again when it is shown", () => {
    render(inTab(<Form />));
    choose(WILLOW.id);
    showTab();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(isMovingTo(WILLOW.id)).toBe(true);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("reads it again when a page opens from the menu", () => {
    const { rerender } = render(inTab(<Form />));
    choose(WILLOW.id);
    route.pathname = "/plans";
    rerender(inTab(<Form />));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("hears another tab at once", async () => {
    render(inTab(<Form />));
    choose(WILLOW.id);
    const other = new BroadcastChannel("openplan-workspace");
    other.postMessage(null);
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    other.close();
  });

  it("keeps typed text and asks, naming both workspaces, with the safe answer under the keyboard", async () => {
    render(inTab(<Form />));
    type("Name", "Cedar sidewalk");
    choose(WILLOW.id);
    showTab();

    const dialog = screen.getByRole("alertdialog", { name: "You switched to Willow Prairie in another tab" });
    expect(dialog).toHaveTextContent("unsaved work in Cedar Bend");
    expect(refresh).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Stay in Cedar Bend" })).toHaveFocus();

    fireEvent.click(document.activeElement!);
    await waitFor(() => expect(readChosenWorkspaceId()).toBe(CEDAR.id));
    expect(fetch).toHaveBeenCalledWith("/api/workspaces/active", expect.objectContaining({ body: JSON.stringify({ workspaceId: CEDAR.id }) }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByLabelText("Name")).toHaveValue("Cedar sidewalk");
    showTab();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("goes when told to", () => {
    render(inTab(<Form />));
    type("Name", "Cedar sidewalk");
    choose(WILLOW.id);
    showTab();
    fireEvent.click(screen.getByRole("button", { name: "Go to Willow Prairie" }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("keeps the text when staying fails, and says so", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "Workspace not found" }, { status: 404 })));
    render(inTab(<Form />));
    type("Name", "Cedar sidewalk");
    choose(WILLOW.id);
    showTab();
    fireEvent.click(screen.getByRole("button", { name: "Stay in Cedar Bend" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Your other tabs are still in Willow Prairie. Workspace not found");
    expect(screen.getByLabelText("Name")).toHaveValue("Cedar sidewalk");
  });

  it("asks for a form that guards its own close, whose text may be out of sight", () => {
    const Guarded = () => { useLeaveWarning(true); return <p>Step two</p>; };
    render(inTab(<Guarded />));
    choose(WILLOW.id);
    showTab();
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("does not ask about a form emptied by its save, a search box or a map layer", () => {
    const Page = () => {
      const [name, setName] = useState("");
      return <>
        <form><label>Name<input value={name} onChange={(event) => setName(event.target.value)} /></label></form>
        <button onClick={() => setName("")}>Save</button>
        <label>Find<input type="search" /></label>
        <label>Crashes<input type="checkbox" /></label>
      </>;
    };
    render(inTab(<Page />));
    type("Name", "Cedar sidewalk");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    type("Find", "oak");
    fireEvent.click(screen.getByLabelText("Crashes"));
    choose(WILLOW.id);
    showTab();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("follows a workspace joined in the other tab, which its list does not have yet", () => {
    render(inTab(<Form />, [CEDAR]));
    choose(WILLOW.id);
    showTab();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("pins the workspace shown when the browser's choice is one the server ignored", () => {
    choose("99999999-9999-4999-8999-999999999999");
    render(inTab(<Form />));
    expect(readChosenWorkspaceId()).toBe(CEDAR.id);
    expect(refresh).not.toHaveBeenCalled();
  });
});
