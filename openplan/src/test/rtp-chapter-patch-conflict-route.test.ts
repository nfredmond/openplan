import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ client: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.client }));
vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

import { PATCH } from "@/app/api/rtp-cycles/[rtpCycleId]/chapters/[chapterId]/route";

const CYCLE = "11111111-1111-4111-8111-111111111111";
const CHAPTER = "22222222-2222-4222-8222-222222222222";
const WORKSPACE = "33333333-3333-4333-8333-333333333333";
const T1 = "2026-12-24T18:00:00.123456+00:00";

type Row = Record<string, unknown>;
let row: Row;
let role: string;
let writesRefused: boolean;
let saves: number;

/**
 * One stored chapter. An update applies only when every filter matches, and
 * moves `updated_at` the way the table's trigger does.
 */
function from(table: string) {
  if (table !== "rtp_cycle_chapters" && table !== "workspace_members") throw new Error(`Unexpected table ${table}`);
  const filters: Array<[string, unknown]> = [];
  let changes: Row | null = null;
  const run = () => {
    if (table === "workspace_members") return { workspace_id: WORKSPACE, role };
    const matches = filters.every(([column, value]) => row[column] === value);
    if (!matches || (changes && writesRefused)) return null;
    if (changes) {
      saves += 1;
      row = { ...row, ...changes, updated_at: `2026-12-24T19:00:00.00000${saves}+00:00` };
    }
    return { ...row };
  };
  const query = {
    select: () => query,
    update: (values: Row) => { changes = values; return query; },
    eq: (column: string, value: unknown) => { filters.push([column, value]); return query; },
    match: (values: Row) => { filters.push(...Object.entries(values)); return query; },
    maybeSingle: async () => ({ data: run(), error: null }),
    single: async () => {
      const data = run();
      return data
        ? { data, error: null }
        : { data: null, error: { code: "PGRST116", message: "no rows", details: "The result contains 0 rows" } };
    },
  };
  return query;
}

async function patch(body: Row) {
  const response = await PATCH(
    new NextRequest("http://localhost/", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ rtpCycleId: CYCLE, chapterId: CHAPTER }) }
  );
  return { status: response.status, body: await response.json() };
}

describe("saving an RTP chapter two people have open", () => {
  beforeEach(() => {
    row = {
      id: CHAPTER, workspace_id: WORKSPACE, rtp_cycle_id: CYCLE, title: "Policy element",
      status: "in_progress", summary: "Goals.", guidance: null, content_markdown: "First text.", updated_at: T1,
    };
    role = "member";
    writesRefused = false;
    saves = 0;
    mocks.client.mockResolvedValue({
      auth: { getUser: async () => ({ data: { user: { id: "44444444-4444-4444-8444-444444444444" } } }) },
      from,
    });
  });

  it("refuses the second save, keeps the first, and returns what is stored", async () => {
    const first = await patch({ contentMarkdown: "Text from A.", expectedUpdatedAt: T1 });
    expect(first.status).toBe(200);

    const second = await patch({ contentMarkdown: "Text from B.", expectedUpdatedAt: T1 });
    expect(second.status).toBe(409);
    expect(second.body.error).toMatch(/changed after you opened it/);
    expect(second.body.chapter).toMatchObject({ content_markdown: "Text from A.", updated_at: first.body.chapter.updated_at });
    expect(row.content_markdown).toBe("Text from A.");
  });

  it("saves twice in a row from one editor that uses the returned timestamp", async () => {
    const first = await patch({ contentMarkdown: "One.", expectedUpdatedAt: T1 });
    const second = await patch({ contentMarkdown: "Two.", expectedUpdatedAt: first.body.chapter.updated_at });
    expect(second.status).toBe(200);
    expect(row).toMatchObject({ content_markdown: "Two.", title: "Policy element", summary: "Goals." });
  });

  it("does not call a refused write a conflict", async () => {
    writesRefused = true;
    const result = await patch({ contentMarkdown: "Text.", expectedUpdatedAt: T1 });
    expect(result.status).toBe(500);
    expect(result.body.chapter).toBeUndefined();
  });

  it("refuses a request that changes nothing, a bad timestamp, and a viewer", async () => {
    expect((await patch({ expectedUpdatedAt: T1 })).status).toBe(400);
    expect((await patch({ title: "New", expectedUpdatedAt: "yesterday" })).status).toBe(400);
    role = "viewer";
    expect((await patch({ title: "New", expectedUpdatedAt: T1 })).status).toBe(403);
    expect(saves).toBe(0);
  });
});
