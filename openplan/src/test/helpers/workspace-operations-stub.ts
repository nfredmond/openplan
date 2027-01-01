import { expect } from "vitest";
import type { WorkspaceOperationsSupabaseLike } from "@/lib/operations/workspace-summary";

// Model exact totals independently of the rows returned by a capped read.
// These stubs check query shape. The live tests check database permissions.
type WorkspaceOperationsStubTable =
  | unknown[]
  | { rows?: unknown[]; count?: number | null; error?: { message: string } };

const statusFields = ["id", "status"];
const countedFields: Record<string, string[]> = {
  projects: ["id", "name", "status", "delivery_phase", "updated_at"],
  plans: ["id", "title", "status", "project_id"],
  programs: ["id", "title", "status", "nomination_due_at", "adoption_target_at"],
  funding_opportunities: ["id", "title", "has_source_backed_issuance", "opportunity_status", "decision_state", "expected_award_amount", "closes_at", "decision_due_at", "program_id", "project_id", "updated_at"],
  client_invoices: statusFields,
  data_datasets: statusFields,
  kb_documents: statusFields,
  model_runs: statusFields,
  scenario_sets: statusFields,
  county_runs: ["id", "stage"],
  safety_crash_ingests: [...statusFields, "project_id", "created_at"],
  engagement_campaigns: [...statusFields, "title", "updated_at"],
  funding_awards: ["id", "project_id", "funding_opportunity_id", "awarded_amount", "spending_status", "closure_basis", "closure_released_amount"],
  billing_invoice_records: ["id", "project_id", "funding_award_id", "amount", "status", "retention_amount", "retention_percent", "request_receipts:request_receipt_history"],
  project_funding_profiles: ["project_id", "funding_need_amount", "local_match_need_amount"],
  project_submittals: ["id", "project_id", "submittal_type", "status", "updated_at", "projects!inner(workspace_id)"],
};

export function createWorkspaceOperationsSupabaseStub(
  dataByTable: Record<string, WorkspaceOperationsStubTable>,
  workspaceId = "workspace-1"
) {
  const buildResult = (table: string) => {
    const entry = dataByTable[table];

    if (entry === undefined || Array.isArray(entry)) {
      const rows = entry ?? [];
      return { data: rows, count: rows.length, error: null };
    }

    if (entry.error) {
      return { data: null, count: null, error: entry.error };
    }

    const rows = entry.rows ?? [];
    return { data: rows, count: entry.count === undefined ? rows.length : entry.count, error: null };
  };

  const chain = (table: string) => {
    const filters = new Map<string, unknown>();
    let limit: number | undefined;
    function read() {
      if (countedFields[table]) {
        const scope = table === "project_submittals" ? "projects.workspace_id" : "workspace_id";
        expect(filters.get(scope)).toBe(workspaceId);
        expect(limit).toBe(200);
      }
      if (table === "engagement_items") {
        expect(filters.get("engagement_campaigns.workspace_id")).toBe(workspaceId);
        const status = filters.get("status");
        if (status === "approved") return buildResult("engagement_items.approved" in dataByTable ? "engagement_items.approved" : table);
        expect(status).toEqual(["flagged", "pending"]);
      }
      return buildResult(table);
    }
    const self = {
      eq: (column: string, value: unknown) => { filters.set(column, value); return self; },
      in: (column: string, values: string[]) => { filters.set(column, [...values].sort()); return self; },
      order: () => self,
      limit: (count: number) => { limit = count; return self; },
      maybeSingle: async () => {
        if (table === "workspaces") expect(filters.get("id")).toBe(workspaceId);
        const result = read();
        return { ...result, data: result.data?.[0] ?? null };
      },
      range: () => self,
      then: (
        onfulfilled?: ((value: ReturnType<typeof buildResult>) => unknown) | null,
        onrejected?: ((reason: unknown) => unknown) | null
      ) => Promise.resolve(read()).then(onfulfilled, onrejected),
    };

    return self;
  };

  return {
    from: (table: string) => ({
      select: (columns: string, options?: { count?: string; head?: boolean }) => {
        if (table === "workspaces") expect(columns).toBe("time_zone, home_country_code");
        const fields = countedFields[table];
        if (fields) {
          expect(options?.count).toBe("exact");
          const selected = columns.split(",").map((field) => field.trim());
          expect(selected).toEqual(expect.arrayContaining(fields));
          if (table === "project_submittals" || table === "project_funding_profiles" || table === "funding_opportunities") {
            expect(selected).toHaveLength(fields.length);
          }
        }
        if (table === "engagement_items") {
          expect(options).toMatchObject({ count: "exact", head: true });
          expect(columns.split(",").map((field) => field.trim()).sort()).toEqual(["engagement_campaigns!inner(id)", "id"]);
        }
        return chain(table);
      },
    }),
  } as unknown as WorkspaceOperationsSupabaseLike;
}
