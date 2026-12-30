import { describe, expect, it, vi } from "vitest";
import { loadAssistantContext, type ProjectAssistantContext } from "@/lib/assistant/context";
import { buildAssistantPreview, buildAssistantResponse } from "@/lib/assistant/respond";
import { PROJECT_STAGE_GATE_DECISIONS_UNAVAILABLE, type ProjectStageGateDecisionRow } from "@/lib/stage-gates/decision-queries";
import { STAGE_GATE_BINDING_WORKSPACE_COLUMNS } from "@/lib/stage-gates/rebind";

vi.mock("server-only", () => ({}));

const WORKSPACE = "workspace-1";
const PROJECT = "project-1";
const FIRST_GATE = "G01_INITIATION_AUTHORIZATION";
const HOLD_GATE = "G02_AGREEMENTS_PROCUREMENT_CIVIL_RIGHTS";
const RAW_DETAIL = "permission denied for table private_gate_records, internal host db.invalid";
const COLUMNS = "id, workspace_id, project_id, gate_id, decision, rationale, decided_at, missing_artifacts, run_id, model_run_id, county_run_id";
const TARGET = { kind: "project" as const, id: PROJECT, workspaceId: WORKSPACE, runId: null, baselineRunId: null };
const BINDING = { id: WORKSPACE, stage_gate_template_id: "ca_stage_gates_v0_1", home_geography_source: "tigerweb", home_country_code: "US", home_subdivision_code: "CA" };

type Reply = { data: unknown; error: { message: string } | null; count?: unknown };
type Call = {
  table: string;
  columns: string;
  options?: { count?: string };
  filters: [string, unknown][];
  orders: [string, { ascending: boolean }][];
  limit: number | null;
  range: [number, number] | null;
};

function decision(index: number, overrides: Partial<ProjectStageGateDecisionRow> = {}): ProjectStageGateDecisionRow {
  return {
    id: `decision-${String(index).padStart(4, "0")}`,
    workspace_id: WORKSPACE,
    project_id: PROJECT,
    gate_id: FIRST_GATE,
    decision: "PASS",
    rationale: "Initiation evidence accepted.",
    decided_at: "2026-12-15T12:00:00.000Z",
    missing_artifacts: [],
    ...overrides,
  };
}

function holdHistory(): ProjectStageGateDecisionRow[] {
  return [
    ...Array.from({ length: 200 }, (_, index) => decision(201 - index)),
    decision(1, { gate_id: HOLD_GATE, decision: "HOLD", rationale: "Agreement evidence is still missing.", missing_artifacts: ["agreement-evidence"] }),
  ];
}

