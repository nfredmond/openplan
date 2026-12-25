import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const CYCLE_ID = "44444444-4444-4444-8444-444444444444";
const WORKSPACE_ID = "33333333-3333-4333-8333-333333333333";

let role = "member";
/** Every write the route makes, in order: `table.method`. */
let writes: string[] = [];

const rows: Record<string, unknown[]> = {
  rtp_cycles: [{ id: CYCLE_ID, workspace_id: WORKSPACE_ID, status: "draft", title: "2050 RTP" }],
  reports: [{ id: "report-1", rtp_cycle_id: CYCLE_ID }],
};

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) },
    from: (table: string) => {
      const data = table === "workspace_members" ? [{ workspace_id: WORKSPACE_ID, role }] : rows[table] ?? [];
      const query: Record<string, unknown> = {
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data, error: null }).then(resolve),
      };
      for (const method of ["select", "in", "eq"]) query[method] = () => query;
      for (const method of ["insert", "update", "delete"]) {
        query[method] = () => {
          writes.push(`${table}.${method}`);
          return query;
        };
      }
      return query;
    },
  }),
}));

import { POST } from "@/app/api/rtp-cycles/packet-presets/route";

const reset = () =>
  POST(
    new NextRequest("http://localhost/api/rtp-cycles/packet-presets", {
      method: "POST",
      body: JSON.stringify({ cycleIds: [CYCLE_ID] }),
    })
  );

describe("putting a board packet back to the standard layout", () => {
  beforeEach(() => {
    role = "member";
    writes = [];
  });

  it("replaces the sections and leaves the report, with its file history, alone", async () => {
    expect((await reset()).status).toBe(200);
    expect(writes).toEqual(["report_sections.delete", "report_sections.insert"]);
  });

  it("changes nothing for a viewer", async () => {
    role = "viewer";
    expect((await reset()).status).toBe(403);
    expect(writes).toEqual([]);
  });
});
