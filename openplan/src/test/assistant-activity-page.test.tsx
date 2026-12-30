import { NextRequest } from "next/server";
import { cleanup, render, screen } from "@testing-library/react";
import type { ComponentPropsWithoutRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const createClientMock = vi.fn();
const redirectMock = vi.fn((..._args: unknown[]) => {
  throw new Error("redirect");
});
const authGetUserMock = vi.fn();
const loadCurrentWorkspaceMembershipMock = vi.fn();

const executionsRangeMock = vi.fn();
const executionsEqMock = vi.fn();
const projections: string[] = [];
const fromMock = vi.fn((table: string) => {
  if (table === "workspaces") return {
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { time_zone: "America/Los_Angeles" }, error: null }) }) }),
  };
  if (table === "reports") return {
    select: (columns: string) => ({
      eq: (column: string, workspace: string) => ({
        in: async (key: string, ids: string[]) => (reportBatches.push(ids.length), {
          data: reportsError ? null : columns === "id, title" && column === "workspace_id" && workspace === WORKSPACE_ID && key === "id"
            && ids.includes(REPORT_ID) ? [{ id: REPORT_ID, title: "Crossing study" }] : [],
          error: reportsError,
        }),
      }),
    }),
  };
  if (table !== "assistant_action_executions") throw new Error(`Unexpected table: ${table}`);
  return {
    select(columns: string, options: { count: string }) {
      expect(options.count).toBe("exact");
      projections.push(columns);
      let matches = [...rows];
      const query = {
        eq(column: keyof Execution, value: string) {
          executionsEqMock(column, value);
          matches = matches.filter(row => row[column] === value);
          return query;
        },
        gte(column: "started_at", value: string) {
          matches = matches.filter(row => row[column] >= value);
          return query;
        },
        lt(column: "started_at", value: string) {
          matches = matches.filter(row => row[column] < value);
          return query;
        },
        or(filter: string) {
          const [, stamp, id] = /^started_at[.]lt[.]([^,]+),and[(]started_at[.]eq[.]\1,id[.]lt[.]([a-f0-9-]+)[)]$/.exec(filter)!;
          matches = matches.filter(row => row.started_at < stamp || (row.started_at === stamp && row.id < id));
          return query;
        },
        order() {
          return query;
        },
        async range(start: number, end: number) {
          const override = executionsRangeMock(start, end);
          if (override) return override;
          const data = matches.sort((a, b) => b.started_at.localeCompare(a.started_at) || b.id.localeCompare(a.id))
            .slice(start, Math.min(end + 1, start + 500));
          return { data, count: matches.length, error: null };
        },
      };
      return query;
    },
  };
});

