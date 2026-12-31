"use client";
import { useProgramAccess } from "./access";
import {useEffect,useState} from "react";
import { describeReadFailure, describeRequestFailure } from "@/lib/http/request-failure";
import {downloadAuthenticatedArtifact} from "@/lib/export/download";
import {Button} from "@/components/ui/button";
import {TechnicalDetails,workProgramWord} from "./display";
const formats = ["html","pdf","xlsx"] as const;
type Format = typeof formats[number];
type State = {status:string; job?:{failure_detail?:string};artifact?:{checksum:string|null}};
export function WorkProgramExports({programId,revision,packet}:{programId:string;revision:number;packet?:{sequence:number;audience:"internal"|"public";publicReviewed:boolean}}) {
  const access = useProgramAccess();
  const requestProgram = access?.request ?? fetch;
  const [states,setStates]=useState<Partial<Record<Format,State>>>({});
  const [error,setError]=useState<string|null>(null);
  const [downloading,setDownloading]=useState<Format|null>(null);
  const [busy,setBusy]=useState(false);
  const [generation,setGeneration]=useState(0);
  const suffix=packet?`&sequence=${packet.sequence}&audience=${packet.audience}${packet.publicReviewed?"&publicReviewed=1":""}`:"";
  const endpoint=packet?`/api/programs/${programId}/work-program/packets`:`/api/programs/${programId}/work-program/export`;
  const url=(format:Format)=>`${endpoint}?revision=${revision}&format=${format}${suffix}`;
  useEffect(()=>{
    let active=true;
    let timer:ReturnType<typeof setTimeout>|undefined;
    const read=async()=>{
      try {
        const results=await Promise.all(formats.map(async(format)=>{
          const response=await requestProgram(`${endpoint}?revision=${revision}&format=${format}${suffix}`);
          if(!response.ok) throw new Error("Review file status could not be read. Saved proposals remain available.");
          return [format,await response.json()] as const;
        }));
        if(active) {setStates(Object.fromEntries(results));setError(null);if(results.some(([,value])=>["queued","running"].includes(value.status)))timer=setTimeout(()=>void read(),4000);}
      } catch(e) {if(active){setError(describeReadFailure(e,"read the review file status"));timer=setTimeout(()=>void read(),10000);}}
    };
    void read();
    return ()=>{active=false;clearTimeout(timer);};
  },[programId,revision,generation,endpoint,suffix,requestProgram]);
  async function download(format:Format) {
    const checksum=states[format]?.artifact?.checksum;
    if(!checksum)return;
    setDownloading(format);setError(null);
    try {await downloadAuthenticatedArtifact(`${url(format)}&download=1`,`work-program-revision-${revision}${packet?`-review-${packet.sequence}-${packet.audience}`:""}.${format}`,checksum,access);}
    catch(e){setError(describeReadFailure(e,"download the file"));}
    finally{setDownloading(null);}
  }
  async function prepare() {
    setBusy(true);setError(null);
    try {
      for(const format of formats) {
        const response=await requestProgram(url(format),{method:"POST"});
        const result=await response.json();
        if(!response.ok) throw new Error(result.error??"Review files could not be queued");
        setStates(current=>({...current,[format]:{status:result.job.status,job:result.job}}));
      }
    } catch(e) {setError(describeRequestFailure(e,"prepare the review files"));}
    finally {setBusy(false);setGeneration(value=>value+1);}
  }
  return <div className="space-y-2"><Button type="button" variant="outline" disabled={busy || (packet?.audience === "public" && !packet.publicReviewed)} onClick={()=>void prepare()}>{busy?"Queuing review files…":"Prepare or retry review files"}</Button><p className="text-xs">You can leave this page while files are being made. Each file uses this saved version.</p>{error&&<p role="alert">{error}</p>}<ul className="space-y-2">{formats.map(format=><li key={format}>{states[format]?.status==="succeeded"&&states[format]?.artifact?.checksum?<><Button type="button" variant="outline" disabled={downloading!==null} onClick={()=>void download(format)}>{downloading===format?"Downloading…":`Download ${format.toUpperCase()}`}</Button><TechnicalDetails>File checksum (SHA-256): {states[format]?.artifact?.checksum}</TechnicalDetails></>:<span>{format.toUpperCase()}: {!states[format]?"Checking":states[format].status==="succeeded"?"Finished, but the file is not available yet":workProgramWord(states[format].status)}{states[format]?.job?.failure_detail?` (${states[format]?.job?.failure_detail})`:""}</span>}</li>)}</ul></div>;
}
