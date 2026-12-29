"use client";
import { useEffect, useState, useId, cloneElement, isValidElement, type ReactNode, type ReactElement } from "react";
import type { ActualVersion,ContractState } from "@/lib/invoicing/contracts/schema";
import { UTC_TIME_ZONE, formatRecordedMoment } from "@/lib/time/workspace-calendar";
/** A saved time on the workspace clock, with the zone named. Absent means UTC. */
export function RecordedAt({value,timeZone=UTC_TIME_ZONE}:{value:string;timeZone?:string}) { return <time dateTime={value}>{formatRecordedMoment(value,timeZone)??value}</time>; }
export function Field({label,children}:{label:string;children:ReactNode}) { const id=useId(); return <div className="grid min-w-0 gap-1 text-sm"><label htmlFor={id} className="font-medium">{label}</label>{isValidElement(children)?cloneElement(children as ReactElement<{id:string}>,{id}):children}</div>; }
/** An entry by who, when and what, in place of its record ID. */
export function actualName(entry:Pick<ActualVersion,"command">,state:Pick<ContractState,"staff">):string { const {staffId,entryDate,description,sourceKey}=entry.command; return [state.staff.find(s=>s.id===staffId)?.name,entryDate,description||sourceKey].filter(Boolean).join(" · "); }
export const inputClass="min-w-0 w-full rounded border border-input bg-background px-3 py-2 text-sm";
export function TextField({label,name,value,onChange,type="text",required=false}:{label:string;name?:string;value:string|null;onChange:(value:string)=>void;type?:string;required?:boolean}) { return <Field label={label}><input className={inputClass} name={name} type={type} value={value??""} required={required} onChange={e=>onChange(e.target.value)}/></Field>; }
export function NoteField({label,name,value,onChange,required=false}:{label:string;name?:string;value:string;onChange:(value:string)=>void;required?:boolean}) { return <Field label={label}><textarea className={inputClass} name={name} rows={3} value={value} required={required} onChange={e=>onChange(e.target.value)}/></Field>; }
export function useRetainedDraft<T>(key:string,initial:T) {
 const [value,setState]=useState(initial),[error,setError]=useState("");
 useEffect(()=>{
  // Browser storage is unavailable during server rendering. Read it after hydration.
  const frame=requestAnimationFrame(()=>{try{const saved=localStorage.getItem(key);if(saved)setState(JSON.parse(saved) as T);}catch{setError("Your unfinished entry could not be read. It is still in this browser.");}});
  return ()=>cancelAnimationFrame(frame);
 },[key]);
 function setValue(next:T){setState(next);if(!error)try{localStorage.setItem(key,JSON.stringify(next));}catch{setError("This browser could not keep your unfinished entry. Save before you leave this page.");}}
 return {value,setValue,error};
}
/** `boxName` turns a refused entry's path into the name of its box, for a form that names its boxes another way. */
export type CommandSender=(command:import("@/lib/invoicing/contracts/schema").ContractCommand,boxName?:(field:string)=>string)=>Promise<boolean>;
