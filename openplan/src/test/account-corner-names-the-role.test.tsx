import type { ReactNode } from "react";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The account corner of the signed-in shell printed the stored role ("owner")
 * on the same screen whose page chip and team rows said "Owner". It is the one
 * place every signed-in page shows the role, so it uses the shared label.
 *
 * The shell's children are replaced with empty parts. Only the account corner
 * and the real `resolveWorkspaceShellState` are under test, and that a record
 * page inside the shell is held to the workspace the shell shows.
 */
const authGetUser = vi.fn();
const loadContext = vi.fn();

const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
  useRouter: () => ({ refresh }),
  usePathname: () => "/projects",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: authGetUser },
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
    }),
  }),
}));

vi.mock("@/lib/workspaces/current", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/workspaces/current")>()),
  loadWorkspaceContext: (...args: unknown[]) => loadContext(...args),
}));

const { passThrough, nothing } = vi.hoisted(() => ({
  passThrough: ({ children }: { children?: React.ReactNode }) => children ?? null,
  nothing: () => null,
}));

vi.mock("@/components/assistant/app-copilot", () => ({ AppCopilot: nothing }));
vi.mock("@/components/nav/navigation-progress", () => ({ NavigationProgress: nothing }));
vi.mock("@/components/onboarding/onboarding-wizard", () => ({ OnboardingWizard: () => "first workspace" }));
vi.mock("@/components/cartographic/cartographic-context", () => ({ CartographicProvider: passThrough }));
vi.mock("@/components/cartographic/aerial-ortho-layer-context", () => ({ AerialOrthoLayerProvider: passThrough }));
vi.mock("@/components/cartographic/cartographic-zoom-controls", () => ({ CartographicZoomControls: nothing }));
vi.mock("@/components/cartographic/cartographic-header", () => ({ CartographicHeader: nothing }));
vi.mock("@/components/cartographic/cartographic-inspector-dock-connected", () => ({
  CartographicInspectorDockConnected: nothing,
}));
vi.mock("@/components/cartographic/cartographic-layer-deep-link", () => ({ CartographicLayerDeepLink: nothing }));
vi.mock("@/components/cartographic/cartographic-layers-panel", () => ({ CartographicLayersPanel: nothing }));
vi.mock("@/components/cartographic/cartographic-map-reading-toggle", () => ({
  CartographicMapReadingToggle: nothing,
}));
vi.mock("@/components/cartographic/map-surface-only", () => ({ MapSurfaceOnly: nothing }));
vi.mock("@/components/cartographic/cartographic-map-backdrop-loader", () => ({
  CartographicMapBackdropLoader: nothing,
}));
vi.mock("@/components/cartographic/cartographic-map-legend", () => ({ CartographicMapLegend: nothing }));
vi.mock("@/components/cartographic/cartographic-overview-surface", () => ({
  CartographicOverviewSurface: passThrough,
}));
vi.mock("@/components/cartographic/cartographic-rail", () => ({ CartographicRail: nothing }));

import { RecordStamp } from "@/components/workspaces/workspace-time-zone-context";
import { CartographicShell } from "@/components/cartographic/cartographic-shell";
import { RecordWorkspaceGate } from "@/components/workspaces/record-workspace-gate";
import { WorkspaceMembershipRequired } from "@/components/workspaces/workspace-membership-required";

async function accountCorner(children: ReactNode = <p>page</p>) {
  // The layout hands the shell its client and the user it already checked.
  const { createClient } = await import("@/lib/supabase/server");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  render(await CartographicShell({ children, supabase, user }));
  return screen.getByRole("region", { name: "Account" });
}

function signedInAs(role: string | null) {
  authGetUser.mockResolvedValue({ data: { user: { id: "user-1", email: "planner@example.gov" } } });
  loadContext.mockResolvedValue(
    role
      ? {
          membership: { workspace_id: "workspace-1", role, workspaces: { name: "Transit District" } },
          workspace: { name: "Transit District" },
          options: [],
        }
      : { membership: undefined, workspace: null, options: [] },
  );
}

describe("the account corner names the role", () => {
  beforeEach(() => {
    authGetUser.mockReset();
    loadContext.mockReset();
  });

  it.each([
    ["owner", "Owner"],
    ["admin", "Admin"],
    ["member", "Member"],
    ["viewer", "Viewer"],
  ])("writes a stored %s as %s", async (stored, shown) => {
    signedInAs(stored);

    const corner = await accountCorner();

    expect(corner).toHaveTextContent("planner@example.gov");
    expect(corner.querySelector(".op-cart-account__role")).toHaveTextContent(new RegExp(`^${shown}$`));
  });

  it("keeps the words for a person with no workspace", async () => {
    signedInAs(null);
    expect((await accountCorner()).querySelector(".op-cart-account__role")).toHaveTextContent(/^No membership$/);
  });

  it("says Preview mode to a visitor who is not signed in", async () => {
    authGetUser.mockResolvedValue({ data: { user: null } });

    const corner = await accountCorner();

    expect(corner).toHaveTextContent("Guest session");
    expect(corner.querySelector(".op-cart-account__role")).toHaveTextContent(/^Preview mode$/);
    expect(loadContext).not.toHaveBeenCalled();
  });

  it("hands the pages inside it the workspace's time zone", async () => {
    signedInAs("member");
    const context = await loadContext();
    loadContext.mockResolvedValue({ ...context, workspace: { ...context.workspace, time_zone: "America/New_York" } });
    await accountCorner(<p><RecordStamp value="2026-12-29T17:00:00Z" /></p>);
    expect(screen.getByText(/Dec 29, 2026, 12:00\sPM EST/)).toBeInTheDocument();
  });
});

describe("the workspace the tab shows", () => {
  beforeEach(() => refresh.mockReset());

  it("is carried on the frame, where every request reads it", async () => {
    signedInAs("member");
    await accountCorner();
    expect(document.querySelector("[data-page-workspace]")).toHaveAttribute("data-page-workspace", "workspace-1");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("is read again when a page finds the person is no longer in it", async () => {
    signedInAs("member");
    await accountCorner(<WorkspaceMembershipRequired moduleLabel="Projects" />);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("does not offer to set up a first workspace to a person who left the one shown", async () => {
    signedInAs(null);
    loadContext.mockResolvedValue({ ...(await loadContext()), refusal: "left" });
    await accountCorner();
    expect(screen.queryByText("first workspace")).toBeNull();
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

describe("a record page inside the shell", () => {
  it.each([
    ["workspace-1", "record", "Open County"],
    ["workspace-2", "Open County", "record"],
  ])("in %s shows %s", async (workspaceId, shown, hidden) => {
    signedInAs("viewer");
    const context = await loadContext();
    loadContext.mockResolvedValue({
      ...context,
      options: [{ id: "workspace-1", name: "Transit District" }, { id: "workspace-2", name: "County" }],
    });

    await accountCorner(<RecordWorkspaceGate workspaceId={workspaceId}><p>record</p></RecordWorkspaceGate>);

    expect(screen.getByText(shown)).toBeInTheDocument();
    expect(screen.queryByText(hidden)).toBeNull();
  });
});
