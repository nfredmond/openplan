'use client';
import { inWords } from "@/lib/text/words";
import { useEffect,useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { calendarDayOf, instantFromWallClock, timeZoneInputLabel, UTC_TIME_ZONE, type WorkspaceCalendar } from '@/lib/time/workspace-calendar';
type Job={id:string;report_id:string;scope:string;snapshot_format:number|null;filters_json:Record<string,unknown>;snapshot_sha256:string;status:string;phase:string;failure_detail:string|null;created_at:string;artifacts_json:Array<{format:string;checksum:string;byteLength:number}>};
/** `userId` is the signed-in person, whose unconfirmed request is kept for a retry. The page of one saved report prepares nothing and passes none.
 * `calendar` is the workspace calendar; the received-date filters are whole days on it. Absent means UTC, said so. */
export function EngagementReviewFiles({userId,campaignId,reportId,readOnly=false,categories=[],calendar}:{userId?:string;campaignId:string;reportId?:string;readOnly?:boolean;categories?:Array<{id:string;label:string}>;calendar?:WorkspaceCalendar|null}) {
 const timeZone=calendar?.timeZone??UTC_TIME_ZONE,zoneLabel=timeZoneInputLabel(calendar);
 const [jobs,setJobs]=useState<Job[]>([]),[scope,setScope]=useState('internal'),[status,setStatus]=useState('all'),[error,setError]=useState<string|null>(null),[busy,setBusy]=useState(false);
 const [canEditCampaign,setCanEditCampaign]=useState(false),[categoryId,setCategoryId]=useState('');
 const canWrite=canEditCampaign && !readOnly;
 const storageKey=`openplan-engagement-export-request:${userId}:${campaignId}`;
 const [from,setFrom]=useState(''),[to,setTo]=useState('');
 const [request,setRequest]=useState<{id:string;payload:string}|null>(null);
 useEffect(()=>{
  let cancelled=false;
  queueMicrotask(()=>{try {const raw=localStorage.getItem(storageKey);if(!raw||cancelled)return;const saved=JSON.parse(raw),selection=JSON.parse(saved.payload);if(typeof saved.id!=='string'||!['public','internal'].includes(selection.scope)||!selection.filters)throw Error('Unreadable saved export selection');setRequest(saved);setScope(selection.scope);setStatus(selection.filters.status||'all');setFrom(calendarDayOf(selection.filters.from,timeZone)??'');setTo(calendarDayOf(selection.filters.to,timeZone)??'');setCategoryId(selection.filters.categoryIds?.[0]||'');}catch{if(!cancelled)setError('A previous export selection could not be restored. Existing jobs remain below.');}});

  const load=async()=>{try{const response=await fetch(`/api/engagement/campaigns/${campaignId}/reports${reportId?`?reportId=${reportId}`:''}`);const payload=await response.json();if(cancelled)return;if(!response.ok)throw new Error(payload.error||'Files unavailable');setJobs(payload.jobs);setCanEditCampaign(payload.canWrite===true);}catch(cause){if(!cancelled)setError(cause instanceof Error?cause.message:'Files unavailable');}};
  void load();const timer=setInterval(load,3000);return()=>{cancelled=true;clearInterval(timer);};
 },[campaignId,reportId,storageKey,timeZone]);
 async function queue() {
  setBusy(true);setError(null);
  try {
   const startOfDay=(day:string)=>{const instant=instantFromWallClock(`${day}T00:00`,timeZone);if(!instant)throw Error('Enter the received dates as whole days.');return instant;};
   const selection=JSON.stringify({scope,filters:{...(categoryId?{categoryIds:[categoryId]}:{}),...(status==='all'?{}:{status}),...(from?{from:startOfDay(from)}:{}),...(to?{to:startOfDay(to)}:{})}});
   const id=request?.payload===selection?request.id:crypto.randomUUID();setRequest({id,payload:selection});try{localStorage.setItem(storageKey,JSON.stringify({id,payload:selection}));}catch{throw Error("Browser storage could not preserve this retry identifier. Existing jobs remain below; enable storage before preparing a new selection.");}
   const response=await fetch(`/api/engagement/campaigns/${campaignId}/reports`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({requestId:id,...JSON.parse(selection)})});
   const payload=await response.json();if(!response.ok)throw new Error(payload.error||'Could not queue review files');setRequest(null);try{if(JSON.parse(localStorage.getItem(storageKey)??'null')?.id===id)localStorage.removeItem(storageKey);}catch{/* Acceptance is already retained by the server. */}
   const refreshed=await fetch(`/api/engagement/campaigns/${campaignId}/reports`);if(refreshed.ok)setJobs((await refreshed.json()).jobs);
  } catch(cause){setError(cause instanceof Error?cause.message:'Could not queue review files');}finally{setBusy(false);}
 }
 async function control(job:Job,action:'cancel'|'retry') {
  setError(null);try {
  const response=await fetch(`/api/engagement/campaigns/${campaignId}/reports/${job.id}`,{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({action})});
  if(!response.ok)throw Error((await response.json()).error||'Job could not be changed');
  const refreshed=await fetch(`/api/engagement/campaigns/${campaignId}/reports${reportId?`?reportId=${reportId}`:''}`);if(refreshed.ok)setJobs((await refreshed.json()).jobs);
  }catch(cause){setError(cause instanceof Error?cause.message:'Job could not be changed. Retry this action.');}
 }
 const shown = reportId ? jobs.filter(job => job.report_id === reportId) : jobs;
 if (reportId && !shown.length) return error ? <p role="alert">{error}</p> : null;
 return <section className="module-section-surface space-y-4" id="campaign-review-files"><h2 className="module-section-title">Engagement review files</h2>
  {!reportId && canWrite && <p>Prepare a PDF, a spreadsheet and a ZIP from one saved copy. Internal copies include pending, withheld and flagged comments and the reasons. Public copies include approved comments and reviewed responses. Missing older details are labeled. Preparing a public copy does not publish it.</p>}
  {!reportId&&canWrite?<><div data-nothing-to-save className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
   <label>Who it is for<select className="block w-full rounded border p-2" value={scope} onChange={event=>{setScope(event.target.value);if(event.target.value==='public')setStatus('approved');}}><option value="internal">Internal staff review</option><option value="public">Public review copy</option></select></label>
   <label>Review status<select className="block w-full rounded border p-2" value={status} onChange={event=>setStatus(event.target.value)} disabled={scope==='public'}><option value="all">All review states</option><option value="approved">Approved</option><option value="pending">Pending</option><option value="flagged">Flagged for review</option><option value="rejected">Withheld</option></select></label>
   <label>Category<select className="block w-full rounded border p-2" value={categoryId} onChange={event=>setCategoryId(event.target.value)}><option value="">All categories</option>{categories.map(category=><option key={category.id} value={category.id}>{category.label}</option>)}</select></label>
   <label>Received from ({zoneLabel})<input className="block w-full rounded border p-2" type="date" value={from} onChange={event=>setFrom(event.target.value)}/></label>
   <label>Received before ({zoneLabel})<input className="block w-full rounded border p-2" type="date" value={to} onChange={event=>setTo(event.target.value)}/></label>
  </div>{scope==='internal'?<p>Internal files also retain the entire consultation decision history, including original links, changes and withdrawals. The status, category and date filters above do not limit that private history. Earlier saved files keep their original contents.</p>:null}<Button type="button" onClick={queue} disabled={busy}>{busy?'Saving selection…':'Prepare PDF, XLSX and ZIP'}</Button></>:null}
  {error?<p role="alert">{error}</p>:null}
  {!reportId && <p className="text-xs text-muted-foreground">The latest 50 are listed here. Queued files appear when they are ready.</p>}
  {shown.map(job=><article className="rounded border p-3 space-y-2" key={job.id}><p>{inWords(job.scope)} · {inWords(job.status)} · {inWords(job.phase)}</p><p className="break-all text-xs">Snapshot SHA-256 {job.snapshot_sha256}</p><p className="text-xs">Filters {JSON.stringify(job.filters_json)}</p>{job.scope==='internal'?<p className="text-sm">{job.snapshot_format===2?'Includes the entire consultation decision history. Participation filters do not limit that history.':job.snapshot_format===1?'This earlier saved format does not contain decision history. Its original files remain unchanged; prepare a new internal review to capture that history.':'Decision-history availability could not be determined for this saved format.'}</p>:null}{job.failure_detail?<p role="alert">{job.failure_detail}</p>:null}<div className="flex flex-wrap gap-3">
   <Link href={`/reports/${job.report_id}`} className="underline">Open retained report</Link>
   {job.status==='complete'?job.artifacts_json.map(file=><a key={file.format} className="underline" href={`/api/engagement/campaigns/${campaignId}/reports/${job.id}/download?format=${file.format}`}>Download {file.format.toUpperCase()}</a>):null}
   {canWrite&&['queued','running'].includes(job.status)?<Button type="button" variant="outline" onClick={()=>control(job,'cancel')}>Cancel preparation</Button>:null}
   {canWrite&&['failed','cancelled'].includes(job.status)?<Button type="button" variant="outline" onClick={()=>control(job,'retry')}>Retry saved snapshot</Button>:null}
  </div></article>)}
 </section>;
}
