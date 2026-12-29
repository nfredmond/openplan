import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/workspace-gis/layers/route";
import { GET as getHistory } from "@/app/api/workspace-gis/layers/[layerId]/route";
import { listWorkspaceGisVersions } from "@/lib/workspace-gis/store";

const membership = vi.fn();
const from = vi.fn();
vi.mock("@/lib/workspaces/current", () => ({ loadCurrentWorkspaceMembership: (...args: unknown[]) => membership(...args) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "viewer" } } }) }, from }),
}));
vi.mock("@/lib/observability/audit", () => ({ createApiAuditLogger: () => ({ error: vi.fn() }) }));

describe("map view catalog", () => {
  it("distinguishes unreadable history from a layer without a saved version", async () => {
    const layerId = "10000000-0000-4000-8000-000000000000";
    from.mockImplementation((table: string) => {
      const query = {
        select: () => query, eq: () => query,
        maybeSingle: async () => ({ data: { id: layerId, workspace_id: "current" }, error: null }),
        order: () => table === "workspace_gis_layer_references" ? { data: [], error: null } : query,
        range: async () => ({ data: null, error: { message: "private database error" } }),
      };
      return query;
    });
    const res = await getHistory(new NextRequest("http://localhost/api/workspace-gis/layers/" + layerId),
      { params: Promise.resolve({ layerId }) });
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("Could not check map layer versions");
  });

  it("returns only the viewer's current workspace, reads past 1,000 and refuses a failed page", async () => {
    from.mockClear();
    const request = new NextRequest("http://localhost/api/workspace-gis/layers?workspaceId=foreign");
    membership.mockResolvedValue({ membership: undefined });
    expect(await (await GET(request)).json()).toEqual({ layers: [] });
    expect(from).not.toHaveBeenCalled();
    membership.mockResolvedValue({ membership: { workspace_id: "current", role: "viewer" } });
    let fail = false;
    from.mockImplementation((table: string) => {
      const history = table === "workspace_gis_layer_versions";
      const filters: unknown[] = [];
      const order: string[] = [];
      const query = {
        select(columns: string) {
          expect(columns).toContain(history ? "layer_id" : "workspace_id");
          expect(columns).toContain("ingest_status");
          return query;
        },
        eq(key: string, value: string) { filters.push([key, value]); return query; },
        is(key: string, value: null) { filters.push([key, value]); return query; },
        order(key: string) { order.push(key); return query; },
        async range(start: number, end: number) {
          expect(order).toEqual(history ? ["version_number", "id"] : ["sort_order", "created_at", "id"]);
          expect(filters).toEqual(history ? [["layer_id", "a"]] : [["workspace_id", "current"], ["archived_at", null]]);
          if (fail && start) return { error: { message: "offline" }, data: null };
          const length = Math.min(end + 1 - start, 333, 1005 - start);
          return { data: Array.from({ length }, (_, i) => ({ id: String(i + start), workspace_id: "current" })), count: 1005, error: null };
        },
      };
      return query;
    });
    const response = await GET(request);
    expect(response.headers.get("cache-control")).toContain("no-store");
    const body = await response.json();
    expect(body.workspaceId).toBe("current");
    expect(body.layers).toHaveLength(1005);
    expect(body.layers[1004].layer.id).toBe("1004");
    const client = { from } as unknown as Parameters<typeof listWorkspaceGisVersions>[0];
    expect((await listWorkspaceGisVersions(client, "a")).versions).toHaveLength(1005);
    fail = true;
    expect((await GET(request)).status).toBe(500);
    expect((await listWorkspaceGisVersions(client, "a")).error).toBeTruthy();
  });
});
