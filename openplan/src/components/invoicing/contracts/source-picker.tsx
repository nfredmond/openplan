"use client";
import type { ContractActual, ContractState } from "@/lib/invoicing/contracts/schema";
import { inWords } from "@/lib/text/words";
import { contractMoney } from "@/lib/invoicing/contracts/money";
import { Field, inputClass, TextField } from "./fields";

/** Pick an existing entry before allocating it to approved contract tasks. */
export function ContractSourcePicker({state,value,onChange}:{state:ContractState;value:ContractActual;onChange:(value:ContractActual)=>void}) {
 const currency=state.baselines.filter(b=>b.state==="approved").at(-1)?.content.currency;
 const patch=(change:Partial<ContractActual>)=>onChange({...value,...change});
 return <details className="space-y-3 rounded border p-3"><summary>Use existing time, spending or work program costs</summary>
 <p className="text-sm">Pick one to fill in this entry, then check its tasks.</p>
 {!value.expectedVersion&&<>
 <Field label="Time already entered"><select className={inputClass} name="timeEntryId" value={value.timeEntryId??""} onChange={e=>{const t=state.unmappedTime.find(t=>t.id===e.target.value);if(t)patch({category:"labor",timeEntryId:t.id,spendEntryId:null,owpVersionId:null,staffId:t.staff_id,hours:t.hours,amount:null,valuationBasis:"unvalued",rateId:null,entryDate:t.entry_date,sourceKey:`time:${t.id}`,sourceReference:`Existing time entry ${t.id}`,description:t.notes||"Existing contract time",billable:t.billable??value.billable,status:"draft"});}}><option value="">Select time</option>{state.unmappedTime.map(t=><option key={t.id} value={t.id}>{t.entry_date} · {state.staff.find(s=>s.id===t.staff_id)?.name} · {t.hours} hours · {t.notes}</option>)}</select></Field>
 <Field label="Project spending"><select className={inputClass} name="spendEntryId" value={value.spendEntryId??""} onChange={e=>{const s=state.unmappedSpend.find(s=>s.id===e.target.value);if(s)patch({category:"expense",spendEntryId:s.id,timeEntryId:null,owpVersionId:null,staffId:null,hours:null,amount:s.amount,valuationBasis:"recorded",rateId:null,entryDate:s.entry_date,sourceKey:`expense:${s.id}`,sourceReference:`Existing expense entry ${s.id}`,description:s.description||"Existing project spending",status:"draft"});}}><option value="">Select an expense</option>{state.unmappedSpend.map(s=><option key={s.id} value={s.id}>{s.entry_date} · {contractMoney(s.amount,currency)} · {s.description}</option>)}</select></Field>
 </>}
 <Field label="Work program cost"><select className={inputClass} name="owpVersionId" value={value.owpVersionId??""} onChange={e=>{const s=state.owpSources?.find(s=>s.id===e.target.value);if(s)patch({category:s.category,owpVersionId:s.id,timeEntryId:s.timeEntryId,spendEntryId:s.spendEntryId,staffId:s.staffId,hours:s.hours,amount:s.amount,valuationBasis:s.amount===null?"unvalued":"recorded",rateId:null,entryDate:s.entryDate,status:s.status,sourceKey:value.expectedVersion?value.sourceKey:s.sourceKey,sourceReference:value.expectedVersion?value.sourceReference:s.sourceReference,description:value.expectedVersion?value.description:s.description,billable:s.billable});}}><option value="">Select a cost</option>{state.owpSources?.map(s=><option key={s.id} value={s.id}>{[state.staff.find(p=>p.id===s.staffId)?.name,s.entryDate,inWords(s.category),s.description,contractMoney(s.amount,currency,"No cost yet")].filter(Boolean).join(" · ")}</option>)}</select></Field>
 <details><summary>Enter an ID</summary>{(["timeEntryId","spendEntryId","owpVersionId"] as const).map(k=><TextField key={k} name={k} label={k==="timeEntryId"?"Time entry ID":k==="spendEntryId"?"Spending entry ID":"Work program cost ID"} value={value[k]} onChange={v=>patch({[k]:v||null})}/>)}</details>
 </details>;
}
