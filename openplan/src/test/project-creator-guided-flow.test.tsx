import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const pushMock = vi.fn();
const refreshMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, refresh: refreshMock }),
}));

import { ProjectWorkspaceCreator } from "@/components/projects/project-workspace-creator";

/**
 * Starting a project, as a flow.
 *
 * Three behaviours here are easy to lose in a conversion and expensive to lose
 * in use: the response's `details` being preferred over its generic `error`,
 * the navigation happening ONLY when there is an id to navigate to, and the
 * paragraph explaining that "project" is not "workspace".
 *
 * MUTATION-VERIFIED — see the tail of this file.
 */

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn(async () => ({
    ok: true,
    json: async () => ({ projectRecordId: "22222222-2222-4222-8222-222222222222" }),
  }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  window.history.replaceState(null, "", "/");
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

function start(name = "Ridge Road safety") {
  render(<ProjectWorkspaceCreator />);
  fireEvent.click(screen.getByTestId("project-workspace-creator-open"));
  fireEvent.change(screen.getByLabelText("Project name"), { target: { value: name } });
  fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
}

describe("starting a project", () => {
  it("opens on arrival at the project link and reopens from the same keyboard link", async () => {
    window.history.replaceState(null, "", "/projects?view=list#create-project");
    render(<><a href="#create-project">Create a project</a><ProjectWorkspaceCreator /></>);
    expect(screen.getByLabelText("Project name")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toContainElement(document.activeElement as HTMLElement);
    // The address keeps its page and search, so a reload or Back opens no blank form.
    await waitFor(() => expect(window.location.hash).toBe(""));
    expect(window.location.pathname + window.location.search).toBe("/projects?view=list");
    fireEvent.click(screen.getByLabelText("Close without saving"));
    expect(screen.queryByLabelText("Project name")).toBeNull();
    // Enter activates an anchor with a zero-detail click. The address stays as it is.
    expect(fireEvent.click(screen.getByText("Create a project"), { detail: 0 })).toBe(false);
    expect(screen.getByLabelText("Project name")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("opens for a hash change without resetting an in-progress answer", () => {
    render(<ProjectWorkspaceCreator />);
    window.history.replaceState(null, "", "/projects#create-project");
    fireEvent(window, new HashChangeEvent("hashchange"));
    const name = screen.getByLabelText("Project name");
    fireEvent.change(name, { target: { value: "Bridge" } });
    fireEvent(window, new HashChangeEvent("hashchange"));
    expect(name).toHaveValue("Bridge");
  });

  it("is behind a button, and still says it is not a new workspace", () => {
    render(<ProjectWorkspaceCreator />);

    expect(screen.getByTestId("project-workspace-creator-open")).toBeInTheDocument();
    expect(screen.queryByLabelText("Project name")).toBeNull();
    // "Workspace" means a tenant everywhere else in the product. A planner who
    // thinks this button makes one expects an empty world and gets a record in
    // the world they are already in. The sentence used to sit under a "Start a
    // project" card; the creator is only a header button now, so it is said on
    // the first question, which is the first thing the button shows.
    fireEvent.click(screen.getByTestId("project-workspace-creator-open"));
    expect(screen.getByText(/It does not create a new workspace/i)).toBeInTheDocument();
  });

  it("posts the same five keys, blanks raw", async () => {
    start();
    fireEvent.click(screen.getByRole("button", { name: "Start the project" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/projects");
    expect(JSON.parse(String(init.body))).toEqual({
      projectName: "Ridge Road safety",
      // Raw, as the inline form sent it — not tidied into undefined.
      summary: "",
      planType: "corridor_plan",
      deliveryPhase: "scoping",
      status: "active",
    });
  });

  it("prefers the server's specific message over its generic one", async () => {
    // The route answers with `details` beside `error`; showing `error` tells a
    // planner less than the server was willing to say.
    fetchMock.mockResolvedValueOnce({
      ok: false,
      json: async () => ({
        error: "Failed to create project",
        details: "A project called Ridge Road safety already exists in this workspace",
      }),
    });

    start();
    fireEvent.click(screen.getByRole("button", { name: "Start the project" }));

    expect(
      await screen.findByText(/already exists in this workspace/i)
    ).toBeInTheDocument();
  });

  it("navigates only when the response carries an id", async () => {
    // `projectRecordId` is optional. Pushing without it lands on
    // /projects/undefined.
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ workspaceId: "w" }) });

    start();
    fireEvent.click(screen.getByRole("button", { name: "Start the project" }));

    await waitFor(() => expect(refreshMock).toHaveBeenCalled());
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("goes to the project when there is one to go to", async () => {
    start();
    fireEvent.click(screen.getByRole("button", { name: "Start the project" }));

    await waitFor(() =>
      expect(pushMock).toHaveBeenCalledWith("/projects/22222222-2222-4222-8222-222222222222")
    );
  });

  it("states the name limit and stops a longer name on the screen that has the field", () => {
    start("n".repeat(121));

    // Still on the first question, with the name field and the reason in view.
    const name = screen.getByLabelText("Project name");
    expect(name).toHaveAttribute("maxlength", "120");
    expect(screen.getByText("Up to 120 characters.")).toBeInTheDocument();
    // One problem, said once, at the field.
    expect(screen.getAllByText("Project name: use 120 characters or fewer. It has 121 now.")).toHaveLength(1);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.queryByLabelText("Project type")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();

    // The typed name is kept, and a name at the limit moves on.
    expect(name).toHaveValue("n".repeat(121));
    fireEvent.change(name, { target: { value: "n".repeat(120) } });
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    expect(screen.getByLabelText("Project type")).toBeInTheDocument();
  });

  it("stops a description over its limit on the first screen", () => {
    render(<ProjectWorkspaceCreator />);
    fireEvent.click(screen.getByTestId("project-workspace-creator-open"));
    fireEvent.change(screen.getByLabelText("Project name"), { target: { value: "Ridge Road safety" } });
    fireEvent.change(screen.getByLabelText("Project description"), { target: { value: "s".repeat(2001) } });
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    expect(screen.getAllByText("Project description: use 2,000 characters or fewer. It has 2,001 now.")).toHaveLength(1);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.queryByLabelText("Project type")).toBeNull();
  });

  it("will not start a project with no name", () => {
    render(<ProjectWorkspaceCreator />);
    fireEvent.click(screen.getByTestId("project-workspace-creator-open"));
    fireEvent.click(screen.getByRole("button", { name: /^Next/ }));

    expect(
      screen.getAllByText(/Give the project a name before you start it/i).length
    ).toBeGreaterThanOrEqual(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
