import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * Replacing a leaked public link, for a plan and for a measure fund. Both
 * routes run their own role check and then the same token write, so every case
 * runs against both.
 */

const RECORD_ID = "11111111-1111-4111-8111-111111111111";
const WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";
const OLD_TOKEN = "0123456789abcdef0123456789abcdef01234567";

type WriteResult = { data: Array<Record<string, unknown>> | null; error: { message: string; code?: string } | null };

let user: { id: string } | null;
let role: string | null;
let record: Record<string, unknown> | null;
let writeResults: WriteResult[];
let writes: Array<{ table: string; row: Record<string, unknown>; filters: Record<string, unknown> }>;

const mockAudit = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

function read(rows: Record<string, unknown> | null) {
  const result = { data: rows, error: null };
  const node = {
    // A row is returned only to a filter it matches, so a route that scoped by
    // the wrong workspace reads nothing.
    eq: (column: string, value: unknown) => read(rows && column in rows && rows[column] !== value ? null : rows),
    single: async () => (rows ? result : { data: null, error: { message: "no rows" } }),
    maybeSingle: async () => result,
  };
  return node;
}

const fromMock = vi.fn((table: string) => ({
  select: () =>
    read(table === "workspace_members" ? (role ? { workspace_id: WORKSPACE_ID, user_id: USER_ID, role } : null) : record),
  update: (row: Record<string, unknown>) => {
    const write = { table, row, filters: {} as Record<string, unknown> };
    writes.push(write);
    const node = {
      eq: (column: string, value: unknown) => {
        write.filters[column] = value;
        return node;
      },
      // Like the database, the write changes the row only if every filter still matches it.
      select: async () =>
        writeResults.shift() ??
        (Object.entries(write.filters).every(([column, value]) => record?.[column] === value)
          ? { data: [{ id: RECORD_ID, public_share_enabled: record?.public_share_enabled }], error: null }
          : { data: [], error: null }),
    };
    return node;
  },
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user } }) }, from: fromMock }),
}));
vi.mock("@/lib/observability/audit", () => ({ createApiAuditLogger: () => mockAudit }));
vi.mock("@/lib/workspaces/current", async (importOriginal) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  loadCurrentWorkspaceMembership: async () => ({ membership: role ? { workspace_id: WORKSPACE_ID, role } : undefined }),
}));

import { POST as replaceMeasureLink } from "@/app/api/measures/[measureId]/share-token/route";
import { POST as replacePlanLink } from "@/app/api/rtp-cycles/[rtpCycleId]/share-token/route";

const ROUTES = [
  {
    name: "a plan",
    table: "rtp_cycles",
    publicPath: "/plan/",
    send: (body: unknown = { currentToken: OLD_TOKEN }) =>
      replacePlanLink(new NextRequest(`http://localhost/api/rtp-cycles/${RECORD_ID}/share-token`, { method: "POST", body: JSON.stringify(body) }), {
        params: Promise.resolve({ rtpCycleId: RECORD_ID }),
      }),
  },
  {
    name: "a measure fund",
    table: "measure_funds",
    publicPath: "/measure/",
    send: (body: unknown = { currentToken: OLD_TOKEN }) =>
      replaceMeasureLink(new NextRequest(`http://localhost/api/measures/${RECORD_ID}/share-token`, { method: "POST", body: JSON.stringify(body) }), {
        params: Promise.resolve({ measureId: RECORD_ID }),
      }),
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  user = { id: USER_ID };
  role = "member";
  record = { id: RECORD_ID, workspace_id: WORKSPACE_ID, public_share_enabled: true, public_share_token: OLD_TOKEN };
  writeResults = [];
  writes = [];
});

