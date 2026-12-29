import { describe, expect, it, vi } from "vitest";
import {
  loadProjectStageGateBoard,
  MAX_PROJECT_STAGE_GATE_DECISIONS,
  PROJECT_STAGE_GATE_DECISION_COLUMNS,
  PROJECT_STAGE_GATE_DECISIONS_UNAVAILABLE,
  readProjectStageGateDecisions,
  type ProjectStageGateDecisionRow,
  type StageGateDecisionQuerySupabaseLike,
} from "@/lib/stage-gates/decision-queries";

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const PROJECT_ID = "44444444-4444-4444-8444-444444444444";
const SCOPE = { workspaceId: WORKSPACE_ID, projectId: PROJECT_ID };
const BOARD = { ...SCOPE, templateId: "ca_stage_gates_v0_1" };
const FIRST_GATE = "G01_INITIATION_AUTHORIZATION";
const SECOND_GATE = "G02_AGREEMENTS_PROCUREMENT_CIVIL_RIGHTS";
const SELECTED_COLUMNS = "id, workspace_id, project_id, gate_id, decision, rationale, decided_at, missing_artifacts, run_id, model_run_id, county_run_id";

type Page = { data: unknown; count: unknown; error: { message: string; code?: string } | null };

function row(index = 1, overrides: Partial<ProjectStageGateDecisionRow> = {}): ProjectStageGateDecisionRow {
  return {
    id: `dddddddd-dddd-4ddd-8ddd-${String(index).padStart(12, "0")}`,
    workspace_id: WORKSPACE_ID,
    project_id: PROJECT_ID,
    gate_id: FIRST_GATE,
    decision: "PASS",
    rationale: "Charter approved.",
    decided_at: "2026-07-28T12:00:00.000Z",
    missing_artifacts: [],
    ...overrides,
  };
}

function page(data: unknown[] = [], count: unknown = data.length): Page {
  return { data, count, error: null };
}

function fakeClient(...pages: (Page | Error)[]) {
  let index = 0;
  const read = async () => {
    const result = pages[index++];
    if (result instanceof Error) throw result;
    if (!result) throw new Error("Unexpected additional decision page");
    return result;
  };
  const limit = vi.fn(read);
  const range = vi.fn(read);
  const order = vi.fn().mockImplementation(() => query);
  const eq = vi.fn().mockImplementation(() => query);
  const select = vi.fn().mockImplementation(() => query);
  const query = { select, eq, order, limit, range };
  const from = vi.fn(() => query);
  return {
    client: { from } as unknown as StageGateDecisionQuerySupabaseLike,
    spies: { from, select, eq, order, limit, range },
  };
}

function oldHoldHistory() {
  return [
    ...Array.from({ length: 200 }, (_, index) => row(201 - index)),
    row(1, { gate_id: SECOND_GATE, decision: "HOLD", rationale: "Baseline evidence remains open." }),
  ];
}

function pagesFor(rows: ProjectStageGateDecisionRow[]) {
  return Array.from({ length: Math.ceil(rows.length / 200) }, (_, index) =>
    page(rows.slice(index * 200, (index + 1) * 200), rows.length)
  );
}

async function expectUnavailable(client: StageGateDecisionQuerySupabaseLike, reason: string) {
  const result = await readProjectStageGateDecisions(client, SCOPE);
  expect(result).toEqual({
    data: null,
    error: { message: expect.stringContaining(reason), code: "STAGE_GATE_DECISIONS_INCOMPLETE" },
  });
}

