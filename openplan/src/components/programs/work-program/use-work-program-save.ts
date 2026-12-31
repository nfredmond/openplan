import { useCallback, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { expectedUserHeader } from "@/lib/http/expected-user";
import { useEntryRefusal, type Refusal } from "@/components/ui/entry-refusal";
import { useFocusNotice } from "@/components/ui/retry-save";
import { HELD_SAVE, sendRecoverableSave } from "@/lib/http/recoverable-save";
import { useRefusedDrafts, type PendingSave, type ReportingCommand } from "./reporting-drafts";

export const EARLIER_SAVED = "The earlier request was saved. Your changes here are still unsaved.";

/** A newer read or a replacement editor supersedes both the response and
 * its body. Withdraw private records even when a refusal has no JSON. */
export function useHistoryRead<T>(userId: string) {
  const sequence = useRef(0);
  const [reading, setReading] = useState(false);
  useLayoutEffect(() => () => { sequence.current++; }, []);
  const read = useCallback(async (url: string, withdraw?: () => void): Promise<T | undefined> => {
    const attempt = ++sequence.current;
    setReading(true);
    try {
      const response = await fetch(url, { cache: "no-store", headers: expectedUserHeader(userId) });
      if (attempt !== sequence.current) return;
      if ([401, 403, 404].includes(response.status)) withdraw?.();
      const body = await response.json();
      if (attempt !== sequence.current) return;
      if (!response.ok) throw new Error(body.error);
      return body as T;
    } catch (error) {
      if (attempt === sequence.current) throw error;
    } finally {
      if (attempt === sequence.current) setReading(false);
    }
  }, [userId]);
  return { read, reading };
}

/** Keep the exact local submission until its outcome is known here. Another
 * editor can clear or replace the storage slot while this one is withdrawn. */
export function useWorkProgramSave<T extends ReportingCommand>(
  url: string, key: string, userId: string,
  [recovery, setRecovery]: readonly [PendingSave<T>, Dispatch<SetStateAction<PendingSave<T>>>, boolean],
  settleNote: (command: T, held: boolean, outcome: "saved" | "refused") => void,
) {
  const active = useRef(true);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const { keep, earlier } = useRefusedDrafts();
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
    if (!pending) {
      setStarting(true);
      setRecovery({ submitted: command });
    }
    const result = await sendRecoverableSave(url, key, command, pending, userId);
    setStarting(false);
    if (result.outcome === "held") {
      // A blocked first attempt was never sent. A blocked retry is still unresolved.
      setRecovery(current => {
        if (current?.submitted?.requestId !== command.requestId && current?.other?.requestId !== command.requestId) return current;
        const submitted = pending ? current.submitted : undefined;
        return submitted?.requestId === result.command.requestId ? { submitted } : { submitted, other: result.command };
      });
    } else if (result.outcome === "saved" || (result.outcome === "refused" && !result.kept)) {
      // Settle evidence even if this editor does not own the active form.
      settleNote(command, held, result.outcome);
      if (pending && result.outcome === "refused") keep(command);
      setRecovery(current => {
        if (current?.submitted?.requestId === command.requestId) return current.other ? { other: current.other } : null;
        if (current?.other?.requestId === command.requestId) return current.submitted ? { submitted: current.submitted } : null;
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