/** Model projection, scope, exact counts and pages rather than returning the whole fixture. */
function projectClient(options: {
  rows?: ProjectStageGateDecisionRow[];
  decisionReplies?: (Reply | Error)[];
  binding?: Reply | Error;
} = {}) {
  const calls: Call[] = [];
  let decisionPage = 0;
  const client = {
    from(table: string) {
      const call: Call = { table, columns: "*", filters: [], orders: [], limit: null, range: null };
      calls.push(call);
      const page = table === "stage_gate_decisions" ? decisionPage++ : -1;
      const read = async (): Promise<Reply> => {
        if (table === "stage_gate_decisions" && options.decisionReplies) {
          const reply = options.decisionReplies[page];
          if (!reply) throw new Error("Unexpected extra decision page");
          if (reply instanceof Error) throw reply;
          return reply;
        }
        const project = (row: Record<string, unknown>) => call.columns === "*" ? row :
          Object.fromEntries(call.columns.split(",").map((key) => key.trim()).filter((key) => key in row).map((key) => [key, row[key]]));
        if (table === "stage_gate_decisions") {
          const rows = (options.rows ?? []).filter((row) =>
            call.filters.every(([key, value]) => row[key as keyof ProjectStageGateDecisionRow] === value));
          rows.sort((a, b) => {
            for (const [key, order] of call.orders) {
              const left = String(a[key as keyof ProjectStageGateDecisionRow]);
              const right = String(b[key as keyof ProjectStageGateDecisionRow]);
              const result = left < right ? -1 : left > right ? 1 : 0;
              if (result) return order.ascending ? result : -result;
            }
            return 0;
          });
          const start = call.range?.[0] ?? 0;
          const end = call.range ? call.range[1] + 1 : call.limit ?? rows.length;
          return { data: rows.slice(start, end).map((row) => project(row)), error: null, count: call.options?.count === "exact" ? rows.length : undefined };
        }
        if (table === "workspaces") {
          if (options.binding instanceof Error) throw options.binding;
          const reply = options.binding ?? { data: BINDING, error: null };
          return { ...reply, data: reply.data && typeof reply.data === "object" ? project(reply.data as Record<string, unknown>) : reply.data };
        }
        if (table === "workspace_members") return { data: { workspace_id: WORKSPACE, role: "owner", workspaces: { name: "Review fixture" } }, error: null };
        if (table === "projects") return { data: { id: PROJECT, workspace_id: WORKSPACE, name: "Corridor review", summary: "Project evidence", status: "active", plan_type: "corridor", delivery_phase: "design", updated_at: "2026-12-15T12:00:00.000Z", place_label: "California", place_country_code: "US", place_subdivision_code: "CA" }, error: null };
        return { data: [], error: null, count: 0 };
      };
      const node: Record<string, unknown> = {
        select: (columns: string, options?: { count?: string }) => { call.columns = columns; call.options = options; return node; },
        eq: (key: string, value: unknown) => { call.filters.push([key, value]); return node; },
        order: (key: string, options: { ascending: boolean }) => { call.orders.push([key, options]); return node; },
        limit: (limit: number) => { call.limit = limit; return node; },
        range: (start: number, end: number) => { call.range = [start, end]; return node; },
        in: () => node,
        not: () => node,
        maybeSingle: read,
        then: (resolve: (reply: Reply) => unknown, reject: (reason: unknown) => unknown) => read().then(resolve, reject),
      };
      return node;
    },
  };
  return { client, calls };
}

async function load(options: Parameters<typeof projectClient>[0] = {}) {
  const fake = projectClient(options);
  const context = await loadAssistantContext(fake.client, "planner-1", TARGET);
  if (!context || context.kind !== "project") throw new Error("Expected a project context");
  return { ...fake, context };
}

function spoken(context: ProjectAssistantContext): string {
  return JSON.stringify({ preview: buildAssistantPreview(context), blockers: buildAssistantResponse(context, "project-blockers"), brief: buildAssistantResponse(context, "project-brief") });
}

function expectUnknown(context: ProjectAssistantContext) {
  expect(context.stageGateSummary.decisionsRead.readable).toBe(false);
  expect(context.stageGateSummary.unknownCount).toBe(context.stageGateSummary.totalGateCount);
  expect(context.stageGateSummary.notStartedCount).toBe(0);
  expect(context.stageGateSummary.blockedGate).toBeNull();
  expect(context.stageGateSummary.nextGate?.workflowState).toBe("unknown");
  const text = spoken(context);
  expect(text).toContain("could not be read");
  expect(text).not.toContain(RAW_DETAIL);
  expect(text).not.toContain("No stage gate is currently recorded on HOLD.");
  expect(text).not.toContain("0/0/0");
  expect(buildAssistantPreview(context).stats).toContainEqual({ label: "Blocked gate", value: "Gate log not readable" });
  expect(buildAssistantPreview(context).suggestedActions).toEqual(expect.arrayContaining([expect.objectContaining({ id: "project-blockers" })]));
  expect(buildAssistantResponse(context, "project-blockers").quickLinks).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: "project-blockers-agent", href: `/projects/${PROJECT}`, executionMode: "future_agent_action" }),
  ]));
  expect(buildAssistantResponse(context, "project-blockers").quickLinks?.some((link) => link.id === "project-record-stage-gate-hold")).toBe(false);
}

