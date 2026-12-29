"use client";
import { useContext, useEffect, useRef, useState } from "react";
import { describeReadFailure, describeRequestFailure } from "@/lib/http/request-failure";
import { inWords } from "@/lib/text/words";
import { Button } from "@/components/ui/button";
import { expectedUserHeader } from "@/lib/http/expected-user";
import { EntryOwner } from "./fields";
type Job={id:string;kind:string;status:"queued"|"running"|"failed"|"succeeded";attempts:number;failure_detail:string|null};
export function CalculationJobs({engagementId,onCompleted}:{engagementId:string;onCompleted:()=>Promise<void>}){
 const endpoint=`/api/invoicing/engagements/${engagementId}/management/jobs`;
 const owner=useContext(EntryOwner),[jobs,setJobs]=useState<Job[]|null>(null),[error,setError]=useState(""),[behind,setBehind]=useState(false);const completed=useRef(new Set<string>()),refresh=useRef(onCompleted);refresh.current=onCompleted;
 useEffect(()=>{
  let active=true;
  async function poll(){
   let read:Job[];
   try{const response=await fetch(endpoint,{cache:"no-store"});const body=await response.json();if(!response.ok)throw new Error(body.error??"The calculation status could not be read.");read=body;}
   catch(e){if(active)setError(describeReadFailure(e,"read the calculation status"));return;}
   if(!active)return;
   setJobs(read);setError("");
   const unloaded=()=>read.filter(job=>job.status==="succeeded"&&!completed.current.has(job.id)),loading=unloaded();
   if(loading.length)try{await refresh.current();for(const job of loading)completed.current.add(job.id);}catch{/* Said on screen while any finished job is unloaded. The next check tries again. */}
   if(active)setBehind(unloaded().length>0);
  }
  void poll();const timer=setInterval(()=>void poll(),3000);return()=>{active=false;clearInterval(timer);};
 },[endpoint]);
 async function retry(id:string){try{const response=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json",...expectedUserHeader(owner)},body:JSON.stringify({kind:"retry_calculation",jobId:id})});const body=await response.json();if(!response.ok)throw new Error(body.error??"We could not start it again. Try again.");setError("");}catch(e){setError(describeRequestFailure(e,"start the calculation again"));}}
 const pending=(jobs??[]).filter(j=>j.status!=="succeeded"),finished=(jobs??[]).filter(j=>j.status==="succeeded");
 // A status check that fails while nothing is waiting changes nothing the planner can see, and it runs again on its own.
 const problem=!jobs||pending.length?error:"";
 const names:Record<string,string>={forecast:"Forecast",response:"Response comparison",accounting_import:"Accounting import",closeout:"Closeout"};
 function row(j:Job){return <div key={j.id} className="rounded border p-3"><p>{names[j.kind]??inWords(j.kind)}: {{queued:"waiting to calculate",running:"calculating",failed:"needs attention",succeeded:"completed"}[j.status]}</p>{j.failure_detail&&<p>{j.failure_detail}</p>}{j.status==="failed"&&<Button variant="outline" onClick={()=>void retry(j.id)}>Try again</Button>}<details className="text-sm"><summary>Processing details</summary><p>Attempts: {j.attempts}</p></details></div>;}
 if(!jobs?.length&&!problem)return null;
 return <section aria-label="Calculations" className="space-y-2">{pending.length>0&&<p className="text-sm text-muted-foreground">You can leave this page while a calculation runs.</p>}{problem&&<p role="alert">{problem}</p>}{behind&&<p role="alert">A calculation is done, but the figures on this page could not be updated. OpenPlan will keep trying.</p>}{pending.map(row)}{finished.length>0&&<details><summary>Completed calculations ({finished.length})</summary><div className="mt-2 space-y-2">{finished.map(row)}</div></details>}</section>;
}
