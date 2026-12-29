import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({ access: vi.fn(), load: vi.fn(), audit: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/observability/audit", () => ({ createApiAuditLogger: () => mocks.audit }));
vi.mock("@/lib/bca/workbench/access", () => ({ authorizeBcaProject: mocks.access }));
vi.mock("@/lib/safety/bca-evidence-loader", () => ({ loadBcaSafetyPlanOffers: mocks.load }));
import { GET } from "@/app/api/projects/[projectId]/bca-analyses/safety/route";

const PROJECT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const WORKSPACE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const INGEST = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const USER = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const supabase = {};
const ask = (query: string) => GET(
  new NextRequest(`http://localhost/api/projects/${PROJECT}/bca-analyses/safety${query}`),
  { params: Promise.resolve({ projectId: PROJECT }) },
);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.access.mockResolvedValue({ supabase, project: { workspace_id: WORKSPACE }, user: { id: USER } });
});

it("counts the chosen acquisition in the project's own workspace, for a reader of the project", async () => {
  const read = { status: "read", plans: [], plansNotShown: 0 };
  mocks.load.mockResolvedValue(read);
  const response = await ask(`?ingestId=${INGEST}`);
  expect([response.status, await response.json()]).toEqual([200, read]);
  expect(mocks.access).toHaveBeenCalledWith(PROJECT, false);
  expect(mocks.load).toHaveBeenCalledWith(supabase, { workspaceId: WORKSPACE, projectId: PROJECT, ingestId: INGEST });
});

it("reads nothing for a person without access, or without a usable acquisition id", async () => {
  mocks.access.mockResolvedValueOnce({ error: NextResponse.json({ error: "denied" }, { status: 403 }) });
  expect((await ask(`?ingestId=${INGEST}`)).status).toBe(403);
  expect((await ask("")).status).toBe(400);
  expect((await ask("?ingestId=1")).status).toBe(400);
  expect(mocks.load).not.toHaveBeenCalled();
});

it("says a failed read failed", async () => {
  mocks.load.mockResolvedValue({ status: "failed" });
  const response = await ask(`?ingestId=${INGEST}`);
  expect([response.status, await response.json()]).toEqual([503, { error: "Saved safety plans could not be read. Try again." }]);
});

it("records who asked, and tells an uncounted acquisition from a counted one", async () => {
  const plan = (status: string) => ({ status, ingestId: INGEST });
  const read = async (plans: unknown[]) => { mocks.load.mockResolvedValueOnce({ status: "read", plans, plansNotShown: 0 }); await ask(`?ingestId=${INGEST}`); };
  const about = { projectId: PROJECT, ingestId: INGEST, workspaceId: WORKSPACE, userId: USER };
  await read([{ status: "not_counted", ingestId: PROJECT }]);
  expect(mocks.audit.info.mock.calls).toEqual([["bca_safety_counts_no_plan", about]]);
  await read([plan("ready"), plan("ready")]);
  expect(mocks.audit.info).toHaveBeenLastCalledWith("bca_safety_counts_read", { ...about, plans: 2 });
  await read([plan("unavailable")]);
  expect(mocks.audit.warn.mock.calls).toEqual([["bca_safety_counts_unavailable", { ...about, unavailable: 1 }]]);
});
