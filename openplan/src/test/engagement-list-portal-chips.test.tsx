import { render, screen } from "@testing-library/react";
import type { ComponentPropsWithoutRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** The comments the list reads. Empty unless a test sets it. */
let itemRows: Record<string, unknown>[] = [];

/** A chain that answers the same however it is terminated — awaited, or paged with `.range`. */
function pagedChain(): Record<string, unknown> {
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "eq", "in", "order", "limit"]) chain[method] = () => chain;
  chain.range = async (from: number, to: number) => ({ data: itemRows.slice(from, to + 1), error: null });
  chain.then = (resolve: (v: { data: unknown[]; error: null }) => unknown) =>
    resolve({ data: itemRows, error: null });
  return chain;
}

const createClientMock = vi.fn();
const loadCurrentWorkspaceMembershipMock = vi.fn();
const authGetUserMock = vi.fn();

const campaignsOrderMock = vi.fn();
const campaignsEqMock = vi.fn((..._args: unknown[]) => ({
  order: () => ({ order: () => ({ range: campaignsOrderMock }) }),
}));
const campaignSelectMock = vi.fn((..._args: unknown[]) => ({ eq: campaignsEqMock }));

const projectsOrderMock = vi.fn();

const fromMock = vi.fn((table: string) => {
  if (table === "engagement_campaigns") {
    return { select: campaignSelectMock };
  }
  if (table === "projects") {
    return { select: () => ({ eq: () => ({ order: () => ({ order: () => ({ range: projectsOrderMock }) }) }) }) };
  }
  if (table === "engagement_items") {
    // Paged read: `.in()` chains on to `.order().order().range()`.
    return { select: () => ({ in: () => pagedChain() }) };
  }
  if (table === "workspaces") {
    return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { time_zone: "America/Los_Angeles" }, error: null }) }) }) };
  }
  if (table === "engagement_categories") {
    return { select: () => ({ in: () => ({ order: () => ({ range: async () => ({ data: [], error: null }) }) }) }) };
  }
  throw new Error(`Unexpected table: ${table}`);
});

vi.mock("next/navigation", () => ({
  redirect: vi.fn(() => {
    throw new Error("redirect");
  }),
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: ComponentPropsWithoutRef<"a"> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: (...args: unknown[]) => createClientMock(...args),
}));

vi.mock("@/lib/workspaces/current", () => ({
  loadWorkspaceContext: (...args: unknown[]) => loadCurrentWorkspaceMembershipMock(...args),
}));

vi.mock("@/components/engagement/engagement-campaign-creator", () => ({
  EngagementCampaignCreator: () => <div data-testid="engagement-campaign-creator" />,
}));

