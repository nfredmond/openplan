import { afterEach,beforeEach,describe,it,expect,vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
const mocks=vi.hoisted(()=>({range:vi.fn(),select:vi.fn(),eq:vi.fn(),filter:vi.fn(),order:vi.fn(),read:vi.fn(),restricted:vi.fn(),calendarSelect:vi.fn(),calendarEq:vi.fn(),calendarRow:null as {time_zone:string|null;home_country_code:string|null}|null}));
vi.mock("server-only",()=>({}));
vi.mock("@/lib/supabase/server",()=>({createClient:async()=>({from:(table:string)=>table==="workspaces"?{select:mocks.calendarSelect}:{select:mocks.select}})}));
vi.mock("@/lib/invoicing/contracts/invoice-position-server",()=>({readAssignmentInvoicePosition:mocks.read,assignmentInvoicePositionRestricted:mocks.restricted}));
import { ContractCashPosition } from "@/components/invoicing/contracts/cash-position";
/** The six aging amounts, in bucket order. */
const agingCells=(html:string)=>[...html.matchAll(/<dd[^>]*>\$([^<]*)<\/dd>/g)].map(m=>m[1]);
describe("documented invoice summary",()=>{
 afterEach(()=>vi.useRealTimers());
 beforeEach(()=>{vi.useFakeTimers();vi.setSystemTime(new Date("2026-09-08T12:00:00Z"));vi.clearAllMocks();mocks.restricted.mockResolvedValue(false);mocks.select.mockReturnValue({eq:mocks.eq});mocks.eq.mockReturnValue({in:mocks.filter});mocks.filter.mockReturnValue({order:mocks.order});mocks.order.mockReturnValue({range:mocks.range});mocks.calendarRow=null;mocks.calendarEq.mockImplementation(()=>({maybeSingle:async()=>({data:mocks.calendarRow,error:null})}));mocks.calendarSelect.mockImplementation(()=>({eq:mocks.calendarEq}));});
 it("reads beyond the first page and keeps currency totals exact",async()=>{const rows=Array.from({length:201},(_,i)=>({id:String(i),engagement_id:"synthetic",client_id:"client",due_date:"2026-09-01",updated_at:"2026-09-08T00:00:00Z"}));mocks.range.mockImplementation(async(start:number,end:number)=>({data:rows.slice(start,end+1),error:null}));mocks.read.mockResolvedValue(rows.map((r,i)=>({id:r.id,direction:"outgoing",currency:i===200?"CAD":"USD",open:i===200?"0.01":"0.03",currentlyDue:i===200?"0.01":"0.03",payments:"0.00",refunds:"0.00",retention:"0.00",disputed:"0.00",version:"2026-09-08T00:00:00Z",warnings:[]})));const html=renderToStaticMarkup(await ContractCashPosition({workspaceId:"synthetic",details:true}));expect(mocks.select).toHaveBeenCalledWith("id,engagement_id,client_id,due_date,updated_at");expect(mocks.eq).toHaveBeenCalledWith("workspace_id","synthetic");expect(mocks.filter).toHaveBeenCalledWith("status",["sent","paid"]);expect(mocks.range.mock.calls).toEqual([[0,199],[200,399],[201,400]]);expect(html).toContain("$6.00 open balance");expect(html).toContain("CA$0.01 open balance");expect(html).not.toMatch(/\d (USD|CAD)/);});
 it("ages the amount currently due, separates held cash and refuses a changed invoice version",async()=>{
  const row={id:"1",engagement_id:"synthetic",client_id:"client",due_date:"2026-08-01",updated_at:"2026-09-08T00:00:00.000001+00:00"};mocks.range.mockImplementation(async(start:number)=>({data:start===0?[row]:[],error:null}));
  const position={id:"1",direction:"outgoing",currency:"USD",open:"50.00",currentlyDue:"20.00",payments:"55.01",refunds:"5.00",retention:"10.00",disputed:"20.00",version:row.updated_at,warnings:[]};mocks.read.mockResolvedValue([position]);
  const html=renderToStaticMarkup(await ContractCashPosition({workspaceId:"synthetic",clientId:"client",details:true}));expect(html).toContain("$50.00 open balance");expect(html).toContain("Documented receipts less refunds: $50.01. Retention: $10.00. Disputed: $20.00.");expect(html).not.toContain("overpaid");expect(html).toContain("31–60 days");expect(agingCells(html)).toEqual(["0.00","0.00","20.00","0.00","0.00","0.00"]);
  position.version="2026-09-08T00:00:00.000002+00:00";const changed=renderToStaticMarkup(await ContractCashPosition({workspaceId:"synthetic",details:true}));expect(changed).toContain("1 invoice is not included: no currency is stated, or the invoice changed while this page loaded. Reload to check again.</p><p>A complete balance is unavailable.");expect(changed).not.toContain("do not have access");
 });
 it("never subtracts what is owed back on one invoice from what is due on another",async()=>{
  const row=(id:string)=>({id,engagement_id:"synthetic",client_id:"client",due_date:"2026-10-01",updated_at:"2026-09-08T00:00:00Z"});
  mocks.range.mockImplementation(async(start:number)=>({data:start===0?[row("1"),row("2")]:[],error:null}));
  const position={direction:"outgoing",currency:"USD",refunds:"0.00",disputed:"0.00",version:"2026-09-08T00:00:00Z"};
  mocks.read.mockResolvedValue([{...position,id:"1",open:"4832.40",currentlyDue:"4832.40",payments:"0.00",retention:"0.00",warnings:[]},{...position,id:"2",open:"-9548.11",currentlyDue:null,payments:"9999.99",retention:"22.59",warnings:["Synthetic hold note"]}]);
  for(const details of [false,true]){
   const html=renderToStaticMarkup(await ContractCashPosition({workspaceId:"synthetic",details}));
   expect(html).toContain("$4,832.40 open balance</p><p class=\"font-semibold\">$9,548.11 overpaid, to be returned</p>");
   expect(html).not.toMatch(/-\$|4,715.71|no known amount due yet/);
   // Nothing is still held back on an invoice paid beyond its total, so the holds never exceed the open balance.
   if(details){expect(html).toContain("Retention: $0.00. Disputed: $0.00.");expect(agingCells(html)).toEqual(["4,832.40","0.00","0.00","0.00","0.00","0.00"]);}
  }
 });
 it("does not claim a complete balance for inaccessible invoices or failed later pages",async()=>{mocks.range.mockImplementation(async(start:number)=>({data:start===0?[{id:"1",engagement_id:"private"}]:[],error:null}));mocks.read.mockResolvedValue(null);
  // A read that failed is not a refusal, and says nothing about the invoice's currency or settlement.
  const unread=renderToStaticMarkup(await ContractCashPosition({workspaceId:"synthetic",details:true}));expect(unread).toContain("<p>The balance of 1 invoice could not be read. Reload to try again.</p><p>A complete balance is unavailable.</p>");expect(unread).not.toMatch(/do not have access|not included|no currency|open balance/);
  // A refusal says so in one sentence, and is not also counted as unassessed.
  mocks.restricted.mockResolvedValue(true);const refused=renderToStaticMarkup(await ContractCashPosition({workspaceId:"synthetic",details:true}));expect(mocks.restricted).toHaveBeenCalledWith("private");
  expect(refused).toContain("<p>You do not have access to 1 invoice balance.</p>");expect(refused).not.toMatch(/unassessed|not included|could not be read|contract|open balance/);
  mocks.range.mockImplementation(async(start:number)=>({data:start===0?[{id:"1",engagement_id:"private"},{id:"2",engagement_id:"private"}]:[],error:null}));expect(renderToStaticMarkup(await ContractCashPosition({workspaceId:"synthetic",details:true}))).toContain("You do not have access to 2 invoice balances.");
  mocks.range.mockResolvedValue({data:null,error:{message:"Synthetic read failure"}});expect(renderToStaticMarkup(await ContractCashPosition({workspaceId:"synthetic",details:true}))).toContain("No total is asserted");});
 it("explains mixed gaps once, keeping the strip and client brief without implying zero",async()=>{
  const rows=["private","missing"].map(id=>({id,engagement_id:id,client_id:"client"}));
  mocks.range.mockImplementation(async(start:number)=>({data:start===0?rows:[],error:null}));
  mocks.read.mockResolvedValue(null);
  mocks.restricted.mockImplementation(async(id:string)=>id==="private");
  const render=async(details:boolean,clientId?:string)=>renderToStaticMarkup(await ContractCashPosition({workspaceId:"synthetic",details,clientId}));
  const register=await render(true);
  expect(register).toContain("You do not have access to 1 invoice balance.");
  expect(register).toContain("The balance of 1 invoice could not be read.");
  expect(register.match(/complete balance is unavailable/g)).toHaveLength(1);
  for(const html of [await render(false),await render(true,"client")]){
   expect(html).toContain("<p>Balance unavailable. Invoices left out: 1 you cannot open, 1 that could not be read.</p>");
   expect(html).not.toMatch(/Open balances include|0.00/);
  }
 });
 it("flags a balance with unresolved comparisons in the summary and counts them in the register",async()=>{
  const row={id:"1",engagement_id:"synthetic",client_id:"client",due_date:"2026-09-01",updated_at:"2026-09-08T00:00:00Z"};mocks.range.mockImplementation(async(start:number)=>({data:start===0?[row]:[],error:null}));
  const position={id:"1",direction:"outgoing",currency:"USD",open:"40.00",currentlyDue:"40.00",payments:"60.00",refunds:"0.00",retention:"0.00",disputed:"0.00",version:row.updated_at,warnings:["Synthetic paid invoice with an open balance"]};mocks.read.mockResolvedValue([position]);
  const summary=renderToStaticMarkup(await ContractCashPosition({workspaceId:"synthetic"}));
  expect(summary).toContain("$40.00 open balance");expect(summary).toContain("<p>Some invoices need review.</p>");expect(summary).not.toContain("financial comparisons");
  const register=renderToStaticMarkup(await ContractCashPosition({workspaceId:"synthetic",details:true}));
  expect(register).toContain("1 unresolved financial comparison needs review in invoice settlement.");expect(register).not.toContain("Some invoices need review");
  position.warnings=["Synthetic first warning","Synthetic second warning"];expect(renderToStaticMarkup(await ContractCashPosition({workspaceId:"synthetic",details:true}))).toContain("2 unresolved financial comparisons need review in invoice settlement.");
  position.warnings=[];expect(renderToStaticMarkup(await ContractCashPosition({workspaceId:"synthetic"}))).not.toContain("need review");
 });
 // A sent invoice with no engagement once read "1 invoices have unassessed currency or settlement" though it was saved in USD.
 it("says an invoice with no contract is the reason its balance is left out",async()=>{
  const linked={id:"1",engagement_id:"synthetic",client_id:"client",due_date:"2026-09-01",updated_at:"2026-09-08T00:00:00Z"};
  const loose=(id:string)=>({id,engagement_id:null,client_id:"client",due_date:"2026-09-01",updated_at:"2026-09-08T00:00:00Z"});
  mocks.read.mockResolvedValue([{id:"1",direction:"outgoing",currency:"USD",open:"4032.45",currentlyDue:"4032.45",payments:"0.00",refunds:"0.00",retention:"0.00",disputed:"0.00",version:linked.updated_at,warnings:[]}]);
  mocks.range.mockImplementation(async(start:number)=>({data:start===0?[linked,loose("2")]:[],error:null}));
  const one=renderToStaticMarkup(await ContractCashPosition({workspaceId:"synthetic",details:true}));
  expect(one).toContain("$4,032.45 known balance");expect(one).toContain("<p>1 invoice has no contract, so its balance is not included.</p>");expect(one).not.toMatch(/unassessed|no currency is stated|do not have access/);
  mocks.range.mockImplementation(async(start:number)=>({data:start===0?[linked,loose("2"),loose("3")]:[],error:null}));
  expect(renderToStaticMarkup(await ContractCashPosition({workspaceId:"synthetic",details:true}))).toContain("<p>2 invoices have no contract, so their balances are not included.</p>");
  // A linked invoice that could not be counted is a different cause and keeps its own sentence.
  mocks.range.mockImplementation(async(start:number)=>({data:start===0?[linked,{...linked,id:"9"},loose("2")]:[],error:null}));
  const both=renderToStaticMarkup(await ContractCashPosition({workspaceId:"synthetic",details:true}));expect(both).toContain("1 invoice has no contract");expect(both).toContain("1 invoice is not included: no currency is stated");
 });
 it("gives the strip a reason and a count beside an incomplete balance, and none beside a complete one",async()=>{
  const row=(id:string,engagement_id:string|null="synthetic")=>({id,engagement_id,client_id:"client",due_date:"2026-09-01",updated_at:"2026-09-08T00:00:00Z"});
  const position=(id:string,currency:string|null,version="2026-09-08T00:00:00Z")=>({id,direction:"outgoing",currency,open:"10.00",currentlyDue:"10.00",payments:"0.00",refunds:"0.00",retention:"0.00",disputed:"0.00",version,warnings:[]});
  mocks.read.mockResolvedValue([position("1","USD"),position("2",null),position("3","USD","2026-09-08T00:00:01Z")]);
  const strip=async(...rows:ReturnType<typeof row>[])=>{mocks.range.mockImplementation(async(start:number)=>({data:start===0?rows:[],error:null}));return renderToStaticMarkup(await ContractCashPosition({workspaceId:"synthetic"}));};
  expect(await strip(row("1"),row("2"),row("3"),row("4",null),row("5",null))).toContain("<p>Balance incomplete. Invoices left out: 2 with no contract, 1 with no currency stated, 1 that changed just now.</p>");
  expect(await strip(row("1"))).not.toMatch(/incomplete|left out/);
 });
 it("keeps the known balance beside the invoices whose contract could not be read",async()=>{
  const row=(id:string,engagement_id:string)=>({id,engagement_id,client_id:"client",due_date:"2026-09-01",updated_at:"2026-09-08T00:00:00Z"});
  mocks.range.mockImplementation(async(start:number)=>({data:start===0?[row("1","read"),row("2","unread"),row("3","unread")]:[],error:null}));
  mocks.read.mockImplementation(async(id:string)=>id==="unread"?null:[{id:"1",direction:"outgoing",currency:"USD",open:"4032.45",currentlyDue:"4032.45",payments:"0.00",refunds:"0.00",retention:"0.00",disputed:"0.00",version:"2026-09-08T00:00:00Z",warnings:[]}]);
  const html=renderToStaticMarkup(await ContractCashPosition({workspaceId:"synthetic",details:true}));
  expect(html).toContain("$4,032.45 known balance");expect(html).toContain("<p>The balances of 2 invoices could not be read. Reload to try again.</p><p>A complete balance is unavailable.</p>");expect(html).not.toMatch(/not included|do not have access/);
 });
 it("continues through a lower server cap and refuses a later failed page",async()=>{
  const rows=Array.from({length:5},(_,i)=>({id:String(i),engagement_id:"synthetic",client_id:"client",due_date:"2026-09-01",updated_at:"2026-09-08T00:00:00Z"}));
  mocks.range.mockImplementation(async(start:number)=>({data:rows.slice(start,start+2),error:null}));mocks.read.mockResolvedValue(rows.map(r=>({id:r.id,direction:"outgoing",currency:"USD",open:"0.03",currentlyDue:"0.03",payments:"0.00",refunds:"0.00",retention:"0.00",disputed:"0.00",version:r.updated_at,warnings:[]})));
  expect(renderToStaticMarkup(await ContractCashPosition({workspaceId:"synthetic",details:true}))).toContain("0.15");expect(mocks.range.mock.calls).toEqual([[0,199],[2,201],[4,203],[5,204]]);expect(mocks.order).toHaveBeenCalledWith("id");
  mocks.range.mockImplementation(async(start:number)=>start<2?{data:rows.slice(0,2),error:null}:{data:null,error:{message:"Synthetic later failure"}});
  const html=renderToStaticMarkup(await ContractCashPosition({workspaceId:"synthetic",details:true}));expect(html).toContain("No total is asserted");expect(html).not.toContain("0.06");
 });

it("keeps known balances but labels aging incomplete for unassessed hold allocation",async()=>{
 const row={id:"1",engagement_id:"synthetic",client_id:"client",due_date:"2026-09-01",updated_at:"2026-09-08T00:00:00Z"};mocks.range.mockImplementation(async(start:number)=>({data:start===0?[row]:[],error:null}));mocks.read.mockResolvedValue([{id:"1",direction:"outgoing",currency:"USD",open:"5.00",currentlyDue:null,payments:"95.00",refunds:"0.00",retention:"20.00",disputed:"10.00",version:row.updated_at,warnings:["Synthetic hold overlap unassessed"]}]);
 const html=renderToStaticMarkup(await ContractCashPosition({workspaceId:"synthetic",details:true}));expect(html).toContain("$5.00 open balance");expect(html).toContain("Known currently due amounts");expect(html).toContain("1 invoice has no known amount due yet.");expect(html).toContain("Aging is incomplete");
});

 it("keeps unknown-currency invoices separate from one another and known totals",async()=>{
 const rows=["1","2","3"].map(id=>({id,engagement_id:"synthetic",client_id:"client",updated_at:"2026-09-08"}));mocks.range.mockImplementation(async(start:number)=>({data:start===0?rows:[],error:null}));mocks.read.mockResolvedValue(rows.map((r,i)=>({id:r.id,number:"SYNTH-"+r.id,direction:"outgoing",currency:[null,"","USD"][i],open:["100.00","200.00","5.00"][i],currentlyDue:"5.00",payments:"1.00",credits:"2.00",refunds:"0.50",retention:"3.00",disputed:"4.00",version:r.updated_at,warnings:[]})));
 const html=renderToStaticMarkup(await ContractCashPosition({workspaceId:"synthetic",details:true}));expect(html).toContain("$5.00 known balance");expect(html.match(/class="text-2xl font-semibold"/g)).toHaveLength(1);expect(html).toContain("SYNTH-1: no currency stated");expect(html).toContain("SYNTH-2: no currency stated");expect(html).toContain("Documented open amount 100.00");expect(html).toContain("Documented open amount 200.00");expect(html).not.toContain("300.00");expect(html).toContain("2 invoices are not included: no currency is stated");expect(html).not.toContain("unassessed");
 });


 async function ageOneInvoice(dueOn:string|null,zone:string|null,now:string){
  vi.setSystemTime(new Date(now));mocks.calendarRow=zone?{time_zone:zone,home_country_code:null}:null;
  const row={id:"1",engagement_id:"synthetic",client_id:"client",due_date:dueOn,updated_at:"2026-10-01T00:00:00Z"};mocks.range.mockImplementation(async(start:number)=>({data:start===0?[row]:[],error:null}));
  mocks.read.mockResolvedValue([{id:"1",direction:"outgoing",currency:"USD",open:"20.00",currentlyDue:"20.00",payments:"0.00",refunds:"0.00",retention:"0.00",disputed:"0.00",version:row.updated_at,warnings:[]}]);
  return renderToStaticMarkup(await ContractCashPosition({workspaceId:"synthetic",details:true}));
 }
 it("counts days past due on the workspace calendar, not the UTC day",async()=>{
  // 01:00 UTC Oct 15 is 6 p.m. Oct 14 in Los Angeles and 3 p.m. Oct 14 in Honolulu: an invoice due Oct 14 is not yet past due.
  for(const zone of ["America/Los_Angeles","Pacific/Honolulu"]){const html=await ageOneInvoice("2026-10-14",zone,"2026-10-15T01:00:00Z");expect(agingCells(html)).toEqual(["20.00","0.00","0.00","0.00","0.00","0.00"]);expect(html).toContain("as of 2026-10-14");}
  // With no zone it is past due only once October 14 has ended everywhere, at noon UTC.
  expect(agingCells(await ageOneInvoice("2026-10-14",null,"2026-10-15T11:59:59Z"))).toEqual(["20.00","0.00","0.00","0.00","0.00","0.00"]);
  expect(agingCells(await ageOneInvoice("2026-10-14",null,"2026-10-15T12:00:00Z"))).toEqual(["0.00","20.00","0.00","0.00","0.00","0.00"]);
  // 20:00 UTC Oct 14 is 5 a.m. Oct 15 in Tokyo: one day past due there, not yet in UTC.
  const tokyo=await ageOneInvoice("2026-10-14","Asia/Tokyo","2026-10-14T20:00:00Z");expect(agingCells(tokyo)).toEqual(["0.00","20.00","0.00","0.00","0.00","0.00"]);expect(tokyo).toContain("as of 2026-10-15");
 });
 it("wraps the overdue amounts to the page instead of running six columns off a phone",async()=>{
  const html=await ageOneInvoice("2026-10-14","America/Los_Angeles","2026-10-15T01:00:00Z");
  expect(html).not.toContain("<table");
  expect(html).toMatch(/<p>USD currently due amounts by days after due date, as of 2026-10-14<\/p><dl class="grid grid-cols-\[repeat\(auto-fit,/);
  expect([...html.matchAll(/<dt[^>]*>([^<]*)<\/dt>/g)].map(m=>m[1])).toEqual(["Not yet due","1–30 days","31–60 days","61–90 days","Over 90 days","Due date missing"]);
 });
 it("puts an undated invoice in its own column and moves an old one at Pacific midnight",async()=>{
  expect(agingCells(await ageOneInvoice(null,"America/Los_Angeles","2026-10-15T01:00:00Z"))).toEqual(["0.00","0.00","0.00","0.00","0.00","20.00"]);
  // Due October 1. November 30 is day 60 and December 1 is day 61, with the clock change between.
  expect(agingCells(await ageOneInvoice("2026-10-01","America/Los_Angeles","2026-12-01T07:59:00Z"))).toEqual(["0.00","0.00","20.00","0.00","0.00","0.00"]);
  expect(agingCells(await ageOneInvoice("2026-10-01","America/Los_Angeles","2026-12-01T08:00:00Z"))).toEqual(["0.00","0.00","0.00","20.00","0.00","0.00"]);
 });
 it("keeps the day across the autumn daylight saving change",async()=>{
  // 07:30 UTC Nov 2 is 11:30 p.m. PST Nov 1, the 25-hour day. An invoice due Nov 1 is not yet past due.
  expect(agingCells(await ageOneInvoice("2026-11-01","America/Los_Angeles","2026-11-02T07:30:00Z"))).toEqual(["20.00","0.00","0.00","0.00","0.00","0.00"]);
  expect(mocks.calendarSelect).toHaveBeenCalledWith("time_zone, home_country_code");expect(mocks.calendarEq).toHaveBeenCalledWith("id","synthetic");
 });
});
