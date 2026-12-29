"use client";
import { useInlineFormFocus } from "@/components/projects/use-inline-form-focus";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import { Loader2 } from "lucide-react";
import { useRegisterNotice } from "@/components/invoicing/register-with-notice";
import { Button } from "@/components/ui/button";
import { changedFields } from "@/lib/api/changed-fields";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { useEntryRefusal } from "@/components/ui/entry-refusal";
import { Input } from "@/components/ui/input";
import { describeRequestFailure } from "@/lib/http/request-failure";
import { formatWorkDeadlineDate } from "@/lib/work/deadlines";

type TimeEntryRowControlsProps = {
  workspaceId: string;
  timeEntryId: string;
  workProgramId?: string | null;
  entryDate: string | null;
  hours: number;
  billable: boolean;
  /** A billed entry is part of an invoice's backup and may not be corrected here. */
  billed: boolean;
  canWrite: boolean;
};

/**
 * CORRECTING A TIME ENTRY, from the register where the mistake is visible.
 *
 * `PATCH`/`DELETE /api/invoicing/time-entries/[timeEntryId]` were built, audited
 * and protected against editing billed time — and nothing called either one. The
 * register listed every entry and offered no way to change one, so eight hours
 * typed as eighty stayed eighty, and the only remedy was a second, negative
 * entry that no rate table can price.
 *
 * Only the two fields a person actually mistypes are editable here — the date
 * and the hours. Re-assigning an entry to different staff or a different
 * engagement is a different act with different consequences for an invoice, and
 * belongs to a fuller editor, not to an inline row fix.
 *
 * Mapped OWP time links to its traceable correction workflow.
 * An unmapped billed entry renders nothing at all. The route refuses it with a 409 and the
 * reason is structural (it is on an invoice already), so offering the control
 * and then explaining the refusal would be an invitation to a dead end.
 */
export function TimeEntryRowControls({
  workspaceId,
  timeEntryId,
  workProgramId,
  entryDate,
  hours,
  billable,
  billed,
  canWrite,
}: TimeEntryRowControlsProps) {
  const router = useRouter();
  const announce = useRegisterNotice();
  const [open, setOpen] = useState(false);
  const [confirmed,setConfirmed]=useState(false);
  const focus=useInlineFormFocus<HTMLButtonElement, HTMLFieldSetElement>(open);
  const [dateDraft, setDateDraft] = useState(entryDate ?? "");
  const [hoursDraft, setHoursDraft] = useState(String(hours));
  const [billableDraft, setBillableDraft] = useState(billable);
  const typed = { entryDate: dateDraft, hours: Number(hoursDraft), billable: billableDraft };
  const [saved, setSaved] = useState(typed);
  const [busy, setBusy] = useState<"save" | "delete" | null>(null);
  const [removed, setRemoved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refusal = useEntryRefusal();
  const { confirm, confirmDialog } = useConfirmDialog();

  useLeaveWarning(open && Object.keys(changedFields(saved, typed)).length > 0);

  if (!canWrite || removed) return null;
  if (workProgramId) {
    return <a className="openplan-inline-label" href={`/programs/${encodeURIComponent(workProgramId)}/work-program#actual-work`}>Correct in work program</a>;
  }
  if (billed) return null;

  /** The entry as the register shows it now. */
  function resetToEntry() {
    setError(null);
    setDateDraft(entryDate ?? "");
    setHoursDraft(String(hours));
    setBillableDraft(billable);
    setSaved({ entryDate: entryDate ?? "", hours, billable });
  }

  async function save() {
    setError(null);
    refusal.clear();
    // Only what was changed here, so an older page does not undo a colleague's edit.
    const changes = changedFields(saved, typed);
    if (Object.keys(changes).length === 0) {
      setOpen(false);
      return;
    }
    setBusy("save");
    try {
      const response = await fetch(`/api/invoicing/time-entries/${timeEntryId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          workspaceId,
          ...changes,
        }),
      });
      const payload = (await response.json().catch(() => null)) as
        | { error?: string; details?: string; problem?: string; field?: string }
        | null;
      if (!response.ok) {
        if (payload?.field && refusal.refuse(payload)) return;
        throw new Error(payload?.details || payload?.error || "Could not save this correction.");
      }
      setOpen(false);
      setConfirmed(true);
      router.refresh();
    } catch (cause) {
      setError(describeRequestFailure(cause, "save the correction"));
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    setError(null);
    const confirmed = await confirm({
      headline: "Remove this time entry?",
      consequence: `${hours} ${hours === 1 ? "hour" : "hours"}${entryDate ? ` on ${formatWorkDeadlineDate(entryDate)}` : ""}. This cannot be undone.`,
      confirmLabel: "Remove entry",
    });
    if (!confirmed) return;
    setBusy("delete");
    try {
      const response = await fetch(
        `/api/invoicing/time-entries/${timeEntryId}?workspaceId=${encodeURIComponent(workspaceId)}`,
        { method: "DELETE" }
      );
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(payload?.error || "Could not remove this entry.");
      }
      // The row is about to go, so the table says it.
      announce("Time entry removed.");
      setRemoved(true);
      router.refresh();
    } catch (cause) {
      setError(describeRequestFailure(cause, "remove the time entry"));
    } finally {
      setBusy(null);
    }
  }

  if (!open) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <button ref={focus.triggerRef} type="button" className="openplan-inline-label" onClick={() => { resetToEntry(); setConfirmed(false); setOpen(true); }}>
          Correct
        </button>
        {confirmed && <span role="status" className="text-sm">Saved.</span>}
        <button
          type="button"
          className="openplan-inline-label openplan-inline-label-muted"
          onClick={() => void remove()}
          disabled={busy === "delete"}
        >
          {busy === "delete" ? "Removing…" : "Remove"}
        </button>
        {error ? <span role="alert" className="text-xs text-red-700 dark:text-red-200">{error}</span> : null}
        {confirmDialog}
      </div>
    );
  }

  return (
    <form onSubmit={(event) => { event.preventDefault(); void save(); }} {...refusal.pressed}><fieldset ref={focus.formRef} disabled={busy === "save"} className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="Corrected date"
          name="entryDate"
          type="date"
          required
          className="h-8 w-[9.5rem]"
          value={dateDraft}
          onChange={(event) => setDateDraft(event.target.value)}
        />
        <Input
          aria-label="Corrected hours"
          name="hours"
          type="number"
          min="0.01"
          max="24"
          step="0.01"
          required
          className="h-8 w-24"
          value={hoursDraft}
          onChange={(event) => setHoursDraft(event.target.value)}
        />
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={billableDraft}
            onChange={(event) => setBillableDraft(event.target.checked)}
          />
          Billable
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm">
          {busy === "save" ? (
            <span className="inline-flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              Saving…
            </span>
          ) : (
            "Save correction"
          )}
        </Button>
        <button
          type="button"
          className="openplan-inline-label openplan-inline-label-muted"
          onClick={() => {
            setOpen(false);
            resetToEntry();
          }}
        >
          Cancel
        </button>
      </div>
      {error ? <p role="alert" className="text-xs text-red-700 dark:text-red-200">{error}</p> : null}
    </fieldset></form>
  );
}
