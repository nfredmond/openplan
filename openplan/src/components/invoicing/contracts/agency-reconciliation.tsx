"use client";
import { inWords } from "@/lib/text/words";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { ContractState, ReceivedInvoice } from "@/lib/invoicing/contracts/schema";
import { currentActuals } from "@/lib/invoicing/contracts/reconciliation";
import { contractMoney } from "@/lib/invoicing/contracts/money";
import { Field, RecordedAt, actualName, inputClass, type CommandSender } from "./fields";
const roles:Record<string,string>={pm:"Project manager",finance:"Finance reviewer",consultant:"Consultant"};
const value=(d:FormData,key:string)=>String(d.get(key)??"");

export function ContractAccessPanel({state,send,busy}:{state:ContractState;send:CommandSender;busy:boolean}) {
 const grants=state.access??[];
 return <section className="space-y-4"><h2 className="text-xl font-semibold">Who can work on this contract</h2><p>Project managers see employee costs on this contract. Finance sets rates and approves money. A consultant needs an account and must not be on your team.</p><form onSubmit={async e=>{e.preventDefault();const form=e.currentTarget,d=new FormData(form),email=value(d,"email");if(await send({kind:"access",requestId:crypto.randomUUID(),email,expectedVersion:Math.max(0,...grants.filter(g=>g.email.toLowerCase()===email.trim().toLowerCase()).map(g=>g.version)),role:value(d,"role") as "pm"|"finance"|"consultant",active:d.get("active")==="on",evidence:value(d,"evidence")}))form.reset();}}><fieldset disabled={busy} className="min-w-0 space-y-3">
 <Field label="Account email"><input name="email" type="email" className={inputClass} required/></Field><Field label="Contract role"><select name="role" className={inputClass}>{Object.entries(roles).map(([k,label])=><option key={k} value={k}>{label}</option>)}</select></Field><label className="flex gap-2"><input name="active" type="checkbox" defaultChecked/>Access is active</label><Field label="Reason"><textarea name="evidence" className={inputClass} required/></Field><Button>Save access</Button></fieldset></form>
 {grants.map(g=><p key={g.id}>{g.email}: {roles[g.role]??inWords(g.role)}, {g.active?"active":"removed"}. {g.evidence}</p>)}<p className="text-sm">This does not send an invitation. Share the link to this page yourself.</p></section>;
}

