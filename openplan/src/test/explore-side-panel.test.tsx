import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CartographicProvider } from "@/components/cartographic/cartographic-context";
import { ExploreWorkbench } from "@/app/(app)/explore/_components/explore-workbench";

/**
 * The right-hand panel on Explore, mounted without a map key so no map is
 * built. jsdom has no box model, so the height check reads the classes that
 * decide it. It cannot see a stylesheet rule that turns the panel into flex.
 */

vi.mock("next/navigation", () => ({
  usePathname: () => "/explore",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("mapbox-gl", () => ({ default: { Map: vi.fn(), accessToken: "" } }));

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const PROJECT_ID = "33333333-3333-4333-8333-333333333333";
const PROJECT = { id: PROJECT_ID, name: "Main Street safety", workspace_id: WORKSPACE_ID };
const HOME = {
  home_geography_source: "tigerweb",
  home_geography_kind: "county",
  home_geography_ref: "99999",
  home_geography_label: "Example County, ZZ",
  home_country_code: "US",
  home_subdivision_code: "ZZ",
  home_min_lon: -83.2,
  home_min_lat: 39.8,
  home_max_lon: -82.8,
  home_max_lat: 40.1,
  home_geometry_geojson: {
    type: "Polygon",
    coordinates: [[[-83.2, 39.8], [-82.8, 39.8], [-82.8, 40.1], [-83.2, 40.1], [-83.2, 39.8]]],
  },
  home_geography_set_at: "2026-07-27T00:00:00.000Z",
};
const NO_DATASETS = /No datasets are linked to this project yet/;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function renderExplore(
  projects: Response = json({ projects: [PROJECT] }),
  role = "member",
  projectAreaNotice: string | null = null,
  workspace: Response | null = null
) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/workspaces/current")) {
        return workspace ?? json({ workspaceId: WORKSPACE_ID, name: "Test agency", role });
      }
      if (url.startsWith("/api/workspaces/home-geography")) return json({ homeGeography: HOME });
      if (url === "/api/workspace-gis/layers") return json({
        workspaceId: WORKSPACE_ID,
        layers: [{ layer: { id: "a", name: "Trail routes", style: { color: "#114477" } } }],
      });
      if (url === "/api/projects") return projects;
      if (url.startsWith("/api/analysis/context")) {
        const chosen = new URL(url, "http://localhost").searchParams.get("projectId");
        return json({ project: chosen ? PROJECT : null, linkedDatasets: [], migrationPending: false });
      }
      return json({}, 404);
    })
  );
  render(
    <CartographicProvider>
      <ExploreWorkbench projectPlace={null} openedForProject={null} projectAreaNotice={projectAreaNotice} />
    </CartographicProvider>
  );
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN", "");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Explore side panel", () => {
  it("lists agency layers even when Corridor Analysis cannot draw a map", async () => {
    renderExplore();
    expect(await screen.findByText("Trail routes")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Trail routes" })).toBeDisabled();
    expect(screen.queryByText(/No layers uploaded/)).toBeNull();
  });

  it("leaves the run controls out for a read-only member and keeps the history", async () => {
    renderExplore();
    expect(await screen.findByRole("button", { name: "Run Analysis" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Study area" })).toBeInTheDocument();
    expect(screen.queryByText("Your role has read-only access.")).not.toBeInTheDocument();
    cleanup();

    renderExplore(undefined, "viewer");
    expect(await screen.findByText("Your role has read-only access.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Run Analysis" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Set up the analysis" })).not.toBeInTheDocument();
    expect(screen.queryByText("Study area set")).not.toBeInTheDocument();
    expect(document.querySelector('input[type="file"]')).toBeNull();
    expect(screen.getByRole("heading", { name: "Analysis run history" })).toBeInTheDocument();
  });

  it("tells a read-only member which area the map shows and why it is not the project's", async () => {
    renderExplore(undefined, "viewer", "Main Street safety has no study area of its own yet.");
    expect(await screen.findByText("The map shows this workspace's home geography (Example County, ZZ).")).toBeInTheDocument();
    expect(screen.getByText("Main Street safety has no study area of its own yet.")).toBeInTheDocument();
    expect(screen.queryByText(/Change or clear it here/)).not.toBeInTheDocument();
  });

  it("drops the missing-name message as a workspace name is typed", async () => {
    renderExplore(undefined, "member", null, json({ error: "Workspace membership not found" }, 404));
    fireEvent.click(await screen.findByRole("button", { name: "Create workspace" }));
    const message = "Enter a name for your workspace before creating it.";
    expect(await screen.findByText(message)).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("Your agency or firm's name"), { target: { value: "Example agency" } });
    expect(screen.queryByText(message)).not.toBeInTheDocument();
  });

  it("never squeezes the result board or run history to fit the panel", async () => {
    renderExplore();
    const rail = screen.getByTestId("explore-rail");
    const history = (await screen.findByRole("heading", { name: "Analysis run history" })).closest("article")!;
    const board = screen.getByText("Result board").closest("section")!;

    expect(history.parentElement).toBe(rail);
    expect(board.parentElement).toBe(rail);
    expect(rail).toHaveClass("overflow-y-auto");
    const canShrink = [...rail.children].filter((child) => !child.classList.contains("shrink-0"));
    expect(rail.classList.contains("flex") ? canShrink : []).toEqual([]);
  });

  it("says nothing about a project's datasets until a project is chosen", async () => {
    renderExplore();
    expect(await screen.findByText("Pick a project to attribute your runs to it.")).toBeInTheDocument();
    const menu = screen.getByRole("combobox", { name: "Attribute analysis to project" });
    expect(menu).toHaveDisplayValue("No project selected");
    expect(screen.queryByText(NO_DATASETS)).not.toBeInTheDocument();

    fireEvent.change(menu, { target: { value: PROJECT_ID } });
    expect(await screen.findByText(NO_DATASETS)).toBeInTheDocument();
    expect(screen.getByText("Runs you save will be attributed to this project.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Project" })).toHaveAttribute("href", `/projects/${PROJECT_ID}`);
  });

  it("says the workspace has no projects only after the list was read", async () => {
    renderExplore(json({ projects: [] }));
    expect(await screen.findByText("This workspace has no projects yet.")).toBeInTheDocument();
  });

  it("does not claim there are no projects when the list could not be read", async () => {
    renderExplore(json({ error: "down" }, 500));
    expect(await screen.findByText("No project selected.")).toBeInTheDocument();
    expect(screen.queryByText("This workspace has no projects yet.")).not.toBeInTheDocument();
  });
});
