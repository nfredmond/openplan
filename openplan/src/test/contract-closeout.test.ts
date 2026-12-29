import { describe,it,expect } from "vitest";
import { randomUUID } from "node:crypto";
import { deliveryFixture } from "./fixtures/contract-delivery";
import { overpaymentFrom,settlementPosition,closeoutPosition,splitBalance } from "@/lib/invoicing/contracts/closeout";
import { accountingHandoffCsv,accountingHandoffRows } from "@/lib/invoicing/contracts/closeout-export";
import { contractCommandSchema,type ActualVersion } from "@/lib/invoicing/contracts/schema";
import type { CloseoutCommand,SettlementEvent } from "@/lib/invoicing/contracts/closeout-schema";
function fixture(){const f=deliveryFixture(),invoice=randomUUID(),document=randomUUID(),deliverable=randomUUID(),date="2026-09-08T00:00:00Z";f.state.invoices=[{id:invoice,invoice_number:"SYNTH-01",status:"sent",subtotal_amount:"100.01",retention_amount:"10.00",currency_code:"USD",invoice_date:"2026-09-01",sent_date:"2026-09-01",updated_at:date}];f.state.closeout={settlements:[],deliverableEvents:[],versions:[],inputHash:"c".repeat(64)};f.state.baselines[0].content.tasks[0].deliverableId=deliverable;const command:CloseoutCommand={kind:"closeout",requestId:randomUUID(),expectedInputHash:"c".repeat(64),expectedVersion:0,title:"Synthetic closeout",asOf:"2026-09-08",coverageComplete:true,coverageEvidence:"Synthetic complete source set",workAccepted:false,workAuthority:"Synthetic PM",financialSettled:false,financeAuthority:"Synthetic finance",obligations:[],evidence:"Synthetic decision"};
 const add=(kind:SettlementEvent["kind"],amount:string,overrides:Partial<SettlementEvent>={})=>{const event={id:randomUUID(),version:1,content:{eventId:randomUUID(),sourceKey:randomUUID(),direction:"outgoing" as const,invoiceId:invoice,invoiceVersion:date,date:"2026-09-08",kind,amount,currency:"USD",state:"recorded" as const,documentId:document,sourceReference:"Synthetic posted source",correctionEvidence:"",legacyActualId:null,...overrides},source_receipt:{id:document,checksum:"a".repeat(64),storageRef:"synthetic",bytes:100},created_at:date};f.state.closeout!.settlements.push(event);return event;};return {...f,invoice,document,deliverable,date,command,add};}
