import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A signed-in person can reach the new-password form without an emailed link.
 * The account actions are drawn in three places, one per window size, so each
 * must carry both of them.
 */

let user: { id: string; email: string } | null;
const { getUser, redirect, router } = vi.hoisted(() => ({ getUser: vi.fn(), redirect: vi.fn(), router: { refresh: vi.fn() } }));

vi.mock("next/navigation", () => ({
  redirect, useRouter: () => router, usePathname: () => "/", useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) }),
  }),
}));
vi.mock("@/lib/workspaces/current", async (original) => ({
  ...(await original<typeof import("@/lib/workspaces/current")>()),
  loadWorkspaceContext: async () => ({
    membership: { workspace_id: "w1", role: "member", workspaces: null },
    workspace: { name: "Agency" },
    options: [],
  }),
}));

const { passthrough, nothing } = vi.hoisted(() => ({
  passthrough: ({ children }: { children?: ReactNode }) => <>{children}</>,
  nothing: () => null,
}));
vi.mock("@/components/cartographic/cartographic-context", () => ({ CartographicProvider: passthrough }));
vi.mock("@/components/cartographic/aerial-ortho-layer-context", () => ({ AerialOrthoLayerProvider: passthrough }));
vi.mock("@/components/cartographic/cartographic-overview-surface", () => ({ CartographicOverviewSurface: passthrough }));
vi.mock("@/components/cartographic/map-surface-only", () => ({ MapSurfaceOnly: nothing }));
vi.mock("@/components/cartographic/cartographic-map-backdrop-loader", () => ({ CartographicMapBackdropLoader: nothing }));
vi.mock("@/components/cartographic/cartographic-inspector-dock-connected", () => ({ CartographicInspectorDockConnected: nothing }));
vi.mock("@/components/assistant/app-copilot", () => ({ AppCopilot: nothing }));
vi.mock("@/components/cartographic/cartographic-rail", () => ({
  CartographicRail: ({ accountControl }: { accountControl: ReactNode }) => <div data-testid="phone-sheet">{accountControl}</div>,
}));
vi.mock("@/components/cartographic/cartographic-header", () => ({
  CartographicHeader: ({ accountControl }: { accountControl: ReactNode }) => <div data-testid="header">{accountControl}</div>,
}));

import AppLayout from "@/app/(app)/layout";

/** The frame of a signed-in page: the layout, then the shell it hands its client and user to. */
async function renderFrame() {
  const frame = await AppLayout({ children: null });
  render(await frame.type(frame.props));
}

const places = () => [
  screen.getByTestId("phone-sheet"),
  screen.getByTestId("header"),
  screen.getByRole("region", { name: "Account" }),
];

describe("the account actions", () => {
  beforeEach(() => {
    user = { id: "u1", email: "planner@example.gov" };
    getUser.mockReset().mockImplementation(async () => ({ data: { user } }));
    redirect.mockReset();
  });

  it("asks the sign-in service who the user is once for the frame of a page", async () => {
    await renderFrame();
    expect(getUser).toHaveBeenCalledTimes(1);
    expect(redirect).not.toHaveBeenCalled();
    expect(screen.getByRole("region", { name: "Account" })).toHaveTextContent("planner@example.gov");
  });

  it("offers a change of password beside Sign out at every window size", async () => {
    await renderFrame();
    for (const place of places()) {
      expect(within(place).getByRole("link", { name: "Change password" })).toHaveAttribute("href", "/reset-password");
      expect(within(place).getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    }
  });

  it("sends a visitor to sign in, and offers only Sign in", async () => {
    user = null;
    await renderFrame();
    expect(redirect).toHaveBeenCalledWith("/sign-in");
    for (const place of places()) {
      expect(within(place).getByRole("link", { name: "Sign in" })).toBeInTheDocument();
      expect(within(place).queryByRole("link", { name: "Change password" })).not.toBeInTheDocument();
    }
  });
});
