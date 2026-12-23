import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { ProviderRequestError, requireProviderBrowserOrigin } from "@/lib/assistant/provider-server";
import { BODY_LIMITS, readJsonWithLimit } from "@/lib/http/body-limit";
import { resolveWorkspaceStorageQuotaBytes } from "@/lib/workspaces/storage-quota";
import { createApiAuditLogger } from "@/lib/observability/audit";
import {
  AERIAL_IMAGERY_BUCKET, buildAerialImageryStoragePath,
  extractAerialImageExif, resolveAerialImageMaxBytes, sanitizeImageryFilename, sniffImageFormat,
} from "./imagery";

// HUMAN CONSOLE WRITE. No assistant action may author source photos or intake
// metadata. Native Storage bounds/retirement remain unassessed by default.
export const AERIAL_STAGING_BUCKET = "aerial-imagery-staging";
export const AERIAL_TOMBSTONE_SHA256 = "5feceb66ffc86f38d952786c6d696c79c2dbc239dd4e91b46729d73a27fb57e9";
export const AERIAL_PARSER_VERSION = "aerial-exif.v1";
export function aerialTombstoneBytes(): Uint8Array { return Uint8Array.of(0x30); }
const positive = z.number().int().positive().safe();
const uuid = z.string().uuid();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const metadataSchema = z.object({
  byte_size: positive, checksum_sha256: digest, content_type: z.enum(["image/jpeg", "image/png", "image/tiff"]),
  captured_at: z.string().datetime({ offset: true }).nullable(), gps_lat: z.number().min(-90).max(90).nullable(),
  gps_lon: z.number().min(-180).max(180).nullable(), gps_altitude_m: z.number().finite().nullable(),
  camera_make: z.string().nullable(), camera_model: z.string().nullable(), parser_version: z.literal(AERIAL_PARSER_VERSION),
}).strict().refine(value => (value.gps_lat === null) === (value.gps_lon === null));
export type AerialMeasuredMetadata = z.infer<typeof metadataSchema>;
const keySchema = z.object({
  intake_id: uuid, kind: z.enum(["staging", "final"]), workspace_id: uuid,
  bucket: z.string(), path: z.string(), allowance: positive, retired: z.boolean(), sealed: z.boolean(),
  tombstone_hex: z.literal("30"), tombstone_size: z.literal(1), tombstone_sha256: z.literal(AERIAL_TOMBSTONE_SHA256),
  generation: z.number().int().nonnegative().safe(), claim_token: uuid.nullable(), claim_until: z.string().nullable(),
}).passthrough();
const cleanupKeySchema = keySchema.extend({ mission_id: uuid, actor_id: uuid, candidate_id: uuid,
  safe_filename: z.string().min(1).max(160) });
const receiptSchema = z.object({
  winnerId: uuid, winnerBucket: z.literal(AERIAL_IMAGERY_BUCKET), winnerPath: z.string(),
  imagery: z.object({ id: uuid, workspace_id: uuid, mission_id: uuid, storage_bucket: z.literal(AERIAL_IMAGERY_BUCKET),
    storage_path: z.string(), byte_size: positive, checksum_sha256: digest }).passthrough(),
  deduped: z.boolean(), completedAt: z.string(),
}).strict();
const snapshotSchema = z.object({
  id: uuid, request_id: uuid, actor_id: uuid, workspace_id: uuid, project_id: uuid.nullable(), mission_id: uuid,
  candidate_id: uuid, filename: z.string(), safe_filename: z.string(), declared_bytes: positive,
  staging_bound: positive, final_bound: positive, readiness_id: uuid,
  configuration: z.record(z.string(), z.unknown()), native_evidence: z.record(z.string(), z.unknown()),
  state: z.enum(["awaiting_upload", "verifying", "pinned", "attached", "deduped", "rejected", "cancelled", "expired"]),
  pinned: metadataSchema.nullable(), receipt: receiptSchema.nullable(),
  generation: z.number().int().nonnegative().safe(), claim_token: uuid.nullable(), claim_until: z.string().nullable(),
  admission_until: z.string(), admission_open: z.boolean(), present: z.boolean(), busy: z.boolean().optional(),
  keys: z.object({ staging: keySchema, final: keySchema }).strict(),
}).passthrough();
type Snapshot = z.infer<typeof snapshotSchema>;
type Service = ReturnType<typeof createServiceRoleClient>;
const readySchema = z.object({ status: z.literal("ready"), id: uuid, stagingBound: positive, finalBound: positive,
  configuration: z.record(z.string(), z.unknown()), nativeEvidence: z.record(z.string(), z.unknown()) }).strict();
