import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * The rate table list is a price list: hours are priced from it. A single read
 * stops at the server's row limit with no error, so the list reads every page
 * and answers 500 when it cannot finish.
 */

const WORKSPACE = "550e8400-e29b-41d4-a716-446655440000";
const SERVER_PAGE = 300;

let tables: Array<{ id: string; updated_at: string }>;
let failAt: number | null;
let filters: Array<[string, unknown]>;

vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) },
    from: (table: string) => {
      if (table === "workspace_members") {
        return { select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { workspace_id: WORKSPACE, role: "member" }, error: null }) }) }) }) };
      }
      if (table === "invoicing_rate_entries") {
        return { select: (columns: string) => {
          expect(columns).toBe("id, rate_table_id, labor_category, hourly_rate");
          return { in: (key: string, ids: string[]) => {
            expect(key).toBe("rate_table_id");
            expect(ids.length).toBeLessThanOrEqual(100);
            const rows = ids.includes("table-1002") ? Array.from({ length: 301 }, (_, i) => ({
              id: String(i), rate_table_id: "table-1002", labor_category: "Category " + i, hourly_rate: 150,
            })) : [];
            return { order: () => ({ range: async (from: number) => ({
              data: rows.slice(from, from + SERVER_PAGE), error: null,
            }) }) };
          } };
        } };
      }
      expect(table).toBe("invoicing_rate_tables");
      const query = {
        eq: (column: string, value: unknown) => { filters.push([column, value]); return query; },
        order: (column: string) => { expect(column).toBe("id"); return query; },
        range: async (from: number, to: number) =>
          failAt !== null && from >= failAt
            ? { data: null, error: { message: "connection reset" } }
            : { data: tables.slice(from, Math.min(to + 1, from + SERVER_PAGE)), error: null },
        // A read that does not page is cut off at the server's limit.
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: tables.slice(0, SERVER_PAGE), error: null }).then(resolve),
      };
      return { select: () => query };
    },
  }),
}));

import { GET } from "@/app/api/invoicing/rate-tables/route";

const list = () => GET(new NextRequest(`http://localhost/api/invoicing/rate-tables?workspaceId=${WORKSPACE}`));

beforeEach(() => {
  failAt = null;
  filters = [];
  tables = Array.from({ length: 1003 }, (_, i) => ({
    id: `table-${String(i).padStart(4, "0")}`,
    updated_at: new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString(),
  }));
});

describe("GET /api/invoicing/rate-tables", () => {
  it("lists every table of the workspace, newest edit first", async () => {
    const response = await list();
    expect(response.status).toBe(200);
    const { rateTables } = (await response.json()) as { rateTables: Array<{ id: string }> };
    expect(rateTables).toHaveLength(1003);
    expect(rateTables[0]).toMatchObject({ invoicing_rate_entries: expect.arrayContaining([expect.objectContaining({ id: "300", hourly_rate: 150 })]) });
    expect(rateTables[0].id).toBe("table-1002");
    expect(rateTables.at(-1)!.id).toBe("table-0000");
    expect(filters).toContainEqual(["workspace_id", WORKSPACE]);
  });

  it("answers 500 instead of a shorter list when a later page fails", async () => {
    failAt = 600;
    const response = await list();
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Failed to load rate tables" });
  });
});
