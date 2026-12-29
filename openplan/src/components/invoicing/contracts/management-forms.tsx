"use client";
import { useState } from "react";
import { billedSources } from "@/lib/invoicing/contracts/closeout-export";
import { contractMoney } from "@/lib/invoicing/contracts/money";
import { cents, decimalText } from "@/lib/programs/work-program/reporting";
import { Button } from "@/components/ui/button";
import type { ContractCommand,ContractState } from "@/lib/invoicing/contracts/schema";
import { currentActuals } from "@/lib/invoicing/contracts/reconciliation";
import { Field,actualName,inputClass,type CommandSender } from "./fields";
const value=(data:FormData,key:string)=>String(data.get(key)??"");
export function ManagementForm({kind,state,send,busy}:{kind:"rate"|"estimate"|"bill"|"snapshot"|"approve";state:ContractState;send:CommandSender;busy:boolean}) {
 const [reset,setReset]=useState(0);
 const baseline=state.baselines.filter(b=>b.state==="approved").at(-1),latest=state.baselines.at(-1);
 async function submit(form:HTMLFormElement){
  const data=new FormData(form),requestId=crypto.randomUUID();let command:ContractCommand;
  if(kind==="rate")command={kind,requestId,rateId:crypto.randomUUID(),staffId:value(data,"staffId"),basis:value(data,"basis") as "cost"|"billing",startsOn:value(data,"startsOn"),endsOn:value(data,"endsOn"),hourlyRate:value(data,"hourlyRate"),sourceReference:value(data,"sourceReference")};
  else if(kind==="estimate"){const taskId=value(data,"taskId");command={kind,requestId,expectedVersion:Math.max(0,...state.estimates.filter(e=>e.task_id===taskId).map(e=>e.version)),taskId,asOf:value(data,"asOf"),hours:value(data,"hours")||null,cost:value(data,"cost")||null,basis:value(data,"basis"),progress:value(data,"progress")===""?null:Number(value(data,"progress")),progressNote:value(data,"progressNote")};}
  else if(kind==="bill")command={kind,requestId,invoiceNumber:value(data,"invoiceNumber"),invoiceDate:value(data,"invoiceDate"),dueDate:value(data,"dueDate")||null,retentionPercent:value(data,"retentionPercent"),entryIds:data.getAll("entryIds").map(String)};
  else if(kind==="approve")command={kind,requestId,baselineId:latest!.id,expectedVersion:latest!.version,approvalEvidence:value(data,"approvalEvidence")};
  else command={kind,requestId,title:value(data,"title"),asOf:value(data,"asOf"),sourceCutoff:new Date().toISOString(),coverageComplete:data.get("coverageComplete")==="on",coverageEvidence:value(data,"coverageEvidence")};
  if(await send(command)){form.reset();if(kind==="bill")setReset(n=>n+1);}
 }
 const field=(name:string,label:string,type="text",required=true,defaultValue?:string)=><Field label={label}><input name={name} className={inputClass} type={type} required={required} defaultValue={defaultValue}/></Field>;
 const note=(name:string,label:string)=><Field label={label}><textarea name={name} className={inputClass} rows={3} required/></Field>;
 return <form className="space-y-4" onSubmit={e=>{e.preventDefault();void submit(e.currentTarget);}}>
 {kind==="approve"&&<><p>Approve proposal {latest?.version}: {latest?.content.title}. Its scope, documents and budgets are listed below.</p>{note("approvalEvidence","Who approved it, when and how")}<Button disabled={busy||latest?.state!=="proposed"}>Approve baseline</Button></>}
 {kind==="rate"&&<><p className="text-sm">Cost and billing rates each have their own dates. A saved rate cannot be changed.</p><Field label="Staff"><select required className={inputClass} name="staffId"><option value="">Select staff</option>{state.staff.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></Field><Field label="Rate type"><select className={inputClass} name="basis"><option value="cost">Internal cost, private</option><option value="billing">Client billing</option></select></Field><div className="grid gap-3 sm:grid-cols-2">{field("startsOn","From","date")}{field("endsOn","To","date")}</div>{field("hourlyRate","Hourly rate")}{note("sourceReference","Where the approved rate comes from")}<Button disabled={busy}>Save rate</Button></>}
 {kind==="estimate"&&<><p className="text-sm">Estimate the work left, not the budget left. This does not set a finish date.</p><Field label="Task"><select required className={inputClass} name="taskId"><option value="">Select task</option>{baseline?.content.tasks.map(t=><option key={t.id} value={t.id}>{t.title}</option>)}</select></Field>{field("asOf","Estimate date","date")}<div className="grid gap-3 sm:grid-cols-2">{field("hours","Remaining hours","text",false)}{field("cost","Remaining internal cost","text",false)}</div>{note("basis","What the estimate is based on")}{field("progress","Deliverable progress (%)","number",false)}{note("progressNote","Progress and reviews still open")}<Button disabled={busy}>Save estimate</Button></>}
 {kind==="bill"&&<><p className="text-sm">Make a draft invoice from approved, billable entries. Send it from Invoicing.</p>{field("invoiceNumber","Invoice number")}{field("invoiceDate","Invoice date","date")}<PaymentDueDate key={`due-${reset}`}/>{field("retentionPercent","Retention (%)","text",true,"0.00")}<BillableEntries key={reset} state={state} currency={baseline?.content.currency}/><Button disabled={busy}>Prepare draft invoice</Button></>}
 {kind==="snapshot"&&<><p className="text-sm">Save this contract as it stands now, for internal use. It cannot be changed later. Entries still to finish are listed in it.</p>{field("title","Snapshot title")}{field("asOf","As-of date","date")}<label className="flex gap-2 text-sm"><input type="checkbox" name="coverageComplete"/>All time and costs through this date are entered.</label>{note("coverageEvidence","How you checked, and what is still missing")}<Button disabled={busy||!baseline}>Save snapshot</Button></>}
 </form>;
}

/** The database keeps a prepared bill's due date, so a missing one is a choice made here. */
function PaymentDueDate() {
 const [none,setNone]=useState(false);
 return <><Field label="Payment due date"><input key={String(none)} name="dueDate" type="date" className={inputClass} required={!none} disabled={none}/></Field><label className="flex gap-2 text-sm"><input type="checkbox" checked={none} onChange={e=>setNone(e.target.checked)}/>No due date</label></>;
}

function BillableEntries({state,currency}:{state:ContractState;currency?:string}) {
 const [selected,setSelected]=useState<string[]>([]);
 const billed=new Set(billedSources(state).map(s=>s.entry_id));
 const entries=currentActuals(state.actuals).filter(({entry_id,command:c})=>
  !billed.has(entry_id)&&c.status==="approved"&&c.billable&&["labor","expense"].includes(c.category)
 );
 let total=BigInt(0);
 const rows=entries.map(v=>{
  const {category,staffId,entryDate}=v.command;
  let amount=v.amount;
  if(category==="labor"){
   const rate=state.rates.find(r=>r.basis==="billing"&&r.staff_id===staffId&&r.starts_on<=entryDate&&entryDate<=r.ends_on);
   // Match the invoice writer's round(hours * billing rate, 2), once per entry.
   amount=rate&&v.hours!==null?decimalText((cents(v.hours)*cents(rate.hourly_rate)+BigInt(50))/BigInt(100)):null;
  }
  if(amount!==null&&selected.includes(v.entry_id))total+=cents(amount);
  return <label className="flex gap-2 text-sm" key={v.id}>
   <input type="checkbox" name="entryIds" value={v.entry_id} disabled={amount===null}
    onChange={e=>setSelected(new FormData(e.currentTarget.form!).getAll("entryIds").map(String))}/>
   {actualName(v,state)} · {contractMoney(amount,currency,category==="labor"?"Check hours and billing rate":"Amount missing")}
  </label>;
 });
 return <fieldset className="space-y-2"><legend>Approved billable entries</legend>
  {rows.length?rows:<p>No entries available.</p>}
  <output>Selected before retention: {contractMoney(decimalText(total),currency)}</output>
 </fieldset>;
}
