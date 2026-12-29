import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { deliveryFixture } from "./fixtures/contract-delivery";
const mocks=vi.hoisted(()=>({rpc:vi.fn(),getUser:vi.fn(),workspace:vi.fn()}));
vi.mock("server-only",()=>({}));
vi.mock("@/lib/supabase/server",()=>({createClient:async()=>({auth:{getUser:mocks.getUser}}),createServiceRoleClient:()=>({rpc:mocks.rpc,from:()=>({select:()=>({eq:(_column:string,id:string)=>({maybeSingle:async()=>mocks.workspace(id)})})})})}));
import {contractCommandSchema} from "@/lib/invoicing/contracts/schema";
import type {CloseoutCommand} from "@/lib/invoicing/contracts/closeout-schema";
import { sendRecoverableSave } from "@/lib/http/recoverable-save";
import { saveContractCommand } from "@/lib/invoicing/contracts/server";
import { POST as importCosts } from "@/app/api/invoicing/engagements/[engagementId]/management/import/route";
const request=()=>new NextRequest("http://m11.localhost:3247/api/invoicing/engagements/synthetic/management",{method:"POST"});
describe("server calculated closeout and settlement",()=>{
 beforeEach(()=>{vi.clearAllMocks();mocks.workspace.mockReturnValue({data:{time_zone:"Pacific/Auckland",home_country_code:"NZ"},error:null});mocks.getUser.mockResolvedValue({data:{user:{id:randomUUID()}}});});
 function context(){const f=deliveryFixture();f.state.role="finance";f.state.delivery=f.delivery;f.state.closeout={settlements:[],deliverableEvents:[],versions:[],inputHash:"c".repeat(64)};mocks.rpc.mockImplementation(async()=>({data:f.state,error:null}));const command={kind:"closeout",requestId:randomUUID(),expectedInputHash:"c".repeat(64),expectedVersion:0,title:"Synthetic",asOf:"2026-09-08",coverageComplete:true,coverageEvidence:"Synthetic coverage",workAccepted:false,workAuthority:"Unassessed",financialSettled:false,financeAuthority:"Synthetic finance",obligations:[],evidence:"Synthetic decision"};return {...f,command};}
 it("computes the retained position itself and omits raw rate records from the package",async()=>{const f=context();f.state.rates=[{id:randomUUID(),staff_id:f.staff,basis:"cost",starts_on:"2026-09-01",ends_on:"2026-10-01",hourly_rate:"123.45",source_reference:"PRIVATE RATE"}];const result=await saveContractCommand(request(),f.state.engagement.id,f.command);expect(result.status).toBe(200);const write=mocks.rpc.mock.calls.find(([name])=>name==="record_contract_command")![1].p_command;expect(write._position).toMatchObject({incurred:"0.00",underspend:"500.00",workAccepted:false,financialSettled:true});expect(write._inputHash).toBe(f.state.closeout!.inputHash);expect(write._package.formatVersion).toBe(3);expect(JSON.stringify(write._package)).not.toContain("PRIVATE RATE");expect(write._request).toEqual(f.command);});
 it("replays a retained closeout through SQL without recalculating its obsolete source hash",async()=>{
  const f=context(),saved={closeoutId:randomUUID()};
  f.state.closeout!.versions=[{id:saved.closeoutId,version:1,state:"closed",previous_id:null,input_hash:"c".repeat(64),content:{request:contractCommandSchema.parse(f.command) as CloseoutCommand},content_hash:"d".repeat(64),created_at:"2026-09-08T00:00:00Z"}];
  f.state.closeout!.inputHash="e".repeat(64);
  mocks.rpc.mockImplementation(async(name:string)=>({data:name==="record_contract_command"?saved:f.state,error:null}));
  const response=await saveContractCommand(request(),f.state.engagement.id,f.command);
  expect(response.status).toBe(200);expect(await response.json()).toEqual(saved);
  const write=mocks.rpc.mock.calls.find(([name])=>name==="record_contract_command")![1].p_command;
  expect(write).toEqual({...f.command,_request:f.command});
 });
 it("refuses a stale closeout preview without adopting the later financial position",async()=>{const f=context();const result=await saveContractCommand(request(),f.state.engagement.id,{...f.command,expectedInputHash:"0".repeat(64)});expect(result.status).toBe(400);expect((await result.json()).error).toContain("changed since you opened this page");expect(mocks.rpc.mock.calls.some(([name])=>name==="record_contract_command")).toBe(false);});
 it("refuses a changed source set before writing or an unsupported work-acceptance claim",async()=>{const f=context();let reads=0;mocks.rpc.mockImplementation(async(name:string)=>({data:name==="read_contract_management"?{...f.state,closeout:{...f.state.closeout,inputHash:++reads<3?f.state.closeout!.inputHash:"changed"}}:f.state,error:null}));const result=await saveContractCommand(request(),f.state.engagement.id,f.command);expect(result.status).toBe(503);expect(await result.json()).toEqual({error:"This may not have been saved. Retry it."});expect(mocks.rpc.mock.calls.some(([name])=>name==="record_contract_command")).toBe(false);const second=context();const unsupported=await saveContractCommand(request(),second.state.engagement.id,{...second.command,workAccepted:true});expect(unsupported.status).toBe(400);expect((await unsupported.json()).error).toContain("authorized accepted deliverable");});
 it("records documented payments with unresolved holds while preserving release protection",async()=>{
  const f=context(),invoice=randomUUID(),stamp="2026-09-08T00:00:00Z";f.state.schemaVersion=7;f.state.invoices=[{id:invoice,invoice_number:"SYNTH-OVERLAP",status:"sent",subtotal_amount:"100.00",retention_amount:"20.00",currency_code:"USD",invoice_date:"2026-09-01",sent_date:"2026-09-01",updated_at:stamp}];
  const command={kind:"settlement",requestId:randomUUID(),expectedVersion:0,content:{eventId:randomUUID(),sourceKey:"SYNTH-PAYMENT",direction:"outgoing",invoiceId:invoice,invoiceVersion:stamp,date:"2026-09-08",kind:"payment",amount:"95.00",currency:"USD",state:"recorded",documentId:randomUUID(),sourceReference:"Synthetic documented payment with unresolved hold allocation",correctionEvidence:"",legacyActualId:null}};
  const result=await saveContractCommand(request(),f.state.engagement.id,command);expect(result.status).toBe(200);const write=mocks.rpc.mock.calls.find(([name])=>name==="record_contract_command")![1].p_command;expect(write._position[0]).toMatchObject({payments:"95.00",retention:"20.00",open:"5.00",currentlyDue:null});expect(write._position[0].warnings.join(" ")).toContain("The amount due now is not known");
  mocks.rpc.mockClear();const rejected=await saveContractCommand(request(),f.state.engagement.id,{...command,content:{...command.content,kind:"retention_release",amount:"21.00"}});expect(rejected.status).toBe(400);expect(mocks.rpc.mock.calls.some(([name])=>name==="record_contract_command")).toBe(false);
 });
 it("rejects excess retention release through the real command schema and computes a partial payment",async()=>{const f=context(),invoice=randomUUID(),stamp="2026-09-08T00:00:00Z";f.state.invoices=[{id:invoice,invoice_number:"SYNTH-01",status:"sent",subtotal_amount:"100.01",retention_amount:"10.00",currency_code:"USD",invoice_date:"2026-09-01",sent_date:"2026-09-01",updated_at:stamp}];const command={kind:"settlement",requestId:randomUUID(),expectedVersion:0,content:{eventId:randomUUID(),sourceKey:"SYNTH-POST-01",direction:"outgoing",invoiceId:invoice,invoiceVersion:stamp,date:"2026-09-08",kind:"retention_release",amount:"11.00",currency:"USD",state:"recorded",documentId:randomUUID(),sourceReference:"Synthetic",correctionEvidence:"",legacyActualId:null}};const refused=await saveContractCommand(request(),f.state.engagement.id,command);expect(refused.status).toBe(400);expect(mocks.rpc.mock.calls.some(([name])=>name==="record_contract_command")).toBe(false);const accepted=await saveContractCommand(request(),f.state.engagement.id,{...command,content:{...command.content,kind:"payment",amount:"40.01"}});expect(accepted.status).toBe(200);const write=mocks.rpc.mock.calls.find(([name])=>name==="record_contract_command")![1].p_command;expect(write._position[0]).toMatchObject({open:"60.00",currentlyDue:"50.00",payments:"40.01"});});
 it.each<[string,number,(state:unknown)=>unknown]>([
  ["the first read fails",2,()=>({data:null,error:{code:"57014",message:"canceling statement due to statement timeout"}})],
  ["the second read fails",3,()=>({data:null,error:{message:"fetch failed"}})],
  ["a record changes between the reads",3,state=>({data:{...state as object,closeout:{inputHash:"changed"}},error:null})],
 ])("keeps a payment whose first try is unknown when %s during its retry",async(_name,failing,answer)=>{
  const f=context(),stamp="2026-09-08T00:00:00Z",invoice=randomUUID(),key="contract-pending:synthetic";
  f.state.invoices=[{id:invoice,invoice_number:"SYNTH-01",status:"sent",subtotal_amount:"100.00",retention_amount:"0.00",currency_code:"USD",invoice_date:"2026-09-01",sent_date:"2026-09-01",updated_at:stamp}];
  const command={kind:"settlement" as const,requestId:randomUUID(),expectedVersion:0,content:{eventId:randomUUID(),sourceKey:"SYNTH-PAYMENT",direction:"outgoing",invoiceId:invoice,invoiceVersion:stamp,date:"2026-09-08",kind:"payment",amount:"40.00",currency:"USD",state:"recorded",documentId:randomUUID(),sourceReference:"Synthetic",correctionEvidence:"",legacyActualId:null}};
  let reads=0;
  mocks.rpc.mockImplementation(async(name:string)=>name==="read_contract_management"&&++reads===failing?answer(f.state):{data:f.state,error:null});
  vi.stubGlobal("fetch",(_url:string,init:RequestInit)=>saveContractCommand(request(),f.state.engagement.id,JSON.parse(String(init.body))));
  localStorage.setItem(key,JSON.stringify(command));
  const retry=()=>sendRecoverableSave("/synthetic",key,command,command);
  try{
   expect(await retry()).toEqual({outcome:"unknown"});
   expect(JSON.parse(localStorage.getItem(key)!)).toEqual(command);
   expect(mocks.rpc.mock.calls.some(([name])=>name==="record_contract_command")).toBe(false);
   // Once the records can be read, the same request goes to the database and is let go.
   expect((await retry()).outcome).toBe("saved");
   expect(mocks.rpc.mock.calls.filter(([name])=>name==="record_contract_command").map(([,args])=>args.p_command.requestId)).toEqual([command.requestId]);
   expect(localStorage.getItem(key)).toBeNull();
  }finally{vi.unstubAllGlobals();localStorage.clear();}
 });
 describe("payment and due dates",()=>{
  const writes=()=>mocks.rpc.mock.calls.filter(([name])=>name==="record_contract_command");
  const stamp="2026-09-08T00:00:00Z",dayInAuckland="2026-10-11",future="2026-10-12";
  beforeEach(()=>{vi.useFakeTimers({now:new Date("2026-10-10T18:00:00Z"),toFake:["Date"]});});
  afterEach(()=>{vi.useRealTimers();});
  function payment(){const f=context(),invoice=randomUUID();f.state.invoices=[{id:invoice,invoice_number:"SYNTH-01",status:"sent",subtotal_amount:"100.00",retention_amount:"0.00",currency_code:"USD",invoice_date:"2026-09-01",sent_date:"2026-09-01",updated_at:stamp}];const content={eventId:randomUUID(),sourceKey:"SYNTH-PAYMENT",direction:"outgoing" as const,invoiceId:invoice,invoiceVersion:stamp,date:future,kind:"payment" as const,amount:"40.00",currency:"USD",state:"recorded" as const,documentId:randomUUID(),sourceReference:"Synthetic",correctionEvidence:"",legacyActualId:null};return {f,content,save:(patch:Record<string,unknown>={},expectedVersion=0)=>saveContractCommand(request(),f.state.engagement.id,{kind:"settlement",requestId:randomUUID(),expectedVersion,content:{...content,...patch}})};}
  it("refuses a payment or refund dated after the workspace's day, and takes the day itself",async()=>{
   const {f,save}=payment();
   for(const kind of ["payment","refund"]){const refused=await save({kind});expect(refused.status).toBe(422);expect((await refused.json()).error).toBe("The payment date is in the future on the workspace calendar.");}
   expect(mocks.workspace).toHaveBeenCalledWith(f.state.engagement.workspace_id);expect(writes()).toEqual([]);
   // October 11 in Auckland is still October 10 in UTC.
   expect((await save({date:dayInAuckland})).status).toBe(200);expect(writes()).toHaveLength(1);
  });
  it("lets a payment saved earlier with a later date be corrected or excluded without moving it",async()=>{
   const {f,content,save}=payment();
   f.state.closeout!.settlements=[{id:randomUUID(),version:1,content,source_receipt:{id:randomUUID(),checksum:"a".repeat(64),storageRef:"",bytes:null},created_at:stamp}];
   expect((await save({amount:"41.00",correctionEvidence:"Synthetic correction"},1)).status).toBe(200);
   expect((await save({state:"excluded",correctionEvidence:"Synthetic exclusion"},1)).status).toBe(200);
   expect((await save({date:"2026-10-13",correctionEvidence:"Synthetic correction"},1)).status).toBe(422);
  });
  it("checks the date when an excluded event, an earlier version or another kind becomes a payment",async()=>{
   const {f,content,save}=payment(),saved=(version:number,patch:Record<string,unknown>)=>({id:randomUUID(),version,content:{...content,...patch},source_receipt:{id:randomUUID(),checksum:"a".repeat(64),storageRef:"",bytes:null},created_at:stamp});
   const record=(version:number)=>save({correctionEvidence:"Synthetic correction"},version);
   f.state.closeout!.settlements=[saved(1,{state:"excluded"})];expect((await record(1)).status).toBe(422);
   f.state.closeout!.settlements=[saved(1,{}),saved(2,{state:"excluded"})];expect((await record(2)).status).toBe(422);
   f.state.closeout!.settlements=[saved(1,{kind:"credit"})];expect((await record(1)).status).toBe(422);
   f.state.closeout!.settlements=[saved(1,{kind:"refund"})];expect((await record(1)).status).toBe(422);
   expect(writes()).toEqual([]);
  });
  it("checks the date when an excluded or re-categorised contract actual becomes a payment",async()=>{
   const f=context(),command={kind:"actual" as const,requestId:randomUUID(),entryId:randomUUID(),expectedVersion:1,sourceKey:"SYNTH-ACTUAL",sourceReference:"Synthetic",entryDate:future,category:"payment" as const,status:"approved" as const,description:"Synthetic",staffId:null,hours:null,amount:"10.00",valuationBasis:"recorded" as const,rateId:null,billable:false,timeEntryId:null,spendEntryId:null,owpVersionId:null,invoiceId:randomUUID(),allocations:[],correctionNote:"Synthetic correction",openingStart:null,openingEnd:null,openingBasis:"",reconciliationNote:""};
   const keep=(patch:Record<string,unknown>)=>{f.state.actuals=[{id:randomUUID(),entry_id:command.entryId,version:1,command:{...command,...patch},amount:"10.00",hours:null,allocations:[],time_entry_id:null,spend_entry_id:null,created_at:stamp}] as typeof f.state.actuals;};
   const send=()=>saveContractCommand(request(),f.state.engagement.id,{...command,requestId:randomUUID()});
   keep({status:"excluded"});expect((await send()).status).toBe(422);
   keep({status:"draft"});expect((await send()).status).toBe(422);
   keep({category:"commitment"});expect((await send()).status).toBe(422);
   expect(writes()).toEqual([]);
   // A payment already counted on that date can still be corrected without moving it.
   keep({amount:"9.00"});expect((await send()).status).toBe(200);
  });
  it("saves no payment while the workspace calendar cannot be read",async()=>{
   const {save}=payment();mocks.workspace.mockReturnValue({data:null,error:{message:"unavailable"}});
   expect((await save({date:"2026-09-08"})).status).toBe(503);expect(writes()).toEqual([]);
   // Other events need no calendar.
   expect((await save({kind:"dispute_open"})).status).toBe(200);
  });
  it("refuses a future payment entered as a contract actual",async()=>{
   const f=context(),actual={kind:"actual",requestId:randomUUID(),entryId:randomUUID(),expectedVersion:0,sourceKey:"SYNTH-ACTUAL",sourceReference:"Synthetic",entryDate:future,category:"payment",status:"approved",description:"Synthetic",staffId:null,hours:null,amount:"10.00",valuationBasis:"recorded",rateId:null,billable:false,timeEntryId:null,spendEntryId:null,owpVersionId:null,invoiceId:randomUUID(),allocations:[],correctionNote:"",openingStart:null,openingEnd:null,openingBasis:"",reconciliationNote:""};
   expect((await saveContractCommand(request(),f.state.engagement.id,actual)).status).toBe(422);
   expect((await saveContractCommand(request(),f.state.engagement.id,{...actual,category:"commitment"})).status).toBe(200);
   expect((await saveContractCommand(request(),f.state.engagement.id,{...actual,entryDate:dayInAuckland})).status).toBe(200);
  });
  it("refuses an imported payment dated after the workspace's day",async()=>{
   const f=context(),id=randomUUID(),defaults={kind:"actual",requestId:id,entryId:id,expectedVersion:0,sourceKey:"",sourceReference:"Synthetic",entryDate:dayInAuckland,category:"payment",status:"draft",description:"Synthetic",staffId:null,hours:null,amount:"10.00",valuationBasis:"recorded",rateId:null,billable:false,timeEntryId:null,spendEntryId:null,owpVersionId:null,invoiceId:randomUUID(),allocations:[],correctionNote:"",openingStart:null,openingEnd:null,openingBasis:"",reconciliationNote:""};
   const send=(day:string)=>importCosts(new NextRequest("http://m11.localhost:3247/api/import",{method:"POST",body:JSON.stringify({requestId:id,csv:`Key,Paid\nA,${dayInAuckland}\nB,${day}\n`,filename:"synthetic.csv",mapping:{sourceKey:"Key",entryDate:"Paid"},defaults,commit:true})}),{params:Promise.resolve({engagementId:f.state.engagement.id})});
   const imported=()=>mocks.rpc.mock.calls.filter(([name])=>name==="record_contract_import");
   const refused=await send(future);expect(refused.status).toBe(422);expect((await refused.json()).error).toContain("in the future");expect(imported()).toEqual([]);
   expect((await send(dayInAuckland)).status).toBe(200);expect(imported()).toHaveLength(1);
  });
  it("refuses a contract invoice due before it is dated",async()=>{
   const f=context(),bill={kind:"bill",requestId:randomUUID(),invoiceNumber:"SYNTH-02",invoiceDate:"2026-12-10",dueDate:"2026-12-01",retentionPercent:"0.00",entryIds:[randomUUID()]};
   const refused=await saveContractCommand(request(),f.state.engagement.id,bill);expect(refused.status).toBe(422);expect((await refused.json()).error).toBe("The due date cannot be before the invoice date.");expect(writes()).toEqual([]);
   for(const dueDate of ["2026-12-10",null])expect((await saveContractCommand(request(),f.state.engagement.id,{...bill,dueDate})).status).toBe(200);
  });
 });
});
