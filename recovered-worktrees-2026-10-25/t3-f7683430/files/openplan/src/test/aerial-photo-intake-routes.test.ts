import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const fakes = vi.hoisted(() => ({ createClient: vi.fn(), service: vi.fn(), auth: vi.fn(), from: vi.fn(), rpc: vi.fn(),
  audit: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/supabase/server", () => ({ createClient: fakes.createClient, createServiceRoleClient: fakes.service }));
vi.mock("@/lib/observability/audit", () => ({ createApiAuditLogger: () => fakes.audit }));
import { POST as start } from "@/app/api/aerial/missions/[missionId]/imagery/uploads/start/route";
import { POST as complete } from "@/app/api/aerial/missions/[missionId]/imagery/uploads/[intakeId]/complete/route";
import { DELETE as cancel } from "@/app/api/aerial/missions/[missionId]/imagery/uploads/[intakeId]/route";
import { GET as sweep } from "@/app/api/cron/sweep-aerial-photo-intakes/route";

// These are route/projection controls, not native RLS or Storage acceptance.
const actor = "11111111-1111-4111-8111-111111111111", mission = "22222222-2222-4222-8222-222222222222";
const workspace = "33333333-3333-4333-8333-333333333333", intake = "44444444-4444-4444-8444-444444444444";
let role: string, memberError: { message: string } | null;
let projections: Array<[string, string]>, filters: Array<[string, unknown]>;
function context() { return { params: Promise.resolve({ missionId: mission, intakeId: intake }) }; }
function request(body: unknown = { requestId: intake, filename: "fixture.jpg", byteSize: 3 }, origin = "https://openplan.example.test") {
  return new NextRequest(`https://openplan.example.test/api/aerial/missions/${mission}/imagery/uploads/start`, {
    method: "POST", headers: { origin, host: "openplan.example.test", "content-type": "application/json" }, body: JSON.stringify(body),
  });
}
beforeEach(() => {
  vi.clearAllMocks(); projections = []; filters = []; role = "member"; memberError = null;
  vi.stubEnv("OPENPLAN_AERIAL_DIRECT_UPLOAD_ENABLED", "0");
  fakes.auth.mockResolvedValue({ data: { user: { id: actor } }, error: null });
  fakes.from.mockImplementation((table: string) => ({ select: (columns: string) => {
    projections.push([table, columns]);
    const chain = { eq: (field: string, value: unknown) => { filters.push([field, value]); return chain; },
      maybeSingle: async () => table === "aerial_missions" ? { data: { id: mission, workspace_id: workspace }, error: null }
        : { data: { role }, error: memberError } };
    return chain;
  } }));
  fakes.createClient.mockResolvedValue({ auth: { getUser: fakes.auth }, from: fakes.from });
  fakes.service.mockReturnValue({ rpc: fakes.rpc });
});
afterEach(() => vi.unstubAllEnvs());
describe("human direct photo routes", () => {
  it("fails closed by default after exact mission/member projections without creating a capability", async () => {
    const response = await start(request(), context());
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(projections).toEqual([["aerial_missions", "id, workspace_id"], ["workspace_members", "role"]]);
    expect(filters).toEqual([["id", mission], ["workspace_id", workspace], ["user_id", actor]]);
    expect(fakes.rpc).not.toHaveBeenCalled();
  });
  it("refuses a foreign origin before session or service work", async () => {
    expect((await start(request(undefined, "https://foreign.example.test"), context())).status).toBe(403);
    expect(fakes.createClient).not.toHaveBeenCalled(); expect(fakes.service).not.toHaveBeenCalled();
  });
  it.each(["viewer", "editor", "", "OWNER"])("refuses a non-positive writer role %s before service work", async rejected => {
    role = rejected;
    expect((await start(request(), context())).status).toBe(403);
    expect(fakes.service).not.toHaveBeenCalled();
  });
  it("does not treat failed membership reads as permission", async () => {
    memberError = { message: "synthetic lookup failure" };
    expect((await start(request(), context())).status).toBe(503);
    expect(fakes.service).not.toHaveBeenCalled();
  });
  it("refuses client-authored metadata on start and completion without consuming it as custody", async () => {
    expect((await start(request({ requestId: intake, filename: "fixture.jpg", byteSize: 3, checksum: "a".repeat(64) }), context())).status).toBe(400);
    expect((await complete(request({ gps_lat: 1, storagePath: "foreign/photo" }), context())).status).toBe(400);
    expect(fakes.rpc).not.toHaveBeenCalled();
  });
  it("does not turn missing sessions into cancellation authority", async () => {
    fakes.auth.mockResolvedValue({ data: { user: null }, error: null });
    expect((await cancel(request({}), context())).status).toBe(401);
    expect(fakes.service).not.toHaveBeenCalled();
  });
  it("resolves a missing intake ID by bound cancellation while admission remains disabled", async () => {
    const receipt = { protocol: "aerial-photo-no-admission.v1", state: "not_admitted", actorId: actor, missionId: mission,
      requestId: intake, filename: "fixture.jpg", byteSize: 3, reason: "cancelled" };
    fakes.rpc.mockReturnValue({ abortSignal: async () => ({ data: receipt, error: null }) });
    const response = await start(request({ requestId: intake, filename: "fixture.jpg", byteSize: 3, cancel: true }), context());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(receipt);
    expect(fakes.rpc).toHaveBeenCalledTimes(1);
    expect(fakes.rpc).toHaveBeenCalledWith("start_aerial_photo_intake", expect.objectContaining({ p_actor: actor,
      p_mission: mission, p_request: intake, p_filename: "fixture.jpg", p_declared: 3, p_target: "", p_cancel: true }));
    expect(projections).toEqual([["aerial_missions", "id, workspace_id"], ["workspace_members", "role"]]);
  });
  it("closes the sweep without a configured secret or on the wrong bearer", async () => {
    vi.stubEnv("CRON_SECRET", "");
    const req = new NextRequest("https://openplan.example.test/api/cron/sweep-aerial-photo-intakes");
    expect((await sweep(req)).status).toBe(401);
    vi.stubEnv("CRON_SECRET", "synthetic-test-secret");
    expect((await sweep(req)).status).toBe(401);
    expect(fakes.service).not.toHaveBeenCalled();
  });
});
