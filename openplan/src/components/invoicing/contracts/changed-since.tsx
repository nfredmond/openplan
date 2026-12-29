"use client";
import { Button } from "@/components/ui/button";
import type { ContractState } from "@/lib/invoicing/contracts/schema";
import { inWords,joinList } from "@/lib/text/words";
import { isUuid } from "@/lib/uuid";
import { notTyped,sameContent } from "./fields";
/** Boxes whose stored name does not read as their label. */
const labels:Record<string,string>={sourceKey:"ID in your own books",sourceReference:"Where this comes from",category:"Entry type",status:"Review status",valuationBasis:"Cost basis",billable:"Bill to the client",allocations:"Task share",share:"Share (%)",openingStart:"Opening balance from",openingEnd:"Opening balance to",openingBasis:"Opening balance basis",reconciliationNote:"How overlaps were compared",owpVersionId:"Work program cost",authorization:"Approved period",feeBasis:"Fee limit",feeTerms:"Where the agreement says so",tasks:"Task",staff:"Person",nodes:"Schedule item",startsOn:"start",endsOn:"end",updateDueOn:"Staff update required as of",notBefore:"earliest expected start",reserveThrough:"reserve capacity through",predecessors:"starts after",durationDays:"review length in days",durationKind:"count days as",billingSourceId:"Document with the billing terms",sourceDocuments:"Agreement documents"};
const inName=(key:string)=>labels[key]??inWords(key.replace(/Id$/,"").replace(/[A-Z]/g,c=>` ${c.toLowerCase()}`));
/** Values picked from a list, kept as one word. */
const picked=["category","status","valuationBasis","billingDirection","feeBasis","eligibility","kind","durationKind","reviewStatus","billingTreatment"];
/** Figures the database writes with cents: "3" and "3.00" are the same. */
const figures=["amount","hours","fee","cost","hoursPerDay"];
type Change={label:string;saved:string;mine:string};
/** Every box where `mine` differs from `saved`, by its label. Tasks and schedule items are matched by their own ID, in any order. */
export function changes(saved:unknown,mine:unknown,names:ReadonlyMap<string,string>,label="",key=""):Change[]{
 const say=(v:unknown):string=>v==null||v===""?"empty":typeof v==="boolean"?v?"yes":"no":Array.isArray(v)?joinList(v.map(say))||"none":typeof v==="object"?String((v as {title?:string}).title||"filled in"):key==="weekdays"?["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"][Number(v)]:key==="share"?String(Number(v)/100):picked.includes(key)?inWords(String(v)):names.get(String(v))??(isUuid(v)?"another record":String(v));
 if(sameContent(saved??"",mine??"")||(figures.includes(key)&&saved&&mine&&Number(saved)===Number(mine)))return [];
 const items=(v:unknown)=>Array.isArray(v)&&v.some(i=>typeof i==="object")?v as {id?:string}[]:null,a=items(saved),b=items(mine);
 if(a||b){
  const before=a??[],after=b??[],place=(item:{id?:string},i:number)=>item.id??String(i),ids=[...new Set([...after.map(place),...before.map(place)])];
  return ids.flatMap((id,i)=>changes(before.find((item,n)=>place(item,n)===id),after.find((item,n)=>place(item,n)===id),names,`${label} ${i+1}`));
 }
 const parts=(v:unknown)=>v&&typeof v==="object"&&!Array.isArray(v)?v as Record<string,unknown>:null,from=parts(saved),to=parts(mine);
 if(from&&to)return [...new Set([...Object.keys(to),...Object.keys(from)])].filter(k=>!notTyped.includes(k)).flatMap(k=>changes(from[k],to[k],names,label?`${label}, ${inName(k).replace(/^[A-Z](?=[a-z])/,c=>c.toLowerCase())}`:inName(k),k));
 return [{label,saved:saved===undefined&&to?"not there":say(saved),mine:mine===undefined&&from?"not there":say(mine)}];
}
/** What the planner typed beside what is saved now, for an entry begun on an earlier version. Saving replaces the version now saved. */
export function ChangedSince({draft,saved,mine,state,onDiscard}:{draft:{ahead?:boolean};saved:object;mine:object;state:ContractState;onDiscard:()=>void}){
 const names=new Map([...state.staff.map(s=>[s.id,s.name] as const),...state.baselines.flatMap(b=>b.content.tasks.map(t=>[t.id,t.title] as const)),...[...state.deliverables,...state.documents].map(d=>[d.id,d.title] as const),...state.invoices.map(i=>[i.id,i.invoice_number] as const),...(state.delivery?.scheduleVersions??[]).flatMap(v=>v.content.nodes.map(n=>[n.id,n.title] as const)),...state.rates.map(r=>[r.id,`${r.hourly_rate} an hour from ${r.starts_on}`] as const),...(state.owpSources??[]).map(s=>[s.id,s.description||s.sourceReference] as const),...state.unmappedTime.map(t=>[t.id,`${t.hours} hours on ${t.entry_date}`] as const),...state.unmappedSpend.map(s=>[s.id,s.description||`${s.amount} on ${s.entry_date}`] as const)]);
 return <div className="space-y-3 rounded border p-3 text-sm">
  <p role="alert">{draft.ahead?"This page is older than what you typed. Reload it before you save.":"A newer version was saved after you started this. Your figures are still here. Check them, then save or discard them."}</p>
  {!draft.ahead&&<ul className="list-disc space-y-1 pl-5">{changes(saved,mine,names).map(c=><li key={c.label} className="[overflow-wrap:anywhere]"><span className="font-medium">{c.label}</span>: saved {c.saved}, yours {c.mine}</li>)}</ul>}
  <Button type="button" variant="outline" onClick={event=>{
   event.currentTarget.form?.querySelector<HTMLElement>("input:enabled, select:enabled, textarea:enabled")?.focus();
   onDiscard();
  }}>Discard mine</Button>
 </div>;
}
