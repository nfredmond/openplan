/**
 * THE SHELL MAP, AND MAPBOX-GL WITH IT, LOADS ONLY WHERE IT DRAWS.
 *
 * `cartographic-shell.tsx` imported the 2,500-line backdrop statically, which
 * put mapbox-gl in the bundle of every signed-in page while the backdrop drew
 * only on the Aerial index (two-month review, finding 10). The shell now mounts
 * a loader that imports the backdrop with `next/dynamic` behind the route check.
 *
 * What this cannot prove: bundle sizes. It proves the module is not requested
 * off a map route, and the shell does not import it directly. A build and a
 * bundle report would measure the bytes; neither was run here.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  pathname: "/projects",
  backdropImported: 0,
  boundsRead: new Promise(() => {}) as Promise<unknown>,
}));

vi.mock("next/navigation", () => ({
  usePathname: () => state.pathname,
  redirect: () => {},
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: () => state.boundsRead }) }) }),
  }),
}));

vi.mock("@/lib/workspaces/current", async (original) => ({
  ...(await original<typeof import("@/lib/workspaces/current")>()),
  loadWorkspaceContext: async () => ({ membership: { workspace_id: "ws-1", role: "owner" }, workspace: null, options: [] }),
}));

/** Registered again before each test: Vitest runs a mock's factory once, so a later test would count no import. */
const countBackdropImports = () => vi.doMock("@/components/cartographic/cartographic-map-backdrop", () => {
  state.backdropImported += 1;
  return {
    CartographicMapBackdrop: ({ workspaceId, homeMapView }: { workspaceId?: string | null; homeMapView?: unknown }) => (
      <div data-testid="shell-backdrop" data-workspace={workspaceId ?? ""} data-home={JSON.stringify(homeMapView)} />
    ),
  };
});

type HomeMapView = { center: [number, number]; zoom: number };

async function renderLoader(pathname: string, homeMapView?: Promise<HomeMapView | null>) {
  state.pathname = pathname;
  const { CartographicMapBackdropLoader } = await import(
    "@/components/cartographic/cartographic-map-backdrop-loader"
  );
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(<CartographicMapBackdropLoader workspaceId="ws-1" homeMapView={homeMapView} />);
  });
  return view;
}

beforeEach(() => {
  vi.resetModules();
  countBackdropImports();
  state.backdropImported = 0;
  delete document.body.dataset.mapOwner;
});

afterEach(() => cleanup());

describe("the shell map loader", () => {
  it("never requests the backdrop on an ordinary page, and still marks the page", async () => {
    await renderLoader("/projects");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(state.backdropImported).toBe(0);
    expect(screen.queryByTestId("shell-backdrop")).toBeNull();
    // The flag the backdrop used to set here; it hides the shell's inspector dock.
    expect(document.body.dataset.mapOwner).toBe("true");
  });

  it("does not load it on a route that builds its own map either", async () => {
    await renderLoader("/safety");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(state.backdropImported).toBe(0);
    expect(document.body.dataset.mapOwner).toBe("true");
  });

  it("loads and draws the backdrop on the Aerial index", async () => {
    await renderLoader("/aerial");
    expect(await screen.findByTestId("shell-backdrop")).toHaveAttribute("data-workspace", "ws-1");
    expect(state.backdropImported).toBe(1);
    expect(document.body.dataset.mapOwner).toBeUndefined();
  });

  it("does not wait for the workspace's home area off a map route", async () => {
    await renderLoader("/projects", new Promise(() => {}));
    expect(document.body.dataset.mapOwner).toBe("true");
    expect(screen.queryByTestId("cartographic-map-backdrop-placeholder")).toBeNull();
  });

  it("holds the map's place on the Aerial index until the home area answers, then frames it", async () => {
    let answer!: (view: HomeMapView) => void;
    await renderLoader("/aerial", new Promise((resolve) => { answer = resolve; }));
    expect(screen.getByTestId("cartographic-map-backdrop-placeholder")).toHaveTextContent("Loading the map");
    expect(screen.queryByTestId("shell-backdrop")).toBeNull();
    const view: HomeMapView = { center: [-90, 40], zoom: 9 };
    await act(async () => answer(view));
    expect(await screen.findByTestId("shell-backdrop")).toHaveAttribute("data-home", JSON.stringify(view));
  });

  it("lets the shell answer with its page while the home area is still being read", async () => {
    const { CartographicShell } = await import("@/components/cartographic/cartographic-shell");
    const { createClient } = await import("@/lib/supabase/server");
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    const shell = await Promise.race([
      CartographicShell({ children: <p>Page</p>, supabase, user }),
      new Promise((resolve) => setTimeout(() => resolve("still waiting"), 500)),
    ]);
    expect(shell).not.toBe("still waiting");
  });

  it("is what the shell mounts; the shell does not import the backdrop itself", () => {
    const shell = readFileSync(
      path.join(process.cwd(), "src/components/cartographic/cartographic-shell.tsx"),
      "utf8",
    );
    expect(shell).toMatch(/import\s*\{\s*CartographicMapBackdropLoader\s*\}\s*from\s*["']\.\/cartographic-map-backdrop-loader["']/);
    expect(shell).toContain("<CartographicMapBackdropLoader");
    expect(shell).not.toMatch(/from\s*["']\.\/cartographic-map-backdrop["']/);
    expect(shell).not.toMatch(/from\s*["']mapbox-gl["']/);
  });
});
