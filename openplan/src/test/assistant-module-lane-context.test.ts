import { invoicePageFailures } from "./helpers/invoice-page-failures";
import { invalidHistories, deposit as settlement } from "./helpers/request-receipt-rows";
import { describe, expect, it, vi } from "vitest";
import { loadWorkspaceCalendar, verifiedCalendar, type WorkspaceCalendarReader } from "@/lib/time/workspace-calendar";

vi.mock("@/lib/operations/workspace-summary", () => ({
  loadWorkspaceOperationsSummaryForWorkspace: async (client: WorkspaceCalendarReader, workspaceId: string) => ({
    calendar: verifiedCalendar(await loadWorkspaceCalendar(client, workspaceId)),
    posture: "under control",
    headline: "Nothing urgent.",
    nextCommand: null,
    nextActions: [],
    commandQueue: [],
    fullCommandQueue: [],
    counts: {
      queueDepth: 0,
      reportRefreshRecommended: 0,
      reportNoPacket: 0,
      rtpFundingReviewPackets: 0,
      projectFundingNeedAnchorProjects: 0,
      projectFundingSourcingProjects: 0,
      projectFundingDecisionProjects: 0,
      projectFundingAwardRecordProjects: 0,
      projectFundingReimbursementStartProjects: 0,
      projectFundingReimbursementActiveProjects: 0,
      projectFundingGapProjects: 0,
    },
  }),
}));

import {
  loadAssistantContext,
  MODULE_LANE_AERIAL_JOB_COLUMNS,
  MODULE_LANE_AERIAL_MISSION_COLUMNS,
  MODULE_LANE_AERIAL_PACKAGE_COLUMNS,
  MODULE_LANE_CLIENT_INVOICE_COLUMNS,
  MODULE_LANE_CONNECTOR_COLUMNS,
  MODULE_LANE_CRASH_INGEST_COLUMNS,
  MODULE_LANE_DATASET_COLUMNS,
  MODULE_LANE_ENGAGEMENT_CAMPAIGN_COLUMNS,
  MODULE_LANE_FUNDING_AWARD_COLUMNS,
  MODULE_LANE_FUNDING_OPPORTUNITY_COLUMNS,
  MODULE_LANE_KB_DOCUMENT_COLUMNS,
  MODULE_LANE_REFRESH_JOB_COLUMNS,
  MODULE_LANE_REIMBURSEMENT_INVOICE_COLUMNS,
  type AssistantModuleLaneKind,
  type WorkspaceAssistantContext,
} from "@/lib/assistant/context";
import { buildAssistantChatContextLines, buildAssistantChatSystemPrompt } from "@/lib/assistant/chat-context";
import { buildAssistantResponse } from "@/lib/assistant/respond";
import { countFundingDecisions, describeFundingDeadlines } from "@/lib/operations/funding-decision-status";
import { isOpportunityClosingSoon } from "@/lib/grants/page-helpers";
import { buildProjectFundingSnapshot } from "@/lib/projects/funding";
import { buildAssistantChatTools, createChatToolBudget } from "@/lib/assistant/chat-tools";

/* ────────────────────────────────────────────────────────────────────────────
 * Recording fake — RLS-shaped assertions need the FILTERS, not just the data.
 * Every query records its table, its select string, and every eq/in filter, so
 * a loader that dropped `.eq("workspace_id", …)` or swapped its projection
 * fails here rather than rendering a stranger's workspace with green tests.
 * ──────────────────────────────────────────────────────────────────────────── */

type RecordedQuery = {
  table: string;
  select: string | null;
  head: boolean;
  count: string | undefined;
  filters: Array<[string, unknown]>;
  limitValue: number | null;
  range?: [from: number, to: number];
};

type QueryResult = { data?: unknown; error?: { message: string } | null; count?: number | null };

type Responder = QueryResult | QueryResult[] | ((query: RecordedQuery) => QueryResult);

function createRecordingSupabase(params: { workspaceId: string; responses?: Record<string, Responder>; maxRows?: number }) {
  const queries: RecordedQuery[] = [];
  const responses = params.responses ?? {};
  const consumed = new Map<string, number>();

  /** Serves one page the way PostgREST does: the asked range, never more than the row cap. */
  const resolve = (query: RecordedQuery): QueryResult => {
    const result = answer(query);
    if (!Array.isArray(result.data)) return result;
    const [from, to] = query.range ?? [0, Number.POSITIVE_INFINITY];
    return { ...result, data: result.data.slice(from, Math.min(to + 1, from + (params.maxRows ?? 1000))) };
  };

  const answer = (query: RecordedQuery): QueryResult => {
    if (query.table === "workspace_members") {
      return {
        data: {
          workspace_id: params.workspaceId,
          role: "owner",
          workspaces: { id: params.workspaceId, name: "Module Lane QA" },
        },
        error: null,
      };
    }
    const responder = responses[query.table];
    if (!responder) return { data: [], error: null, count: 0 };
    if (typeof responder === "function") return responder(query);
    if (Array.isArray(responder)) {
      const index = consumed.get(query.table) ?? 0;
      consumed.set(query.table, index + 1);
      return responder[Math.min(index, responder.length - 1)] ?? { data: [], error: null, count: 0 };
    }
    return responder;
  };

  return {
    queries,
    from(table: string) {
      const query: RecordedQuery = { table, select: null, head: false, count: undefined, filters: [], limitValue: null };
      queries.push(query);
      const chain: Record<string, unknown> = {};
      const self = () => chain;
      chain.select = (columns: string, options?: { head?: boolean; count?: string }) => {
        query.select = columns;
        query.head = Boolean(options?.head);
        query.count = options?.count;
        return chain;
      };
      chain.eq = (column: string, value: unknown) => {
        query.filters.push([column, value]);
        return chain;
      };
      chain.in = (column: string, values: unknown) => {
        query.filters.push([column, values]);
        return chain;
      };
      chain.not = self;
      chain.neq = self;
      chain.order = self;
      chain.limit = (count: number) => {
        query.limitValue = count;
        return chain;
      };
      chain.range = (from: number, to: number) => {
        query.range = [from, to];
        return chain;
      };
      chain.maybeSingle = () => Promise.resolve(resolve(query));
      chain.then = (
        onFulfilled: (value: QueryResult) => unknown,
        onRejected?: (reason: unknown) => unknown
      ) => Promise.resolve(resolve(query)).then(onFulfilled, onRejected);
      return chain;
    },
  };
}

function laneTarget(kind: AssistantModuleLaneKind, workspaceId: string) {
  return { kind, id: null, workspaceId, runId: null, baselineRunId: null };
}

async function loadLane(
  kind: AssistantModuleLaneKind,
  supabase: ReturnType<typeof createRecordingSupabase>,
  workspaceId: string
): Promise<WorkspaceAssistantContext> {
  const context = (await loadAssistantContext(
    supabase as never,
    "user-1",
    laneTarget(kind, workspaceId)
  )) as WorkspaceAssistantContext | null;
  expect(context).not.toBeNull();
  return context as WorkspaceAssistantContext;
}

function findQuery(supabase: ReturnType<typeof createRecordingSupabase>, table: string): RecordedQuery {
  const query = supabase.queries.find((entry) => entry.table === table);
  expect(query, `expected a query against ${table}`).toBeDefined();
  return query as RecordedQuery;
}

const iso = (daysFromNow: number) => new Date(Date.now() + daysFromNow * 86400000).toISOString();

/* ────────────────────────────────────────────────────────────────────────────
 * Per-lane happy paths: kind override, discriminant, projections, scoping.
 * ──────────────────────────────────────────────────────────────────────────── */

