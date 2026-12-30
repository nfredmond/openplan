import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { SettlementManagement } from "@/components/invoicing/contracts/settlement-closeout";
import { createElement } from "react";
import { withOriginals } from "@/lib/invoicing/contracts/original-documents";
import { deliveryFixture } from "./fixtures/contract-delivery";

afterEach(cleanup);
/** The documents table on a server that returns at most two rows a request, whatever was asked for. */
function capped(stored:string[],fails=(_from:number)=>false){
 const query=()=>{let ids:string[]=[];const q={select:()=>q,eq:()=>q,not:()=>q,is:()=>q,order:()=>q,in:(column:string,values:string[])=>{if(column==="id")ids=values;return q;},
  range:async(from:number,to:number)=>fails(from)?{data:null,error:{message:"timeout"}}:{data:stored.filter(id=>ids.includes(id)).slice(from,Math.min(to+1,from+2)).map(id=>({id})),error:null}};return q;};
 return {from:query} as never;
}
function listed(count:number){const {state}=deliveryFixture();state.role="finance";state.documents=Array.from({length:count},(_,i)=>({id:`doc-${i}`,title:`Receipt ${i}`,checksum:"abc"}));return state;}
const settle=(state:ReturnType<typeof listed>)=>render(createElement(SettlementManagement,{state,busy:false,send:async()=>true}));

it("offers a document that comes on a later page, and leaves out one that is not an original",async()=>{
 const state=listed(103),stored=state.documents.map(d=>d.id).filter(id=>id!=="doc-1");
 const checked=await withOriginals(state,capped(stored));
 expect(checked.originalDocumentIds).toEqual(stored);
 settle(checked);
 for(const [name,offered] of [["Receipt 5",1],["Receipt 102",1],["Receipt 1",0]] as const)expect(screen.queryAllByRole("option",{name})).toHaveLength(offered);
});
it("says the documents could not be checked when a later page fails",async()=>{
 const state=listed(5);
 const checked=await withOriginals(state,capped(state.documents.map(d=>d.id),from=>from>=2));
 expect(checked.originalDocumentIds).toBeNull();
 settle(checked);
 expect(screen.getByText("Could not check original files. Reload the page before saving.")).toHaveAttribute("role","alert");
 expect(screen.queryByRole("option",{name:/^Receipt/})).toBeNull();
});
it("checks only the authorized workspace and document list without returning storage details",async()=>{
 const {state}=deliveryFixture();
 state.documents=[{id:"one",title:"Evidence",checksum:"abc"}];
 const call=vi.fn().mockReturnThis();
 const service={from:call,select:call,eq:call,in:call,not:call,is:call,order:call,range:vi.fn().mockResolvedValueOnce({data:[{id:"one"}],error:null}).mockResolvedValue({data:[],error:null})};
 const result=await withOriginals(state,service as never);
 expect(result.originalDocumentIds).toEqual(["one"]);
 const asked=[["kb_documents"],["id"],["workspace_id",state.engagement.workspace_id],["id",["one"]],["status",["stored","ready"]],["storage_ref","is",null],["checksum","is",null],["contract_snapshot_id",null],["work_program_report_id",null],["id"]];
 // Asked again for what follows, until nothing does.
 expect(call.mock.calls).toEqual([...asked,...asked]);
 call.mockClear();
 state.role="consultant";
 expect(await withOriginals(state,service as never)).toBe(state);
 expect(call).not.toHaveBeenCalled();
});
