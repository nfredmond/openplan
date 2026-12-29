import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The map package pages offer their controls to the roles the routes accept. */

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const PACKAGE_ID = "22222222-2222-4222-8222-222222222222";

const state = vi.hoisted(() => ({ role: "member" as string | null }));

const rows: Record<string, unknown> = {
  projects: [{ id: "project-1", name: "Main Street" }],
  project_map_packages: {
    id: PACKAGE_ID,
    workspace_id: WORKSPACE_ID,
    title: "Main Street figures",
    state: "running",
    source: "agent",
    deliverable: "figures",
    created_at: "2026-12-01T00:00:00.000Z",
    progress: null,
    receipt: null,
    project: null,
    funding_opportunity: null,
  },
};
let packages: unknown[] = [];

function query(table: string) {
  const single = () =>
    Promise.resolve(
      table === "workspace_members"
        ? state.role
          ? { data: { role: state.role }, error: null }
          : { data: null, error: { message: "read failed" } }
        : { data: rows[table] ?? null, error: null }
    );
  const list = Promise.resolve({ data: table === "project_map_packages" ? packages : (rows[table] ?? []), error: null });
  const builder: Record<string, unknown> = { maybeSingle: single, then: list.then.bind(list) };
  for (const method of ["select", "eq", "is", "order", "limit"]) builder[method] = () => builder;
  return builder;
}

vi.mock("next/navigation", () => ({
  redirect: () => { throw new Error("redirect"); },
  notFound: () => { throw new Error("notFound"); },
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) },
    from: query,
  }),
}));
vi.mock("@/lib/workspaces/current", () => ({
  loadCurrentWorkspaceMembership: async () => ({
    membership: { workspace_id: WORKSPACE_ID, role: state.role },
    workspace: { name: "Test Agency" },
  }),
}));
vi.mock("@/components/map-packages/map-package-creator", () => ({
  MapPackageCreator: () => <button type="button">Make maps</button>,
}));

import MapPackagePage from "@/app/(app)/maps/[packageId]/page";
import MapsPage from "@/app/(app)/maps/page";

const NOTE = "Your role has read-only access.";
const renderList = async () => render(await MapsPage({ searchParams: Promise.resolve({}) }));
const renderRecord = async () => render(await MapPackagePage({ params: Promise.resolve({ packageId: PACKAGE_ID }) }));

beforeEach(() => {
  state.role = "member";
  packages = [];
});
afterEach(cleanup);

describe("map packages", () => {
  it("offers a member the controls", async () => {
    await renderList();
    expect(screen.getByRole("button", { name: "Make maps" })).toBeInTheDocument();
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
    cleanup();

    await renderRecord();
    expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
  });

  it("leaves them out for a read-only member, who can still open a package", async () => {
    state.role = "viewer";
    await renderList();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByText(/make maps/i)).not.toBeInTheDocument();
    expect(screen.getAllByText(NOTE)).toHaveLength(1);
    cleanup();

    packages = [rows.project_map_packages];
    await renderList();
    expect(screen.getByRole("link", { name: "Main Street figures" })).toHaveAttribute("href", `/maps/${PACKAGE_ID}`);
    cleanup();

    await renderRecord();
    expect(screen.getByText("Main Street figures")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Stop" })).not.toBeInTheDocument();
    expect(screen.getAllByText(NOTE)).toHaveLength(1);
  });

  it("offers no Stop and says why when the role could not be read", async () => {
    state.role = null;
    await renderRecord();
    expect(screen.queryByRole("button", { name: "Stop" })).not.toBeInTheDocument();
    expect(screen.getAllByText(/your role in this workspace/).length).toBeGreaterThan(0);
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
  });
});