describe("module lane loaders", () => {
  it("grants: counts decision states, deadlines, and awards from workspace-scoped reads", async () => {
    const supabase = createRecordingSupabase({
      workspaceId: "ws-grants-1",
      responses: {
        funding_opportunities: {
          count: 3,
          data: [
            // decision_state is NOT NULL DEFAULT 'monitor' (migration
            // 20260410000042) — a null decision_state is a row the schema
            // cannot produce, and fixtures here must stay representable.
            { id: "opp-1", title: "Closing soon", opportunity_status: "open", has_source_backed_issuance: false, decision_state: "monitor", closes_at: iso(5), decision_due_at: null, updated_at: iso(-1) },
            { id: "opp-2", title: "Pursued", opportunity_status: "open", has_source_backed_issuance: false, decision_state: "pursue", closes_at: iso(90), decision_due_at: null, updated_at: iso(-2) },
            { id: "opp-3", title: "Overdue decision", opportunity_status: "open", has_source_backed_issuance: false, decision_state: "monitor", closes_at: iso(60), decision_due_at: iso(-3), updated_at: iso(-3) },
          ],
          error: null,
        },
        funding_awards: {
          data: [
            { id: "award-1", title: "Award", awarded_amount: 250000, match_amount: 0, spending_status: "active", risk_flag: "none", updated_at: iso(-1) },
            { id: "award-2", title: "Watched", awarded_amount: 100000, match_amount: 0, spending_status: "not_started", risk_flag: "watch", updated_at: iso(-2) },
          ],
          error: null,
        },
      },
    });

    const context = await loadLane("grants", supabase, "ws-grants-1");
    expect(context.kind).toBe("grants");
    expect(context.moduleLane?.module).toBe("grants");
    if (context.moduleLane?.module !== "grants") throw new Error("wrong lane");
    expect(context.moduleLane.opportunities).toEqual(
      expect.objectContaining({ total: 3, awaitingDecision: 1, monitor: 2, pursue: 1, closingSoon: 1, overdueDecision: 1 })
    );
    expect(context.moduleLane.opportunities?.lead).toMatchObject({ id: "opp-3", deadlineKind: "decision" });
    expect(context.moduleLane.awards).toEqual(
      expect.objectContaining({ total: 2, awarded: [{ amount: 350000, currency: "USD" }], leftOut: [], activeSpending: 1, riskFlagged: 1 })
    );

    const opportunityQuery = findQuery(supabase, "funding_opportunities");
    expect(opportunityQuery.select).toBe(MODULE_LANE_FUNDING_OPPORTUNITY_COLUMNS);
    expect(opportunityQuery.select?.split(", ")).toEqual([
      "id", "title", "opportunity_status", "decision_state", "closes_at", "decision_due_at", "updated_at", "has_source_backed_issuance", "funding_awards(id)",
    ]);
    expect(opportunityQuery.filters).toContainEqual(["workspace_id", "ws-grants-1"]);
    const awardQuery = findQuery(supabase, "funding_awards");
    expect(awardQuery.select).toBe(MODULE_LANE_FUNDING_AWARD_COLUMNS);
    expect(awardQuery.select).toContain("spending_status, closure_basis, closure_released_amount");
    expect(awardQuery.filters).toContainEqual(["workspace_id", "ws-grants-1"]);
    expect(context.unreadable ?? []).toEqual([]);
  });

  it("grants: a call with an award is not counted as watched or pursued, as the Grants page counts it", async () => {
    const call = (id: string, decision_state: string, extra = {}) => ({
      id, title: id, opportunity_status: "open", has_source_backed_issuance: false, decision_state,
      closes_at: iso(40), decision_due_at: null, updated_at: iso(-1), funding_awards: [], ...extra,
    });
    const rows = [
      call("watched", "monitor"),
      call("watched-won", "monitor", { funding_awards: [{ id: "award-1" }] }),
      call("pursued", "pursue"),
      call("pursued-won", "pursue", { funding_awards: [{ id: "award-2" }] }),
      call("pursued-archived", "pursue", { opportunity_status: "archived" }),
      call("skipped", "skip"),
    ];
    const context = await loadLane("grants", createRecordingSupabase({
      workspaceId: "ws-grants-counts",
      responses: { funding_opportunities: { data: rows, count: rows.length, error: null } },
    }), "ws-grants-counts");
    if (context.moduleLane?.module !== "grants") throw new Error("wrong lane");
    expect(context.moduleLane.opportunities).toMatchObject({ total: 6, monitor: 1, pursue: 1, skip: 1 });
    // The page marks the won calls itself and must reach the same counts.
    expect(countFundingDecisions(rows.map(({ funding_awards, ...row }) => ({ ...row, awardRecorded: funding_awards.length > 0 }))))
      .toEqual({ monitor: 1, pursue: 1, skip: 1 });
  });

  it.each([["America/Los_Angeles", 0], ["Pacific/Honolulu", 1]] as const)(
    "uses the workspace day in the Grants Agent response in %s", async (timeZone, closingSoon) => {
      vi.useFakeTimers({ toFake: ["Date"] }).setSystemTime(new Date("2027-01-05T09:00:00Z"));
      try {
        const supabase = createRecordingSupabase({ workspaceId: "ws-day", responses: {
          workspaces: { data: { time_zone: timeZone, home_country_code: "US" }, error: null },
          funding_opportunities: { data: [{ id: "call", title: "River bridge", opportunity_status: "open",
            decision_state: "pursue", has_source_backed_issuance: false, closes_at: "2027-01-04T23:59:59Z",
            decision_due_at: null }], count: 1, error: null },
        } });
        const context = await loadLane("grants", supabase, "ws-day");
        if (context.moduleLane?.module !== "grants") throw new Error("wrong lane");
        expect(supabase.queries).toContainEqual(expect.objectContaining({
          table: "workspaces", select: "time_zone, home_country_code", filters: [["id", "ws-day"]],
        }));
        const reply = buildAssistantResponse(context, "grants-decision-queue");
        expect(reply.summary).toContain(closingSoon ? "River bridge: closes" : "No upcoming deadline");
        expect(context.moduleLane.opportunities?.closingSoon).toBe(closingSoon);
        expect(context.moduleLane.opportunities?.lead?.id).toBe(closingSoon ? "call" : undefined);
      } finally {
        vi.useRealTimers();
      }
    }
  );

  it("grants: the lane and the workspace summary agree on overdue and closing-soon counts for the same rows", async () => {
    /**
     * THE DIVERGENCE THIS GUARDS: the lane once keyed "undecided"/"overdue"
     * on `!decision_state` — a row the schema cannot produce, the column is
     * TEXT NOT NULL DEFAULT 'monitor' — and used a 30-day closing window
     * while the workspace summary used 'monitor' and 14 days. Both surfaces
     * now import the same predicate (funding-decision-status.ts); this test
     * drives BOTH from one fixture so they can never disagree again.
     * opp-2 closes in 20 days ON PURPOSE: inside the old 30-day window,
     * outside the shared 14-day one, so a drifted horizon fails here.
     */
    const sharedRows = [
      { id: "opp-1", title: "Closing inside the window", opportunity_status: "open", has_source_backed_issuance: false, decision_state: "monitor", closes_at: iso(5), decision_due_at: null, program_id: null, updated_at: iso(-1) },
      { id: "opp-2", title: "Closing outside the window", opportunity_status: "open", has_source_backed_issuance: false, decision_state: "pursue", closes_at: iso(20), decision_due_at: null, program_id: null, updated_at: iso(-2) },
      { id: "opp-3", title: "Overdue monitored decision", opportunity_status: "open", has_source_backed_issuance: false, decision_state: "monitor", closes_at: iso(60), decision_due_at: iso(-3), program_id: null, updated_at: iso(-3) },
      { id: "opp-4", title: "Archived skip", opportunity_status: "archived", has_source_backed_issuance: false, decision_state: "skip", closes_at: iso(2), decision_due_at: iso(-30), program_id: null, updated_at: iso(-4) },
      // Closed eleven days ago with the status never updated: not closing soon
      // on either surface (a live agent test on 2026-10-11 caught both
      // counting it). Keep the saved status without prompting a decision.
      { id: "opp-5", title: "Close date passed, status still open", opportunity_status: "open", has_source_backed_issuance: false, decision_state: "monitor", closes_at: iso(-11), decision_due_at: null, program_id: null, updated_at: iso(-5) },
      { id: "opp-6", title: "Issued", opportunity_status: "open", has_source_backed_issuance: true, decision_state: "monitor", closes_at: iso(1), decision_due_at: iso(-8), program_id: null, updated_at: iso(-1) },
      { id: "opp-7", title: "Skipped", opportunity_status: "open", has_source_backed_issuance: false, decision_state: "skip", closes_at: iso(1), decision_due_at: null, program_id: null, updated_at: iso(-1) },
      { id: "opp-8", title: "Lapsed", opportunity_status: "open", has_source_backed_issuance: false, decision_state: "monitor", closes_at: iso(-1), decision_due_at: iso(-4), program_id: null, updated_at: iso(-1) },
      // An upcoming call closes like an open one. Grants counted it and the
      // workspace count did not, because one rule asked for an open status.
      { id: "opp-9", title: "Upcoming, closing in a week", opportunity_status: "upcoming", has_source_backed_issuance: false, decision_state: "monitor", closes_at: iso(7), decision_due_at: null, program_id: null, updated_at: iso(-1) },
      // Our own decision date is not the funder's closing date. The workspace
      // count read it as one when no closing date was recorded.
      { id: "opp-10", title: "Decision date only", opportunity_status: "open", has_source_backed_issuance: false, decision_state: "monitor", closes_at: null, decision_due_at: iso(9), program_id: null, updated_at: iso(-1) },
      // Closed to applicants, with the funder's answer due. The lane and the
      // Grants badge counted it and the workspace summary did not.
      { id: "opp-11", title: "With the funder", opportunity_status: "closed", has_source_backed_issuance: false, decision_state: "under_review", closes_at: iso(-20), decision_due_at: iso(13), program_id: null, updated_at: iso(-1) },
    ];

    const supabase = createRecordingSupabase({
      workspaceId: "ws-grants-agree",
      responses: { funding_opportunities: { data: sharedRows, count: 11, error: null } },
    });
    const context = await loadLane("grants", supabase, "ws-grants-agree");
    if (context.moduleLane?.module !== "grants") throw new Error("wrong lane");
    const lane = context.moduleLane.opportunities;
    expect(lane).not.toBeNull();

    // The REAL summary builder — vi.importActual bypasses this file's module mock.
    const { buildWorkspaceOperationsSummaryFromSourceRows } = await vi.importActual<
      typeof import("@/lib/operations/workspace-summary")
    >("@/lib/operations/workspace-summary");
    const summary = buildWorkspaceOperationsSummaryFromSourceRows({
      projects: [],
      plans: [],
      programs: [],
      reports: [],
      fundingOpportunities: sharedRows,
    });

    const firstGrant = summary.fullCommandQueue.find((row) => row.moduleKey === "grants");
    expect(lane?.lead?.id).toBe(firstGrant?.targetOpportunityId);
    expect(lane?.overdueDecision).toBe(summary.counts.overdueDecisionFundingOpportunities);
    expect(lane?.closingSoon).toBe(summary.counts.closingSoonFundingOpportunities);
    // And both surfaces see the real pressure — agreement on zero proves nothing.
    // opp-3, and opp-8, whose card still says its decision is overdue.
    expect(lane?.overdueDecision).toBe(2);
    expect(lane?.closingSoon).toBe(2);
    expect(lane?.decisionSoon).toBe(2);
    expect(summary.fullCommandQueue.find((row) => row.key === "funding-windows-closing")?.detail).toContain(
      describeFundingDeadlines({ closingSoon: lane!.closingSoon, decisionSoon: lane!.decisionSoon, overdueDecision: 0 })
    );
    // Grants and a project's funding snapshot count the same two calls.
    expect(sharedRows.filter((row) => isOpportunityClosingSoon(row as never)).map((row) => row.id)).toEqual(["opp-1", "opp-9"]);
    expect(
      buildProjectFundingSnapshot({ profile: null, awards: [], opportunities: sharedRows as never, invoices: [] })
        .closingSoonOpportunityCount
    ).toBe(2);
    expect(lane?.awaitingDecision).toBe(3);
    // The issued call and the archived one are on record, and no longer watched or skipped.
    expect(lane).toMatchObject({ total: 11, monitor: 6, pursue: 1, skip: 1, lead: { id: "opp-3", deadlineKind: "decision" } });
    expect(summary.fullCommandQueue.find((row) => row.key === "funding-windows-closing")?.targetOpportunityId).toBe("opp-1");
    expect(summary.fullCommandQueue.find((row) => row.key === "resolve-overdue-funding-decisions")?.targetOpportunityId).toBe("opp-3");
  });

  it.each([
    {
      reason: "an upcoming call that closes before an open one",
      first: { opportunity_status: "upcoming", closes_at: iso(2), decision_due_at: null },
      kind: "close",
    },
    {
      reason: "a decision due before another call closes",
      first: { opportunity_status: "open", closes_at: iso(60), decision_due_at: iso(1) },
      kind: "decision",
    },
    {
      reason: "a funder's answer due before another call closes",
      first: { opportunity_status: "closed", decision_state: "under_review", closes_at: iso(-20), decision_due_at: iso(1) },
      kind: "decision",
    },
  ])("grants: the lane and the workspace summary both lead with $reason", async ({ first, kind }) => {
    const row = { has_source_backed_issuance: false, decision_state: "monitor", program_id: null, updated_at: iso(-1) };
    // The later call comes first in the list, so list order cannot pick the lead.
    const rows = [
      { ...row, id: "later", title: "Closes in twelve days", opportunity_status: "open", closes_at: iso(12), decision_due_at: null },
      { ...row, id: "first", title: "Nearest deadline", ...first },
    ];
    const supabase = createRecordingSupabase({
      workspaceId: "ws-grants-lead",
      responses: { funding_opportunities: { data: rows, count: 2, error: null } },
    });
    const context = await loadLane("grants", supabase, "ws-grants-lead");
    if (context.moduleLane?.module !== "grants") throw new Error("wrong lane");
    expect(context.moduleLane.opportunities?.lead).toMatchObject({ id: "first", deadlineKind: kind });

    const { buildWorkspaceOperationsSummaryFromSourceRows } = await vi.importActual<
      typeof import("@/lib/operations/workspace-summary")
    >("@/lib/operations/workspace-summary");
    const summary = buildWorkspaceOperationsSummaryFromSourceRows({
      projects: [], plans: [], programs: [], reports: [], fundingOpportunities: rows,
    });
    const item = summary.fullCommandQueue.find((entry) => entry.key === "funding-windows-closing");
    expect(item?.targetOpportunityId).toBe("first");
    expect(item?.detail).toContain("Start with Nearest deadline.");
  });

  it.each([
    { reason: "missing issuance", issued: undefined },
    { reason: "malformed issuance", issued: "false" },
  ])("grants: withholds decisions for $reason and retains award counts", async ({ issued }) => {
    const supabase = createRecordingSupabase({
      workspaceId: "ws-grants-partial",
      responses: {
        funding_opportunities: { error: null, data: [{
          id: "opp", title: "Call", opportunity_status: "open", decision_state: "monitor",
          has_source_backed_issuance: issued, closes_at: iso(2), decision_due_at: iso(-2), updated_at: iso(-1),
        }] },
        funding_awards: { data: [{ id: "award", title: "Saved", awarded_amount: 500, match_amount: 0, spending_status: "active" }], error: null },
      },
    });
    const context = await loadLane("grants", supabase, "ws-grants-partial");
    if (context.moduleLane?.module !== "grants") throw new Error("wrong lane");
    expect(context.moduleLane.opportunities).toBeNull();
    expect(context.moduleLane.awards).toMatchObject({ total: 1, awarded: [{ amount: 500, currency: "USD" }] });
    expect(context.unreadable?.map((entry) => entry.label)).toContain("funding opportunities");
  });

  const manyOf = (total: number, row: (index: number) => Record<string, unknown>): Array<Record<string, unknown>> =>
    Array.from({ length: total }, (_, index) => ({ id: `row-${String(index).padStart(5, "0")}`, ...row(index) }));
  const award = () => ({ title: "Award", awarded_amount: 1000 as number | null, match_amount: 0, spending_status: "active", risk_flag: "none" });
  const opportunity = () => ({
    title: "Call", opportunity_status: "open", has_source_backed_issuance: false, decision_state: "monitor",
    closes_at: null, decision_due_at: null, updated_at: iso(-1),
  });

  it("grants: counts and adds up every record when the database caps each response at 200", async () => {
    const supabase = createRecordingSupabase({
      workspaceId: "ws-many",
      maxRows: 200,
      responses: {
        funding_awards: { data: manyOf(250, award), error: null },
        funding_opportunities: { data: manyOf(250, opportunity), error: null },
      },
    });
    const context = await loadLane("grants", supabase, "ws-many");
    if (context.moduleLane?.module !== "grants") throw new Error("wrong lane");
    expect(context.moduleLane.awards).toMatchObject({ total: 250, awarded: [{ amount: 250000, currency: "USD" }], activeSpending: 250 });
    expect(context.moduleLane.opportunities).toMatchObject({ total: 250, awaitingDecision: 250 });
    expect(context.unreadable ?? []).toEqual([]);
  });

  it("names the net commitment in the Grants answer and prompt", async () => {
    const rows = [{ ...award(), awarded_amount: 100, spending_status: "fully_spent",
      closure_basis: "reconciled_with_balance", closure_released_amount: 40 }];
    const supabase = createRecordingSupabase({ workspaceId: "ws-release", responses: { funding_awards: { data: rows, error: null } } });
    const context = await loadLane("grants", supabase, "ws-release");
    for (const text of [JSON.stringify(buildAssistantResponse(context, "grants-awards")), buildAssistantChatContextLines(context).join(" ")]) {
      expect(text).toContain("$60.00 committed ($40.00 released at closeout)");
    }
  });

  it("grants: the answer and the prompt leave out a rescinded award and keep currencies apart", async () => {
    const terms = (state: string) => ({ current_handoff_revision_id: "rev", latest_handoff_revision_id: "rev", current_terms: { state } });
    const rows = [
      { ...award(), id: "a", awarded_amount: 40000 },
      { ...award(), id: "b", awarded_amount: 700, currency_code: "CAD", ...terms("issued") },
      { ...award(), id: "c", awarded_amount: 250000, currency_code: "USD", ...terms("rescinded") },
    ];
    const supabase = createRecordingSupabase({ workspaceId: "ws-mixed", responses: { funding_awards: { data: rows, error: null } } });
    const context = await loadLane("grants", supabase, "ws-mixed");
    if (context.moduleLane?.module !== "grants") throw new Error("wrong lane");
    // The rescinded award is still marked active on its row, and none of it is being spent.
    expect(context.moduleLane.awards).toMatchObject({ total: 3, activeSpending: 2 });
    const reply = JSON.stringify(buildAssistantResponse(context, "grants-awards"));
    expect(reply).toContain("2 awards worth CA$700.00 and $40,000.00. 1 award left out: rescinded by the funder.");
    const prompt = buildAssistantChatContextLines(context).join("\n");
    expect(prompt).toContain("Funding awards: 3 recorded (CA$700.00 and $40,000.00 awarded; 1 award left out: rescinded by the funder.) · 2 actively spending");
    expect(reply + prompt).not.toMatch(/290,|250,000/);
  });

  it("grants: names an award with no readable amount as left out of the total", async () => {
    const rows = manyOf(3, award);
    rows[1].awarded_amount = null;
    const supabase = createRecordingSupabase({
      workspaceId: "ws-unpriced",
      responses: { funding_awards: { data: rows, error: null } },
    });
    const context = await loadLane("grants", supabase, "ws-unpriced");
    if (context.moduleLane?.module !== "grants") throw new Error("wrong lane");
    expect(context.moduleLane.awards).toMatchObject({ total: 3, awarded: [{ amount: 2000, currency: "USD" }], leftOut: [{ reason: "amount missing or not valid", count: 1 }] });
  });

  it.each([
    { kind: "grants", table: "funding_awards", field: "awards", row: award },
    { kind: "grants", table: "funding_opportunities", field: "opportunities", row: opportunity },
    { kind: "invoicing", table: "billing_invoice_records", field: "reimbursements", row: () => ({ request_receipts: [], funding_award_id: "a", status: "submitted", amount: 1, net_amount: 1 }) },
    { kind: "invoicing", table: "client_invoices", field: "receivables", row: () => ({ status: "sent", total_amount: 1 }) },
  ] as const)("$kind: a failed second page of $table is unknown, never a partial total", async ({ kind, table, field, row }) => {
    const rows = manyOf(1500, row);
    const supabase = createRecordingSupabase({
      workspaceId: "ws-page-two",
      responses: {
        [table]: (query) =>
          (query.range?.[0] ?? 0) > 0
            ? { data: null, error: { message: "statement timeout" } }
            : { data: rows, error: null },
      },
    });
    const context = await loadLane(kind, supabase, "ws-page-two");
    expect((context.moduleLane as unknown as Record<string, unknown>)[field]).toBeNull();
    expect((context.unreadable ?? []).map((entry) => entry.message).join(" ")).toContain("statement timeout");
  });

  it("invoicing: adds up every invoice when the database caps each response at 200", async () => {
    const supabase = createRecordingSupabase({
      workspaceId: "ws-many-invoices",
      maxRows: 200,
      responses: {
        billing_invoice_records: {
          data: manyOf(250, (index) => ({ request_receipts: [], funding_award_id: `award-${index}`, funding_awards: { id: `award-${index}`, latest_handoff_revision_id: null, current_handoff_revision_id: null }, status: "submitted", amount: 1000, retention_amount: 100, net_amount: 900 })),
          error: null,
        },
        client_invoices: { data: manyOf(250, () => ({ status: "sent", total_amount: 10, currency_code: "USD" })), error: null },
      },
    });
    const context = await loadLane("invoicing", supabase, "ws-many-invoices");
    if (context.moduleLane?.module !== "invoicing") throw new Error("wrong lane");
    expect(context.moduleLane.reimbursements).toMatchObject({ invoiceCount: 250, outstandingNet: { totals: [{ amount: 225000, currency: "USD" }], leftOut: [] } });
    expect(context.moduleLane.receivables).toMatchObject({ invoiceCount: 250, sentBilled: [{ amount: 2500, currency: "USD" }] });
  });

  it("grants: names each decision due soon, by the rule the Grants page badge uses", async () => {
    const supabase = createRecordingSupabase({
      workspaceId: "ws-decision",
      responses: {
        funding_opportunities: {
          error: null,
          data: [
            { id: "later", ...opportunity(), title: "Later call", closes_at: iso(40) },
            { id: "soon", ...opportunity(), title: "Safe streets", closes_at: iso(45), decision_due_at: iso(12) },
            // Decided already, so its decision date asks for nothing.
            { id: "decided", ...opportunity(), title: "Pursued", decision_state: "pursue", closes_at: iso(45), decision_due_at: iso(3) },
            // Closed to applicants, with the funder's answer still to come.
            { id: "with-funder", ...opportunity(), title: "Under review", decision_state: "under_review", closes_at: iso(-20), decision_due_at: iso(13) },
          ],
        },
      },
    });
    const context = await loadLane("grants", supabase, "ws-decision");
    if (context.moduleLane?.module !== "grants") throw new Error("wrong lane");
    expect(context.moduleLane.opportunities).toMatchObject({
      closingSoon: 0,
      decisionSoon: 2,
      lead: { id: "soon", deadlineKind: "decision" },
    });
  });

  it.each(invoicePageFailures)("discloses an invoice page with $problem at offset $from", async ({ from, data, error }) => {
    const partial = { id: "partial", status: "approved_for_payment", amount: 1000,
      request_receipts: [{ ...settlement, amount: "400", disallowed: "0" }] };
    const supabase = createRecordingSupabase({ workspaceId: "ws-open", responses: {
      billing_invoice_records: query => query.range?.[0] === from ? { data, error } : { data: [partial], error: null },
      client_invoices: { data: [{ id: "client", status: "draft" }], error: null },
    } });
    const context = await loadLane("invoicing", supabase, "ws-open");
    expect(context.moduleLane).toMatchObject({ reimbursements: null, receivables: { draft: 1 } });
    expect(context.unreadable?.map(row => row.label)).toEqual(["reimbursement invoices"]);
    const answer = buildAssistantResponse(context, "invoicing-reimbursements");
    expect(answer.summary).toContain("could not read reimbursement invoices");
    expect(answer.summary).not.toMatch(/No grant reimbursement|\$/);
    expect(answer.findings.join(" ")).not.toMatch(/\d+ reimbursement invoice/);
    const prompt = buildAssistantChatContextLines(context).join(" ");
    expect(prompt).toContain("Grant reimbursement invoices could not be read");
    expect(prompt).not.toMatch(/Funder reimbursements:|\$/);
    expect(prompt).toMatch(/Client receivables: 1 invoice.*1 draft/);
  });

  it.each([null, { message: 'relation "public.billing_invoice_records" does not exist' }])(
    "keeps an empty invoice list or an absent invoice table distinct from unreadable rows (%j)", async error => {
      const supabase = createRecordingSupabase({ workspaceId: "ws-open", responses: {
        billing_invoice_records: { data: error ? null : [], error },
      } });
      const context = await loadLane("invoicing", supabase, "ws-open");
      expect(context.moduleLane).toMatchObject({ reimbursements: { invoiceCount: 0 } });
      expect(context.unreadable).toEqual([]);
    }
  );

  it.each(invalidHistories)("keeps client bills when a later reimbursement history is $problem", async ({ fields }) => {
    const supabase = createRecordingSupabase({ workspaceId: "ws-open", responses: {
      billing_invoice_records: { data: [
        { id: "legacy", status: "submitted", amount: 90, request_receipts: [] },
        { id: "paid", status: "paid", amount: 1000, ...fields },
      ], error: null },
      client_invoices: { data: [{ id: "client", status: "draft" }], error: null },
    } });
    const context = await loadLane("invoicing", supabase, "ws-open");
    expect(context.moduleLane).toMatchObject({ reimbursements: null, receivables: { draft: 1 } });
    expect(context.unreadable?.map(row => row.label)).toEqual(["reimbursement invoices"]);
  });

  it("shows an open request with a deposit in both the answer and model context", async () => {
    const supabase = createRecordingSupabase({ workspaceId: "ws-open", responses: {
      billing_invoice_records: { data: [{ id: "partial", status: "approved_for_payment", amount: "100.00",
        request_receipts: [{ ...settlement, amount: "19.99", disallowed: "1.01" }] }], error: null },
      client_invoices: { data: [], error: null },
    } });
    const context = await loadLane("invoicing", supabase, "ws-open");
    const answer = buildAssistantResponse(context, "invoicing-reimbursements").summary;
    expect(answer).toContain("Received so far $19.99. Still due $79.00.");
    expect(buildAssistantChatContextLines(context).join(" ")).toContain("$19.99 received so far, $79.00 still due");
  });

  it("invoicing: gives each currency its own total, in the answer and to the model", async () => {
    const award = { funding_award_id: "award-1", funding_awards: { id: "award-1", latest_handoff_revision_id: "terms-1", current_handoff_revision_id: "terms-1" } };
    const terms = { ...award, status: "submitted", retention_amount: "0.00", award_handoff_revision_id: "terms-1" };
    const supabase = createRecordingSupabase({
      workspaceId: "ws-currencies",
      responses: {
        billing_invoice_records: {
          data: [
            { id: "r-1", request_receipts: [], ...terms, amount: "300.00", net_amount: "300.00", currency_code: "CAD" },
            { id: "r-2", request_receipts: [], funding_award_id: null, status: "approved_for_payment", amount: "40.00", retention_amount: "0.00", net_amount: "40.00" },
            { id: "r-3", request_receipts: [], ...terms, amount: "70.00", net_amount: "70.00", currency_code: null },
            // Recorded before the award's terms were applied, so nothing on it says which currency it is in.
            { id: "r-5", request_receipts: [], ...award, status: "submitted", amount: "1000.00", retention_amount: "0.00", net_amount: "1000.00", award_handoff_revision_id: null, currency_code: null },
            // Not yet sent, so it is not waiting for payment.
            { id: "r-4", request_receipts: [], ...terms, status: "internal_review", amount: "9.00", net_amount: "9.00", currency_code: "CAD" },
          ],
          error: null,
        },
        client_invoices: {
          data: [
            { id: "c-1", status: "sent", total_amount: "500.00", currency_code: "CAD" },
            { id: "c-2", status: "sent", total_amount: "20.00", currency_code: "USD" },
            { id: "c-3", status: "sent", total_amount: "6.00", currency_code: null },
          ],
          error: null,
        },
      },
    });
    const context = await loadLane("invoicing", supabase, "ws-currencies");
    const answer = ["invoicing-reimbursements", "invoicing-receivables"].map((workflow) => buildAssistantResponse(context, workflow).summary).join(" ");
    const model = buildAssistantChatContextLines(context).join("\n");
    expect(answer).toContain("CA$300.00 and $40.00 in grant reimbursements is waiting for payment, on 2 invoices. 2 requests left out: no award terms or currency to add it under.");
    expect(answer).toContain("3 client invoices are marked sent. They bill CA$500.00, $20.00 and 6.00 (no currency stated), before any payment recorded on a contract.");
    expect(model).toContain("CA$300.00 and $40.00 net outstanding (2 requests left out: no award terms or currency to add it under)");
    expect(model).toContain("CA$500.00, $20.00 and 6.00 (no currency stated) billed on sent invoices, before any payment recorded on a contract");
    for (const text of [answer, model]) expect(text).not.toMatch(/\$410|\$340|\$526|\$1,\d{3}/);
  });

  it("invoicing: separates funder reimbursements from client receivables", async () => {
    const supabase = createRecordingSupabase({
      workspaceId: "ws-inv-1",
      responses: {
        billing_invoice_records: {
          data: [
            { id: "inv-1", request_receipts: [], funding_award_id: "award-1", funding_awards: { id: "award-1", latest_handoff_revision_id: null, current_handoff_revision_id: null }, status: "submitted", amount: 1000, retention_amount: 50, net_amount: 950 },
            { id: "inv-2", request_receipts: [], funding_award_id: "award-1", status: "paid", amount: 2000, net_amount: 1900 },
            { id: "inv-3", request_receipts: [], funding_award_id: null, status: "draft", amount: 500, net_amount: 500 },
          ],
          error: null,
        },
        client_invoices: {
          data: [
            { id: "ci-1", status: "sent", total_amount: 12000, currency_code: "USD" },
            { id: "ci-2", status: "paid", total_amount: 8000 },
            { id: "ci-3", status: "void", total_amount: 100 },
          ],
          error: null,
        },
      },
    });

    const context = await loadLane("invoicing", supabase, "ws-inv-1");
    expect(context.kind).toBe("invoicing");
    if (context.moduleLane?.module !== "invoicing") throw new Error("wrong lane");
    expect(context.moduleLane.reimbursements).toEqual(
      expect.objectContaining({
        invoiceCount: 3,
        linkedToAwardCount: 2,
        awardsWithInvoices: 1,
        submitted: 1,
        paid: 1,
        draft: 1,
        outstandingNet: { totals: [{ amount: 950, currency: "USD" }], leftOut: [] },
      })
    );
    expect(context.moduleLane.receivables).toEqual(
      expect.objectContaining({ invoiceCount: 3, sent: 1, paid: 1, voided: 1, sentBilled: [{ amount: 12000, currency: "USD" }] })
    );

    const reimbursementQuery = findQuery(supabase, "billing_invoice_records");
    expect(reimbursementQuery.select).toBe(MODULE_LANE_REIMBURSEMENT_INVOICE_COLUMNS);
    expect(reimbursementQuery.select?.split(/,\s*/)).toEqual(expect.arrayContaining([
      "status", "amount", "retention_amount", "retention_percent", "request_receipts:request_receipt_history",
    ]));
    expect(reimbursementQuery.filters).toContainEqual(["workspace_id", "ws-inv-1"]);
    const receivableQuery = findQuery(supabase, "client_invoices");
    expect(receivableQuery.select).toBe(MODULE_LANE_CLIENT_INVOICE_COLUMNS);
    expect(receivableQuery.filters).toContainEqual(["workspace_id", "ws-inv-1"]);
  });

  it("engagement: campaign states plus moderation COUNTS scoped to this workspace's campaigns", async () => {
    const supabase = createRecordingSupabase({
      workspaceId: "ws-eng-1",
      responses: {
        engagement_campaigns: {
          data: [
            { id: "camp-1", title: "Live", status: "active", allow_public_submissions: true, submissions_closed_at: null, updated_at: iso(-1) },
            { id: "camp-2", title: "Draft", status: "draft", allow_public_submissions: false, submissions_closed_at: null, updated_at: iso(-2) },
            { id: "camp-3", title: "Closed window", status: "active", allow_public_submissions: true, submissions_closed_at: iso(-1), updated_at: iso(-3) },
          ],
          error: null,
        },
        engagement_items: [
          { data: null, error: null, count: 4 },
          { data: null, error: null, count: 2 },
        ],
      },
    });

    const context = await loadLane("engagement", supabase, "ws-eng-1");
    if (context.moduleLane?.module !== "engagement") throw new Error("wrong lane");
    expect(context.moduleLane.campaigns).toEqual(
      expect.objectContaining({ total: 3, draft: 1, active: 2, publicOpen: 1 })
    );
    expect(context.moduleLane.moderation).toEqual({ pending: 4, flagged: 2 });

    const campaignQuery = findQuery(supabase, "engagement_campaigns");
    expect(campaignQuery.select).toBe(MODULE_LANE_ENGAGEMENT_CAMPAIGN_COLUMNS);
    expect(campaignQuery.filters).toContainEqual(["workspace_id", "ws-eng-1"]);

    const itemQueries = supabase.queries.filter((query) => query.table === "engagement_items");
    expect(itemQueries).toHaveLength(2);
    for (const itemQuery of itemQueries) {
      // Head counts only: the moderation lens must never pull submission BODIES
      // into a prompt context.
      expect(itemQuery.head).toBe(true);
      expect(itemQuery.select).toBe("id");
      expect(itemQuery.filters).toContainEqual(["campaign_id", ["camp-1", "camp-2", "camp-3"]]);
    }
    expect(itemQueries[0].filters).toContainEqual(["status", "pending"]);
    expect(itemQueries[1].filters).toContainEqual(["status", "flagged"]);
  });

  it("safety: latest-import posture plus a severity mix counted by head queries, never crash rows", async () => {
    const supabase = createRecordingSupabase({
      workspaceId: "ws-safe-1",
      responses: {
        safety_crash_ingests: {
          data: [
            {
              id: "ingest-2", project_id: null, source_label: "CCRS", coverage_state: "ccrs_ca_statewide",
              severity_completeness: "kabco_full", status: "ready", crash_count: 17, geocoded_count: 17,
              truncated: false, years_requested: [2021, 2022], fetch_error: null, created_at: iso(-1),
            },
            {
              id: "ingest-1", project_id: null, source_label: "CCRS", coverage_state: "ccrs_ca_statewide",
              severity_completeness: "kabco_full", status: "failed", crash_count: 0, geocoded_count: 0,
              truncated: false, years_requested: [2020], fetch_error: "upstream 503", created_at: iso(-2),
            },
          ],
          error: null,
        },
        safety_crashes: [
          { data: null, error: null, count: 1 },
          { data: null, error: null, count: 3 },
          { data: null, error: null, count: 6 },
          { data: null, error: null, count: 7 },
          { data: null, error: null, count: 17 },
        ],
      },
    });

    const context = await loadLane("safety", supabase, "ws-safe-1");
    if (context.moduleLane?.module !== "safety") throw new Error("wrong lane");
    expect(context.moduleLane.ingests).toEqual(
      expect.objectContaining({ recentCount: 2, ready: 1, failed: 1 })
    );
    expect(context.moduleLane.ingests?.latest?.crashCount).toBe(17);
    expect(context.moduleLane.severityMix).toEqual({
      ingestId: "ingest-2",
      fatal: 1,
      severeInjury: 3,
      injury: 6,
      pdo: 7,
    });

    const ingestQuery = findQuery(supabase, "safety_crash_ingests");
    expect(ingestQuery.select).toBe(MODULE_LANE_CRASH_INGEST_COLUMNS);
    expect(ingestQuery.filters).toContainEqual(["workspace_id", "ws-safe-1"]);
    expect(ingestQuery.limitValue).toBe(8);

    const crashQueries = supabase.queries.filter((query) => query.table === "safety_crashes");
    expect(crashQueries).toHaveLength(5);
    for (const crashQuery of crashQueries) {
      expect(crashQuery.head).toBe(true);
      expect(crashQuery.filters).toContainEqual(["workspace_id", "ws-safe-1"]);
      expect(crashQuery.filters).toContainEqual(["ingest_id", "ingest-2"]);
    }
    expect(crashQueries.slice(0, 4).map((query) => query.filters.find(([column]) => column === "severity")?.[1])).toEqual([
      "fatal",
      "severe_injury",
      "injury",
      "pdo",
    ]);
  });

  it("safety: no ready import means no severity mix and no invented count queries", async () => {
    const supabase = createRecordingSupabase({
      workspaceId: "ws-safe-2",
      responses: {
        safety_crash_ingests: {
          data: [
            {
              id: "ingest-1", project_id: null, source_label: "CCRS", coverage_state: "ccrs_ca_statewide",
              severity_completeness: "kabco_full", status: "failed", crash_count: 0, geocoded_count: 0,
              truncated: false, years_requested: [2020], fetch_error: "upstream 503", created_at: iso(-2),
            },
          ],
          error: null,
        },
      },
    });

    const context = await loadLane("safety", supabase, "ws-safe-2");
    if (context.moduleLane?.module !== "safety") throw new Error("wrong lane");
    expect(context.moduleLane.severityMix).toBeNull();
    expect(supabase.queries.filter((query) => query.table === "safety_crashes")).toHaveLength(0);
  });

  it("aerial: missions, processing custody, and package readiness", async () => {
    const supabase = createRecordingSupabase({
      workspaceId: "ws-air-1",
      responses: {
        aerial_missions: {
          data: [
            { id: "m1", status: "planned" },
            { id: "m2", status: "active" },
            { id: "m3", status: "complete" },
          ],
          error: null,
        },
        aerial_processing_jobs: {
          data: [
            { id: "j1", status: "running", artifact_custody_state: "none" },
            { id: "j2", status: "succeeded", artifact_custody_state: "complete" },
            { id: "j3", status: "dispatch_failed", artifact_custody_state: "not_applicable" },
          ],
          error: null,
        },
        aerial_evidence_packages: {
          data: [
            { id: "p1", status: "ready", verification_readiness: "ready" },
            { id: "p2", status: "qa_pending", verification_readiness: "partial" },
          ],
          error: null,
        },
      },
    });

    const context = await loadLane("aerial", supabase, "ws-air-1");
    if (context.moduleLane?.module !== "aerial") throw new Error("wrong lane");
    expect(context.moduleLane.missions).toEqual(
      expect.objectContaining({ total: 3, planned: 1, active: 1, complete: 1, cancelled: 0 })
    );
    expect(context.moduleLane.processing).toEqual(
      expect.objectContaining({ total: 3, active: 1, failed: 1, succeeded: 1, custodyComplete: 1, custodyNone: 1 })
    );
    expect(context.moduleLane.packages).toEqual(
      expect.objectContaining({ total: 2, ready: 1, qaPending: 1, verificationReady: 1 })
    );

    expect(findQuery(supabase, "aerial_missions").select).toBe(MODULE_LANE_AERIAL_MISSION_COLUMNS);
    expect(findQuery(supabase, "aerial_processing_jobs").select).toBe(MODULE_LANE_AERIAL_JOB_COLUMNS);
    expect(findQuery(supabase, "aerial_evidence_packages").select).toBe(MODULE_LANE_AERIAL_PACKAGE_COLUMNS);
    for (const table of ["aerial_missions", "aerial_processing_jobs", "aerial_evidence_packages"]) {
      expect(findQuery(supabase, table).filters).toContainEqual(["workspace_id", "ws-air-1"]);
    }
  });

  it("knowledge base: corpus counts and extraction failures", async () => {
    const supabase = createRecordingSupabase({
      workspaceId: "ws-kb-1",
      responses: {
        kb_documents: {
          data: [
            { id: "d1", project_id: "proj-1", status: "ready" },
            { id: "d2", project_id: "proj-1", status: "failed" },
            { id: "d3", project_id: null, status: "extracting" },
            { id: "d4", project_id: "proj-2", status: "ready" },
            // stored = kept with NO extraction attempted (migration 20260811000005) — distinct from failed
            { id: "d5", project_id: null, status: "stored" },
            { id: "d6", project_id: "proj-1", status: "stored" },
          ],
          error: null,
        },
      },
    });

    const context = await loadLane("knowledge_base", supabase, "ws-kb-1");
    if (context.moduleLane?.module !== "knowledge_base") throw new Error("wrong lane");
    expect(context.moduleLane.documents).toEqual(
      expect.objectContaining({
        total: 6,
        ready: 2,
        inFlight: 1,
        extractionFailed: 1,
        stored: 2,
        linkedToProject: 4,
        projectCount: 2,
      })
    );
    // Every document lands in exactly one bucket: total reconciles with the bucket sum,
    // and stored rows do not leak into extractionFailed (stored = never attempted).
    const docs = context.moduleLane.documents;
    if (!docs) throw new Error("documents lane missing");
    expect(docs.ready + docs.inFlight + docs.extractionFailed + docs.stored + docs.archived).toBe(docs.total);
    expect(docs.extractionFailed).toBe(1);
    const documentQuery = findQuery(supabase, "kb_documents");
    expect(documentQuery.select).toBe(MODULE_LANE_KB_DOCUMENT_COLUMNS);
    expect(documentQuery.filters).toContainEqual(["workspace_id", "ws-kb-1"]);
  });

  it("data hub: datasets, connectors, and refresh jobs", async () => {
    const supabase = createRecordingSupabase({
      workspaceId: "ws-hub-1",
      responses: {
        data_datasets: {
          data: [
            { id: "ds1", status: "ready" },
            { id: "ds2", status: "error" },
            { id: "ds3", status: "draft" },
          ],
          error: null,
        },
        data_connectors: {
          data: [
            { id: "c1", status: "active", last_error_message: null },
            { id: "c2", status: "degraded", last_error_message: "429 from upstream" },
          ],
          error: null,
        },
        data_refresh_jobs: {
          data: [
            { id: "job-2", status: "failed", job_name: "acs-refresh", error_summary: "timeout" },
            { id: "job-1", status: "succeeded", job_name: "lodes-refresh", error_summary: null },
          ],
          error: null,
        },
      },
    });

    const context = await loadLane("data_hub", supabase, "ws-hub-1");
    if (context.moduleLane?.module !== "data_hub") throw new Error("wrong lane");
    expect(context.moduleLane.datasets).toEqual(
      expect.objectContaining({ total: 3, ready: 1, error: 1, other: 1 })
    );
    expect(context.moduleLane.connectors).toEqual(
      expect.objectContaining({ total: 2, active: 1, degraded: 1, withLastError: 1 })
    );
    expect(context.moduleLane.refreshJobs).toEqual(
      expect.objectContaining({
        recentCount: 2,
        failed: 1,
        latest: { status: "failed", jobName: "acs-refresh", errorSummary: "timeout" },
      })
    );

    expect(findQuery(supabase, "data_datasets").select).toBe(MODULE_LANE_DATASET_COLUMNS);
    expect(findQuery(supabase, "data_connectors").select).toBe(MODULE_LANE_CONNECTOR_COLUMNS);
    const refreshQuery = findQuery(supabase, "data_refresh_jobs");
    expect(refreshQuery.select).toBe(MODULE_LANE_REFRESH_JOB_COLUMNS);
    expect(refreshQuery.limitValue).toBe(8);
    for (const table of ["data_datasets", "data_connectors", "data_refresh_jobs"]) {
      expect(findQuery(supabase, table).filters).toContainEqual(["workspace_id", "ws-hub-1"]);
    }
  });

  it("threads the caller's workspace binding instead of hardcoding one", async () => {
    for (const workspaceId of ["ws-vary-a", "ws-vary-b"]) {
      const supabase = createRecordingSupabase({ workspaceId });
      await loadLane("grants", supabase, workspaceId);
      expect(findQuery(supabase, "funding_opportunities").filters).toContainEqual(["workspace_id", workspaceId]);
      expect(findQuery(supabase, "funding_awards").filters).toContainEqual(["workspace_id", workspaceId]);
    }
  });
});