type Ready = z.infer<typeof readySchema>;
export class AerialIntakeError extends Error {
  constructor(message: string, public readonly status = 503) { super(message); }
}

function target(): string {
  const url = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "");
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new AerialIntakeError("Photo storage configuration is unavailable.");
  }
  return url.href.replace(/\/$/, "");
}
async function rpc(service: Service, name: string, parameters: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
  const { data, error } = await service.rpc(name, parameters).abortSignal(signal ?? AbortSignal.timeout(8_000));
  if (error) {
    const status = error.code === "42501" ? 403 : error.code === "P0002" ? 404
      : error.code === "PT409" ? 409 : error.code === "PT413" ? 413 : error.code === "55P03" ? 202 : 503;
    throw new AerialIntakeError(status === 202 ? "The photo operation is still in progress. Check its status."
      : status === 403 ? "You cannot change this mission's photos."
      : status === 413 ? "The workspace cannot reserve storage for this photo."
      : status === 409 ? "The photo request changed or its claim expired. Check its status."
      : "Photo intake is unavailable. Check its retained status before retrying.", status);
  }
  return data;
}
function checkedSnapshot(raw: unknown, actor: string, mission: string): Snapshot {
  const parsed = snapshotSchema.safeParse(raw);
  if (!parsed.success) throw new AerialIntakeError("Photo custody could not be confirmed.");
  const value = parsed.data;
  const stage = value.keys.staging, final = value.keys.final;
  if (value.actor_id !== actor || value.mission_id !== mission || value.safe_filename !== sanitizeImageryFilename(value.filename)
    || stage.kind !== "staging" || final.kind !== "final"
    || stage.intake_id !== value.id || final.intake_id !== value.id || stage.workspace_id !== value.workspace_id
    || final.workspace_id !== value.workspace_id || stage.bucket !== AERIAL_STAGING_BUCKET || final.bucket !== AERIAL_IMAGERY_BUCKET
    || stage.path !== `${value.workspace_id}/${mission}/${actor}/${value.id}.upload`
    || final.path !== buildAerialImageryStoragePath({ workspaceId: value.workspace_id, missionId: mission,
      imageryId: value.candidate_id, filename: value.filename })) throw new AerialIntakeError("Photo custody identity differs.");
  if (value.receipt) {
    const r = value.receipt;
    if (r.winnerId !== r.imagery.id || r.winnerPath !== r.imagery.storage_path || r.winnerBucket !== r.imagery.storage_bucket
      || r.imagery.workspace_id !== value.workspace_id || r.imagery.mission_id !== mission
      || !r.winnerPath.startsWith(`${value.workspace_id}/${mission}/${r.winnerId}/`)
      || r.deduped !== (r.winnerId !== value.candidate_id)) throw new AerialIntakeError("Photo receipt identity differs.");
  }
  return value;
}
function scope(actor: string, mission: string, id: string) { return { p_actor: actor, p_mission: mission, p_intake: id }; }
function claim(value: Snapshot) {
  if (!value.claim_token) throw new AerialIntakeError("The photo has no active verification claim.", 409);
  return { p_token: value.claim_token, p_generation: value.generation };
}
function result(value: Snapshot) {
  return { intakeId: value.id, requestId: value.request_id, state: value.state, present: value.present,
    admissionUntil: value.admission_until, ...(value.receipt ? { imagery: value.receipt.imagery, deduped: value.receipt.deduped } : {}) };
}
function statusCode(value: Snapshot): number {
  return value.receipt ? 200 : value.state === "expired" ? 410
    : ["cancelled", "rejected"].includes(value.state) ? 409 : 202;
}

