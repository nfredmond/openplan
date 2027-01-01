import { openAward } from "./helpers/funding-rows";
import { exactCountResult } from "./helpers/exact-count-result";
import { sortedSelectColumns } from "./helpers/sorted-select-columns";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentPropsWithoutRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A READ THAT FAILED MAY NOT BE RENDERED AS AN ANSWER — the RTP module.
 *
 * `const { data } = await supabase…` hands back `null` for both "there is
 * nothing here" and "this query failed". The three RTP pages each turned that
 * into a sentence a planner reads and believes:
 *
 *   - the cycle detail and document pages shared ONE branch for "no row" and
 *     "the query failed", so any database error rendered the 404 page — the app
 *     telling a planner that their RTP cycle does not exist. That is the single
 *     most expensive false sentence in the module: the response to it is to
 *     re-create a plan update that is still there.
 *   - a failed `project_rtp_cycle_links` read rendered "No linked projects yet";
 *     a failed `rtp_cycle_chapters` read rendered a compiled RTP document with
 *     no chapters in it and no indication why.
 *
 * These tests drive the REAL page functions — not a stub of their loaders — with
 * a failing read, and assert three things, because only the three together
 * distinguish disclosure from a page that always shows a warning:
 *
 *   (a) the false-absence sentence is gone,
 *   (b) the disclosure naming what failed is present,
 *   (c) the ORDINARY empty state still appears when the read SUCCEEDS and there
 *       is genuinely nothing.
 */

vi.mock("server-only", () => ({}));

const notFoundMock = vi.fn(() => {
  throw new Error("NEXT_NOT_FOUND");
});
const redirectMock = vi.fn(() => {
  throw new Error("NEXT_REDIRECT");
});

const createClientMock = vi.fn();
const loadCurrentWorkspaceMembershipMock = vi.fn();

type QueryResult = { data: unknown; error: { message: string } | null; count?: number | null | undefined };

/** Per-table results for one render. Anything unset resolves to an empty read. */
let tableResults: Record<string, QueryResult> = {};

const OK: QueryResult = { data: [], error: null };

/**
 * A thenable query builder: every chained method returns itself and awaiting it
 * yields the table's result. Deliberately generic — a per-method mock chain has
 * to be rewritten every time a page adds a `.limit()`, and the thing under test
 * here is what the page renders for each read state. The focused funding cases
 * also assert projections, exact-count requests and linked-project filters.
 */
let selectCalls: Record<string, string[]> = {};
let inCalls: Record<string, unknown[][]> = {};
/** Tables whose read fails once it asks for rows from this offset on: a later page that breaks. */
let failFromRow: Record<string, number> = {};

const POSTGREST_MAX_ROWS = 1000;

function makeQuery(fixture: QueryResult, table?: string) {
  let result = fixture;
  const query: Record<string, unknown> = {};
  for (const method of ["select", "eq", "in", "not", "is", "order", "limit", "gte", "lte", "neq", "filter", "or"]) {
    query[method] = vi.fn((...args: unknown[]) => {
      if (method === "select" && table && typeof args[0] === "string") {
        selectCalls[table] = [...(selectCalls[table] ?? []), args[0]];
      }
      if (
        method === "select" &&
        (args[1] as { count?: string } | undefined)?.count === "exact" &&
        !Object.prototype.hasOwnProperty.call(fixture, "count")
      ) {
        result = exactCountResult(fixture);
      }
      if (method === "in" && table) inCalls[table] = [...(inCalls[table] ?? []), args];
      return query;
    });
  }
  query.maybeSingle = vi.fn(async () => result);
  query.single = vi.fn(async () => result);
  // PostgREST's `max_rows`: no response holds more than 1,000 rows, ranged or
  // not, and the cap reports no error.
  query.then = (resolve: (value: QueryResult) => unknown, reject?: (reason: unknown) => unknown) =>
    Promise.resolve(
      result.error || !Array.isArray(result.data)
        ? result
        : { ...result, data: result.data.slice(0, POSTGREST_MAX_ROWS) }
    ).then(resolve, reject);
  // A paged read asks for slices until one comes back empty, so a range answers
  // its slice. Handing back the whole result for every range would never end.
  query.range = vi.fn(async (from: number, toInclusive: number): Promise<QueryResult> => {
    if (table && from >= (failFromRow[table] ?? Number.POSITIVE_INFINITY)) {
      return { data: null, error: { message: `connection lost reading ${table}` } };
    }
    return result.error || !Array.isArray(result.data)
      ? result
      : { count: result.count, data: result.data.slice(from, from + Math.min(toInclusive - from + 1, POSTGREST_MAX_ROWS)), error: null };
  });
  return query;
}

const fromMock = vi.fn((table: string) => makeQuery(tableResults[table] ?? OK, table));

const CYCLE_ROW = {
  id: "76000000-0000-4000-8000-000000000001",
  workspace_id: "workspace-1",
  title: "Regional Transportation Plan 2050",
  status: "draft",
  geography_label: "Example Region",
  horizon_start_year: 2025,
  horizon_end_year: 2050,
  adoption_target_date: "2026-10-01",
  public_review_open_at: null,
  public_review_close_at: null,
  summary: "Regional plan update.",
  public_share_token: null,
  public_share_enabled: false,
  created_at: "2026-04-01T18:00:00.000Z",
  updated_at: "2026-04-14T06:30:00.000Z",
};

// Only the open tab is rendered, so each test must open the tab that holds what it checks.
vi.mock("@/components/ui/page-tab-panel", () => import("@/test/helpers/open-tab-only"));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  notFound: () => notFoundMock(),
  redirect: () => redirectMock(),
}));

