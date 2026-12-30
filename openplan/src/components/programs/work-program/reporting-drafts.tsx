"use client";
import { createContext, useCallback, useContext, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { z } from "zod";
import { useKeptDraft } from "@/lib/ui/use-kept-draft";
import { newReportingPeriod, type ActualCommand, type ManagementCommand, type ReportingPeriod } from "@/lib/programs/work-program/reporting";
import type { ReimbursementClaim, ReimbursementCommand } from "@/lib/programs/work-program/reimbursement";
import type { CloseoutAssessment, CloseoutCommand } from "@/lib/programs/work-program/closeout";

export type PendingSave<T> = { submitted?: T; other?: T } | null;
const blankRate = { staffId: "", startsOn: "", endsOn: "", hourlyCost: "", sourceReference: "" };
type ActionNote = { text: string; submission?: { requestId: string; action: string; version: string | number } };
type Drafts = {
  pendingReporting: PendingSave<ActualCommand | ManagementCommand>;
  pendingPacket: PendingSave<ReimbursementCommand>;
  pendingCloseout: PendingSave<CloseoutCommand>;
  staffEntry: ActualCommand;
  managerEntry: ActualCommand;
  periodEditor: { period: ReportingPeriod; saved: ReportingPeriod | null; cutoff: string | null; copiedFrom: string | null };
  rate: { fields: typeof blankRate; requestId?: string };
  packet: ReimbursementClaim;
  actionNotes: Record<string, ActionNote>;
  closeoutReport: string;
  reconciliation: { reportId: string; sourceHash: string; version: number; assessment: CloseoutAssessment } | null;
};
type ByOwner = Record<string, Partial<Drafts>>;
const DraftContext = createContext<{ owner: string; draft?: Partial<Drafts>; update: Dispatch<SetStateAction<ByOwner>> } | null>(null);

// A draft may be incomplete or refused. Preserve its raw fields independently
// of the immutable command, even if another tab takes the shared storage slot.
const rateFields = z.strictObject({
  staffId: z.string(), startsOn: z.string(), endsOn: z.string(), hourlyCost: z.string(), sourceReference: z.string(),
});
const rateCopy = z.strictObject({
  fields: rateFields, requestId: z.string().uuid().optional(),
  submitted: rateFields.extend({ kind: z.literal("rate"), requestId: z.string().uuid(), rateId: z.string().uuid() }).optional(),
});
function RateBackup({ owner, draft, update, visible }: {
  owner: string; draft?: Partial<Drafts>; update: Dispatch<SetStateAction<ByOwner>>; visible: boolean;
}) {
  const rate = draft?.rate;
  const command = draft?.pendingReporting?.submitted;
  const submitted = command?.kind === "rate" ? command : undefined;
  const copy = rate && (submitted || Object.values(rate.fields).some(Boolean)) ? { ...rate, submitted } : null;
  const kept = useKeptDraft(`owp-rate:${owner}`, copy, raw => {
    if (!rateCopy.safeParse(raw).success) return;
    // Keep the original request field order for exact replay.
    const { submitted, ...rate } = raw as z.infer<typeof rateCopy>;
    update(all => all[owner]?.rate ? all : {
      ...all, [owner]: { ...all[owner], rate, ...(submitted && { pendingReporting: { submitted } }) },
    });
  });
  return visible && !kept ? <p role="alert">This browser could not update the rate draft. Keep this tab open and copy your edits before reloading.</p> : null;
}

/** Only a fresh authorized history read mounts the private editors. Keep the
 * backup active for late receipts even while another owner is selected. */
export function ReportingDrafts({ owner, children }: { owner: string; children: ReactNode }) {
  const [drafts, update] = useState<ByOwner>({});
  const owners = [owner, ...Object.keys(drafts).filter(id => id !== owner && drafts[id].rate)];
  return <DraftContext.Provider value={{ owner, draft: drafts[owner], update }}>
    {owners.map(id => <RateBackup key={id} owner={id} draft={drafts[id]} update={update} visible={owner === id}/>)}
    {children}
  </DraftContext.Provider>;
}

/** Only submitted text is bound to a decision. A later edit, even the same
 * words typed again, stays available when the earlier request is confirmed. */
export function useActionNote(scope: string, version: string | number) {
  const [notes, update] = useReportingDraft("actionNotes", {});
  const key = `${scope}:${version}`;
  const submitted = notes[scope] ? undefined : notes[key];
  const note = notes[scope]?.text ?? submitted?.text ?? "";
  function setNote(text: string) {
    update(current => {
      const next = { ...current, [scope]: { text } };
      delete next[key];
      return next;
    });
  }
  function available(action: string) {
    return !!note.trim() && (!submitted || submitted.submission?.action === action);
  }
  function startAction(action: string) {
    const requestId = crypto.randomUUID();
    update(current => {
      const next = { ...current, [key]: { text: note, submission: { requestId, action, version } } };
      delete next[scope];
      return next;
    });
    return requestId;
  }
  function confirmNote(requestId: string) {
    update(current => {
      const id = Object.keys(current).find(id => current[id].submission?.requestId === requestId);
      if (!id) return current;
      const remaining = { ...current };
      delete remaining[id];
      return remaining;
    });
  }
  const previous = <>
    {submitted?.submission && <p className="text-sm">This note is for “{submitted.submission.action}”. Edit the note before choosing another action.</p>}
    {Object.entries(notes).map(([id, entry]) =>
      entry.submission && entry !== submitted && id.startsWith(scope + ":") && <details key={id} className="text-sm">
        <summary>Earlier note for “{entry.submission.action}” · version {entry.submission.version}</summary>
        <p className="whitespace-pre-wrap break-words">{entry.text}</p>
      </details>)}
  </>;
  return { note, setNote, startAction, confirmNote, available, previous };
}

/** A retry can settle outside the rate form. Retire only the edit it sent. */
export function useRateDraft() {
  const [draft, update] = useReportingDraft("rate", { fields: blankRate });
  function editRate(change: Partial<typeof blankRate>) {
    update(current => ({ fields: { ...current.fields, ...change } }));
  }
  function startRate() {
    const requestId = crypto.randomUUID();
    update({ fields: draft.fields, requestId });
    return { kind: "rate" as const, requestId, rateId: crypto.randomUUID(), ...draft.fields };
  }
  function confirmRate(requestId: string) {
    update(current => current.requestId === requestId ? { fields: blankRate } : current);
  }
  return { rate: draft.fields, editRate, startRate, confirmRate };
}

/** A receipt can arrive while the entry form is unavailable or displaying another draft. */
export function useConfirmEntry() {
  const scope = useContext(DraftContext);
  return (requestId: string, blank: (manager: boolean) => ActualCommand) => {
    if (!scope) return;
    const { owner, draft, update } = scope;
    for (const field of ["staffEntry", "managerEntry"] as const) {
      const entry = draft?.[field];
      if (entry?.requestId !== requestId) continue;
      const next = blank(field === "managerEntry");
      update(all => all[owner]?.[field] === entry ? { ...all, [owner]: { ...all[owner], [field]: next } } : all);
    }
  };
}

type PeriodCommand = Extract<ManagementCommand, { periodId: string }>;

/** Settle the receipt before waiting for history, so a remount sees the
 * saved version. Only that same selection can receive the refreshed row. */
export function usePeriodEditor() {
  const [editor, update] = useReportingDraft("periodEditor", () => ({
    period: newReportingPeriod(), saved: null, cutoff: null, copiedFrom: null,
  }));
  const action = useActionNote(`period:${editor.period.id}`, editor.period.version);
  function confirm(command: PeriodCommand) {
    if (command.kind !== "period") action.confirmNote(command.requestId);
    const version = command.expectedVersion + 1;
    const state = { review: "review", return: "returned", issue: "issued", correct: "correcting" } as const;
    function reconcile(history: ReportingPeriod[] = []) {
      const latest = history.find(row => row.id === command.periodId && row.version >= version);
      update(current => {
        const { period } = current;
        if (period.id !== command.periodId) return current;
        // A period can be reopened during either the POST or the history read.
        const refreshing = latest && period.version === version && period === current.saved && current.cutoff === null;
        if (period.version !== command.expectedVersion && !refreshing) return current;
        const saved = latest ? { ...latest, review_snapshot: null } : command.kind === "period"
          ? { ...period, version, name: command.name.trim(), starts_on: command.startsOn, ends_on: command.endsOn,
              baseline_id: command.baselineId, source_cutoff: command.sourceCutoff, progress: command.progress, note: command.note.trim() }
          : { ...period, state: state[command.kind], version,
              note: command.kind === "return" || command.kind === "correct" ? command.note.trim() : period.note };
        return { period: saved, saved, cutoff: null, copiedFrom: null };
      });
    }
    reconcile();
    return reconcile;
  }
  return { editor, update, action, confirm, shared: useContext(DraftContext) !== null };
}

export function useReportingDraft<K extends keyof Drafts>(field: K, initial: Drafts[K] | (() => Drafts[K])) {
  const scope = useContext(DraftContext);
  const [local, setLocal] = useState<Drafts[K]>(initial);
  const owner = scope?.owner, update = scope?.update;
  const set = useCallback((change: SetStateAction<Drafts[K]>) => {
    if (!owner || !update) return;
    update(all => {
      const draft = all[owner];
      const current = draft?.[field] ?? local;
      const value = typeof change === "function" ? change(current) : change;
      return Object.is(current, value) ? all : { ...all, [owner]: { ...draft, [field]: value } };
    });
  }, [field, local, owner, update]);
  return [scope?.draft?.[field] ?? local, scope ? set : setLocal, scope?.draft?.[field] !== undefined] as const;
}
