"use client";
import { createContext, useContext, useEffect, useEffectEvent, useState, useId, cloneElement, isValidElement, type ReactNode, type ReactElement } from "react";
import type { ActualVersion,ContractCommand,ContractState } from "@/lib/invoicing/contracts/schema";
import { cents,decimal,decimalText } from "@/lib/programs/work-program/reporting";
import { UTC_TIME_ZONE, formatRecordedMoment } from "@/lib/time/workspace-calendar";
/** A saved time on the workspace clock, with the zone named. Absent means UTC. */
export function RecordedAt({value,timeZone=UTC_TIME_ZONE}:{value:string;timeZone?:string}) { return <time dateTime={value}>{formatRecordedMoment(value,timeZone)??value}</time>; }
export function Field({label,children}:{label:string;children:ReactNode}) { const id=useId(); return <div className="grid min-w-0 gap-1 text-sm"><label htmlFor={id} className="font-medium">{label}</label>{isValidElement(children)?cloneElement(children as ReactElement<{id:string}>,{id}):children}</div>; }
/** An entry by who, when and what, in place of its record ID. */
export function actualName(entry:Pick<ActualVersion,"command">,state:Pick<ContractState,"staff">):string { const {staffId,entryDate,description,sourceKey}=entry.command; return [state.staff.find(s=>s.id===staffId)?.name,entryDate,description||sourceKey].filter(Boolean).join(" · "); }
export const inputClass="min-w-0 w-full rounded border border-input bg-background px-3 py-2 text-sm";
export function TextField({label,name,value,onChange,type="text",required=false}:{label:string;name?:string;value:string|null;onChange:(value:string)=>void;type?:string;required?:boolean}) { return <Field label={label}><input className={inputClass} name={name} type={type} value={value??""} required={required} onChange={e=>onChange(e.target.value)}/></Field>; }
export function NoteField({label,name,value,onChange,required=false}:{label:string;name?:string;value:string;onChange:(value:string)=>void;required?:boolean}) { return <Field label={label}><textarea className={inputClass} name={name} rows={3} value={value} required={required} onChange={e=>onChange(e.target.value)}/></Field>; }
/** The signed-in person. An unfinished entry is kept under their id, so nobody else who signs in on this browser is shown it. */
export const EntryOwner=createContext<string|null>(null);
/** What an unfinished entry is kept under. A change to a saved record is named by the record, not its version, so it is still found once the record has moved on. */
export const draftName={actual:(engagementId:string,entryId="new")=>`contract-actual:${engagementId}:${entryId}`,baseline:(engagementId:string)=>`contract-baseline:${engagementId}`,schedule:(engagementId:string)=>`contract-schedule:${engagementId}`};
type SavedDraft={name:string;content:object};
/** The last unfinished entry that was saved on this page, by its form or by a retry. */
export const LastSavedDraft=createContext<SavedDraft|null>(null);
/** The unfinished entry a save was made from. */
export function savedDraft(command:ContractCommand,engagementId:string):SavedDraft|null{
 if(command.kind==="actual")return {name:draftName.actual(engagementId,command.expectedVersion?command.entryId:undefined),content:command};
 return command.kind==="baseline"||command.kind==="schedule"?{name:draftName[command.kind](engagementId),content:command.content}:null;
}
// Set when a save is sent, or to say which version an unfinished entry was begun on.
export const notTyped=["requestId","entryId","expectedVersion","draftVersion"];
/** Figures the database writes with cents: "$1,000", "1000" and "1000.00" are the same. */
const figures=["amount","hours","fee","cost","hoursPerDay"];
const typedFigure=(v:string)=>{const read=decimal.safeParse(v);return read.success?decimalText(cents(read.data)):v.trim();};
const typed=(v:unknown,key=""):unknown=>typeof v==="string"?figures.includes(key)?typedFigure(v):v.trim():Array.isArray(v)?v.map(x=>typed(x)):v&&typeof v==="object"?Object.entries(v).filter(([k,x])=>x!=null&&!notTyped.includes(k)).sort(([a],[b])=>a<b?-1:1).map(([k,x])=>[k,typed(x,k)]):v;
/** Whether two entries, or two answers to the box `key`, say the same thing. An empty box and one that was never there are the same. */
export const sameContent=(a:unknown,b:unknown,key="")=>JSON.stringify(typed(a,key))===JSON.stringify(typed(b,key));
const retainedDraftKey=(userId:string,name:string)=>`contract-draft:${userId}:${name}`;
/** Removes the copy of an unfinished entry only when it still says `content`. A newer one stays, and so does one that cannot be read. */
export function dropRetainedDraft(userId:string,{name,content}:SavedDraft){const key=retainedDraftKey(userId,name);try{const kept=localStorage.getItem(key);if(kept&&sameContent(JSON.parse(kept),content))localStorage.removeItem(key);}catch{/* It is still offered, which loses nothing. */}}
type Kept<T>={version:number;value:T};
function keepDraft<T>(key:string,{version,value}:Kept<T>){localStorage.setItem(key,JSON.stringify(version?{...value,draftVersion:version}:value));}
/**
 * Keeps an unfinished entry in this browser for its owner. Without an owner, or once it is back to `initial`, no copy is kept.
 * For a change to a saved record, `version` is the record's version now and `initial` its content. The entry keeps the
 * version it was begun on, and `moved` says the record has changed since. `history` lists the versions, newest first: what
 * each says, so an entry already saved is not offered, and the name a copy begun on it was once kept under.
 */
