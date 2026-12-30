"use client";
import { createContext, useCallback, useContext, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import type { ActualCommand, ReportingPeriod } from "@/lib/programs/work-program/reporting";
import type { ReimbursementClaim } from "@/lib/programs/work-program/reimbursement";
import type { CloseoutAssessment } from "@/lib/programs/work-program/closeout";

type Drafts = {
  staffEntry: ActualCommand;
  managerEntry: ActualCommand;
  period: ReportingPeriod;
  cutoff: string | null;
  copiedFrom: string | null;
  periodNote: string;
  rate: { staffId: string; startsOn: string; endsOn: string; hourlyCost: string; sourceReference: string };
  packet: ReimbursementClaim;
  packetNote: string;
  closeoutReport: string;
  closeoutNote: string;
  reconciliation: { reportId: string; sourceHash: string; version: number; assessment: CloseoutAssessment } | null;
  [key: `held:${string}`]: string | null;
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
  return [scope?.draft?.[field] ?? local, scope ? set : setLocal] as const;
}
