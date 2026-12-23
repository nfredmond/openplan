// Browser-only transport. Local records contain intent and IDs, never photo
// bytes or signed URLs. Storage remains the only recipient of the File body.
export type PendingAerialUpload = {
  requestId: string; actorId: string; missionId: string; filename: string; byteSize: number; intakeId?: string;
};
export type AerialUploadStatus = { intakeId: string; state: string; present: boolean; deduped?: boolean };
export type AerialUploadOutcome = { ok: boolean; pending: boolean; deduped?: boolean; message?: string };
type Transport = typeof fetch;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function storageKey(actor: string, mission: string) { return `openplan:aerial-intakes:v1:${actor}:${mission}`; }

export function pendingAerialUploads(actor: string, mission: string): PendingAerialUpload[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(storageKey(actor, mission)) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw.filter((entry): entry is PendingAerialUpload => Boolean(entry && typeof entry === "object"
      && entry.actorId === actor && entry.missionId === mission && typeof entry.requestId === "string" && uuid.test(entry.requestId)
      && typeof entry.filename === "string" && entry.filename.length > 0 && entry.filename.length <= 255
      && Number.isSafeInteger(entry.byteSize) && entry.byteSize > 0
      && (entry.intakeId === undefined || (typeof entry.intakeId === "string" && uuid.test(entry.intakeId)))));
  } catch { return []; }
}
export function savePendingAerialUpload(value: PendingAerialUpload, remove = false): boolean {
  try {
    const all = pendingAerialUploads(value.actorId, value.missionId).filter(row => row.requestId !== value.requestId);
    if (!remove) all.push(value);
    localStorage.setItem(storageKey(value.actorId, value.missionId), JSON.stringify(all)); return true;
  } catch { return false; }
}
async function responseBody(response: Response): Promise<Record<string, unknown>> {
  const body: unknown = await response.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Photo intake returned an unreadable reply. Check the retained request.");
  return body as Record<string, unknown>;
}
function outcome(body: Record<string, unknown>, response: Response): AerialUploadOutcome {
  if (["attached", "deduped"].includes(String(body.state))) return body.present === true
    ? { ok: true, pending: false, deduped: body.deduped === true }
    : { ok: false, pending: false, message: "The earlier upload completed, but that saved photo has since been deleted." };
  if (["cancelled", "expired", "rejected"].includes(String(body.state))) return { ok: false, pending: false,
    message: `This upload is ${String(body.state)}. Choose the photo again to start a new request.` };
  return { ok: false, pending: true, message: typeof body.error === "string" ? body.error
    : response.status === 202 ? "This upload is retained and verification is pending. Check its status."
    : "The upload outcome is unconfirmed. Check this retained request before sending another copy." };
}
// Only the start RPC's exact absence receipt can end recovery without a row.
// Status codes and error text alone say nothing about earlier acknowledgments.
function noAdmission(body: Record<string, unknown>, response: Response, value: PendingAerialUpload, cancel: boolean): AerialUploadOutcome | null {
  const keys = ["protocol", "state", "actorId", "missionId", "requestId", "filename", "byteSize", "reason"];
  if (value.intakeId || Object.keys(body).length !== keys.length || !keys.every(key => Object.hasOwn(body, key))
    || body.protocol !== "aerial-photo-no-admission.v1" || body.state !== "not_admitted"
    || body.actorId !== value.actorId || body.missionId !== value.missionId || body.requestId !== value.requestId
    || body.filename !== value.filename || body.byteSize !== value.byteSize || typeof body.reason !== "string") return null;
  if (cancel && response.status === 200 && ["over_ceiling", "quota_refused", "cancelled"].includes(body.reason)) return { ok: false, pending: false,
    message: "No photo intake was admitted for this request. The recovery entry is cleared." };
  if (!cancel && response.status === 200 && body.reason === "cancelled") return { ok: false, pending: false,
    message: "This request was cancelled before a photo intake was admitted." };
  if (!cancel && response.status === 413 && ["over_ceiling", "quota_refused"].includes(body.reason)) {
    return { ok: false, pending: false, message: body.reason === "over_ceiling"
      ? "No photo intake was admitted. This file exceeds the installation's per-file ceiling."
      : "No photo intake was admitted. The workspace cannot reserve storage for this file." };
  }
  return null;
}
async function start(value: PendingAerialUpload, retain: (value: PendingAerialUpload) => void, transport: Transport, cancel = false) {
  const response = await transport(`/api/aerial/missions/${value.missionId}/imagery/uploads/start`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ requestId: value.requestId, filename: value.filename, byteSize: value.byteSize, ...(cancel ? { cancel: true } : {}) }),
  });
  const body = await responseBody(response);
  const refused = noAdmission(body, response, value, cancel);
  if (typeof body.intakeId === "string" && uuid.test(body.intakeId)) {
    value = { ...value, intakeId: body.intakeId }; retain(value);
  }
  const observed: AerialUploadOutcome = refused ?? (value.intakeId ? outcome(body, response) : { ok: false, pending: true,
    message: typeof body.error === "string" ? body.error : "The start outcome is unconfirmed. Keep this retained request for recovery." });
  return { response, body, value, outcome: observed };
}

export async function finishPendingAerialUpload(value: PendingAerialUpload,
  retain: (value: PendingAerialUpload) => void, transport: Transport = fetch): Promise<AerialUploadOutcome> {
  if (!value.intakeId) {
    const started = await start(value, retain, transport); value = started.value;
    if (!value.intakeId) return started.outcome;
  }
  const status = await transport(`/api/aerial/missions/${value.missionId}/imagery/uploads/${value.intakeId}`, { cache: "no-store" });
  const statusBody = await responseBody(status), observed = outcome(statusBody, status);
  if (!observed.pending || !status.ok) return observed;
  const complete = await transport(`/api/aerial/missions/${value.missionId}/imagery/uploads/${value.intakeId}/complete`, {
    method: "POST", headers: { "content-type": "application/json" }, body: "{}",
  });
  return outcome(await responseBody(complete), complete);
}

export async function uploadAerialPhoto(file: File, actorId: string, missionId: string,
  retain: (value: PendingAerialUpload) => void, transport: Transport = fetch): Promise<{ value: PendingAerialUpload; outcome: AerialUploadOutcome }> {
  let value: PendingAerialUpload = { requestId: crypto.randomUUID(), actorId, missionId, filename: file.name, byteSize: file.size };
  retain(value);
  const started = await start(value, retain, transport); value = started.value;
  if (!started.response.ok || typeof started.body.uploadUrl !== "string" || !value.intakeId) {
    return { value, outcome: started.outcome };
  }
  const put = await transport(started.body.uploadUrl, { method: "PUT", headers: { "content-type": "application/octet-stream", "x-upsert": "false" },
    body: file, redirect: "error" });
  if (!put.ok) return { value, outcome: { ok: false, pending: true, message: "Storage did not confirm the photo. Check this retained request." } };
  return { value, outcome: await finishPendingAerialUpload(value, retain, transport) };
}
export async function cancelPendingAerialUpload(value: PendingAerialUpload,
  retain: (value: PendingAerialUpload) => void, transport: Transport = fetch) {
  if (!value.intakeId) {
    const started = await start(value, retain, transport, true);
    return { value: started.value, outcome: started.outcome };
  }
  const response = await transport(`/api/aerial/missions/${value.missionId}/imagery/uploads/${value.intakeId}`, { method: "DELETE" });
  const body = await responseBody(response);
  return { value, outcome: outcome(body, response) };
}
