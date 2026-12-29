import { render, screen } from "@testing-library/react";
import type { ComponentPropsWithoutRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * THE ENGAGEMENT CATALOG MAY NOT RENDER A FAILED READ AS AN ANSWER.
 *
 * `const { data } = await supabase…` hands back the same `null` for "this
 * workspace runs no engagement" and "the query failed", and this page's empty
 * state — written for the first — used to state the second as fact. On an
 * agency's own console that sentence is "No campaigns yet": a
 * planning department told it has never engaged anybody, on the strength of a
 * broken query. The same defect shipped twice to the PUBLIC (the plan page and
 * the engagement portal) before it was caught.
 *
 * These assertions drive the REAL page component — not a stub of its loader —
 * because the defect lives in the seam between the read and the sentence. A
 * test that doubles the loader tests the renderer and would have passed
 * throughout.
 *
 * The third case is the one that makes the other two mean anything: when the
 * read SUCCEEDS and the workspace genuinely has nothing, the ordinary empty
 * state must still appear and no failure may be disclosed. Without it a page
 * that shows a warning unconditionally would pass.
 */

const createClientMock = vi.fn();
const loadCurrentWorkspaceMembershipMock = vi.fn();
const authGetUserMock = vi.fn();

const campaignsOrderMock = vi.fn();
const projectsOrderMock = vi.fn();
const coverageMock = vi.fn();
const itemsInMock = vi.fn();

/**
 * Wrap a terminal fixture-mock so the paged catalogue read can drive it.
 *
 * The mock is still CALLED with the arguments the query passed, so assertions
 * about what was filtered keep working; its resolved value is then served in
 * slices the way PostgREST does.
 */
function itemsPaging(terminal: (...args: unknown[]) => unknown, args: unknown[]) {
  const fixture = Promise.resolve(terminal(...args) as { data?: unknown[] | null; error?: unknown });
  const chain: Record<string, unknown> = {};
  for (const method of ["select", "eq", "in", "order", "limit"]) chain[method] = () => chain;
  chain.range = async (from: number, toInclusive: number) => {
    const result = await fixture;
    if (result?.error) return { data: null, error: result.error };
    return { data: (result?.data ?? []).slice(from, toInclusive + 1), count: result?.data?.length, error: null };
  };
  chain.then = (resolve: (v: unknown) => unknown, reject?: (r: unknown) => unknown) =>
    fixture.then(result => resolve({ ...result, data: result?.data?.slice(0, 1000) }), reject);
  return { chain };
}


const categoriesInMock = vi.fn();

const fromMock = vi.fn((table: string) => {
  if (table === "engagement_campaigns") {
    return { select: () => ({ eq: () => ({ order: (...args: unknown[]) => itemsPaging(campaignsOrderMock, args).chain }) }) };
  }
  if (table === "engagement_campaign_projects") {
    return { select: () => ({ eq: (...args: unknown[]) => itemsPaging(coverageMock, args).chain }) };
  }
  if (table === "projects") {
    return { select: () => ({ eq: () => ({ order: (...args: unknown[]) => itemsPaging(projectsOrderMock, args).chain }) }) };
  }
  if (table === "engagement_items") {
    // The catalogue's comment read PAGES now, so `.in()` is no longer the
    // terminal: it chains `.order().order().range()`. The fixture is still set
    // on `itemsInMock`, and the range SLICES it.
    return { select: () => ({ in: (...args: unknown[]) => itemsPaging(itemsInMock, args).chain }) };
  }
  if (table === "engagement_categories") {
    return { select: () => ({ in: (...args: unknown[]) => itemsPaging(categoriesInMock, args).chain }) };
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

async function renderPage(searchParams: Record<string, string> = {}) {
  render(await EngagementPage({ searchParams: Promise.resolve(searchParams) }));
}

describe("the engagement catalog discloses a failed read", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    authGetUserMock.mockResolvedValue({ data: { user: { id: "user-1" } } });
    loadCurrentWorkspaceMembershipMock.mockResolvedValue({
      membership: { workspace_id: "workspace-1", role: "member" },
      workspace: { id: "workspace-1", name: "Workspace" },
    });

    campaignsOrderMock.mockResolvedValue({ data: [], error: null });
    coverageMock.mockReset().mockResolvedValue({
      data: ["joined", "joined", "hidden"].map((campaign_id) => ({ campaign_id })), error: null,
    });
    projectsOrderMock.mockResolvedValue({ data: [], error: null });
    itemsInMock.mockResolvedValue({ data: [], error: null });
    categoriesInMock.mockResolvedValue({ data: [], error: null });

    createClientMock.mockResolvedValue({
      auth: { getUser: authGetUserMock },
      from: fromMock,
    });
  });

  it("does not tell an agency it has no campaigns when the campaign list could not be read", async () => {
    campaignsOrderMock.mockResolvedValueOnce({
      data: null,
      error: { message: "permission denied for table engagement_campaigns" },
    });

    await renderPage();

    // (a) the false absence is gone.
    expect(screen.queryByText(/No campaigns yet/i)).toBeNull();
    // (b) the failure is disclosed, by name, with the operator detail an
    //     internal page is allowed to show.
    expect(screen.getByText(/Part of this page could not be read/i)).toBeInTheDocument();
    // The label appears twice on purpose: in the planner's sentence, and again
    // in the operator disclosure beside the database's own words. Matched on
    // the planner's phrasing so this cannot be satisfied by the folded copy.
    expect(screen.getByText(/could not read your engagement campaigns/i)).toBeInTheDocument();
    const message = screen.getByText(/permission denied for table engagement_campaigns/);
    expect(message).toBeInTheDocument();
    expect(message.closest("details")).not.toBeNull();
    expect(screen.getByText(/Campaign list unavailable/i)).toBeInTheDocument();
    // …and no count is offered in place of one that was never established.
    expect(screen.getAllByText("Unavailable").length).toBeGreaterThan(0);
    expect(screen.queryByText("All (0)")).toBeNull();
  });

  it("still shows the ordinary empty state when the read succeeds and the workspace has none", async () => {
    // The control. Without this, a page that warned unconditionally would pass
    // the assertion above and nobody could tell disclosure from noise.
    await renderPage();

    expect(screen.getByText(/No campaigns yet/i)).toBeInTheDocument();
    expect(screen.queryByText(/Part of this page could not be read/i)).toBeNull();
    expect(screen.queryByText(/could not be listed/i)).toBeNull();
    expect(screen.queryByText("Unavailable")).toBeNull();
    expect(screen.getByText("All (0)")).toBeInTheDocument();
  });

  it("renders the campaigns that loaded and discloses only the comment read that failed", async () => {
    campaignsOrderMock.mockResolvedValueOnce({ data: [campaignRow()], error: null });
    itemsInMock.mockResolvedValueOnce({ data: null, error: { message: "statement timeout" } });

    await renderPage();

    // Render what loaded — a side read failing does not make the page worthless.
    expect(screen.getByText("Downtown listening")).toBeInTheDocument();
    expect(screen.getByText("All (1)")).toBeInTheDocument();
    // …and say which part to disbelieve.
    expect(screen.getByText(/could not read comments on these campaigns/i)).toBeInTheDocument();
    const message = screen.getByText(/statement timeout/);
    expect(message).toBeInTheDocument();
    expect(message.closest("details")).not.toBeNull();
    expect(screen.getByText(/Comment and category totals could not be read/i)).toBeInTheDocument();
  });

  it("includes a secondary campaign and a project beyond the first thousand", async () => {
    const ids = Array.from({ length: 1001 }, (_, i) => String(i).padStart(4, "0"));
    projectsOrderMock.mockResolvedValue({ data: ids.map(id => ({ id, name: `Project ${id}` })), error: null });
    coverageMock.mockResolvedValue({ data: ids.map(campaign_id => ({ campaign_id })), error: null });
    campaignsOrderMock.mockResolvedValue({ data: [campaignRow({ id: "1000" })], error: null });
    await renderPage({ projectId: "1000" });
    expect(screen.getByText(/Showing only campaigns linked to Project 1000/)).toBeVisible();
    expect(screen.getByText("Downtown listening")).toBeVisible();
    expect(screen.getByText("Active (1)")).toBeVisible();
    expect(coverageMock.mock.calls).toEqual(Array(3).fill(["project_id", "1000"]));
    expect(projectsOrderMock).toHaveBeenCalledTimes(3);
  });

  it("discloses a failed second coverage page and withholds partial counts", async () => {
    coverageMock.mockResolvedValueOnce({ data: Array(501).fill({ campaign_id: "joined" }), error: null })
      .mockResolvedValueOnce({ data: null, error: { message: "coverage timeout" } });
    await renderPage({ projectId: "p" });
    expect(screen.getByText(/coverage timeout/)).toBeInTheDocument();
    expect(screen.queryByText("All (0)")).toBeNull();
  });

  it("reads children only for visible lead and linked campaigns while counting every status", async () => {
    campaignsOrderMock.mockResolvedValue({ data: [
      campaignRow({ id: "lead", project_id: "p" }),
      campaignRow({ id: "joined", title: "Linked" }),
      campaignRow({ id: "closed", project_id: "p", status: "closed" }),
      campaignRow({ id: "other" }),
    ], error: null });
    await renderPage({ projectId: "p", status: "active" });
    expect(screen.getByText("All (3)")).toBeVisible();
    expect(screen.getByText("Active (2)")).toBeVisible();
    expect(screen.getByText("Linked")).toBeVisible();
    for (const query of [itemsInMock, categoriesInMock]) {
      expect(query.mock.calls).toEqual([["campaign_id", ["lead", "joined"]]]);
    }
  });

  it("keeps every comment beyond 500 and stops on the exact total", async () => {
    campaignsOrderMock.mockResolvedValue({ data: [campaignRow()], error: null });
    const data = Array.from({ length: 501 }, (_, i) => ({
      id: String(i), campaign_id: "campaign-1", status: "approved", source_type: "public",
      created_at: "2026-03-28T22:00:00.000Z", updated_at: "2026-03-28T22:00:00.000Z",
    }));
    itemsInMock.mockResolvedValue({ data, error: null });
    await renderPage();
    expect(itemsInMock).toHaveBeenCalledTimes(2);
    expect(document.body).toHaveTextContent("501 items");
  });

  it("batches visible ids and refuses a partial category count", async () => {
    const data = Array.from({ length: 101 }, (_, i) => campaignRow({ id: String(i) }));
    campaignsOrderMock.mockResolvedValue({ data, error: null });
    categoriesInMock.mockResolvedValueOnce({ data: Array(501).fill({ campaign_id: "0" }), error: null })
      .mockResolvedValueOnce({ data: [], error: null })
      .mockResolvedValueOnce({ data: null, error: { message: "category timeout" } });
    await renderPage();
    expect(itemsInMock.mock.calls.map(([, ids]) => ids.length)).toEqual([100, 1]);
    expect(screen.getByText(/category timeout/)).toBeInTheDocument();
  });

  it("names the project list when that read is the one that failed", async () => {
    projectsOrderMock.mockResolvedValueOnce({
      data: null,
      error: { message: "connection reset" },
    });

    await renderPage();

    expect(screen.getByText(/could not read this workspace's projects/i)).toBeInTheDocument();
    const message = screen.getByText(/connection reset/);
    expect(message).toBeInTheDocument();
    expect(message.closest("details")).not.toBeNull();
    // The campaigns read succeeded, so the ordinary empty state is still the
    // honest thing to say about campaigns.
    expect(screen.getByText(/No campaigns yet/i)).toBeInTheDocument();
  });
});
