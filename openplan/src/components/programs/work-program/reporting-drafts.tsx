"use client";
import { createContext, useCallback, useContext, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { newReportingPeriod, type ActualCommand, type ManagementCommand, type ReportingPeriod } from "@/lib/programs/work-program/reporting";
import type { ReimbursementClaim } from "@/lib/programs/work-program/reimbursement";
import type { CloseoutAssessment } from "@/lib/programs/work-program/closeout";

type Drafts = {
  staffEntry: ActualCommand;
  managerEntry: ActualCommand;
  periodEditor: { period: ReportingPeriod; saved: ReportingPeriod | null; cutoff: string | null; copiedFrom: string | null; notes: Record<string, string> };
  rate: { staffId: string; startsOn: string; endsOn: string; hourlyCost: string; sourceReference: string };
  packet: ReimbursementClaim;
  packetNote: string;
  closeoutReport: string;
  closeoutNote: string;
  reconciliation: { reportId: string; sourceHash: string; version: number; assessment: CloseoutAssessment } | null;
  [key: `submitted:${string}`]: string | null;
};
type ByOwner = Record<string, Partial<Drafts>>;
const DraftContext = createContext<{ owner: string; draft?: Partial<Drafts>; update: Dispatch<SetStateAction<ByOwner>> } | null>(null);

/** Keep form edits in this panel's memory while a denied read removes the editors
 * and their private records. Only a fresh authorized read mounts them again. */
export function ReportingDrafts({ owner, children }: { owner: string; children: ReactNode }) {
  const [drafts, update] = useState<ByOwner>({});
  return <DraftContext.Provider value={{ owner, draft: drafts[owner], update }}>{children}</DraftContext.Provider>;
}

/** Retry runs outside the entry form, sometimes while the editor is unavailable. */
export function useConfirmRetriedEntry() {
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
    period: newReportingPeriod(), saved: null, cutoff: null, copiedFrom: null, notes: {},
  }));
  function confirm(command: PeriodCommand) {
    const { period } = editor;
    const matches = (row: ReportingPeriod) => row.id === command.periodId && row.version === command.expectedVersion;
    if (!matches(period)) return;
    const version = command.expectedVersion + 1;
    const state = { review: "review", return: "returned", issue: "issued", correct: "correcting" } as const;
    const confirmed = command.kind === "period"
      ? { ...period, version, name: command.name.trim(), starts_on: command.startsOn, ends_on: command.endsOn,
          baseline_id: command.baselineId, source_cutoff: command.sourceCutoff, progress: command.progress, note: command.note.trim() }
      : { ...period, state: state[command.kind], version,
          note: command.kind === "return" || command.kind === "correct" ? command.note.trim() : period.note };
    update(current => {
      if (!matches(current.period)) return current;
      const { notes } = current;
      return { period: confirmed, saved: confirmed, cutoff: null, copiedFrom: null,
        notes: command.kind !== "period" && notes[period.id] === command.note ? { ...notes, [period.id]: "" } : notes };
    });
    return (history: ReportingPeriod[] = []) => {
      const latest = history.find(row => row.id === period.id && row.version >= version);
      const saved = latest ? { ...latest, review_snapshot: null } : confirmed;
      update(current => current.period === confirmed || matches(current.period)
        ? { ...current, period: saved, saved, cutoff: null, copiedFrom: null } : current);
    };
  }
  return { editor, update, confirm, shared: useContext(DraftContext) !== null };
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