vi.mock("next/navigation", () => ({
  redirect: (...args: unknown[]) => redirectMock(...args),
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: ComponentPropsWithoutRef<"a"> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

// The roster is read with the service role, after its own check that the
// caller belongs to the workspace. A different workspace returns nobody.
let roster: Array<{ user_id: string; role: string; email: string | null }>;
let rosterError: { message: string } | null;
const serviceRoleClient = {
  from(table: string) {
    if (table !== "workspace_members") throw new Error(`Unexpected service table: ${table}`);
    const filters: Record<string, string> = {};
    const members = () => (filters.workspace_id === WORKSPACE_ID ? roster : []);
    const query = {
      eq(column: string, value: string) {
        filters[column] = value;
        return query;
      },
      order: () => query,
      maybeSingle: async () => ({ data: members().find((member) => member.user_id === filters.user_id) ?? null, error: rosterError }),
      limit: async () => ({ data: members(), error: null }),
    };
    return { select: () => query };
  },
  auth: { admin: { getUserById: async (id: string) => ({ data: { user: { email: roster.find((member) => member.user_id === id)?.email } } }) } },
};

vi.mock("@/lib/supabase/server", () => ({
  createClient: (...args: unknown[]) => createClientMock(...args),
  createServiceRoleClient: () => serviceRoleClient,
}));

vi.mock("@/lib/workspaces/current", async () => {
  const actual = await vi.importActual<typeof import("@/lib/workspaces/current")>("@/lib/workspaces/current");
  return {
    ...actual,
    loadCurrentWorkspaceMembership: (...args: unknown[]) => loadCurrentWorkspaceMembershipMock(...args),
  };
});

vi.mock("@/components/assistant/approved-hold-recovery", () => ({ ApprovedHoldRecovery: ({ workspaceId }: { workspaceId: string }) => <div data-testid="hold-recovery" data-workspace={workspaceId} />, ApprovedSubmittalRecovery: ({ workspaceId }: { workspaceId: string }) => <div data-testid="submittal-recovery" data-workspace={workspaceId} /> }));

import AssistantActivityPage from "@/app/(app)/assistant-activity/page";

const WORKSPACE_ID = "workspace-1";
const REPORT_ID = "33333333-3333-4333-8333-333333333333";
const APPROVER_ID = "99999999-9999-4999-8999-999999999999";

const EXECUTIONS = [
  {
    id: "execution-1",
    workspace_id: WORKSPACE_ID,
    user_id: "user-1",
    action_kind: "generate_report_artifact",
    audit_event: "planner_agent.generate_report_artifact",
    approval: "safe",
    regrounding: "refresh_preview",
    outcome: "succeeded",
    error_message: null,
    input_summary: { reportId: "report-1" },
    input_hash: "abc123def4567890abcdef",
    approval_id: null,
    execution_source: "planner_agent_quick_link",
    started_at: "2026-07-16T18:00:00.000Z",
    completed_at: "2026-07-16T18:00:01.000Z",
  },
  {
    id: "execution-2",
    workspace_id: WORKSPACE_ID,
    user_id: "user-1",
    action_kind: "create_funding_opportunity",
    audit_event: "planner_agent.create_funding_opportunity",
    approval: "approval_required",
    regrounding: "none",
    outcome: "failed",
    error_message: "Funding opportunity insert failed",
    input_summary: null,
    input_hash: "fed987cba6543210fedcba",
    approval_id: "approval-1",
    execution_source: "planner_agent_quick_link",
    started_at: "2026-07-16T17:00:00.000Z",
    completed_at: "2026-07-16T17:00:02.000Z",
  },
];

type Execution = Omit<(typeof EXECUTIONS)[number], "input_summary"> & {
  input_summary: { reportId: string } | null;
  record_title?: string;
  report_id?: string;
  actor_kind?: string; actor_agent_id?: string | null; approved_by_user_id?: string; approved_at?: string;
};
let rows: Execution[];
let reportsError: { message: string } | null;
const reportBatches: number[] = [];

async function renderPage(searchParams: Record<string, string> = {}) {
  render(await AssistantActivityPage({ searchParams: Promise.resolve(searchParams) }));
}

describe("AssistantActivityPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    authGetUserMock.mockResolvedValue({
      data: {
        user: { id: "user-1" },
      },
    });

    loadCurrentWorkspaceMembershipMock.mockResolvedValue({
      membership: {
        workspace_id: WORKSPACE_ID,
        role: "member",
        workspaces: { name: "OpenPlan QA", plan: "pilot" },
      },
      workspace: { name: "OpenPlan QA", plan: "pilot" },
    });

    rows = [...EXECUTIONS];
    roster = [
      { user_id: "user-1", role: "member", email: "caller@example.gov" },
      { user_id: APPROVER_ID, role: "admin", email: "ana@example.gov" },
    ];
    rosterError = null;
    reportsError = null;
    reportBatches.length = 0;
    projections.length = 0;
    executionsRangeMock.mockReset();

    createClientMock.mockResolvedValue({
      auth: { getUser: authGetUserMock },
      from: fromMock,
    });
  });

  it("renders the audit ledger with action labels, approval class and no private details", async () => {
    await renderPage();

    expect(screen.getByRole("heading", { name: "Planner Agent activity" })).toBeInTheDocument();
    expect(screen.getByTestId("submittal-recovery")).toHaveAttribute("data-workspace", WORKSPACE_ID);

    // Summary line above the list.
    expect(screen.getByText(/2 actions · 1 required approval · 1 failed/)).toBeInTheDocument();

    // Approval evidence describes retained entries without promising completeness.
    expect(
      screen.getByText(/cannot take an action that needs approval without one\. Each approval covers\s+one specific action, expires, and works once\./)
    ).toBeInTheDocument();
    expect(screen.getByText(/Approval does not mean the action succeeded/)).toBeInTheDocument();

    // Rows: human-readable action kinds.
    expect(screen.getByText("Generate report artifact")).toBeInTheDocument();
    expect(screen.getByText("Create funding opportunity")).toBeInTheDocument();

    // Status and approval-class badges ("Failed" also appears as a summary-card label).
    expect(screen.getAllByText("Succeeded")[0]).toBeInTheDocument();
    expect(screen.getAllByText("Failed").length).toBeGreaterThan(1);
    expect(screen.getByText("Safe")).toBeInTheDocument();
    expect(screen.getByText("Approval required")).toBeInTheDocument();

    expect(document.body.innerHTML).not.toMatch(/abc123def456|fed987cba654|report-1/);

    // Workspace name on rows.
    expect(screen.getAllByText(/OpenPlan QA/).length).toBeGreaterThan(0);

    expect(document.body.textContent).not.toContain("Funding opportunity insert failed");

    // Workspace-scoped query.
    expect(executionsEqMock).toHaveBeenCalledWith("workspace_id", WORKSPACE_ID);
    expect(executionsRangeMock).toHaveBeenCalledWith(0, 49);
  });

  it("shows the copilot-focused empty state when no actions are recorded", async () => {
    rows = [];

    await renderPage();

    expect(screen.getByText("No matching actions")).toBeInTheDocument();
    expect(screen.getByText(/An empty list does not establish that no actions ran/)).toBeInTheDocument();
    expect(screen.getByText(/0 actions · 0 required approval · 0 failed/)).toBeInTheDocument();
  });

  it("asks for workspace membership when the account has none", async () => {
    loadCurrentWorkspaceMembershipMock.mockResolvedValue({ membership: undefined, workspace: null });

    await renderPage();

    expect(
      screen.getByText("Workspace access required")
    ).toBeInTheDocument();
    // "provisioned" is founder-provisioning vocabulary from a reversed posture;
    // the product is self-serve and the word must not come back.
    expect(screen.queryByText(/provisioned/i)).not.toBeInTheDocument();
    expect(fromMock).not.toHaveBeenCalled();
  });

  function periodRows(count: number) {
    const tied = Array.from({ length: count }, (_, i) => ({
      ...EXECUTIONS[1], id: `11111111-1111-4111-8111-${String(i).padStart(12, "0")}`,
      started_at: "2026-03-08T08:00:00.000Z", completed_at: "2026-03-09T07:10:00.000Z",
      action_kind: `refused_${i}`, error_message: "PRIVATE refusal", input_summary: { reportId: "PRIVATE" },
      ...(i ? { actor_kind: "planner_agent", approved_by_user_id: APPROVER_ID, approved_at: "2026-03-08T07:59:59Z" } : {}),
    }));
    rows = [...tied,
      { ...tied[0], id: "before", started_at: "2026-03-08T07:59:59.999Z", action_kind: "outside" },
      { ...tied[0], id: "after", started_at: "2026-03-09T07:00:00.000Z", action_kind: "outside" },
      { ...tied[0], id: "success", outcome: "succeeded", action_kind: "outside" },
      { ...tied[0], id: "foreign", workspace_id: "other", action_kind: "outside" },
    ];
  }

  const period = { from: "2026-03-08", to: "2026-03-08", outcome: "failed" };
  async function download(query: string) {
    const { GET } = await import("@/app/api/assistant-activity/export/route");
    return GET(new NextRequest(new URL(query, "https://example.org/api/assistant-activity/export")));
  }

  it("lets a viewer follow tied starts without repeating rows and download all matching actions", async () => {
    loadCurrentWorkspaceMembershipMock.mockResolvedValue({ membership: { workspace_id: WORKSPACE_ID, role: "viewer" }, workspace: { name: "Office" } });
    periodRows(51);
    await renderPage(period);
    expect(screen.getAllByRole("heading", { name: /^Refused / })).toHaveLength(50);
    expect(screen.queryByText("Refused 0")).toBeNull();
    expect(document.body.textContent).not.toMatch(/Outside|PRIVATE/);
    expect(screen.getAllByText(/Drafted by the Planner Agent · Approved by ana@example\.gov at Mar 7, 2026, 11:59 PM PST/)).toHaveLength(50);
    expect(document.body.innerHTML).not.toContain(APPROVER_ID);
    const older = new URL(screen.getByRole("link", { name: "Older" }).getAttribute("href")!, "https://example.org");
    cleanup();
    await renderPage(Object.fromEntries(older.searchParams));
    expect(screen.getAllByRole("heading", { name: /^Refused / })).toHaveLength(1);
    expect(screen.getByText("Refused 0")).toBeTruthy();
    expect(screen.queryByText("Older")).toBeNull();
    expect(document.body.textContent).toContain("Authorship not recorded · Approval not recorded");
    expect(document.body.textContent).not.toMatch(/Approved by|Outside|PRIVATE/);
    const response = await download(screen.getByRole("link", { name: /Download CSV/ }).getAttribute("href")!);
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toMatch(/no-store/);
    const csv = await response.text();
    expect(csv.trim().split(/\r?\n/)).toHaveLength(52);
    const lines = csv.trim().split(/\r?\n/);
    expect(lines[0]).toBe(
      "Action,Record,Author,Started (America/Los_Angeles),Completed (America/Los_Angeles),Outcome,Approval,Approved by,Approved at (America/Los_Angeles),Started (exact),Approver account ID"
    );
    // The approval was given the evening before, on the workspace's clock.
    expect(lines).toContain(
      `Refused 1,Record name unavailable,Planner Agent,2026-03-08 00:00,2026-03-09 00:10,Failed,Required,ana@example.gov,2026-03-07 23:59,2026-03-08T08:00:00.000Z,${APPROVER_ID}`
    );
    expect(lines).toContain("Refused 0,Record name unavailable,Not recorded,2026-03-08 00:00,2026-03-09 00:10,Failed,Not recorded,Not recorded,,2026-03-08T08:00:00.000Z,");
    expect(csv).not.toMatch(/outside|PRIVATE|fed987|approval-1|user-1|planner_agent_quick_link|caller@/i);
    // The screen and the file ask for these record fields, never the whole input.
    for (const select of projections) {
      const fields = select.split(", ").filter((field) => field.includes("input_"));
      expect(fields).toEqual([
        "record_title:input_summary->>title", "report_id:input_summary->>reportId", "project_id:input_summary->>projectId",
        "opportunity_id:input_summary->>opportunityId", "invoice_id:input_summary->>invoiceId", "run_id:input_summary->>modelRunId",
        "cycle_id:input_summary->>rtpCycleId", "feed_id:input_summary->>feedId", "campaign_id:input_summary->>campaignId",
      ]);
      expect(select).not.toMatch(/error_message|approval_id|key|chat/);
    }
  });

  const exportQuery = "?" + new URLSearchParams({ ...period, workspaceId: WORKSPACE_ID });
  it("exports each of 1,001 rows once and escapes formulas", async () => {
    periodRows(1001);
    rows[0].action_kind = "=privateFormula()";
    rows[0].input_summary = { reportId: "different-private-value" };
    const csv = await (await download(exportQuery)).text();
    expect(csv).toContain("'=privateFormula()");
    expect(csv).not.toContain("different-private-value");
    expect(new Set(csv.trim().split(/\r?\n/)).size).toBe(1002);
    expect(csv.trim().split(/\r?\n/)).toHaveLength(1002);
  });

  /**
   * The table also holds what members save by hand, and actions that never
   * needed approval. Neither may read as an agent acting without one.
   */
  function mixedRows() {
    // The fake compares text, so these use the same form as the day bounds.
    const base = { ...EXECUTIONS[0], started_at: "2027-01-01T07:00:00.000Z", completed_at: "2027-01-01T07:00:05.000Z" };
    rows = [
      { ...base, id: "a-manual", action_kind: "create_funding_opportunity", approval: "approval_required",
        execution_source: "manual", actor_kind: "user", actor_agent_id: null, record_title: "Culvert round two" },
      { ...base, id: "b-safe-agent", report_id: REPORT_ID, actor_kind: "planner_agent", actor_agent_id: "openplan.planner_agent" },
      { ...base, id: "c-legacy", action_kind: "record_stage_gate_hold", approval: "approval_required", outcome: "failed" },
      { ...base, id: "d-former", action_kind: "launch_model_run", approval: "approval_required", actor_kind: "planner_agent",
        actor_agent_id: "openplan.planner_agent", approved_by_user_id: "gone-0000", approved_at: "2027-01-01T06:59:00.000Z" },
      { ...base, id: "e-next-day", started_at: "2027-01-01T08:00:00.000Z" },
    ];
  }
  const newYearsEve = { from: "2026-12-31", to: "2026-12-31", workspaceId: WORKSPACE_ID };

  it("downloads who acted and whether approval was needed, on the workspace's clock", async () => {
    mixedRows();
    const lines = (await (await download("?" + new URLSearchParams(newYearsEve))).text()).trim().split(/\r?\n/);
    // 11 p.m. Pacific on December 31 is the next day in UTC. It belongs to December.
    expect(lines.slice(1)).toEqual([
      "Re-queue model run,Record name unavailable,Planner Agent,2026-12-31 23:00,2026-12-31 23:00,Succeeded,Required,Former member,2026-12-31 22:59,2027-01-01T07:00:00.000Z,gone-0000",
      "Record stage-gate hold,Record name unavailable,Not recorded,2026-12-31 23:00,2026-12-31 23:00,Failed,Not recorded,Not recorded,,2027-01-01T07:00:00.000Z,",
      "Generate report artifact,Crossing study,Planner Agent,2026-12-31 23:00,2026-12-31 23:00,Succeeded,Not required,Not required,,2027-01-01T07:00:00.000Z,",
      "Create funding opportunity,Culvert round two,caller@example.gov,2026-12-31 23:00,2026-12-31 23:00,Succeeded,Not required,Not required,,2027-01-01T07:00:00.000Z,",
    ]);
  });

  it.each([
    ["a failed roster check", () => { rosterError = { message: "PRIVATE" }; }, "Name unavailable"],
    ["a caller outside the roster", () => { roster = roster.filter((member) => member.user_id !== "user-1"); }, "Name unavailable"],
    ["a roster at its limit", () => { roster.push(...Array.from({ length: 198 }, (_, i) => ({ user_id: `m-${i}`, role: "member", email: null }))); }, "caller@example.gov"],
  ])("names no approver after %s", async (_name, arrange, author) => {
    mixedRows();
    arrange();
    const csv = await (await download("?" + new URLSearchParams(newYearsEve))).text();
    expect(csv).toContain("Required,Name unavailable,2026-12-31 22:59");
    expect(csv).toContain(`Create funding opportunity,Culvert round two,${author},`);
    expect(csv).not.toMatch(/Former member|ana@example|PRIVATE/);
  });

  it("looks up many record names in small reads and refuses the file when one fails", async () => {
    mixedRows();
    rows = Array.from({ length: 250 }, (_, i) => ({ ...rows[1], id: `r-${String(i).padStart(3, "0")}`,
      report_id: i ? `33333333-3333-4333-8333-${String(i).padStart(12, "0")}` : REPORT_ID }));
    const query = "?" + new URLSearchParams(newYearsEve);
    const csv = await (await download(query)).text();
    expect(reportBatches).toEqual([100, 100, 50]);
    expect(csv.match(/Crossing study/g)).toHaveLength(1);
    expect(csv.match(/Record name unavailable/g)).toHaveLength(249);

    reportsError = { message: "PRIVATE" };
    const refused = await download(query);
    expect(refused.status).toBe(503);
    expect(await refused.text()).not.toMatch(/PRIVATE|Generate report/);
  });

  it("shows a member's own save, an action that needed no approval and an unknown record differently", async () => {
    mixedRows();
    await renderPage(newYearsEve);
    const row = (title: string) => screen.getByRole("heading", { name: title }).closest(".module-record-row")!.textContent;
    expect(row("Create funding opportunity")).toContain("Saved by caller@example.gov");
    expect(row("Create funding opportunity")).not.toMatch(/Approval|approval/);
    expect(row("Generate report artifact")).toContain("Drafted by the Planner Agent · No approval needed");
    expect(row("Record stage-gate hold")).toContain("Authorship not recorded · Approval not recorded");
    expect(row("Re-queue model run")).toContain("Approved by a former member at Dec 31, 2026, 10:59 PM PST");
    expect(document.body.innerHTML).not.toMatch(/gone-0000|Recorded author type/);
    // The member's save is of a kind the agent needs approval for. It needed none.
    expect(screen.getByText(/4 actions · 2 required approval · 1 failed/)).toBeInTheDocument();
  });

  it.each(["failure", "short", "duplicate"])("refuses a later %s page", async (problem) => {
    periodRows(1001);
    executionsRangeMock.mockImplementation((start) => start === 0 ? null :
      problem === "failure" ? { data: null, error: { message: "PRIVATE" } }
        : { data: problem === "short" ? [] : [rows[1000]], count: 1001, error: null });
    const result = await download(exportQuery);
    expect(result.status).toBeGreaterThanOrEqual(500);
    expect(await result.text()).not.toMatch(/PRIVATE|refused_/);
  });

  it("rejects a switched workspace, missing membership and a signed-out download", async () => {
    expect((await download(exportQuery.replace(WORKSPACE_ID, "other"))).status).toBe(403);
    loadCurrentWorkspaceMembershipMock.mockResolvedValue({ membership: undefined, workspace: null });
    expect((await download(exportQuery)).status).toBe(403);
    authGetUserMock.mockResolvedValue({ data: { user: null } });
    expect((await download(exportQuery)).status).toBe(401);
    expect(fromMock).not.toHaveBeenCalled();
  });

  it("names the member and record without showing inputs, account IDs or records outside this workspace", async () => {
    rows = [
      { ...EXECUTIONS[0], actor_kind: "user", execution_source: "manual", report_id: REPORT_ID },
      { ...EXECUTIONS[1], actor_kind: "user", execution_source: "manual", record_title: "Culvert round two", user_id: "gone" },
    ];
    await renderPage();
    expect(document.body.textContent).toContain("Saved by caller@example.gov");
    expect(document.body.textContent).toContain("Crossing study");
    expect(document.body.textContent).toContain("Culvert round two");
    expect(document.body.textContent).toContain("a former member");
    expect(document.body.textContent).not.toContain("Saved by a former member");
    expect(document.body.innerHTML).not.toContain(REPORT_ID);
    expect(projections[0].split(", ")).toEqual(expect.arrayContaining([
      "user_id", "record_title:input_summary->>title", "report_id:input_summary->>reportId",
    ]));
  });

  it("withholds names when the roster fails and the record is missing", async () => {
    rosterError = { message: "PRIVATE" };
    rows = [{ ...EXECUTIONS[0], actor_kind: "user", execution_source: "manual", report_id: APPROVER_ID }];
    await renderPage();
    expect(document.body.textContent).toContain("Saved by a member (name unavailable)");
    expect(document.body.textContent).toContain("Record name unavailable");
    expect(document.body.innerHTML).not.toContain(APPROVER_ID);
    expect(document.body.textContent).not.toMatch(/Crossing study|PRIVATE|former member|@example/);
  });

  it("explains reversed dates and keeps both values without requesting the history", async () => {
    await renderPage({ from: "2026-04-01", to: "2026-03-01" });
    expect(screen.getByText(/From date is after the Through date/)).toBeTruthy();
    expect(screen.getByLabelText("From")).toHaveValue("2026-04-01");
    expect(screen.getByLabelText("Through")).toHaveValue("2026-03-01");
    expect(executionsRangeMock).not.toHaveBeenCalled();
  });

  it("refuses malformed or inverted filters and shows a failed read without zero counts", async () => {
    for (const query of ["from=2026-02-30", "from=2026-04-01&to=2026-03-01", "outcome=approved", "from=x&from="]) {
      expect((await download(`?workspaceId=${WORKSPACE_ID}&${query}`)).status).toBe(400);
    }
    executionsRangeMock.mockReturnValue({ data: null, error: { message: "PRIVATE", code: "42501" } });
    await renderPage(period);
    expect(screen.getByText("Action history unavailable")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/PRIVATE|0 actions|No matching actions/);
    expect(screen.queryByRole("link", { name: /Download CSV/ })).toBeNull();
  });
});