async function requireReady(service: Service): Promise<Ready> {
  if (process.env.OPENPLAN_AERIAL_DIRECT_UPLOAD_ENABLED !== "1") throw new AerialIntakeError("Direct photo transfer is not enabled on this installation.");
  const raw = await rpc(service, "aerial_photo_intake_readiness", { p_target: target(), p_app_ceiling: resolveAerialImageMaxBytes() });
  const ready = readySchema.safeParse(raw);
  if (!ready.success) throw new AerialIntakeError("Direct photo transfer has not established this installation's storage bounds.");
  for (const flag of ["raw_known_length", "raw_unknown_length", "multipart_known_length", "multipart_unknown_length",
    "misleading_headers", "final_write", "one_byte_tombstone", "non_upsert_retirement", "configuration_fenced"]) {
    if (ready.data.nativeEvidence[flag] !== true) throw new AerialIntakeError("Direct photo transfer remains unassessed.");
  }
  for (const field of ["storage_version", "observation_ref", "reviewed_by", "candidate_commit"]) {
    if (typeof ready.data.nativeEvidence[field] !== "string" || !String(ready.data.nativeEvidence[field]).trim()) {
      throw new AerialIntakeError("Direct photo transfer has no reviewed native evidence.");
    }
  }
  return ready.data;
}
export async function aerialDirectUploadCapability(service?: Service) {
  if (process.env.OPENPLAN_AERIAL_DIRECT_UPLOAD_ENABLED !== "1") return { status: "disabled" as const };
  try { const ready = await requireReady(service ?? createServiceRoleClient());
    return { status: "ready" as const, maxBytes: Math.min(ready.stagingBound, ready.finalBound) };
  } catch { return { status: "unassessed" as const }; }
}

export function measureAerialPhoto(bytes: Uint8Array): AerialMeasuredMetadata {
  const format = sniffImageFormat(bytes);
  if (!format || bytes.length === 0) throw new AerialIntakeError("This file is not a supported JPEG, PNG or TIFF photo.", 415);
  const exif = extractAerialImageExif(bytes);
  return metadataSchema.parse({ byte_size: bytes.length, checksum_sha256: createHash("sha256").update(bytes).digest("hex"),
    content_type: format.contentType, captured_at: exif.capturedAt, gps_lat: exif.gpsLat, gps_lon: exif.gpsLon,
    gps_altitude_m: exif.gpsAltitudeM, camera_make: exif.cameraMake, camera_model: exif.cameraModel, parser_version: AERIAL_PARSER_VERSION });
}

// This is an outbound Storage read. Bytes never return through an app request.
export async function readAerialIntakeObject(service: Service, key: { bucket: string; path: string }, maxBytes: number,
  signal: AbortSignal, fetchImpl: typeof fetch = fetch): Promise<Uint8Array | null> {
  const signed = await service.storage.from(key.bucket).createSignedUrl(key.path, 60);
  if (signed.error && /not.?found/i.test(signed.error.message)) return null;
  if (signed.error || !signed.data?.signedUrl) throw new AerialIntakeError("Photo storage could not be read.");
  const response = await fetchImpl(signed.data.signedUrl, { signal, cache: "no-store", redirect: "error" });
  if (response.status === 400 || response.status === 404) return null;
  if (!response.ok || !response.body) throw new AerialIntakeError("Photo storage could not be read.");
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      signal.throwIfAborted(); total += value?.byteLength ?? 0;
      if (total > maxBytes) throw new AerialIntakeError("The stored photo exceeds this installation's per-file ceiling.", 413);
      if (value) chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => undefined); }
  const bytes = new Uint8Array(total); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return bytes;
}