export function useRetainedDraft<T extends object>(name:string,initial:T,{version=0,history=[],onSaved}:{version?:number;history?:{version:number;content?:object;oldName:string}[];onSaved?:()=>void}={}) {
 const owner=useContext(EntryOwner),lastSaved=useContext(LastSavedDraft),key=owner&&retainedDraftKey(owner,name);
 const [kept,setKept]=useState<Kept<T>|null>(null),[error,setError]=useState("");
 const value=kept?.value??initial,begunOn=kept&&!sameContent(kept.value,initial)?kept.version:version;
 function readKept():Kept<T>|null{
  if(!owner||!key)return null;
  for(const from of [{version:0,at:key},...history.map(h=>({version:h.version,at:retainedDraftKey(owner,h.oldName)}))]){
   const text=localStorage.getItem(from.at);if(!text)continue;
   const {draftVersion=from.version,...rest}=JSON.parse(text) as T&{draftVersion?:number},found={version:draftVersion,value:rest as unknown as T};
   const unsaved=!history.some(h=>h.version>draftVersion&&sameContent(h.content,found.value));
   if(unsaved&&from.at!==key)try{keepDraft(key,found);}catch{return found;}// No room for a second copy, so the old one stays.
   if(!unsaved||from.at!==key)localStorage.removeItem(from.at);
   if(unsaved)return found;
  }
  return null;
 }
 /** Shows the kept copy, when there is one. */
 function showKept(){try{const found=readKept();if(found)setKept(found);return !!found;}catch{setError("Your unfinished entry could not be read. It is still in this browser.");return false;}}
 const showKeptOnOpen=useEffectEvent(showKept);
 useEffect(()=>{
  // Browser storage is unavailable during server rendering. Read it after hydration.
  const frame=requestAnimationFrame(()=>showKeptOnOpen());
  return ()=>cancelAnimationFrame(frame);
 },[key]);
 // Clears the entry that was saved. Anything typed since then stays, here or in another tab.
 const settle=useEffectEvent((made:SavedDraft)=>{if(made.name!==name||!sameContent(value,made.content))return;setKept(null);if(!showKept())onSaved?.();});
 useEffect(()=>{if(lastSaved)settle(lastSaved);},[lastSaved]);
 function setValue(next:T){const now={version:begunOn,value:next};setKept(now);if(key&&!error)try{if(sameContent(next,initial))localStorage.removeItem(key);else keepDraft(key,now);}catch{setError("This browser could not keep your unfinished entry. Save before you leave this page.");}}
 /** Lets go of what is typed here. A different copy another tab made stays, and is shown. */
 function discard(){if(owner)dropRetainedDraft(owner,{name,content:value});setKept(null);showKept();}
 return {value,setValue,discard,error,moved:begunOn!==version&&!(lastSaved?.name===name&&sameContent(value,lastSaved.content)),ahead:begunOn>version};
}
/** `boxName` turns a refused entry's path into the name of its box, for a form that names its boxes another way. */
export type CommandSender=(command:ContractCommand,boxName?:(field:string)=>string)=>Promise<boolean>;
