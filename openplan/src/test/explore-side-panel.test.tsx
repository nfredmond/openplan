import { render, screen } from "@testing-library/react";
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

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function renderExplore() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/workspaces/current")) {
        return json({ workspaceId: WORKSPACE_ID, name: "Test agency", role: "member" });
      }
      return json({}, 404);
    })
  );
  render(
    <CartographicProvider>
      <ExploreWorkbench projectPlace={null} openedForProject={null} projectAreaNotice={null} />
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
});
