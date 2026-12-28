import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const authGetUserMock = vi.fn();
const fromMock = vi.fn();
const retentionCountsMock = vi.fn();
const projectUpdateMock = vi.fn();
const projectWriteSelectMock = vi.fn();
const loadProjectAccessMock = vi.fn();

const mockAudit = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: authGetUserMock }, from: fromMock, rpc: retentionCountsMock }),
  createServiceRoleClient: () => {
    throw new Error("the project record route must not use the service-role client");
  },
}));

vi.mock("@/lib/observability/audit", () => ({ createApiAuditLogger: () => mockAudit }));

vi.mock("@/lib/programs/api", () => ({
  loadProjectAccess: (...args: unknown[]) => loadProjectAccessMock(...args),
}));

import { DELETE as deleteProject, PATCH as patchProject } from "@/app/api/projects/[projectId]/route";
import { PROJECT_DELETE_RELATIONS } from "@/lib/projects/project-delete-preconditions";

const PROJECT_ID = "33333333-3333-4333-8333-333333333333";
const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";

const params = { params: Promise.resolve({ projectId: PROJECT_ID }) };

function patchRequest(payload: unknown) {
  return new NextRequest(`http://localhost/api/projects/${PROJECT_ID}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

function deleteRequest() {
  return new NextRequest(`http://localhost/api/projects/${PROJECT_ID}`, { method: "DELETE" });
}

/** Counts returned for every relation, overridable per table. */
function withCounts(counts: Record<string, number>, options: { failing?: string[] } = {}) {
  retentionCountsMock.mockImplementation(async (name: string, args: unknown) => {
    expect(name).toBe("read_project_provider_retention_counts");expect(args).toEqual({p_project_id:PROJECT_ID});
    return {data:{assistant_provider_connections:counts.assistant_provider_connections ?? 0,assistant_provider_turns:counts.assistant_provider_turns ?? 0},error:options.failing?.some(table=>table.startsWith("assistant_provider_"))?{message:"Synthetic private count refusal"}:null};
  });
  fromMock.mockImplementation((table: string) => {
    if (table === "projects") {
      return {
        update: (updates: Record<string, unknown>) => {
          projectUpdateMock(updates);
          return ({
          eq: () => ({
            select: (columns: string) => {
              projectWriteSelectMock(columns);
              return ({
              single: async () => ({
                data: {
                  id: PROJECT_ID,
                  name: "Renamed",
                  summary: null,
                  status: "active",
                  plan_type: "corridor_plan",
                  delivery_phase: "scoping",
                  updated_at: "2026-07-28T00:00:00Z",
                  ...updates,
                },
                error: null,
              }),
              });
            },
          }),
          });
        },
        delete: () => ({ eq: () => ({ select: async () => ({ data: [{ id: PROJECT_ID }], error: null }) }) }),
      };
    }

    return {
      select: () => ({
        eq: async () =>
          options.failing?.includes(table)
            ? { count: null, error: { message: "relation does not exist", code: "42P01" } }
            : { count: counts[table] ?? 0, error: null },
      }),
    };
  });
}

describe("project record route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authGetUserMock.mockResolvedValue({ data: { user: { id: USER_ID } } });
    loadProjectAccessMock.mockResolvedValue({
      project: { id: PROJECT_ID, workspace_id: WORKSPACE_ID, name: "Main Street Corridor" },
      membership: { workspace_id: WORKSPACE_ID, role: "member" },
      allowed: true,
      error: null,
    });
    withCounts({});
  });

  describe("PATCH", () => {
    it.each([
      ["999999999999999.99", 200, "999999999999999.99"],
      ["1200000.25", 200, "1200000.25"], ["1000000000000000.01", 400, null],
      ["1.0000000000000001", 400, null], ["1e3", 400, null], ["-0", 400, null],
    ] as const)("validates raw numeric JSON amount %s before rounding", async (token, status, expected) => {
      const request = new NextRequest(`http://localhost/api/projects/${PROJECT_ID}`, {
        method: "PATCH", headers: { "content-type": "application/json" },
        body: `{"estimatedCost":{"amount":${token},"currency":"USD","basisYear":2026}}`,
      });
      const response = await patchProject(request, params);
      expect(response.status).toBe(status);
      if (status === 200) {
        expect(projectUpdateMock).toHaveBeenCalledWith(expect.objectContaining({ estimated_cost_amount: expected, estimated_cost_basis_year: 2026 }));
      } else expect(projectUpdateMock).not.toHaveBeenCalled();
    });

    it("renames a project", async () => {
      const response = await patchProject(patchRequest({ name: "Renamed" }), params);
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toMatchObject({ project: { id: PROJECT_ID } });
    });

    it("records an explicit-currency project estimate without conflating it with the budget", async () => {
      const response = await patchProject(
        patchRequest({
          estimatedCost: { amount: 1_200_000, currency: "cad", basisYear: 2026 },
        }),
        params
      );
      expect(response.status).toBe(200);
      expect(projectUpdateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          estimated_cost_amount: "1200000.00",
          estimated_cost_currency: "CAD",
          estimated_cost_basis_year: 2026,
          estimated_cost_recorded_by: USER_ID,
        })
      );
      expect(projectUpdateMock.mock.calls.at(-1)?.[0]).not.toHaveProperty("budget_amount");
    });

    it.each(["999999999999999.99", "0.01", 1234.56, 1_000_000_000_000_000])("retains exact decimal request and response cents for %s", async amount => {
      const response = await patchProject(patchRequest({ estimatedCost: { amount, currency: "JPY" } }), params);
      expect(response.status).toBe(200);
      const expected = typeof amount === "string" ? amount : amount === 1234.56 ? "1234.56" : "1000000000000000.00";
      expect(projectUpdateMock).toHaveBeenCalledWith(expect.objectContaining({
        estimated_cost_amount: expected, estimated_cost_basis_year: null,
      }));
      expect(projectWriteSelectMock).toHaveBeenCalledWith(expect.stringContaining("estimated_cost_amount::text"));
      expect((await response.json()).project.estimated_cost_amount).toBe(expected);
    });

    it.each(["", " ", "1e3", "12junk", "1,000", "$10", "1 0", "1.001", "-1", "0", 0, -0, 1.001, "1000000000000000.01", null])("refuses invalid estimate %s before any write", async amount => {
      const response = await patchProject(patchRequest({ estimatedCost: { amount, currency: "USD" } }), params);
      expect(response.status).toBe(400);
      expect(projectUpdateMock).not.toHaveBeenCalled();
    });

    it("clears all estimate fields together", async () => {
      const response = await patchProject(patchRequest({ estimatedCost: null }), params);
      expect(response.status).toBe(200);
      expect(projectUpdateMock).toHaveBeenCalledWith({
        estimated_cost_amount: null, estimated_cost_currency: null, estimated_cost_basis_year: null,
        estimated_cost_source_document_id: null, estimated_cost_recorded_by: null, estimated_cost_recorded_at: null,
      });
    });

    it.each(["viewer", "foreign"])("refuses %s estimate changes through existing access", async role => {
      loadProjectAccessMock.mockResolvedValue({
        project: role === "foreign" ? null : { id: PROJECT_ID, workspace_id: WORKSPACE_ID },
        membership: role === "foreign" ? null : { workspace_id: WORKSPACE_ID, role }, allowed: false, error: null,
      });
      const response = await patchProject(patchRequest({ estimatedCost: { amount: "999999999999999.99", currency: "USD" } }), params);
      expect(response.status).toBe(role === "foreign" ? 404 : 403);
      expect(projectUpdateMock).not.toHaveBeenCalled();
    });

    it("refuses a cost source that is not attached to this project", async () => {
      const sourceFilters: Array<[string, unknown]> = [];
      const sourceSelect = vi.fn();
      fromMock.mockImplementation((table: string) => {
        if (table === "kb_documents") {
          const chain = {
            eq: (column: string, value: unknown) => { sourceFilters.push([column, value]); return chain; },
            single: async () => ({ data: null, error: { details: "The result contains 0 rows", code: "PGRST116", message: "no rows" } }),
          };
          return { select: (columns: string) => { sourceSelect(columns); return chain; } };
        }
        if (table === "projects") throw new Error("the project must not be updated");
        throw new Error(`unexpected table ${table}`);
      });

      const response = await patchProject(
        patchRequest({
          estimatedCost: {
            amount: 1_200_000,
            currency: "USD",
            sourceDocumentId: "44444444-4444-4444-8444-444444444444",
          },
        }),
        params
      );
      expect(response.status).toBe(400);
      expect(sourceSelect).toHaveBeenCalledWith("id");
      expect(sourceFilters).toEqual([
        ["id", "44444444-4444-4444-8444-444444444444"],
        ["workspace_id", WORKSPACE_ID], ["project_id", PROJECT_ID],
      ]);
      await expect(response.json()).resolves.toMatchObject({
        error: expect.stringContaining("attached to this project"),
      });
    });

    it("gates on the project access matrix", async () => {
      loadProjectAccessMock.mockResolvedValue({
        project: { id: PROJECT_ID, workspace_id: WORKSPACE_ID },
        membership: { workspace_id: WORKSPACE_ID, role: "viewer" },
        allowed: false,
        error: null,
      });

      const response = await patchProject(patchRequest({ name: "Renamed" }), params);
      expect(response.status).toBe(403);
    });

    it("401s an anonymous caller", async () => {
      authGetUserMock.mockResolvedValue({ data: { user: null } });
      const response = await patchProject(patchRequest({ name: "Renamed" }), params);
      expect(response.status).toBe(401);
    });

    it("404s a project that is not visible", async () => {
      loadProjectAccessMock.mockResolvedValue({ project: null, membership: null, allowed: false, error: null });
      const response = await patchProject(patchRequest({ name: "Renamed" }), params);
      expect(response.status).toBe(404);
    });

    it("refuses an empty patch instead of reporting a silent no-op", async () => {
      const response = await patchProject(patchRequest({}), params);
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toMatchObject({
        error: expect.stringContaining("at least one field"),
      });
    });

    it("rejects a status outside the vocabulary with a 400, not a database error", async () => {
      const response = await patchProject(patchRequest({ status: "archived" }), params);
      expect(response.status).toBe(400);
    });

    it.each([
      [{ name: "n".repeat(121) }, "Project name is required and may contain at most 120 characters."],
      [{ summary: "s".repeat(2001) }, "Project description may contain at most 2,000 characters."],
      [{ status: "archived" }, "Project status must be one of: draft, active, on_hold, complete."],
    ])("names the field and the reason when it refuses %j", async (body, error) => {
      const response = await patchProject(patchRequest(body), params);
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toEqual({ error });
    });

    it("accepts clearing the summary but not clearing a vocabulary field", async () => {
      expect((await patchProject(patchRequest({ summary: null }), params)).status).toBe(200);
      expect((await patchProject(patchRequest({ status: null }), params)).status).toBe(400);
    });

    it("preserves uploaded boundary provenance without inventing place identity", async () => {
      const geometry = {
        type: "Polygon",
        coordinates: [[[-121.1, 39.2], [-121, 39.2], [-121, 39.3], [-121.1, 39.2]]],
      };

      const response = await patchProject(
        patchRequest({ place: { mode: "uploaded", geometry } }),
        params
      );

      expect(response.status).toBe(200);
      expect(projectUpdateMock).toHaveBeenCalledWith(
        expect.objectContaining({
          place_source: "uploaded_file",
          place_ref: null,
          place_kind: null,
          place_country_code: null,
          place_subdivision_code: null,
          place_geometry_geojson: geometry,
        })
      );
    });

    it("names the refused write when the update matched no rows", async () => {
      // PGRST116 is PostgREST reporting that the UPDATE changed nothing, not
      // that the server broke. `loadProjectAccess` read this exact row through
      // the caller's client moments earlier, so the honest answer says the write
      // was refused below the application rather than "Failed to update project".
      fromMock.mockImplementation((table: string) => {
        if (table === "projects") {
          return {
            update: () => ({
              eq: () => ({
                select: () => ({
                  single: async () => ({ data: null, error: { details: "The result contains 0 rows", code: "PGRST116", message: "no rows returned" } }),
                }),
              }),
            }),
          };
        }
        return { select: () => ({ eq: async () => ({ count: 0, error: null }) }) };
      });

      const response = await patchProject(patchRequest({ name: "Renamed" }), params);

      expect(response.status).toBe(500);
      await expect(response.json()).resolves.toMatchObject({ error: "The project was not saved" });
      expect(mockAudit.error).toHaveBeenCalledWith(
        "project_update_matched_no_rows",
        expect.objectContaining({ projectId: PROJECT_ID, workspaceId: WORKSPACE_ID })
      );
    });
  });

  describe("DELETE", () => {
    it("deletes a project that carries nothing", async () => {
      const response = await deleteProject(deleteRequest(), params);
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toMatchObject({ deleted: { id: PROJECT_ID } });
    });

    it("refuses a project that carries work, and names it", async () => {
      withCounts({ reports: 2, model_runs: 1 });

      const response = await deleteProject(deleteRequest(), params);
      expect(response.status).toBe(409);

      const body = (await response.json()) as {
        blockers: Array<{ table: string; count: number; href: string }>;
        alternative: string;
      };
      expect(body.blockers.map((blocker) => blocker.table)).toEqual(["reports", "model_runs"]);
      expect(body.alternative).toContain("status to complete");
    });

    it("refuses hardest when a funder-facing invoice is attached", async () => {
      withCounts({ billing_invoice_records: 1 });

      const response = await deleteProject(deleteRequest(), params);
      expect(response.status).toBe(409);

      const body = (await response.json()) as {
        headline: string;
        blockers: Array<{ severity: string }>;
      };
      expect(body.blockers[0]?.severity).toBe("blocking");
      expect(body.headline).toContain("meant to outlive");
    });

    it("refuses rather than guesses when a relation cannot be counted", async () => {
      // A table the caller cannot read is not a table that is empty. Deleting on
      // an incomplete count is how work disappears without anyone being told.
      withCounts({}, { failing: ["reports"] });

      const response = await deleteProject(deleteRequest(), params);
      expect(response.status).toBe(503);
      await expect(response.json()).resolves.toMatchObject({ unreadable: ["reports"] });
    });

    it("counts every known relation before allowing a delete", async () => {
      const counted: string[] = [];
      fromMock.mockImplementation((table: string) => {
        if (table === "projects") return { delete: () => ({ eq: () => ({ select: async () => ({ data: [{ id: PROJECT_ID }], error: null }) }) }) };
        counted.push(table);
        return { select: () => ({ eq: async () => ({ count: 0, error: null }) }) };
      });

      await deleteProject(deleteRequest(), params);

      expect(counted.sort()).toEqual(PROJECT_DELETE_RELATIONS.filter(r => !r.privateProviderHistory).map((r) => r.table).sort());
      expect(retentionCountsMock).toHaveBeenCalledWith("read_project_provider_retention_counts", {p_project_id:PROJECT_ID});
    });

    it("does not claim success when the delete removed no rows", async () => {
      // Before 20260728000008 the projects table had no DELETE policy, so RLS
      // filtered every row out and `DELETE ... WHERE id = $1` succeeded while
      // changing nothing. Reporting "deleted" there is worse than failing.
      fromMock.mockImplementation((table: string) => {
        if (table === "projects") {
          return { delete: () => ({ eq: () => ({ select: async () => ({ data: [], error: null }) }) }) };
        }
        return { select: () => ({ eq: async () => ({ count: 0, error: null }) }) };
      });

      const response = await deleteProject(deleteRequest(), params);
      expect(response.status).toBe(500);
      await expect(response.json()).resolves.toMatchObject({
        error: "Project was not deleted",
      });
    });

    it("gates deletion on the same write action as editing", async () => {
      loadProjectAccessMock.mockResolvedValue({
        project: { id: PROJECT_ID, workspace_id: WORKSPACE_ID },
        membership: { workspace_id: WORKSPACE_ID, role: "viewer" },
        allowed: false,
        error: null,
      });

      const response = await deleteProject(deleteRequest(), params);
      expect(response.status).toBe(403);
      expect(loadProjectAccessMock).toHaveBeenCalledWith(
        expect.anything(),
        PROJECT_ID,
        USER_ID,
        "programs.write"
      );
    });
  });
});