export async function startAerialPhoto(service: Service, actor: string, mission: string,
  input: { requestId: string; filename: string; byteSize: number; cancel?: boolean }) {
  // A readiness precheck cannot establish whether an earlier start committed.
  // Cancellation resolves that identity in SQL without admitting or signing.
  const ready = input.cancel ? null : await requireReady(service);
  const raw = await rpc(service, "start_aerial_photo_intake", { p_actor: actor, p_mission: mission,
    p_request: input.requestId, p_filename: input.filename, p_safe_filename: sanitizeImageryFilename(input.filename),
    p_declared: input.byteSize, p_target: input.cancel ? "" : target(), p_app_ceiling: resolveAerialImageMaxBytes(),
    p_quota: resolveWorkspaceStorageQuotaBytes(), p_cancel: input.cancel === true });
  const refusal = z.object({ protocol: z.literal("aerial-photo-no-admission.v1"), state: z.literal("not_admitted"),
    actorId: uuid, missionId: uuid, requestId: uuid, filename: z.string(), byteSize: positive,
    reason: z.enum(["over_ceiling", "quota_refused", "cancelled"]) }).strict().safeParse(raw);
  if (refusal.success) {
    const value = refusal.data;
    if (value.actorId !== actor || value.missionId !== mission || value.requestId !== input.requestId
      || value.filename !== input.filename || value.byteSize !== input.byteSize) throw new AerialIntakeError("Photo refusal identity differs.");
    return { body: value, status: input.cancel || value.reason === "cancelled" ? 200 : 413 };
  }
  let saved = checkedSnapshot(raw, actor, mission);
  if (input.cancel) return { body: result(saved), status: 200 };
  if (saved.state !== "awaiting_upload" || !saved.admission_open) return { body: result(saved), status: statusCode(saved) };
  if (!ready || saved.readiness_id !== ready.id || saved.staging_bound !== ready.stagingBound || saved.final_bound !== ready.finalBound
    || !isDeepStrictEqual(saved.configuration, ready.configuration) || !isDeepStrictEqual(saved.native_evidence, ready.nativeEvidence)) {
    return { body: { ...result(saved), error: "Photo storage settings changed. Cancel this intake before trying again." }, status: 409 };
  }
  const signed = await service.storage.from(AERIAL_STAGING_BUCKET).createSignedUploadUrl(saved.keys.staging.path, { upsert: false });
  if (signed.error || !signed.data?.signedUrl) throw new AerialIntakeError("The upload link could not be confirmed. Check the retained intake before retrying.");
  saved = checkedSnapshot(await rpc(service, "aerial_photo_intake_status", scope(actor, mission, saved.id)), actor, mission);
  if (saved.state !== "awaiting_upload" || !saved.admission_open) return { body: result(saved), status: statusCode(saved) };
  return { body: { ...result(saved), uploadUrl: signed.data.signedUrl, maxBytes: Math.min(saved.final_bound, saved.staging_bound) }, status: 201 };
}

export async function completeAerialPhoto(service: Service, actor: string, mission: string, id: string, signal: AbortSignal,
  fetchImpl: typeof fetch = fetch) {
  let saved = checkedSnapshot(await rpc(service, "claim_aerial_photo_intake", scope(actor, mission, id), signal), actor, mission);
  if (saved.receipt || ["expired", "rejected", "cancelled"].includes(saved.state)) return { body: result(saved), status: statusCode(saved) };
  if (saved.busy) return { body: result(saved), status: 202 };
  const ready = await requireReady(service);
  if (saved.readiness_id !== ready.id || !isDeepStrictEqual(saved.configuration, ready.configuration)
    || !isDeepStrictEqual(saved.native_evidence, ready.nativeEvidence)) throw new AerialIntakeError("Photo storage readiness changed.");
  const maxBytes = Math.min(saved.final_bound, resolveAerialImageMaxBytes());
  let final = await readAerialIntakeObject(service, saved.keys.final, maxBytes, signal, fetchImpl);
  if (final && (!saved.pinned || final.length !== saved.pinned.byte_size
    || createHash("sha256").update(final).digest("hex") !== saved.pinned.checksum_sha256)) {
    throw new AerialIntakeError("The final photo differs from its retained identity. Nothing was attached.", 409);
  }
  if (!final) {
    let bytes: Uint8Array;
    try {
      const stored = await readAerialIntakeObject(service, saved.keys.staging, maxBytes, signal, fetchImpl);
      if (!stored) throw new AerialIntakeError("The photo has not reached storage. Retry the retained upload.", 409);
      bytes = stored;
      if (bytes.length !== saved.declared_bytes) {
        await rpc(service, "close_aerial_photo_intake", { ...scope(actor, mission, id), ...claim(saved), p_reason: "rejected" }, signal);
        throw new AerialIntakeError("The stored photo size differs from the chosen file.", 409);
      }
      const measured = measureAerialPhoto(bytes);
      if (saved.pinned && !isDeepStrictEqual(saved.pinned, measured)) throw new AerialIntakeError("The staged photo differs from its pinned metadata.", 409);
      saved = checkedSnapshot(await rpc(service, "pin_aerial_photo_intake", { ...scope(actor, mission, id), ...claim(saved),
        p_current_ceiling: resolveAerialImageMaxBytes(), p_metadata: measured }, signal), actor, mission);
    } catch (error) {
      if (error instanceof AerialIntakeError && [413, 415].includes(error.status)) {
        await rpc(service, "close_aerial_photo_intake", { ...scope(actor, mission, id), ...claim(saved), p_reason: "rejected" }, signal);
      }
      throw error;
    }
    // An uncertain upload is reconciled at the same immutable key. No replace.
    if (!saved.pinned) throw new AerialIntakeError("The measured photo was not pinned.");
    try { await service.storage.from(AERIAL_IMAGERY_BUCKET).upload(saved.keys.final.path, bytes,
      { contentType: saved.pinned.content_type, upsert: false }); } catch { signal.throwIfAborted(); }
    final = await readAerialIntakeObject(service, saved.keys.final, maxBytes, signal, fetchImpl);
  }
  if (!final || !saved.pinned || final.length !== saved.pinned.byte_size
    || createHash("sha256").update(final).digest("hex") !== saved.pinned.checksum_sha256) {
    throw new AerialIntakeError("The final photo has not been confirmed. Retry this intake.");
  }
  saved = checkedSnapshot(await rpc(service, "attach_aerial_photo_intake", { ...scope(actor, mission, id), ...claim(saved),
    p_current_ceiling: resolveAerialImageMaxBytes(), p_verified_bytes: final.length,
    p_verified_sha256: createHash("sha256").update(final).digest("hex") }, signal), actor, mission);
  return { body: result(saved), status: 200 };
}

