import "server-only";
import { cache } from "react";
import { contractAccess } from "./server";
import { settlementPosition } from "./closeout";
import type { ContractState } from "./schema";
/** Shared request cache keeps the register and management page on the same documented financial calculation. */
const readPositionAccess=cache(async(engagementId:string)=>{
 const access=await contractAccess(engagementId);
 // `restricted` is a refusal of this reader. A failed read or calculation is not one.
 if(access.response)return {positions:null,restricted:access.refusedReader===true};
 if(!["owner","admin","pm","finance"].includes(access.state.role))return {positions:null,restricted:true};
 try{return {positions:settlementPosition(access.state as ContractState),restricted:false};}catch{return {positions:null,restricted:false};}
});
export const readAssignmentInvoicePosition=cache(async(engagementId:string)=>(await readPositionAccess(engagementId)).positions);
/** True when this person may not see the contract's invoice balances, so the page can say that and not "unassessed". */
export const assignmentInvoicePositionRestricted=cache(async(engagementId:string)=>(await readPositionAccess(engagementId)).restricted);
