import { expect, it, vi } from "vitest";
import { withOriginals } from "@/lib/invoicing/contracts/original-documents";
import { deliveryFixture } from "./fixtures/contract-delivery";

it("checks only the authorized workspace and document list without returning storage details",async()=>{
 const {state}=deliveryFixture();
 state.documents=[{id:"one",title:"Evidence",checksum:"abc"}];
 const call=vi.fn().mockReturnThis();
 const service={from:call,select:call,eq:call,in:call,not:call,is:call,data:[{id:"one"}]};
 const result=await withOriginals(state,service as never);
 expect(result.originalDocumentIds).toEqual(["one"]);
 expect(call.mock.calls).toEqual([["kb_documents"],["id"],["workspace_id",state.engagement.workspace_id],["id",["one"]],["status",["stored","ready"]],["storage_ref","is",null],["checksum","is",null],["contract_snapshot_id",null],["work_program_report_id",null]]);
 call.mockClear();
 state.role="consultant";
 expect(await withOriginals(state,service as never)).toBe(state);
 expect(call).not.toHaveBeenCalled();
});
