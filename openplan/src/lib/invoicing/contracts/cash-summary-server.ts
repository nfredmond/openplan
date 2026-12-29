import "server-only";
import { readEveryPage } from "@/lib/supabase/paged-read";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { assignmentInvoicePositionRestricted, readAssignmentInvoicePosition } from "./invoice-position-server";
import type { InvoicePosition } from "./closeout-schema";
export type CashRow={id:string;engagement_id:string|null;client_id:string;due_date:string|null;updated_at:string};
/** Two kinds of invoice with no position: `restrictedIds` are on a contract this person may not see, `unreadIds` on one whose balances could not be read. */
export type DocumentedCash={rows:CashRow[];positions:(InvoicePosition&{clientId:string;dueOn:string|null})[];restrictedIds:string[];unreadIds:string[];failed:boolean};
const CONTRACT_READS_AT_ONCE=6;
/** One complete, request-scoped read supplies both the register and its currency/aging summaries. */
export const readDocumentedCash=cache(async(workspaceId:string):Promise<DocumentedCash>=>{
 const client=await createClient();
 const read=await readEveryPage<CashRow>((from,to)=>client.from("client_invoices").select("id,engagement_id,client_id,due_date,updated_at").eq("workspace_id",workspaceId).in("status",["sent","paid"]).order("id").range(from,to),{pageSize:200});
 if(!read.complete)return {rows:[],positions:[],restrictedIds:[],unreadIds:[],failed:true};
 const rows=read.rows;
  // Each contract is read once, six at a time, so a workspace with many contracts neither waits for them in turn nor floods the database.
  const engagements=[...new Set(rows.flatMap(row=>row.engagement_id?[row.engagement_id]:[]))];
  const contracts=new Map<string,{invoices:Awaited<ReturnType<typeof readAssignmentInvoicePosition>>;restricted:boolean}>();
  for(let start=0;start<engagements.length;start+=CONTRACT_READS_AT_ONCE){
   await Promise.all(engagements.slice(start,start+CONTRACT_READS_AT_ONCE).map(async id=>{contracts.set(id,{invoices:await readAssignmentInvoicePosition(id),restricted:await assignmentInvoicePositionRestricted(id)});}));
  }
  const positions:DocumentedCash["positions"]=[];const restrictedIds:string[]=[],unreadIds:string[]=[];
  for(const row of rows){
   const contract=row.engagement_id?contracts.get(row.engagement_id):undefined;
   const position=contract?.invoices?.find(i=>i.id===row.id&&i.direction==="outgoing");
   if(!position||position.version!==row.updated_at){if(contract&&!contract.invoices)(contract.restricted?restrictedIds:unreadIds).push(row.id);continue;}
  positions.push({...position,clientId:row.client_id,dueOn:row.due_date});
 }
 return {rows,positions,restrictedIds,unreadIds,failed:false};
});