describe.each(ROUTES)("replacing the public link of $name", ({ table, publicPath, send }) => {
  it("saves a new token on that record in the caller's workspace, and changes nothing else", async () => {
    const response = await send();
    const body = (await response.json()) as { enabled: boolean; token: string; shareUrl: string | null };

    expect(response.status).toBe(200);
    expect(body.token).toMatch(/^[a-z0-9]{28}$/);
    expect(body.token).not.toBe(OLD_TOKEN);
    expect(body).toEqual({ enabled: true, token: body.token, shareUrl: `${publicPath}${body.token}` });
    // The token is the only column written, so the page is never published or taken down here.
    expect(writes).toEqual([
      { table, row: { public_share_token: body.token }, filters: { id: RECORD_ID, workspace_id: WORKSPACE_ID, public_share_token: OLD_TOKEN } },
    ]);
  });

  it("leaves an unpublished page unpublished", async () => {
    record!.public_share_enabled = false;
    const response = await send();
    const body = (await response.json()) as { enabled: boolean; token: string; shareUrl: string | null };

    expect(response.status).toBe(200);
    expect(body.enabled).toBe(false);
    expect(body.shareUrl).toBeNull();
    expect(writes[0].row).toEqual({ public_share_token: body.token });
  });

  it.each([["a viewer", "viewer"], ["someone outside the workspace", null]])("refuses %s and writes nothing", async (_who, as) => {
    role = as;
    expect((await send()).status).toBe(403);
    expect(writes).toHaveLength(0);
  });

  it("refuses a signed-out caller", async () => {
    user = null;
    expect((await send()).status).toBe(401);
    expect(writes).toHaveLength(0);
  });

  it("answers 404 for a record that is not in the caller's workspace", async () => {
    record = null;
    expect((await send()).status).toBe(404);
    expect(writes).toHaveLength(0);
  });

  it("tries a fresh token when the first one is already taken", async () => {
    writeResults = [{ data: null, error: { message: "duplicate key", code: "23505" } }];
    const response = await send();
    const body = (await response.json()) as { token: string };

    expect(response.status).toBe(200);
    expect(writes).toHaveLength(2);
    expect(writes[1].row.public_share_token).not.toBe(writes[0].row.public_share_token);
    expect(body.token).toBe(writes[1].row.public_share_token);
  });

  it("gives up without a token when every try collides", async () => {
    const taken = { data: null, error: { message: "duplicate key", code: "23505" } };
    writeResults = [taken, taken, taken];
    const response = await send();

    expect(response.status).toBe(500);
    expect(writes).toHaveLength(3);
    expect(await response.json()).toEqual({ error: "Failed to replace the public link" });
  });

  it("does not report a new link when the write changed no row", async () => {
    writeResults = [{ data: [], error: null }];
    const response = await send();

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: "The link was not replaced. The current link still works. Reload the page and try again.",
    });
    expect(mockAudit.info).not.toHaveBeenCalled();
  });

  it("keeps a link a colleague made after this person opened the page", async () => {
    // Two people had the old link on screen. The first replaced it and sent the new one out.
    record!.public_share_token = "colleaguesnewlink0123456789ab";
    const response = await send({ currentToken: OLD_TOKEN });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: "Someone else replaced this link. Check the current link before replacing it.",
      token: record!.public_share_token, enabled: true,
    });
    expect(JSON.stringify(mockAudit.warn.mock.calls)).not.toContain(record!.public_share_token);
    expect(writes[0].filters.public_share_token).toBe(OLD_TOKEN);
    expect(mockAudit.info).not.toHaveBeenCalled();
  });

  it.each([["no link named", {}], ["nothing sent", null], ["an empty link", { currentToken: "" }]])("writes nothing with %s", async (_case, body) => {
    expect((await send(body)).status).toBe(400);
    expect(writes).toHaveLength(0);
  });

  it("reports a failed write once, without retrying", async () => {
    writeResults = [{ data: null, error: { message: "failed to write " + OLD_TOKEN } }];
    const response = await send();

    expect(response.status).toBe(500);
    expect(writes).toHaveLength(1);
    expect(JSON.stringify(mockAudit.error.mock.calls)).not.toContain(OLD_TOKEN);
    expect(await response.json()).toEqual({ error: "Failed to replace the public link" });
  });

  it("records who replaced the link and never the token", async () => {
    writeResults = [{ data: null, error: { message: "duplicate key", code: "23505" } }];
    await send();

    expect(mockAudit.info).toHaveBeenCalledWith("replaced", { id: RECORD_ID, workspaceId: WORKSPACE_ID, userId: USER_ID });
    const logged = JSON.stringify([mockAudit.info.mock.calls, mockAudit.warn.mock.calls, mockAudit.error.mock.calls]);
    for (const write of writes) expect(logged).not.toContain(write.row.public_share_token as string);
    expect(logged).not.toContain(OLD_TOKEN);
  });
});
