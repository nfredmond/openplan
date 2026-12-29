import type { createServiceRoleClient } from "@/lib/supabase/server";
import type { ContractState } from "./schema";

/** Only annotate documents the authorized contract read already listed. Match the event writer. */
export async function withOriginals(state: ContractState, service: ReturnType<typeof createServiceRoleClient>): Promise<ContractState> {
 const documents = state.documents ?? [];
 if (!documents.length || !["owner","admin","finance","pm"].includes(state.role)) return state;
 const ids = new Set<string>();
 for (let start=0; start<documents.length; start+=100) {
  const {data,error}=await service.from("kb_documents").select("id")
   .eq("workspace_id",state.engagement.workspace_id)
   .in("id",documents.slice(start,start+100).map(d=>d.id))
   .in("status",["stored","ready"]).not("storage_ref","is",null).not("checksum","is",null)
   .is("contract_snapshot_id",null).is("work_program_report_id",null);
  if(error || !data) return {...state,originalDocumentIds:null};
  for(const row of data) ids.add(row.id);
 }
 return {...state,originalDocumentIds:[...ids]};
}
