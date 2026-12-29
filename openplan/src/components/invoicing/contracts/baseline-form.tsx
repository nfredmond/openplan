"use client";
import type { ContractBaseline, ContractState } from "@/lib/invoicing/contracts/schema";
import { Field, inputClass, NoteField, TextField, draftName, useRetainedDraft, type CommandSender } from "./fields";
import { decimal, cents, decimalText } from "@/lib/programs/work-program/reporting";
import { contractMoney } from "@/lib/invoicing/contracts/money";
import { ChangedSince } from "./changed-since";
import { Button } from "@/components/ui/button";
export function BaselineForm({state,send,busy}:{state:ContractState;send:CommandSender;busy:boolean}) {
 const latest=state.baselines.at(-1);
 const name=draftName.baseline(state.engagement.id),initial:ContractBaseline=latest?.content??{title:state.engagement.title,scope:"",currency:"USD",fee:null,cost:null,hours:null,billingDirection:"unassessed",feeBasis:"unassessed",feeTerms:"",sourceDocuments:[],approvalEvidence:"",tasks:[]};
 const draft=useRetainedDraft<ContractBaseline>(name,initial,{version:latest?.version,history:[...state.baselines.toReversed(),{version:0,content:undefined}].map(({version,content})=>({version,content,oldName:`${name}:${version}`}))});
 const value=draft.value;
 function set<K extends keyof ContractBaseline>(key:K,v:ContractBaseline[K]){draft.setValue({...value,[key]:v});}
 function task(index:number,patch:Partial<ContractBaseline["tasks"][number]>){set("tasks",value.tasks.map((t,i)=>i===index?{...t,...patch}:t));}
 return <form className="space-y-5" onSubmit={async e=>{e.preventDefault();await send({kind:"baseline",requestId:crypto.randomUUID(),baselineId:crypto.randomUUID(),expectedVersion:latest?.version??0,content:value});}}>
 <p className="text-sm text-muted-foreground">Save a proposal, then add its approval. The approved budget changes only then. An amount left empty counts as not set.</p>
 {draft.error&&<p role="alert">{draft.error}</p>}
 {draft.moved&&<ChangedSince draft={draft} saved={initial} mine={value} state={state} onDiscard={draft.discard}/>}
 <TextField label="Baseline title" name="title" value={value.title} onChange={v=>set("title",v)} required/>
 <NoteField label="Agreed scope" name="scope" value={value.scope} onChange={v=>set("scope",v)} required/>
 <div className="grid gap-3 sm:grid-cols-4">{(["fee","cost","hours"] as const).map(k=><TextField key={k} label={k==="fee"?"Approved fee":k==="cost"?"Internal cost budget":"Budget hours"} name={k} value={value[k]} onChange={v=>set(k,v||null)}/>)}<TextField label="Currency code" name="currency" value={value.currency} onChange={v=>set("currency",v)}/></div>
 <Field label="Who bills whom"><select className={inputClass} name="billingDirection" value={value.billingDirection??"outgoing"} onChange={e=>set("billingDirection",e.target.value as ContractBaseline["billingDirection"])}><option value="unassessed">Not set</option><option value="received">We are the client: the supplier bills us</option><option value="outgoing">We do the work: we bill the client</option><option value="internal">Internal work, no billing</option></select></Field>
 {latest&&!latest.content.billingDirection&&<p className="text-sm">This older baseline does not say who bills whom. Its totals count invoices sent to the client until you approve a new version.</p>}
 <Field label="Fee limit"><select className={inputClass} name="feeBasis" value={value.feeBasis} onChange={e=>set("feeBasis",e.target.value as ContractBaseline["feeBasis"])}><option value="unassessed">Not set</option><option value="gross_fee">The approved fee is the most that can be billed, before retention</option></select></Field>
 <NoteField label="Where the agreement says so" name="feeTerms" value={value.feeTerms} onChange={v=>set("feeTerms",v)} required={value.feeBasis==="gross_fee"}/>
 <fieldset className="space-y-3 rounded border p-4"><legend>Approved period and funding</legend>
 <p className="text-sm">Task order dates must fall within the master agreement. You decide funding and eligibility. OpenPlan does not.</p>
 {(["startsOn","endsOn","beneficiary","funding","costBasis","eligibilityEvidence"] as const).map(k=><TextField key={k} label={{startsOn:"Start",endsOn:"End",beneficiary:"Beneficiary",funding:"Funding source and agreement",costBasis:"How costs are figured",eligibilityEvidence:"Why it is or is not eligible"}[k]} type={k.endsWith("On")?"date":"text"} name={`authorization.${k}`} value={value.authorization?.[k]??""} onChange={v=>set("authorization",{startsOn:"",endsOn:"",beneficiary:"",funding:"",costBasis:"",eligibility:"unassessed",eligibilityEvidence:"",...value.authorization,[k]:v})}/>)}
 <Field label="Eligible for this funding"><select className={inputClass} name="authorization.eligibility" value={value.authorization?.eligibility??"unassessed"} onChange={e=>set("authorization",{startsOn:"",endsOn:"",beneficiary:"",funding:"",costBasis:"",eligibilityEvidence:"",...value.authorization,eligibility:e.target.value as "unassessed"|"eligible"|"ineligible"})}><option value="unassessed">Not reviewed yet</option><option value="eligible">Eligible</option><option value="ineligible">Not eligible</option></select></Field>
 </fieldset>
 <Field label="Agreement documents"><select className={inputClass} name="sourceDocuments" multiple size={Math.min(5,Math.max(2,state.documents.length))} value={value.sourceDocuments} onChange={e=>set("sourceDocuments",Array.from(e.target.selectedOptions,o=>o.value))}>{state.documents.map(d=><option key={d.id} value={d.id}>{d.title}</option>)}</select></Field>
 <p className="text-sm"><a className="underline" href={`/knowledge-base?workspaceId=${state.engagement.workspace_id}`}>Upload the agreement in Documents</a>, then reload this page and select it above.</p>
 {value.tasks.map((t,i)=><fieldset key={t.id} className="space-y-3 rounded border p-4"><legend className="px-2 font-medium">Task {i+1}</legend>
 <TextField label="Task name" name={`tasks.${i}.title`} value={t.title} onChange={v=>task(i,{title:v})} required/><NoteField label="What the task delivers" name={`tasks.${i}.scope`} value={t.scope} onChange={v=>task(i,{scope:v})}/>
 <div className="grid gap-3 sm:grid-cols-4">{(["fee","cost","hours"] as const).map(k=><TextField key={k} label={`Task ${k}`} name={`tasks.${i}.${k}`} value={t[k]} onChange={v=>task(i,{[k]:v||null})}/>)}<TextField label="Agreed deadline" type="date" name={`tasks.${i}.deadline`} value={t.deadline} onChange={v=>task(i,{deadline:v||null})}/></div>
 <Field label="Project deliverable"><select className={inputClass} name={`tasks.${i}.deliverableId`} value={t.deliverableId??""} onChange={e=>task(i,{deliverableId:e.target.value||null})}><option value="">No deliverable</option>{state.deliverables.map(d=><option key={d.id} value={d.id}>{d.title}</option>)}</select></Field>
 {t.staff.map((s,j)=><div key={j} className="grid gap-3 sm:grid-cols-3"><Field label="Assigned staff"><select className={inputClass} name={`tasks.${i}.staff.${j}.staffId`} required value={s.staffId} onChange={e=>task(i,{staff:t.staff.map((v,n)=>n===j?{...v,staffId:e.target.value}:v)})}><option value="">Select staff</option>{state.staff.map(v=><option key={v.id} value={v.id}>{v.name}{v.active?"":" (inactive)"}</option>)}</select></Field>{(["hours","cost"] as const).map(k=><TextField key={k} label={`Staff ${k}`} name={`tasks.${i}.staff.${j}.${k}`} value={s[k]} onChange={v=>task(i,{staff:t.staff.map((s,n)=>n===j?{...s,[k]:v||null}:s)})}/>)}<Button type="button" variant="outline" onClick={()=>task(i,{staff:t.staff.filter((_,n)=>n!==j)})}>Remove person</Button></div>)}
 <Button type="button" variant="outline" onClick={()=>task(i,{staff:[...t.staff,{staffId:"",hours:null,cost:null}]})}>Add a person</Button>
 <Button type="button" variant="outline" onClick={()=>set("tasks",value.tasks.filter((_,n)=>n!==i))}>Remove task</Button>
 </fieldset>)}
 <TaskFeeDifference baseline={value}/>
 <div className="flex flex-wrap gap-3"><Button variant="outline" type="button" onClick={()=>set("tasks",[...value.tasks,{id:crypto.randomUUID(),title:"",scope:"",fee:null,cost:null,hours:null,deadline:null,deliverableId:null,staff:[]}])}>Add task</Button><Button disabled={busy||draft.ahead||!value.tasks.length}>Save proposed baseline</Button></div>
 </form>;
}

export function TaskFeeDifference({baseline}:{baseline:ContractBaseline}){
 const fee=decimal.safeParse(baseline.fee);
 if(!fee.success||!baseline.tasks.length)return null;
 let difference=cents(fee.data);
 for(const task of baseline.tasks){
  const amount=decimal.safeParse(task.fee);
  if(!amount.success)return null;
  difference-=cents(amount.data);
 }
 if(!difference)return null;
 return <p>Task fees are {contractMoney(decimalText(difference).replace(/^-/,""),baseline.currency)} {difference>0?"less":"more"} than the approved fee.</p>;
}