vi.mock("next/link", () => ({
  default: ({ href, children, scroll, ...props }: ComponentPropsWithoutRef<"a"> & { href: string; scroll?: boolean }) => (
    <a href={href} data-scroll={scroll} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: (...args: unknown[]) => createClientMock(...args),
}));

vi.mock("@/lib/workspaces/current", () => ({
  loadCurrentWorkspaceMembership: (...args: unknown[]) => loadCurrentWorkspaceMembershipMock(...args),
}));

vi.mock("@/components/cartographic/cartographic-surface-wide", () => ({
  CartographicSurfaceWide: () => <div data-testid="cartographic-surface" />,
}));

vi.mock("@/components/rtp/rtp-chapter-controls", () => ({
  RtpChapterControls: () => <div data-testid="rtp-chapter-controls" />,
}));
vi.mock("@/components/rtp/rtp-cycle-details-editor", () => ({
  RtpCycleDetailsEditor: () => <div data-testid="rtp-cycle-details-editor" />,
}));
vi.mock("@/components/rtp/rtp-horizon-band-editor", () => ({
  RtpHorizonBandEditor: () => <div data-testid="rtp-horizon-band-editor" />,
}));
vi.mock("@/components/rtp/rtp-financial-ledger-editor", () => ({
  RtpFinancialLedgerEditor: () => <div data-testid="rtp-financial-ledger-editor" />,
}));
vi.mock("@/components/rtp/rtp-performance-measure-editor", () => ({
  RtpPerformanceMeasureEditor: () => <div data-testid="rtp-performance-measure-editor" />,
}));
vi.mock("@/components/rtp/rtp-cycle-project-map", () => ({
  RtpCycleProjectMap: () => <div data-testid="rtp-cycle-project-map" />,
}));
vi.mock("@/components/rtp/rtp-cycle-phase-controls", () => ({
  RtpCyclePhaseControls: () => <div data-testid="rtp-cycle-phase-controls" />,
}));
vi.mock("@/components/rtp/rtp-engagement-campaign-creator", () => ({
  RtpEngagementCampaignCreator: () => <div data-testid="rtp-engagement-campaign-creator" />,
}));
vi.mock("@/components/rtp/rtp-report-creator", () => ({
  RtpReportCreator: () => <div data-testid="rtp-report-creator" />,
}));
vi.mock("@/components/rtp/rtp-public-share-controls", () => ({
  RtpPublicShareControls: ({ canWrite }: { canWrite: boolean }) => (
    <div data-testid="rtp-public-share-controls" data-can-write={String(canWrite)} />
  ),
}));
vi.mock("@/components/rtp/rtp-cycle-creator", () => ({
  RtpCycleCreator: () => <div data-testid="rtp-cycle-creator" />,
}));
vi.mock("@/components/rtp/rtp-registry-packet-row-action", () => ({
  RtpRegistryPacketRowAction: () => <div data-testid="rtp-packet-row-action" />,
}));

import RtpCycleDetailPage from "@/app/(app)/rtp/[rtpCycleId]/page";
import RtpCycleDocumentPage from "@/app/(app)/rtp/[rtpCycleId]/document/page";
import RtpRegistryPage from "@/app/(app)/rtp/page";
import { PUBLIC_COMMENT_CAMPAIGN_COLUMNS } from "@/lib/engagement/public-comment-link";

/**
 * The cycle page is a record hub with URL tabs, and a closed tab is not
 * rendered at all. So every assertion about a panel names the tab that holds
 * it: "overview" (the default), "projects", "financial", "document" or
 * "comments". The header and the "Partial cycle data unavailable" notice
 * sit above the tab strip and render on every tab.
 */
type RtpCycleTabKey = "overview" | "projects" | "financial" | "document" | "comments";
const RTP_CYCLE_TABS: readonly RtpCycleTabKey[] = ["overview", "projects", "financial", "document", "comments"];

async function renderDetail(tab?: RtpCycleTabKey) {
  render(
    await RtpCycleDetailPage({
      params: Promise.resolve({ rtpCycleId: "76000000-0000-4000-8000-000000000001" }),
      searchParams: Promise.resolve(tab ? { tab } : {}),
    }),
  );
}

async function renderDocument() {
  render(await RtpCycleDocumentPage({ params: Promise.resolve({ rtpCycleId: "76000000-0000-4000-8000-000000000001" }) }));
}

async function renderRegistry() {
  render(await RtpRegistryPage({ searchParams: Promise.resolve({}) }));
}

beforeEach(() => {
  vi.clearAllMocks();
  selectCalls = {};
  inCalls = {};
  failFromRow = {};
  tableResults = {
    rtp_cycles: { data: CYCLE_ROW, error: null },
  };

  loadCurrentWorkspaceMembershipMock.mockResolvedValue({
    membership: { workspace_id: "workspace-1", role: "owner" },
    workspace: { id: "workspace-1", name: "Example Agency" },
  });

  createClientMock.mockResolvedValue({
    auth: { getUser: vi.fn(async () => ({ data: { user: { id: "user-1" } } })) },
    from: fromMock,
  });
});

it("reads page citations alongside the plan figures", async () => {
  let citationsStarted = false;
  tableResults.rtp_horizon_bands = { data: [], get error() {
    queueMicrotask(() => { citationsStarted = Boolean(selectCalls.rtp_extraction_candidates); });
    return null;
  } };
  await renderDetail("financial");
  expect(citationsStarted).toBe(true);
});

describe("the publish control is reachable for every state of the project list", () => {
  /**
   * A capability nobody can reach is the defect class this repo has shipped
   * twelve times. `RtpPublicShareControls` sat inside the third branch of the
   * portfolio ternary, so it rendered only when the links read SUCCEEDED and
   * returned at least one row. The two states it was missing from are the two
   * that matter most:
   *
   *   - zero linked projects is exactly the cycle a public DRAFT REVIEW needs
   *     (chapters written, portfolio not yet assembled), and it could not be
   *     published at all;
   *   - a failed links read hid the control while the page was already
   *     apologising for the failure, so the planner's response — refresh, or
   *     publish anyway — was unavailable.
   *
   * These assert on the REAL page, driven through the real loaders, because a
   * test that stubs the thing it is named for cannot prove that thing.
   */
  it("renders the publish control when the cycle has no linked projects yet", async () => {
    tableResults.project_rtp_cycle_links = { data: [], error: null };

    // The publish control lives on the Document tab; the project list it was
    // once trapped inside lives on the Projects tab.
    await renderDetail("document");

    expect(screen.getByTestId("rtp-public-share-controls")).toBeInTheDocument();

    cleanup();
    await renderDetail("projects");

    // The ordinary empty state still appears — this must not have been fixed
    // by making the page pretend it has a portfolio.
    expect(screen.getByText("No linked projects yet")).toBeInTheDocument();
  });

  it("renders the publish control when the linked-projects read FAILS", async () => {
    tableResults.project_rtp_cycle_links = { data: null, error: { message: "permission denied" } };

    await renderDetail("document");

    expect(screen.getByTestId("rtp-public-share-controls")).toBeInTheDocument();

    cleanup();
    await renderDetail("projects");

    expect(screen.getByText("Linked projects unavailable")).toBeInTheDocument();
  });

  it("still renders it when there ARE linked projects", async () => {
    tableResults.project_rtp_cycle_links = {
      data: [
        {
          id: "link-1",
          project_id: "project-1",
          portfolio_role: "constrained",
          priority_rationale: null,
          priority_scores: {},
          created_at: "2026-04-01T00:00:00.000Z",
          projects: {
            id: "project-1",
            name: "Corridor upgrade",
            status: "active",
            delivery_phase: "planning",
            summary: null,
            rtp_posture_updated_at: null,
          },
        },
      ],
      error: null,
    };

    await renderDetail("document");

    expect(screen.getByTestId("rtp-public-share-controls")).toBeInTheDocument();
  });
});

describe("a draft plan's next steps", () => {
  const READY = { ...CYCLE_ROW, public_review_open_at: "2099-01-01T00:00:00.000Z", public_review_close_at: "2099-02-01T00:00:00.000Z" };
  const LINK = {
    id: "link-1", project_id: "project-1", rtp_cycle_id: CYCLE_ROW.id, portfolio_role: "constrained", priority_rationale: null, priority_scores: {},
    created_at: "2026-04-01T00:00:00.000Z",
    projects: { id: "project-1", name: "Corridor upgrade", status: "active", delivery_phase: "planning", summary: null, rtp_posture_updated_at: null },
  };
  const CHAPTER = { id: "chapter-1", chapter_key: "vision", title: "Vision", section_type: "policy", status: "not_started", sort_order: 0, required: true, guidance: null, summary: null, content_markdown: "Safer streets.", updated_at: CYCLE_ROW.updated_at };

  it("lists each step only while it is still to do, and none that could not be checked", async () => {
    tableResults.rtp_cycles = { data: READY, error: null };
    await renderDetail();
    for (const step of ["Link projects.", "Start the chapters.", "Link a campaign to this plan."]) expect(screen.getByText(step)).toBeInTheDocument();
    cleanup();

    // A chapter with words in it is started, whatever its status says.
    tableResults.project_rtp_cycle_links = { data: [LINK], error: null };
    tableResults.rtp_cycle_chapters = { data: [CHAPTER], error: null };
    await renderDetail();
    expect(screen.queryByText("Link projects.")).toBeNull();
    expect(screen.queryByText("Start the chapters.")).toBeNull();
    expect(screen.getByText("Link a campaign to this plan.")).toBeInTheDocument();
    cleanup();

    tableResults.project_rtp_cycle_links = { data: null, error: { message: "permission denied" } };
    await renderDetail();
    expect(screen.queryByText("Link projects.")).toBeNull();
  });

  it("asks on the plan list for projects only when none are linked", async () => {
    tableResults.rtp_cycles = { data: [READY], error: null };
    await renderRegistry();
    expect(screen.getByText(/Link projects\./)).toBeInTheDocument();
    cleanup();
    tableResults.project_rtp_cycle_links = { data: [LINK], error: null };
    await renderRegistry();
    expect(screen.queryByText(/Link projects\./)).toBeNull();
  });
});

describe("the plan's pages show times the way the plan list does", () => {
  const PACKET = {
    id: "report-1", title: "Board packet", report_type: "board_packet", rtp_cycle_id: CYCLE_ROW.id,
    status: "generated", generated_at: "2026-04-14T07:00:00.000Z", latest_artifact_kind: "html",
    updated_at: "2026-04-14T07:00:00.000Z",
  };
  const LIST_TIME = "Apr 14, 2026, 7:00 AM UTC";

  beforeEach(() => {
    tableResults.workspaces = { data: { time_zone: null, home_country_code: "US" }, error: null };
    tableResults.reports = { data: [PACKET], error: null };
  });

  it.each(["draft", "public_review"])("does not ask staff to create a campaign for a %s plan after closing", async (status) => {
    const plan = { ...CYCLE_ROW, status, public_review_open_at: "2020-03-01T17:00:00Z", public_review_close_at: "2020-03-15T17:00:00Z" };
    tableResults.engagement_campaigns = { data: [], error: null };
    for (const list of [true, false]) {
      tableResults.rtp_cycles = { data: list ? [plan] : plan, error: null };
      if (list) await renderRegistry();
      else await renderDetail("comments");
      expect(document.body).toHaveTextContent("Public review closed");
      expect(document.body).not.toHaveTextContent(/Set up public engagement|Link a campaign|Create one above|Start public review/i);
      cleanup();
    }
  });

  it("shows the actual review schedule and draft campaign on the list and Comments tab", async () => {
    const plan = { ...CYCLE_ROW, status: "public_review", public_review_open_at: "2099-03-01T17:00:00Z", public_review_close_at: "2099-03-15T17:00:00Z" };
    tableResults.engagement_campaigns = { data: [{ id: "pending", workspace_id: plan.workspace_id, rtp_cycle_id: plan.id, status: "draft", title: "Plan review", engagement_type: "comment_collection", rtp_cycle_chapter_id: null }], error: null };
    for (const list of [true, false]) {
      tableResults.rtp_cycles = { data: list ? [plan] : plan, error: null };
      if (list) await renderRegistry();
      else await renderDetail("comments");
      expect(document.body).toHaveTextContent("Public review opens Mar 1, 2099, 5:00 PM UTC");
      expect(document.body).toHaveTextContent("The campaign is still a draft.");
      expect(document.body).toHaveTextContent("Recorded stage: Public review");
      expect(document.body).not.toHaveTextContent(/Public review active|This plan is in public review|1 in public review/);
      cleanup();
    }
    expect(selectCalls.engagement_campaigns.join(" ")).toContain("allow_public_submissions");
  });

  it("gives one packet the same time on the list and on the plan, and says once why it is in UTC", async () => {
    tableResults.rtp_cycles = { data: [CYCLE_ROW], error: null };
    await renderRegistry();
    expect(screen.getByText(new RegExp(LIST_TIME.replace(/[()]/g, "\\$&")))).toBeInTheDocument();
    cleanup();

    tableResults.rtp_cycles = { data: CYCLE_ROW, error: null };
    await renderDetail();
    expect(screen.getByText(`Report updated ${LIST_TIME}`)).toBeInTheDocument();
    expect(document.body.textContent?.match(/time zone is set/g)).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Set the time zone" })).toBeInTheDocument();
    cleanup();

    await renderDocument();
    expect(screen.getByText("Last changed Apr 14, 2026, 6:30 AM UTC")).toBeInTheDocument();
    expect(document.body.textContent?.match(/time zone is set/g)).toHaveLength(1);
  });

  it("uses the workspace's zone, and then says nothing about it", async () => {
    tableResults.workspaces = { data: { time_zone: "America/Chicago" }, error: null };
    await renderDetail();
    expect(screen.getByText("Report updated Apr 14, 2026, 2:00 AM CDT")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/time zone/i);
  });

  it("does not call an unreadable time zone an unset one", async () => {
    tableResults.workspaces = { data: null, error: { message: "permission denied" } };
    await renderDetail();
    expect(screen.getByText("The workspace time zone could not be read. Times are in UTC.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Set the time zone" })).toBeNull();
  });
});

describe("a viewer reads the plan page without buttons that would be refused", () => {
  const CONTROLS = [
    ["overview", "rtp-cycle-details-editor"],
    ["overview", "rtp-cycle-phase-controls"],
    ["overview", "rtp-report-creator"],
    ["document", "rtp-chapter-controls"],
    ["comments", "rtp-engagement-campaign-creator"],
  ] as const;

  it.each(CONTROLS)("on the %s tab, %s shows for a member and not for a viewer", async (tab, control) => {
    tableResults.rtp_cycle_chapters = {
      data: [
        {
          id: "chapter-1", chapter_key: "vision", title: "Vision", section_type: "policy", status: "not_started",
          sort_order: 1, required: true, guidance: null, summary: null, content_markdown: null,
          updated_at: "2026-04-14T06:30:00.000Z",
        },
      ],
      error: null,
    };
    const as = (role: string) =>
      loadCurrentWorkspaceMembershipMock.mockResolvedValue({
        membership: { workspace_id: "workspace-1", role },
        workspace: { id: "workspace-1", name: "Example Agency" },
      });

    as("member");
    await renderDetail(tab);
    expect(screen.getByTestId(control)).toBeInTheDocument();
    expect(screen.queryByText("Your role has read-only access.")).toBeNull();

    cleanup();
    as("viewer");
    await renderDetail(tab);
    expect(screen.queryByTestId(control)).toBeNull();
    expect(screen.getByText("Your role has read-only access.")).toBeInTheDocument();
  });
});