describe("module lanes reach the chat prompt and tools", () => {
  it.each(["grants", "invoicing", "engagement", "safety", "aerial", "knowledge_base", "data_hub"] as const)(
    "%s: the loaded context builds a prompt and its tools",
    async (kind) => {
      const supabase = createRecordingSupabase({ workspaceId: "ws-chat" });
      const context = await loadLane(kind, supabase, "ws-chat");
      const laneLines = buildAssistantChatContextLines(context);

      const prompt = buildAssistantChatSystemPrompt(context, { today: "2026-12-24" });
      expect(prompt).toContain("Module Lane QA");
      expect(prompt).toContain(laneLines.at(-1));

      const tools = buildAssistantChatTools({
        supabase,
        context,
        userId: "user-1",
        audit: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
        budget: createChatToolBudget(),
      });
      expect(Object.keys(tools)).toContain("get_surface_context");
    }
  );
});

/* ────────────────────────────────────────────────────────────────────────────
 * Failure ≠ empty, per lane. A failed read must go `null` AND be disclosed by
 * name; an empty read must stay zeros with nothing disclosed.
 * ──────────────────────────────────────────────────────────────────────────── */

type LaneSummaryRecord = Record<string, unknown>;

describe("module lane read failures are disclosed, never rendered as empty", () => {
  const failure = { data: null, error: { message: "permission denied for relation module_lane_test" } };

  const specs: Array<{
    kind: AssistantModuleLaneKind;
    table: string;
    subject: string;
    field: string;
  }> = [
    { kind: "grants", table: "funding_opportunities", subject: "funding opportunities", field: "opportunities" },
    { kind: "grants", table: "funding_awards", subject: "funding awards", field: "awards" },
    { kind: "invoicing", table: "billing_invoice_records", subject: "reimbursement invoices", field: "reimbursements" },
    { kind: "invoicing", table: "client_invoices", subject: "client invoices", field: "receivables" },
    { kind: "engagement", table: "engagement_campaigns", subject: "engagement campaigns", field: "campaigns" },
    { kind: "safety", table: "safety_crash_ingests", subject: "this workspace's crash imports", field: "ingests" },
    { kind: "aerial", table: "aerial_missions", subject: "this workspace's aerial missions", field: "missions" },
    { kind: "aerial", table: "aerial_processing_jobs", subject: "this workspace's aerial processing jobs", field: "processing" },
    { kind: "aerial", table: "aerial_evidence_packages", subject: "this workspace's aerial evidence packages", field: "packages" },
    { kind: "knowledge_base", table: "kb_documents", subject: "knowledge base documents", field: "documents" },
    { kind: "data_hub", table: "data_datasets", subject: "data hub datasets", field: "datasets" },
    { kind: "data_hub", table: "data_connectors", subject: "data hub connectors", field: "connectors" },
    { kind: "data_hub", table: "data_refresh_jobs", subject: "data refresh jobs", field: "refreshJobs" },
  ];

  for (const spec of specs) {
    it(`${spec.kind}: a failed ${spec.table} read nulls ${spec.field} and discloses "${spec.subject}"`, async () => {
      const supabase = createRecordingSupabase({
        workspaceId: "ws-fail-1",
        responses: { [spec.table]: failure },
      });
      const context = await loadLane(spec.kind, supabase, "ws-fail-1");
      const lane = context.moduleLane as unknown as LaneSummaryRecord;
      expect(lane[spec.field]).toBeNull();
      expect((context.unreadable ?? []).map((entry) => entry.label)).toContain(spec.subject);
    });

    it(`${spec.kind}: an EMPTY ${spec.table} read stays zeros with nothing disclosed`, async () => {
      const supabase = createRecordingSupabase({ workspaceId: "ws-empty-1" });
      const context = await loadLane(spec.kind, supabase, "ws-empty-1");
      const lane = context.moduleLane as unknown as LaneSummaryRecord;
      expect(lane[spec.field]).not.toBeNull();
      expect((context.unreadable ?? []).map((entry) => entry.label)).not.toContain(spec.subject);
    });
  }

  it("engagement: a failed moderation COUNT nulls the queue rather than reporting zero pending", async () => {
    const supabase = createRecordingSupabase({
      workspaceId: "ws-eng-fail",
      responses: {
        engagement_campaigns: {
          data: [
            { id: "camp-1", title: "Live", status: "active", allow_public_submissions: true, submissions_closed_at: null, updated_at: iso(-1) },
          ],
          error: null,
        },
        engagement_items: failure,
      },
    });
    const context = await loadLane("engagement", supabase, "ws-eng-fail");
    if (context.moduleLane?.module !== "engagement") throw new Error("wrong lane");
    expect(context.moduleLane.campaigns).not.toBeNull();
    expect(context.moduleLane.moderation).toBeNull();
    expect((context.unreadable ?? []).map((entry) => entry.label)).toContain(
      "the moderation queue of this workspace's campaigns"
    );
  });

  it("safety: a failed severity count is disclosed and the mix stays null", async () => {
    const supabase = createRecordingSupabase({
      workspaceId: "ws-safe-fail",
      responses: {
        safety_crash_ingests: {
          data: [
            {
              id: "ingest-9", project_id: null, source_label: "CCRS", coverage_state: "ccrs_ca_statewide",
              severity_completeness: "kabco_full", status: "ready", crash_count: 5, geocoded_count: 5,
              truncated: false, years_requested: [2023], fetch_error: null, created_at: iso(-1),
            },
          ],
          error: null,
        },
        safety_crashes: failure,
      },
    });
    const context = await loadLane("safety", supabase, "ws-safe-fail");
    if (context.moduleLane?.module !== "safety") throw new Error("wrong lane");
    expect(context.moduleLane.severityMix).toBeNull();
    expect((context.unreadable ?? []).map((entry) => entry.label)).toContain(
      "the severity mix of the latest ready crash import"
    );
  });

  it("a pending schema resolves to a truthful empty lane, not a disclosed failure", async () => {
    const supabase = createRecordingSupabase({
      workspaceId: "ws-pending-1",
      responses: {
        aerial_missions: { data: null, error: { message: 'relation "public.aerial_missions" does not exist' } },
      },
    });
    const context = await loadLane("aerial", supabase, "ws-pending-1");
    if (context.moduleLane?.module !== "aerial") throw new Error("wrong lane");
    expect(context.moduleLane.missions).toEqual(
      expect.objectContaining({ total: 0, planned: 0, active: 0, complete: 0, cancelled: 0 })
    );
    expect((context.unreadable ?? []).map((entry) => entry.label)).not.toContain(
      "this workspace's aerial missions"
    );
  });
});

