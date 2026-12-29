"use client";
import { inWords } from "@/lib/text/words";
import { settlementPosition } from "@/lib/invoicing/contracts/closeout";
import { cents, decimalText } from "@/lib/programs/work-program/reporting";
import { useEffect,useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import type { ActualVersion,ContractCommand,ContractState } from "@/lib/invoicing/contracts/schema";
import { currentActuals,reconcileContract,contractMetrics,type Rollup } from "@/lib/invoicing/contracts/reconciliation";
import { ContractImportForm } from "./import-form";
import { BaselineForm } from "./baseline-form";
import { ActualForm } from "./actual-form";
import { ManagementForm } from "./management-forms";
import { ContractAccessPanel, ReceivedInvoicePanel } from "./agency-reconciliation";
import { AccountingReconciliation } from "./accounting-reconciliation";
import { DeliveryManagement } from "./delivery-management";
import { SettlementManagement, AcceptanceManagement, CloseoutManagement } from "./settlement-closeout";
import { CalculationJobs } from "./calculation-jobs";
import { Field,RecordedAt,inputClass } from "./fields";
import { MasterTermsPanel } from "./master-terms";
import { useEntryRefusal } from "@/components/ui/entry-refusal";
import { RetrySave,useFocusNotice } from "@/components/ui/retry-save";
import { HELD_SAVE,sendRecoverableSave } from "@/lib/http/recoverable-save";
const tabs=["Position","Baselines","Master terms","Actuals","Rates","Remaining work","Billing","Received invoices","Accounting","Access","Settlement","Acceptance","Closeout","Snapshots"] as const;
/** `timeZone` is the workspace calendar's zone: every date a form fills in is today on it. Absent means UTC. */
export function ContractManagement({initial,timeZone}:{initial:ContractState;timeZone?:string}) {
 const [state,setState]=useState(initial),[requestedTab,setTab]=useState<typeof tabs[number]>("Position"),[busy,setBusy]=useState(false),[message,setMessage]=useState(""),[pending,setPending]=useState<ContractCommand|null>(null),[correcting,setCorrecting]=useState<ActualVersion|undefined>();
 const refusal=useEntryRefusal();
 const [downloads,setDownloads]=useState<Record<string,{id:string;status:string}>>({});
 const endpoint=`/api/invoicing/engagements/${state.engagement.id}/management`,key=`contract-pending:${state.engagement.id}`,admin=["owner","admin","pm","finance"].includes(state.role),finance=["owner","admin","finance"].includes(state.role),owner=["owner","admin"].includes(state.role);
 useEffect(()=>{const requested=new URLSearchParams(window.location.search).get("tab"),mapped:Record<string,typeof tabs[number]>={remaining:"Remaining work",settlement:"Settlement",baselines:"Baselines","master-terms":"Master terms",received:"Received invoices",accounting:"Accounting"};if(requested&&mapped[requested])setTab(mapped[requested]);try{const text=localStorage.getItem(key);if(text)setPending(JSON.parse(text));}catch{setMessage("A save kept in this browser could not be read. Check below whether it was saved before you enter it again.");}},[key]);
 async function reload(){const response=await fetch(endpoint,{cache:"no-store"});const body=await response.json();if(!response.ok)throw new Error(body.error??"Contract could not be reloaded");setState(body);}
 const notice=useFocusNotice();
 function tellAtTop(text:string){setMessage(text);notice.focus();}
 async function send(command:ContractCommand,boxName=(field:string)=>field){
  setBusy(true);setMessage("");refusal.clear();
  try{
   const result=await sendRecoverableSave(endpoint,key,command,pending);
   if(result.outcome==="unknown"){setPending(command);notice.focus();return false;}
   if(result.outcome==="held"){setPending(result.command);if(!refusal.refuse({error:HELD_SAVE}))tellAtTop(HELD_SAVE);return false;}
   const retry=!!pending;setPending(null);
   if(result.outcome==="refused"){
    const {body}=result;
    if(retry)await reload().catch(()=>{});
    if(retry||!refusal.refuse({...body,field:body.field&&boxName(body.field)}))tellAtTop(body.error??"This was not saved. Try again.");
    return false;
   }
   if(command.kind==="actual"){const version=state.actuals.find(v=>v.entry_id===command.entryId&&v.version===command.expectedVersion);localStorage.removeItem(`contract-actual:${state.engagement.id}:${version?.id??"new"}`);}
   setMessage(result.body.jobId?"The calculation is waiting to start. You can leave this page.":command.kind==="bill"&&result.body.invoiceId?"Draft invoice prepared. Open Invoicing to review and send it.":"Saved.");
   try{await reload();}catch{tellAtTop("Saved. Reload the page to see it.");}
   return true;
  }finally{setBusy(false);}
 }
 async function report(id:string,format:"pdf"|"xlsx",prepare:boolean){setBusy(true);try{const url=`/api/invoicing/engagements/${state.engagement.id}/management/reports?reportId=${id}&format=${format}`;const response=await fetch(url,{method:prepare?"POST":"GET"});const body=await response.json();if(!response.ok)throw new Error(body.error);if(prepare)setMessage("Report queued in Documents. Refresh its status when the worker finishes.");else if(body.document)setDownloads(d=>({...d,[`${id}:${format}`]:body.document}));else setMessage("Report has not been prepared yet.");}catch(e){setMessage(e instanceof Error?e.message:"Report unavailable");}finally{setBusy(false);}}
 let position:ReturnType<typeof reconcileContract>|undefined,error="";if(admin)try{position=reconcileContract(state);}catch(e){error=e instanceof Error?e.message:"Contract totals could not be reconciled";}
 let invoices:ReturnType<typeof settlementPosition>=[];if(admin)try{invoices=settlementPosition(state);}catch(e){error=e instanceof Error?e.message:"Invoice balances unavailable";}
 const agreementInvoices=invoices.filter(i=>i.direction===position?.billingDirection);
 const cash=(metric:"payments"|"credits"|"retention"|"open")=>position?.pendingReceived||!["received","outgoing"].includes(position?.billingDirection??"")||agreementInvoices.some(i=>i.currency!==position?.baseline?.content.currency)?null:decimalText(agreementInvoices.reduce((sum,i)=>sum+cents(i[metric]),BigInt(0)));
 const latestForecast=state.delivery?.forecasts.at(-1),currentForecast=latestForecast?.input_hash===state.delivery?.inputHash?latestForecast?.content.result:undefined;
 const visibleTabs=tabs.filter(t=>t==="Remaining work"?state.role!=="consultant":t==="Access"?owner:t==="Received invoices"?state.role!=="member":t==="Snapshots"?admin:["Rates","Billing","Master terms","Accounting"].includes(t)?finance:admin||t==="Position"||(t==="Actuals"&&state.role==="member"));
 const tab=visibleTabs.includes(requestedTab)?requestedTab:"Position";
 const visibleMetrics=state.closeout?contractMetrics.filter(k=>k!=="payments"&&k!=="credits"):contractMetrics;
 function table(title:string,rows:Rollup[]){return <div><h3 className="mb-2 font-semibold [overflow-wrap:anywhere]">{title}</h3><div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><th className="p-2 text-left">Work</th>{visibleMetrics.map(k=><th className="p-2 text-right" key={k}>{k}</th>)}</tr></thead><tbody>{rows.map(r=><tr key={r.id} className="border-t"><th className="p-2 text-left font-normal">{r.label}</th>{visibleMetrics.map(k=><td className="p-2 text-right tabular-nums" key={k}>{r.totals[k]}</td>)}</tr>)}</tbody></table></div></div>;}
 return <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-8" {...refusal.pressed}>
 <nav className="flex flex-wrap gap-4 text-sm">{state.role!=="consultant"&&<Link className="underline" href={`/projects/${state.engagement.project_id}`}>Project</Link>}{admin&&<Link className="underline" href={`/projects/${state.engagement.project_id}/management`}>Weekly management</Link>}{state.role!=="consultant"&&<Link className="underline" href={`/invoicing?direction=receivables&workspaceId=${state.engagement.workspace_id}`}>Invoicing register</Link>}<Link className="underline" href={`/my-work?workspaceId=${state.engagement.workspace_id}`}>My work</Link></nav>
 <header><p className="text-sm text-muted-foreground">{state.engagement.engagement_kind.replaceAll("_"," ")}</p><h1 className="text-3xl font-semibold [overflow-wrap:anywhere]">{state.engagement.title}</h1><p className="mt-2 text-muted-foreground">Reconcile the approved agreement, work incurred, billing and remaining estimates.</p></header>
 <div ref={notice.ref} tabIndex={-1} className="space-y-3">
 {message&&<p className="rounded border p-3" role="status">{message}</p>}
 {pending&&<RetrySave busy={busy} onRetry={()=>void send(pending)} onDismiss={()=>{localStorage.removeItem(key);setPending(null);}}/>}
 </div>
 {admin&&<CalculationJobs engagementId={state.engagement.id} onCompleted={async()=>{await reload();setMessage("Calculation completed. Review the retained result below.");}}/>}
 <div className="sm:hidden"><Field label="Contract section"><select className={inputClass} value={tab} onChange={e=>setTab(e.target.value as typeof tab)}>{visibleTabs.map(t=><option key={t} value={t}>{t}</option>)}</select></Field></div>
 <nav aria-label="Contract management" className="hidden flex-wrap gap-2 sm:flex">{visibleTabs.map(t=><Button key={t} variant={tab===t?"default":"outline"} onClick={()=>setTab(t)}>{t}</Button>)}</nav>
 {tab==="Settlement"&&admin&&<SettlementManagement state={state} send={send} busy={busy} timeZone={timeZone}/>}
 {tab==="Acceptance"&&admin&&<AcceptanceManagement state={state} send={send} busy={busy} timeZone={timeZone}/>}
 {tab==="Closeout"&&admin&&<CloseoutManagement state={state} send={send} busy={busy} timeZone={timeZone}/>}
 {tab==="Position"&&<section className="space-y-6"><h2 className="text-xl font-semibold">Contract position</h2>{error&&<p role="alert">{error}. No totals are asserted.</p>}{position&&!error&&<>
 <p>Current approved baseline: {position.baseline?`version ${position.baseline.version}, ${position.baseline.content.title}`:"Not yet approved"}. {position.baseline?.content.currency??"Currency unassessed"}. Totals cover approved retained sources.</p>
 <p>Agreement billing direction: {position.baseline?.content.billingDirection??"outgoing (legacy convention; amend if this assignment is an agency purchase)"}. Cash totals below use that direction. Settlement lists each invoice separately.</p>
 {position.pendingReceived&&<p role="alert">A received invoice or correction still needs approval. Supplier fee drawdown remains unassessed until it is reconciled.</p>}
 {latestForecast&&!currentForecast&&<p role="alert">The retained forecast is stale. Review changed work, capacity and costs in Remaining work before using its expected totals.</p>}
 <div className="grid gap-3 sm:grid-cols-3">{[["Incurred internal cost",position.total.incurred],[position.billingLabel,position.grossBilled],["Invoice retention",state.closeout?cash("retention"):position.retention],["Documented payments",state.closeout?cash("payments"):position.total.payments],["Open invoice balances",cash("open")],["Unbilled gross fee",position.grossFeeRemaining],[latestForecast?"Actual plus remaining, reviewed forecast":"Actual plus remaining, earlier estimate",latestForecast?currentForecast?.actualPlusRemaining??null:position.actualPlusRemaining]].map(([label,value])=><div key={label} className="rounded border p-4"><p className="text-sm text-muted-foreground">{label}</p><p className="text-xl tabular-nums">{value??"Unassessed"}</p></div>)}</div>
 <p className="text-sm text-muted-foreground">Reviewed forecasts combine accepted remaining work with declared source coverage. A live preview is not retained approval. Expenditure does not establish progress or a finish date.</p>
 <h3 className="font-semibold">Approved task and staff budgets</h3>{position.staffBudgetRemainders.map(b=><div key={b.task.id} className="rounded border p-3"><p className="font-medium">{b.task.title}: fee {b.task.fee??"unassessed"}; internal cost {b.task.cost??"unassessed"}; hours {b.task.hours??"unassessed"}</p>{b.task.staff.map(s=><p key={s.staffId}>{state.staff.find(p=>p.id===s.staffId)?.name??s.staffId}: cost {s.cost??"unassessed"}; hours {s.hours??"unassessed"}</p>)}<p>Not allocated to known staff budgets: cost {b.cost??"unassessed"}; hours {b.hours??"unassessed"}. {b.unknownCost} unknown staff costs; {b.unknownHours} unknown staff hours.</p><p className="text-sm text-muted-foreground">This difference may include direct expenses. Retained scope: {b.task.scope||"No allocation explanation recorded."}</p></div>)}
 {table("Task position",position.byTask)}{table("Staff position",position.byStaff)}{table("Deliverable position",position.byDeliverable)}
 <h3 className="font-semibold">Unresolved sources</h3>{position.unresolved.map(v=><p key={v.id} role={v.shared_source_stale?"alert":undefined}>{v.command.sourceKey}: {v.shared_source_stale?"The shared OWP valuation has changed. Reconcile this contract record before relying on its retained cost.":position.overlappingOpenings.includes(v)?"Opening balance overlaps detailed records. Record how those sources were reconciled; totals remain provisional.":"Review valuation and allocation coverage."}</p>)}<p>{position.unresolved.length} unreviewed, unvalued or unallocated sources; {state.unmappedTime.length} unmapped time entries; {state.unmappedSpendCount??state.unmappedSpend.length} project spending entries not mapped here; {position.unknownHours} opening balances with unknown hours.</p>
 {[...state.unmappedTime,...state.unmappedSpend].map(v=><p className="break-all text-sm" key={v.id}>{v.id} · {v.entry_date} · {"hours" in v?`${v.hours} hours`:`${v.amount} spending`}</p>)}
 </>}{!admin&&<><p>{state.role==="consultant"?(state.openForWork===false?"This assignment is closed. Your retained invoices remain available in Received invoices.":state.openForWork!==true?"Assignment status is unassessed. Reload before submitting an invoice.":"Use Received invoices to submit an original invoice or correct a returned invoice. Your retained invoices remain scoped to this assignment."):"Your assigned work and draft time are available here. Employee costs require designated contract management access. Private rates require finance access."}</p>{state.baselines.filter(b=>b.state==="approved").at(-1)?.content.tasks.map(t=><div key={t.id} className="rounded border p-3"><h3 className="font-semibold [overflow-wrap:anywhere]">{t.title}</h3><p>{t.scope}</p><p>Agreed deadline: {t.deadline??"Unrecorded"}</p></div>)}</>}</section>}
 {tab==="Baselines"&&admin&&<section className="space-y-6"><BaselineForm key={state.baselines.at(-1)?.version??0} state={state} send={send} busy={busy}/>{finance&&state.baselines.at(-1)?.state==="proposed"&&<ManagementForm kind="approve" state={state} send={send} busy={busy}/>}<h2 className="font-semibold">Retained baseline history</h2>{state.baselines.map(b=><details key={b.id} className="rounded border p-4"><summary>Version {b.version}: {inWords(b.state)} · {b.content.title}</summary><p className="mt-3 whitespace-pre-wrap">{b.content.scope}</p><p>Fee {b.content.fee??"unassessed"}; cost {b.content.cost??"unassessed"}; hours {b.content.hours??"unassessed"}</p><p>{b.approval_evidence||"No approval recorded"}</p><p className="break-all text-xs">{b.id} · {b.content_hash}</p></details>)}</section>}
 {tab==="Actuals"&&<section className="space-y-6">{finance&&<ContractImportForm state={state} onSaved={reload} timeZone={timeZone}/>}<ActualForm key={correcting?.id??"new"} state={state} send={send} busy={busy} timeZone={timeZone} correcting={correcting} onSaved={()=>setCorrecting(undefined)}/>{correcting&&<Button variant="outline" onClick={()=>setCorrecting(undefined)}>Return to new entry</Button>}<h2 className="font-semibold">Source register</h2>{currentActuals(state.actuals).sort((a,b)=>a.command.entryDate.localeCompare(b.command.entryDate)||a.command.sourceKey.localeCompare(b.command.sourceKey)||a.entry_id.localeCompare(b.entry_id)).map(v=><div key={v.id} className="space-y-2 rounded border p-4"><p className="font-medium">{v.command.sourceKey} · version {v.version} · {inWords(v.command.status)}</p><p>{v.command.entryDate} · {v.command.description} · {v.hours??"Unknown"} hours{admin?` · ${v.amount??"Unvalued"}`:""}</p><p className="text-sm">{v.command.sourceReference}</p><Button variant="outline" disabled={busy||(!admin&&(v.command.status!=="draft"||v.member_can_correct===false))} onClick={()=>setCorrecting(v)}>Correct this source</Button></div>)}</section>}
 {tab==="Master terms"&&admin&&<MasterTermsPanel state={state} send={send} busy={busy}/>}
 {tab==="Access"&&owner&&<ContractAccessPanel state={state} send={send} busy={busy}/>}
 {tab==="Received invoices"&&state.role!=="member"&&<ReceivedInvoicePanel state={state} send={send} busy={busy} timeZone={timeZone}/>}
 {tab==="Accounting"&&finance&&<AccountingReconciliation state={state} send={send} busy={busy}/>}
 {tab==="Rates"&&admin&&<section className="space-y-5"><ManagementForm kind="rate" state={state} send={send} busy={busy}/>{state.rates.map(r=><p key={r.id}>{state.staff.find(s=>s.id===r.staff_id)?.name} · {r.basis} · {r.hourly_rate}/hour · {r.starts_on} to {r.ends_on} · {r.source_reference}</p>)}</section>}
 {tab==="Remaining work"&&state.role!=="consultant"&&<><DeliveryManagement state={state} send={send} busy={busy} timeZone={timeZone}/>{admin&&<details><summary>Earlier PM remaining-cost estimates</summary><ManagementForm kind="estimate" state={state} send={send} busy={busy}/>{state.estimates.map(e=><p key={e.id}>{e.command.asOf}: {e.command.cost??"Unassessed"}; {e.command.basis}</p>)}</details>}</>}
 {tab==="Billing"&&admin&&<ManagementForm kind="bill" state={state} send={send} busy={busy}/>}
 {tab==="Snapshots"&&admin&&<section className="space-y-5"><ManagementForm kind="snapshot" state={state} send={send} busy={busy}/>{state.snapshots.map(r=><div key={r.id} className="space-y-3 rounded border p-4"><h2 className="font-semibold [overflow-wrap:anywhere]">{r.title}</h2><p><RecordedAt value={r.created_at} timeZone={timeZone}/></p>{(["pdf","xlsx"] as const).map(format=><div className="flex flex-wrap gap-3" key={format}><Button variant="outline" disabled={busy} onClick={()=>void report(r.id,format,true)}>Prepare {format.toUpperCase()}</Button><Button variant="outline" disabled={busy} onClick={()=>void report(r.id,format,false)}>Refresh {format.toUpperCase()} status</Button>{downloads[`${r.id}:${format}`]?.status==="stored"&&<a className="underline" href={`/api/knowledge-base/documents/${downloads[`${r.id}:${format}`].id}/download`}>Download {format.toUpperCase()}</a>}</div>)}</div>)}</section>}
 </div>;
}
