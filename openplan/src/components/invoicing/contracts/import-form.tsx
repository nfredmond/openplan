"use client";
import { useContext,useEffect,useRef,useState } from "react";
import { expectedUserHeader } from "@/lib/http/expected-user";
import { describeReadFailure, describeRequestFailure } from "@/lib/http/request-failure";
import { Button } from "@/components/ui/button";
import type { ContractActual,ContractState } from "@/lib/invoicing/contracts/schema";
import type { ContractImportMapping } from "@/lib/invoicing/contracts/import";
import { contractMoney } from "@/lib/invoicing/contracts/money";
import { TechnicalDetails } from "@/components/programs/work-program/display";
import { emptyActual } from "./actual-form";
import { EntryOwner,Field,inputClass,useRetainedDraft } from "./fields";
const fields=["sourceKey","entryDate","description","hours","amount","staffId","taskId","timeEntryId","spendEntryId","owpVersionId"] as const;
const columns:Record<typeof fields[number],string>={sourceKey:"ID",entryDate:"date",description:"description",hours:"hours",amount:"amount",staffId:"staff",taskId:"task",timeEntryId:"time entry ID",spendEntryId:"spending entry ID",owpVersionId:"work program cost ID"};
type Preview={hash:string;columns:string[];rows:{row:number;errors:string[];command:ContractActual|null}[]};
type Intake={requestId:string;csv:string;filename:string;mapping:ContractImportMapping;defaults:ContractActual};
export function ContractImportForm({state,onSaved,timeZone}:{state:ContractState;onSaved:()=>Promise<void>;timeZone?:string}) {
 const draft=useRetainedDraft<Intake>(`contract-import:${state.engagement.id}`,{requestId:"",csv:"",filename:"",mapping:{},defaults:emptyActual(null,timeZone)});
 const currency=state.baselines.filter(b=>b.state==="approved").at(-1)?.content.currency;
 const owner=useContext(EntryOwner),input=draft.value,[checked,setChecked]=useState<{input:Intake;preview:Preview}|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
 // Only entries checked from exactly what is on the page can be imported.
 const result=useRef<HTMLParagraphElement>(null);
 useEffect(()=>{if(message&&!busy)result.current?.focus();},[message,busy]);
 const preview=checked?.input===input?checked.preview:null;
 async function run(commit:boolean){setBusy(true);setMessage("");try{const response=await fetch(`/api/invoicing/engagements/${state.engagement.id}/management/import`,{method:"POST",headers:{"Content-Type":"application/json",...expectedUserHeader(owner)},body:JSON.stringify({...input,commit})});const body=await response.json();if(!response.ok)throw new Error(body.error);if(commit){setChecked(null);setMessage(`${body.count} draft ${body.count===1?"entry":"entries"} saved. Check each cost before you approve it.`);await onSaved();}else setChecked({input,preview:body});}catch(e){setMessage(commit?describeRequestFailure(e,"import the entries"):describeReadFailure(e,"check the file"));}finally{setBusy(false);}}
 return <details className="space-y-4 rounded border p-4" onChangeCapture={()=>setMessage("")}><summary className="font-semibold">Import from CSV</summary><p className="text-sm">Up to 200 rows, with a header row, saved as UTF-8. Staff and task names must match exactly. An ID already used here is refused, so a repeat cannot add a cost twice.</p>
 <Field label="Original CSV file"><input type="file" accept=".csv,text/csv" onChange={async e=>{const file=e.target.files?.[0];if(!file)return;try{if(file.size>2000000)throw new Error("Choose a CSV smaller than 2 MB.");const csv=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer());draft.setValue({...input,requestId:crypto.randomUUID(),csv,filename:file.name,defaults:{...input.defaults,requestId:crypto.randomUUID(),entryId:crypto.randomUUID()}});}catch(error){setMessage(error instanceof Error?error.message:"CSV could not be read");}}}/></Field>
 {input.filename&&<p className="text-sm">File: {input.filename}</p>}
 <div className="grid gap-3 sm:grid-cols-2">{fields.map(f=><Field label={`Column for ${columns[f]}`} key={f}><input className={inputClass} value={input.mapping[f]??""} onChange={e=>{draft.setValue({...input,mapping:{...input.mapping,[f]:e.target.value}});}} placeholder="Header name, or leave empty"/></Field>)}</div>
 <Field label="Default staff"><select className={inputClass} disabled={!!input.mapping.staffId} value={input.mapping.staffId?"":input.defaults.staffId??""} onChange={e=>{draft.setValue({...input,defaults:{...input.defaults,staffId:e.target.value||null}});}}><option value="">{input.mapping.staffId?"From the staff column":"No one"}</option>{state.staff.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
 <Field label="Default entry type"><select className={inputClass} value={input.defaults.category} onChange={e=>{draft.setValue({...input,defaults:{...input.defaults,category:e.target.value as ContractActual["category"]}});}}><option value="labor">Labor</option><option value="expense">Expense</option></select></Field>
 <Field label="Cost"><select className={inputClass} value={input.defaults.valuationBasis} onChange={e=>{draft.setValue({...input,defaults:{...input.defaults,valuationBasis:e.target.value as ContractActual["valuationBasis"]}});}}><option value="unvalued">No cost yet</option><option value="recorded">The amount in the CSV</option></select></Field>
 <Field label="Where this file comes from"><textarea className={inputClass} value={input.defaults.sourceReference} onChange={e=>{draft.setValue({...input,defaults:{...input.defaults,sourceReference:e.target.value}});}}/></Field>
 <div className="flex flex-wrap gap-3"><Button type="button" disabled={busy||!input.csv} variant="outline" onClick={()=>void run(false)}>Preview entries</Button><Button type="button" disabled={busy||!preview||preview.rows.some(r=>r.errors.length||!r.command)} onClick={()=>void run(true)}>Import entries</Button></div>
 {(message||draft.error)&&<p ref={result} tabIndex={-1} role="status">{message||draft.error}</p>}
 {preview&&<div className="space-y-2">{preview.rows.map(r=><p className="text-sm" key={r.row}>Row {r.row}: {r.errors.length?r.errors.join("; "):[r.command?.entryDate,r.command?.description,r.command?.hours&&`${r.command.hours} hours`,contractMoney(r.command?.amount,currency,"No cost yet")].filter(Boolean).join(" · ")}</p>)}<TechnicalDetails>File checksum (SHA-256): {preview.hash}</TechnicalDetails></div>}
 {(state.imports??[]).map(i=><div key={i.id} className="text-sm break-all"><a className="underline" href={`/api/invoicing/engagements/${state.engagement.id}/management/import?importId=${i.id}`}>Download original {i.filename}</a><TechnicalDetails>File checksum (SHA-256): {i.source_hash}</TechnicalDetails></div>)}
 </details>;
}
