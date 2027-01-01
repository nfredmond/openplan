import type { Refusal } from "@/components/ui/entry-refusal";
import { SIGNED_IN_AS_ANOTHER, expectedUserHeader } from "@/lib/http/expected-user";

/** A save the database answers the same way however often it is sent, because it keeps the request's identifier. */
type Command = { requestId: string };
export type SaveOutcome<T extends Command> =
  | { outcome: "saved"; body: Record<string, unknown> }
  /** `kept` when only its owner may send it, so the copy stays. */
  | { outcome: "refused"; body: Refusal; status?: number; kept?: true; conflict?: true }
  /** It may have been saved. The browser keeps it so it can be sent again unchanged. */
  | { outcome: "unknown"; status?: number; message?: string }
  /** An earlier save is still unknown, so nothing was sent. */
  | { outcome: "held"; command: T };

function accessDenied(status: number) {
  // The server can hide a private record behind a 404 after membership changes.
  return status === 401 || status === 403 || status === 404;
}

/**
 * Whether a save may have reached the database although it was not confirmed. Being signed out or slowed
 * down on a retry says nothing about the first try, so that stays unknown.
 */
export function mayHaveSaved(status: number, retry: boolean): boolean {
  return status === 408 || status >= 500 || (retry && (accessDenied(status) || status === 429));
}

/** Null means an empty slot. Never treat unreadable storage as permission to replace it. */
function keptSave<T extends Command>(key: string): T | null | undefined {
  try {
    const text = localStorage.getItem(key);
    if (text === null) return null;
    const entry = JSON.parse(text) as T | null;
    return typeof entry?.requestId === "string" && entry.requestId ? entry : undefined;
  } catch { return undefined; }
}

/** Dismiss only a matching save. Keep the retry visible if cleanup failed. */
function removeMatching<T extends Command>(key: string, command: T): T | null {
  const kept = keptSave<T>(key);
  if (kept === undefined) return command;
  if (kept?.requestId !== command.requestId) return kept;
  try { localStorage.removeItem(key); } catch { return command; }
  return null;
}

/** Normal attempts release the slot before the network call. A retry without
 * room for a marker needs the lock until its bounded request finishes. */
async function inSlot<T>(key: string, work: () => T | Promise<T>, blocked: T): Promise<T> {
  try {
    return await navigator.locks.request("openplan:save:" + key, work);
  } catch { return blocked; }
}

export function dropKeptSave<T extends Command>(key: string, command: T): Promise<T | null> {
  return inSlot(key, () => removeMatching(key, command), command);
}

const FULL = "Browser storage is full. Keep this tab open. Free space without clearing OpenPlan data, then retry the original save.";
const BLOCKED = "The browser could not coordinate this retry. Check site storage and use a current browser over HTTPS or localhost, then retry the original save.";

/** Preserve the exact command across tabs. A superseded refusal cannot settle a later attempt. */
export async function sendRecoverableSave<T extends Command>(
  url: string, key: string, command: T, retry: T | null, owner?: string,
  options?: { keepOnRetryConflict?: boolean; request?: (url: string, init: RequestInit) => Promise<Response> },
): Promise<SaveOutcome<T>> {
  const again = retry?.requestId === command.requestId;
  const initial = `openplan:first-save:${key}:${command.requestId}`;
  const unavailable: SaveOutcome<T> = again
    ? { outcome: "unknown", message: BLOCKED }
    : { outcome: "refused", body: { error: "This browser could not check earlier saves. Nothing was sent. Check site storage and use a current browser over HTTPS or localhost." } };
  type Attempt = { retrying: boolean; marker: string; attempt: string };
  const admitted = await inSlot<SaveOutcome<T> | Attempt>(key, () => {
    const stored = keptSave<T>(key);
    if (stored === undefined && !again) return unavailable;
    const kept = stored ?? retry;
    if (kept && kept.requestId !== command.requestId) return { outcome: "held", command: kept };

    const retrying = again || stored != null;
    // Older tabs use the presence of the first marker to detect a retry.
    // A retry must also be distinguishable from a later retry of the same request.
    const marker = retrying ? `openplan:retry:${key}:${command.requestId}` : initial;
    const attempt = crypto.randomUUID();
    if (retrying) {
      localStorage.removeItem(initial);
      localStorage.removeItem(marker);
    }
    try {
      localStorage.setItem(marker, attempt);
      if (stored === null) localStorage.setItem(key, JSON.stringify(command));
    } catch {
      localStorage.removeItem(marker);
      if (!retrying) return { outcome: "refused", body: { error: "This browser has no room to keep a copy of this save, so nothing was sent. Free space without clearing OpenPlan data and try again." } };
      // A missing marker cannot distinguish a late refusal from a newer retry.
      // Keep this slot exclusive instead. Never remove another request's copy.
      return post();
    }
    return { retrying, marker, attempt };
  }, unavailable);
  if ("outcome" in admitted) return admitted;
  return post(admitted);

  async function post(mark?: Attempt): Promise<SaveOutcome<T>> {
    const retrying = mark?.retrying ?? true;
    let response: Response | undefined;
    let body: (Refusal & Record<string, unknown>) | undefined;
    try {
      response = await (options?.request ?? fetch)(url, {
        ...(mark ? {} : { signal: AbortSignal.timeout(15_000) }),
        method: "POST", headers: { "Content-Type": "application/json", ...expectedUserHeader(owner) }, body: JSON.stringify(command),
      });
      body = await response.json();
    } catch { /* A lost response or unreadable receipt cannot confirm the save. */ }
    const access = response && accessDenied(response.status) ? { status: response.status } : {};
    const unknown: SaveOutcome<T> = { outcome: "unknown", ...access, ...(mark ? {} : { message: FULL }) };
    const saved: SaveOutcome<T> | null = response?.ok && body != null ? { outcome: "saved", body } : null;
    const changedUser: SaveOutcome<T> | null = body?.code === SIGNED_IN_AS_ANOTHER.code
      ? { outcome: "refused", ...access, body, kept: true } : null;
    // A file revision can be checked before receipt lookup. Never drop and then
    // restore such a retry into a slot another tab might have claimed.
    const conflict = retrying && options?.keepOnRetryConflict && response?.status === 409
      ? { outcome: "unknown" as const, status: 409 } : null;
    function settle(): SaveOutcome<T> {
      const current = !mark || localStorage.getItem(mark.marker) === mark.attempt;
      try {
        if (!response || (response.ok && !saved)) return unknown;
        if (changedUser) return changedUser;
        if (conflict) return conflict;
        if (mayHaveSaved(response.status, retrying)) return unknown;
        if (!saved && !current) return unknown;
        removeMatching(key, command);
        return saved ?? {
          outcome: "refused", ...access, ...(response.status === 409 ? { conflict: true } : {}),
          body: retrying ? { error: `The retry was refused: ${body?.error ?? "no reason was given."} Check below whether the first try was saved.` } : body ?? {},
        };
      } finally {
        if (mark && current) localStorage.removeItem(mark.marker);
      }
    }
    return mark ? inSlot<SaveOutcome<T>>(key, settle, changedUser ?? saved ?? conflict ?? unknown) : settle();
  }
}

export const HELD_SAVE = "An earlier save may have gone through. Retry it at the top of the page first.";
