import "server-only";
import { readEveryPage } from "@/lib/supabase/paged-read";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { readAssignmentInvoicePosition } from "./invoice-position-server";
import type { InvoicePosition } from "./closeout-schema";
export type CashRow={id:string;engagement_id:string|null;client_id:string;due_date:string|null;updated_at:string};
export type DocumentedCash={rows:CashRow[];positions:(InvoicePosition&{clientId:string;dueOn:string|null})[];missing:number;failed:boolean};
const CONTRACT_READS_AT_ONCE=6;
/** One complete, request-scoped read supplies both the register and its currency/aging summaries. */
export const readDocumentedCash=cache(async(workspaceId:string):Promise<DocumentedCash>=>{
 const client=await createClient();
 const read=await readEveryPage<CashRow>((from,to)=>client.from("client_invoices").select("id,engagement_id,client_id,due_date,updated_at").eq("workspace_id",workspaceId).in("status",["sent","paid"]).order("id").range(from,to),{pageSize:200});
 if(!read.complete)return {rows:[],positions:[],missing:0,failed:true};
 const rows=read.rows;
 // Each contract is read once, six at a time, so a workspace with many contracts neither waits for them in turn nor floods the database.
 const engagements=[...new Set(rows.flatMap(row=>row.engagement_id?[row.engagement_id]:[]))];
 const contracts=new Map<string,Awaited<ReturnType<typeof readAssignmentInvoicePosition>>>();
 for(let start=0;start<engagements.length;start+=CONTRACT_READS_AT_ONCE){
  await Promise.all(engagements.slice(start,start+CONTRACT_READS_AT_ONCE).map(async id=>{contracts.set(id,await readAssignmentInvoicePosition(id));}));
 }
 const positions:DocumentedCash["positions"]=[];let missing=0;
 for(const row of rows){
  const position=row.engagement_id?contracts.get(row.engagement_id)?.find(i=>i.id===row.id&&i.direction==="outgoing"):null;
  if(!position||position.version!==row.updated_at){missing++;continue;}
  positions.push({...position,clientId:row.client_id,dueOn:row.due_date});
 }
 return {rows,positions,missing,failed:false};
});
