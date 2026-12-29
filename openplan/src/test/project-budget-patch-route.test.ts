import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const audit = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
let supabase: unknown;
const rpc = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => supabase,
  createServiceRoleClient: () => { throw new Error("The budget is written with the caller's own client."); },
}));
vi.mock("@/lib/observability/audit", () => ({ createApiAuditLogger: () => audit }));

import { PATCH } from "@/app/api/projects/[projectId]/route";

const PROJECT_ID = "33333333-3333-4333-8333-333333333333";
const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";

type Row = Record<string, unknown>;
type Failure = { message: string; code?: string };

/** A small in-memory database with the parts of row security this route depends on. */
let db: {
  budget: string | null;
  role: string;
  timeZone: string | null;
  decisions: Row[];
  historyFailed?: boolean;
  /** Ids in `project_budget_clears`. Undefined is an installation without that table. */
  clears?: string[];
  updateError: Failure | null;
  updateBlocked: boolean;
  insertError: Failure | null;
  insertLosesReply: boolean;
  /** Runs just before the budget write, as another person's save would. */
  beforeUpdate: (() => void) | null;
};

function query(table: string) {
  const filters: Row = {};
  let operation: { kind: "select" | "update" | "insert"; values?: Row } = { kind: "select" };

  function run(): { data: unknown; error: Failure | null } {
    if (table === "workspace_members") return { data: { workspace_id: WORKSPACE_ID, role: db.role }, error: null };
    if (table === "workspaces") return { data: { time_zone: db.timeZone, home_country_code: null }, error: null };
    if (table === "projects") {
      if (operation.kind === "update") {
        db.beforeUpdate?.();
        db.beforeUpdate = null;
        if (db.updateError) return { data: null, error: db.updateError };
        if (!("budget_amount" in filters)) throw new Error("A budget write must name the budget it replaces.");
        if (db.updateBlocked || filters.budget_amount !== db.budget) return { data: null, error: null };
        db.budget = operation.values!.budget_amount as string | null;
      }
      return {
        data: { id: PROJECT_ID, workspace_id: WORKSPACE_ID, name: "Main Street", budget_amount: db.budget, updated_at: "2026-12-01T00:00:00Z" },
        error: null,
      };
    }
    if (table === "project_decisions") {
      if (operation.kind === "insert") {
        if (db.insertError) return { data: null, error: db.insertError };
        db.decisions.push(operation.values!);
        return db.insertLosesReply ? { data: null, error: { message: "fetch failed" } } : { data: { id: operation.values!.id }, error: null };
      }
      if (filters.project_id) {
        const embeds = String(filters.select).includes("project_budget_clears");
        const worded = 'and(title.like."Project budget of $% cleared",impact_summary.like."No project budget is entered. Approved %")';
        expect(filters).toEqual({
          project_id: PROJECT_ID, status: "approved", limit: 1,
          select: embeds ? "id, project_budget_clears(decision_id)" : "id",
          or: embeds ? `project_budget_clears.not.is.null,${worded}` : worded,
        });
        if (embeds && !db.clears) return { data: null, error: { code: "PGRST200",
          message: "Could not find a relationship between 'project_decisions' and 'project_budget_clears' in the schema cache" } };
        if (db.historyFailed) return { data: null, error: { code: "42501", message: "permission denied" } };
        return { data: db.decisions.find((row) => row.project_id === PROJECT_ID && row.status === "approved"
          && (db.clears?.includes(String(row.id)) || (String(row.title).endsWith(" cleared")
            && String(row.impact_summary).startsWith("No project budget is entered. Approved ")))) ?? null, error: null };
      }
      return { data: db.decisions.find((row) => row.id === filters.id) ?? null, error: null };
    }
    throw new Error(`Unexpected table ${table}`);
  }

  const builder = {
    select: (columns: string) => { filters.select = columns; return builder; },
    or: (filter: string) => { filters.or = filter; return builder; },
    limit: (value: number) => { filters.limit = value; return builder; },
    eq: (column: string, value: unknown) => { filters[column] = value; return builder; },
    is: (column: string, value: unknown) => { filters[column] = value; return builder; },
    update: (values: Row) => { operation = { kind: "update", values }; return builder; },
    insert: (values: Row) => { operation = { kind: "insert", values }; return builder; },
    maybeSingle: async () => run(),
    single: async () => run(),
  };
  return builder;
}