/* ────────────────────────────────────────────────────────────────────────────
 * Serialization: the chat prompt speaks lane counts when they loaded and says
 * "missing, not zero" when they did not.
 * ──────────────────────────────────────────────────────────────────────────── */

function baseContext(kind: WorkspaceAssistantContext["kind"]): WorkspaceAssistantContext {
  return {
    kind,
    workspace: { id: "ws-1", name: "Serialization QA", role: "owner" },
    recentProject: null,
    recentRuns: [],
    currentRun: null,
    baselineRun: null,
    operationsSummary: {
      posture: "under control",
      headline: "Nothing urgent.",
      nextCommand: null,
      counts: {
        projects: 0, activeProjects: 0, plans: 0, plansNeedingSetup: 0, programs: 0, activePrograms: 0,
        reports: 0, reportRefreshRecommended: 0, reportNoPacket: 0, fundingOpportunities: 0,
        openFundingOpportunities: 0, closingSoonFundingOpportunities: 0, overdueDecisionFundingOpportunities: 0,
        projectFundingGapProjects: 0, queueDepth: 0, rtpFundingReviewPackets: 0,
      },
    } as unknown as WorkspaceAssistantContext["operationsSummary"],
    transit: { readable: true, feeds: [], staleRefetchableFeed: null },
    unreadable: [],
  };
}

