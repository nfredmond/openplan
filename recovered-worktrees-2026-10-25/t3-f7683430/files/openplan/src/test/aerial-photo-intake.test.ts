import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aerialDirectUploadCapability, aerialTombstoneBytes, AERIAL_TOMBSTONE_SHA256,
  completeAerialPhoto, measureAerialPhoto, readAerialIntakeObject, startAerialPhoto,
  sweepAerialPhotoIntakes } from "@/lib/aerial/imagery-intake";

// All readiness here is synthetic mock input, not installed Storage evidence.
// Blind category: these fakes cannot enforce SQL locks, RLS or Storage bounds.
const actor = "11111111-1111-4111-8111-111111111111", mission = "22222222-2222-4222-8222-222222222222";
const workspace = "33333333-3333-4333-8333-333333333333", intake = "44444444-4444-4444-8444-444444444444";
const candidate = "55555555-5555-4555-8555-555555555555", token = "66666666-6666-4666-8666-666666666666";
const readinessId = "77777777-7777-4777-8777-777777777777", requestId = "88888888-8888-4888-8888-888888888888";
const C = 64 * 1024 ** 2, B = 512 * 1024 ** 2;
const stagePath = `${workspace}/${mission}/${actor}/${intake}.upload`, finalPath = `${workspace}/${mission}/${candidate}/fixture.jpg`;
const photo = Uint8Array.of(0xff, 0xd8, 0xff); // Signature-only fixture, not a decodable photograph.
const evidence = { raw_known_length: true, raw_unknown_length: true, multipart_known_length: true,
  multipart_unknown_length: true, misleading_headers: true, final_write: true, one_byte_tombstone: true,
  non_upsert_retirement: true, configuration_fenced: true, storage_version: "SYNTHETIC",
  observation_ref: "unit-fixture-only", reviewed_by: "synthetic-test", candidate_commit: "synthetic-test" };