function patch(body: Row, headers: Record<string, string> = {}) {
  return PATCH(
    new NextRequest(`http://localhost/api/projects/${PROJECT_ID}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ projectId: PROJECT_ID }) }
  );
}

/** A save from a page that shows the stored budget. */
function patchCurrent(body: Row, headers: Record<string, string> = {}) {
  return patch({ budgetReplaces: db.budget, ...body }, headers);
}

const APPROVED_CHANGE = { budgetAmount: 560000, budgetChangeReason: "Council added a signal.", budgetApprovedOn: "2026-12-01" };

beforeEach(() => {
  vi.clearAllMocks();
  db = {
    budget: null, role: "member", timeZone: "America/Los_Angeles", decisions: [], updateError: null,
    updateBlocked: false, insertError: null, insertLosesReply: false, beforeUpdate: null,
  };
  rpc.mockReset().mockResolvedValue({ data: null, error: {
    code: "PGRST202", message: "Could not find the function public.clear_project_budget(p_decision, p_from, p_project_id, p_workspace_id) in the schema cache",
  } });
  supabase = { rpc, auth: { getUser: async () => ({ data: { user: { id: USER_ID } } }) }, from: query };
});

describe("project budget", () => {
  it("stores a first budget without a decision", async () => {
    const response = await patchCurrent({ budgetAmount: 500000 });
    expect(response.status).toBe(200);
    expect((await response.json()).project.budget_amount).toBe("500000.00");
    expect(db.budget).toBe("500000.00");
    expect(db.decisions).toEqual([]);
    expect(audit.info).toHaveBeenCalledWith("project_updated", expect.objectContaining({ fields: ["budget_amount"] }));
  });

  it.each([
    [{ budgetAmount: 560000 }],
    [{ budgetAmount: 560000, budgetChangeReason: "Council added a signal." }],
    [{ budgetAmount: 560000, budgetApprovedOn: "2026-12-01" }],
    [{ budgetAmount: 560000, budgetChangeReason: "   ", budgetApprovedOn: "2026-12-01" }],
    [{ budgetAmount: null }],
  ])("refuses to change a budget without both a reason and a date: %j", async (body) => {
    db.budget = "500000.00";
    expect((await patchCurrent(body)).status).toBe(400);
    expect(db.budget).toBe("500000.00");
    expect(db.decisions).toEqual([]);
  });

  it("stores the change with one approved decision", async () => {
    db.budget = "500000.00";
    expect((await patchCurrent(APPROVED_CHANGE)).status).toBe(200);
    expect(db.budget).toBe("560000.00");
    expect(db.decisions).toEqual([
      expect.objectContaining({
        project_id: PROJECT_ID,
        status: "approved",
        title: "Project budget changed from $500,000.00 to $560,000.00",
        rationale: "Council added a signal.",
        impact_summary: "Increase of $60,000.00. Approved December 1, 2026.",
        decided_at: "2026-12-01T20:00:00.000Z",
        created_by: USER_ID,
      }),
    ]);
  });

  it("sends the exact budget and decision together and never writes either twice", async () => {
    db.budget = "500000.05";
    db.updateError = { message: "unexpected separate update" };
    db.insertError = { message: "unexpected separate insert" };
    rpc.mockResolvedValueOnce({ data: { id: PROJECT_ID, budget_amount: null, updated_at: "2026-12-01T00:00:00Z" }, error: null });
    const response = await patchCurrent({ ...APPROVED_CHANGE, budgetAmount: null });
    expect(response.status).toBe(200);
    expect((await response.json()).project.budget_amount).toBeNull();
    expect(rpc).toHaveBeenCalledExactlyOnceWith("clear_project_budget", {
      p_project_id: PROJECT_ID, p_workspace_id: WORKSPACE_ID, p_from: "500000.05",
      p_decision: expect.objectContaining({
        id: expect.any(String), title: "Project budget of $500,000.05 cleared", rationale: APPROVED_CHANGE.budgetChangeReason,
        decided_at: "2026-12-01T20:00:00.000Z", impact_summary: "No project budget is entered. Approved December 1, 2026.",
      }),
    });
    expect(audit.info).toHaveBeenCalledWith("project_updated", expect.objectContaining({ decisionId: rpc.mock.calls[0][1].p_decision.id }));
  });

  it("does not bypass a refusal or overwrite a newer amount through the compatibility path", async () => {
    db.budget = "1.01";
    rpc.mockResolvedValueOnce({ data: null, error: { code: "42501", message: "permission denied" } });
    expect((await patchCurrent({ ...APPROVED_CHANGE, budgetAmount: null })).status).toBe(403);
    expect(db.budget).toBe("1.01");
    rpc.mockImplementationOnce(async () => {
      db.budget = "2.00";
      return { data: null, error: null };
    });
    expect((await patchCurrent({ ...APPROVED_CHANGE, budgetAmount: null })).status).toBe(409);
    expect(db.budget).toBe("2.00");
    expect(db.decisions).toEqual([]);
  });

  it.each([
    ["the reply was lost", { code: "", message: "TypeError: fetch failed" }, /Could not confirm that the budget was cleared\. Reload/],
    ["the database refused", { code: "23505", message: "duplicate key" }, /Failed to save the project budget\. Try again/],
  ])("says what is known about a clear when %s", async (_case, error, message) => {
    db.budget = "1.01";
    rpc.mockResolvedValueOnce({ data: null, error });
    const response = await patchCurrent({ ...APPROVED_CHANGE, budgetAmount: null });
    expect(response.status).toBe(500);
    expect((await response.json()).error).toMatch(message);
  });

  it("finds a recorded clear whatever its title says now and stops on a permission failure", async () => {
    db.clears = ["clear"];
    db.decisions.push({ id: "other", project_id: PROJECT_ID, status: "approved", title: "Unrelated" });
    expect((await patchCurrent({ budgetAmount: 100 })).status).toBe(200);
    db.budget = null;
    db.decisions.push({ id: "clear", project_id: PROJECT_ID, status: "approved", title: "Retitled" });
    expect((await patchCurrent({ budgetAmount: 100 })).status).toBe(400);
    db.historyFailed = true;
    expect((await patchCurrent({ budgetAmount: 100 })).status).toBe(500);
    expect(db.budget).toBeNull();
  });

  it("records a decrease and a cleared budget to the cent", async () => {
    db.budget = "560000.10";
    await patchCurrent({ ...APPROVED_CHANGE, budgetAmount: 500000.05 });
    expect(db.decisions[0].impact_summary).toBe("Decrease of $60,000.05. Approved December 1, 2026.");
    expect((await patchCurrent({ ...APPROVED_CHANGE, budgetAmount: null })).status).toBe(200);
    expect(db.budget).toBeNull();
    expect(db.decisions[1].title).toBe("Project budget of $500,000.05 cleared");
    expect(db.decisions[1].impact_summary).toBe("No project budget is entered. Approved December 1, 2026.");
  });

  it("requires and records approval when entering a budget after a clear", async () => {
    db.budget = "0.00";
    expect((await patchCurrent({ ...APPROVED_CHANGE, budgetAmount: null })).status).toBe(200);
    expect((await patchCurrent({ budgetAmount: 560000 })).status).toBe(400);
    expect((await patchCurrent({ ...APPROVED_CHANGE, budgetApprovedOn: undefined })).status).toBe(400);
    expect(db.budget).toBeNull();
    db.insertError = { message: "write refused" };
    expect((await patchCurrent(APPROVED_CHANGE)).status).toBe(500);
    expect(db.budget).toBeNull();
    db.insertError = null;
    expect((await patchCurrent(APPROVED_CHANGE)).status).toBe(200);
    expect(db.decisions).toHaveLength(2);
    expect(db.decisions[1]).toMatchObject({
      title: "Project budget set to $560,000.00 after clearing", rationale: APPROVED_CHANGE.budgetChangeReason,
      decided_at: "2026-12-01T20:00:00.000Z", impact_summary: "Approved December 1, 2026.",
    });
  });

  it("refuses to guess when budget history is unreadable", async () => {
    db.historyFailed = true;
    expect((await patchCurrent({ budgetAmount: 560000 })).status).toBe(500);
    expect(db.budget).toBeNull();
  });

  it("treats the same amount as no change", async () => {
    db.budget = "500000.00";
    expect((await patchCurrent({ budgetAmount: 500000 })).status).toBe(200);
    expect(db.decisions).toEqual([]);
    expect(audit.info).not.toHaveBeenCalled();
  });

  it("leaves no decision when the budget write fails", async () => {
    db.budget = "500000.00";
    db.updateError = { message: "connection reset" };
    expect((await patchCurrent(APPROVED_CHANGE)).status).toBe(500);
    expect(db.decisions).toEqual([]);

    db.updateError = null;
    db.updateBlocked = true;
    expect((await patchCurrent(APPROVED_CHANGE)).status).toBe(500);
    expect(db.budget).toBe("500000.00");
    expect(db.decisions).toEqual([]);
  });

  it("does not overwrite a budget someone else just changed", async () => {
    db.budget = "500000.00";
    db.beforeUpdate = () => { db.budget = "700000.00"; };
    expect((await patchCurrent(APPROVED_CHANGE)).status).toBe(409);
    expect(db.budget).toBe("700000.00");
    expect(db.decisions).toEqual([]);
  });

  it("puts the budget back when the decision cannot be saved", async () => {
    db.budget = "500000.00";
    db.insertError = { message: "insert refused" };
    const response = await patchCurrent(APPROVED_CHANGE);
    expect(response.status).toBe(500);
    expect((await response.json()).error).toMatch(/budget was not changed/);
    expect(db.budget).toBe("500000.00");
  });

  it("keeps a change whose decision was saved but whose reply was lost", async () => {
    db.budget = "500000.00";
    db.insertLosesReply = true;
    expect((await patchCurrent(APPROVED_CHANGE)).status).toBe(200);
    expect(db.budget).toBe("560000.00");
    expect(db.decisions).toHaveLength(1);
  });

  it("refuses a viewer", async () => {
    db.role = "viewer";
    expect((await patchCurrent({ budgetAmount: 500000 })).status).toBe(403);
    expect(db.budget).toBeNull();
  });

  it.each([
    "x-openplan-assistant-execution-source",
    "x-openplan-assistant-input-hash",
    "x-openplan-assistant-approval-id",
  ])("refuses an assistant request carrying %s", async (header) => {
    expect((await patchCurrent({ budgetAmount: 500000 }, { [header]: "x" })).status).toBe(403);
    expect(db.budget).toBeNull();
  });

  it("refuses a save from a page that showed an older budget", async () => {
    db.budget = "700000.00";
    const response = await patch({ ...APPROVED_CHANGE, budgetReplaces: "500000.00" });
    expect(response.status).toBe(409);
    expect((await response.json()).error).toMatch(/Check the current amount/);
    // Also when the amounts happen to match, or the page showed no budget at all.
    expect((await patch({ ...APPROVED_CHANGE, budgetAmount: 700000, budgetReplaces: "500000.00" })).status).toBe(409);
    expect((await patch({ ...APPROVED_CHANGE, budgetReplaces: null })).status).toBe(409);
    expect(db.budget).toBe("700000.00");
    expect(db.decisions).toEqual([]);

    db.budget = null;
    expect((await patch({ ...APPROVED_CHANGE, budgetReplaces: "500000.00" })).status).toBe(409);
    expect(db.budget).toBeNull();
  });

  it("compares the replaced budget as money, not text", async () => {
    db.budget = "500000.50";
    expect((await patch({ ...APPROVED_CHANGE, budgetReplaces: "500000.5" })).status).toBe(200);
    expect(db.budget).toBe("560000.00");
  });

  it("refuses a budget that does not say what it replaces", async () => {
    const response = await patch({ budgetAmount: 500000 });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("Send the budget this one replaces.");
    expect(db.budget).toBeNull();
  });

  const WHOLE_CENTS = "Enter a budget from 0.01 to 999,999,999,999.99 in whole cents.";
  const REAL_DATE = "Enter a real approval date.";
  // No budget is stored, so no missing reason can refuse these first.
  it.each([
    [{ budgetAmount: 0 }, WHOLE_CENTS],
    [{ budgetAmount: -1 }, WHOLE_CENTS],
    [{ budgetAmount: 1_000_000_000_000 }, WHOLE_CENTS],
    [{ budgetAmount: 1.005 }, WHOLE_CENTS],
    [{ budgetAmount: "500000" }, WHOLE_CENTS],
    [{ ...APPROVED_CHANGE, budgetApprovedOn: "2026-02-30" }, REAL_DATE],
    [{ ...APPROVED_CHANGE, budgetApprovedOn: "0202-12-01" }, REAL_DATE],
    [{ budgetAmount: 500000, name: "Renamed" }, "Save the project budget by itself."],
    [{ budgetAmount: undefined, budgetReplaces: undefined, budgetChangeReason: "No amount" }, "Save the project budget by itself."],
  ])("refuses %j", async (body, message) => {
    const response = await patchCurrent(body);
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe(message);
    expect(db.budget).toBeNull();
  });

  it("refuses an approval date in the future", async () => {
    db.budget = "400000.00";
    const response = await patchCurrent({ ...APPROVED_CHANGE, budgetApprovedOn: "2999-01-01" });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("The approval date cannot be in the future.");
    expect(db.budget).toBe("400000.00");
    expect(db.decisions).toEqual([]);
  });

  it("takes an approval day already begun somewhere when the workspace has no zone of its own", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-24T22:00:00Z"), toFake: ["Date"] });
    try {
      db.timeZone = null;
      db.budget = "400000.00";
      expect((await patchCurrent({ ...APPROVED_CHANGE, budgetApprovedOn: "2026-12-26" })).status).toBe(400);
      expect((await patchCurrent({ ...APPROVED_CHANGE, budgetApprovedOn: "2026-12-25" })).status).toBe(200);
    } finally {
      vi.useRealTimers();
    }
  });

  it("accepts the largest amount the column holds", async () => {
    expect((await patchCurrent({ budgetAmount: 999_999_999_999.99 })).status).toBe(200);
    expect(db.budget).toBe("999999999999.99");
  });
});