describe("documented financial settlement and closeout",()=>{
 it("reconciles partial cash, retention, disputes, credits, corrections and refunds exactly",()=>{const f=fixture();f.add("payment","50.01");f.add("dispute_open","20.00");const p=settlementPosition(f.state)[0];expect([p.open,p.currentlyDue,p.retention,p.disputed]).toEqual(["50.00","20.00","10.00","20.00"]);f.add("credit","10.00");f.add("dispute_resolve","20.00");f.add("retention_release","10.00");f.add("payment","40.00");expect(settlementPosition(f.state)[0].open).toBe("0.00");f.add("refund","5.00");expect(settlementPosition(f.state)[0].open).toBe("5.00");const debit=f.add("adjustment_debit","2.01");f.add("adjustment_credit","7.01");expect(settlementPosition(f.state)[0].open).toBe("0.00");f.state.closeout!.settlements.push({...debit,id:randomUUID(),version:2,content:{...debit.content,amount:"3.01",correctionEvidence:"Synthetic correction"}});expect(settlementPosition(f.state)[0].open).toBe("1.00");expect(f.state.actuals).toEqual([]);});
 it("counts a linked legacy payment once and exposes a changed source",()=>{const f=fixture(),entry=randomUUID();f.state.actuals=[{id:randomUUID(),entry_id:entry,version:1,command:{invoiceId:f.invoice,category:"payment",status:"approved",entryDate:"2026-09-08"},amount:"25.01"} as ActualVersion];f.add("payment","25.01",{legacyActualId:entry});expect(settlementPosition(f.state)[0].payments).toBe("25.01");f.state.actuals[0].amount="30.01";const p=settlementPosition(f.state)[0];expect(p.payments).toBe("30.01");expect(p.warnings).toContain("A linked payment or credit changed or is missing.");});
 it("keeps received payables separate and refuses wrong currency or unsupported releases",()=>{const f=fixture();f.state.receivedInvoices=[{id:randomUUID(),invoice_id:randomUUID(),version:3,state:"approved",content:{number:"SYNTH-VENDOR",date:"2026-09-01",currency:"USD",total:"77.07",fileId:f.document,lines:[{description:"Synthetic indirect cost",amount:"77.07",treatment:"indirect",basis:"Synthetic agreement basis"}]},review_note:"Synthetic",created_at:f.date}];expect(settlementPosition(f.state).find(i=>i.direction==="received")?.open).toBe("77.07");f.add("retention_release","11.00");expect(settlementPosition(f.state)[0].warnings.join(" ")).toContain("more than the amount held or paid");f.add("payment","1.00",{currency:"CAD"});expect(()=>settlementPosition(f.state)).toThrow("currency");});
 it("keeps undated obligations and unsupported paid status visible",()=>{const f=fixture();f.state.invoices[0].invoice_date=null;f.state.invoices[0].sent_date=null;f.state.invoices[0].status="paid";const p=settlementPosition(f.state)[0];expect(p.open).toBe("100.01");expect(p.warnings.join(" ")).toContain("without all its dates");expect(p.warnings.join(" ")).toContain("marked paid");expect(()=>closeoutPosition(f.state,{...f.command,financialSettled:true})).toThrow("Financial settlement");});
 it("does not call a payment into question because the invoice was marked paid",()=>{
  const f=fixture();f.state.invoices[0].retention_amount="0.00";f.add("payment","40.00");f.add("payment","60.01");
  Object.assign(f.state.invoices[0],{status:"paid",updated_at:"2026-09-10T00:00:00Z"});
  expect(settlementPosition(f.state)[0]).toMatchObject({open:"0.00",warnings:[]});
 });
 it("still says once that a received invoice was corrected after its payments were saved",()=>{
  const f=fixture(),invoiceId=randomUUID();f.state.invoices=[];
  f.state.receivedInvoices=[{id:randomUUID(),invoice_id:invoiceId,version:4,state:"approved",content:{number:"SYNTH-VENDOR",date:"2026-09-01",currency:"USD",total:"77.07",fileId:f.document,lines:[]},review_note:"Synthetic",created_at:f.date}];
  for(const amount of ["7.07","70.00"])f.add("payment",amount,{direction:"received",invoiceId,invoiceVersion:"3"});
  expect(settlementPosition(f.state)[0].warnings).toEqual(["The invoice changed after a settlement entry was saved. Check that entry."]);
 });
 it("does not settle a past period while known later financial sources remain",()=>{for(const kind of ["invoice","payment","actual","unknown_status"]){const f=fixture();f.state.invoices[0].retention_amount="0.00";f.state.invoices[0].subtotal_amount="0.00";if(kind==="invoice")f.state.invoices[0].invoice_date="2026-09-09";if(kind==="payment")f.add("payment","0.00",{date:"2026-09-09"});if(kind==="actual")f.state.actuals=[{entry_id:randomUUID(),version:1,command:{status:"draft",category:"expense",entryDate:"2026-09-09"},amount:"0.00",allocations:[]} as unknown as ActualVersion];if(kind==="unknown_status")f.state.invoices[0].status="unrecognized";expect(()=>closeoutPosition(f.state,{...f.command,financialSettled:true}),kind).toThrow("Financial settlement");}});
 it("uses corrected current received invoice dates while retaining the original",()=>{const f=fixture();f.state.invoices=[];const original={id:randomUUID(),invoice_id:randomUUID(),version:1,state:"submitted" as const,content:{number:"SYNTH-CORRECTED",date:"2026-09-09",currency:"USD",total:"0.00",fileId:f.document,lines:[]},review_note:"Synthetic original",created_at:f.date};f.state.receivedInvoices=[original,{...original,id:randomUUID(),version:2,state:"approved",content:{...original.content,date:"2026-09-08"},review_note:"Synthetic corrected service date"}];expect(closeoutPosition(f.state,{...f.command,financialSettled:true}).financialSettled).toBe(true);expect(f.state.receivedInvoices[0].content.date).toBe("2026-09-09");});
 it("allows underspend and zero-dollar settlement with a retained continuing obligation",()=>{const f=fixture();f.state.invoices=[];f.state.closeout!.deliverableEvents=[{id:randomUUID(),version:2,deliverable_id:f.deliverable,state:"accepted",date:"2026-09-08",authority:"Synthetic designated PM",evidence:"Synthetic accepted artifact",source_receipt:{id:f.document,checksum:"a".repeat(64),storageRef:"synthetic",bytes:100},created_at:f.date}];f.command.workAccepted=true;f.command.financialSettled=true;f.command.obligations=[{id:randomUUID(),title:"Retain records",owner:"Synthetic agency",dueOn:null,status:"open",basis:"Synthetic continuing condition"}];const p=closeoutPosition(f.state,f.command);expect(p).toMatchObject({workAccepted:true,financialSettled:true,incurred:"0.00",underspend:"500.00",openObligations:1});});
 it("refuses unsupported work acceptance, unresolved finances and missing coverage",()=>{const f=fixture();expect(()=>closeoutPosition(f.state,{...f.command,workAccepted:true})).toThrow("authorized accepted deliverable");expect(()=>closeoutPosition(f.state,{...f.command,financialSettled:true})).toThrow("unresolved source coverage");f.state.invoices=[];expect(()=>closeoutPosition(f.state,{...f.command,coverageComplete:false,financialSettled:true})).toThrow("Financial settlement");});
 it("retains stable handoff identities and protects spreadsheet cells without changing exact amount strings",()=>{const f=fixture();const event=f.add("payment","50.01",{sourceKey:"=SYNTHETIC_FORMULA",sourceReference:"Synthetic quoted \"source\""}),position=closeoutPosition(f.state,f.command),pkg={formatVersion:1 as const,state:f.state,position,request:f.command};const rows=accountingHandoffRows(pkg);expect(rows.find(r=>r[0]==="financial_payment")?.slice(1,5)).toEqual([event.id,"1",event.content.eventId,"=SYNTHETIC_FORMULA"]);const csv=accountingHandoffCsv(pkg);expect(csv).toContain('"\'=SYNTHETIC_FORMULA"');expect(csv).toContain('"50.01"');expect(csv).toContain('"invoice_total_open"');expect(csv).toContain('"contract_total_incurred"');expect(contractCommandSchema.safeParse({...f.command,_position:{financialSettled:true}}).success).toBe(false);});
 it("exports a closeout for a contract that has no project",()=>{const f=fixture();f.state.engagement.project_id=null;const csv=accountingHandoffCsv({formatVersion:2,state:f.state,position:closeoutPosition(f.state,f.command),request:f.command});expect(csv.split("\r\n").find(r=>r.startsWith('"handoff_format"'))).toContain('"2","","","",""');});
});