describe("the gate board reads only this project's decisions", () => {
  it("selects scope and decision fields with exact counts and deterministic order", async () => {
    const { client, spies } = fakeClient(page());
    await loadProjectStageGateBoard(client, BOARD);
    expect({
      columns: PROJECT_STAGE_GATE_DECISION_COLUMNS,
      from: spies.from.mock.calls,
      select: spies.select.mock.calls,
      eq: spies.eq.mock.calls,
      order: spies.order.mock.calls,
      limit: spies.limit.mock.calls,
      range: spies.range.mock.calls,
    }).toEqual({
      columns: SELECTED_COLUMNS,
      from: [["stage_gate_decisions"]],
      select: [[SELECTED_COLUMNS, { count: "exact" }]],
      eq: [["workspace_id", WORKSPACE_ID], ["project_id", PROJECT_ID]],
      order: [["decided_at", { ascending: false }], ["id", { ascending: false }]],
      limit: [[200]],
      range: [],
    });
  });

  it("refuses unresolved binding without reading a different template", async () => {
    const { client, spies } = fakeClient(page());
    await expect(loadProjectStageGateBoard(client, { ...BOARD, templateId: null }))
      .rejects.toThrow(/Refusing to load a stage-gate board without a bound template/);
    expect(spies.from).not.toHaveBeenCalled();
  });

  it("keeps an empty history readable under the bound template", async () => {
    const { client } = fakeClient(page());
    const board = await loadProjectStageGateBoard(client, BOARD);
    expect({
      template: board.summary.templateId,
      read: board.summary.decisionsRead,
      notStarted: board.summary.notStartedCount,
      unknown: board.summary.unknownCount,
      decisions: board.decisions,
    }).toEqual({ template: BOARD.templateId, read: { readable: true }, notStarted: board.summary.totalGateCount, unknown: 0, decisions: [] });
  });

  it("counts a scoped decision and retains its activity row", async () => {
    const decision = row();
    const { client, spies } = fakeClient(page([decision]));
    const board = await loadProjectStageGateBoard(client, BOARD);
    expect({ pass: board.summary.passCount, history: board.decisions, calls: spies.from.mock.calls.length })
      .toEqual({ pass: 1, history: [decision], calls: 1 });
  });

  it("uses the complete history for an old HOLD while retaining 200 newer PASS activity rows", async () => {
    const history = oldHoldHistory();
    const { client, spies } = fakeClient(...pagesFor(history));
    const board = await loadProjectStageGateBoard(client, BOARD);
    expect({
      pass: board.summary.passCount,
      hold: board.summary.holdCount,
      blocked: board.summary.blockedGate?.gateId,
      blockedRationale: board.summary.blockedGate?.rationale,
      history: board.decisions,
    }).toEqual({ pass: 1, hold: 1, blocked: SECOND_GATE, blockedRationale: history[200].rationale, history: history.slice(0, 200) });
    expect({
      from: spies.from.mock.calls,
      select: spies.select.mock.calls,
      eq: spies.eq.mock.calls,
      order: spies.order.mock.calls,
      limit: spies.limit.mock.calls,
      range: spies.range.mock.calls,
    }).toEqual({
      from: [["stage_gate_decisions"], ["stage_gate_decisions"]],
      select: [[SELECTED_COLUMNS, { count: "exact" }], [SELECTED_COLUMNS, { count: "exact" }]],
      eq: [["workspace_id", WORKSPACE_ID], ["project_id", PROJECT_ID], ["workspace_id", WORKSPACE_ID], ["project_id", PROJECT_ID]],
      order: [["decided_at", { ascending: false }], ["id", { ascending: false }], ["decided_at", { ascending: false }], ["id", { ascending: false }]],
      limit: [[200]],
      range: [[200, 399]],
    });
  });

  it.each([0, 1, 250])("retains the requested %s activity rows without limiting gate findings", async (limit) => {
    const history = oldHoldHistory();
    const { client } = fakeClient(...pagesFor(history));
    const board = await loadProjectStageGateBoard(client, { ...BOARD, limit });
    expect({ history: board.decisions, hold: board.summary.holdCount })
      .toEqual({ history: history.slice(0, limit), hold: 1 });
  });

  it("does not request another page at an exact 200-row boundary", async () => {
    const history = oldHoldHistory().slice(0, 200);
    const { client, spies } = fakeClient(page(history));
    const result = await readProjectStageGateDecisions(client, SCOPE);
    expect({ result, pages: spies.from.mock.calls.length }).toEqual({ result: { data: history, error: null }, pages: 1 });
  });

  it("reads three bounded pages through a later exact boundary", async () => {
    const history = Array.from({ length: 600 }, (_, index) => row(600 - index));
    const { client, spies } = fakeClient(...pagesFor(history));
    const result = await readProjectStageGateDecisions(client, SCOPE);
    expect({ result, range: spies.range.mock.calls }).toEqual({ result: { data: history, error: null }, range: [[200, 399], [400, 599]] });
  });

  it("accepts the inclusive history cap with bounded pages", async () => {
    const history = Array.from({ length: MAX_PROJECT_STAGE_GATE_DECISIONS }, (_, index) => row(MAX_PROJECT_STAGE_GATE_DECISIONS - index));
    const { client, spies } = fakeClient(...pagesFor(history));
    const result = await readProjectStageGateDecisions(client, SCOPE);
    expect({ count: result.data?.length, error: result.error, pages: spies.from.mock.calls.length, lastRange: spies.range.mock.calls.at(-1) })
      .toEqual({ count: 10_000, error: null, pages: 50, lastRange: [9800, 9999] });
  });

  it("refuses histories beyond the cap before requesting more pages", async () => {
    const { client, spies } = fakeClient(page([], MAX_PROJECT_STAGE_GATE_DECISIONS + 1));
    const result = await readProjectStageGateDecisions(client, SCOPE);
    expect({ data: result.data, message: result.error?.message, pages: spies.from.mock.calls.length })
      .toEqual({ data: null, message: "The project stage-gate decision history exceeds the supported read limit.", pages: 1 });
  });

  it.each([null, undefined, -1, 1.5, NaN, Infinity, "0", Number.MAX_SAFE_INTEGER + 1])("refuses an unknown or invalid count %s", async (count) => {
    const { client } = fakeClient({ ...page(), count });
    await expectUnavailable(client, "count is unavailable or invalid");
  });

  it.each([
    page([], 1),
    page([row()], 0),
    { ...page(), data: null },
    { ...page(), data: {} },
    page(Array.from({ length: 201 }, (_, index) => row(201 - index)), 201),
  ])("refuses a page whose shape or length disagrees with the count %#", async (response) => {
    const { client } = fakeClient(response);
    await expectUnavailable(client, "page does not match its exact count");
  });

  it.each([200, 202, null])("discards previous pages when a later count changes to %s", async (count) => {
    const history = oldHoldHistory();
    const { client } = fakeClient(page(history.slice(0, 200), 201), page([history[200]], count));
    await expectUnavailable(client, count === null ? "count is unavailable or invalid" : "count changed while reading history");
  });

  it("discards previous pages when a later page is short", async () => {
    const history = oldHoldHistory();
    const { client } = fakeClient(page(history.slice(0, 200), 201), page([], 201));
    await expectUnavailable(client, "page does not match its exact count");
  });

  it.each(["workspaceId", "projectId"] as const)("refuses blank %s before any read", async (key) => {
    const { client, spies } = fakeClient(page());
    const result = await readProjectStageGateDecisions(client, { ...SCOPE, [key]: " " });
    expect({ data: result.data, code: result.error?.code, reads: spies.from.mock.calls.length })
      .toEqual({ data: null, code: "STAGE_GATE_DECISIONS_INCOMPLETE", reads: 0 });
  });

  it.each(["workspace_id", "project_id"] as const)("refuses mismatched %s rather than silently dropping rows", async (key) => {
    const { client } = fakeClient(page([row(1, { [key]: "another-scope" })]));
    await expectUnavailable(client, "does not match the requested scope");
  });

  it.each(["id", "workspace_id", "project_id", "gate_id", "decision", "rationale", "decided_at", "missing_artifacts"])("refuses a missing projected %s field", async (key) => {
    const decision: Record<string, unknown> = { ...row() };
    delete decision[key];
    const { client } = fakeClient(page([decision]));
    await expectUnavailable(client, "contains an invalid row");
  });

  it.each([
    null,
    row(1, { decision: "UNKNOWN" }),
    row(1, { id: " " }),
    row(1, { gate_id: " " }),
    { ...row(), rationale: 42 },
    { ...row(), missing_artifacts: [42] },
    { ...row(), missing_artifacts: "evidence" },
    row(1, { decided_at: null }),
  ])("refuses invalid decision content %#", async (decision) => {
    const { client } = fakeClient(page([decision]));
    await expectUnavailable(client, "contains an invalid row");
  });

  it("refuses a malformed decision timestamp", async () => {
    const { client } = fakeClient(page([row(1, { decided_at: "not-a-time" })]));
    await expectUnavailable(client, "contains an invalid decision time");
  });

  it("accepts null rationale and artifacts without filtering decisions by template vocabulary", async () => {
    const decision = row(1, { gate_id: "previous-template-gate", rationale: null, missing_artifacts: null });
    const { client } = fakeClient(page([decision]));
    expect(await readProjectStageGateDecisions(client, SCOPE)).toEqual({ data: [decision], error: null });
  });

  it("rejects duplicate identities within a page", async () => {
    const { client } = fakeClient(page([row(1), row(1, { decided_at: "2026-07-28T11:00:00.000Z" })]));
    await expectUnavailable(client, "contains duplicate rows");
  });

  it("rejects overlapping pages and discards the earlier valid rows", async () => {
    const history = oldHoldHistory();
    const { client } = fakeClient(page(history.slice(0, 200), 201), page([{ ...history[199], decided_at: "2026-07-28T11:00:00.000Z" }], 201));
    await expectUnavailable(client, "contains duplicate rows");
  });

  it("uses descending ids to resolve a latest-decision timestamp tie", async () => {
    const latest = row(2, { decision: "HOLD" });
    const previous = row(1, { decision: "PASS" });
    const { client } = fakeClient(page([latest, previous]));
    const board = await loadProjectStageGateBoard(client, BOARD);
    expect({ hold: board.summary.holdCount, pass: board.summary.passCount, rows: board.decisions })
      .toEqual({ hold: 1, pass: 0, rows: [latest, previous] });
  });

  it.each([
    [row(1), row(2)],
    [row(2, { decided_at: "2026-07-28T12:00:00.000Z" }), row(1, { decided_at: "2026-07-28T12:00:01.000Z" })],
    [row(2, { decided_at: "2026-07-28T12:00:00.000001Z" }), row(1, { decided_at: "2026-07-28T12:00:00.000002Z" })],
  ])("rejects out-of-order decision rows %#", async (...history) => {
    const { client } = fakeClient(page(history));
    await expectUnavailable(client, "not in the requested order");
  });

  it("rejects reversed page boundaries even when ids are unique", async () => {
    const history = oldHoldHistory();
    const { client } = fakeClient(page(history.slice(0, 200), 201), page([row(999)], 201));
    await expectUnavailable(client, "not in the requested order");
  });

  it("accepts finer timestamp order even when ids ascend and timezone representations differ", async () => {
    const history = [
      row(1, { decided_at: "2026-07-28T12:00:00.000002Z" }),
      row(2, { decided_at: "2026-07-28T05:00:00.000001-07:00" }),
    ];
    const { client } = fakeClient(page(history));
    expect(await readProjectStageGateDecisions(client, SCOPE)).toEqual({ data: history, error: null });
  });

  it("preserves a schema error message and code internally for packet audit", async () => {
    const error = { message: 'column "project_id" does not exist', code: "42703" };
    const { client } = fakeClient({ data: [row()], count: 1, error });
    expect(await readProjectStageGateDecisions(client, SCOPE)).toEqual({ data: null, error });
  });

  it("preserves a later-page schema error and discards all earlier data", async () => {
    const history = oldHoldHistory();
    const error = { message: "schema cache private schema detail", code: "PGRST204" };
    const { client } = fakeClient(page(history.slice(0, 200), 201), { data: null, count: null, error });
    expect(await readProjectStageGateDecisions(client, SCOPE)).toEqual({ data: null, error });
  });

  it("returns thrown reads as failures with their original internal details", async () => {
    const error = Object.assign(new Error("private thrown transport detail"), { code: "TRANSPORT" });
    const { client } = fakeClient(error);
    expect(await readProjectStageGateDecisions(client, SCOPE))
      .toEqual({ data: null, error: { message: error.message, code: error.code } });
  });

  it("sanitizes summary and every gate read error while retaining unknown status", async () => {
    const error = { message: 'column "project_id" does not exist SECRET_INTERNAL_DETAIL', code: "42703" };
    const { client } = fakeClient({ data: [row()], count: 1, error });
    const board = await loadProjectStageGateBoard(client, BOARD);
    expect({
      read: board.summary.decisionsRead,
      unknown: board.summary.unknownCount,
      notStarted: board.summary.notStartedCount,
      pass: board.summary.passCount,
      hold: board.summary.holdCount,
      decisions: board.decisions,
      gates: board.summary.gates.map((gate) => ({ state: gate.workflowState, rationale: gate.rationale })),
    }).toEqual({
      read: { readable: false, reason: PROJECT_STAGE_GATE_DECISIONS_UNAVAILABLE },
      unknown: board.summary.totalGateCount,
      notStarted: 0,
      pass: 0,
      hold: 0,
      decisions: [],
      gates: board.summary.gates.map(() => ({
        state: "unknown",
        rationale: `This gate's decision log could not be read (${PROJECT_STAGE_GATE_DECISIONS_UNAVAILABLE}), so whether a decision exists for it is unknown, not that none was recorded.`,
      })),
    });
    // Quotes in the database message are escaped during serialization.
    expect(JSON.stringify(board)).not.toContain("SECRET_INTERNAL_DETAIL");
  });
});
