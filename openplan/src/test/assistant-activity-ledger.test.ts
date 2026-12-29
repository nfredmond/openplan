import { describe, expect, it, vi } from "vitest";

import {
  ASSISTANT_ACTIVITY_SELECT,
  ASSISTANT_ACTIVITY_SELECT_CORE,
  buildAssistantActivitySummary,
  loadAssistantActivityRows,
  type AssistantActionExecutionRow,
} from "@/lib/assistant/activity-summary";

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_WORKSPACE = "22222222-2222-4222-8222-222222222222";

function chainCapturing(result: { data: unknown; error: unknown }) {
  const calls: Array<[string, unknown]> = [];
  const selects: string[] = [];
  const chain = {
    select: (columns: string) => {
      selects.push(columns);
      return chain;
    },
    eq: (column: string, value: unknown) => {
      calls.push([column, value]);
      return chain;
    },
    order: (column: string, options: unknown) => {
      calls.push([`order:${column}`, options]);
      return chain;
    },
    range: (from: number, to: number) => {
      const count = to - from + 1;
      calls.push(["limit", count]);
      return Promise.resolve({ count: 0, ...result });
    },
  };
  return { client: { from: vi.fn(() => chain) }, calls, selects };
}

describe("the assistant activity read is workspace-scoped", () => {
  it("filters by workspace, newest first, to the caller's limit", async () => {
    // The tenancy assertion. This is a service-visible audit ledger of what the
    // agent did; a missing `.eq` here lists another workspace's actions.
    const { client, calls } = chainCapturing({ data: [], error: null });

    await loadAssistantActivityRows(client as never, { workspaceId: WORKSPACE_ID, limit: 50 });

    expect(calls).toContainEqual(["workspace_id", WORKSPACE_ID]);
    expect(calls).toContainEqual(["order:started_at", { ascending: false }]);
    expect(calls).toContainEqual(["order:id", { ascending: false }]);
    expect(calls).toContainEqual(["limit", 50]);
    expect(calls).not.toContainEqual(["workspace_id", OTHER_WORKSPACE]);
  });

  it("asks for the columns the ledger renders", async () => {
    // `.select()` strings are not type-checked in this codebase, so a dropped
    // column surfaces as a blank cell at runtime rather than as a build error.
    const { client, selects } = chainCapturing({ data: [], error: null });

    await loadAssistantActivityRows(client as never, { workspaceId: WORKSPACE_ID, limit: 50 });

    expect(selects[0]).toBe(ASSISTANT_ACTIVITY_SELECT);
    expect(selects[0]).not.toMatch(/input_|error_message|approval_id|chat|key/i);
    for (const column of ["action_kind", "outcome", "started_at", "completed_at"]) {
      expect(ASSISTANT_ACTIVITY_SELECT_CORE).toContain(column);
    }
  });

  it("falls back to the core columns when authorship is not deployed, and says so", async () => {
    // The deploy/migrate window: the authorship columns arrived in a migration,
    // and a deployment behind it must still show its ledger rather than an
    // error — but the surface has to know the authorship is absent rather than
    // empty.
    const calls: string[] = [];
    const chain = {
      select: (columns: string) => {
        calls.push(columns);
        return chain;
      },
      eq: () => chain,
      order: () => chain,
      range: () =>
        Promise.resolve(
          calls.length === 1
            ? { data: null, error: { message: "column assistant_action_executions.actor_kind does not exist" } }
            : { data: [], error: null, count: 0 }
        ),
    };

    const result = await loadAssistantActivityRows({ from: () => chain } as never, {
      workspaceId: WORKSPACE_ID,
      limit: 50,
    });

    expect(calls).toHaveLength(2);
    expect(calls[1]).toBe(ASSISTANT_ACTIVITY_SELECT_CORE);
    expect(result.error).toBeNull();
    expect(result.authorshipAvailable).toBe(false);
  });

  it("reports a genuine failure rather than an empty ledger", async () => {
    // A permission error is never grounds for a weaker second query.
    const { client, selects } = chainCapturing({ data: null, error: { message: "permission denied", code: "42501" } });

    const result = await loadAssistantActivityRows(client as never, {
      workspaceId: WORKSPACE_ID,
      limit: 50,
    });

    expect(selects).toHaveLength(1);
    expect(result.data).toBeNull();
    expect(result.error).toMatchObject({ message: "permission denied" });
    expect(result.authorshipAvailable).toBe(false);
  });
});

describe("the activity summary counts what the ledger shows", () => {
  const rows = [
    { id: "a", action_kind: "generate_report_artifact", outcome: "succeeded", approval: "auto" },
    { id: "b", action_kind: "create_funding_opportunity", outcome: "failed", approval: "approval_required" },
    { id: "c", action_kind: "generate_report_artifact", outcome: "succeeded", approval: "approval_required", actor_kind: "planner_agent" },
    // A member's own save of a kind the agent needs approval for. It needed none.
    { id: "d", action_kind: "create_project_record", outcome: "succeeded", approval: "approval_required", actor_kind: "user", execution_source: "manual" },
  ] as unknown as AssistantActionExecutionRow[];

  it("totals by outcome, by action, and by whether approval gated it", () => {
    const summary = buildAssistantActivitySummary(rows);

    expect(summary.total).toBe(4);
    expect(summary.byOutcome).toMatchObject({ succeeded: 3, failed: 1 });
    expect(summary.byActionKind).toMatchObject({
      generate_report_artifact: 2,
      create_funding_opportunity: 1,
    });
    expect(summary.approvalGated).toBe(2);
    expect(summary.failed).toBe(1);
  });

  it("counts nothing as nothing", () => {
    const summary = buildAssistantActivitySummary([]);
    expect(summary.total).toBe(0);
    expect(summary.failed).toBe(0);
  });
});