describe("a read-only member reads the cycle without controls that would be refused", () => {
  const WRITE_CONTROLS = [
    "rtp-cycle-details-editor",
    "rtp-cycle-phase-controls",
    "rtp-report-creator",
    "rtp-chapter-controls",
    "rtp-engagement-campaign-creator",
  ];

  it.each([
    { role: "viewer", writable: false },
    { role: "member", writable: true },
  ])("offers the write controls to a $role: $writable", async ({ role, writable }) => {
    loadCurrentWorkspaceMembershipMock.mockResolvedValue({
      membership: { workspace_id: "workspace-1", role },
      workspace: { id: "workspace-1", name: "Example Agency" },
    });
    tableResults.rtp_cycle_chapters = {
      data: [{ id: "chapter-1", chapter_key: "vision", title: "Vision and goals", section_type: "narrative", status: "in_progress", sort_order: 1, required: true, guidance: null, summary: null, content_markdown: null, updated_at: "2026-12-01T00:00:00Z" }],
      error: null,
    };

    const offered = new Set<string>();
    let notes = 0;
    for (const tab of RTP_CYCLE_TABS) {
      await renderDetail(tab);
      for (const id of WRITE_CONTROLS) if (screen.queryByTestId(id)) offered.add(id);
      notes += screen.queryAllByText("Your role has read-only access.").length;
      if (tab === "document") {
        expect(screen.getByText("Vision and goals")).toBeInTheDocument();
        expect(screen.getByTestId("rtp-public-share-controls")).toHaveAttribute("data-can-write", String(writable));
      }
      cleanup();
    }

    expect([...offered].sort()).toEqual(writable ? [...WRITE_CONTROLS].sort() : []);
    // One line, on every tab, for the viewer only.
    expect(notes).toBe(writable ? 0 : RTP_CYCLE_TABS.length);
  });
});

describe("a planner can correct a cycle's own details after creating it", () => {
  /**
   * PATCH /api/rtp-cycles/[rtpCycleId] has validated and authorized ten fields
   * since it shipped, but its only caller sent `{ status }`. The other nine
   * were settable once, in the creation form, and uncorrectable forever after
   * — including BOTH public-review-window columns, which is what a public
   * draft review runs on. The route was already built; the control was not.
   */
  it("mounts the details editor on the cycle page", async () => {
    await renderDetail();
    expect(screen.getByTestId("rtp-cycle-details-editor")).toBeInTheDocument();
  });

  it("asks the database for the map-pin columns the editor round-trips", async () => {
    await renderDetail();

    const projection = (selectCalls.rtp_cycles ?? []).join(" ");
    // Without these two the editor would render an empty pin and write null
    // back over a real one on the next save — silently un-pinning the plan.
    expect(projection).toContain("anchor_latitude");
    expect(projection).toContain("anchor_longitude");
    // The window the draft review depends on.
    expect(projection).toContain("public_review_open_at");
    expect(projection).toContain("public_review_close_at");
  });
});

describe("the fiscal-constraint finding is rendered where a planner will see it", () => {
  /**
   * The highest-risk failure for this feature is not a wrong sum — it is a
   * verdict that exists only in a library. This module has shipped a complete,
   * tested, access-gated capability nobody could reach a dozen times, so these
   * drive the REAL page and assert the REAL verdict text, and they assert it
   * CHANGES with the data. A single fixture could not tell a rendered
   * computation from a hardcoded string.
   */
  const BAND = {
    id: "band-1",
    // Covers the fixture cycle's declared horizon (2025–2050) end to end. A
    // narrower period here would make every one of these tests report
    // "not determined — the horizon is not fully covered", which is correct
    // behaviour but not what they are testing.
    label: "Whole plan",
    start_year: 2025,
    end_year: 2050,
    escalation_target_year: 2030,
    cost_estimate_basis: "itemized",
    sort_order: 0,
  };

  function link(id: string, cost: number | null) {
    return {
      id,
      project_id: `project-${id}`,
      portfolio_role: "constrained",
      priority_rationale: null,
      priority_scores: {},
      horizon_band_id: BAND.id,
      estimated_cost: cost,
      cost_basis_year: 2026,
      created_at: "2026-04-01T00:00:00.000Z",
      projects: {
        id: `project-${id}`,
        name: `Project ${id}`,
        status: "active",
        delivery_phase: "planning",
        summary: null,
        rtp_posture_updated_at: null,
      },
    };
  }

  function revenueLine(amount: number, entry_kind = "revenue") {
    return {
      id: `line-${entry_kind}`,
      horizon_band_id: BAND.id,
      entry_kind,
      source_name: entry_kind === "revenue" ? "Programme revenue" : "Road upkeep",
      amount,
      amount_basis_year: 2026,
      notes: null,
    };
  }

  it("compares recorded amounts when revenue covers the priced programme", async () => {
    tableResults.rtp_horizon_bands = { data: [BAND], error: null };
    tableResults.rtp_financial_assumptions = { data: [revenueLine(100_000_000), revenueLine(0, "operations_maintenance")], error: null };
    tableResults.project_rtp_cycle_links = { data: [link("a", 40_000_000)], error: null };

    await renderDetail("financial");

    expect(screen.getByText("Recorded revenue covers total costs")).toBeInTheDocument();
    // An entered zero is a recorded cost.
    expect(screen.queryByText(/no operations and maintenance costs/i)).toBeNull();
    expect(screen.getByText(/of recorded revenue/i)).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Other costs" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Total cost" })).toBeInTheDocument();
  });

  it("says NOT DETERMINED for the same revenue while no operations cost is recorded", async () => {
    tableResults.rtp_horizon_bands = { data: [BAND], error: null };
    tableResults.rtp_financial_assumptions = { data: [revenueLine(100_000_000)], error: null };
    tableResults.project_rtp_cycle_links = { data: [link("a", 40_000_000)], error: null };

    await renderDetail("financial");

    expect(screen.getAllByText("Not determined").length).toBeGreaterThan(0);
    expect(screen.queryByText("Recorded revenue covers total costs")).toBeNull();
    expect(screen.getAllByText("Not recorded").length).toBeGreaterThan(0);
    expect(screen.getByText(/No operations and maintenance costs are recorded, so the total cost is incomplete/)).toBeInTheDocument();
  });

  it("says NOT DETERMINED for the same revenue once one project is unpriced", async () => {
    tableResults.rtp_horizon_bands = { data: [BAND], error: null };
    tableResults.rtp_financial_assumptions = { data: [revenueLine(100_000_000)], error: null };
    tableResults.project_rtp_cycle_links = {
      data: [link("a", 40_000_000), link("b", null)],
      error: null,
    };

    await renderDetail("financial");

    // Same revenue, same priced cost, and the arithmetic alone would still say
    // "constrained". The page must not.
    expect(screen.getAllByText("Not determined").length).toBeGreaterThan(0);
    expect(screen.queryByText("Recorded revenue covers total costs")).not.toBeInTheDocument();
    // Appears twice on purpose: in the summary sentence and again on the
    // named project row, so a planner reading either one is told the same thing.
    expect(screen.getAllByText(/no cost recorded/i).length).toBeGreaterThan(0);
    // And it names the project so the planner knows what to go and enter.
    expect(screen.getAllByText(/Project b/).length).toBeGreaterThan(0);
  });

  it("says the costs exceed the revenue when they do", async () => {
    tableResults.rtp_horizon_bands = { data: [BAND], error: null };
    tableResults.rtp_financial_assumptions = { data: [revenueLine(10_000_000)], error: null };
    tableResults.project_rtp_cycle_links = { data: [link("a", 90_000_000)], error: null };

    await renderDetail("financial");

    expect(screen.getAllByText("Costs exceed revenue").length).toBeGreaterThan(0);
  });

  it("discloses constant dollars rather than presenting them as year-of-expenditure", async () => {
    tableResults.rtp_horizon_bands = { data: [BAND], error: null };
    tableResults.rtp_financial_assumptions = { data: [revenueLine(100_000_000)], error: null };
    tableResults.project_rtp_cycle_links = { data: [link("a", 40_000_000)], error: null };

    await renderDetail("financial");

    // CYCLE_ROW records no inflation rate, so these are constant dollars and
    // the page has to say so — presenting them as YOE is the misstatement.
    expect(screen.getAllByText(/constant dollars/i).length).toBeGreaterThan(0);
  });

  it("will not call a plan constrained when its periods cover only part of its horizon", async () => {
    // The fixture cycle declares 2025–2050. One period covering 2025–2035
    // leaves fifteen years accounted for by nothing, so the money below
    // describes part of a plan and must not be presented as the whole.
    tableResults.rtp_horizon_bands = {
      data: [{ ...BAND, end_year: 2035 }],
      error: null,
    };
    tableResults.rtp_financial_assumptions = { data: [revenueLine(100_000_000)], error: null };
    tableResults.project_rtp_cycle_links = { data: [link("a", 40_000_000)], error: null };

    await renderDetail("financial");

    expect(screen.getAllByText("Not determined").length).toBeGreaterThan(0);
    expect(screen.queryByText("Recorded revenue covers total costs")).toBeNull();
    expect(screen.getByText(/2036–2050 ha[sv]e? no period/)).toBeInTheDocument();
  });

  it("renders the project lists, grouped, where the plan's commitments are read", async () => {
    tableResults.rtp_horizon_bands = { data: [BAND], error: null };
    tableResults.project_rtp_cycle_links = {
      data: [link("a", 40_000_000), link("b", null)],
      error: null,
    };

    await renderDetail("projects");

    expect(screen.getByText("Projects by planning period")).toBeInTheDocument();
    expect(screen.getAllByText(/Whole plan/).length).toBeGreaterThan(0);
    // The partial subtotal reaches the page, not just the component's own test.
    expect(screen.getByText(/1 of 2 projects has no cost recorded/)).toBeInTheDocument();
  });

  it("mounts all three financial editors, so the ledger can actually be filled in", async () => {
    await renderDetail("financial");

    expect(screen.getByTestId("rtp-horizon-band-editor")).toBeInTheDocument();
    expect(screen.getByTestId("rtp-financial-ledger-editor")).toBeInTheDocument();
    expect(screen.getByTestId("rtp-cycle-details-editor")).toBeInTheDocument();
    expect(screen.getByTestId("rtp-performance-measure-editor")).toBeInTheDocument();
  });

  it("asks the database for the cost columns the finding is computed from", async () => {
    await renderDetail();

    const links = (selectCalls.project_rtp_cycle_links ?? []).join(" ");
    expect(links).toContain("estimated_cost");
    expect(links).toContain("horizon_band_id");
    expect(links).toContain("cost_basis_year");

    const cycle = (selectCalls.rtp_cycles ?? []).join(" ");
    expect(cycle).toContain("financial_basis_year");
    expect(cycle).toContain("annual_inflation_rate");

    expect((selectCalls.rtp_financial_assumptions ?? []).join(" ")).toContain("entry_kind");
  });

  it("does not present a finding when the financial reads FAILED", async () => {
    tableResults.rtp_horizon_bands = { data: null, error: { message: "permission denied" } };

    await renderDetail("financial");

    expect(screen.getByText("Financial element unavailable")).toBeInTheDocument();
    expect(screen.queryByText("Recorded revenue covers total costs")).not.toBeInTheDocument();
    expect(screen.queryByText("Not determined")).not.toBeInTheDocument();
  });
});