const ready = { status: "ready", id: readinessId, stagingBound: B, finalBound: C, configuration: { synthetic: true }, nativeEvidence: evidence };
function key(kind: "staging" | "final") {
  return { intake_id: intake, kind, workspace_id: workspace, bucket: kind === "staging" ? "aerial-imagery-staging" : "aerial-imagery",
    path: kind === "staging" ? stagePath : finalPath, allowance: kind === "staging" ? B : C,
    retired: false, sealed: false, tombstone_hex: "30", tombstone_size: 1, tombstone_sha256: AERIAL_TOMBSTONE_SHA256,
    generation: 0, claim_token: null as string | null, claim_until: null as string | null };
}
function snapshot() {
  return { id: intake, request_id: requestId, actor_id: actor, workspace_id: workspace, project_id: null,
    mission_id: mission, candidate_id: candidate, filename: "fixture.jpg", safe_filename: "fixture.jpg",
    declared_bytes: photo.length, staging_bound: B, final_bound: C, readiness_id: readinessId,
    configuration: ready.configuration, native_evidence: evidence, state: "awaiting_upload", pinned: null as ReturnType<typeof measureAerialPhoto> | null,
    receipt: null as Record<string, unknown> | null, generation: 0, claim_token: null as string | null,
    claim_until: null as string | null, admission_until: "2099-01-01T00:00:00Z", admission_open: true, present: false,
    keys: { staging: key("staging"), final: key("final") } };
}
function harness() {
  let saved = snapshot();
  const objects = new Map<string, Uint8Array>([[stagePath, photo]]);
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const upload = vi.fn(async (path: string, bytes: Uint8Array, _options: unknown) => { objects.set(path, bytes); return { error: null }; });
  const signUpload = vi.fn(async () => ({ data: { signedUrl: "https://storage.example.test/signed-upload" }, error: null }));
  const getBucket = vi.fn(async (id: string) => ({ data: { id, public: false, file_size_limit: null, allowed_mime_types: null }, error: null }));
  const rpcReply = vi.fn((name: string, args: Record<string, unknown>): unknown => {
    if (name === "aerial_photo_intake_readiness") return ready;
    if (name === "claim_aerial_photo_intake") {
      if (!saved.receipt) saved = { ...saved, state: saved.pinned ? "pinned" : "verifying", generation: saved.generation + 1,
        claim_token: token, claim_until: "2099-01-01T00:00:00Z" };
    }
    if (name === "pin_aerial_photo_intake") saved = { ...saved, state: "pinned", pinned: args.p_metadata as ReturnType<typeof measureAerialPhoto> };
    if (name === "attach_aerial_photo_intake") saved = { ...saved, state: "attached", present: true, receipt: {
      winnerId: candidate, winnerBucket: "aerial-imagery", winnerPath: finalPath, deduped: false, completedAt: "2099-01-01T00:00:00Z",
      imagery: { id: candidate, workspace_id: workspace, mission_id: mission, storage_bucket: "aerial-imagery", storage_path: finalPath,
        byte_size: photo.length, checksum_sha256: measureAerialPhoto(photo).checksum_sha256 },
    } };
    if (name === "close_aerial_photo_intake") saved = { ...saved, state: String(args.p_reason) };
    if (name === "claim_aerial_photo_cleanup") return [];
    if (name === "ack_aerial_photo_cleanup") return true;
    return saved;
  });
  const raw = { rpc: (name: string, args: Record<string, unknown>) => {
    calls.push({ name, args }); return { abortSignal: async (_signal: AbortSignal) => ({ data: rpcReply(name, args), error: null }) };
  }, storage: { getBucket, from: (_bucket: string) => ({ upload, createSignedUploadUrl: signUpload,
    createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://storage.example.test/${encodeURIComponent(path)}` }, error: null }) }) } };
  const fetcher = vi.fn(async (input: string | URL | Request) => {
    const path = decodeURIComponent(new URL(String(input)).pathname.slice(1)), bytes = objects.get(path);
    return bytes ? new Response(new Uint8Array(bytes).buffer) : new Response(null, { status: 404 });
  }) as unknown as typeof fetch;
  return { service: raw as unknown as Parameters<typeof startAerialPhoto>[0], calls, objects, upload, signUpload, getBucket,
    rpcReply, fetcher, setSnapshot: (next: ReturnType<typeof snapshot>) => { saved = next; } };
}
beforeEach(() => {
  vi.stubEnv("OPENPLAN_AERIAL_DIRECT_UPLOAD_ENABLED", "1");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://storage.example.test");
  vi.stubEnv("OPENPLAN_AERIAL_IMAGE_MAX_BYTES", String(C));
  vi.stubEnv("OPENPLAN_WORKSPACE_STORAGE_QUOTA_BYTES", String(5 * 1024 ** 3));
});
afterEach(() => vi.unstubAllEnvs());

describe("direct intake source-byte custody", () => {
  it("fixes the one-byte marker and rejects empty photo evidence", () => {
    const bytes = aerialTombstoneBytes();
    expect([...bytes]).toEqual([0x30]);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(AERIAL_TOMBSTONE_SHA256);
    expect(() => measureAerialPhoto(new Uint8Array())).toThrow(/not a supported/);
    expect(measureAerialPhoto(photo)).toMatchObject({ byte_size: 3, content_type: "image/jpeg", captured_at: null, gps_lat: null, gps_lon: null });
  });
  it("does not grant readiness from an enabled flag or byte declaration", async () => {
    const h = harness(); h.rpcReply.mockReturnValue({ status: "unassessed" });
    expect(await aerialDirectUploadCapability(h.service)).toEqual({ status: "unassessed" });
    await expect(startAerialPhoto(h.service, actor, mission, { requestId, filename: "fixture.jpg", byteSize: 3 })).rejects.toThrow(/storage bounds/);
    expect(h.signUpload).not.toHaveBeenCalled();
    vi.stubEnv("OPENPLAN_AERIAL_DIRECT_UPLOAD_ENABLED", "0");
    h.calls.length = 0;
    expect(await aerialDirectUploadCapability(h.service)).toEqual({ status: "disabled" });
    expect(h.calls).toEqual([]);
  });
  it("binds admission intent and signs only the exact staging key without upsert", async () => {
    const h = harness();
    const response = await startAerialPhoto(h.service, actor, mission, { requestId, filename: "fixture.jpg", byteSize: 3 });
    expect(response.status).toBe(201);
    expect(h.calls.find(c => c.name === "start_aerial_photo_intake")?.args).toEqual({ p_actor: actor, p_mission: mission,
      p_request: requestId, p_filename: "fixture.jpg", p_safe_filename: "fixture.jpg", p_declared: 3,
      p_target: "https://storage.example.test", p_app_ceiling: C, p_quota: 5 * 1024 ** 3, p_cancel: false });
    expect(h.signUpload).toHaveBeenCalledWith(stagePath, { upsert: false });
    expect(h.upload).not.toHaveBeenCalled();
  });
  it.each(["over_ceiling", "quota_refused"])("returns only a bound SQL no-admission receipt for %s", async reason => {
    const h = harness(), byteSize = reason === "over_ceiling" ? C + 1 : 3;
    const refusal = { protocol: "aerial-photo-no-admission.v1", state: "not_admitted", actorId: actor,
      missionId: mission, requestId, filename: "fixture.jpg", byteSize, reason };
    h.rpcReply.mockImplementation(name => name === "aerial_photo_intake_readiness" ? ready : refusal);
    expect(await startAerialPhoto(h.service, actor, mission, { requestId, filename: "fixture.jpg", byteSize }))
      .toEqual({ body: refusal, status: 413 });
    expect(h.calls.map(c => c.name)).toEqual(["aerial_photo_intake_readiness", "start_aerial_photo_intake"]);
    expect(h.signUpload).not.toHaveBeenCalled();
    h.rpcReply.mockImplementation(name => name === "aerial_photo_intake_readiness" ? ready : { ...refusal, requestId: candidate });
    await expect(startAerialPhoto(h.service, actor, mission, { requestId, filename: "fixture.jpg", byteSize }))
      .rejects.toMatchObject({ status: 503 });
  });
  it("does not claim absence when changed readiness blocks a lost-acknowledgment replay", async () => {
    const h = harness(); h.rpcReply.mockReturnValue({ status: "unassessed" });
    await expect(startAerialPhoto(h.service, actor, mission, { requestId, filename: "fixture.jpg", byteSize: C + 1 }))
      .rejects.toMatchObject({ status: 503 });
    expect(h.calls.map(c => c.name)).toEqual(["aerial_photo_intake_readiness"]);
    expect(h.signUpload).not.toHaveBeenCalled();
  });
  it("returns an existing intake identity, not absence, after a current ceiling change", async () => {
    const h = harness();
    vi.stubEnv("OPENPLAN_AERIAL_IMAGE_MAX_BYTES", "2");
    h.rpcReply.mockImplementation(name => name === "aerial_photo_intake_readiness" ? { ...ready, finalBound: 2 } : snapshot());
    expect(await startAerialPhoto(h.service, actor, mission, { requestId, filename: "fixture.jpg", byteSize: 3 }))
      .toMatchObject({ status: 409, body: { intakeId: intake, requestId, state: "awaiting_upload" } });
    expect(h.signUpload).not.toHaveBeenCalled();
  });
  it("resolves cancellation by exact intent without requiring readiness or signing", async () => {
    const h = harness(); vi.stubEnv("OPENPLAN_AERIAL_DIRECT_UPLOAD_ENABLED", "0");
    const refusal = { protocol: "aerial-photo-no-admission.v1", state: "not_admitted", actorId: actor,
      missionId: mission, requestId, filename: "fixture.jpg", byteSize: 3, reason: "cancelled" };
    h.rpcReply.mockReturnValue(refusal);
    expect(await startAerialPhoto(h.service, actor, mission, { requestId, filename: "fixture.jpg", byteSize: 3, cancel: true }))
      .toEqual({ status: 200, body: refusal });
    expect(h.calls).toEqual([{ name: "start_aerial_photo_intake", args: { p_actor: actor, p_mission: mission,
      p_request: requestId, p_filename: "fixture.jpg", p_safe_filename: "fixture.jpg", p_declared: 3,
      p_target: "", p_app_ceiling: C, p_quota: 5 * 1024 ** 3, p_cancel: true } }]);
    expect(h.signUpload).not.toHaveBeenCalled();
  });
  it("refuses incomplete request-shape evidence and malformed private custody before signing", async () => {
    const h = harness();
    h.rpcReply.mockImplementation(name => name === "aerial_photo_intake_readiness"
      ? { ...ready, nativeEvidence: { ...evidence, raw_unknown_length: false } } : snapshot());
    await expect(startAerialPhoto(h.service, actor, mission, { requestId, filename: "fixture.jpg", byteSize: 3 }))
      .rejects.toThrow(/unassessed/);
    h.rpcReply.mockImplementation(name => name === "aerial_photo_intake_readiness" ? ready : { ...snapshot(), keys: {} });
    await expect(startAerialPhoto(h.service, actor, mission, { requestId, filename: "fixture.jpg", byteSize: 3 }))
      .rejects.toMatchObject({ status: 503 });
    expect(h.signUpload).not.toHaveBeenCalled();
  });
  it("pins measured metadata and readbacks an uncertain non-upsert final write before attachment", async () => {
    const h = harness();
    h.upload.mockImplementationOnce(async (path, bytes) => { h.objects.set(path, bytes); throw new Error("lost acknowledgment"); });
    const response = await completeAerialPhoto(h.service, actor, mission, intake, new AbortController().signal, h.fetcher);
    expect(response.body).toMatchObject({ state: "attached", present: true });
    expect(h.upload).toHaveBeenCalledWith(finalPath, photo, { contentType: "image/jpeg", upsert: false });
    const pinned = h.calls.find(c => c.name === "pin_aerial_photo_intake");
    expect(pinned?.args.p_metadata).toEqual(measureAerialPhoto(photo));
    expect(h.calls.find(c => c.name === "attach_aerial_photo_intake")?.args).toMatchObject({ p_token: token,
      p_generation: 1, p_verified_bytes: 3, p_verified_sha256: measureAerialPhoto(photo).checksum_sha256 });
    expect(vi.mocked(h.fetcher).mock.calls.filter(([url]) => String(url).includes(encodeURIComponent(finalPath)))).toHaveLength(2);
  });
  it("refuses a different occupied final object without overwrite or attachment", async () => {
    const h = harness(); h.objects.set(finalPath, Uint8Array.of(1, 2, 3));
    await expect(completeAerialPhoto(h.service, actor, mission, intake, new AbortController().signal, h.fetcher)).rejects.toThrow(/final photo differs/);
    expect(h.upload).not.toHaveBeenCalled();
    expect(h.calls.some(c => c.name === "attach_aerial_photo_intake")).toBe(false);
  });
  it("refuses changed EXIF even when size and hash still match an earlier pin", async () => {
    const h = harness(), saved = snapshot();
    saved.state = "pinned"; saved.pinned = { ...measureAerialPhoto(photo), camera_model: "earlier immutable value" };
    h.setSnapshot(saved);
    await expect(completeAerialPhoto(h.service, actor, mission, intake, new AbortController().signal, h.fetcher))
      .rejects.toThrow(/pinned metadata/);
    expect(h.upload).not.toHaveBeenCalled();
    expect(h.calls.some(c => ["pin_aerial_photo_intake", "attach_aerial_photo_intake"].includes(c.name))).toBe(false);
  });
  it("returns a saved deleted winner without fetching, reuploading or resolving a replacement hash", async () => {
    const h = harness(), saved = snapshot();
    saved.state = "attached"; saved.receipt = { winnerId: candidate, winnerBucket: "aerial-imagery", winnerPath: finalPath,
      imagery: { id: candidate, workspace_id: workspace, mission_id: mission, storage_bucket: "aerial-imagery", storage_path: finalPath,
        byte_size: 3, checksum_sha256: measureAerialPhoto(photo).checksum_sha256 }, deduped: false, completedAt: "2099-01-01T00:00:00Z" };
    h.setSnapshot(saved);
    expect((await completeAerialPhoto(h.service, actor, mission, intake, new AbortController().signal, h.fetcher)).body)
      .toMatchObject({ state: "attached", present: false, imagery: { id: candidate } });
    expect(h.fetcher).not.toHaveBeenCalled(); expect(h.upload).not.toHaveBeenCalled();
    expect(h.calls.map(c => c.name)).toEqual(["claim_aerial_photo_intake"]);
  });
  it("cancels a streamed read at its running byte limit", async () => {
    const h = harness(), cancelled = vi.fn();
    const stream = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(Uint8Array.of(1, 2, 3)); }, cancel: cancelled });
    const fetcher = vi.fn(async () => new Response(stream)) as unknown as typeof fetch;
    await expect(readAerialIntakeObject(h.service, { bucket: "aerial-imagery", path: finalPath }, 2,
      new AbortController().signal, fetcher)).rejects.toMatchObject({ status: 413 });
    expect(cancelled).toHaveBeenCalled();
  });
  it("seals only an exact owned retired key, then acknowledges the observed one-byte hash", async () => {
    const h = harness(), retired = { ...key("final"), retired: true, generation: 2, claim_token: token,
      claim_until: "2099-01-01T00:00:00Z", mission_id: mission, actor_id: actor, candidate_id: candidate, safe_filename: "fixture.jpg" };
    h.rpcReply.mockImplementation(name => name === "claim_aerial_photo_cleanup" ? [retired] : true);
    expect(await sweepAerialPhotoIntakes(h.service, new AbortController().signal, h.fetcher)).toEqual({ examined: 1, sealed: 1 });
    expect(h.upload).toHaveBeenCalledWith(finalPath, Uint8Array.of(0x30), { contentType: "application/octet-stream", upsert: true });
    expect(h.calls.at(-1)).toEqual({ name: "ack_aerial_photo_cleanup", args: { p_intake: intake, p_kind: "final", p_token: token,
      p_generation: 2, p_bytes: 1, p_sha256: AERIAL_TOMBSTONE_SHA256, p_failure: null } });
    h.upload.mockClear();
    h.rpcReply.mockImplementation(name => name === "claim_aerial_photo_cleanup" ? [{ ...retired, path: finalPath.replace(candidate, requestId) }] : true);
    await expect(sweepAerialPhotoIntakes(h.service, new AbortController().signal, h.fetcher)).rejects.toThrow(/custody identity/);
    expect(h.upload).not.toHaveBeenCalled();
  });
  it("keeps sealing unconfirmed after wrong readback or a lost acknowledgment", async () => {
    const h = harness(), retired = { ...key("final"), retired: true, generation: 2, claim_token: token,
      claim_until: "2099-01-01T00:00:00Z", mission_id: mission, actor_id: actor, candidate_id: candidate, safe_filename: "fixture.jpg" };
    h.rpcReply.mockImplementation(name => name === "claim_aerial_photo_cleanup" ? [retired] : false);
    const wrongReadback = vi.fn(async () => new Response(Uint8Array.of(0x31))) as unknown as typeof fetch;
    expect(await sweepAerialPhotoIntakes(h.service, new AbortController().signal, wrongReadback)).toEqual({ examined: 1, sealed: 0 });
    expect(h.calls.at(-1)?.args).toMatchObject({ p_bytes: null, p_sha256: null, p_failure: expect.any(String) });
  });
});