vi.mock("@/components/cartographic/cartographic-selection-link", () => ({
  CartographicSelectionLink: ({
    href,
    children,
    className,
  }: {
    href: string;
    children: React.ReactNode;
    className?: string;
    selection?: unknown;
  }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

import EngagementPage from "@/app/(app)/engagement/page";

function campaignRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "campaign-1",
    workspace_id: "workspace-1",
    project_id: null,
    title: "Downtown listening",
    summary: "Collect downtown feedback.",
    status: "active",
    engagement_type: "comment_collection",
    share_token: "abcdef0123456789abcdef01",
    allow_public_submissions: true,
    submissions_closed_at: null,
    created_at: "2026-03-01T00:00:00.000Z",
    updated_at: "2026-03-28T22:00:00.000Z",
    projects: null,
    ...overrides,
  };
}

async function renderPage() {
  render(await EngagementPage({ searchParams: Promise.resolve({}) }));
}

describe("EngagementPage portal status chips", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    itemRows = [];

    authGetUserMock.mockResolvedValue({ data: { user: { id: "user-1" } } });
    loadCurrentWorkspaceMembershipMock.mockResolvedValue({
      membership: { workspace_id: "workspace-1", role: "member" },
      workspace: { id: "workspace-1", name: "Workspace" },
    });

    campaignsOrderMock.mockResolvedValue({ data: [], error: null });
    projectsOrderMock.mockResolvedValue({ data: [], error: null });

    createClientMock.mockResolvedValue({
      auth: { getUser: authGetUserMock },
      from: fromMock,
    });
  });

  it.each([
    ["viewer", 0],
    ["member", 1],
  ])("offers a %s the campaign creator the create route would accept: %i", async (role, count) => {
    loadCurrentWorkspaceMembershipMock.mockResolvedValue({
      membership: { workspace_id: "workspace-1", role },
      workspace: { name: "OpenPlan QA", plan: "pilot" },
    });

    await renderPage();

    expect(screen.queryAllByTestId("engagement-campaign-creator")).toHaveLength(count);
    expect(screen.queryAllByText("Your role has read-only access.")).toHaveLength(1 - count);
  });

  it("selects the public-portal columns the chip logic needs (per migration 20260321000032)", async () => {
    await renderPage();

    expect(campaignSelectMock).toHaveBeenCalledTimes(1);
    const selectColumns = String(campaignSelectMock.mock.calls[0][0]);
    for (const column of ["share_token", "allow_public_submissions", "submissions_closed_at", "participation_starts_at", "participation_ends_at", "status"]) {
      expect(selectColumns).toContain(column);
    }
    // Scoping assertion: the campaigns read must filter to the ACTIVE
    // workspace — RLS grants all memberships, so an unfiltered read merges
    // workspaces (2026-08-03 review, unscoped-list-page class).
    expect(campaignsEqMock).toHaveBeenCalledWith("workspace_id", "workspace-1");
  });

  it("shows a Private / Staged / Live chip per campaign from the shared portal-state rules", async () => {
    campaignsOrderMock.mockResolvedValueOnce({
      data: [
        campaignRow({ id: "c-live", title: "Live campaign" }),
        campaignRow({ id: "c-staged", title: "Staged campaign", status: "draft" }),
        campaignRow({ id: "c-private", title: "Private campaign", share_token: null }),
      ],
      error: null,
    });

    await renderPage();

    expect(screen.getByText(/Portal · Live/)).toBeInTheDocument();
    expect(screen.getByText(/Portal · Staged/)).toBeInTheDocument();
    expect(screen.getByText(/Portal · Private/)).toBeInTheDocument();
  });

  it("says a campaign past its end date is closed to comments, on the workspace's day", async () => {
    campaignsOrderMock.mockResolvedValueOnce({
      data: [campaignRow({ participation_ends_at: "2026-10-11T02:30:00+00:00" })],
      error: null,
    });

    await renderPage();

    expect(screen.getByText(/Portal · Live/).closest("[title]")).toHaveAttribute(
      "title",
      "Comments are closed because the participation period ended on October 10, 2026 at 19:30 (America/Los_Angeles)."
    );
  });

  it("does not label a closed campaign's saved link as live", async () => {
    campaignsOrderMock.mockResolvedValueOnce({
      data: [campaignRow({ id: "c-closed", title: "Closed campaign", status: "closed" })],
      error: null,
    });

    await renderPage();

    expect(screen.queryByText(/Portal · Live/)).toBeNull();
    expect(screen.getByText(/Portal · Staged/)).toBeInTheDocument();
  });

  it("says how many comments wait on each campaign, and nothing when none do", async () => {
    campaignsOrderMock.mockResolvedValueOnce({
      data: [campaignRow({ id: "c-busy", title: "Busy campaign" }), campaignRow({ id: "c-done", title: "Reviewed campaign" })],
      error: null,
    });
    const comment = (id: string, campaign_id: string, status: string) => ({
      id, campaign_id, status, category_id: null, source_type: "public", latitude: null, longitude: null, created_at: "2026-03-10T00:00:00Z", updated_at: "2026-03-10T00:00:00Z",
    });
    itemRows = [
      ...["pending", "pending", "pending", "flagged", "approved", "rejected"].map((status, i) => comment(`b${i}`, "c-busy", status)),
      comment("d0", "c-done", "approved"),
    ];

    await renderPage();

    expect(screen.getByRole("link", { name: /Busy campaign/ })).toHaveTextContent("4 comments waiting for review");
    expect(screen.getByRole("link", { name: /Reviewed campaign/ })).not.toHaveTextContent("waiting for review");
  });
});
