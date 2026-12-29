// My Work reads report-packet freshness through a server-only module.
vi.mock("server-only", () => ({}));
import { cleanup, render, screen, within } from "@testing-library/react";
import type { ComponentPropsWithoutRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { pagingFake } from "./helpers/paging-fake";

const createClientMock = vi.fn();
const routerMock = { refresh: vi.fn() };
const redirectMock = vi.fn((..._args: unknown[]) => {
  throw new Error("redirect");
});
const authGetUserMock = vi.fn();
const loadCurrentWorkspaceMembershipMock = vi.fn();
const loadWorkspaceOperationsSummaryForWorkspaceMock = vi.fn();

const runsLimitMock = vi.fn();
const runsOrderMock = vi.fn(() => ({ limit: runsLimitMock }));
const runsEqMock = vi.fn(() => ({ order: runsOrderMock }));
const runsSelectMock = vi.fn(() => ({ eq: runsEqMock }));

const modelRunsRowsMock = vi.fn(() => ({ data: [] as unknown[], error: null }));

// The recent-actions audit feed the dashboard absorbed from the retired
// Command Center page (loadRecentActionExecutionsForWorkspace).
const actionLimitMock = vi.fn(() => ({ data: [] as unknown[], error: null }));
const actionOrderMock = vi.fn(() => ({ limit: actionLimitMock }));
const actionEqMock = vi.fn(() => ({ order: actionOrderMock }));
const actionSelectMock = vi.fn(() => ({ eq: actionEqMock }));

// The workspace's home geography, as the page reads it server-side. `null` is
// the honest unset state a fresh workspace is in.
const homeGeographyRowMock = vi.fn<() => { data: unknown; error: unknown }>(() => ({
  data: null,
  error: null,
}));
// The workspace's calendar row (loadWorkspaceCalendar). No zone by default,
// which is UTC; the calendar tests set one.
const workspaceCalendarRowMock = vi.fn<() => { data: unknown; error: unknown }>(() => ({
  data: { time_zone: null, home_country_code: null },
  error: null,
}));
const workspacesSelectMock = vi.fn((columns: string) => {
  if (columns === "time_zone, home_country_code") {
    return { eq: () => ({ maybeSingle: async () => workspaceCalendarRowMock() }) };
  }
  return { eq: () => ({ maybeSingle: async () => homeGeographyRowMock() }) };
});

// A chainable stand-in for the capped chart reads: every filter returns itself
// and the chain resolves to no rows and no error.
const chartReadChainMock = () => {
  const chain: Record<string, unknown> = {};
  for (const method of ["eq", "gte", "order", "limit", "range"]) {
    chain[method] = () => chain;
  }
  chain.then = <T,>(resolve: (value: { data: unknown[]; error: null }) => T) =>
    Promise.resolve({ data: [], error: null }).then(resolve);
  return chain;
};

const commentsFixtureMock = vi.fn((): { data: unknown[]; error: null } => ({ data: [], error: null }));
const commentsPaging = pagingFake(() => commentsFixtureMock(), { serverCap: 1000 });
const invoicesPaging = pagingFake(() => ({ data: [], error: null }), { serverCap: 1000 });

const fromMock = vi.fn((table: string) => {
  if (table === "runs") {
    return { select: runsSelectMock };
  }

  // Deployment health observes this workspace's in-flight model runs to say
  // whether the modeling worker is picking work up.
  if (table === "model_runs") {
    return {
      select: () => ({ eq: () => ({ in: async () => modelRunsRowsMock() }) }),
    };
  }

  if (table === "workspaces") {
    return { select: workspacesSelectMock };
  }

  if (table === "projects") {
    const chain: Record<string, unknown> = {};
    for (const method of ["eq", "in", "order", "limit"]) chain[method] = () => chain;
    chain.then = <T,>(resolve: (value: { data: unknown[]; error: null }) => T) =>
      Promise.resolve({ data: [{ id: "p1", name: "Main Street", status: "active", delivery_phase: "analysis" }], error: null }).then(resolve);
    return { select: () => chain };
  }

  if (table === "assistant_action_executions") {
    return { select: actionSelectMock };
  }

  // The three lanes the Insights figures read (loadDashboardChartRows). They
  // answer empty-and-successful here, which is what a fresh workspace looks
  // like; the figures' own refusals are proven in dashboard-chart-*.test.ts
  // against a fake that records every filter.
  // The comment and invoice lanes page, through a fake that slices like PostgREST and
  // holds its 1,000-row cap.
  if (table === "engagement_items") {
    return {
      select: (...args: unknown[]) => {
        commentsPaging.calls.push(["select", ...args]);
        return commentsPaging.chain;
      },
    };
  }
  if (table === "billing_invoice_records") return { select: () => invoicesPaging.chain };
  if (table === "funding_awards") return { select: () => chartReadChainMock() };

  throw new Error(`Unexpected table: ${table}`);
});

vi.mock("next/navigation", () => ({
  redirect: (...args: unknown[]) => redirectMock(...args),
  useRouter: () => routerMock,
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
  loadCurrentWorkspaceMembership: (...args: unknown[]) => loadCurrentWorkspaceMembershipMock(...args),
}));

// Whether an Anthropic key resolves for the workspace (stored key OR
// deployment env) — the page reads it through the SAME helper every AI route
// uses. The context wrapper is pass-through here so the resolution can be
// varied per test without a service-role client.
const hasAnthropicAccessMock = vi.fn(() => false);
vi.mock("@/lib/integrations/anthropic-access", async () => {
  const actual = await vi.importActual<typeof import("@/lib/integrations/anthropic-access")>(
    "@/lib/integrations/anthropic-access"
  );
  return { ...actual, hasAnthropicAccess: () => hasAnthropicAccessMock() };
});
vi.mock("@/lib/integrations/workspace-keys", async () => {
  const actual = await vi.importActual<typeof import("@/lib/integrations/workspace-keys")>(
    "@/lib/integrations/workspace-keys"
  );
  return {
    ...actual,
    withWorkspaceIntegrationContext: async (_workspaceId: string, fn: () => Promise<unknown>) =>
      fn(),
  };
});

vi.mock("@/lib/operations/workspace-summary", async () => {
  const actual = await vi.importActual<typeof import("@/lib/operations/workspace-summary")>(
    "@/lib/operations/workspace-summary"
  );

  return {
    ...actual,
    loadWorkspaceOperationsSummaryForWorkspace: (...args: unknown[]) =>
      loadWorkspaceOperationsSummaryForWorkspaceMock(...args),
  };
});

const loadMyWorkMock = vi.fn();
vi.mock("@/lib/my-work/query", async () => {
  const actual = await vi.importActual<typeof import("@/lib/my-work/query")>("@/lib/my-work/query");
  return { ...actual, loadMyWork: (...args: unknown[]) => loadMyWorkMock(...args) };
});

const loadWorkspaceDatesMock = vi.fn();
vi.mock("@/lib/dashboard/workspace-dates", () => ({
  loadWorkspaceDates: (...args: unknown[]) => loadWorkspaceDatesMock(...args),
}));

// The comment chart runs for real; its arguments are recorded so a test can
// see which calendar the page handed it.
const commentsChartCalls: unknown[][] = [];
vi.mock("@/lib/dashboard/chart-series", async () => {
  const actual = await vi.importActual<typeof import("@/lib/dashboard/chart-series")>("@/lib/dashboard/chart-series");
  return {
    ...actual,
    commentsReceivedOverTime: (...args: Parameters<typeof actual.commentsReceivedOverTime>) => {
      commentsChartCalls.push(args);
      return actual.commentsReceivedOverTime(...args);
    },
  };
});

vi.mock("@/components/runs/RunHistory", () => ({
  RunHistory: () => <div data-testid="run-history" />,
}));

vi.mock("@/components/workspaces/workspace-membership-required", () => ({
  WorkspaceMembershipRequired: () => <div data-testid="workspace-membership-required" />,
}));

import DashboardPage from "@/app/(app)/dashboard/page";
import { buildWorkspaceOperationsSummaryFromSourceRows } from "@/lib/operations/workspace-summary";
import type { MyWorkItem, MyWorkResult } from "@/lib/my-work/types";
import { ReadFailureLog } from "@/lib/ui/read-failures";

function myWorkItem(overrides: Partial<MyWorkItem>): MyWorkItem {
  return {
    sourceId: "deliverables",
    block: "deadlines",
    id: "d1",
    title: "Deliverable",
    projectId: "p1",
    projectName: "Main Street",
    dueOn: "2099-01-01",
    isOverdue: false,
    ownerLabel: null,
    badge: { label: "Deliverable", tone: "neutral" },
    detail: null,
    href: "/projects/p1",
    dedupKey: null,
    ...overrides,
  };
}

function myWorkResult(items: MyWorkItem[]): MyWorkResult {
  return {
    scope: "all_projects",
    items,
    reads: new ReadFailureLog(),
    perSource: {},
    rowsRead: {},
    limitPerSource: 20,
    departedIncludedInUnassigned: true,
  };
}

async function renderPage(searchParams?: Record<string, string | string[] | undefined>) {
  render(
    await DashboardPage(searchParams ? { searchParams: Promise.resolve(searchParams) } : {})
  );
}

/**
 * The operations summary a workspace with exactly two rows produces — one
 * `workspaces` row and one `workspace_members` row, which is what the
 * handle_new_user trigger leaves behind at sign-up. Built by the real builder
 * from empty source rows rather than hand-written zeros, so the fixture cannot
 * drift from what an actually-empty workspace yields.
 */
function emptyWorkspaceSummary() {
  return buildWorkspaceOperationsSummaryFromSourceRows({
    projects: [],
    plans: [],
    programs: [],
    reports: [],
    fundingOpportunities: [],
  });
}

/**
 * Developer changelog lines that used to be rendered as workspace content under
 * a "Baseline" heading. They described the repository, not the workspace, and
 * at least one of them ("Core layers now use GTFS, crashes, Census, and LODES
 * inputs.") was flatly untrue of an empty workspace with no Census key. They
 * are deleted; this list keeps them deleted.
 */
const RETIRED_BASELINE_CHANGELOG_LINES = [
  /Supabase auth flow is live for sign-up, sign-in, and protected routes/i,
  /Analysis API accepts schema-checked corridor scoring requests/i,
  /Runs persist and reload cleanly at workspace scope/i,
  /Report endpoint returns structured HTML \/ PDF-ready output/i,
  /Core layers now use GTFS, crashes, Census, and LODES inputs/i,
  /KPI instrumentation tracks completion, reporting, and time-to-first-result/i,
];

describe("DashboardPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    authGetUserMock.mockResolvedValue({
      data: {
        user: {
          id: "user-1",
        },
      },
    });

    loadCurrentWorkspaceMembershipMock.mockResolvedValue({
      membership: {
        workspace_id: "workspace-1",
        role: "owner",
      },
      workspace: {
        id: "workspace-1",
        name: "OpenPlan QA",
        plan: "pilot",
        created_at: "2026-04-01T18:00:00.000Z",
      },
    });

    loadWorkspaceOperationsSummaryForWorkspaceMock.mockResolvedValue({
      posture: "attention",
      headline: "Run release review on current packets",
      detail: "A current RTP packet still carries linked-project funding follow-up.",
      counts: {
        projects: 1,
        activeProjects: 1,
        plans: 0,
        plansNeedingSetup: 0,
        programs: 0,
        activePrograms: 0,
        reports: 1,
        reportRefreshRecommended: 0,
        reportNoPacket: 0,
        reportPacketCurrent: 1,
        rtpFundingReviewPackets: 1,
        comparisonBackedReports: 0,
        fundingOpportunities: 1,
        openFundingOpportunities: 1,
        closingSoonFundingOpportunities: 0,
        projectFundingNeedAnchorProjects: 0,
        projectFundingSourcingProjects: 0,
        projectFundingDecisionProjects: 0,
        projectFundingAwardRecordProjects: 0,
        projectFundingReimbursementStartProjects: 0,
        projectFundingReimbursementActiveProjects: 0,
        projectFundingGapProjects: 0,
        queueDepth: 1,
      },
      nextCommand: {
        key: "review-current-report-packets",
        moduleKey: "grants",
        moduleLabel: "Grants",
        title: "Run release review on current packets",
        detail: "1 current RTP packet still carries funding follow-up from linked projects.",
        href: "/grants#grants-gap-resolution-lane",
        tone: "warning",
        priority: 2.5,
        badges: [
          { label: "Current", value: 1 },
          { label: "Funding review", value: 1 },
        ],
      },
      commandQueue: [
        {
          key: "review-current-report-packets",
          moduleKey: "grants",
          moduleLabel: "Grants",
          title: "Run release review on current packets",
          detail: "1 current RTP packet still carries funding follow-up from linked projects.",
          href: "/grants#grants-gap-resolution-lane",
          tone: "warning",
          priority: 2.5,
          badges: [
            { label: "Current", value: 1 },
            { label: "Funding review", value: 1 },
          ],
        },
      ],
      fullCommandQueue: [
        {
          key: "review-current-report-packets",
          moduleKey: "grants",
          moduleLabel: "Grants",
          title: "Run release review on current packets",
          detail: "1 current RTP packet still carries funding follow-up from linked projects.",
          href: "/grants#grants-gap-resolution-lane",
          tone: "warning",
          priority: 2.5,
          badges: [
            { label: "Current", value: 1 },
            { label: "Funding review", value: 1 },
          ],
        },
      ],
    });

    runsLimitMock.mockResolvedValue({ data: [], error: null });
    loadMyWorkMock.mockImplementation(async () => myWorkResult([]));
    loadWorkspaceDatesMock.mockResolvedValue({ items: [], missed: [], failed: [], pending: [], capped: [] });
    homeGeographyRowMock.mockReturnValue({ data: null, error: null });
    commentsChartCalls.length = 0;
    commentsPaging.reset();
    workspaceCalendarRowMock.mockReturnValue({ data: { time_zone: null, home_country_code: null }, error: null });
    // Default: no Anthropic key resolves — the honest state of a fresh
    // deployment with no env key and no stored workspace key.
    hasAnthropicAccessMock.mockReturnValue(false);

    createClientMock.mockResolvedValue({
      auth: { getUser: authGetUserMock },
      from: fromMock,
    });
  });

  /*
    The comment chart's read pages. A single `.limit(5000)` read came back with
    PostgREST's 1,000 rows, below the cap, so a busy window drew short and was
    not marked truncated.
  */
  it("hands the comment chart every comment in its window past the 1,000-row cap", async () => {
    commentsFixtureMock.mockReturnValue({
      data: Array.from({ length: 1234 }, () => ({ created_at: new Date().toISOString() })),
      error: null,
    });

    await renderPage();

    const outcome = commentsChartCalls[0][0] as { rows: unknown[]; truncated: boolean; failed: boolean };
    expect(outcome.rows).toHaveLength(1234);
    expect(outcome.truncated).toBe(false);
    expect(outcome.failed).toBe(false);
    expect(commentsPaging.calls[0]).toEqual(["select", "created_at, engagement_campaigns!inner(workspace_id)"]);
    expect(
      commentsPaging.calls.filter(([method]) => method === "order").slice(0, 2).map(([, column]) => column)
    ).toEqual(["created_at", "id"]);
  });

  it("keeps the full setup checklist on an active workspace whose geography is unset", async () => {
    // The default summary has a project and a report, and the default
    // geography row is null (unset). Activity is not the same as being set up.
    await renderPage();

    expect(screen.getByRole("heading", { name: "Workspace setup" })).toBeInTheDocument();
    expect(screen.getByText("Workspace geography")).toBeInTheDocument();
    expect(screen.getByText("Start here")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Help" })).toHaveAttribute("href", "/help");
  });

  it("folds the checklist into one line once the place is set", async () => {
    homeGeographyRowMock.mockReturnValueOnce({
      data: {
        home_geography_source: "tigerweb",
        home_geography_kind: "county",
        home_geography_ref: "00000",
        home_geography_label: "Example County, Example State",
        home_country_code: "US",
      },
      error: null,
    });
    await renderPage();

    expect(screen.queryByRole("heading", { name: "Workspace setup" })).not.toBeInTheDocument();
    const summary = screen.getByText("Setup checklist").closest("summary");
    // Project (the summary counts one) and geography. The optional AI key is
    // not one of the three counted steps.
    expect(summary?.textContent).toMatch(/2 of 3 done/);
    expect(screen.getByText("Example County, Example State")).toBeInTheDocument();
  });

  it("leaves the Planner Agent's action record to its own page, linked from the foot", async () => {
    await renderPage();

    expect(screen.queryByText("Assistant action activity")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Planner Agent activity" })).toHaveAttribute(
      "href",
      "/assistant-activity"
    );
  });

  describe("sign-up intent", () => {
    it("adds the public-comment-campaign step for an engagement arrival", async () => {
      await renderPage({ intent: "engagement" });

      expect(screen.getByText("Public comment campaign")).toBeInTheDocument();
      expect(screen.getByRole("link", { name: /Open Engagement/ })).toHaveAttribute(
        "href",
        "/engagement"
      );
    });

    it("shows no engagement step without the intent, and ignores unknown intents", async () => {
      await renderPage({ intent: "sell-me-something" });

      expect(screen.queryByText("Public comment campaign")).not.toBeInTheDocument();
    });
  });

  it("reads the overdue backlog and the coming weeks as two bounded My Work reads", async () => {
    await renderPage();

    expect(loadMyWorkMock).toHaveBeenCalledTimes(2);
    const [backlogCall, upcomingCall] = loadMyWorkMock.mock.calls.map((call) => call[1]);
    expect(backlogCall).toMatchObject({ scope: "all_projects", limitPerSource: 20 });
    expect(backlogCall.dueBefore).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(backlogCall.dueOnOrAfter).toBeUndefined();
    expect(upcomingCall).toMatchObject({ scope: "all_projects", limitPerSource: 10, datedOnly: true });
    // The two reads meet at one boundary, so no item falls between them.
    expect(upcomingCall.dueOnOrAfter).toBe(backlogCall.dueBefore);
  });

  it("lists a returned submittal under Pending actions even when the dated read is the one that finds it", async () => {
    loadMyWorkMock.mockResolvedValueOnce(myWorkResult([])).mockResolvedValueOnce(myWorkResult([
      myWorkItem({ sourceId: "returned_submittals", block: "undated", title: "Returned packet", dueOn: null }),
    ]));
    await renderPage();
    expect(screen.getByRole("region", { name: "Pending actions" })).toHaveTextContent("Returned packet");
  });

  it("offers a viewer no reviews and no next steps, which only an editor can act on", async () => {
    await renderPage();
    expect(screen.getByRole("link", { name: "Run release review on current packets" })).toBeInTheDocument();
    expect(loadMyWorkMock.mock.calls[0][1].readOnly).toBe(false);
    cleanup();
    loadMyWorkMock.mockClear();

    loadCurrentWorkspaceMembershipMock.mockResolvedValue({
      membership: { workspace_id: "workspace-1", role: "viewer" },
      workspace: { id: "workspace-1", name: "OpenPlan QA", plan: "pilot", created_at: "2026-04-01T18:00:00.000Z" },
    });
    // Every read complete, so the panel may say it is empty while next steps exist.
    loadWorkspaceOperationsSummaryForWorkspaceMock.mockResolvedValueOnce({
      ...(await loadWorkspaceOperationsSummaryForWorkspaceMock()),
      moduleObservations: { engagement: { campaigns: 0, moderationActionableItems: 0 }, unreadable: [], limited: [] },
    });
    await renderPage();
    expect(loadMyWorkMock.mock.calls[0][1].readOnly).toBe(true);
    const panel = screen.getByRole("region", { name: "Pending actions" });
    expect(panel).not.toHaveTextContent("Run release review on current packets");
    // It claims nothing about holds or other people's work, which the page can show elsewhere.
    expect(within(panel).getByText("Nothing here needs you.")).toBeInTheDocument();
  });

  it("reads only the caller's assigned work when the scope says so", async () => {
    await renderPage({ scope: "mine" });

    for (const call of loadMyWorkMock.mock.calls) {
      expect(call[1].scope).toBe("assigned");
    }
    expect(screen.getByRole("link", { name: "Assigned to me" })).toHaveAttribute("aria-current", "page");
  });

  it.each(["unreadable", "limited", "unassessed", "unloaded", "empty"] as const)(
    "only clears Pending actions with complete operations reads (%s)",
    async (state) => {
      const summary = emptyWorkspaceSummary();
      loadWorkspaceOperationsSummaryForWorkspaceMock.mockResolvedValueOnce({
        ...summary,
        moduleObservations: state === "unloaded" ? undefined : {
          engagement: { campaigns: 0, moderationActionableItems: 0 },
          unreadable: state === "unreadable" ? [{ label: "model runs", message: "private failure detail" }] : [],
          limited: state === "limited" ? ["knowledge base documents"] : [],
        },
        reimbursementNotice: state === "unassessed" ? "Reimbursement availability is unassessed." : null,
      });
      await renderPage();
      const panel = screen.getByRole("region", { name: "Pending actions" });
      if (state === "empty") {
        expect(panel).toHaveTextContent("Nothing is waiting on anyone here.");
      } else {
        expect(panel).not.toHaveTextContent("Nothing is waiting");
        expect(panel).not.toHaveTextContent("private failure detail");
        const notice = within(panel).getByRole("status");
        expect(notice).toHaveTextContent({
          unreadable: /could not read model runs/i, limited: /part of.*knowledge base documents/i,
          unassessed: /reimbursement availability is unassessed/i, unloaded: /workspace actions were not checked/i,
        }[state]);
      }
    }
  );

  it("keeps the seventh action reachable and discloses a failed read alongside visible work", async () => {
    const actions = [
      { key: "advance-client-invoice-drafts", title: "Send client bill", href: "/invoicing" },
      ...Array.from({ length: 5 }, (_, i) => ({
        key: "review-" + i, title: "Review item " + (i + 1), href: "/reports/r" + (i + 1),
      })),
      { key: "advance-project-reimbursement-invoicing", title: "Review claim", targetInvoiceId: "claim", href: "/projects/p#project-invoices" },
    ].map((action, priority) => ({ ...action, detail: "Review this item.", priority, badges: [], tone: "info" }));
    loadWorkspaceOperationsSummaryForWorkspaceMock.mockResolvedValueOnce({
      ...emptyWorkspaceSummary(), nextCommand: actions[0], commandQueue: actions.slice(0, 5), fullCommandQueue: actions,
      moduleObservations: {
        engagement: { campaigns: 0, moderationActionableItems: 0 },
        unreadable: [{ label: "engagement campaigns", message: "sensitive database detail" }],
      },
    });
    await renderPage();
    const panel = screen.getByRole("region", { name: "Pending actions" });
    expect(within(panel).getByRole("status")).toHaveTextContent(/could not read engagement campaigns/i);
    expect(panel).not.toHaveTextContent("sensitive database detail");
    expect(within(panel).getByRole("link", { name: "Send client bill" })).toHaveAttribute("href", "/invoicing");
    const more = within(panel).getByText("Show 1 more action");
    expect(more.tagName).toBe("SUMMARY");
    more.click();
    expect(more.closest("details")).toHaveAttribute("open");
    expect(within(panel).getByRole("link", { name: "Review claim" }))
      .toHaveAttribute("href", "/grants?focusInvoiceId=claim#grants-reimbursement-triage");
    expect(panel).not.toHaveTextContent("more in My Work");
  });

  it("lists blocked work and workspace next steps in Pending actions, and dated work in Dates and deadlines", async () => {
    loadMyWorkMock
      .mockResolvedValueOnce(
        myWorkResult([
          myWorkItem({ id: "g1", sourceId: "stage_gate_holds", block: "blocked_projects", title: "Main Street held at design gate", dueOn: null, href: "/projects/p1?tab=gates" }),
          myWorkItem({ id: "o1", title: "Overdue traffic study", dueOn: "2026-09-01", isOverdue: true, href: "/projects/p1?tab=delivery" }),
        ])
      )
      .mockResolvedValueOnce(
        myWorkResult([myWorkItem({ id: "u1", title: "Board packet draft", dueOn: "2099-01-15", href: "/projects/p1?tab=delivery#u1" })])
      );
    await renderPage();

    const needs = screen.getByRole("region", { name: "Pending actions" });
    expect(needs).toHaveTextContent("Main Street held at design gate");
    expect(needs).toHaveTextContent("Run release review on current packets");
    expect(needs).not.toHaveTextContent("Board packet draft");

    const coming = screen.getByRole("region", { name: "Dates and deadlines" });
    expect(coming).toHaveTextContent("Overdue traffic study");
    expect(coming).toHaveTextContent("1 item overdue");
    expect(coming).not.toHaveTextContent("Main Street held at design gate");
  });

  it("lists a missed RTP adoption date as overdue in Dates and deadlines", async () => {
    loadWorkspaceDatesMock.mockResolvedValue({
      items: [],
      missed: [
        {
          key: "rtp-adoption:c1",
          kind: "adoption",
          title: "2026 RTP update",
          dueOn: "2026-10-08",
          href: "/rtp/c1",
          projectName: null,
          overdue: true,
        },
      ],
      failed: [],
      pending: [],
      capped: [],
    });
    await renderPage();

    // The read is given the render's clock, so its overdue answer agrees with My Work's.
    expect(loadWorkspaceDatesMock.mock.calls[0][4]).toBeInstanceOf(Date);
    const coming = screen.getByRole("region", { name: "Dates and deadlines" });
    expect(coming).toHaveTextContent("1 item overdue");
    expect(within(coming).getByRole("link", { name: "2026 RTP update" })).toHaveAttribute("href", "/rtp/c1");
  });

  it("names a source that could not be read instead of showing a clear list", async () => {
    const failed = myWorkResult([]);
    failed.reads.check("project deliverables", { error: { message: "permission denied" } });
    loadMyWorkMock.mockResolvedValueOnce(myWorkResult([])).mockResolvedValueOnce(failed);
    await renderPage();

    const coming = screen.getByRole("region", { name: "Dates and deadlines" });
    expect(coming).toHaveTextContent("Could not check project deliverables");
    expect(coming).not.toHaveTextContent("Nothing is due");
  });

  it.each(["overdue", "upcoming"])("names unavailable %s sources without claiming that nothing is due", async window => {
    const partial = myWorkResult([]);
    partial.perSource.deliverables = { count: 0, failed: false, pending: true };
    loadMyWorkMock.mockResolvedValueOnce(window === "overdue" ? partial : myWorkResult([]))
      .mockResolvedValueOnce(window === "upcoming" ? partial : myWorkResult([]));
    await renderPage();
    const coming = screen.getByRole("region", { name: "Dates and deadlines" });
    expect(coming).toHaveTextContent(/This installation does not yet include project deliverables/i);
    expect(coming).not.toHaveTextContent(/Nothing is due|Could not check/);
    expect(screen.getByText(/Monthly totals are unavailable/)).toBeVisible();
  });

  it("discloses an unavailable workspace calendar alongside a separate failed read", async () => {
    loadWorkspaceDatesMock.mockResolvedValueOnce({
      items: [], missed: [], failed: ["comment periods"], pending: ["RTP adoption targets"], capped: [],
    });
    await renderPage();
    const coming = screen.getByRole("region", { name: "Dates and deadlines" });
    expect(coming).toHaveTextContent(/Could not check comment periods/);
    expect(coming).toHaveTextContent(/This installation does not yet include RTP adoption targets/);
    expect(coming).not.toHaveTextContent("Nothing is due");
  });

  it("says so when a source returned its full cap", async () => {
    const capped = myWorkResult([]);
    capped.limitPerSource = 10;
    capped.rowsRead = { deliverables: 10 };
    loadMyWorkMock.mockResolvedValueOnce(myWorkResult([])).mockResolvedValueOnce(capped);
    await renderPage();

    expect(screen.getByRole("region", { name: "Dates and deadlines" })).toHaveTextContent(
      "More deliverables may be due than are shown here. Check My Work for additional items."
    );
    expect(screen.getByRole("region", { name: "Dates and deadlines" })).not.toHaveTextContent("Nothing is due");
  });

  it("discloses an overdue read failure even when the upcoming read succeeds", async () => {
    const failed = myWorkResult([]);
    failed.reads.check("project deliverables", { error: { message: "private failure" } });
    loadMyWorkMock.mockResolvedValueOnce(failed).mockResolvedValueOnce(myWorkResult([]));
    await renderPage();
    const coming = screen.getByRole("region", { name: "Dates and deadlines" });
    expect(coming).toHaveTextContent("Could not check project deliverables");
    expect(coming).not.toHaveTextContent("Nothing is due");
    expect(coming).not.toHaveTextContent("private failure");
  });

  it("does not let an undated read failure block a complete calendar", async () => {
    const failed = myWorkResult([]);
    failed.reads.check("model runs", { error: { message: "private failure" } });
    loadMyWorkMock.mockResolvedValueOnce(failed).mockResolvedValueOnce(myWorkResult([]));
    await renderPage();
    const coming = screen.getByRole("region", { name: "Dates and deadlines" });
    expect(coming).toHaveTextContent("Nothing is due");
    expect(coming).not.toHaveTextContent("Could not check");
  });

  it("does not clear the calendar when only the overdue read reaches its cap", async () => {
    const capped = myWorkResult([]);
    capped.rowsRead = { deliverables: 20 };
    loadMyWorkMock.mockResolvedValueOnce(capped).mockResolvedValueOnce(myWorkResult([]));
    await renderPage();
    const coming = screen.getByRole("region", { name: "Dates and deadlines" });
    expect(coming).toHaveTextContent("More deliverables may be due");
    expect(coming).not.toHaveTextContent("Nothing is due");
  });

  it("shows a figure as not available when its read failed, never as zero", async () => {
    await renderPage();

    // The default summary carries no module observations, so the comment
    // count was never measured.
    const comments = screen.getByText("Comments to review").closest("a");
    expect(comments).toHaveTextContent("Not available");
    expect(comments).not.toHaveTextContent(/\b0\b/);
  });

  it("no longer renders the developer changelog, quick actions or the command board", async () => {
    await renderPage();

    for (const line of RETIRED_BASELINE_CHANGELOG_LINES) {
      expect(screen.queryByText(line)).not.toBeInTheDocument();
    }
    expect(screen.queryByText("Baseline")).not.toBeInTheDocument();
    expect(screen.queryByText("Quick actions")).not.toBeInTheDocument();
    expect(screen.queryByText("Workflow spine")).not.toBeInTheDocument();
    expect(screen.queryByText("What is worth your attention today")).not.toBeInTheDocument();
  });

  /**
   * First run: a workspace with exactly two rows — one `workspaces` row and one
   * `workspace_members` row — which is what sign-up leaves behind. Everything
   * the dashboard says in this state has to be true of it.
   */
  describe("first run", () => {
    const SET_HOME_GEOGRAPHY_ROW = {
      home_geography_source: "tigerweb",
      home_geography_kind: "county",
      home_geography_ref: "00000",
      home_geography_label: "Example County, Example State",
      home_country_code: "US",
    };

    async function renderFirstRun(options?: { role?: string; homeGeographyRow?: unknown }) {
      loadWorkspaceOperationsSummaryForWorkspaceMock.mockResolvedValueOnce(emptyWorkspaceSummary());

      if (options?.role) {
        loadCurrentWorkspaceMembershipMock.mockResolvedValueOnce({
          membership: { workspace_id: "workspace-1", role: options.role },
          workspace: {
            id: "workspace-1",
            name: "OpenPlan QA",
            created_at: "2026-04-01T18:00:00.000Z",
          },
        });
      }

      if (options?.homeGeographyRow !== undefined) {
        homeGeographyRowMock.mockReturnValueOnce({ data: options.homeGeographyRow, error: null });
      }

      await renderPage();
    }

    it("shows the geography step and links to workspace setup when no place is set", async () => {
      await renderFirstRun();

      // The geography step is outstanding and says so. (Emphasis sits on the
      // AI-key step, which is also outstanding and comes first.)
      expect(screen.getByText("Workspace geography")).toBeInTheDocument();
      expect(screen.getByText("Start here")).toBeInTheDocument();
      expect(
        screen.getByText(/Not set\. Choose it in Workspace setup & health\./)
      ).toBeInTheDocument();
      expect(
        screen.getByText(/Maps, jurisdiction rules, equity data, and study-area defaults across OpenPlan all read this one setting/)
      ).toBeInTheDocument();

      expect(screen.getByRole("link", { name: "Open workspace geography" })).toHaveAttribute(
        "href",
        "/workspace#workspace-geography",
      );
    });

    it("reads only the home-geography identity columns, never the stored boundary polygon", async () => {
      await renderFirstRun();

      expect(workspacesSelectMock).toHaveBeenCalled();
      // Two reads of the row: the calendar's two columns, and the geography's.
      const reads = workspacesSelectMock.mock.calls.map((call) => call[0] ?? "");
      const columns = reads.find((read) => read.includes("home_geography_source")) ?? "";
      expect(columns).toContain("home_geography_label");
      // The polygon can be megabytes and nothing on this page draws it.
      for (const read of reads) expect(read).not.toContain("home_geometry_geojson");
    });

    it("marks the geography step done with the resolved label", async () => {
      hasAnthropicAccessMock.mockReturnValue(true);
      await renderFirstRun({ homeGeographyRow: SET_HOME_GEOGRAPHY_ROW });

      // AI key and geography are both done. A first-run workspace has no
      // project, so that step still carries the one emphasis.
      expect(screen.getAllByText("Done")).toHaveLength(2);
      expect(screen.getByText("Set to Example County, Example State.")).toBeInTheDocument();
      expect(screen.getAllByText("Start here")).toHaveLength(1);
      expect(screen.getByText("First project").closest("li")!.textContent).toContain("Start here");

    });

    it("does not claim a geography is set when the row carries no resolvable source", async () => {
      // A stray label with no source is not a geography — the migration's
      // coherence CHECK says the same thing. It must read as unset.
      await renderFirstRun({
        homeGeographyRow: { home_geography_label: "Example County, Example State" },
      });

      expect(screen.getByText("Start here")).toBeInTheDocument();
      expect(screen.queryByText(/^Set to /)).not.toBeInTheDocument();
    });

    it("offers the AI key as an optional step and links to integration setup while no key resolves", async () => {
      await renderFirstRun();

      const step = screen.getByText("AI assistant").closest("li");
      expect(step).not.toBeNull();
      expect(step!.textContent).toContain("Optional");
      expect(step!.textContent).not.toContain("Start here");
      expect(step!.textContent).toMatch(/Without a key, the Planner Agent, .* are off\. Everything else works\./);

      expect(screen.getByRole("link", { name: "Open integration setup" })).toHaveAttribute(
        "href",
        "/workspace#workspace-integrations",
      );
    });

    it("marks the AI step done when a key resolves", async () => {
      hasAnthropicAccessMock.mockReturnValue(true);
      await renderFirstRun();

      const step = screen.getByText("AI assistant").closest("li");
      expect(step!.textContent).toContain("Done");
      expect(
        screen.getByText("On. An AI key is available to this workspace.")
      ).toBeInTheDocument();

    });

    it("starts with creating a project, counted from the workspace summary", async () => {
      await renderFirstRun();

      expect(screen.getByText("No projects yet.")).toBeInTheDocument();
      expect(screen.getByRole("link", { name: /Create a project/ })).toHaveAttribute("href", "/projects#create-project");
    });

    it("marks the project step done when the summary counts a project", async () => {
      // The default summary in this file counts one project.
      await renderPage();

      expect(screen.getByText("This workspace has projects.")).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: /Create a project/ })).not.toBeInTheDocument();
    });

    it("makes no project claim when the summary could not read projects", async () => {
      const summary = emptyWorkspaceSummary();
      loadWorkspaceOperationsSummaryForWorkspaceMock.mockResolvedValueOnce({
        ...summary,
        moduleObservations: {
          engagement: { campaigns: 0, moderationActionableItems: 0 },
          unreadable: [{ label: "projects", message: "permission denied for table projects" }],
        },
      });
      await renderPage();

      expect(screen.queryByText("No projects yet.")).not.toBeInTheDocument();
      expect(screen.getByText(/Could not check whether this workspace has projects/)).toBeInTheDocument();
    });

    it("points the screening step at Corridor Analysis and reports that no runs exist", async () => {
      await renderFirstRun();

      expect(screen.getByText("Corridor screening")).toBeInTheDocument();
      expect(screen.getByText("No analysis runs yet.")).toBeInTheDocument();
      expect(screen.getByRole("link", { name: /Open corridor analysis/ })).toHaveAttribute("href", "/explore");
    });

    it("offers the invite step to an owner only", async () => {
      await renderFirstRun();

      expect(screen.getByText("Team invitations")).toBeInTheDocument();
      expect(screen.getByRole("link", { name: /Open the team panel/ })).toHaveAttribute(
        "href",
        "/workspace#workspace-team"
      );
      // The page cannot read who else is in the workspace (workspace_members
      // RLS is own-row only), so the step must not carry a completion claim.
      expect(screen.getByText("Team invitations").closest("li")!.textContent).toContain("Optional");
    });

    it("hides the invite step from a plain member, who cannot invite anyone", async () => {
      await renderFirstRun({ role: "member" });

      expect(screen.getByText("Workspace geography")).toBeInTheDocument();
      expect(screen.queryByText("Team invitations")).not.toBeInTheDocument();
      expect(screen.queryByRole("link", { name: /Open the team panel/ })).not.toBeInTheDocument();
      // A member still sees the state and is told who can change it.
      expect(screen.getByText(/Not set\. A workspace owner or admin can set it\./)).toBeInTheDocument();
    });

    it("shows one path, not four: no goal cards, no quick actions, no changelog", async () => {
      await renderFirstRun();

      // The four navigation goal cards that only called router.push().
      expect(screen.queryByText("Model any place")).not.toBeInTheDocument();
      expect(screen.queryByText("Collect community input")).not.toBeInTheDocument();
      expect(screen.queryByText("Find & write grants")).not.toBeInTheDocument();
      expect(screen.queryByText("Build an RTP")).not.toBeInTheDocument();

      // The second ladder and the third entry-point set.
      expect(screen.queryByText("Workflow spine")).not.toBeInTheDocument();
      expect(screen.queryByText("Quick actions")).not.toBeInTheDocument();

      for (const line of RETIRED_BASELINE_CHANGELOG_LINES) {
        expect(screen.queryByText(line)).not.toBeInTheDocument();
      }
    });
  });
  /**
   * DATES ON THE WORKSPACE'S CALENDAR. Servers run in UTC, so a grant closing
   * at 8 p.m. Pacific on January 14 (03:00 UTC on the 15th) showed as the
   * 15th, and a run on New Year's Eve evening counted in next year. Each case
   * renders the page in more than one zone: one zone could pass by accident.
   */
  describe("on the workspace's calendar", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    function inZone(timeZone: string | null) {
      workspaceCalendarRowMock.mockReturnValue({ data: { time_zone: timeZone, home_country_code: null }, error: null });
    }

    async function renderInZone(timeZone: string | null) {
      cleanup();
      inZone(timeZone);
      await renderPage();
    }

    it("hands the workspace's zone to the workspace dates and the comment chart", async () => {
      for (const zone of ["America/Los_Angeles", "Asia/Tokyo"]) {
        loadWorkspaceDatesMock.mockClear();
        commentsChartCalls.length = 0;
        await renderInZone(zone);
        expect(loadWorkspaceDatesMock.mock.calls[0][5]).toMatchObject({ timeZone: zone, source: "workspace_setting" });
        expect(commentsChartCalls[0][2]).toBe(zone);
      }
      await renderInZone("UTC");
      expect(screen.queryByText(/no workspace time zone is set/)).toBeNull();
      await renderInZone(null);
      expect(screen.getByText(/Dates use UTC because no workspace time zone is set/)).toBeVisible();
      expect(loadWorkspaceDatesMock.mock.calls.at(-1)?.[5]).toMatchObject({ timeZone: "UTC", source: "utc_fallback" });
    });

    it("shows a grant decision due at 8 p.m. Pacific on the Pacific day in the project list", async () => {
      const dueOn = { current: "2099-01-15T03:00:00+00:00" };
      loadMyWorkMock.mockImplementation(async (_client: unknown, options: { datedOnly?: boolean }) =>
        myWorkResult(
          options.datedOnly
            ? [myWorkItem({ sourceId: "grant_decisions", block: "workspace_deadlines", id: "g1", dueOn: dueOn.current, title: "ATP decision" })]
            : []
        )
      );
      const projectDate = () => within(screen.getByRole("region", { name: "Projects" })).getByText(/^[A-Z][a-z]{2} \d+$/).textContent;

      await renderInZone("America/Los_Angeles");
      expect(projectDate()).toBe("Jan 14");
      await renderInZone("Pacific/Honolulu");
      expect(projectDate()).toBe("Jan 14");
      await renderInZone("Asia/Tokyo");
      expect(projectDate()).toBe("Jan 15");

      // 11:30 p.m. on November 1, after daylight time ends: standard time puts
      // it on the 1st, where a daylight offset would say the 2nd.
      dueOn.current = "2026-11-02T07:30:00+00:00";
      await renderInZone("America/Los_Angeles");
      expect(projectDate()).toBe("Nov 1");
    });

    it("keeps the next three calendar months on the workspace clock across New Year", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2027-01-01T06:00:00Z"));
      loadMyWorkMock.mockImplementation(async (_client: unknown, options: { datedOnly?: boolean }) =>
        myWorkResult(options.datedOnly
          ? ["2026-12-31", "2027-01-01", "2027-01-15", "2027-03-31"].map((dueOn) =>
              myWorkItem({ id: dueOn, dueOn, title: "Meeting " + dueOn }))
          : [])
      );
      const rows = () => within(screen.getByTestId("dashboard-insights")).getAllByRole("listitem")
        .map((row) => [
          within(row).getByText(/^\w+ \d{4}$/).textContent,
          within(row).getByText(/^\d+ due$/).textContent,
        ]);
      await renderInZone("Pacific/Honolulu");
      expect(rows()).toEqual([["Dec 2026", "1 due"], ["Jan 2027", "2 due"], ["Feb 2027", "0 due"]]);
      await renderInZone("Pacific/Guam");
      expect(rows()).toEqual([["Jan 2027", "2 due"], ["Feb 2027", "0 due"], ["Mar 2027", "1 due"]]);
    });

    it.each([
      ["America/Los_Angeles", "2026-12-31"],
      ["Pacific/Guam", "2027-01-01"],
    ])("bounds both reads and workspace dates on %s's day", async (zone, day) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2027-01-01T06:00:00Z"));
      await renderInZone(zone);
      const [backlog, upcoming] = loadMyWorkMock.mock.calls.map((call) => call[1]);
      expect(backlog).toMatchObject({ dueBefore: day, calendar: { timeZone: zone } });
      expect(upcoming).toMatchObject({ dueOnOrAfter: day, calendar: { timeZone: zone } });
      expect(loadWorkspaceDatesMock.mock.calls[0][2]).toBe(day);
    });

    it("keeps December 31 due today for LA in a Tokyo browser, in both rail and chart", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2027-01-01T06:00:00Z"));
      // Emulate the Tokyo browser's local calendar even when this worker runs in another zone.
      const localYear = vi.spyOn(Date.prototype, "getFullYear").mockReturnValue(2027);
      const localMonth = vi.spyOn(Date.prototype, "getMonth").mockReturnValue(0);
      const localDay = vi.spyOn(Date.prototype, "getDate").mockReturnValue(1);
      try {
        loadMyWorkMock.mockImplementation(async (_client: unknown, options: { datedOnly?: boolean }) =>
          myWorkResult([myWorkItem(options.datedOnly
            ? { id: "today", dueOn: "2026-12-31", title: "Year end packet" }
            : { id: "yesterday", dueOn: "2026-12-30", title: "Prior packet", isOverdue: true })])
        );
        await renderInZone("America/Los_Angeles");
        const coming = screen.getByRole("region", { name: "Dates and deadlines" });
        const todayRow = within(coming).getByRole("link", { name: "Year end packet" }).closest("li");
        const yesterdayRow = within(coming).getByRole("link", { name: "Prior packet" }).closest("li");
        expect(todayRow).toHaveTextContent("Today");
        expect(todayRow).not.toHaveAttribute("data-overdue");
        expect(yesterdayRow).toHaveTextContent("1 day overdue");
        expect(coming).toHaveTextContent("1 item overdue");
        const december = within(screen.getByTestId("dashboard-insights")).getByText("Dec 2026").closest("li");
        expect(december).toHaveTextContent("1 due");
      } finally {
        localYear.mockRestore();
        localMonth.mockRestore();
        localDay.mockRestore();
      }
    });

    it("lists yesterday's date as due, and as the project's next date, until the shared rule calls it overdue", async () => {
      // No workspace time zone: the 30th is over in UTC and not yet over everywhere.
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-31T06:00:00Z"));
      const show = async (isOverdue: boolean) => {
        cleanup();
        loadMyWorkMock.mockImplementation(async (_client: unknown, options: { datedOnly?: boolean }) =>
          myWorkResult([myWorkItem(options.datedOnly
            ? { id: "later", dueOn: "2027-01-09", title: "Later packet" }
            : { id: "yesterday", dueOn: "2026-12-30", title: "Prior packet", isOverdue })])
        );
        await renderInZone(null);
        const row = within(screen.getByRole("region", { name: "Dates and deadlines" })).getByRole("link", { name: "Prior packet" }).closest("li");
        const next = within(screen.getByRole("region", { name: "Projects" })).getByText(/^[A-Z][a-z]{2} \d+$/).textContent;
        return { overdue: row?.hasAttribute("data-overdue"), next };
      };
      expect(await show(false)).toEqual({ overdue: false, next: "Dec 30" });
      expect(await show(true)).toEqual({ overdue: true, next: "Jan 9" });
    });

    it("counts corridor runs in the workspace's year on New Year's Eve", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      // 10 p.m. Pacific on December 31, 2026; already 2027 in UTC and Tokyo.
      vi.setSystemTime(new Date("2027-01-01T06:00:00Z"));
      const run = (created_at: string) => ({ created_at, metrics: null, summary_text: null, report_generated_count: 0 });
      runsLimitMock.mockResolvedValue({
        // 9 p.m. Pacific on the 31st, and noon Pacific on the 31st.
        data: [run("2027-01-01T05:00:00+00:00"), run("2026-12-31T20:00:00+00:00")],
        error: null,
      });
      const runsFigure = (year: string) => screen.getByText(`Corridor runs in ${year}`).closest("a");

      await renderInZone("America/Los_Angeles");
      expect(runsFigure("2026")).toHaveTextContent(/2026\s*2\b/);
      await renderInZone("Asia/Tokyo");
      expect(runsFigure("2027")).toHaveTextContent(/2027\s*2\b/);
      await renderInZone(null);
      expect(runsFigure("2027")).toHaveTextContent(/2027\s*1\b/);
    });
  });

  it("starts the reads that need no workspace day before the calendar answers", async () => {
    const calendarRow = workspaceCalendarRowMock();
    let answer = (_value: typeof calendarRow) => {};
    workspaceCalendarRowMock.mockReturnValueOnce(
      new Promise((resolve) => { answer = resolve; }) as unknown as typeof calendarRow
    );

    const page = DashboardPage({});
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(loadWorkspaceOperationsSummaryForWorkspaceMock).toHaveBeenCalledTimes(1);
    expect(runsLimitMock).toHaveBeenCalled();
    expect(hasAnthropicAccessMock).toHaveBeenCalledTimes(1);

    answer(calendarRow);
    await expect(page).resolves.toBeTruthy();
  });
});