describe("module lane chat serialization", () => {
  it("speaks safety counts, the completeness caveat, and the severity mix", () => {
    const context = baseContext("safety");
    context.moduleLane = {
      module: "safety",
      ingests: {
        recentCount: 2, ready: 1, failed: 1, noCoverage: 0, inFlight: 0,
        latest: {
          sourceLabel: "CCRS", coverageState: "ccrs_ca_statewide", severityCompleteness: "kabco_full",
          status: "ready", crashCount: 17, geocodedCount: 15, truncated: false,
          yearsRequested: [2021, 2022], fetchError: null, createdAt: "2026-08-01T00:00:00.000Z",
        },
      },
      severityMix: { ingestId: "ingest-2", fatal: 1, severeInjury: 3, injury: 6, pdo: 7 },
    };
    const lines = buildAssistantChatContextLines(context).join("\n");
    expect(lines).toContain("Current surface: safety");
    expect(lines).toContain("Crash imports (2 most recent): 1 ready, 1 failed");
    expect(lines).toContain("severity completeness kabco_full");
    expect(lines).toContain("17 crashes (15 geocoded)");
    expect(lines).toContain("years 2021, 2022");
    expect(lines).toContain("1 fatal · 3 severe injury · 6 other injury · 7 property damage only");
  });

  it("says a failed lane is missing, not zero — and never counts it", () => {
    const context = baseContext("safety");
    context.moduleLane = { module: "safety", ingests: null, severityMix: null };
    const lines = buildAssistantChatContextLines(context).join("\n");
    expect(lines).toContain("could not be read");
    expect(lines).toContain("missing, not zero");
    expect(lines).not.toContain("Crash imports (");
    expect(lines).not.toContain("No crash data has been imported");
  });

  it("keeps the moderation line to counts and says so", () => {
    const context = baseContext("engagement");
    context.moduleLane = {
      module: "engagement",
      campaigns: { total: 3, draft: 1, active: 2, closed: 0, archived: 0, publicOpen: 1 },
      moderation: { pending: 4, flagged: 2 },
    };
    const lines = buildAssistantChatContextLines(context).join("\n");
    expect(lines).toContain("Engagement campaigns: 3 total");
    expect(lines).toContain("Moderation queue: 4 pending review · 2 flagged");
    expect(lines).toContain("submission text is not loaded into this context");
  });

  it("labels an internal grant decision on the workspace calendar without claiming a funder close", () => {
    const grants = baseContext("grants");
    grants.moduleLane = {
      module: "grants",
      opportunities: {
        total: 1, awaitingDecision: 1, monitor: 1, pursue: 0, skip: 0, closingSoon: 0, decisionSoon: 1, overdueDecision: 0,
        lead: { id: "opp-1", title: "County routes", status: "open", decisionState: "monitor", closesAt: null,
          deadlineKind: "decision", decisionDueAt: "2026-10-01T06:59:00.000Z" },
      },
      awards: { total: 0, awarded: [], leftOut: [], activeSpending: 0, riskFlagged: 0 },
    };
    const lines = buildAssistantChatContextLines(grants, { timeZone: "America/Los_Angeles" }).join("\n");
    expect(lines).toContain("1 decision is due within 14 days");
    expect(lines).toContain("decision due 2026-09-30");
    expect(lines).not.toContain("Next closing opportunity");
    expect(lines).not.toContain("1 closing within");
  });

  it("states a close date on the same calendar as the prompt's TODAY line", () => {
    // 06:59 UTC Oct 1 is 11:59 p.m. Sep 30 in Los Angeles. With TODAY dated in
    // that zone, a UTC day here would put the close a day after the planner's.
    const grants = baseContext("grants");
    grants.moduleLane = {
      module: "grants",
      opportunities: {
        total: 1, awaitingDecision: 0, monitor: 1, pursue: 0, skip: 0, closingSoon: 1, overdueDecision: 0,
        lead: { id: "opp-1", title: "Closing soon", status: "open", decisionState: "monitor", closesAt: "2026-10-01T06:59:00.000Z" },
      },
      awards: { total: 0, awarded: [], leftOut: [], activeSpending: 0, riskFlagged: 0 },
    };
    expect(buildAssistantChatContextLines(grants, { timeZone: "America/Los_Angeles" }).join("\n")).toContain("closes 2026-09-30");
    expect(buildAssistantChatContextLines(grants).join("\n")).toContain("closes 2026-10-01");
  });

  it("serializes every lane it loads: grants, invoicing, aerial, knowledge base, data hub", () => {
    const grants = baseContext("grants");
    grants.moduleLane = {
      module: "grants",
      opportunities: {
        total: 3, awaitingDecision: 1, monitor: 2, pursue: 1, skip: 0, closingSoon: 1, overdueDecision: 1,
        lead: { id: "opp-1", title: "Closing soon", status: "open", decisionState: "monitor", closesAt: "2026-09-01T00:00:00.000Z" },
      },
      awards: { total: 2, awarded: [{ amount: 350000, currency: "USD" }], leftOut: [], activeSpending: 1, riskFlagged: 1 },
    };
    const grantsText = buildAssistantChatContextLines(grants).join("\n");
    expect(grantsText).toContain("Funding opportunities: 3 total");
    expect(grantsText).toContain("1 awaiting a decision");
    expect(grantsText).toContain("1 window closes within 14 days. 1 decision is overdue.");
    expect(grantsText).toContain('"Closing soon"');
    expect(grantsText).toContain("$350,000.00 awarded");

    const invoicing = baseContext("invoicing");
    invoicing.moduleLane = {
      module: "invoicing",
      reimbursements: {
        invoiceCount: 3, linkedToAwardCount: 2, awardsWithInvoices: 1, draft: 1, internalReview: 0,
        submitted: 1, approvedForPayment: 0, paid: 1, rejected: 0, outstandingNet: { totals: [{ amount: 950, currency: "USD" }], leftOut: [] },
      },
      receivables: { invoiceCount: 3, draft: 0, sent: 1, paid: 1, voided: 1, sentBilled: [{ amount: 12000, currency: "USD" }] },
    };
    const invoicingText = buildAssistantChatContextLines(invoicing).join("\n");
    expect(invoicingText).toContain("Funder reimbursements: 3 invoices across 1 funding awards");
    expect(invoicingText).toContain("$950.00 net outstanding");
    expect(invoicingText).toContain("Client receivables: 3 invoices");
    expect(invoicingText).toContain("$12,000.00 billed on sent invoices");

    const aerial = baseContext("aerial");
    aerial.moduleLane = {
      module: "aerial",
      missions: { total: 3, planned: 1, active: 1, complete: 1, cancelled: 0 },
      processing: { total: 3, active: 1, failed: 1, succeeded: 1, custodyComplete: 1, custodyPartial: 0, custodyNone: 1 },
      packages: { total: 2, processing: 0, qaPending: 1, ready: 1, shared: 0, verificationReady: 1 },
    };
    const aerialText = buildAssistantChatContextLines(aerial).join("\n");
    expect(aerialText).toContain("Aerial missions: 3 total");
    expect(aerialText).toContain("artifact custody complete on 1");
    expect(aerialText).toContain("1 verification-ready");

    const kb = baseContext("knowledge_base");
    kb.moduleLane = {
      module: "knowledge_base",
      documents: { total: 6, ready: 2, inFlight: 1, extractionFailed: 1, stored: 2, archived: 0, linkedToProject: 3, projectCount: 2 },
    };
    const kbText = buildAssistantChatContextLines(kb).join("\n");
    expect(kbText).toContain("Knowledge base: 6 documents");
    // stored ≠ failed: both counts render, and the failed count stays 1 (not 3)
    expect(kbText).toContain("1 failed extraction");
    expect(kbText).toContain("2 stored (did not index text, cannot be cited)");
    expect(kbText).toContain("3 linked across 2 projects");

    const hub = baseContext("data_hub");
    hub.moduleLane = {
      module: "data_hub",
      datasets: { total: 3, ready: 1, stale: 0, error: 1, other: 1 },
      connectors: { total: 2, active: 1, degraded: 1, offline: 0, withLastError: 1 },
      refreshJobs: { recentCount: 2, failed: 1, latest: { status: "failed", jobName: "acs-refresh", errorSummary: "timeout" } },
    };
    const hubText = buildAssistantChatContextLines(hub).join("\n");
    expect(hubText).toContain("Datasets: 3 total");
    expect(hubText).toContain("Connectors: 2 total");
    expect(hubText).toContain("latest acs-refresh is failed (timeout)");
    expect(hubText).toContain("Transit feeds: 0 registered");
  });
});