export function ReceivedInvoicePanel({state,send,busy,timeZone}:{state:ContractState;send:CommandSender;busy:boolean;timeZone?:string}) {
 const [selectedCorrection,setCorrecting]=useState<ReceivedInvoice>(),[error,setError]=useState("");
 const open=state.openForWork===true;
 const versions=state.receivedInvoices??[],latest=versions.filter(i=>!versions.some(n=>n.invoice_id===i.invoice_id&&n.version>i.version));
 // Keep the old form mounted if a recovered submission overtook newer typing.
 const [changed,setChanged]=useState(false);
 const edits=useRef(0);
 const stale=!!selectedCorrection&&!latest.some(i=>i.id===selectedCorrection.id&&i.state==="returned");
 const correcting=stale&&!changed?undefined:selectedCorrection;
 const manager=["owner","admin","pm","finance"].includes(state.role),finance=["owner","admin","finance"].includes(state.role);
 const sources=currentActuals(state.actuals).filter(v=>v.command.status==="approved"&&["labor","expense","commitment"].includes(v.command.category));
 async function submit(form:HTMLFormElement){
  if(stale&&correcting)return;
  const attempt=edits.current;
  setError("");const d=new FormData(form),file=d.get("file");
  if(!(file instanceof File)||!file.size||file.size>1000000){setError("Select the original PDF or CSV, up to 1 MB.");return;}
  setChanged(false);
  const bytes=new Uint8Array(await file.arrayBuffer());let binary="";for(const byte of bytes)binary+=String.fromCharCode(byte);
  const treatments=(["direct","indirect","fixed_fee"] as const).filter(k=>value(d,k)!=="");
  const confirmed=await send({kind:"received_invoice",requestId:crypto.randomUUID(),invoiceId:correcting?.invoice_id??crypto.randomUUID(),expectedVersion:correcting?.version??0,content:{number:value(d,"number"),date:value(d,"date"),currency:value(d,"currency"),lines:treatments.map(treatment=>({treatment,amount:value(d,treatment),description:value(d,`${treatment}Description`),basis:value(d,`${treatment}Basis`)}))},file:{filename:file.name,contentType:file.name.toLowerCase().endsWith(".csv")?"text/csv":"application/pdf",base64:btoa(binary)}},field=>field.replace(/^content\.lines\.(\d+)\.(\w+)$/,(_,line:string,part:string)=>`${treatments[Number(line)]}${part==="amount"?"":part[0].toUpperCase()+part.slice(1)}`));
  if(confirmed&&edits.current===attempt){form.reset();setCorrecting(undefined);}
 }
 return <section className="space-y-5"><h2 className="text-xl font-semibold">Received consultant invoices</h2><p>Review invoices sent to your agency. They do not add costs. Client billing and reimbursement are separate.</p>
 {!open&&<p role="status">{state.openForWork===false?"This contract is closed. Its invoices are still here. A manager must reopen it before anyone sends or reviews another.":"We could not tell whether this contract is open. Reload the page before you send or review an invoice."}</p>}
 {open&&<form key={correcting?.id??"new"} onChange={()=>{edits.current++;if(correcting)setChanged(true);}} className="space-y-3 rounded border p-4" onSubmit={e=>{e.preventDefault();void submit(e.currentTarget);}}>
 <h3 className="font-semibold [overflow-wrap:anywhere]">{correcting?`Correct returned invoice ${correcting.content.number}`:"New received invoice"}</h3>
 {([['number','Invoice number','text'],['date','Invoice date','date'],['currency','Currency code','text']] as const).map(([name,label,type])=><Field key={name} label={label}><input className={inputClass} name={name} type={type} required defaultValue={correcting?.content[name]??(name==="currency"?state.baselines.at(-1)?.content.currency:undefined)} readOnly={!!correcting&&(name==="number"||name==="currency")}/></Field>)}
 {([['direct','Direct cost'],['indirect','Indirect cost'],['fixed_fee','Fixed fee']] as const).map(([name,label])=>{const prior=correcting?.content.lines.find(l=>l.treatment===name);return <fieldset key={name} className="space-y-2 rounded border p-3"><legend>{label}</legend><Field label={`${label} amount, blank if none`}><input name={name} className={inputClass} defaultValue={prior?.amount}/></Field><Field label={`${label} description`}><input name={`${name}Description`} className={inputClass} defaultValue={prior?.description}/></Field><Field label={`${label} basis in the agreement`}><input name={`${name}Basis`} className={inputClass} defaultValue={prior?.basis}/></Field></fieldset>;})}
 <Field label="Original invoice, PDF or CSV"><input name="file" type="file" accept="application/pdf,text/csv,.csv" required className={inputClass}/></Field>{error&&<p role="alert" className="text-sm text-destructive">{error}</p>}{stale&&correcting&&<p role="alert">This invoice has a newer version. Your changes are still here. Copy them before you leave.</p>}<Button disabled={busy||!!(stale&&correcting)}>Submit invoice</Button>{correcting&&<Button type="button" variant="outline" onClick={()=>{setChanged(false);setCorrecting(undefined);}}>Start a new invoice</Button>}</form>}
 {latest.map(i=><article key={i.id} className="space-y-3 rounded border p-4"><h3 className="font-semibold [overflow-wrap:anywhere]">{i.content.number}: {inWords(i.state)}</h3><p>{contractMoney(i.content.total,i.content.currency)} · {i.content.date}</p><p>{i.review_note}</p><a className="underline" href={`/api/invoicing/engagements/${state.engagement.id}/management/received-file?fileId=${i.content.fileId}`}>Download original</a>
 {open&&i.state==="returned"&&<Button variant="outline" disabled={busy} onClick={()=>{setChanged(false);setCorrecting(i);}}>Correct returned invoice</Button>}
 {open&&manager&&["submitted","reviewed"].includes(i.state)&&<form onSubmit={async e=>{e.preventDefault();const d=new FormData(e.currentTarget);const matched=sources.filter(s=>value(d,s.id)!=="");await send({kind:"received_review",requestId:crypto.randomUUID(),invoiceId:i.invoice_id,expectedVersion:i.version,state:value(d,"state") as "returned"|"reviewed"|"approved",note:value(d,"note"),matches:matched.map(s=>({entryId:s.entry_id,versionId:s.id,amount:value(d,s.id)}))},field=>field.replace(/^matches\.(\d+)\..*$/,(_,row:string)=>matched[Number(row)].id));}}><fieldset disabled={busy} className="min-w-0 space-y-3"><Field label={`Review decision for ${i.content.number}`}><select name="state" className={inputClass}><option value="reviewed">Reviewed</option><option value="returned">Return for correction</option>{finance&&i.state==="reviewed"&&<option value="approved">Approved by finance</option>}</select></Field><Field label={`Review note for ${i.content.number}`}><textarea name="note" className={inputClass} required/></Field>{finance&&i.state==="reviewed"&&<fieldset><legend>Match this invoice to approved costs. Finance needs this to approve it.</legend>{sources.map(s=><Field key={s.id} label={`${actualName(s,state)}: ${contractMoney(s.amount,i.content.currency,"no cost yet")} before earlier matches`}><input name={s.id} className={inputClass} placeholder="Amount on this invoice"/></Field>)}</fieldset>}<Button>Save review</Button></fieldset></form>}
 <details><summary>Invoice history</summary>{versions.filter(v=>v.invoice_id===i.invoice_id).map(v=><p key={v.id}>Version {v.version}: {inWords(v.state)}, {contractMoney(v.content.total,v.content.currency)}, <RecordedAt value={v.created_at} timeZone={timeZone}/>. {v.review_note}</p>)}</details></article>)}
 </section>;
}