describe("assistant project review history", () => {
  it("reads every scoped page before reporting a project hold", async () => {
    const rows = [decision(999, { project_id: "other-project", rationale: "Other project secret" }), decision(998, { workspace_id: "other-workspace", rationale: "Other workspace secret" }), ...holdHistory().reverse()];
    const { context, calls } = await load({ rows });
    expect(context.stageGateSummary.decisionsRead).toEqual({ readable: true });
    expect(context.stageGateSummary.passCount).toBe(1);
    expect(context.stageGateSummary.holdCount).toBe(1);
    expect(context.stageGateSummary.blockedGate).toMatchObject({ gateId: HOLD_GATE, rationale: "Agreement evidence is still missing.", missingArtifacts: ["agreement-evidence"] });
    expect(spoken(context)).toContain("Agreement evidence is still missing.");
    expect(spoken(context)).not.toContain("Other project secret");
    expect(spoken(context)).not.toContain("Other workspace secret");
    const reads = calls.filter((call) => call.table === "stage_gate_decisions");
    expect(reads).toEqual([0, 1].map((page) => ({
      table: "stage_gate_decisions", columns: COLUMNS, options: { count: "exact" },
      filters: [["workspace_id", WORKSPACE], ["project_id", PROJECT]],
      orders: [["decided_at", { ascending: false }], ["id", { ascending: false }]],
      limit: page === 0 ? 200 : null, range: page === 0 ? null : [200, 399],
    })));
  });

  it("keeps a readable empty history undecided and preserves project actions", async () => {
    const { context, calls } = await load();
    expect(context.stageGateSummary.decisionsRead).toEqual({ readable: true });
    expect(context.stageGateSummary.notStartedCount).toBe(9);
    expect(context.stageGateSummary.unknownCount).toBe(0);
    expect(buildAssistantResponse(context, "project-blockers").evidence?.join(" ")).toContain("no decision recorded");
    expect(calls.filter((call) => call.table === "stage_gate_decisions")).toHaveLength(1);
    expect(buildAssistantResponse(context, "project-blockers").quickLinks).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "project-record-stage-gate-hold", executeAction: expect.objectContaining({ kind: "record_stage_gate_hold", projectId: PROJECT, gateId: FIRST_GATE }) }),
    ]));
  });

  it.each([
    { label: "returned error", replies: [{ data: null, count: null, error: { message: RAW_DETAIL } }] },
    { label: "thrown error", replies: [new Error(RAW_DETAIL)] },
    { label: "missing exact count", replies: [{ data: [], error: null }] },
    { label: "mismatched row scope", replies: [{ data: [decision(1, { project_id: "other-project" })], count: 1, error: null }] },
    { label: "second page failure", replies: [{ data: holdHistory().slice(0, 200), count: 201, error: null }, { data: null, count: null, error: { message: RAW_DETAIL } }] },
    { label: "changed page count", replies: [{ data: holdHistory().slice(0, 200), count: 201, error: null }, { data: [holdHistory()[200]], count: 202, error: null }] },
  ])("does not publish partial gate findings: $label", async ({ replies }) => {
    const { context } = await load({ decisionReplies: replies });
    expectUnknown(context);
    expect(context.stageGateSummary.decisionsRead).toEqual({ readable: false, reason: PROJECT_STAGE_GATE_DECISIONS_UNAVAILABLE });
  });

  it.each([
    { label: "missing row", binding: { data: null, error: null } },
    { label: "returned error with a row", binding: { data: BINDING, error: { message: RAW_DETAIL } } },
    { label: "thrown error", binding: new Error(RAW_DETAIL) },
    { label: "wrong workspace", binding: { data: { ...BINDING, id: "other-workspace" }, error: null } },
  ])("refuses an unverified workspace binding: $label", async ({ binding }) => {
    const { context, calls } = await load({ binding, rows: holdHistory() });
    expectUnknown(context);
    expect(context.unreadable).toContainEqual({
      label: "the workspace row that names the bound stage-gate template",
      message: "The workspace row that names the bound stage-gate template could not be read. Try again later.",
    });
    expect(calls.filter((call) => call.table === "stage_gate_decisions")).toEqual([]);
    expect(calls.find((call) => call.table === "workspaces")).toMatchObject({
      columns: `id, ${STAGE_GATE_BINDING_WORKSPACE_COLUMNS}`, filters: [["id", WORKSPACE]],
    });
  });
});