describe("reopened continuing obligations",()=>{
 it("requires retained identity and new evidence before satisfaction",()=>{
  const f=fixture(),obligation={id:randomUUID(),title:"Retain records",owner:"Synthetic agency",dueOn:null,status:"open" as const,basis:"Synthetic retention condition"};
  f.state.closeout!.versions=[{id:randomUUID(),version:1,state:"closed",previous_id:null,input_hash:"a".repeat(64),content:{request:{...f.command,obligations:[obligation]}},content_hash:"b".repeat(64),created_at:f.date}];
  expect(()=>closeoutPosition(f.state,f.command)).toThrow("Carry forward each prior open obligation");
  expect(closeoutPosition(f.state,{...f.command,obligations:[obligation]}).openObligations).toBe(1);
  expect(()=>closeoutPosition(f.state,{...f.command,obligations:[{...obligation,status:"satisfied"}]})).toThrow("new evidence");
  expect(closeoutPosition(f.state,{...f.command,obligations:[{...obligation,status:"satisfied",basis:"Synthetic retention period ended and archive receipt retained"}]}).openObligations).toBe(0);
  expect(contractCommandSchema.safeParse({...f.command,obligations:[obligation,obligation]}).success).toBe(false);
  expect(f.state.closeout!.versions[0].content.request.obligations).toEqual([obligation]);
 });
});
describe("a payment over the balance",()=>{
 const payment=(f:ReturnType<typeof fixture>,amount:string,content:Partial<SettlementEvent>={})=>({kind:"settlement" as const,requestId:randomUUID(),expectedVersion:0,content:{...f.add("payment",amount,content).content}});
 function command(f:ReturnType<typeof fixture>,amount:string){const c=payment(f,amount);f.state.closeout!.settlements.pop();return c;}
 it("compares the resulting dispute, including corrections, to the open balance",()=>{
  const f=fixture(),c=command(f,"$1,000.00");c.content.kind="dispute_open";
  expect(overpaymentFrom(f.state,c)).toMatchObject({open:"100.01",disputed:"1000.00"});
  c.content.amount="100.01";expect(overpaymentFrom(f.state,c)).toBeNull();
  const first=f.add("dispute_open","80.00");
  c.content.amount="90.00";expect(overpaymentFrom(f.state,c)).toMatchObject({disputed:"170.00"});
  c.content.eventId=first.content.eventId;expect(overpaymentFrom(f.state,c)).toBeNull();
 });
 it("names the balance and the excess to the cent, and passes a payment that fits",()=>{
  const f=fixture();expect(overpaymentFrom(f.state,command(f,"100.01"))).toBeNull();
  expect(overpaymentFrom(f.state,command(f,"100.02"))).toEqual({number:"SYNTH-01",currency:"USD",open:"100.01",overpaid:"0.01",creditBalance:null});
  f.add("payment","60.00");expect(overpaymentFrom(f.state,command(f,"100.01"))).toMatchObject({open:"40.01",overpaid:"60.00"});
 });
 it("compares a correction with the balance today, with the entry it replaces still counted, and leaves refunds alone",()=>{
  const f=fixture(),saved=f.add("payment","90.00"),corrected=(amount:string)=>({kind:"settlement" as const,requestId:randomUUID(),expectedVersion:1,content:{...saved.content,amount}});
  expect(overpaymentFrom(f.state,corrected("100.01"))).toBeNull();expect(overpaymentFrom(f.state,corrected("110.01"))).toMatchObject({open:"10.01",overpaid:"10.00"});
  f.add("payment","100.00");const refund=command(f,"5.00");refund.content.kind="refund";expect(overpaymentFrom(f.state,refund)).toBeNull();
 });
 it("states today's open balance for a correction of every kind, and asks nothing when it lowers what is overpaid",()=>{
  // On an invoice of $100.01: what is saved, the entry corrected, its new amount, then the balance today and what the correction leaves.
  for(const [saved,to,open,overpaid,creditBalance] of [
   [[["payment","90.00"]],"110.00","10.01","9.99",null],
   [[["credit","90.00"]],"110.00","10.01",null,"9.99"],
   [[["adjustment_credit","90.00"]],"110.00","10.01",null,"9.99"],
   [[["payment","150.00"],["refund","49.99"]],"20.00","0.00","29.99",null],
  ] as const){
   const f=fixture(),entry=saved.map(([kind,amount])=>f.add(kind,amount)).at(-1)!;
   expect(overpaymentFrom(f.state,{kind:"settlement",requestId:randomUUID(),expectedVersion:1,content:{...entry.content,amount:to}}),entry.content.kind).toEqual({number:"SYNTH-01",currency:"USD",open,overpaid,creditBalance});
  }
  const f=fixture(),over=f.add("payment","150.00");
  expect(overpaymentFrom(f.state,{kind:"settlement",requestId:randomUUID(),expectedVersion:1,content:{...over.content,amount:"120.00"}})).toBeNull();
 });
 it("does the same for a correction under Actuals",()=>{
  const f=fixture(),entryId=randomUUID(),command=(amount:string,expectedVersion:number,category:string)=>({kind:"actual",requestId:randomUUID(),entryId,expectedVersion,category,status:"approved",entryDate:"2026-09-08",invoiceId:f.invoice,amount}) as unknown as Extract<Parameters<typeof overpaymentFrom>[1],{kind:"actual"}>;
  for(const category of ["payment","credit"]){
   f.state.actuals=[{id:randomUUID(),entry_id:entryId,version:1,command:command("90.00",0,category),amount:"90.00",hours:null,allocations:[],time_entry_id:null,spend_entry_id:null,created_at:""}];
   expect(overpaymentFrom(f.state,command("110.00",1,category))).toMatchObject({open:"10.01",[category==="payment"?"overpaid":"creditBalance"]:"9.99"});
  }
 });
 it("asks about an approved payment entry under Actuals too, and leaves a refused amount to the server",()=>{
  const f=fixture(),actual=(amount:string,status:string)=>({kind:"actual",requestId:randomUUID(),entryId:randomUUID(),expectedVersion:0,category:"payment",status,entryDate:"2026-09-08",invoiceId:f.invoice,amount}) as unknown as Parameters<typeof overpaymentFrom>[1];
  expect(overpaymentFrom(f.state,actual("200.01","approved"))).toMatchObject({overpaid:"100.00"});expect(overpaymentFrom(f.state,actual("200.01","draft"))).toBeNull();expect(overpaymentFrom(f.state,actual("1,250","approved"))).toMatchObject({overpaid:"1149.99"});expect(overpaymentFrom(f.state,actual("1,25","approved"))).toBeNull();
 });
 it("splits the balance on screen and keeps the stored figure and its notes",()=>{
  const f=fixture();f.state.schemaVersion=7;f.add("payment","150.00");const p=settlementPosition(f.state)[0];
  expect(p).toMatchObject({open:"-49.99",currentlyDue:null});expect(p.warnings).toHaveLength(1);
  expect(splitBalance(p)).toEqual({open:"0.00",due:"0.00",overpaid:"49.99",creditBalance:null,warnings:[]});
  expect(splitBalance({...p,open:"49.99",currentlyDue:null})).toEqual({open:"49.99",due:null,overpaid:null,creditBalance:null,warnings:p.warnings});
 });
});
describe("unassessed hold overlap",()=>{
 it("retains cash and each hold without inferring their overlap or a release",()=>{
  const f=fixture();f.state.schemaVersion=7;f.add("dispute_open","20.00");
  expect(settlementPosition(f.state)[0]).toMatchObject({open:"100.01",retention:"10.00",disputed:"20.00",currentlyDue:null});
  f.add("payment","95.01");const p=settlementPosition(f.state)[0];expect(p).toMatchObject({open:"5.00",payments:"95.01",retention:"10.00",disputed:"20.00",currentlyDue:null});expect(p.warnings.join(" ")).toContain("A payment does not release either one");
  expect(()=>closeoutPosition(f.state,{...f.command,financialSettled:true})).toThrow("Financial settlement");
  const csv=accountingHandoffCsv({formatVersion:3,state:f.state,position:closeoutPosition(f.state,f.command),request:f.command});expect(csv.split("\r\n").find(r=>r.startsWith('"invoice_total_currentlyDue"'))).toContain('"unassessed"');
  f.add("dispute_resolve","20.00");expect(settlementPosition(f.state)[0].currentlyDue).toBeNull();f.add("retention_release","10.00");expect(settlementPosition(f.state)[0].currentlyDue).toBe("5.00");
  f.state.schemaVersion=6;f.state.closeout!.settlements=f.state.closeout!.settlements.slice(0,2);expect(settlementPosition(f.state)[0].currentlyDue).toBe("-25.00");
 });
});

 it.each([null,"","usd"])("preserves an unknown invoice currency (%s) and refuses even zero-balance settlement",currency=>{const f=fixture();f.state.invoices[0].currency_code=currency;f.state.invoices[0].subtotal_amount="0.00";f.state.invoices[0].retention_amount="0.00";const p=settlementPosition(f.state)[0];expect(p.currency).toBe(currency??"unassessed");expect(p.open).toBe("0.00");expect(p.warnings.join(" ")).toContain("states no valid currency");expect(()=>closeoutPosition(f.state,{...f.command,financialSettled:true})).toThrow("Financial settlement");expect(f.state.invoices[0].currency_code).toBe(currency);});

it("distinguishes an absent scope from unfinished deliverables",()=>{
 const f=fixture(); f.state.baselines=[];
 const result=closeoutPosition(f.state,f.command);
 expect(result.warnings.join(" ")).toContain("This contract has no approved tasks.");
 expect(result.underspend).toBeNull();
 expect(()=>closeoutPosition(f.state,{...f.command,workAccepted:true})).toThrow("no approved tasks");
});
