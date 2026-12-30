"use client";
import { createContext, useCallback, useContext, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { newReportingPeriod, type ActualCommand, type ManagementCommand, type ReportingPeriod } from "@/lib/programs/work-program/reporting";
import type { ReimbursementClaim, ReimbursementCommand } from "@/lib/programs/work-program/reimbursement";
import type { CloseoutAssessment, CloseoutCommand } from "@/lib/programs/work-program/closeout";

export type PendingSave<T> = { submitted?: T; other?: T } | null;
type Drafts = {
  pendingReporting: PendingSave<ActualCommand | ManagementCommand>;
  pendingPacket: PendingSave<ReimbursementCommand>;
  pendingCloseout: PendingSave<CloseoutCommand>;
  staffEntry: ActualCommand;
  managerEntry: ActualCommand;
  periodEditor: { period: ReportingPeriod; saved: ReportingPeriod | null; cutoff: string | null; copiedFrom: string | null };
  rate: { staffId: string; startsOn: string; endsOn: string; hourlyCost: string; sourceReference: string };
  packet: ReimbursementClaim;
  actionNotes: Record<string, { text: string; requestId?: string }>;
  closeoutReport: string;
  reconciliation: { reportId: string; sourceHash: string; version: number; assessment: CloseoutAssessment } | null;
};
type ByOwner = Record<string, Partial<Drafts>>;
const DraftContext = createContext<{ owner: string; draft?: Partial<Drafts>; update: Dispatch<SetStateAction<ByOwner>> } | null>(null);

/** Keep form edits in this panel's memory while a denied read removes the editors
 * and their private records. Only a fresh authorized read mounts them again. */
export function ReportingDrafts({ owner, children }: { owner: string; children: ReactNode }) {
  const [drafts, update] = useState<ByOwner>({});
  return <DraftContext.Provider value={{ owner, draft: drafts[owner], update }}>{children}</DraftContext.Provider>;
}

/** Tag only the edit included in this request. A later edit (even the same
 * words typed again) belongs to the next decision, including across retries. */
export function useActionNote(scope: string) {
  const [notes, update] = useReportingDraft("actionNotes", {});
  const note = notes[scope]?.text ?? "";
  function setNote(text: string) {
    update(current => ({ ...current, [scope]: { text } }));
  }
  function startAction() {
    const requestId = crypto.randomUUID();
    update(current => ({ ...current, [scope]: { text: note, requestId } }));
    return requestId;
  }
  function confirmNote(requestId: string) {
    update(current => {
      const key = Object.keys(current).find(id => current[id].requestId === requestId);
      if (!key) return current;
      const remaining = { ...current };
      delete remaining[key];
      return remaining;
    });
  }
  return { note, setNote, startAction, confirmNote };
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
  const action = useActionNote(`period:${editor.period.id}`);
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
