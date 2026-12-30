import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const range = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const query = { select: () => query, eq: () => query, order: () => query, range };
    return { from: () => query };
  },
}));
import { ProjectContracts, readProjectContracts } from "@/components/invoicing/contracts/project-contracts";

afterEach(cleanup);
const rows = [{ id: "eng-1", title: "Corridor contract", engagement_kind: "contract" }];
const show = (props: { rows: typeof rows | null; role: string | null }) =>
  render(<ProjectContracts projectId="project-1" workspaceId="workspace-1" {...props} />);
const links = () => screen.queryAllByRole("link").map((link) => link.textContent);

describe("a project's contracts", () => {
  it("lets a viewer read the titles without a link to a page that refuses them", () => {
    show({ rows, role: "viewer" });
    expect(screen.getByText("Corridor contract")).toBeInTheDocument();
    expect(links()).toEqual(["Open the client contracts"]);
    cleanup();
    // A role that could not be read is treated the same way.
    show({ rows, role: null });
    expect(links()).toEqual(["Open the client contracts"]);
  });

  it("offers to add a contract only to someone who can", () => {
    show({ rows: [], role: "member" });
    expect(screen.getByText("No contracts linked to this project yet.")).toBeInTheDocument();
    expect(links()).toEqual(["Weekly assignment management", "Open the client contracts"]);
    cleanup();
    show({ rows: [], role: "owner" });
    expect(links()).toEqual(["Weekly assignment management", "Create a project-linked contract in Invoicing"]);
    cleanup();
    show({ rows, role: "owner" });
    expect(links()).toEqual(["Weekly assignment management", "Corridor contract", "Open the client contracts"]);
  });

  it("reads on when the server returns fewer rows than asked for", async () => {
    const all = Array.from({ length: 5 }, (_, i) => ({ ...rows[0], id: `${i}` }));
    range.mockImplementation(async (from: number) => ({ data: all.slice(from, from + 2), error: null }));
    expect(await readProjectContracts("project-1", "workspace-1")).toEqual(all);
    range.mockReset();
  });

  it("reports a list cut off by a failed read as unread, not as shorter", async () => {
    range.mockResolvedValueOnce({ data: Array.from({ length: 200 }, (_, i) => ({ ...rows[0], id: `${i}` })), error: null }).mockResolvedValueOnce({ data: null, error: { message: "timeout" } });
    expect(await readProjectContracts("project-1", "workspace-1")).toBeNull();
    show({ rows: null, role: "owner" });
    expect(screen.getByText(/Contracts could not be read/)).toBeInTheDocument();
  });
});
