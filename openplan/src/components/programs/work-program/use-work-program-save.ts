import { useState } from "react";
import { useEntryRefusal, type Refusal } from "@/components/ui/entry-refusal";
import { useFocusNotice } from "@/components/ui/retry-save";
import { HELD_SAVE, sendRecoverableSave } from "@/lib/http/recoverable-save";
import { useReportingDraft } from "./reporting-drafts";

export const EARLIER_SAVED = "The earlier request was saved. Your changes here are still unsaved.";

/** A restored request may have come from another tab while the editor was
 * unavailable. Only the request started here can settle this editor's draft. */
export function useWorkProgramSave<T extends { requestId: string }>(url: string, key: string, userId: string) {
  const refusal = useEntryRefusal(), notice = useFocusNotice();
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState<T | null>(null);
  const [submittedId, setSubmittedId] = useReportingDraft(`submitted:${key}`, null);
  const held = pending !== null && pending.requestId !== submittedId;
  const [guidance, setGuidance] = useState<string>();

  async function submit(command: T, refusedRow?: (why: Refusal) => unknown) {
    setMessage(""); refusal.clear();
    if (!pending) setSubmittedId(command.requestId);
    const result = await sendRecoverableSave(url, key, command, pending, userId);
    // A late history read can replace the status message. Keep sign-in instructions with Retry.
    setGuidance(result.outcome === "refused" && result.kept ? result.body.error : undefined);
    if (result.outcome === "held") {
      setPending(result.command);
      setSubmittedId(null);
    } else if (result.outcome === "unknown" || (result.outcome === "refused" && result.kept)) {
      setPending(command);
    } else {
      setPending(null);
      setSubmittedId(null);
    }

    if (result.outcome === "saved") return result;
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
