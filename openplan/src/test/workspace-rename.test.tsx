import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * An owner or admin can rename the workspace. The memberships and workspaces
 * below are rows, and the fake clients filter them, so a dropped `.eq` or role
 * check changes what the tests see.
 */

const A = "550e8400-e29b-41d4-a716-446655440000";
const B = "550e8400-e29b-41d4-a716-446655440001";

type Row = Record<string, unknown>;
let user: { id: string } | null;
let members: Row[];
let workspaces: Row[];
let writeError: { message: string } | null;
const refresh = vi.fn();

function filtered(rows: () => Row[], change?: Row) {
  const filters: [string, unknown][] = [];
  const query = {
    select: () => query,
    eq: (column: string, value: unknown) => {
      filters.push([column, value]);
      return query;
    },
    maybeSingle: async () => {
      if (change && writeError) return { data: null, error: writeError };
      const found = rows().filter((row) => filters.every(([column, value]) => row[column] === value));
      if (change) found.forEach((row) => Object.assign(row, change));
      if (found.length > 1) return { data: null, error: { message: "more than one row" } };
      return { data: found[0] ?? null, error: null };
    },
  };
  return query;
}

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user } }) },
    from: () => filtered(() => members),
  }),
  createServiceRoleClient: () => ({
    from: () => ({ update: (change: Row) => filtered(() => workspaces, change) }),
  }),
}));

import { PATCH } from "@/app/api/workspaces/name/route";
import { WorkspaceNameField } from "@/components/workspaces/workspace-name-field";

function patch(body: unknown, headers: Record<string, string> = {}) {
  return PATCH(
    new NextRequest("http://localhost/api/workspaces/name", {
      method: "PATCH",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  refresh.mockReset();
  user = { id: "u1" };
  members = [{ workspace_id: A, user_id: "u1", role: "owner" }];
  workspaces = [
    { id: A, name: "Agncy", slug: "agncy" },
    { id: B, name: "Other", slug: "other" },
  ];
  writeError = null;
});

describe("PATCH /api/workspaces/name", () => {
  it("refuses a request marked as coming from the Planner Agent, even from an owner", async () => {
    const response = await patch(
      { workspaceId: A, name: "Agency" },
      { "x-openplan-assistant-execution-source": "planner_agent_quick_link" },
    );
    expect(response.status).toBe(403);
    expect(workspaces[0].name).toBe("Agncy");
  });

  it.each(["owner", "admin"])("lets an %s change the name and nothing else", async (role) => {
    members[0].role = role;
    const response = await patch({ workspaceId: A, name: "  Agency  " });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ workspaceId: A, name: "Agency" });
    expect(workspaces).toEqual([
      { id: A, name: "Agency", slug: "agncy" },
      { id: B, name: "Other", slug: "other" },
    ]);
  });

  it.each(["member", "viewer"])("refuses a %s", async (role) => {
    members[0].role = role;
    expect((await patch({ workspaceId: A, name: "Agency" })).status).toBe(403);
    expect(workspaces[0].name).toBe("Agncy");
  });

  it("refuses the owner of another workspace", async () => {
    expect((await patch({ workspaceId: B, name: "Mine now" })).status).toBe(404);
    expect(workspaces[1].name).toBe("Other");
  });

  it("refuses a signed-out caller", async () => {
    user = null;
    expect((await patch({ workspaceId: A, name: "Agency" })).status).toBe(401);
    expect(workspaces[0].name).toBe("Agncy");
  });

  it("refuses a blank, overlong or unprintable name and accepts 120 characters in any script", async () => {
    for (const name of ["", "   ", "\u200b", "a".repeat(121), "Two\nlines", "Nul\u0000"]) {
      expect((await patch({ workspaceId: A, name })).status, JSON.stringify(name)).toBe(400);
    }
    expect(workspaces[0].name).toBe("Agncy");
    for (const name of ["a".repeat(120), "Office of Planning & Transit (District 3)", "交通規劃"]) {
      expect((await patch({ workspaceId: A, name })).status, name).toBe(200);
      expect(workspaces[0].name).toBe(name);
    }
  });

  it.each([
    ["!!!", "Use at least one letter or number."],
    ["\u200b", "Use at least one letter or number."],
    ["", "Enter a name of 1 to 120 characters."],
    ["a".repeat(121), "Enter a name of 1 to 120 characters."],
    ["Two\nlines", "Put the name on one line, without tabs."],
  ])("names the rule %j broke", async (name, error) => {
    expect(await (await patch({ workspaceId: A, name })).json()).toEqual({ error });
  });

  it("does not claim a save the database refused", async () => {
    writeError = { message: "permission denied for table workspaces" };
    const response = await patch({ workspaceId: A, name: "Agency" });
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain("permission denied");
  });
});

describe("WorkspaceNameField", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  function open(name = "Agncy") {
    render(<WorkspaceNameField workspaceId={A} name={name} canManage />);
    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    return screen.getByLabelText("Workspace name");
  }

  it("shows a member the name and no control", () => {
    render(<WorkspaceNameField workspaceId={A} name="Agncy" canManage={false} />);
    expect(screen.getByText("Agncy")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("saves the trimmed name, shows it and refreshes the header", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ name: "Agency" }), { status: 200 }));
    const input = open();
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: " Agency " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();

    expect(await screen.findByText("Agency")).toBeInTheDocument();
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole("button", { name: "Rename" })).toHaveFocus());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ workspaceId: A, name: "Agency" });
  });

  it("keeps the typed name when the save fails", async () => {
    fetchMock.mockResolvedValue(new Response("", { status: 502 }));
    const input = open();
    fireEvent.change(input, { target: { value: "Agency" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not save the name. Try again.");
    expect(input).toHaveValue("Agency");
    await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toBeEnabled());
    expect(refresh).not.toHaveBeenCalled();
  });

  it("sends a name over the limit whole, and keeps it beside the refusal", async () => {
    const reason = "Enter a name of 1 to 120 characters.";
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: reason }), { status: 400 }));
    const input = open();
    const long = "n".repeat(121);
    // The browser would cut typed text to a limit on the field without a word.
    expect(input).not.toHaveAttribute("maxlength");
    fireEvent.change(input, { target: { value: long } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(reason);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).name).toBe(long);
    expect(input).toHaveValue(long);

    fireEvent.change(input, { target: { value: "n".repeat(120) } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("sends nothing for Cancel, Escape, a blank name or the same name", () => {
    fireEvent.change(open(), { target: { value: "Agency" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText("Agncy")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    expect(screen.getByLabelText("Workspace name")).toHaveValue("Agncy");
    fireEvent.keyDown(screen.getByLabelText("Workspace name"), { key: "Escape" });

    fireEvent.click(screen.getByRole("button", { name: "Rename" }));
    fireEvent.change(screen.getByLabelText("Workspace name"), { target: { value: "  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a name.");
    fireEvent.change(screen.getByLabelText("Workspace name"), { target: { value: "Agncy" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("button", { name: "Rename" })).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
