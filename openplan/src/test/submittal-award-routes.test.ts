import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * NAMING THE AWARD A SUBMITTAL WENT OUT UNDER, on both record routes.
 *
 * Both routes check before saving, including on older installations. The
 * fake applies every `eq` to the award rows, so dropping the project or the
 * workspace from the check lets one of the two foreign awards through.
 */
const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const RECORD_ID = "aaaa1111-3333-4333-8333-333333333333";
const WORKSPACE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OWN = "a0000000-0000-4000-8000-000000000001";
const OTHER_PROJECT = "a0000000-0000-4000-8000-000000000002";
const OTHER_WORKSPACE = "a0000000-0000-4000-8000-000000000003";

const AWARDS = [
  { id: OWN, project_id: PROJECT_ID, workspace_id: WORKSPACE_ID },
  { id: OTHER_PROJECT, project_id: "22222222-2222-4222-8222-222222222222", workspace_id: WORKSPACE_ID },
  { id: OTHER_WORKSPACE, project_id: PROJECT_ID, workspace_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" },
];

let moved = false;
let role = "member";
let managedOrigin: string | null = null;
let awardReadError: { message: string } | null = null;
let writes: Record<string, unknown>[] = [];

function chain(answer: (filters: Record<string, unknown>) => unknown) {
  const filters: Record<string, unknown> = {};
  const self: Record<string, unknown> = {};
  for (const method of ["is", "select"]) self[method] = () => self;
  self.eq = (column: string, value: unknown) => {
    filters[column] = value;
    return self;
  };
  self.match = (values: Record<string, unknown>) => {
    Object.assign(filters, values);
    return self;
  };
  self.single = async () => answer(filters);
  self.maybeSingle = async () => answer(filters);
  return self;
}

const write = (values: Record<string, unknown>) => {
  writes.push(values);
  if (moved) return chain(() => ({ data: null, error: { code: "23503", message: "Choose an award recorded on this project." } }));
  return chain(() => ({ data: { id: RECORD_ID, ...values }, error: null }));
};

const from = (table: string) => {
  if (table === "projects") return { select: () => chain(() => ({ data: { id: PROJECT_ID, workspace_id: WORKSPACE_ID, name: "Corridor" }, error: null })) };
  if (table === "workspace_members") return { select: () => chain(() => ({ data: { role }, error: null })) };
  if (table === "funding_awards") {
    return {
      select: () =>
        chain((filters) =>
          awardReadError
            ? { data: null, error: awardReadError }
            : { data: AWARDS.find((award) => Object.entries(filters).every(([column, value]) => award[column as "id"] === value)) ?? null, error: null }
        ),
    };
  }
  if (table === "project_submittals") {
    return {
      select: () => chain(() => ({ data: { id: RECORD_ID, project_id: PROJECT_ID, funding_award_id: OWN, handoff_origin_revision_id: managedOrigin }, error: null })),
      insert: write,
      update: write,
    };
  }
  throw new Error(`Unexpected table: ${table}`);
};

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "33333333-3333-4333-8333-333333333333" } } }) }, from }),
  createServiceRoleClient: () => ({ from: () => ({ insert: async () => ({ error: null }) }) }),
}));
vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

import { POST } from "@/app/api/projects/[projectId]/records/route";
import { PATCH } from "@/app/api/projects/[projectId]/records/[recordId]/route";

const ASSISTANT = { "x-openplan-assistant-execution-source": "planner_agent_quick_link" };

function request(method: string, body: unknown, headers: Record<string, string>) {
  return new NextRequest("http://localhost/api/projects/p/records", {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

const save = {
  create: (fundingAwardId: string | null, headers = {}) =>
    POST(request("POST", { recordType: "submittal", title: "Quarterly report", fundingAwardId }, headers), {
      params: Promise.resolve({ projectId: PROJECT_ID }),
    }),
  edit: (fundingAwardId: string | null, headers = {}) =>
    PATCH(request("PATCH", { recordType: "submittal", fundingAwardId }, headers), {
      params: Promise.resolve({ projectId: PROJECT_ID, recordId: RECORD_ID }),
    }),
};

beforeEach(() => {
  moved = false;
  role = "member";
  managedOrigin = null;
  awardReadError = null;
  writes = [];
});

describe.each(["create", "edit"] as const)("%s a submittal under an award", (mode) => {
  it("saves an award of the same project and workspace", async () => {
    const response = await save[mode](OWN);
    expect(response.status).toBe(mode === "create" ? 201 : 200);
    expect(writes).toEqual([expect.objectContaining({ funding_award_id: OWN })]);
  });

  it.each([
    ["another project", OTHER_PROJECT],
    ["another workspace", OTHER_WORKSPACE],
    ["nowhere", "a0000000-0000-4000-8000-000000000009"],
  ])("refuses an award from %s and writes nothing", async (_where, awardId) => {
    const response = await save[mode](awardId);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Choose an award recorded on this project." });
    expect(writes).toEqual([]);
  });

  it("shows the same refusal if the award moved between the check and the write", async () => {
    moved = true;
    const response = await save[mode](OWN);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Choose an award recorded on this project." });
  });

  it("refuses rather than guesses when the award cannot be read", async () => {
    awardReadError = { message: "connection reset" };
    expect((await save[mode](OWN)).status).toBe(503);
    expect(writes).toEqual([]);
  });

  it("refuses a viewer and an assistant request", async () => {
    expect((await save[mode](OWN, ASSISTANT)).status).toBe(403);
    role = "viewer";
    expect((await save[mode](OWN)).status).toBe(403);
    expect(writes).toEqual([]);
  });

  it("saves No award without looking one up", async () => {
    awardReadError = { message: "must not be read" };
    expect((await save[mode](null)).status).toBe(mode === "create" ? 201 : 200);
    expect(writes).toHaveLength(1);
    expect(writes[0].funding_award_id ?? null).toBeNull();
  });
});

it("clears a saved award, and leaves it alone when the edit does not name it", async () => {
  await save.edit(null);
  expect(writes[0]).toHaveProperty("funding_award_id", null);
  await PATCH(request("PATCH", { recordType: "submittal", title: "Renamed" }, {}), {
    params: Promise.resolve({ projectId: PROJECT_ID, recordId: RECORD_ID }),
  });
  expect(writes[1]).not.toHaveProperty("funding_award_id");
});

it("keeps the award on a submittal the award terms made", async () => {
  managedOrigin = "99999999-9999-4999-8999-999999999999";
  for (const awardId of [null, OWN]) expect((await save.edit(awardId)).status).toBe(409);
  expect(writes).toEqual([]);
});