export async function sweepAerialPhotoIntakes(service: Service, signal: AbortSignal, fetchImpl: typeof fetch = fetch) {
  const keys = z.array(cleanupKeySchema).max(20).parse(await rpc(service, "claim_aerial_photo_cleanup", { p_limit: 10 }, signal));
  let sealed = 0;
  for (const key of keys) {
    const expectedBucket = key.kind === "staging" ? AERIAL_STAGING_BUCKET : AERIAL_IMAGERY_BUCKET;
    const expectedPath = key.kind === "staging" ? `${key.workspace_id}/${key.mission_id}/${key.actor_id}/${key.intake_id}.upload`
      : buildAerialImageryStoragePath({ workspaceId: key.workspace_id, missionId: key.mission_id,
        imageryId: key.candidate_id, filename: key.safe_filename });
    if (!key.retired || !key.claim_token || key.bucket !== expectedBucket || key.path !== expectedPath) {
      throw new AerialIntakeError("Cleanup custody identity differs.");
    }
    const parameters = { p_intake: key.intake_id, p_kind: key.kind, p_token: key.claim_token, p_generation: key.generation };
    try {
      const bucket = await service.storage.getBucket(key.bucket);
      if (bucket.error || !bucket.data || bucket.data.id !== key.bucket || bucket.data.public !== false
        || bucket.data.allowed_mime_types !== null || bucket.data.file_size_limit === undefined
        || (bucket.data.file_size_limit !== null && (!Number.isSafeInteger(Number(bucket.data.file_size_limit))
          || Number(bucket.data.file_size_limit) < 1))) {
        throw new AerialIntakeError("Cleanup bucket readiness is unknown.");
      }
      await service.storage.from(key.bucket).upload(key.path, aerialTombstoneBytes(), { contentType: "application/octet-stream", upsert: true });
      const readback = await readAerialIntakeObject(service, key, 1, signal, fetchImpl);
      if (!readback || readback.length !== 1 || readback[0] !== 0x30) throw new AerialIntakeError("Cleanup readback differs.");
      const acknowledged = await rpc(service, "ack_aerial_photo_cleanup", { ...parameters, p_bytes: 1,
        p_sha256: createHash("sha256").update(readback).digest("hex"), p_failure: null }, signal);
      if (acknowledged === true) sealed += 1;
    } catch {
      signal.throwIfAborted();
      await rpc(service, "ack_aerial_photo_cleanup", { ...parameters, p_bytes: null, p_sha256: null,
        p_failure: "Storage sealing or acknowledgment unconfirmed" }, signal);
    }
  }
  return { examined: keys.length, sealed };
}

