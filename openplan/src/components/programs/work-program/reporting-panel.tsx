"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useEntryRefusal } from "@/components/ui/entry-refusal";
import { ActualEntry, type OpenSource, type ReportingData } from "./actual-entry";
import { ReimbursementPanel } from "./reimbursement-panel";
import { PeriodReporting } from "./period-reporting";
import type { ActualCommand, ManagementCommand, ReportingPeriod, PeriodReport } from "@/lib/programs/work-program/reporting";
type Data = ReportingData & { periods: ReportingPeriod[]; reports: PeriodReport[]; events: { id: string; revision_id: string; kind: string; payload: { targetEventId?: string } }[] };
type Props = { programId: string; workspaceId: string; userId: string };
export function ReportingPanel(props: Props) {
 return <ProgramReporting key={`${props.workspaceId}:${props.programId}:${props.userId}`} {...props}/>;
}
function ProgramReporting({ programId, workspaceId, userId }: Props) {
 const openSource = useRef<OpenSource>(null), refusal = useEntryRefusal();
 const [reading, setReading] = useState(false);
 const read = useRef(0);
 const [data, setData] = useState<Data | null>(null), [message, setMessage] = useState(""), [busy, setBusy] = useState(false), [pending, setPending] = useState<ActualCommand | ManagementCommand | null>(null);
 const key = `owp-reporting-pending:${userId}:${programId}`, url = `/api/programs/${programId}/work-program/reporting`;
 const reload = useCallback(async () => {
  const attempt = ++read.current;
  setReading(true);
  try {
   const response = await fetch(url, { cache: "no-store" });
   const result = await response.json();
   if (!response.ok) {
    if (attempt === read.current && [401, 403, 404].includes(response.status)) setData(null);
    throw new Error(result.error);
   }
   if (attempt === read.current) setData(result);
  } catch (error) {
   if (attempt === read.current) {
    // Keep typed form values while withdrawing stale source counts and pickers.
    setData(old => old && { ...old, timeSources: undefined, spendSources: undefined });
    throw error;
   }
  } finally { if (attempt === read.current) setReading(false); }
 }, [url]);
 useEffect(() => { void reload().catch(e => setMessage(e.message)); try { const saved = localStorage.getItem(key); if (saved) setPending(JSON.parse(saved)); } catch { setMessage("Pending save could not be read. The local recovery text remains retained."); } }, [reload, key]);
 async function save(command: ActualCommand | ManagementCommand) {
  setBusy(true); setMessage(""); refusal.clear();
  try {
   localStorage.setItem(key, JSON.stringify(command)); setPending(command);
   const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(command) });
   const result = await response.json();
   if (!response.ok) { if (response.status < 500) { localStorage.removeItem(key); setPending(null); } if (refusal.refuse(result)) return false; throw new Error(result.error); }
   localStorage.removeItem(key); setPending(null);
   setMessage("Saved. The source entry and save identity are retained.");
   try { await reload(); } catch { setMessage("Save succeeded. Refresh failed; use Reload entries to see the saved version."); }
   return true;
  } catch (e) { setMessage(e instanceof Error ? e.message : "Save could not be confirmed. Retry the retained request."); return false; }
  finally { setBusy(false); }
 }
 return <div className="space-y-6 min-w-0" {...refusal.pressed}><nav aria-label="Work program sections" className="flex flex-wrap gap-4 text-sm underline"><a href="#actual-work">Actual work</a><a href="#period-reports">Period reports</a><a href="#budget-position">Budget position</a><a href="#reimbursement-packets">Reimbursement packets</a>{data?.canManage && <><a href="#closeout-review">Closeout review</a><a href="#closeout-reconciliation">Saved reconciliation</a></>}<a href="#preparation">Preparation and adoption history</a><a href={`/invoicing?direction=receivables&workspaceId=${encodeURIComponent(workspaceId)}#staff-time-access`}>Staff and account setup</a></nav><div className="flex flex-wrap gap-3"><Button className="h-auto min-h-10 max-w-full whitespace-normal" variant="outline" disabled={busy || reading} onClick={() => { setMessage(""); void reload().catch(e => setMessage(e.message)); }}>{reading ? "Reloading entries…" : "Reload entries"}</Button>{pending && <Button className="h-auto min-h-10 max-w-full whitespace-normal" disabled={busy} onClick={() => save(pending)}>Retry pending save</Button>}</div>{message && <p role="status" className="rounded-lg border p-3 text-sm">{message}</p>}{pending && <p role="alert">A save may have reached the server. Retry its retained request before creating another entry.</p>}{data ? data.revisions.length ? <><ActualEntry key={String(data.canManage)} ref={openSource} programId={programId} data={data} save={save} disabled={busy || !!pending}/>{data.canManage && <><PeriodReporting openSource={(...args) => openSource.current?.(...args)} reading={reading} programId={programId} data={data} save={save} disabled={busy || !!pending}/><ReimbursementPanel programId={programId} userId={userId} reports={data.reports}/></>}</> : <p>Save a preparation revision before entering actual work. Adopt it before issuing a management report.</p> : message && !reading ? <p role="alert">Reporting unavailable. Reload entries to try again.</p> : <p>Loading reporting entries…</p>}</div>;
}