/* ────────────────────────────────────────────────────────────────────────────
 * Projection ↔ serialization coherence: every column a lane's prompt line
 * renders must be asked for. The clients are untyped, so this string is the
 * only place a dropped column would be caught.
 * ──────────────────────────────────────────────────────────────────────────── */

describe("module lane projections carry the columns the prompt renders", () => {
  it("crash ingest projection", () => {
    for (const column of [
      "source_label", "coverage_state", "severity_completeness", "status",
      "crash_count", "geocoded_count", "truncated", "years_requested", "fetch_error",
    ]) {
      expect(MODULE_LANE_CRASH_INGEST_COLUMNS).toContain(column);
    }
  });

  it("grants projections", () => {
    for (const column of ["title", "opportunity_status", "decision_state", "closes_at", "decision_due_at"]) {
      expect(MODULE_LANE_FUNDING_OPPORTUNITY_COLUMNS).toContain(column);
    }
    for (const column of ["awarded_amount", "currency_code", "current_terms", "spending_status", "risk_flag"]) {
      expect(MODULE_LANE_FUNDING_AWARD_COLUMNS).toContain(column);
    }
  });

  it("invoicing projections", () => {
    for (const column of ["funding_award_id", "status", "amount", "retention_amount", "net_amount", "award_handoff_revision_id", "handoff_applicable_revision_id", "currency_code", "funding_awards(id, latest_handoff_revision_id, current_handoff_revision_id)"]) {
      expect(MODULE_LANE_REIMBURSEMENT_INVOICE_COLUMNS).toContain(column);
    }
    for (const column of ["status", "total_amount", "currency_code"]) {
      expect(MODULE_LANE_CLIENT_INVOICE_COLUMNS).toContain(column);
    }
  });

  it("engagement, aerial, knowledge base, and data hub projections", () => {
    for (const column of ["status", "allow_public_submissions", "submissions_closed_at"]) {
      expect(MODULE_LANE_ENGAGEMENT_CAMPAIGN_COLUMNS).toContain(column);
    }
    expect(MODULE_LANE_AERIAL_MISSION_COLUMNS).toContain("status");
    expect(MODULE_LANE_AERIAL_JOB_COLUMNS).toContain("artifact_custody_state");
    expect(MODULE_LANE_AERIAL_PACKAGE_COLUMNS).toContain("verification_readiness");
    for (const column of ["project_id", "status"]) {
      expect(MODULE_LANE_KB_DOCUMENT_COLUMNS).toContain(column);
    }
    expect(MODULE_LANE_DATASET_COLUMNS).toContain("status");
    for (const column of ["status", "last_error_message"]) {
      expect(MODULE_LANE_CONNECTOR_COLUMNS).toContain(column);
    }
    for (const column of ["status", "job_name", "error_summary"]) {
      expect(MODULE_LANE_REFRESH_JOB_COLUMNS).toContain(column);
    }
  });
});
