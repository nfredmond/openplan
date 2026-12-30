import type { Refusal } from "@/components/ui/entry-refusal";
import { SIGNED_IN_AS_ANOTHER, expectedUserHeader } from "@/lib/http/expected-user";

/** A save the database answers the same way however often it is sent, because it keeps the request's identifier. */
type Command = { requestId: string };
export type SaveOutcome<T extends Command> =
  | { outcome: "saved"; body: Record<string, unknown> }
  /** `kept` when only its owner may send it, so the copy stays. */
  | { outcome: "refused"; body: Refusal; status?: number; kept?: true; conflict?: true }
  /** It may have been saved. The browser keeps it so it can be sent again unchanged. */
  | { outcome: "unknown"; status?: number }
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
export function dropKeptSave<T extends Command>(key: string, command: T): T | null {
  const kept = keptSave<T>(key);
  if (kept === undefined) return command;
  if (kept?.requestId !== command.requestId) return kept;
  try { localStorage.removeItem(key); } catch { return command; }
  return null;
}

/**
 * Sends a save, keeping a copy in this browser under `key` until its outcome is known. `retry` is the save
 * whose outcome is unknown; sending it again uses the same request identifier, so it is never saved twice.
 * `owner` is the person whose id is in `key`. The server refuses the save when someone else is signed in.
 */
export async function sendRecoverableSave<T extends Command>(url: string, key: string, command: T, retry: T | null, owner?: string): Promise<SaveOutcome<T>> {
  const again = retry?.requestId === command.requestId;
  // Another tab may have settled this tab's save and be waiting on a newer one, so what is kept now comes first.
  const stored = keptSave<T>(key);
  if (stored === undefined && !again) {
    return { outcome: "refused", body: { error: "This browser could not check earlier saves. Nothing was sent. Check site storage and try again." } };
  }
  const kept = stored ?? retry;
  if (kept && kept.requestId !== command.requestId) return { outcome: "held", command: kept };
  // A retry in another tab cancels the first attempt's right to forget the command
  // after an access refusal. Keep this marker separate from the exact request body.
  const initial = `openplan:first-save:${key}:${command.requestId}`;
  const retrying = again || stored != null;
  if (retrying) {
    try { localStorage.removeItem(initial); } catch { return { outcome: "unknown" }; }
  }
  try {
    try {
      if (!retrying) localStorage.setItem(initial, "1");
      if (stored === null) localStorage.setItem(key, JSON.stringify(command));
    } catch {
      // An exact retry can still be sent from memory. Never overwrite an unreadable copy.
      if (!retrying) return { outcome: "refused", body: { error: "This browser has no room to keep a copy of this save, so nothing was sent. Clear some site data, then try again." } };
    }
    let response: Response;
    try {
      response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...expectedUserHeader(owner) }, body: JSON.stringify(command) });
    } catch { return { outcome: "unknown" }; }
    const body = await response.json().catch(() => null);
    const access = accessDenied(response.status) ? { status: response.status } : {};
    if (body?.code === SIGNED_IN_AS_ANOTHER.code) return { outcome: "refused", ...access, body, kept: true };
    if (response.ok ? body === null : mayHaveSaved(response.status, retrying)) return { outcome: "unknown", ...access };
    if (access.status || response.status === 429) {
      try { if (!localStorage.getItem(initial)) return { outcome: "unknown", ...access }; }
      catch { return { outcome: "unknown", ...access }; }
    }
    dropKeptSave(key, command);
    if (response.ok) return { outcome: "saved", body };
    return {
      outcome: "refused", ...access, ...(response.status === 409 ? { conflict: true } : {}),
      body: retrying ? { error: `The retry was refused: ${body?.error ?? "no reason was given."} Check below whether the first try was saved.` } : body ?? {},
    };
  } finally {
    if (!retrying) {
      try { localStorage.removeItem(initial); } catch { /* The command itself controls recovery. */ }
    }
  }
}
export const HELD_SAVE = "An earlier save may have gone through. Retry it at the top of the page first.";
