import { useCallback, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { expectedUserHeader } from "@/lib/http/expected-user";
import { useEntryRefusal, type Refusal } from "@/components/ui/entry-refusal";
import { useFocusNotice } from "@/components/ui/retry-save";
import { HELD_SAVE, sendRecoverableSave } from "@/lib/http/recoverable-save";
import type { ReportingData } from "./actual-entry";
import { ownStaffTime, useRefusedDrafts, type PendingSave, type ReportingCommand } from "./reporting-drafts";

export const EARLIER_SAVED = "The earlier request was saved. Your changes here are still unsaved.";

/** A newer read or a replacement editor supersedes both the response and
 * its body. Withdraw private records even when a refusal has no JSON. */
export function useHistoryRead<T>(userId: string) {
  const sequence = useRef(0);
  const [state, setState] = useState<"idle" | "reading" | "ready">("idle");
  // A save can deny access while an earlier history read is still in flight.
  function invalidate() {
    sequence.current++;
    setState("idle");
  }
  useLayoutEffect(() => () => { sequence.current++; }, []);
  const read = useCallback(async (url: string, withdraw?: () => void): Promise<T | undefined> => {
    const attempt = ++sequence.current;
    setState("reading");
    try {
      const response = await fetch(url, { cache: "no-store", headers: expectedUserHeader(userId) });
      if (attempt !== sequence.current) return;
      if ([401, 403, 404].includes(response.status)) withdraw?.();
      const body = await response.json();
      if (attempt !== sequence.current) return;
      if (!response.ok) throw new Error(body.error);
      setState("ready");
      return body as T;
    } catch (error) {
      if (attempt !== sequence.current) return;
      setState("idle");
      throw error;
    }
  }, [userId]);
  return { read, reading: state === "reading", historyAvailable: state === "ready", invalidate };
}

/** Keep the exact local submission until its outcome is known here. Another
 * editor can clear or replace the storage slot while this one is withdrawn. */
export function useWorkProgramSave<T extends ReportingCommand>(
  url: string, key: string, userId: string,
  [recovery, setRecovery]: readonly [PendingSave<T>, Dispatch<SetStateAction<PendingSave<T>>>, boolean],
  settleNote: (command: T, outcome: "saved" | "refused") => void,
  reporting?: { data: ReportingData | null; invalidate: () => void },
) {
  const active = useRef(true);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const { keep, earlier } = useRefusedDrafts(userId);
  const refusal = useEntryRefusal(), notice = useFocusNotice();
  const [message, setMessage] = useState("");
  const [starting, setStarting] = useState(false);
  const pending = recovery?.other ?? (starting ? null : recovery?.submitted) ?? null;
  const held = !!recovery?.other;
  const restore = useCallback((other: T) => {
    setRecovery(current => current?.submitted?.requestId === other.requestId ? current : { ...current, other });
  }, [setRecovery]);
  const [guidance, setGuidance] = useState<string>();

  async function submit<R>(command: T, confirm: (body: Record<string, unknown>) => R, refusedRow?: (why: Refusal) => unknown) {
    setMessage(""); refusal.clear();
    // The shared retry can outlive a full tab's backup. Keep its origin
    // separate from the exact POST body. Never infer it from the retrying role.
    const origin = `${key}:staff:${command.requestId}`;
    let staffAuthor = held ? undefined : recovery?.staffAuthor;
    if (!pending) {
      setStarting(true);
      staffAuthor = reporting?.data && ownStaffTime(command, reporting.data, userId) ? userId : undefined;
      setRecovery({ submitted: command, staffAuthor });
    }
    try {
      if (held && localStorage.getItem(origin) === userId) staffAuthor = userId;
      if (!pending && staffAuthor) localStorage.setItem(origin, staffAuthor);
    } catch { /* Without a recorded author, a shared retry stays private to managers. */ }
    const result = await sendRecoverableSave(url, key, command, pending, userId);
    setStarting(false);
    if ("status" in result && result.status && [401, 403, 404].includes(result.status)) reporting?.invalidate();
    const settled = result.outcome === "saved" || (result.outcome === "refused" && !result.kept);
    if (staffAuthor && (settled || (result.outcome === "held" && !pending))) {
      try { localStorage.removeItem(origin); } catch { /* The marker contains only the author ID. */ }
    }
    if (result.outcome === "held") {
      // A blocked first attempt was never sent. A blocked retry is still unresolved.
      setRecovery(current => {
        if (current?.submitted?.requestId !== command.requestId && current?.other?.requestId !== command.requestId) return current;
        const submitted = pending ? current.submitted : undefined;
        const retained = submitted ? { submitted, staffAuthor: current.staffAuthor } : {};
        return submitted?.requestId === result.command.requestId ? retained : { ...retained, other: result.command };
      });
    } else if (settled) {
      // Settle evidence even if this editor does not own the active form.
      settleNote(command, result.outcome);
      if (pending && result.outcome === "refused") keep(command, staffAuthor);
      setRecovery(current => {
        if (current?.submitted?.requestId === command.requestId) return current.other ? { other: current.other } : null;
        if (current?.other?.requestId === command.requestId) return current.submitted ? { submitted: current.submitted, staffAuthor: current.staffAuthor } : null;
        return current;
      });
    }
    if (result.outcome === "saved") {
      const confirmed = held ? undefined : confirm(result.body);
      return active.current ? { ...result, confirmed } : null;
    }
    if (!active.current) return null;
    // A late history read can replace the status message. Keep sign-in instructions with Retry.
    setGuidance(result.outcome === "refused" && result.kept ? result.body.error : undefined);
    if (result.outcome === "refused" && result.kept) notice.focus();
    else if (result.outcome === "refused" && refusedRow) refusedRow(result.body);
    else {
      const why = result.outcome === "refused" ? result.body : result.outcome === "held" ? { error: HELD_SAVE } : result.message ? { error: result.message } : null;
      if (!why || pending || !refusal.refuse(why)) {
        setMessage(why ? why.error ?? "This was not saved. Try again." : "");
        notice.focus();
      }
    }
    return null;
  }

  return { pending, restore, held, earlier, submit, message, setMessage, notice, refusal, guidance };
}
