import type { User } from "@supabase/supabase-js";
import Link from "next/link";
import { redirect } from "next/navigation";

import { AppCopilot } from "@/components/assistant/app-copilot";
import { buildRailGroups } from "@/components/nav/nav-registry";
import { NavigationProgress } from "@/components/nav/navigation-progress";
import { OnboardingWizard } from "@/components/onboarding/onboarding-wizard";
import { ReaderWorkspacesProvider } from "@/components/workspaces/record-workspace-gate";
import { workspaceRoleLabel } from "@/lib/auth/role-matrix";
import { createClient } from "@/lib/supabase/server";
import { getRenderWorkspace } from "@/lib/workspaces/render";
import { resolveWorkspaceShellState } from "@/lib/workspaces/current";
import { resolveWorkspaceTimeZone } from "@/lib/time/workspace-calendar";
import { WorkspaceTimeZoneProvider } from "@/components/workspaces/workspace-time-zone-context";
import {
  deriveHomeMapView,
  parseWorkspaceHomeGeography,
} from "@/lib/workspaces/home-geography";

import { CartographicProvider } from "./cartographic-context";
import { AerialOrthoLayerProvider } from "./aerial-ortho-layer-context";
import { CartographicZoomControls } from "./cartographic-zoom-controls";
import { CartographicHeader } from "./cartographic-header";
import { CartographicInspectorDockConnected } from "./cartographic-inspector-dock-connected";
import { CartographicLayerDeepLink } from "./cartographic-layer-deep-link";
import { CartographicLayersPanel } from "./cartographic-layers-panel";
import { CartographicMapReadingToggle } from "./cartographic-map-reading-toggle";
import { MapSurfaceOnly } from "./map-surface-only";
// The loader, not the backdrop: the backdrop and mapbox-gl load only on a
// route that draws the shell map.
import { CartographicMapBackdropLoader } from "./cartographic-map-backdrop-loader";
import { CartographicMapLegend } from "./cartographic-map-legend";
import { CartographicOverviewSurface } from "./cartographic-overview-surface";
import {
  CartographicRail,
  type CartographicRailGroup,
  type CartographicRailItem,
} from "./cartographic-rail";

// The rail renders the shared nav registry. The registry stores icons as
// NAMES (it must stay importable from the middleware runtime); the rail's own
// ICONS map resolves them to components, and the nav-registry test asserts
// every registered name resolves, which is what makes this cast safe.
function buildNavGroups(): CartographicRailGroup[] {
  return buildRailGroups().map((group) => ({
    title: group.title,
    items: group.items.map((item) => ({
      href: item.href,
      label: item.label,
      phoneLabel: item.phoneLabel,
      icon: item.icon as CartographicRailItem["icon"],
    })),
  }));
}

/**
 * Opening camera for the shell backdrop when the workspace has no mapped
 * features to frame yet. Read here so the client backdrop never fetches
 * geography ad hoc, and only the bbox columns are selected — the stored
 * boundary geometry can be megabytes and would ride the RSC payload of every
 * (app) page for a camera that needs four numbers. An error (column missing
 * because the migration has not been applied) frames neutrally.
 */
async function readHomeMapView(supabase: Awaited<ReturnType<typeof createClient>>, workspaceId: string) {
  const { data, error } = await supabase
    .from("workspaces")
    .select("home_geography_source, home_min_lon, home_min_lat, home_max_lon, home_max_lat")
    .eq("id", workspaceId)
    .maybeSingle();
  if (error) return null;
  // Derived against the helper's reference viewport rather than the real
  // backdrop size, which is unknowable on the server. It errs wide, so the
  // whole home geography stays on screen instead of being cropped.
  return deriveHomeMapView(parseWorkspaceHomeGeography(data));
}

