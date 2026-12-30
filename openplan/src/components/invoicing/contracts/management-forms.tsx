"use client";
import { useState } from "react";
import { budgetProblem } from "@/lib/invoicing/contracts/baseline-budget";
import { billTotal,billableEntries,billingBaseline } from "@/lib/invoicing/contracts/billing";
import { contractMoney } from "@/lib/invoicing/contracts/money";
import { Button } from "@/components/ui/button";
import type { ContractCommand,ContractState } from "@/lib/invoicing/contracts/schema";
import { Field,actualName,inputClass,type CommandSender } from "./fields";
const value=(data:FormData,key:string)=>String(data.get(key)??"");
export function ManagementForm({kind,state,send,busy}:{kind:"rate"|"estimate"|"bill"|"snapshot"|"approve";state:ContractState;send:CommandSender;busy:boolean}) {
 const [reset,setReset]=useState(0),[selected,setSelected]=useState<string[]>([]);
 const baseline=billingBaseline(state),latest=state.baselines.at(-1);
 const unbalanced=kind==="approve"&&latest?.state==="proposed"?budgetProblem(latest.content):null;
 // Read from the current entries, so what is sent is what the total on the page is made of.
 const entries=kind==="bill"?billableEntries(state):[],chosen=entries.filter(e=>e.amount!==null&&selected.includes(e.entry.entry_id)),total=billTotal(chosen);
 async function submit(form:HTMLFormElement){
  const data=new FormData(form),requestId=crypto.randomUUID();let command:ContractCommand;
  if(kind==="rate")command={kind,requestId,rateId:crypto.randomUUID(),staffId:value(data,"staffId"),basis:value(data,"basis") as "cost"|"billing",startsOn:value(data,"startsOn"),endsOn:value(data,"endsOn"),hourlyRate:value(data,"hourlyRate"),sourceReference:value(data,"sourceReference")};
  else if(kind==="estimate"){const taskId=value(data,"taskId");command={kind,requestId,expectedVersion:Math.max(0,...state.estimates.filter(e=>e.task_id===taskId).map(e=>e.version)),taskId,asOf:value(data,"asOf"),hours:value(data,"hours")||null,cost:value(data,"cost")||null,basis:value(data,"basis"),progress:value(data,"progress")===""?null:Number(value(data,"progress")),progressNote:value(data,"progressNote")};}
  else if(kind==="bill")command={kind,requestId,invoiceNumber:value(data,"invoiceNumber"),invoiceDate:value(data,"invoiceDate"),dueDate:value(data,"dueDate")||null,retentionPercent:value(data,"retentionPercent"),entryIds:chosen.map(e=>e.entry.entry_id),reviewed:{baselineId:baseline?.id??null,versionIds:chosen.map(e=>e.entry.id),total}};
  else if(kind==="approve")command={kind,requestId,baselineId:latest!.id,expectedVersion:latest!.version,approvalEvidence:value(data,"approvalEvidence")};
  else command={kind,requestId,title:value(data,"title"),asOf:value(data,"asOf"),sourceCutoff:new Date().toISOString(),coverageComplete:data.get("coverageComplete")==="on",coverageEvidence:value(data,"coverageEvidence")};
  if(await send(command)){form.reset();if(kind==="bill"){setReset(n=>n+1);setSelected([]);}}
 }
 const field=(name:string,label:string,type="text",required=true,defaultValue?:string)=><Field label={label}><input name={name} className={inputClass} type={type} required={required} defaultValue={defaultValue}/></Field>;
 const note=(name:string,label:string)=><Field label={label}><textarea name={name} className={inputClass} rows={3} required/></Field>;
 return <form onSubmit={e=>{e.preventDefault();void submit(e.currentTarget);}}>
 {/* It empties once saved, so nothing can be typed while it saves. */}
 <fieldset disabled={busy} className="min-w-0 space-y-4">
 {kind==="approve"&&<><p>Approve proposal {latest?.version}: {latest?.content.title}. Its scope, documents and budgets are listed below.</p>{unbalanced&&<p role="alert">{unbalanced}</p>}{note("approvalEvidence","Who approved it, when and how")}<Button disabled={latest?.state!=="proposed"}>Approve baseline</Button></>}
 {kind==="rate"&&<><p className="text-sm">Cost and billing rates each have their own dates. A saved rate cannot be changed.</p><Field label="Staff"><select required className={inputClass} name="staffId"><option value="">Select staff</option>{state.staff.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></Field><Field label="Rate type"><select className={inputClass} name="basis"><option value="cost">Internal cost, private</option><option value="billing">Client billing</option></select></Field><div className="grid gap-3 sm:grid-cols-2">{field("startsOn","From","date")}{field("endsOn","To","date")}</div>{field("hourlyRate","Hourly rate")}{note("sourceReference","Where the approved rate comes from")}<Button>Save rate</Button></>}
 {kind==="estimate"&&<><p className="text-sm">Estimate the work left, not the budget left. This does not set a finish date.</p><Field label="Task"><select required className={inputClass} name="taskId"><option value="">Select task</option>{baseline?.content.tasks.map(t=><option key={t.id} value={t.id}>{t.title}</option>)}</select></Field>{field("asOf","Estimate date","date")}<div className="grid gap-3 sm:grid-cols-2">{field("hours","Remaining hours","text",false)}{field("cost","Remaining internal cost","text",false)}</div>{note("basis","What the estimate is based on")}{field("progress","Deliverable progress (%)","number",false)}{note("progressNote","Progress and reviews still open")}<Button>Save estimate</Button></>}
 {kind==="bill"&&<><p className="text-sm">Make a draft invoice from approved, billable entries. Send it from Invoicing.</p>{field("invoiceNumber","Invoice number")}{field("invoiceDate","Invoice date","date")}<PaymentDueDate key={`due-${reset}`}/>{field("retentionPercent","Retention (%)","text",true,"0.00")}<fieldset className="space-y-2"><legend>Approved billable entries</legend>
  {entries.length?entries.map(({entry:v,amount})=><label className="flex gap-2 text-sm" key={v.entry_id}>
   <input type="checkbox" name="entryIds" value={v.entry_id} disabled={amount===null} checked={amount!==null&&selected.includes(v.entry_id)} onChange={e=>{const {checked}=e.target;setSelected(now=>checked?[...now,v.entry_id]:now.filter(id=>id!==v.entry_id));}}/>
   {actualName(v,state)} · {contractMoney(amount,baseline?.content.currency,v.command.category==="labor"?"Check hours and billing rate":"Amount missing")}
  </label>):<p>No entries available.</p>}
  <output>Selected before retention: {contractMoney(total,baseline?.content.currency)}</output>
 </fieldset><Button>Prepare draft invoice</Button></>}
 {kind==="snapshot"&&<><p className="text-sm">Save this contract as it stands now, for internal use. It cannot be changed later. Entries still to finish are listed in it.</p>{field("title","Snapshot title")}{field("asOf","As-of date","date")}<label className="flex gap-2 text-sm"><input type="checkbox" name="coverageComplete"/>All time and costs through this date are entered.</label>{note("coverageEvidence","How you checked, and what is still missing")}<Button disabled={!baseline}>Save snapshot</Button></>}
 </fieldset>
 </form>;
}

/** The database keeps a prepared bill's due date, so a missing one is a choice made here. */
function PaymentDueDate() {
 const [none,setNone]=useState(false);
 return <><Field label="Payment due date"><input key={String(none)} name="dueDate" type="date" className={inputClass} required={!none} disabled={none}/></Field><label className="flex gap-2 text-sm"><input type="checkbox" checked={none} onChange={e=>setNone(e.target.checked)}/>No due date</label></>;
}
