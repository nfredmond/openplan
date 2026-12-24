import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * An award may name only an opportunity and a program in its project's
 * workspace, and a map layer only a project in its own. The database keeps
 * plain foreign keys here, so the routes are the check. The fake below answers
 * reads from real rows by id and records every write.
 *
 * Blind category: a direct Data API insert, which these routes do not see.
 */

vi.mock("server-only", () => ({}));

const WORKSPACE = "33333333-3333-4333-8333-333333333333";
const ELSEWHERE = "99999999-9999-4999-8999-999999999999";
const PROJECT = "44444444-4444-4444-8444-444444444444";
const LAYER = "11111111-1111-4111-8111-111111111111";
const id = (n: number) => `a0000000-0000-4000-8000-00000000000${n}`;
const UNKNOWN = id(9);

type Row = Record<string, unknown> & { id: string };
const tables: Record<string, Row[]> = {
  funding_opportunities: [
    { id: id(1), workspace_id: WORKSPACE, project_id: PROJECT },
    { id: id(2), workspace_id: WORKSPACE, project_id: null },
    { id: id(3), workspace_id: WORKSPACE, project_id: id(8) },
    { id: id(4), workspace_id: ELSEWHERE, project_id: null },
  ],
  programs: [
    { id: id(5), workspace_id: WORKSPACE },
    { id: id(6), workspace_id: ELSEWHERE },
  ],
  projects: [
    { id: PROJECT, workspace_id: WORKSPACE },
    { id: id(7), workspace_id: ELSEWHERE },
  ],
};
let failing: string | null = null;
const writes: Array<{ table: string; values: Record<string, unknown> }> = [];

function fakeClient() {
  return {
    auth: { getUser: async () => ({ data: { user: { id: "22222222-2222-4222-8222-222222222222" } } }) },
    from(table: string) {
      const saved = (values: Record<string, unknown>) => {
        writes.push({ table, values });
        const answer = async () => ({ data: { id: LAYER, ...values }, error: null });
        const chain = { eq: () => chain, select: () => ({ single: answer, maybeSingle: answer }) };
        return chain;
      };
      return {
        select: () => ({
          eq: (_column: string, value: string) => ({
            maybeSingle: async () =>
              failing === table
                ? { data: null, error: { message: "read failed" } }
                : { data: tables[table]?.find((row) => row.id === value) ?? null, error: null },
          }),
        }),
        insert: saved,
        update: saved,
      };
    },
  };
}

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeClient() }));
vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));
vi.mock("@/lib/programs/api", () => ({
  loadProjectAccess: async () => ({
    project: { id: PROJECT, workspace_id: WORKSPACE },
    membership: { workspace_id: WORKSPACE, role: "member" },
    error: null,
    allowed: true,
  }),
}));
vi.mock("@/lib/grants/award-handoff-server", () => ({ runFundingAwardCloseoutCommand: vi.fn() }));
vi.mock("@/lib/projects/rtp-posture-writeback", () => ({
  rebuildProjectRtpPosture: async () => ({ posture: null, error: null }),
}));
vi.mock("@/lib/workspaces/current", () => ({
  loadCurrentWorkspaceMembership: async () => ({ membership: { workspace_id: WORKSPACE, role: "member" } }),
}));

import { POST as createAward } from "@/app/api/funding-awards/route";
import { POST as createLayer } from "@/app/api/workspace-gis/layers/route";
import { PATCH as changeLayer } from "@/app/api/workspace-gis/layers/[layerId]/route";

const send = (method: string, body: unknown) =>
  new NextRequest("http://localhost/api/test", {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const award = async (linked: Record<string, string>) => {
  const response = await createAward(send("POST", { projectId: PROJECT, title: "Trail award", awardedAmount: 1000, ...linked }));
  return { status: response.status, error: ((await response.json()) as { error?: string }).error };
};

beforeEach(() => {
  failing = null;
  writes.length = 0;
});

describe("an award's linked opportunity and program", () => {
  it("refuses a foreign record and an unknown id with the same answer, and saves nothing", async () => {
    for (const opportunityId of [id(4), UNKNOWN]) {
      expect(await award({ opportunityId })).toEqual({ status: 400, error: "That opportunity is not in this workspace." });
    }
    for (const programId of [id(6), UNKNOWN]) {
      expect(await award({ opportunityId: id(1), programId })).toEqual({ status: 400, error: "That program is not in this workspace." });
    }
    expect(writes).toEqual([]);
  });

  it("refuses an opportunity linked to another project in the same workspace", async () => {
    expect(await award({ opportunityId: id(3) })).toEqual({ status: 400, error: "That opportunity belongs to another project." });
    expect(writes).toEqual([]);
  });

  it("saves this project's opportunity, an unlinked one, and an award with neither link", async () => {
    expect((await award({ opportunityId: id(1), programId: id(5) })).status).toBe(201);
    expect((await award({ opportunityId: id(2) })).status).toBe(201);
    expect((await award({})).status).toBe(201);
    expect(writes.map(({ table, values }) => [table, values.funding_opportunity_id, values.program_id])).toEqual([
      ["funding_awards", id(1), id(5)],
      ["funding_awards", id(2), null],
      ["funding_awards", null, null],
    ]);
  });

  it.each(["funding_opportunities", "programs"])("saves nothing when %s cannot be read", async (table) => {
    failing = table;
    expect((await award({ opportunityId: id(1), programId: id(5) })).status).toBe(503);
    expect(writes).toEqual([]);
  });
});

describe("a map layer's project", () => {
  const create = (projectId: string | null) => createLayer(send("POST", { name: "Bike network", projectId }));
  const change = (projectId: string | null) =>
    changeLayer(send("PATCH", { projectId }), { params: Promise.resolve({ layerId: LAYER }) });

  it.each([["create", create], ["change", change]] as const)("%s refuses a project outside the workspace", async (_name, act) => {
    for (const projectId of [id(7), UNKNOWN]) {
      const response = await act(projectId);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "That project is not in this workspace." });
    }
    failing = "projects";
    expect((await act(PROJECT)).status).toBe(503);
    expect(writes).toEqual([]);

    failing = null;
    expect((await act(PROJECT)).ok).toBe(true);
    expect((await act(null)).ok).toBe(true);
    expect(writes.map(({ values }) => values.project_id)).toEqual([PROJECT, null]);
  });
});