export async function CartographicShell({
  children,
  supabase,
  user,
}: {
  children: React.ReactNode;
  /** The layout's client and the user it already checked. */
  supabase: Awaited<ReturnType<typeof createClient>>;
  user: User | null;
}) {
  const { membership, workspace, options: workspaceOptions } = user
    ? await getRenderWorkspace(supabase, user.id)
    : { membership: undefined, workspace: null, options: [] };

  const shellState = resolveWorkspaceShellState({
    membership,
    workspace,
    isAuthenticated: Boolean(user),
  });

  // Not awaited: only the Aerial map uses it, so no other page waits for it.
  const homeMapView = membership ? readHomeMapView(supabase, membership.workspace_id) : null;

  const membershipPending = shellState.membershipStatus === "not_provisioned";
  // A first-run user with no workspace gets a focused self-serve onboarding
  // wizard in place of the empty page.
  const showOnboarding = membershipPending;
  const orgNameHint =
    typeof user?.user_metadata?.org_name === "string" ? user.user_metadata.org_name : "";

  async function handleSignOut() {
    "use server";
    const actionSupabase = await createClient();
    await actionSupabase.auth.signOut();
    redirect("/");
  }

  // The same two account actions sit in the desktop account card, the header of
  // narrower windows and the phone's More sheet. Only the sheet has room for
  // the full words.
  const accountActions = (passwordLabel: string) =>
    user ? (
      <div className="op-cart-account__actions">
        <Link href="/reset-password" className="op-cart-account__signout" aria-label="Change password">
          {passwordLabel}
        </Link>
        <form action={handleSignOut}>
          <button type="submit" className="op-cart-account__signout">
            Sign out
          </button>
        </form>
      </div>
    ) : (
      <Link href="/sign-in" className="op-cart-account__signout">
        Sign in
      </Link>
    );

  return (
    <WorkspaceTimeZoneProvider timeZone={resolveWorkspaceTimeZone(workspace).timeZone}>
    <CartographicProvider>
      <AerialOrthoLayerProvider
        key={membership?.workspace_id ?? "no-workspace"}
        workspaceId={membership?.workspace_id ?? null}
      >
      <div className="op-cart-shell">
        <NavigationProgress />
        <CartographicMapBackdropLoader
          homeMapView={homeMapView}
          workspaceId={membership?.workspace_id ?? null}
        />

        <CartographicRail
          groups={buildNavGroups()}
          accountControl={accountActions("Change password")}
        />

        <CartographicHeader
          workspaceName={shellState.workspaceName}
          workspaces={workspaceOptions}
          currentWorkspaceId={membership?.workspace_id ?? null}
          accountControl={accountActions("Password")}
        />

        <CartographicOverviewSurface>
          <ReaderWorkspacesProvider currentWorkspaceId={membership?.workspace_id ?? null} workspaces={workspaceOptions}>
            {showOnboarding ? <OnboardingWizard defaultWorkspaceName={orgNameHint} /> : children}
          </ReaderWorkspacesProvider>
        </CartographicOverviewSurface>

        {/*
          The map stays behind every page; its CONTROLS do not. See
          `lib/navigation/map-surfaces` — a layers panel on the RTP registry
          covered the Planning System card with checkboxes for a map nobody was
          reading, and the legend explained symbols for layers that page cannot
          toggle.
        */}
        <MapSurfaceOnly>
          {/*
            ONE DOCKED COLUMN, NOT TWO INDEPENDENTLY PINNED BOXES.

            The legend was `position: fixed; top: 420px` — a hardcoded offset
            chosen to clear a layers panel of some particular height. The layers
            panel grows with its coverage notes, so on a workspace with tract and
            crash disclosures it ran straight under the legend and the notes were
            covered. A fixed offset cannot survive content it does not know the
            height of.

            Stacking them in one flex column means the legend is BELOW the panel
            by construction, at any height, in any palette, on any viewport.
          */}
          <div className="op-cart-mapdock">
            {/*
              THE "READ THE MAP" CONTROL SITS IN THE DOCK, NOT IN THE LAYERS
              PANEL'S HEADER.

              The header was the obvious home for it and it cannot live there:
              below 1100px the panel collapses to its coverage notes and hides
              `__hd`, `__list` and `__ft`, and a workspace with no coverage
              notes hides the panel outright. The control that gets the page out
              of the way of the map would disappear on exactly the narrow
              screens where the page covers the most of it — and it would take
              keyboard focus with it. As a dock child it stands on its own.

              It also comes FIRST, above the layers list: the planner's reading
              order is "show me the map, then which layers", and it is the one
              control here that changes the whole screen.
            */}
            <CartographicMapReadingToggle />

            <CartographicLayersPanel workspaceId={membership?.workspace_id ?? null} />

            <CartographicMapLegend />
          </div>

          {/*
            Renders nothing. It reads `?layer=<id>` from a "Show on the map"
            link in the layer library and switches that layer on. Inside
            `MapSurfaceOnly` because the parameter only means anything where the
            shared map's controls exist.
          */}
          <CartographicLayerDeepLink />
        </MapSurfaceOnly>

        <CartographicInspectorDockConnected />

        {/*
          Zoom belongs to the same rule as the layers panel and the legend above,
          and was simply left behind when they moved: it sat outside
          `MapSurfaceOnly`, so every records page — projects, grants, reports,
          invoicing — carried a pair of ＋/− buttons in the bottom-right corner
          for a map being used as wallpaper. Zooming background decoration is not
          a thing a planner came to the page to do.

          It used to render on `/explore` and be hidden again by CSS. `/explore`
          is no longer a map surface at all — it draws its own map and ships its
          own NavigationControl — so this simply does not mount there now.
        */}
        <MapSurfaceOnly>
          <CartographicZoomControls />
        </MapSurfaceOnly>

        <div className="op-cart-copilot-slot">
          <AppCopilot
            workspaceId={membership?.workspace_id ?? null}
            workspaceName={shellState.workspaceName}
          />
        </div>

        <section className="op-cart-account" aria-label="Account">
          <div className="op-cart-account__who">
            <span className="op-cart-account__email">{user?.email ?? "Guest session"}</span>
            <span className="op-cart-account__role">
              {user ? workspaceRoleLabel(shellState.workspaceRole) : "Preview mode"}
            </span>
          </div>
          {accountActions("Password")}
        </section>
      </div>
      </AerialOrthoLayerProvider>
    </CartographicProvider>
    </WorkspaceTimeZoneProvider>
  );
}
