import "server-only";
import { readEveryPage } from "@/lib/supabase/paged-read";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { assignmentInvoicePositionRestricted, readAssignmentInvoicePosition } from "./invoice-position-server";
import type { InvoicePosition } from "./closeout-schema";
export type CashRow={id:string;engagement_id:string|null;client_id:string;due_date:string|null;updated_at:string};
/** `restrictedIds` are invoices on a contract this person may not see. They are a subset of the invoices with no position. */
export type DocumentedCash={rows:CashRow[];positions:(InvoicePosition&{clientId:string;dueOn:string|null})[];restrictedIds:string[];failed:boolean};
/** One complete, request-scoped read supplies both the register and its currency/aging summaries. */
export const readDocumentedCash=cache(async(workspaceId:string):Promise<DocumentedCash>=>{
 const client=await createClient();
 const read=await readEveryPage<CashRow>((from,to)=>client.from("client_invoices").select("id,engagement_id,client_id,due_date,updated_at").eq("workspace_id",workspaceId).in("status",["sent","paid"]).order("id").range(from,to),{pageSize:200});
 if(!read.complete)return {rows:[],positions:[],restrictedIds:[],failed:true};
 const rows=read.rows;
 const positions:DocumentedCash["positions"]=[];const restrictedIds:string[]=[];
 for(const row of rows){
  const position=row.engagement_id?(await readAssignmentInvoicePosition(row.engagement_id))?.find(i=>i.id===row.id&&i.direction==="outgoing"):null;
  if(!position||position.version!==row.updated_at){if(!position&&row.engagement_id&&await assignmentInvoicePositionRestricted(row.engagement_id))restrictedIds.push(row.id);continue;}
  positions.push({...position,clientId:row.client_id,dueOn:row.due_date});
 }
 return {rows,positions,restrictedIds,failed:false};
});
