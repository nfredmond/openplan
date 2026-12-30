"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { describeReadFailure } from "@/lib/http/request-failure";
import { Button } from "@/components/ui/button";
import { ReadOnlyAccessNote } from "@/components/workspaces/read-only-access-note";
import { ActualEntry, newActual, type OpenSource, type ReportingData, type SaveEntry } from "./actual-entry";
import { useEntryZone } from "./display";
import { ReimbursementPanel } from "./reimbursement-panel";
import { PeriodReporting } from "./period-reporting";
import { ReportingDrafts, useConfirmRetriedEntry, usePeriodEditor } from "./reporting-drafts";
import { RetrySave } from "@/components/ui/retry-save";
import { expectedUserHeader } from "@/lib/http/expected-user";
import { EARLIER_SAVED, useWorkProgramSave } from "./use-work-program-save";
import type { ActualCommand, ManagementCommand, ReportingPeriod, PeriodReport } from "@/lib/programs/work-program/reporting";
type Data = ReportingData & { periods: ReportingPeriod[]; reports: PeriodReport[]; events: { id: string; revision_id: string; kind: string; payload: { targetEventId?: string } }[] };
type Props = { programId: string; workspaceId: string; userId: string };
/** `canWrite` is the `programs.write` check the routes make. Without it there is nothing here to enter or read. */
export function ReportingPanel({ canWrite, ...props }: Props & { canWrite: boolean }) {
 const owner = `${props.workspaceId}:${props.programId}:${props.userId}`;
 return <ReportingDrafts owner={owner}>
  {canWrite ? <ProgramReporting key={owner} {...props}/> :
   <div className="space-y-1"><ReadOnlyAccessNote/><p className="text-sm">Time and costs are shown only to people who enter or manage them.</p></div>}
 </ReportingDrafts>;
}
function ProgramReporting({ programId, workspaceId, userId }: Props) {
 const confirmRetry = useConfirmRetriedEntry(), { timeZone } = useEntryZone();
 const { confirm: confirmPeriod } = usePeriodEditor();
 const openSource = useRef<OpenSource>(null);
 const [reading, setReading] = useState(false);
 const read = useRef(0);
 const [data, setData] = useState<Data | null>(null), [busy, setBusy] = useState(false);
 const key = `owp-reporting-pending:${userId}:${programId}`, url = `/api/programs/${programId}/work-program/reporting`;
 const { pending, restore, held, submit, message, setMessage, notice, refusal, guidance } = useWorkProgramSave<ActualCommand | ManagementCommand>(url, key, userId);
 const reload = useCallback(async () => {
  const attempt = ++read.current;
  setReading(true);
  try {
   const response = await fetch(url, { cache: "no-store", headers: expectedUserHeader(userId) });
   if (attempt === read.current && [401, 403, 404].includes(response.status)) setData(null);
   const result = await response.json();
   if (!response.ok) throw new Error(result.error);
   if (attempt === read.current) { setData(result); return result as Data; }
  } catch (error) {
   if (attempt === read.current) {
    // Keep typed form values while withdrawing stale source counts and pickers.
    setData(old => old && { ...old, timeSources: undefined, spendSources: undefined });
    throw error;
   }
  } finally { if (attempt === read.current) setReading(false); }
 }, [url, userId]);
 useEffect(() => { void reload().catch(e => setMessage(describeReadFailure(e, "read the entries"))); try { const saved = localStorage.getItem(key); if (saved) restore(JSON.parse(saved)); } catch { setMessage("A save kept in this browser could not be read. Check below whether it was saved before you enter it again."); } }, [reload, key, restore, setMessage]);
 const save: SaveEntry<ActualCommand | ManagementCommand> = async (command, refused) => {
  setBusy(true);
  try {
   if (!await submit(command, refused)) return false;
   if (pending && !held && "entryId" in command) confirmRetry(command.requestId, manager => newActual(command.revisionId, manager, timeZone));
   const saved = held ? EARLIER_SAVED : "Saved.";
   let text = saved;
   const refreshed = await reload().catch(error => {
    text = `${saved} The entries could not be refreshed. ${describeReadFailure(error, "read the entries")} Press Reload entries to see them.`;
   });
   if (pending && !held && "periodId" in command) confirmPeriod(command, refreshed?.periods);
   // An import saves row by row and says by its own button how it went.
   if (refused) setMessage(text); else refusal.say(text, message => { setMessage(message); notice.focus(); });
   return true;
  } finally { setBusy(false); }
 };
 return <div className="space-y-6 min-w-0" {...refusal.pressed}><nav aria-label="Work program sections" className="flex flex-wrap gap-4 text-sm underline">{!!data?.revisions.length && <a href="#actual-work">Actual work</a>}{data?.canManage && data.revisions.length > 0 && <><a href="#period-reports">Period reports</a><a href="#budget-position">Budget position</a><a href="#reimbursement-packets">Reimbursement packets</a><a href="#closeout-review">Closeout review</a><a href="#closeout-reconciliation">Saved reconciliation</a></>}<a href="#preparation">Preparation and adoption history</a><a href={`/invoicing?direction=receivables&workspaceId=${encodeURIComponent(workspaceId)}#staff-time-access`}>Staff and account setup</a></nav><div className="flex flex-wrap gap-3"><Button className="h-auto min-h-10 max-w-full whitespace-normal" variant="outline" disabled={busy || reading} onClick={() => { setMessage(""); void reload().catch(e => setMessage(describeReadFailure(e, "read the entries"))); }}>{reading ? "Reloading entries…" : "Reload entries"}</Button></div><div ref={notice.ref} tabIndex={-1} className="space-y-3">{message && <p role="status" className="rounded-lg border p-3 text-sm">{message}</p>}{pending && <RetrySave what={guidance} busy={busy} onRetry={() => void save(pending)}/>}</div>{data ? data.revisions.length ? <><ActualEntry key={String(data.canManage)} ref={openSource} programId={programId} data={data} save={save} disabled={busy || !!pending}/>{data.canManage && <><PeriodReporting openSource={(...args) => openSource.current?.(...args)} reading={reading} programId={programId} data={data} save={save} disabled={busy || !!pending}/><ReimbursementPanel programId={programId} userId={userId} reports={data.reports}/></>}</> : <p>Save the work program before you enter time or costs. Adopt it before you issue a report.</p> : message && !reading ? <p role="alert">Reporting unavailable. Reload entries to try again.</p> : <p>Loading reporting entries…</p>}</div>;
}
