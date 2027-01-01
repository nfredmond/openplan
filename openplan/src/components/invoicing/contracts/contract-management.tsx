"use client";
import { counted,inWords } from "@/lib/text/words";
import { describeReadFailure, describeRequestFailure } from "@/lib/http/request-failure";
import { contractMoney } from "@/lib/invoicing/contracts/money";
import { overpaymentFrom,settlementPosition,splitBalance } from "@/lib/invoicing/contracts/closeout";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { cents, decimalText } from "@/lib/programs/work-program/reporting";
import { useEffect,useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import type { ContractCommand,ContractState } from "@/lib/invoicing/contracts/schema";
import { currentActuals,reconcileContract,contractMetrics,type Rollup } from "@/lib/invoicing/contracts/reconciliation";
import { ContractImportForm } from "./import-form";
import { buildEngagementBilledSummary } from "@/lib/invoicing/receivables";
import { currencyMix } from "@/lib/money/currency-mix";
import { BaselineForm, BudgetGaps } from "./baseline-form";
import { ActualForm } from "./actual-form";
import { ManagementForm } from "./management-forms";
import { ContractAccessPanel, ReceivedInvoicePanel } from "./agency-reconciliation";
import { AccountingReconciliation } from "./accounting-reconciliation";
import { DeliveryManagement } from "./delivery-management";
import { SettlementManagement, AcceptanceManagement, CloseoutManagement } from "./settlement-closeout";
import { CalculationJobs } from "./calculation-jobs";
import { EntryOwner,Field,LastSavedDraft,RecordedAt,actualName,dropRetainedDraft,inputClass,sameContent,savedDraft } from "./fields";
import { TechnicalDetails } from "@/components/programs/work-program/display";
import { MasterTermsPanel } from "./master-terms";
import { useEntryRefusal } from "@/components/ui/entry-refusal";
import { RetrySave,useFocusNotice } from "@/components/ui/retry-save";
import { HELD_SAVE,dropKeptSave,sendRecoverableSave } from "@/lib/http/recoverable-save";
import { expectedUserHeader } from "@/lib/http/expected-user";
import { contractCommandName } from "@/lib/invoicing/contracts/command-name";
const tabs=["Position","Baselines","Master terms","Actuals","Rates","Remaining work","Billing","Received invoices","Accounting","Access","Settlement","Acceptance","Closeout","Snapshots"] as const;
const metricNames:Record<typeof contractMetrics[number],string>={incurred:"Cost",commitments:"Committed",payments:"Payments",credits:"Credits",hours:"Hours"};
const billingDirections:Record<string,string>={outgoing:"Billing: invoices sent to the client.",received:"Billing: invoices received from the supplier.",internal:"Billing: none, this is internal work.",unassessed:"Billing: the baseline does not say who bills whom."};
/** `userId` is the signed-in person: a save or an unfinished entry kept in this browser is offered to nobody else.
 * `timeZone` is the workspace calendar's zone: every date a form fills in is today on it. Absent means UTC. */
export function ContractManagement({userId,initial,timeZone}:{userId:string;initial:ContractState;timeZone?:string}) {
 const [state,setState]=useState(initial),[requestedTab,setTab]=useState<typeof tabs[number]>("Position"),[busy,setBusy]=useState(false),[message,setMessage]=useState(""),[pending,setPending]=useState<ContractCommand|null>(null),[correctingId,setCorrectingId]=useState<string|null>(null),[lastSaved,setLastSaved]=useState<ReturnType<typeof savedDraft>>(null);
 // Set once the kept save is refused because someone else is signed in: "refused" when no try can have been saved, "unsure" when one may have been.
 const [notOwner,setNotOwner]=useState<"refused"|"unsure"|null>(null);
 const refusal=useEntryRefusal(),{confirm,confirmDialog}=useConfirmDialog();
 const [downloads,setDownloads]=useState<Record<string,{id:string;status:string}>>({});
 const endpoint=`/api/invoicing/engagements/${state.engagement.id}/management`,key=`contract-pending:${userId}:${state.engagement.id}`,unownedKey=`contract-pending:${state.engagement.id}`,admin=["owner","admin","pm","finance"].includes(state.role),finance=["owner","admin","finance"].includes(state.role),owner=["owner","admin"].includes(state.role);
 // Saves were once kept without saying whose they were. Such a copy is never sent, only pointed out.
 const [unowned,setUnowned]=useState(false);
 useEffect(()=>{const requested=new URLSearchParams(window.location.search).get("tab"),mapped:Record<string,typeof tabs[number]>={remaining:"Remaining work",settlement:"Settlement",baselines:"Baselines","master-terms":"Master terms",received:"Received invoices",accounting:"Accounting"};if(requested&&mapped[requested])setTab(mapped[requested]);try{const text=localStorage.getItem(key);setUnowned(localStorage.getItem(unownedKey)!==null);if(text)setPending(JSON.parse(text));}catch{setMessage("A save kept in this browser could not be read. Check below whether it was saved before you enter it again.");}},[key,unownedKey]);
 async function reload(){const response=await fetch(endpoint,{cache:"no-store"});const body=await response.json();if(!response.ok)throw new Error(body.error??"Contract could not be reloaded");setState(body);return body as ContractState;}
 const notice=useFocusNotice();
 function tellAtTop(text:string){setMessage(text);notice.focus();}
 async function dismissPending(){
  if(!pending||busy)return;
  setBusy(true);
  try{
   const kept=await dropKeptSave(key,pending);
   setPending(kept);
   if(kept?.requestId===pending.requestId)tellAtTop("This browser could not dismiss the save. Check site storage and try again.");
  }finally{setBusy(false);}
 }
 async function send(command:ContractCommand,boxName=(field:string)=>field){
  setMessage("");refusal.clear();
  const over=pending?null:overpaymentFrom(state,command);
  if(over&&!await confirm({headline:"More than the open balance",prompt:`Invoice ${over.number} has an open balance of ${contractMoney(over.open,over.currency)}.`,consequence:over.disputed?`Saving this puts ${contractMoney(over.disputed,over.currency)} in dispute, more than the open balance.`:`Saving this leaves ${[over.overpaid&&`it overpaid by ${contractMoney(over.overpaid,over.currency)}`,over.creditBalance&&`a credit balance of ${contractMoney(over.creditBalance,over.currency)}`].filter(Boolean).join(" and ")}.`,confirmLabel:"Save it",cancelLabel:"Go back",tone:"caution"}))return false;
  setBusy(true);
  try{
   const result=await sendRecoverableSave(endpoint,key,command,pending,userId);
   if(result.outcome==="unknown"||result.outcome==="held")setNotOwner(was=>was&&"unsure");
   if(result.outcome==="unknown"){setPending(command);if(result.message)setMessage(result.message);notice.focus();return false;}
   if(result.outcome==="held"){setPending(result.command);if(!refusal.refuse({error:HELD_SAVE}))tellAtTop(HELD_SAVE);return false;}
   // Refused only because someone else is signed in: it waits here for its owner, and what is on the page stays.
   if(result.outcome==="refused"&&result.kept){setNotOwner(was=>!pending||was==="refused"?"refused":"unsure");setPending(command);tellAtTop(`${result.body.error} The save is kept here for them.`);return false;}
   const retry=!!pending;setPending(null);setNotOwner(null);
   if(result.outcome==="refused"){
    let {body}=result;
    if(result.conflict&&command.kind==="settlement"){
     // A lost reply can lead to a second attempt. Only confirm the same transaction and contents.
     const fresh=await reload().catch(()=>null);
     const latest=latestSettlement(fresh,command);
     if(latest&&latest.version>command.expectedVersion){
      if(sameContent(latest.content,command.content)){
       if(retry)tellAtTop("Saved.");else refusal.say("Saved.",tellAtTop);
       return false;
      }
      // Keep the open form mounted for its comparison with the newer version.
      if(!retry&&(command.expectedVersion>0||latest.content.sourceKey===command.content.sourceKey))return false;
     }
    }
    else if(retry)await reload().catch(()=>{});
    // The form keeps what was chosen, and its total is worked out from the entries just read.
    else if(result.conflict&&command.kind==="bill"&&!await reload().catch(()=>null))body={error:`${body.error} The current entries could not be read, so reload the page first.`};
    if(retry||!refusal.refuse({...body,field:body.field&&boxName(body.field)}))tellAtTop(body.error??"This was not saved. Try again.");
    return false;
   }
   const made=savedDraft(command,state.engagement.id);if(made)dropRetainedDraft(userId,made);
   const done=result.body.jobId?"The calculation is waiting to start. You can leave this page.":command.kind==="bill"&&result.body.invoiceId?"Draft invoice prepared. Open Invoicing to review and send it.":"Saved.";
   const fresh=await reload().catch(()=>null);
   // A retry can return the original receipt even after someone corrected the settlement.
   if(retry&&command.kind==="settlement"){
    const latest=latestSettlement(fresh,command);
    if(!latest||latest.version<=command.expectedVersion){
     tellAtTop("Your entry was saved. Reload to check the current settlement.");
    }else if(!sameContent(latest.content,command.content)){
     tellAtTop("Your entry was saved and later changed. Check the current settlement.");
    }else tellAtTop("Saved.");
    return true;
   }
   // After the reload, so a form goes from what was typed to the version that now holds it.
   setLastSaved(made);
   const differs=command.kind==="bill"&&billDiffers(command,result.body.gross,state,fresh?.invoices.find(i=>i.id===result.body.invoiceId));
   if(differs)tellAtTop(differs);
   else refusal.say(fresh?done:"Saved. Reload the page to see it.",tellAtTop);
   return true;
  }finally{setBusy(false);}
 }
 async function report(id:string,format:"pdf"|"xlsx",prepare:boolean){setMessage("");refusal.clear();setBusy(true);try{const url=`/api/invoicing/engagements/${state.engagement.id}/management/reports?reportId=${id}&format=${format}`;const response=await fetch(url,{method:prepare?"POST":"GET",headers:expectedUserHeader(userId)});const body=await response.json();if(!response.ok)throw new Error(body.error);if(prepare)refusal.say("Report queued in Documents. Refresh its status when the worker finishes.",tellAtTop);else if(body.document)setDownloads(d=>({...d,[`${id}:${format}`]:body.document}));else refusal.say("Report has not been prepared yet.",tellAtTop);}catch(e){const error=prepare?describeRequestFailure(e,"prepare the report"):describeReadFailure(e,"check the report");if(!refusal.refuse({error}))tellAtTop(error);}finally{setBusy(false);}}
 let position:ReturnType<typeof reconcileContract>|undefined,error="";if(admin)try{position=reconcileContract(state);}catch(e){error=e instanceof Error?e.message:"Contract totals could not be reconciled";}
 let invoices:ReturnType<typeof settlementPosition>=[];if(admin)try{invoices=settlementPosition(state);}catch(e){error=e instanceof Error?e.message:"Invoice balances unavailable";}
 const agreementInvoices=invoices.filter(i=>i.direction===position?.billingDirection);
 const cash=(metric:"payments"|"credits"|"retention"|"open"|"overpaid"|"creditBalance")=>position?.pendingReceived||!["received","outgoing"].includes(position?.billingDirection??"")||agreementInvoices.some(i=>i.currency!==(position?.currency??"unassessed"))?null:decimalText(agreementInvoices.reduce((sum,i)=>sum+cents(metric==="open"||metric==="overpaid"||metric==="creditBalance"?splitBalance(i)[metric]??"0":i[metric]),BigInt(0)));
 const billedUnknown=!position||position.pendingReceived?"":position.undatedInvoices.length?"An invoice was sent without an invoice date or a sent date, so the billed total is not known. Void it and issue a corrected one.":position.currencyMismatch?"Invoices state a different currency, or none, so the billed total is not known.":"";
 const latestForecast=state.delivery?.forecasts.at(-1),currentForecast=latestForecast?.input_hash===state.delivery?.inputHash?latestForecast?.content.result:undefined;
 // Baselines, entries, rates, bills and deliverables belong to a project, and the save refuses them without
 // one. Until a project is linked those tabs stay away, unless they hold something saved earlier.
 const linked=!!state.engagement.project_id,planned=state.baselines.length>0,savedEarlier:Partial<Record<typeof tabs[number],boolean>>={Baselines:planned,"Remaining work":planned,Acceptance:planned,Actuals:state.actuals.length>0,Rates:state.rates.length>0,Billing:false,Snapshots:state.snapshots.length>0};
 const visibleTabs=tabs.filter(t=>linked||savedEarlier[t]!==false).filter(t=>t==="Remaining work"?state.role!=="consultant":t==="Access"?owner:t==="Received invoices"?state.role!=="member":t==="Snapshots"?admin:["Rates","Billing","Master terms","Accounting"].includes(t)?finance:admin||t==="Position"||(t==="Actuals"&&state.role==="member"));
 const tab=visibleTabs.includes(requestedTab)?requestedTab:"Position",blocked=busy||(!linked&&tab in savedEarlier);
 const visibleMetrics=state.closeout?contractMetrics.filter(k=>k!=="payments"&&k!=="credits"):contractMetrics;
 const currency=position?.currency,money=(amount:string|null|undefined,absent?:string)=>contractMoney(amount,currency,absent);
 function table(title:string,rows:Rollup[]){return <div><h3 className="mb-2 font-semibold [overflow-wrap:anywhere]">{title}</h3><div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><th className="p-2 text-left">Work</th>{visibleMetrics.map(k=><th className="p-2 text-right" key={k}>{metricNames[k]}</th>)}</tr></thead><tbody>{rows.map(r=><tr key={r.id} className="border-t"><th className="p-2 text-left font-normal">{r.label}</th>{visibleMetrics.map(k=><td className="p-2 text-right tabular-nums" key={k}>{k==="hours"?r.totals[k]:money(r.totals[k])}</td>)}</tr>)}</tbody></table></div></div>;}
 // Read again after each save, so a correction is always made to the current version.
 const entries=currentActuals(state.actuals),correcting=entries.find(v=>v.entry_id===correctingId);
 return <EntryOwner.Provider value={userId}><LastSavedDraft.Provider value={lastSaved}><div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-8" {...refusal.pressed}>
 {confirmDialog}
 <nav className="flex flex-wrap gap-4 text-sm">{linked&&state.role!=="consultant"&&<Link className="underline" href={`/projects/${state.engagement.project_id}`}>Project</Link>}{linked&&admin&&<Link className="underline" href={`/projects/${state.engagement.project_id}/management`}>Weekly management</Link>}{state.role!=="consultant"&&<Link className="underline" href={`/invoicing?direction=receivables&workspaceId=${state.engagement.workspace_id}`}>Invoicing register</Link>}<Link className="underline" href={`/my-work?workspaceId=${state.engagement.workspace_id}`}>My work</Link></nav>
 <header><p className="text-sm text-muted-foreground">{inWords(state.engagement.engagement_kind)}</p><h1 className="text-3xl font-semibold [overflow-wrap:anywhere]">{state.engagement.title}</h1><p className="mt-2 text-muted-foreground">Compare the approved agreement with the work, billing and what is left.</p></header>
 {!linked&&state.role!=="consultant"&&<p className="rounded border p-3">This contract has no project. {owner?<><Link className="underline" href={`/invoicing?direction=receivables&workspaceId=${state.engagement.workspace_id}#contract-${state.engagement.id}`}>Choose one in Edit contract</Link> to add a baseline, entries or bills.</>:"A workspace owner or administrator must choose one before anyone can add a baseline, entries or bills."}</p>}
 <div ref={notice.ref} tabIndex={-1} className="space-y-3">
 {message&&<p className="rounded border p-3" role="status">{message}</p>}
 {pending&&<RetrySave what={contractCommandName(pending,currency)} busy={busy} refused={notOwner==="refused"} onRetry={()=>void send(pending)} onDismiss={notOwner?undefined:dismissPending}/>}
 {unowned&&<div role="alert" className="flex flex-wrap items-center gap-3 rounded border p-3"><p className="text-sm">This browser kept an earlier save and we cannot tell whose it is. Check below whether it was saved before you enter it again.</p><Button variant="outline" onClick={()=>{localStorage.removeItem(unownedKey);setUnowned(false);}}>I checked, dismiss it</Button></div>}
 </div>
 {admin&&<CalculationJobs engagementId={state.engagement.id} onCompleted={async()=>{await reload();setMessage("The calculation is done. Its result is below.");}}/>}
 <div className="sm:hidden"><Field label="Contract section"><select data-nothing-to-save className={inputClass} value={tab} onChange={e=>setTab(e.target.value as typeof tab)}>{visibleTabs.map(t=><option key={t} value={t}>{t}</option>)}</select></Field></div>
 <nav aria-label="Contract management" className="hidden flex-wrap gap-2 sm:flex">{visibleTabs.map(t=><Button key={t} variant={tab===t?"default":"outline"} onClick={()=>setTab(t)}>{t}</Button>)}</nav>
 {tab==="Settlement"&&admin&&<SettlementManagement state={state} send={send} busy={busy} timeZone={timeZone}/>}
 {tab==="Acceptance"&&admin&&<AcceptanceManagement state={state} send={send} busy={blocked} timeZone={timeZone}/>}
 {tab==="Closeout"&&admin&&<CloseoutManagement state={state} send={send} busy={busy} timeZone={timeZone}/>}
 {tab==="Position"&&<section className="space-y-6"><h2 className="text-xl font-semibold">Contract position</h2>{error&&<p role="alert">Totals are not shown. {error}</p>}{position&&!error&&<>
 <p>{position.baseline?`Approved baseline: version ${position.baseline.version}, ${position.baseline.content.title}, in ${position.baseline.content.currency}.`:"No baseline is approved yet."} Totals cover approved entries only.</p>
 <ContractLimit state={state} baselineCurrency={currency}/>
 <p>{position.baseline?.content.billingDirection?billingDirections[position.billingDirection]:`${position.baseline?"The baseline does not say":"No approved baseline says"} who bills whom. These totals count invoices sent to the client. If a supplier bills you, set this in a new baseline.`} The Settlement tab lists each invoice.</p>
 {position.pendingReceived&&<p role="alert">A received invoice still needs approval, so the billed and remaining fee are not known yet.</p>}
 {billedUnknown&&<p role="alert">{billedUnknown}</p>}
 {latestForecast&&!currentForecast&&<p role="alert">The saved forecast is out of date. Review the changes under Remaining work before you use its totals.</p>}
 <div className="grid gap-3 sm:grid-cols-3">{[["Internal cost to date",position.total.incurred],[position.billingLabel,position.grossBilled],["Retention",state.closeout?cash("retention"):position.retention],["Payments",state.closeout?cash("payments"):position.total.payments],["Open invoice balances",cash("open")],...(agreementInvoices.some(i=>splitBalance(i).overpaid)?[["Overpaid, to be returned",cash("overpaid")]]:[]),...(agreementInvoices.some(i=>splitBalance(i).creditBalance)?[["Credit balance, to be reviewed",cash("creditBalance")]]:[]),["Fee not billed yet",position.grossFeeRemaining],[latestForecast?"Cost to date plus reviewed forecast":"Cost to date plus earlier estimate",latestForecast?currentForecast?.actualPlusRemaining??null:position.actualPlusRemaining]].map(([label,value])=><div key={label} className="rounded border p-4"><p className="text-sm text-muted-foreground">{label}</p><p className="text-xl tabular-nums">{money(value)}</p></div>)}</div>
 <p className="text-sm text-muted-foreground">Cost does not show progress or a finish date.</p>
 {position.staffBudgetRemainders.length>0&&<h3 className="font-semibold">Approved task and staff budgets</h3>}{position.staffBudgetRemainders.map(b=><div key={b.task.id} className="rounded border p-3"><p className="font-medium">{b.task.title}: fee {money(b.task.fee,"not set")}; internal cost {money(b.task.cost,"not set")}; hours {b.task.hours??"not set"}</p>{b.task.staff.map(s=><p key={s.staffId}>{state.staff.find(p=>p.id===s.staffId)?.name??"Someone no longer listed"}: cost {money(s.cost,"not set")}; hours {s.hours??"not set"}</p>)}<p>Not given to anyone: cost {money(b.cost,"not set")}; hours {b.hours??"not set"}.{b.unknownCost+b.unknownHours>0&&` Some staff have no cost or hours set.`}</p>{b.task.scope&&<p className="text-sm text-muted-foreground">{b.task.scope}</p>}</div>)}
 {position.byTask.length?<>{table("By task",position.byTask)}{table("By person",position.byStaff)}{table("By deliverable",position.byDeliverable)}</>:<p>No approved work or costs yet.</p>}
 <h3 className="font-semibold">Entries to finish</h3>{position.unresolved.map(v=><p key={v.id} role={v.shared_source_stale?"alert":undefined}>{actualName(v,state)}: {v.shared_source_stale?"the work program cost behind this entry changed. Update the entry before you rely on its cost.":position.overlappingOpenings.includes(v)?"this opening balance covers the same work as other entries. Say how they were compared; totals may count some work twice until then.":"check its cost and tasks, then approve it."}</p>)}
 {state.unmappedTime.map(t=><p className="text-sm" key={t.id}>{[state.staff.find(s=>s.id===t.staff_id)?.name??"Time",t.entry_date,`${t.hours} hours`,t.notes].filter(Boolean).join(" · ")}: not matched to a contract task yet.</p>)}
 {state.unmappedSpend.map(s=><p className="text-sm" key={s.id}>{[s.description||"Expense",s.entry_date,money(s.amount)].join(" · ")}: not on this contract yet.</p>)}
 {(state.unmappedSpendCount??0)>state.unmappedSpend.length&&<p>{counted(state.unmappedSpendCount!-state.unmappedSpend.length,"more project expense is","more project expenses are")} not on this contract yet.</p>}
 {position.unknownHours>0&&<p>{counted(position.unknownHours,"opening balance has","opening balances have")} no hours, so total hours are incomplete.</p>}
 {!position.unresolved.length&&!state.unmappedTime.length&&!state.unmappedSpend.length&&!state.unmappedSpendCount&&<p>Nothing to finish.</p>}
 </>}{!admin&&<><p>{state.role==="consultant"?(state.openForWork===false?"This contract is closed. Your invoices are still under Received invoices.":state.openForWork!==true?"We could not tell whether this contract is open. Reload the page before you send an invoice.":"Use Received invoices to send an invoice or correct a returned one."):"Your assigned work and draft time are here. Costs are shown to project managers and finance only."}</p>{state.baselines.filter(b=>b.state==="approved").at(-1)?.content.tasks.map(t=><div key={t.id} className="rounded border p-3"><h3 className="font-semibold [overflow-wrap:anywhere]">{t.title}</h3><p>{t.scope}</p><p>Agreed deadline: {t.deadline??"Not set"}</p></div>)}</>}</section>}
 {tab==="Baselines"&&admin&&<section className="space-y-6"><BaselineForm state={state} send={send} busy={blocked}/>{finance&&state.baselines.at(-1)?.state==="proposed"&&<ManagementForm kind="approve" state={state} send={send} busy={blocked}/>}<h2 className="font-semibold">Baseline history</h2>{!state.baselines.length&&<p>No baseline yet.</p>}{state.baselines.map(b=><details key={b.id} className="rounded border p-4"><summary>Version {b.version}: {inWords(b.state)} · {b.content.title}</summary><BudgetGaps baseline={b.content}/><p className="mt-3 whitespace-pre-wrap">{b.content.scope}</p><p>Fee {contractMoney(b.content.fee,b.content.currency,"not set")}; cost {contractMoney(b.content.cost,b.content.currency,"not set")}; hours {b.content.hours??"not set"}</p><p>{b.approval_evidence||"No approval recorded"}</p><TechnicalDetails>Baseline ID: {b.id}. Checksum (SHA-256): {b.content_hash}</TechnicalDetails></details>)}</section>}
 {tab==="Actuals"&&<section className="space-y-6">{linked&&finance&&<ContractImportForm state={state} onSaved={async()=>{await reload();}} timeZone={timeZone}/>}<ActualForm key={correcting?.entry_id??"new"} state={state} send={send} busy={blocked} timeZone={timeZone} correcting={correcting} onSaved={()=>setCorrectingId(null)}/>{correcting&&<Button variant="outline" onClick={()=>setCorrectingId(null)}>Return to new entry</Button>}<h2 className="font-semibold">Entries</h2>{!state.actuals.length&&<p>{state.role==="member"?"You have no entries.":"No entries yet."}</p>}{entries.sort((a,b)=>a.command.entryDate.localeCompare(b.command.entryDate)||a.command.sourceKey.localeCompare(b.command.sourceKey)||a.entry_id.localeCompare(b.entry_id)).map(v=><div key={v.id} className="space-y-2 rounded border p-4"><p className="font-medium [overflow-wrap:anywhere]">{actualName(v,state)}</p><p>{[inWords(v.command.category),inWords(v.command.status),v.hours!==null&&`${v.hours} hours`,admin&&money(v.amount,"No cost yet")].filter(Boolean).join(" · ")}</p><TechnicalDetails>ID: {v.command.sourceKey}. {v.command.sourceReference}. Version {v.version}.</TechnicalDetails><Button variant="outline" disabled={blocked||(!admin&&(v.command.status!=="draft"||v.member_can_correct===false))} onClick={()=>setCorrectingId(v.entry_id)} aria-label={`Correct ${actualName(v,state)}`}>Correct</Button></div>)}</section>}
 {tab==="Master terms"&&admin&&<MasterTermsPanel state={state} send={send} busy={busy}/>}
 {tab==="Access"&&owner&&<ContractAccessPanel state={state} send={send} busy={busy}/>}
 {tab==="Received invoices"&&state.role!=="member"&&<ReceivedInvoicePanel state={state} send={send} busy={busy} timeZone={timeZone}/>}
 {tab==="Accounting"&&finance&&<AccountingReconciliation state={state} send={send} busy={busy}/>}
 {tab==="Rates"&&admin&&<section className="space-y-5"><ManagementForm kind="rate" state={state} send={send} busy={blocked}/>{state.rates.map(r=><p key={r.id}>{state.staff.find(s=>s.id===r.staff_id)?.name} · {r.basis==="cost"?"Internal cost":"Client billing"} · {money(r.hourly_rate)} an hour · {r.starts_on} to {r.ends_on} · {r.source_reference}</p>)}</section>}
 {tab==="Remaining work"&&state.role!=="consultant"&&<><DeliveryManagement state={state} send={send} busy={blocked} timeZone={timeZone}/>{admin&&<details><summary>Earlier estimates of remaining cost</summary><ManagementForm kind="estimate" state={state} send={send} busy={blocked}/>{state.estimates.map(e=><p key={e.id}>{e.command.asOf}: {money(e.command.cost)}; {e.command.basis}</p>)}</details>}</>}
 {tab==="Billing"&&admin&&<ManagementForm kind="bill" state={state} send={send} busy={blocked}/>}
 {tab==="Snapshots"&&admin&&<section className="space-y-5"><ManagementForm kind="snapshot" state={state} send={send} busy={blocked}/>{state.snapshots.map(r=><div key={r.id} className="space-y-3 rounded border p-4"><h2 className="font-semibold [overflow-wrap:anywhere]">{r.title}</h2><p><RecordedAt value={r.created_at} timeZone={timeZone}/></p>{(["pdf","xlsx"] as const).map(format=><div className="flex flex-wrap gap-3" key={format}><Button variant="outline" disabled={busy} onClick={()=>void report(r.id,format,true)}>Prepare {format.toUpperCase()}</Button><Button variant="outline" disabled={busy} onClick={()=>void report(r.id,format,false)}>Refresh {format.toUpperCase()} status</Button>{downloads[`${r.id}:${format}`]?.status==="stored"&&<a className="underline" href={`/api/knowledge-base/documents/${downloads[`${r.id}:${format}`].id}/download`}>Download {format.toUpperCase()}</a>}</div>)}</div>)}</section>}
 </div></LastSavedDraft.Provider></EntryOwner.Provider>;
}

function latestSettlement(state: ContractState | null, command: Extract<ContractCommand, {kind:"settlement"}>) {
 // A retry kept by an older browser may have only the request ID. Its receipt cannot verify the current entry.
 const eventId=command.content?.eventId;
 if(!eventId||!Number.isInteger(command.expectedVersion))return;
 return state?.closeout?.settlements.filter(v=>v.content.eventId===eventId).sort((a,b)=>b.version-a.version)[0];
}

/** The database bills the newest entries, so a draft can differ from the total that was confirmed. Says both, or nothing when they agree. */
function billDiffers(command:Extract<ContractCommand,{kind:"bill"}>,gross:unknown,state:ContractState,draft?:ContractState["invoices"][number]):string|undefined {
 if(!command.reviewed||typeof gross!=="string")return;
 const currency=state.baselines.find(b=>b.id===command.reviewed!.baselineId)?.content.currency;
 const confirmed=contractMoney(command.reviewed.total,currency),made=contractMoney(gross,draft?draft.currency_code:currency);
 return made===confirmed?undefined:`The draft invoice is for ${made} before retention, not the ${confirmed} you confirmed. Something changed while it was being saved. Check the draft in Invoicing before you send it.`;
}

function ContractLimit({state,baselineCurrency}:{state:ContractState;baselineCurrency?:string|null}) {
 if(state.engagement.not_to_exceed_amount==null)return null;
 const invoices=state.invoices.filter(i=>i.status!=="void");
 const {currency,addable}=currencyMix(invoices.map(i=>i.currency_code));
 const summary=buildEngagementBilledSummary(state.engagement,invoices.map(i=>({...i,engagement_id:state.engagement.id})));
 if(summary.notToExceed===null)return <p>Check the contract limit.</p>;
 if(!invoices.length)return <p>Not-to-exceed: {contractMoney(String(summary.notToExceed),baselineCurrency)}.</p>;
 const limit=contractMoney(String(summary.notToExceed),currency);
 if(!addable||!currency||summary.remaining===null)return <p>Not-to-exceed: {limit}. Check invoice currencies and amounts before comparing billing.</p>;
 return <p role={summary.isOverNte?"alert":undefined}>Not-to-exceed: {limit}. {summary.isOverNte&&`Billing is ${contractMoney(String(summary.remaining).replace(/^-/,""),currency)} over the limit.`}</p>;
}
