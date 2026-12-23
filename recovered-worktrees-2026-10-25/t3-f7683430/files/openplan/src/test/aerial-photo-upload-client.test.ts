import { afterEach, describe, expect, it, vi } from "vitest";
import { cancelPendingAerialUpload, finishPendingAerialUpload, pendingAerialUploads, savePendingAerialUpload, uploadAerialPhoto } from "@/lib/aerial/imagery-upload-client";

const actor = "11111111-1111-4111-8111-111111111111", mission = "22222222-2222-4222-8222-222222222222";
const intake = "44444444-4444-4444-8444-444444444444", requestId = "88888888-8888-4888-8888-888888888888";
function json(body: unknown, status = 200) { return new Response(JSON.stringify(body), { status }); }
const intent = { requestId, actorId: actor, missionId: mission, filename: "pending.jpg", byteSize: 3 };
function refusal(reason = "quota_refused", changes: Record<string, unknown> = {}) {
  return { protocol: "aerial-photo-no-admission.v1", state: "not_admitted", actorId: actor, missionId: mission,
    requestId, filename: intent.filename, byteSize: intent.byteSize, reason, ...changes };
}
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });
describe("direct photo browser transport", () => {
  it.each(["over_ceiling", "quota_refused"])("ends recovery on a confirmed bound %s refusal", async reason => {
    const transport = vi.fn(async () => json(refusal(reason), 413));
    expect(await finishPendingAerialUpload(intent, vi.fn(), transport)).toMatchObject({ ok: false, pending: false });
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenCalledWith(`/api/aerial/missions/${mission}/imagery/uploads/start`, expect.objectContaining({
      body: JSON.stringify({ requestId, filename: intent.filename, byteSize: 3 }),
    }));
  });
  it.each(["over_ceiling", "quota_refused"])("returns a terminal first-upload result for %s", async reason => {
    const file = new File([new Uint8Array(3)], intent.filename);
    const transport = vi.fn<typeof fetch>(async (_url, init) => {
      const input = JSON.parse(String(init?.body));
      return json(refusal(reason, { requestId: input.requestId }), 413);
    });
    const retained = vi.fn();
    expect((await uploadAerialPhoto(file, actor, mission, retained, transport)).outcome).toMatchObject({ ok: false, pending: false });
    expect(retained).toHaveBeenCalledWith(expect.objectContaining({ actorId: actor, missionId: mission, filename: file.name, byteSize: 3 }));
    expect(transport).toHaveBeenCalledTimes(1);
  });
  it.each(["cancelled", "over_ceiling", "quota_refused"])("cancels an unidentified request through lookup-only resolution: %s", async reason => {
    const transport = vi.fn(async () => json(refusal(reason), 200));
    expect((await cancelPendingAerialUpload(intent, vi.fn(), transport)).outcome).toMatchObject({ ok: false, pending: false });
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenCalledWith(`/api/aerial/missions/${mission}/imagery/uploads/start`, expect.objectContaining({
      body: JSON.stringify({ requestId, filename: intent.filename, byteSize: 3, cancel: true }),
    }));
  });
  it.each([
    { body: { error: "The workspace cannot reserve storage" }, status: 413 },
    { body: { state: "cancelled" }, status: 400 },
    { body: { state: "rejected", error: "No admission" }, status: 413 },
    { body: refusal("quota_refused", { protocol: "unknown" }), status: 413 },
    { body: refusal("quota_refused", { actorId: intake }), status: 413 },
    { body: refusal("quota_refused", { missionId: intake }), status: 413 },
    { body: refusal("quota_refused", { requestId: intake }), status: 413 },
    { body: refusal("quota_refused", { filename: "other.jpg" }), status: 413 },
    { body: refusal("quota_refused", { byteSize: "3" }), status: 413 },
    { body: refusal("quota_refused", { unexpected: true }), status: 413 },
    { body: refusal("unknown"), status: 413 },
    { body: refusal("quota_refused", { reason: ["quota_refused"] }), status: 413 },
    { body: refusal(), status: 403 },
  ])("keeps malformed/unbound/ordinary refusal response pending: %j", async ({ body, status }) => {
    const retain = vi.fn(), transport = vi.fn(async () => json(body, status));
    expect(await finishPendingAerialUpload(intent, retain, transport)).toMatchObject({ ok: false, pending: true });
    expect(transport).toHaveBeenCalledTimes(1);
  });
  it("keeps an uncertain cancellation response pending without a second admission attempt", async () => {
    const transport = vi.fn(async () => json({ error: "Storage readiness changed" }, 503));
    expect((await cancelPendingAerialUpload(intent, vi.fn(), transport)).outcome).toMatchObject({ ok: false, pending: true });
    expect(transport).toHaveBeenCalledTimes(1);
  });
  it("retains intent after a lost start acknowledgment and a later readiness/ceiling precheck refusal", async () => {
    const file = new File([new Uint8Array(3)], intent.filename), retain = vi.fn();
    const transport = vi.fn<typeof fetch>().mockRejectedValueOnce(new Error("synthetic lost acknowledgment"))
      .mockResolvedValueOnce(json({ error: "The photo exceeds the current ceiling" }, 413))
      .mockResolvedValueOnce(json({ error: "Direct transfer is unassessed" }, 503));
    await expect(uploadAerialPhoto(file, actor, mission, retain, transport)).rejects.toThrow("lost acknowledgment");
    const saved = retain.mock.calls[0][0];
    expect(saved).toMatchObject({ actorId: actor, missionId: mission, filename: file.name, byteSize: 3 });
    expect(await finishPendingAerialUpload(saved, retain, transport)).toMatchObject({ ok: false, pending: true });
    expect(await finishPendingAerialUpload(saved, retain, transport)).toMatchObject({ ok: false, pending: true });
    expect(transport.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).requestId)).toEqual([saved.requestId, saved.requestId, saved.requestId]);
  });
  it("retains the exact replayed row when settings changed after its lost acknowledgment", async () => {
    const retain = vi.fn(), transport = vi.fn(async () => json({ intakeId: intake, requestId,
      state: "awaiting_upload", present: false, error: "Photo storage settings changed" }, 409));
    expect(await finishPendingAerialUpload(intent, retain, transport)).toMatchObject({ ok: false, pending: true });
    expect(retain).toHaveBeenCalledWith({ ...intent, intakeId: intake });
    expect(transport).toHaveBeenCalledTimes(2);
  });
  it("sends a >4.5 MB synthetic body only to Storage and keeps bearer URLs out of retained intent", async () => {
    const file = new File([new Uint8Array(5 * 1024 ** 2)], "synthetic-transport-only.bin", { type: "application/octet-stream" });
    const transport = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/start")) return json({ intakeId: intake, state: "awaiting_upload", present: false,
        uploadUrl: "https://storage.example.test/upload?token=synthetic-bearer" }, 201);
      if (url.startsWith("https://storage.example.test/")) return json({});
      if (url.endsWith("/complete")) return json({ intakeId: intake, state: "attached", present: true, deduped: false });
      return json({ intakeId: intake, state: "verifying", present: false }, 202);
    });
    const retained: unknown[] = [];
    const settled = await uploadAerialPhoto(file, actor, mission, value => { retained.push(value); savePendingAerialUpload(value); }, transport);
    expect(settled.outcome).toEqual({ ok: true, pending: false, deduped: false });
    const bigRequests = transport.mock.calls.filter(([, init]) => init?.body instanceof File);
    expect(bigRequests).toHaveLength(1);
    expect(String(bigRequests[0][0])).toMatch(/^https:\/\/storage\.example\.test\//);
    expect(bigRequests[0][1]).toMatchObject({ method: "PUT", body: file, headers: { "x-upsert": "false" } });
    for (const [url, init] of transport.mock.calls) if (String(url).startsWith("/api/")) {
      expect(init?.body).not.toBe(file);
      if (typeof init?.body === "string") expect(init.body.length).toBeLessThan(1024);
    }
    expect(JSON.stringify(retained)).not.toContain("synthetic-bearer");
    expect(JSON.stringify(pendingAerialUploads(actor, mission))).not.toContain("uploadUrl");
  });
  it("does not reupload or claim success for an earlier deleted winner", async () => {
    const transport = vi.fn(async () => json({ intakeId: intake, state: "attached", present: false }));
    const outcome = await finishPendingAerialUpload({ requestId, intakeId: intake, actorId: actor, missionId: mission,
      filename: "earlier.jpg", byteSize: 3 }, vi.fn(), transport);
    expect(outcome).toMatchObject({ ok: false, pending: false, message: expect.stringContaining("deleted") });
    expect(transport).toHaveBeenCalledTimes(1);
  });
  it("does not describe a 202 verification receipt as stored", async () => {
    const transport = vi.fn(async () => json({ intakeId: intake, state: "pinned", present: false }, 202));
    expect(await finishPendingAerialUpload({ requestId, intakeId: intake, actorId: actor, missionId: mission,
      filename: "unfinished.jpg", byteSize: 3 }, vi.fn(), transport)).toMatchObject({ ok: false, pending: true });
  });
  it("keeps local intent scoped to account and mission and reports unavailable persistence", () => {
    const value = { requestId, intakeId: intake, actorId: actor, missionId: mission, filename: "pending.jpg", byteSize: 3 };
    expect(savePendingAerialUpload(value)).toBe(true);
    expect(pendingAerialUploads(actor, mission)).toEqual([value]);
    expect(pendingAerialUploads(intake, mission)).toEqual([]);
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("disabled"); }, setItem: () => { throw new Error("disabled"); }, clear: () => undefined });
    expect(savePendingAerialUpload(value)).toBe(false);
  });
});
