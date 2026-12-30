import { useCallback, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { expectedUserHeader } from "@/lib/http/expected-user";
import { useEntryRefusal, type Refusal } from "@/components/ui/entry-refusal";
import { useFocusNotice } from "@/components/ui/retry-save";
import { HELD_SAVE, sendRecoverableSave } from "@/lib/http/recoverable-save";
import { useReportingDraft } from "./reporting-drafts";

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

/** A restored request may have come from another tab while the editor was
 * unavailable. Only the request started here can settle this editor's draft. */
export function useWorkProgramSave<T extends { requestId: string }>(
  url: string, key: string, userId: string,
  [pending, setPending]: readonly [T | null, Dispatch<SetStateAction<T | null>>, boolean],
) {
  const active = useRef(true);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const refusal = useEntryRefusal(), notice = useFocusNotice();
  const [message, setMessage] = useState("");
  const [submittedId, setSubmittedId] = useReportingDraft(`submitted:${key}`, null);
  const held = pending !== null && pending.requestId !== submittedId;
  const [guidance, setGuidance] = useState<string>();

  async function submit<R>(command: T, confirm: (body: Record<string, unknown>) => R, refusedRow?: (why: Refusal) => unknown) {
    setMessage(""); refusal.clear();
    if (!pending) setSubmittedId(command.requestId);
    const result = await sendRecoverableSave(url, key, command, pending, userId);
    // A remount may have restored the in-flight command. Settle just that
    // request before checking whether this editor can still display the result.
    if (!active.current && result.outcome !== "saved") return null;
    if (result.outcome === "unknown" || (result.outcome === "refused" && result.kept)) {
      setPending(command);
    } else {
      setSubmittedId(current => current === command.requestId ? null : current);
      if (result.outcome === "held") setPending(result.command);
      else setPending(current => current?.requestId === command.requestId ? null : current);
    }
    if (result.outcome === "saved") {
      const confirmed = held ? undefined : confirm(result.body);
      return active.current ? { ...result, confirmed } : null;
    }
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

  return { pending, restore: setPending, held, submit, message, setMessage, notice, refusal, guidance };
}
