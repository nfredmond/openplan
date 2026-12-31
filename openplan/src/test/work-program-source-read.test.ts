import { expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/programs/[programId]/work-program/reporting/route";
import { authorizeWorkProgram } from "@/lib/programs/work-program/server";
import { createServiceRoleClient } from "@/lib/supabase/server";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/programs/work-program/server", () => ({ authorizeWorkProgram: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createServiceRoleClient: vi.fn() }));
vi.mock("@/lib/assistant/action-approval-server", () => ({ readAssistantExecutionSource: vi.fn() }));
vi.mock("@/lib/observability/audit", () => ({ createApiAuditLogger: () => ({ info: vi.fn() }) }));

const programId = "00000000-0000-4000-8000-000000000001";
const request = () => GET(new NextRequest("http://localhost/api/programs/" + programId + "/work-program/reporting"), { params: Promise.resolve({ programId }) });

function database(role: string, workspace: string, fail = false) {
 const calls: Record<string, string> = {};
 const client = { from(table: string) {
  let range = [0, 0];
  const filters: Record<string, string> = {};
  const query = {
   select(fields: string) { calls[table] = fields; return query; },
   eq(key: string, value: string) { filters[key] = value; return query; },
   order(key: string) { expect(key).toBe("id"); return query; },
   lte() { return query; },
   range(start: number, end: number) { range = [start, end]; return query; },
   single() { return { data: { role }, error: null }; },
   then(resolve: (result: unknown) => unknown) {
    let rows: unknown[] = [];
    if (table === "invoicing_time_entries" || table === "project_spend_entries") {
     if (fail && range[0] >= 1000) return resolve({ error: { message: "Last page failed" }, data: null });
     const key = table === "invoicing_time_entries" ? "workspace_id" : "projects.workspace_id";
     if (filters[key] !== "second") rows = [
      ...Array.from({ length: 1001 }, (_, id) => ({ id, work_program_id: null })),
      { id: 1001, work_program_id: programId }, { id: 1002, work_program_id: "other", notes: "Private charge" },
     ];
    }
    if (table === "work_program_period_reports" && filters.program_id === programId) rows = [{ id: "before", report_kind: "management" }, { id: "skip", report_kind: "reimbursement" }, { id: "after", report_kind: "management", corrects_report_id: "before" }];
    return resolve({ data: rows.slice(range[0], range[1] + 1), error: null });
   },
  };
  return query;
 } };
 vi.mocked(createServiceRoleClient).mockReturnValue(client as never);
 vi.mocked(authorizeWorkProgram).mockResolvedValue({ program: { workspace_id: workspace }, user: { id: "actor" }, supabase: client } as never);
 return calls;
}

it("pages both source types, retaining only unassigned and same-program charges alongside the management issues", async () => {
 const calls = database("admin", "first");
 const result = await (await request()).json();
 for (const items of [result.timeSources, result.spendSources]) {
  expect(items).toHaveLength(1002);
  expect(items.at(-1)).toEqual({ id: 1001, work_program_id: programId });
 }
 expect(JSON.stringify(result)).not.toContain("Private charge");
 expect(result.reports.map((r: { id: string }) => r.id)).toEqual(["before", "after"]);
 expect(calls.work_program_period_reports).toContain("corrects_report_id");
 expect(calls.work_program_actual_versions).toContain("time_entry_id, spend_entry_id");
 expect(calls.invoicing_time_entries).toContain("engagement_id, entry_date, hours, notes, billable, work_program_id");
 expect(calls.project_spend_entries).toContain("project_id, entry_date, amount, description, work_program_id, projects!inner(workspace_id)");
 expect(calls.projects).toBe("id, name");
});

it("scopes both source reads to the approved workspace and skips management reads for a viewer", async () => {
 database("owner", "second");
 expect(await (await request()).json()).toMatchObject({ timeSources: [], spendSources: [] });
 const calls = database("viewer", "first");
 const result = await (await request()).json();
 expect(result).toMatchObject({ canManage: false, canWrite: false });
 expect(calls.workspace_members).toBe("role");
 const member = database("member", "first");
 expect(await (await request()).json()).toMatchObject({ canManage: false, canWrite: true });
 expect(member.invoicing_staff).toBe("id, name, user_id, active");
 for (const key of ["reports", "actuals", "timeSources", "spendSources", "rates"]) expect(result).not.toHaveProperty(key);
 for (const key of ["work_program_period_reports", "invoicing_time_entries", "project_spend_entries"]) expect(calls).not.toHaveProperty(key);
});

it("does not return partial sources after a failed late page", async () => {
 database("owner", "first", true);
 const result = await request();
 expect(result.status).toBe(503);
 expect(await result.json()).not.toHaveProperty("timeSources");
});