describe("a plan with more projects than one database response holds", () => {
  const BAND = {
    id: "band-1", label: "Whole plan", start_year: 2025, end_year: 2050,
    escalation_target_year: 2030, cost_estimate_basis: "itemized", sort_order: 0,
  };
  /** 1,001 linked projects, costing nothing except the last one. */
  const LINKS = Array.from({ length: 1001 }, (_, index) => ({
    id: `link-${index + 1}`,
    rtp_cycle_id: CYCLE_ROW.id,
    project_id: `project-${index + 1}`,
    portfolio_role: "constrained",
    priority_rationale: null,
    priority_scores: {},
    horizon_band_id: BAND.id,
    estimated_cost: index === 1000 ? 90_000_000 : 0,
    cost_basis_year: 2026,
    created_at: "2026-04-01T00:00:00.000Z",
    projects: {
      id: `project-${index + 1}`, name: `Project ${index + 1}`, status: "active",
      delivery_phase: "planning", summary: null, rtp_posture_updated_at: null,
    },
  }));

  beforeEach(() => {
    tableResults.rtp_horizon_bands = { data: [BAND], error: null };
    tableResults.rtp_financial_assumptions = {
      data: [{
        id: "line-1", horizon_band_id: BAND.id, entry_kind: "revenue", source_name: "Programme revenue",
        amount: 10_000_000, amount_basis_year: 2026, notes: null,
      }],
      error: null,
    };
    tableResults.project_rtp_cycle_links = { data: LINKS, error: null };
    tableResults.projects = {
      data: [...LINKS.map((link) => link.projects), { id: "project-new", name: "New bridge", status: "active" }],
      error: null,
    };
  });

  it("counts the last project's cost in the plan's totals", async () => {
    await renderDetail("financial");

    // The other 1,000 projects cost nothing, so a short read says "Recorded revenue covers total costs".
    expect(screen.getAllByText("Costs exceed revenue").length).toBeGreaterThan(0);
    expect(screen.queryByText("Recorded revenue covers total costs")).not.toBeInTheDocument();
  });

  it("counts all 1,001 and offers only the project that is not in the plan", async () => {
    await renderDetail("projects");

    // Found by text and selector: a role query walks this 1,001-row page for many seconds.
    expect(screen.getByText("Cycle-linked projects").closest("article")).toHaveTextContent(/1,?001 projects in this plan\./);
    fireEvent.click(screen.getByText("Add projects", { selector: "button" }));
    const offered = [...document.querySelectorAll("input[type=checkbox]")].map((box) => box.closest("label")?.textContent);
    expect(offered).toHaveLength(1);
    expect(offered[0]).toMatch(/^New bridge/);
  });

  it("withholds the picker, the count and the totals when a later page fails", async () => {
    failFromRow.project_rtp_cycle_links = 1000;

    await renderDetail("projects");
    expect(screen.getByText("Partial cycle data unavailable")).toBeInTheDocument();
    expect(screen.getByText("Linked projects unavailable")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add projects" })).not.toBeInTheDocument();
    expect(screen.queryByText(/projects in this plan/)).not.toBeInTheDocument();
    cleanup();

    await renderDetail("financial");
    expect(screen.queryByText("Costs exceed revenue")).not.toBeInTheDocument();
    expect(screen.queryByText("Recorded revenue covers total costs")).not.toBeInTheDocument();
  });

  it("counts every project on the plan list", async () => {
    tableResults.rtp_cycles = { data: [CYCLE_ROW], error: null };
    await renderRegistry();
    expect(document.body).toHaveTextContent(/1,?001/);
  });
});

describe("the map and the comment-response record are reachable on the cycle page", () => {
  /**
   * Both shipped complete, tested and unreachable — nothing imported either.
   * These assert the mount, and the comment-response one also asserts the
   * failed-read disclosure, because "nobody commented" and "the comments could
   * not be read" are different facts and the second rendered as the first is an
   * agency claiming a silence it never heard.
   */
  it("mounts the per-cycle project map", async () => {
    await renderDetail("projects");
    expect(screen.getByTestId("rtp-cycle-project-map")).toBeInTheDocument();
  });

  it("renders the comment-response record", async () => {
    await renderDetail("comments");
    expect(screen.getByText("Public comments and responses")).toBeInTheDocument();
    expect(screen.getByText("Counts approved comments sorted by topic.")).toBeInTheDocument();
    expect(screen.queryByText("Sorted by topic and ready for the packet.")).toBeNull();
  });

  it("prints the next steps in the page's own text colour, not the dark card's", async () => {
    await renderDetail("comments");
    const step = screen.getByText("Set the opening and closing dates for public review.");
    expect(step.closest(".text-foreground")).not.toBeNull();
    expect(step.closest(".module-operator-item")).toBeNull();
  });

  it("does NOT report an empty comment record when the consultations could not be read", async () => {
    tableResults.engagement_campaigns = { data: null, error: { message: "permission denied" } };

    await renderDetail("comments");

    expect(
      screen.getByText("Public engagement unavailable")
    ).toBeInTheDocument();
    expect(screen.queryByText("No approved public comments yet")).toBeNull();
  });
});

describe("the RTP cycle detail page separates a failed read from an absence", () => {
  it("does not 404 when the cycle read FAILS — that would say the cycle does not exist", async () => {
    tableResults.rtp_cycles = { data: null, error: { message: "permission denied for table rtp_cycles" } };

    await renderDetail();

    expect(notFoundMock).not.toHaveBeenCalled();
    expect(screen.getByText("RTP cycle unavailable")).toBeInTheDocument();
    expect(screen.getByText(/not the same as the cycle not existing/i)).toBeInTheDocument();
    // Internal page: the operator gets the database's own reason.
    expect(screen.getByText(/permission denied for table rtp_cycles/)).toBeInTheDocument();
  });

  it("still 404s when the cycle genuinely is not there", async () => {
    tableResults.rtp_cycles = { data: null, error: null };

    await expect(renderDetail()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(notFoundMock).toHaveBeenCalled();
  });

  it("replaces 'No linked projects yet' with a disclosure when that read fails", async () => {
    tableResults.project_rtp_cycle_links = {
      data: null,
      error: { message: "permission denied for table project_rtp_cycle_links" },
    };

    // The project list is on the Projects tab.
    await renderDetail("projects");

    // (a) the false absence is gone
    expect(screen.queryByText("No linked projects yet")).not.toBeInTheDocument();
    // (b) the disclosure is present, and names what failed
    expect(screen.getByText("Linked projects unavailable")).toBeInTheDocument();
    expect(screen.getByText("Partial cycle data unavailable")).toBeInTheDocument();
    expect(
      screen.getByText(/could not read the projects linked to this cycle/i)
    ).toBeInTheDocument();

    // The linked-project count is on the Overview tab's summary.
    cleanup();
    await renderDetail("overview");

    expect(screen.getByText("Partial cycle data unavailable")).toBeInTheDocument();
    // and the count is withheld rather than shown as zero
    expect(screen.getByText(/this is not a count of zero/i)).toBeInTheDocument();
  });

  it("lists a chapter by its title, without its internal key", async () => {
    tableResults.rtp_cycle_chapters = {
      data: [
        {
          id: "76000000-0000-4000-8000-0000000000c1", chapter_key: "vision_goals_policy", title: "Vision and goals",
          section_type: "policy", status: "not_started", sort_order: 1, required: true, guidance: null, summary: null,
          content_markdown: null, updated_at: "2026-12-01T00:00:00Z",
        },
      ],
      error: null,
    };
    await renderDetail("document");
    expect(screen.getByRole("heading", { name: "Vision and goals" })).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("vision_goals_policy");
  });

  it("discloses a failed chapter read instead of 'No chapters yet'", async () => {
    tableResults.rtp_cycle_chapters = {
      data: null,
      error: { message: "permission denied for table rtp_cycle_chapters" },
    };

    // The chapter shell is on the Document tab.
    await renderDetail("document");

    expect(screen.queryByText("No chapters yet")).not.toBeInTheDocument();
    expect(screen.getByText("Chapters unavailable")).toBeInTheDocument();

    // The adoption-record proof block is on the Comments tab.
    cleanup();
    await renderDetail("comments");

    // The adoption-record proof block is computed from this read, so it must say
    // that an incomplete check can be the result of missing data.
    expect(screen.getByText(/Some adoption checks may be incomplete because records could not be read/i)).toBeInTheDocument();
  });

  /**
   * The SECOND count grid. The six header cards were gated when this page was
   * first fixed; the four public-review cards below them were not, and they are
   * the ones read at closeout. Worse, the recommendations under them are
   * INSTRUCTIONS built from the same reads — "Create one whole-cycle engagement
   * campaign…" offered because a query failed sends a planner to duplicate a
   * campaign that already exists.
   */
  it("withholds the public-review comment counts when the CAMPAIGN read fails", async () => {
    // The item query is filtered by campaign id, so a failed campaign read
    // leaves it nothing to ask for: it succeeds, answers "none", and the counts
    // would otherwise render an honest zero about a question never asked.
    tableResults.engagement_campaigns = {
      data: null,
      error: { message: "permission denied for table engagement_campaigns" },
    };

    await renderDetail("comments");

    expect(screen.getByText("Pending comments")).toBeInTheDocument();
    expect(
      screen.getByText(/Pending comments could not be counted. Some may need review/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/Public comments could not be read, so this is not a count of zero/i)).toBeInTheDocument();
  });

  /*
    PostgREST stops a response at 1,000 rows with no error. The cycle's
    comments were read in one request, so 1,234 pending comments showed as
    1,000 on the card a planner reads at closeout.
  */
  it("counts every pending comment on the cycle past the 1,000-row cap", async () => {
    tableResults.engagement_campaigns = {
      data: [{ id: "campaign-1", title: "Plan review", status: "active", engagement_type: "comment_collection", rtp_cycle_chapter_id: null, projects: null }],
      error: null,
    };
    tableResults.engagement_items = {
      data: Array.from({ length: 1234 }, (_unused, index) => ({
        id: `item-${index}`,
        campaign_id: "campaign-1",
        category_id: null,
        status: "pending",
        source_type: "public",
        latitude: null,
        longitude: null,
        moderation_notes: null,
        created_at: "2026-03-28T17:20:00.000Z",
        updated_at: "2026-03-28T18:10:00.000Z",
      })),
      error: null,
    };

    await renderDetail("comments");

    const card = screen.getByText("Pending comments").parentElement as HTMLElement;
    expect(card.textContent).toContain("1234");
    expect(selectCalls.engagement_items?.[0]).toContain("category_id, status, source_type");
    for (const key of ["visibility", "private_note", "internal_note"]) {
      expect(selectCalls.engagement_items?.[0]).toContain(`metadata_json->>${key}`);
    }
  });

  it("keeps approved staff notes separate from comments ready for the packet", async () => {
    tableResults.engagement_campaigns = { data: [{ id: "c", title: "Open house", status: "active" }], error: null };
    tableResults.engagement_items = { data: [{ id: "i", campaign_id: "c", category_id: "topic", status: "approved", source_type: "internal" }], error: null };
    await renderDetail("comments");
    expect(screen.getByText("Approved comments").parentElement).toHaveTextContent("Approved comments0");
    expect(screen.getByText("Approved comments").parentElement).toHaveTextContent("Staff or private notes: 1");
  });

  it("shows flagged comments beside the pending count, and asks for their review", async () => {
    tableResults.engagement_campaigns = {
      data: [{ id: "campaign-1", title: "Plan review", status: "closed", engagement_type: "comment_collection", rtp_cycle_chapter_id: null, projects: null }],
      error: null,
    };
    tableResults.engagement_items = {
      data: [{ id: "item-1", campaign_id: "campaign-1", category_id: null, status: "flagged", source_type: "public", latitude: null, longitude: null, moderation_notes: null, created_at: "2026-03-28T17:20:00.000Z", updated_at: "2026-03-28T18:10:00.000Z" }],
      error: null,
    };

    await renderDetail("comments");

    expect(screen.getByText("Pending comments").parentElement).toHaveTextContent("Pending comments0Flagged comments: 1");
    expect(screen.getByText("Review 1 waiting public comment before finalizing the packet.")).toBeInTheDocument();
    expect(selectCalls.engagement_campaigns?.join(" ")).toContain("participation_ends_at");
  });

  it("dates a packet and marks its comparison from the newest file only", async () => {
    tableResults.reports = {
      data: [{
        id: "report-1", title: "Board packet", report_type: "board_packet", status: "generated",
        generated_at: "2026-04-14T18:00:00.000Z", latest_artifact_kind: "html", updated_at: "2026-04-14T18:00:00.000Z",
        // One embedded file per report, as the newest-file read asks for.
        report_artifacts: [{
          generated_at: "2026-04-14T18:00:00.000Z",
          scenarioSetLinks: [{ comparisonSnapshots: [
            { status: "ready", indicatorDeltaCount: 3, updatedAt: "2026-04-14T17:30:00.000Z" },
          ] }],
        }],
      }],
      error: null,
    };

    // Whichever tab lists the packets.
    const shown = { dated: false, compared: false };
    for (const tab of RTP_CYCLE_TABS) {
      await renderDetail(tab);
      shown.dated ||= screen.queryAllByText(/^Last generated /).length > 0;
      shown.compared ||= screen.queryAllByText("Includes scenario comparisons").length > 0;
      cleanup();
    }

    expect(shown).toEqual({ dated: true, compared: true });
    expect(selectCalls.report_artifacts).toBeUndefined();
    expect(selectCalls.reports?.join(" ")).not.toMatch(/metadata_json(?!->sourceContext->scenarioSetLinks)/);
    expect(inCalls.reports).toContainEqual(["id", ["report-1"]]);
  });

  it("does not tell a planner to create a packet that a failed read simply could not see", async () => {
    tableResults.reports = {
      data: null,
      error: { message: "permission denied for table reports" },
    };

    await renderDetail("comments");

    expect(
      screen.getByText(/Do not act on a recommendation to create a campaign or a packet from this page/i)
    ).toBeInTheDocument();
    // and the packet count is withheld rather than shown as 0/0
    expect(screen.getByText(/a packet may already be generated/i)).toBeInTheDocument();
  });

  it("(c) still shows the ordinary empty states when every read SUCCEEDS and there is nothing", async () => {
    // Every tab, because the withheld-count sentence this test rules out is
    // printed on more than one of them (the Overview summary and the Comments
    // count grid). A negative checked on one tab says nothing about the others.
    for (const tab of RTP_CYCLE_TABS) {
      await renderDetail(tab);

      expect(screen.queryByText("Partial cycle data unavailable")).not.toBeInTheDocument();
      expect(screen.queryByText(/this is not a count of zero/i)).not.toBeInTheDocument();

      if (tab === "projects") {
        expect(screen.getByText("No linked projects yet")).toBeInTheDocument();
      }

      if (tab === "comments") {
        const comments = screen.getByText("Public comments and responses").closest("article");
        expect(comments?.querySelector(".module-section-description")).toBeNull();
        expect(document.body).not.toHaveTextContent(/Needs operator|proofing|workbench|chapter posture|rendered packet artifacts|operator review/i);
        expect(screen.getByText("No planwide campaigns")).toBeInTheDocument();
        // (c) for the public-review block: the real counts and the real
        // recommendations still render when nothing failed.
        expect(screen.queryByText(/Do not act on a recommendation to create a campaign or a packet/i)).not.toBeInTheDocument();
        expect(screen.getByText("Generated packets").parentElement).toHaveTextContent("Generated packets0/0");
        expect(screen.getByText("Pending comments").parentElement).toHaveTextContent("Pending comments0");
        expect(screen.getByText("Adoption record").parentElement).toHaveTextContent("Agency staff must verify compliance.");
      }

      cleanup();
    }
  });
});

describe("the compiled RTP document page separates a failed read from an absence", () => {
  it("does not 404 when the cycle read FAILS", async () => {
    tableResults.rtp_cycles = { data: null, error: { message: "could not connect to server" } };

    await renderDocument();

    expect(notFoundMock).not.toHaveBeenCalled();
    expect(screen.getByText("RTP cycle unavailable")).toBeInTheDocument();
  });

  it("still 404s when the cycle genuinely is not there", async () => {
    tableResults.rtp_cycles = { data: null, error: null };

    await expect(renderDocument()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(notFoundMock).toHaveBeenCalled();
  });

  it("says the chapters could not be read rather than compiling a document with none", async () => {
    tableResults.rtp_cycle_chapters = {
      data: null,
      error: { message: "permission denied for table rtp_cycle_chapters" },
    };

    await renderDocument();

    expect(screen.getByText("Chapter text unavailable")).toBeInTheDocument();
    expect(screen.getByText("Partial document data unavailable")).toBeInTheDocument();
    // "0 chapters" is an assertion about the plan; it must not be made here.
    expect(screen.queryByText("0 chapters")).not.toBeInTheDocument();
    expect(screen.getByText("Chapters unavailable")).toBeInTheDocument();
  });

  it("replaces the portfolio and engagement empty states when those reads fail", async () => {
    tableResults.project_rtp_cycle_links = { data: null, error: { message: "permission denied" } };
    tableResults.engagement_campaigns = { data: null, error: { message: "permission denied" } };

    await renderDocument();

    expect(screen.queryByText("No projects linked")).not.toBeInTheDocument();
    expect(screen.queryByText("No engagement campaigns linked")).not.toBeInTheDocument();
    expect(screen.getByText("Plan projects unavailable")).toBeInTheDocument();
    expect(
      screen.getByText("Public engagement unavailable")
    ).toBeInTheDocument();
  });

  it("heads the project list with words that fit every role, and says where the money is", async () => {
    tableResults.project_rtp_cycle_links = {
      data: [{ id: "link-1", project_id: "project-1", portfolio_role: "illustrative", priority_rationale: null,
        projects: { id: "project-1", name: "Trail", status: null, delivery_phase: null, summary: null } }],
      error: null,
    };
    await renderDocument();

    expect(selectCalls.project_rtp_cycle_links[0].split(", ")).toContain("project_id");
    expect(screen.getByText("Illustrative")).toBeInTheDocument();
    expect(screen.getByText("The projects linked to this plan, each with its role and the reason it is listed.")).toBeInTheDocument();
    expect(screen.getByText(/The financial element is on the plan's working page/)).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/pays for/);
  });

  it("(c) still shows the ordinary empty states when every read SUCCEEDS and there is nothing", async () => {
    await renderDocument();

    expect(screen.getByText("No projects linked")).toBeInTheDocument();
    expect(screen.getByText("No engagement campaigns linked")).toBeInTheDocument();
    expect(screen.getByText("0 chapters")).toBeInTheDocument();
    expect(screen.queryByText("Partial document data unavailable")).not.toBeInTheDocument();
  });
});

describe("the RTP registry discloses a failed cycle read", () => {
  it("says the cycle list could not be read rather than letting an empty registry answer", async () => {
    tableResults.rtp_cycles = { data: null, error: { message: "permission denied for table rtp_cycles" } };

    await renderRegistry();

    expect(screen.getByText("Plans could not be loaded")).toBeInTheDocument();
    expect(
      screen.getByText(/No plans are listed, but that does not mean there are none/i)
    ).toBeInTheDocument();
    expect(screen.queryByText("No regional plans yet")).not.toBeInTheDocument();
    expect(screen.queryByText("No current plans")).not.toBeInTheDocument();
  });

  /**
   * A DISCLOSURE MAY NOT OVER-CLAIM EITHER. The shared `ReadFailureLog.describe()`
   * sentence promises that "anything below that depends on it is shown as
   * unavailable rather than as zero". That is true on the two cycle pages, which
   * render an em dash. It is NOT true here: `RtpRegistryOverview` takes `number`
   * props, so the cards still render "Plans 0" and "$0 outstanding". Using the
   * shared sentence would make the notice itself the false statement.
   */
  it("does not promise the counts below are withheld, because this page cannot withhold them", async () => {
    tableResults.rtp_cycles = { data: null, error: { message: "permission denied for table rtp_cycles" } };

    await renderRegistry();

    expect(
      screen.getByText(/The counts and totals below leave that out, so a zero may be wrong/i)
    ).toBeInTheDocument();
    expect(screen.queryByText(/shown as unavailable rather than as zero/i)).not.toBeInTheDocument();
  });

  it("(c) shows no disclosure when the read SUCCEEDS and the workspace genuinely has no cycles", async () => {
    tableResults.rtp_cycles = { data: [], error: null };

    await renderRegistry();

    expect(screen.queryByText("Plans could not be loaded")).not.toBeInTheDocument();
    expect(screen.queryByText("Some plan information could not be loaded")).not.toBeInTheDocument();
    expect(screen.getByText("No regional plans yet")).toBeInTheDocument();
  });
});

describe("a read-only member reads the plan registry without controls that would be refused", () => {
  it.each([
    { role: "viewer", writable: false, cycles: [CYCLE_ROW] },
    { role: "viewer", writable: false, cycles: [] },
    { role: "member", writable: true, cycles: [CYCLE_ROW] },
    { role: "member", writable: true, cycles: [] },
  ])("offers create and packet controls to a $role: $writable ($cycles.length cycles)", async ({ role, writable, cycles }) => {
    loadCurrentWorkspaceMembershipMock.mockResolvedValue({
      membership: { workspace_id: "workspace-1", role },
      workspace: { id: "workspace-1", name: "Example Agency" },
    });
    tableResults.rtp_cycles = { data: cycles, error: null };

    await renderRegistry();

    const controls = [
      ...screen.queryAllByTestId("rtp-cycle-creator"),
      ...screen.queryAllByTestId("rtp-packet-row-action"),
      ...screen.queryAllByTestId("rtp-queue-command-board"),
    ];
    if (writable) {
      expect(screen.getAllByTestId("rtp-cycle-creator")).toHaveLength(1);
      expect(screen.queryByText("Your role has read-only access.")).toBeNull();
    } else {
      expect(controls).toHaveLength(0);
      expect(screen.getAllByText("Your role has read-only access.")).toHaveLength(1);
    }
  });
});

// These drive the actual server pages and their rendered disclosures. The mock
// holds the server's 1,000-row cap, so an unpaged read comes back short.
const FUNDING_READS = [
  { table: "funding_awards", label: "committed awards for the linked projects" },
  { table: "funding_opportunities", label: "pursued funding for the linked projects" },
  { table: "billing_invoice_records", label: "reimbursement invoices for the linked projects" },
] as const;
const DISCLOSED_FUNDING_READS = [
  ...FUNDING_READS,
  { table: "project_funding_profiles", label: "funding records for the linked projects" },
] as const;
const FUNDING_READERS = [
  { name: "registry", renderPage: renderRegistry, failureTitle: "Some plan information could not be loaded" },
  { name: "cycle detail", renderPage: renderDetail, failureTitle: "Partial cycle data unavailable" },
] as const;

function seedLinkedFunding(reader: typeof FUNDING_READERS[number]["name"], populated = true) {
  tableResults.rtp_cycles = { data: reader === "registry" ? [CYCLE_ROW] : CYCLE_ROW, error: null };
  tableResults.project_rtp_cycle_links = {
    data: [{
      id: "link-1", rtp_cycle_id: CYCLE_ROW.id, project_id: "project-1",
      portfolio_role: "constrained", priority_rationale: null, priority_scores: {},
      horizon_band_id: null, estimated_cost: 10, cost_basis_year: 2026,
      created_at: "2026-04-01T00:00:00.000Z",
      projects: { id: "project-1", name: "Corridor upgrade", status: "active",
        delivery_phase: "planning", summary: null, rtp_posture_updated_at: null },
    }],
    error: null,
  };
  tableResults.project_funding_profiles = {
    data: [{ project_id: "project-1", funding_need_amount: 10, local_match_need_amount: 0, updated_at: openAward.updated_at }], error: null,
  };
  tableResults.funding_awards = {
    data: populated ? [{ ...openAward, id: "award-1", project_id: "project-1", awarded_amount: 10, match_amount: 0, match_posture: "not_required",
      risk_flag: "none", obligation_due_at: null, latest_handoff_revision_id: null,
      current_handoff_revision_id: null, currency_code: null, has_source_backed_issuance: false }] : [],
    error: null, count: populated ? 1 : 0,
  };
  tableResults.funding_opportunities = {
    data: populated ? [{ id: "call", project_id: "project-1", decision_state: "pursue", opportunity_status: "open",
      expected_award_amount: 5, closes_at: null, created_at: "2026-04-01T00:00:00Z", updated_at: "2026-04-01T00:00:00Z", has_source_backed_issuance: false }] : [],
    error: null, count: populated ? 1 : 0,
  };
  tableResults.billing_invoice_records = {
    data: populated ? [{ id: "invoice", project_id: "project-1", funding_award_id: "award-1", status: "submitted",
      amount: 2, retention_percent: 0, retention_amount: 0, net_amount: 2, due_date: null, invoice_date: null, created_at: "2026-04-01T00:00:00Z", request_receipts: [],
      award_handoff_revision_id: null, currency_code: null, handoff_applicable_revision_id: null }] : [],
    error: null, count: populated ? 1 : 0,
  };
}

function expectFundingCount(reader: typeof FUNDING_READERS[number]["name"], funded: boolean) {
  if (reader === "registry") {
    expect(within(screen.getByLabelText("Regional plan figures")).getByText(
      funded ? "1 funded, 0 likely, 0 with a gap" : "0 funded, 0 likely, 1 with a gap"
    )).toBeInTheDocument();
  } else {
    const card = screen.getByText("Funded projects").parentElement;
    if (!card) throw new Error("Funded projects card is absent");
    expect(within(card).getByText(funded ? "1/1" : "0/1")).toBeInTheDocument();
  }
}

describe.each(FUNDING_READERS)("$name funding read disclosure and completeness", ({ name, renderPage, failureTitle }) => {
  it.each(DISCLOSED_FUNDING_READS)("renders loaded cycle data and the named $table failure without throwing", async ({ table, label }) => {
    seedLinkedFunding(name);
    tableResults[table] = { data: null, error: { message: `permission denied for table ${table}` } };

    await renderPage();

    expect(screen.getAllByText(CYCLE_ROW.title).length).toBeGreaterThan(0);
    expect(screen.getByText(failureTitle)).toBeInTheDocument();
    expect(screen.getAllByText(new RegExp(label)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(new RegExp(`permission denied for table ${table}`)).length).toBeGreaterThan(0);
    expect(screen.queryByText("Funding records unavailable")).not.toBeInTheDocument();
    if (name === "registry") {
      expect(screen.getByText(/counts and totals below leave that out, so a zero may be wrong/)).toBeInTheDocument();
    } else {
      expect(screen.getByText(/Funding posture is unavailable because part of the funding record could not be read/)).toBeInTheDocument();
    }
  });

  it.each(DISCLOSED_FUNDING_READS)("keeps pending-schema $table distinct from failure and successful zero", async ({ table }) => {
    seedLinkedFunding(name);
    tableResults[table] = { data: null, error: { message: `relation "${table}" does not exist` } };

    await renderPage();

    expect(screen.getAllByText(CYCLE_ROW.title).length).toBeGreaterThan(0);
    expect(screen.getByText("Funding records unavailable")).toBeInTheDocument();
    expect(screen.getByText(/pending a database update/)).toBeInTheDocument();
    expect(screen.queryByText(failureTitle)).not.toBeInTheDocument();
    if (name === "cycle detail") {
      expect(screen.getByText(/Funding posture is unavailable because part of the funding record could not be read/)).toBeInTheDocument();
    }
  });

  it("renders complete nonempty funding data and requests its version and currency columns", async () => {
    seedLinkedFunding(name);

    await renderPage();

    expectFundingCount(name, true);
    expect(screen.queryByText(failureTitle)).not.toBeInTheDocument();
    expect(screen.queryByText("Funding records unavailable")).not.toBeInTheDocument();
    const projections = {
      funding_awards: "project_id, awarded_amount, match_amount, match_posture, risk_flag, obligation_due_at, obligated_on, id, latest_handoff_revision_id, current_handoff_revision_id, currency_code, has_source_backed_issuance, spending_status, closure_basis, closure_released_amount, closed_at, reopened_at, funding_opportunity_id",
      funding_opportunities: "id, project_id, decision_state, opportunity_status, expected_award_amount, has_source_backed_issuance",
      billing_invoice_records: "id, project_id, funding_award_id, status, amount, retention_percent, retention_amount, net_amount, due_date, award_handoff_revision_id, currency_code, handoff_applicable_revision_id",
    };
    for (const { table } of FUNDING_READS) {
      for (const columns of selectCalls[table]) {
        expect(sortedSelectColumns(columns)).toEqual(expect.arrayContaining(sortedSelectColumns(projections[table])));
      }
      expect(inCalls[table].length).toBeGreaterThan(0);
      for (const call of inCalls[table]) expect(call).toEqual(["project_id", ["project-1"]]);
    }
  });

  it("renders successful empty funding sets with exact zero counts as the ordinary empty result", async () => {
    seedLinkedFunding(name, false);

    await renderPage();

    expectFundingCount(name, false);
    expect(screen.queryByText(failureTitle)).not.toBeInTheDocument();
    expect(screen.queryByText("Funding records unavailable")).not.toBeInTheDocument();
  });

  it("says at most how many projects have a gap when a pursued call has no amount", async () => {
    seedLinkedFunding(name);
    const add = (table: string, change: (row: Record<string, unknown>) => Array<Record<string, unknown>>) => {
      const [row] = tableResults[table].data as Array<Record<string, unknown>>;
      tableResults[table] = { data: change(row), error: null };
    };
    // Project 1 is short with one amount missing. Project 2 is funded, so its missing amounts move no gap.
    add("project_rtp_cycle_links", (row) => [row, { ...row, id: "link-2", project_id: "project-2", projects: { ...row.projects as object, id: "project-2", name: "Second project" } }]);
    add("project_funding_profiles", (row) => [row, { ...row, project_id: "project-2" }]);
    add("funding_awards", (row) => [{ ...row, awarded_amount: 4 }, { ...row, id: "award-2", project_id: "project-2" }]);
    add("funding_opportunities", (row) => ["project-1", "project-2", "project-2"].map((project_id, index) => ({ ...row, id: `call-${index}`, project_id, expected_award_amount: null })));
    add("billing_invoice_records", (row) => [row]);

    if (name === "cycle detail") {
      await renderDetail("projects");
      expect(screen.getByText("Still unfunded").parentElement).toHaveTextContent("Still unfundedAt most 1No amount on 1 pursued call.");
      return;
    }
    await renderPage();
    // Once in the page figures and once in the plan's own row.
    expect(screen.getAllByText("1 funded, 0 likely, at most 1 with a gap")).toHaveLength(2);
  });

  it("says how many needs are not set beside the gap count, and never after a failed read of the needs", async () => {
    seedLinkedFunding(name);
    tableResults.project_funding_profiles = { data: [], error: null };
    const open = () => name === "cycle detail" ? renderDetail("projects") : renderPage();
    await open();
    if (name === "cycle detail") {
      expect(screen.getByText("Still unfunded").parentElement).toHaveTextContent("Still unfundedNot assessed1 with no funding need set.");
      expect(screen.getByText("Still unfunded").parentElement).not.toHaveTextContent("Coverage could not be assessed");
    } else {
      // Once in the page figures and once in the plan's own row.
      expect(screen.getAllByText("0 funded, 0 likely, 0 with a gap, 1 with no funding need set")).toHaveLength(2);
    }

    cleanup();
    tableResults.project_funding_profiles = { data: null, error: { message: "permission denied" } };
    await open();
    expect(screen.queryByText(/with no funding need set/)).toBeNull();
  });

  it("counts the award on row 1,001, past the server's cap", async () => {
    seedLinkedFunding(name);
    const [award] = tableResults.funding_awards.data as Array<Record<string, unknown>>;
    tableResults.funding_awards = {
      data: Array.from({ length: 1001 }, (_, index) => ({
        ...award, id: `award-${index + 1}`, awarded_amount: index === 1000 ? 10 : 0,
      })),
      error: null,
    };

    await renderPage();

    expectFundingCount(name, true);
    expect(screen.queryByText(failureTitle)).not.toBeInTheDocument();
  });

  it.each(DISCLOSED_FUNDING_READS)("discloses a $table read that breaks on a later page, and keeps none of its rows", async ({ table, label }) => {
    seedLinkedFunding(name);
    // The first row is only part of the counted response. The next request must fail.
    tableResults[table].count = 2;
    failFromRow[table] = 1;

    await renderPage();

    expect(screen.getByText(failureTitle)).toBeInTheDocument();
    expect(screen.getAllByText(new RegExp(label)).length).toBeGreaterThan(0);
    if (name === "cycle detail") {
      expect(screen.getByText(/Funding posture is unavailable because part of the funding record could not be read/)).toBeInTheDocument();
    } else if (table === "funding_awards") {
      expectFundingCount(name, false);
    }
  });
});

// Open Projects explicitly and inspect the real programme list. Overview's
// unavailable state cannot satisfy these assertions through the tab mock.
function seedProjectsFunding(populated = true) {
  seedLinkedFunding("cycle detail", populated);
  const links = tableResults.project_rtp_cycle_links.data as Array<{ priority_scores: Record<string, number> }>;
  links[0].priority_scores = { safety: 3 };
}

function projectsFundingSurfaces() {
  const programme = screen.getByRole("heading", { name: "Projects by planning period" }).closest("article");
  const summary = screen.getByRole("heading", { name: "Cycle-linked projects" }).closest("article");
  if (!programme || !summary) throw new Error("Both Projects funding surfaces must render");
  const project = within(programme).getByRole("link", { name: "Corridor upgrade" });
  const row = project.closest("li");
  if (!row) throw new Error("The real programme project row must render");
  expect(project).toHaveAttribute("href", "/projects/project-1");
  expect(row).toHaveTextContent(/\$10\s*\(2026 dollars\)/);
  expect(within(row).getByText("Partial score 17/100 · 1 of 8 criteria rated")).toBeInTheDocument();
  expect(within(row).getByText(/"Improves safety" \(high\)/)).toBeInTheDocument();
  expect(row).not.toHaveTextContent(/(?:high|moderate|lower)[ -]priority/i);
  return { row, summary };
}

const PROJECTS_FUNDING_METRICS = [
  "Funded", "Likely covered", "Still unfunded", "Paid reimbursements", "Outstanding requests", "Uninvoiced awards",
] as const;
const PROJECT_FUNDING_BADGES = [
  "Funded", "Likely covered", "Gap remains", "Unfunded", "Funding pipeline logged", "Funding pipeline unknown",
  "Expected funding not compared",
] as const;

function expectProjectsFundingUnavailable() {
  const { row, summary } = projectsFundingSurfaces();
  expect(within(row).getByText("Project funding unavailable")).toBeInTheDocument();
  for (const label of PROJECT_FUNDING_BADGES) {
    expect(within(row).queryByText(label)).not.toBeInTheDocument();
  }
  expect(within(row).queryByText(/Project funding:/)).not.toBeInTheDocument();
  expect(within(row).queryByText(/Recorded award ceilings/)).not.toBeInTheDocument();
  expect(within(summary).getByText("Project funding summary unavailable")).toBeInTheDocument();
  for (const label of PROJECTS_FUNDING_METRICS) {
    expect(within(summary).queryByText(label)).not.toBeInTheDocument();
  }
  expect(summary.querySelectorAll(".module-metric-card")).toHaveLength(0);
  expect(within(summary).queryByText(/A gap remains after committed and likely funding/)).not.toBeInTheDocument();
  expect(within(summary).queryByText(/The invoicing register shows the same invoice records to the cent/)).not.toBeInTheDocument();
  expect(summary).toHaveTextContent("1 project in this plan.");
}

describe("cycle detail Projects withholds unavailable funding without hiding the programme", () => {
  it.each(DISCLOSED_FUNDING_READS)("withholds dependent Projects claims for a generic $table error", async ({ table, label }) => {
    seedProjectsFunding();
    tableResults[table] = { data: null, error: { message: `permission denied for table ${table}` } };

    await renderDetail("projects");

    expect(screen.getAllByText(CYCLE_ROW.title).length).toBeGreaterThan(0);
    expect(screen.getByText("Partial cycle data unavailable")).toBeInTheDocument();
    expect(screen.getAllByText(new RegExp(label)).length).toBeGreaterThan(0);
    expect(screen.queryByText("Funding records unavailable")).not.toBeInTheDocument();
    expectProjectsFundingUnavailable();
  });

  it.each(DISCLOSED_FUNDING_READS)("withholds dependent Projects claims for pending-schema $table", async ({ table }) => {
    seedProjectsFunding();
    tableResults[table] = { data: null, error: { message: `relation "${table}" does not exist` } };

    await renderDetail("projects");

    expect(screen.getAllByText(CYCLE_ROW.title).length).toBeGreaterThan(0);
    expect(screen.getByText("Funding records unavailable")).toBeInTheDocument();
    expect(screen.getByText(/pending a database update/)).toBeInTheDocument();
    expect(screen.queryByText("Partial cycle data unavailable")).not.toBeInTheDocument();
    expectProjectsFundingUnavailable();
  });

  it("distinguishes likely coverage from committed awards", async () => {
    seedProjectsFunding();
    const [award] = tableResults.funding_awards.data as Array<Record<string, unknown>>;
    award.awarded_amount = 5;
    await renderDetail("projects");
    expect(screen.getByText("Still unfunded").parentElement).toHaveTextContent("Committed and likely funding cover every project.");
  });

  it("does not count a recorded award ceiling as assessed coverage", async () => {
    seedProjectsFunding();
    const [award] = tableResults.funding_awards.data as Array<Record<string, unknown>>;
    Object.assign(award, { latest_handoff_revision_id: "revision-1", current_handoff_revision_id: "revision-1", current_terms: { state: "issued" }, currency_code: "USD" });
    await renderDetail("projects");
    const card = screen.getByText("Still unfunded").parentElement;
    expect(card).toHaveTextContent("Still unfundedNot assessedCoverage could not be assessed for 1 project.");
    expect(card).not.toHaveTextContent(/gap remains|cover every project/i);
    expect(document.body).not.toHaveTextContent(/revision-1|10 USD/);
    expect(document.body).toHaveTextContent("$10 awarded");
    for (const label of ["Paid reimbursements", "Outstanding requests", "Uninvoiced awards"]) {
      expect(screen.getByText(label).parentElement).toHaveTextContent("Not assessed");
    }

    // A second project with no need set gets its own note and is not counted in both.
    cleanup();
    const [link] = tableResults.project_rtp_cycle_links.data as Array<Record<string, unknown>>;
    tableResults.project_rtp_cycle_links = { data: [link, { ...link, id: "link-2", project_id: "project-2", projects: { ...link.projects as object, id: "project-2", name: "Second project" } }], error: null };
    await renderDetail("projects");
    expect(screen.getByText("Still unfunded").parentElement).toHaveTextContent(
      "Still unfundedNot assessed1 with no funding need set. Coverage could not be assessed for 1 project.");
  });

  it("adds reimbursements across projects to the cent, with no stray remainder", async () => {
    seedProjectsFunding();
    const perProject = (table: string, change: (row: Record<string, unknown>, id: string, amount: number) => Record<string, unknown>) => {
      const [row] = tableResults[table].data as Array<Record<string, unknown>>;
      const data = [87436.59, 16882.96, 1528.75, 0.7].map((amount, index) => change(row, `project-${index + 1}`, amount));
      tableResults[table] = { data, error: null, count: data.length };
    };
    perProject("project_rtp_cycle_links", (row, id) => ({ ...row, id: `link-${id}`, project_id: id, projects: { ...(row.projects as object), id } }));
    perProject("project_funding_profiles", (row, project_id) => ({ ...row, project_id }));
    perProject("funding_awards", (row, project_id, awarded_amount) => ({ ...row, id: `award-${project_id}`, project_id, awarded_amount }));
    perProject("billing_invoice_records", (row, project_id, amount) => ({ ...row, id: "invoice-" + project_id, project_id, funding_award_id: `award-${project_id}`, amount, net_amount: amount }));

    await renderDetail("projects");

    expect(screen.getByText("Outstanding requests").parentElement).toHaveTextContent("$105,849Submitted");
  });

  it.each([
    { state: "complete nonempty", populated: true, badge: "Funded", funding: "Project funding: $10 committed · $0 still to raise, not counting local match", values: ["1", "0", "0", "$0", "$2.25", "$7.75"] },
    { state: "successful exact-zero", populated: false, badge: "Unfunded", funding: "Project funding: $0 committed · $10 still to raise, not counting local match", values: ["0", "0", "1", "$0", "$0", "$0"] },
  ])("retains ordinary Projects funding for $state reads", async ({ populated, badge, funding, values }) => {
    seedProjectsFunding(populated);
    if (populated) {
      const invoices = tableResults.billing_invoice_records.data as Array<{ amount: number; net_amount: number }>;
      invoices[0].amount = invoices[0].net_amount = 2.25;
    }

    await renderDetail("projects");

    const { row, summary } = projectsFundingSurfaces();
    expect(within(row).getByText(badge)).toBeInTheDocument();
    expect(summary).toHaveTextContent("See Projects by planning period for costs.");
    expect(row).toHaveTextContent(funding);
    const gap = within(summary).getByText("Still unfunded").parentElement;
    expect(gap).toHaveTextContent(populated ? "Committed awards cover every project." : "A gap remains after committed and likely funding.");
    for (const [index, label] of PROJECTS_FUNDING_METRICS.entries()) {
      const card = within(summary).getByText(label).parentElement;
      if (!card) throw new Error(`The ${label} metric card must render`);
      expect(within(card).getByText(values[index], { exact: true })).toBeInTheDocument();
    }
    expect(within(summary).getByText("Outstanding requests").parentElement?.parentElement).toHaveClass("[overflow-wrap:anywhere]");
    expect(summary).not.toHaveTextContent(/rounded to the nearest dollar/i);
    expect(screen.queryByText("Project funding unavailable")).not.toBeInTheDocument();
    expect(screen.queryByText("Project funding summary unavailable")).not.toBeInTheDocument();
    expect(screen.queryByText("Partial cycle data unavailable")).not.toBeInTheDocument();
    expect(screen.queryByText("Funding records unavailable")).not.toBeInTheDocument();
  });
});

/*
  The public plan page tells residents "Public review is open". When no campaign
  of the plan is taking comments, that page now says there is no online comment
  page, and staff are told here, on every tab, so they can fix it.
*/
describe("staff are told when an open review has nowhere to comment", () => {
  const NOTICE = "Residents have nowhere to comment online";
  const DAY = 24 * 60 * 60 * 1000;
  const openReview = {
    ...CYCLE_ROW,
    status: "public_review",
    public_review_open_at: new Date(Date.now() - 30 * DAY).toISOString(),
    public_review_close_at: new Date(Date.now() + 30 * DAY).toISOString(),
  };
  const liveCampaign = {
    id: "campaign-1",
    title: "Plan review",
    summary: null,
    status: "active",
    engagement_type: "comment_collection",
    rtp_cycle_chapter_id: null,
    updated_at: "2026-04-14T06:30:00.000Z",
    projects: null,
    workspace_id: CYCLE_ROW.workspace_id,
    rtp_cycle_id: CYCLE_ROW.id,
    share_token: "livecampaigntoken1",
    allow_public_submissions: true,
    submissions_closed_at: null,
    participation_starts_at: null,
    participation_ends_at: null,
  };

  it("says so, with a way to the Comments tab, when no campaign takes comments", async () => {
    tableResults.rtp_cycles = { data: openReview, error: null };
    tableResults.engagement_campaigns = { data: [{ ...liveCampaign, status: "closed" }], error: null };

    await renderDetail();

    expect(screen.getByText(NOTICE)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Comments" })).toHaveAttribute(
      "href",
      `/rtp/${CYCLE_ROW.id}?tab=comments`
    );
  });

  it("does not warn that public review is open for a draft", async () => {
    tableResults.rtp_cycles = { data: { ...openReview, status: "draft" }, error: null };
    await renderDetail();
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
  });

  it("says nothing when a campaign is taking comments", async () => {
    tableResults.rtp_cycles = { data: openReview, error: null };
    tableResults.engagement_campaigns = { data: [liveCampaign], error: null };

    await renderDetail();

    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
  });

  it("says nothing when the campaigns could not be read, because that is not none", async () => {
    tableResults.rtp_cycles = { data: openReview, error: null };
    tableResults.engagement_campaigns = { data: null, error: { message: "permission denied" } };

    await renderDetail();

    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
  });

  /*
    The page reads campaigns twice: once for its own lists and once to ask where
    residents can comment. When only the second read failed the warning went
    away and nothing said the check had not run.
  */
  it("says the check did not run when only the read behind it failed", async () => {
    tableResults.rtp_cycles = { data: openReview, error: null };
    tableResults.engagement_campaigns = { data: [{ ...liveCampaign, status: "closed" }], error: null };
    const answer = fromMock.getMockImplementation()!;
    fromMock.mockImplementation((table: string) => {
      const query = answer(table);
      if (table !== "engagement_campaigns") return query;
      const select = query.select as (...args: unknown[]) => unknown;
      query.select = vi.fn((...args: unknown[]) =>
        args[0] === PUBLIC_COMMENT_CAMPAIGN_COLUMNS
          ? makeQuery({ data: null, error: { message: "statement timeout" } })
          : select(...args)
      );
      return query;
    });

    try {
      await renderDetail();
    } finally {
      fromMock.mockImplementation(answer);
    }

    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
    expect(screen.getByText("Partial cycle data unavailable")).toBeInTheDocument();
    expect(
      screen.getByText(/where residents can comment on this plan: statement timeout/)
    ).toBeInTheDocument();
    // Only that read failed, so it is the only one named.
    expect(screen.queryByText(/the engagement campaigns for this cycle: /)).not.toBeInTheDocument();
  });

  it.each([
    ["has no review dates", { public_review_open_at: null, public_review_close_at: null }],
    ["has closed its review", { public_review_close_at: new Date(Date.now() - DAY).toISOString() }],
    ["is adopted", { status: "adopted" }],
  ])("says nothing when the plan %s", async (_name, fields) => {
    tableResults.rtp_cycles = { data: { ...openReview, ...fields }, error: null };

    await renderDetail();

    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
  });
});

describe("a planner adds projects from the plan's own page", () => {
  const WORKSPACE_PROJECTS = Array.from({ length: 12 }, (_, index) => ({
    id: `project-${index + 1}`,
    name: `Project ${index + 1}`,
    status: "active",
  }));
  const link = (projectId: string) => ({
    id: `link-${projectId}`,
    project_id: projectId,
    portfolio_role: "constrained",
    priority_rationale: null,
    priority_scores: {},
    created_at: "2026-04-01T00:00:00.000Z",
    projects: { id: projectId, name: projectId, status: "active", delivery_phase: null, summary: null, rtp_posture_updated_at: null },
  });

  beforeEach(() => {
    tableResults.projects = { data: WORKSPACE_PROJECTS, error: null };
    tableResults.project_rtp_cycle_links = { data: [link("project-2"), link("project-7")], error: null };
  });

  it("offers the ten projects the plan does not list, read from the plan's own workspace", async () => {
    await renderDetail("projects");
    fireEvent.click(screen.getByRole("button", { name: "Add projects" }));

    const offered = screen.getAllByRole("checkbox").map((box) => box.closest("label")?.textContent);
    expect(offered).toHaveLength(10);
    expect(offered.some((text) => text?.startsWith("Project 2Active"))).toBe(false);
    expect(offered.some((text) => text?.startsWith("Project 7Active"))).toBe(false);

    const projectsQuery = fromMock.mock.results[fromMock.mock.calls.findIndex(([table]) => table === "projects")]
      .value as { eq: ReturnType<typeof vi.fn> };
    expect(projectsQuery.eq.mock.calls).toEqual([["workspace_id", CYCLE_ROW.workspace_id]]);
  });

  it("shows a viewer no control and does not read the workspace's projects for them", async () => {
    loadCurrentWorkspaceMembershipMock.mockResolvedValue({
      membership: { workspace_id: "workspace-1", role: "viewer" },
      workspace: { id: "workspace-1", name: "Example Agency" },
    });
    await renderDetail("projects");
    expect(screen.queryByRole("button", { name: "Add projects" })).not.toBeInTheDocument();
    expect(selectCalls.projects).toBeUndefined();
  });

  it("tells the share card whether this member may change the public link", async () => {
    await renderDetail("document");
    expect(screen.getByTestId("rtp-public-share-controls")).toHaveAttribute("data-can-write", "true");
    cleanup();

    loadCurrentWorkspaceMembershipMock.mockResolvedValue({
      membership: { workspace_id: "workspace-1", role: "viewer" },
      workspace: { id: "workspace-1", name: "Example Agency" },
    });
    await renderDetail("document");
    expect(screen.getByTestId("rtp-public-share-controls")).toHaveAttribute("data-can-write", "false");
  });

  it("offers nothing when the plan's own project list could not be read, or the plan is archived", async () => {
    tableResults.project_rtp_cycle_links = { data: null, error: { message: "permission denied" } };
    await renderDetail("projects");
    expect(screen.queryByRole("button", { name: "Add projects" })).not.toBeInTheDocument();
    expect(selectCalls.projects).toBeUndefined();
    cleanup();

    tableResults.project_rtp_cycle_links = { data: [], error: null };
    tableResults.rtp_cycles = { data: { ...CYCLE_ROW, status: "archived" }, error: null };
    await renderDetail("projects");
    expect(screen.queryByRole("button", { name: "Add projects" })).not.toBeInTheDocument();
  });

  it("says the workspace's projects could not be loaded instead of 'nothing left to add'", async () => {
    tableResults.projects = { data: null, error: { message: "permission denied for table projects" } };
    await renderDetail("projects");
    expect(screen.getByText("Partial cycle data unavailable")).toBeInTheDocument();

    expect(screen.getByText(/list of projects to add could not be loaded/i)).toBeInTheDocument();
    expect(screen.queryByText(/already in this plan/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add projects" })).not.toBeInTheDocument();
  });

  it("tells a new agency with no projects to make one, not to press a button that is not there", async () => {
    tableResults.projects = { data: [], error: null };
    tableResults.project_rtp_cycle_links = { data: [], error: null };
    await renderDetail("projects");

    expect(screen.getByText(/This workspace has no projects yet\./)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Projects" })).toHaveAttribute("href", "/projects");
    expect(screen.queryByText(/already in this plan/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add projects" })).not.toBeInTheDocument();
    expect(screen.getByText("No projects linked")).toBeInTheDocument();
    expect(screen.queryByText(/Use Add projects above/)).not.toBeInTheDocument();
  });

  it("does not point at the Add projects button when the workspace's projects could not be loaded", async () => {
    tableResults.projects = { data: null, error: { message: "permission denied for table projects" } };
    tableResults.project_rtp_cycle_links = { data: [], error: null };
    await renderDetail("projects");

    expect(screen.getByText(/list of projects to add could not be loaded/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add projects" })).not.toBeInTheDocument();
    expect(screen.getByText("No projects linked")).toBeInTheDocument();
    expect(screen.queryByText(/Use Add projects above/)).not.toBeInTheDocument();
  });

  it("points at the Add projects button when it is there and the plan lists nothing", async () => {
    tableResults.project_rtp_cycle_links = { data: [], error: null };
    await renderDetail("projects");

    expect(screen.getByRole("button", { name: "Add projects" })).toBeInTheDocument();
    expect(screen.getByText(/Use Add projects above/)).toBeInTheDocument();
  });

  it("says the periods could not be loaded in the sheet, not that the plan has none", async () => {
    tableResults.rtp_horizon_bands = { data: null, error: { message: "permission denied" } };
    await renderDetail("projects");
    fireEvent.click(screen.getByRole("button", { name: "Add projects" }));

    const period = screen.getByLabelText("Period") as HTMLSelectElement;
    expect([...period.options].map((option) => option.text)).toEqual(["Periods could not be loaded"]);
  });
});

describe("the public review window reads on the workspace clock", () => {
  // Entered as "Public review closes (America/Los_Angeles)" at 5 p.m. on July 31.
  // Each page printed the server's UTC day, 8/1/2027, with no zone named.
  const reviewed = {
    ...CYCLE_ROW,
    public_review_open_at: "2027-07-01T16:00:00.000Z",
    public_review_close_at: "2027-08-01T00:00:00.000Z",
  };
  const window = "Jul 1, 2027, 9:00 AM PDT to Jul 31, 2027, 5:00 PM PDT";

  beforeEach(() => {
    tableResults.workspaces = { data: { time_zone: "America/Los_Angeles", home_country_code: "US" }, error: null };
    tableResults.rtp_cycles = { data: reviewed, error: null };
  });

  it("on the plan registry", async () => {
    tableResults.rtp_cycles = { data: [reviewed], error: null };
    await renderRegistry();
    expect(screen.getByText(window)).toBeInTheDocument();
  });

  it("on the plan overview, beside the adoption target it does not shift", async () => {
    await renderDetail();
    expect(screen.getByText(window)).toBeInTheDocument();
    expect(screen.queryByText(/8\/1\/2027/)).not.toBeInTheDocument();
  });

  it("in the adoption record's review window check", async () => {
    await renderDetail("comments");
    expect(screen.getByText(`Review window recorded: ${window}.`)).toBeInTheDocument();
  });

  it("on the plan document page", async () => {
    await renderDocument();
    expect(screen.getByText(window)).toBeInTheDocument();
  });

  it("says UTC when the workspace calendar could not be read", async () => {
    tableResults.workspaces = { data: null, error: { message: "permission denied for table workspaces" } };
    await renderDocument();
    expect(screen.getByText("Jul 1, 2027, 4:00 PM UTC to Aug 1, 2027, 12:00 AM UTC")).toBeInTheDocument();
    expect(screen.getByText("The workspace time zone could not be read. Times are in UTC.")).toBeInTheDocument();
  });
});

it("includes yearly performance results in the printed plan", async () => {
  tableResults.rtp_measure_results = { data: [{ id: "r", measure_id: "m", label: "Duration", yr: 2020, value: "0",
    unit: "minutes", target_value: "5", difference: "-5", own_plan: true, source: "Annual survey" }], error: null };
  await renderDocument();
  expect(screen.getByText("Performance results · Duration")).toBeInTheDocument();
  expect(screen.getByText("0 minutes")).toBeInTheDocument();
  expect(screen.getByText("Annual survey")).toBeInTheDocument();
});

it("leaves the chapters available when the results migration is pending", async () => {
  tableResults.rtp_measure_results = { data: null, error: { message: "relation rtp_measure_results does not exist" } };
  await renderDocument();
  expect(screen.getByText(/Performance results could not be loaded/)).toBeInTheDocument();
  expect(screen.getByText(CYCLE_ROW.title)).toBeInTheDocument();
});
