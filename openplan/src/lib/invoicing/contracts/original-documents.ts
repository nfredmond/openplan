import type { createServiceRoleClient } from "@/lib/supabase/server";
import { readEveryPageByIds } from "@/lib/supabase/paged-read";
import type { ContractState } from "./schema";

/** Only annotate documents the authorized contract read already listed. Match the event writer. Null when they could not all be checked. */
export async function withOriginals(state: ContractState, service: ReturnType<typeof createServiceRoleClient>): Promise<ContractState> {
 const documents = state.documents ?? [];
 if (!documents.length || !["owner","admin","finance","pm"].includes(state.role)) return state;
 const originals = await readEveryPageByIds<{ id: string }>(documents.map(d => d.id), (batch, from, to) => service.from("kb_documents").select("id")
  .eq("workspace_id",state.engagement.workspace_id)
  .in("id",batch)
  .in("status",["stored","ready"]).not("storage_ref","is",null).not("checksum","is",null)
  .is("contract_snapshot_id",null).is("work_program_report_id",null)
  .order("id").range(from,to), "The original documents could not all be read.");
 return {...state,originalDocumentIds:originals.error||!originals.data?null:originals.data.map(d=>d.id)};
}