const startSchema = z.object({ requestId: uuid, filename: z.string().min(1).max(255), byteSize: positive, cancel: z.boolean().optional() }).strict();
export type AerialIntakeRouteContext = { params: Promise<{ missionId: string; intakeId?: string }> };
export function aerialIntakeResponse(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", "Pragma": "no-cache" } });
}

// Centralized handlers keep every write a session-bound human console action.
export async function handleAerialIntake(request: NextRequest, context: AerialIntakeRouteContext,
  operation: "start" | "status" | "cancel" | "complete") {
  const audit = createApiAuditLogger(`aerial.photo-intake.${operation}`, request);
  try {
    if (operation !== "status") requireProviderBrowserOrigin(request);
    const params = z.object({ missionId: uuid, intakeId: uuid.optional() }).parse(await context.params);
    const userClient = await createClient();
    const { data: { user }, error } = await userClient.auth.getUser();
    if (error || !user) return aerialIntakeResponse({ error: "Unauthorized" }, 401);
    const mission = await userClient.from("aerial_missions").select("id, workspace_id").eq("id", params.missionId).maybeSingle();
    if (mission.error) throw new AerialIntakeError("Mission access could not be checked.");
    if (!mission.data) return aerialIntakeResponse({ error: "Mission not found" }, 404);
    const member = await userClient.from("workspace_members").select("role").eq("workspace_id", mission.data.workspace_id).eq("user_id", user.id).maybeSingle();
    if (member.error) throw new AerialIntakeError("Workspace access could not be checked.");
    if (!member.data || !["owner", "admin", "member"].includes(String(member.data.role))) return aerialIntakeResponse({ error: "A mission writer is required" }, 403);
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(50_000)]);
    const service = createServiceRoleClient({ fetchImpl: (input, init) => fetch(input, { ...init,
      signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal }) });
    if (operation === "start") {
      const read = await readJsonWithLimit(request, BODY_LIMITS.smallJson);
      if (!read.ok) return read.response;
      const response = await startAerialPhoto(service, user.id, params.missionId, startSchema.parse(read.data));
      audit.info("aerial_photo_intake_result", { operation, missionId: params.missionId, userId: user.id, status: response.status });
      return aerialIntakeResponse(response.body, response.status);
    }
    if (!params.intakeId) return aerialIntakeResponse({ error: "Invalid intake identity" }, 400);
    if (operation === "complete") {
      const read = await readJsonWithLimit(request, BODY_LIMITS.smallJson);
      if (!read.ok) return read.response;
      z.object({}).strict().parse(read.data);
      const response = await completeAerialPhoto(service, user.id, params.missionId, params.intakeId, signal);
      audit.info("aerial_photo_intake_result", { operation, missionId: params.missionId, intakeId: params.intakeId, userId: user.id, status: response.status });
      return aerialIntakeResponse(response.body, response.status);
    }
    const saved = checkedSnapshot(await rpc(service, operation === "cancel" ? "close_aerial_photo_intake" : "aerial_photo_intake_status",
      { ...scope(user.id, params.missionId, params.intakeId), ...(operation === "cancel" ? { p_reason: "cancelled" } : {}) }, signal), user.id, params.missionId);
    return aerialIntakeResponse(result(saved), operation === "cancel" ? 200 : statusCode(saved));
  } catch (error) {
    audit.warn("aerial_photo_intake_unconfirmed", { operation, status: error instanceof AerialIntakeError ? error.status : 503 });
    if (error instanceof AerialIntakeError) return aerialIntakeResponse({ error: error.message }, error.status);
    if (error instanceof ProviderRequestError) return aerialIntakeResponse({ error: "The request must come from this OpenPlan site." }, error.status);
    if (error instanceof z.ZodError) return aerialIntakeResponse({ error: "Invalid photo intake request" }, 400);
    // Do not echo Storage URLs, database metadata or request bodies.
    return aerialIntakeResponse({ error: "Photo intake is unavailable. Check its retained status before retrying." }, 503);
  }
}
