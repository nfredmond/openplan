import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReimbursementLane } from "@/app/(app)/invoicing/_components/reimbursement-lane";

const sources=vi.hoisted(()=>({rows:[] as Array<Record<string,unknown>>,awards:[] as Array<Record<string,unknown>>,calendarRow:{} as Record<string,unknown>|null,calendarError:null as {message:string}|null,composerCalendars:[] as unknown[],selects:[] as Array<{table:string;columns:string}>}));
type ReadResult={data:Array<Record<string,unknown>>;error:null;count:number};
type ReadQuery={select:(columns:string)=>ReadQuery;eq:()=>ReadQuery;in:()=>ReadQuery;order:()=>Promise<ReadResult>;maybeSingle:()=>Promise<{data:Record<string,unknown>|null;error:{message:string}|null}>;then:Promise<ReadResult>["then"]};
vi.mock("server-only",()=>({}));
vi.mock("next/navigation",()=>({useRouter:()=>({refresh:vi.fn()})}));
vi.mock("@/components/invoicing/invoice-record-composer",()=>({InvoiceRecordComposer:(props:{workspaceCalendar:unknown})=>{sources.composerCalendars.push(props.workspaceCalendar);return null;}}));
vi.mock("@/components/invoicing/invoice-funding-award-linker",()=>({InvoiceFundingAwardLinker:()=>null}));
vi.mock("@/components/invoicing/invoice-triage-link-copy",()=>({InvoiceTriageLinkCopy:()=>null}));
vi.mock("@/components/operations/workspace-runtime-cue",()=>({WorkspaceRuntimeCue:()=>null}));
vi.mock("@/lib/operations/workspace-summary",()=>({loadWorkspaceOperationsSummaryForWorkspace:async()=>({nextCommand:null})}));
vi.mock("@/lib/supabase/server",()=>({createClient:async()=>({from:(table:string)=>{
  const data=table==="billing_invoice_records" ? sources.rows : table==="funding_awards" ? sources.awards : table==="projects" ? [{id:"p1",name:"Synthetic project",status:"active",delivery_phase:null}] : [];
  const result:ReadResult={data,error:null,count:data.length}; const completed=Promise.resolve(result);
  const query:ReadQuery={select:(columns:string)=>{sources.selects.push({table,columns});return query;},eq:()=>query,in:()=>query,order:()=>completed,maybeSingle:async()=>({data:table==="workspaces"?sources.calendarRow:null,error:table==="workspaces"?sources.calendarError:null}),then:completed.then.bind(completed)};
  return query;
}})}));

function invoice(overrides:Record<string,unknown>={}) {
  return {id:"i1",project_id:"p1",funding_award_id:"a1",invoice_number:"Synthetic invoice",consultant_name:null,billing_basis:"lump_sum",status:"paid",invoice_date:null,due_date:null,amount:"100.01",retention_amount:"0.00",retention_percent:"0",net_amount:"100.01",award_handoff_revision_id:"r1",handoff_applicable_revision_id:"r2",currency_code:"EUR",supporting_docs_status:"complete",submitted_to:null,caltrans_posture:"lapm_conformed",notes:null,created_at:null,funding_awards:{id:"a1",title:"Synthetic award"},...overrides};
}
async function row(overrides:Record<string,unknown>={}) {
  sources.rows=[invoice(overrides)];
  render(await ReimbursementLane({workspaceId:"w1",canWriteInvoices:false,resolvedParams:{focusInvoiceId:"i1"}}));
  const node=document.getElementById("invoice-record-i1");expect(node).not.toBeNull();
  return within(node!);
}
afterEach(()=>{cleanup();vi.useRealTimers();});
beforeEach(()=>{sources.calendarRow={};sources.calendarError=null;sources.composerCalendars=[];sources.rows=[];sources.selects=[];sources.awards=[{id:"a1",project_id:"p1",title:"Synthetic award",current_handoff_revision_id:"r2",latest_handoff_revision_id:"r2",currency_code:"EUR"}];});

describe("actual reimbursement register row, prepared and unrun",()=>{
  it.each([
    ["America/Los_Angeles", "2026-12-14", "workspace_setting"],
    ["Asia/Tokyo", "2026-12-15", "workspace_setting"],
    [null, "2026-12-15", "utc_fallback"],
  ])("passes workspace calendar %s to payment and composer",async(timeZone,day,source)=>{
    vi.useFakeTimers({toFake:["Date"]});vi.setSystemTime(new Date("2026-12-15T06:36:00Z"));
    sources.calendarRow={time_zone:timeZone,home_country_code:"US"};
    sources.rows=[invoice({status:"approved_for_payment"})];
    render(await ReimbursementLane({workspaceId:"w1",canWriteInvoices:true,resolvedParams:{focusInvoiceId:"i1"}}));
    const item=within(document.getElementById("invoice-record-i1")!);
    fireEvent.click(item.getByRole("button",{name:"Mark paid"}));
    const date=await item.findByLabelText("Payment date");
    expect(date).toHaveValue(day);expect(date).toHaveAttribute("max",day);
    expect(sources.composerCalendars).toEqual([{timeZone:timeZone??"UTC",source}]);
    expect(sources.selects).toContainEqual({table:"workspaces",columns:"time_zone, home_country_code"});
  });
  it.each(["error","missing","invalid"])("blocks payment for an unavailable %s calendar",async(kind)=>{
    sources.calendarRow=kind==="missing"?null:kind==="invalid"?{time_zone:"Invalid/Unknown",home_country_code:"US"}:{};
    sources.calendarError=kind==="error"?{message:"Private calendar failure"}:null;
    sources.rows=[invoice({status:"approved_for_payment"})];
    render(await ReimbursementLane({workspaceId:"w1",canWriteInvoices:true,resolvedParams:{focusInvoiceId:"i1"}}));
    const item=within(document.getElementById("invoice-record-i1")!);
    expect(item.getByRole("button",{name:"Mark paid"})).toBeDisabled();
    expect(item.queryByText("Private calendar failure")).toBeNull();
    expect(sources.composerCalendars).toEqual([null]);
  });
  it.each(["paid", "rejected"])("separates %s invoice status from pending supporting documents", async (status) => {
    const item = await row({ status, supporting_docs_status: "pending" });
    expect(item.getByText(status === "paid" ? "Paid" : "Rejected", { exact: true })).toBeInTheDocument();
    expect(item.getByText("Supporting documents: pending", { exact: true })).toBeInTheDocument();
    expect(item.queryByText("Pending", { exact: true })).toBeNull();
    const reads = sources.selects.filter((read) => read.table === "billing_invoice_records");
    expect(reads).toHaveLength(1);
    for (const field of ["status", "supporting_docs_status", "billing_basis"]) {
      expect(reads[0].columns.split(",").map((column) => column.trim())).toContain(field);
    }
  });
  it.each(["partial", "incomplete", "complete", "accepted", "missing"])("preserves the %s supporting-document status", async (status) => {
    const item = await row({ supporting_docs_status: status });
    expect(item.getByText(`Supporting documents: ${status}`, { exact: true })).toBeInTheDocument();
    expect(item.queryByText("Supporting documents: pending", { exact: true })).toBeNull();
  });
  it.each([null, undefined, ""])("shows unavailable for an unread supporting-document status %s", async (status) => {
    const item = await row({ supporting_docs_status: status });
    expect(item.getByText("Supporting documents: unavailable", { exact: true })).toBeInTheDocument();
    expect(item.queryByText("Supporting documents: pending", { exact: true })).toBeNull();
    expect(item.queryByText("Supporting documents: missing", { exact: true })).toBeNull();
  });
  it.each([
    ["lump_sum", "Lump sum"], ["time_and_materials", "Time and materials"], ["cost_plus_fixed_fee", "Cost plus fixed fee"],
  ])("uses sentence case for billing basis %s", async (basis, label) => {
    const item = await row({ billing_basis: basis });
    expect(item.getByText(label, { exact: true })).toBeInTheDocument();
    expect(item.getByText("Paid", { exact: true })).toBeInTheDocument();
  });
  it("renders original EUR cents and retained applicability inside the individual row",async()=>{
    const item=await row();
    expect(item.getByText(/Net EUR\s*100\.01/)).toBeInTheDocument();
    expect(item.getByText(/Gross EUR\s*100\.01.*Retention EUR\s*0\.00/)).toBeInTheDocument();
    expect(item.getByText(/Original terms r1. Currency EUR/)).toBeInTheDocument();
    expect(item.getByText(/Applicable to current terms r2 by explicit retained reconciliation/)).toBeInTheDocument();
    expect(item.queryByText(/\$100\.01/)).toBeNull();
    const projection=sources.selects.find((read)=>read.table==="billing_invoice_records")!.columns;
    for(const field of ["amount","retention_amount","net_amount","currency_code","award_handoff_revision_id","handoff_applicable_revision_id"])expect(projection.split(",").map((part)=>part.trim())).toContain(field);
    expect(item.getByText("Synthetic invoice")).toBeInTheDocument();
  });
  it("retains explicit USD zero without treating it as missing",async()=>{
    sources.awards[0].currency_code="USD";
    const item=await row({amount:0,net_amount:"0.00",currency_code:"USD"});
    expect(item.getByText(/Net USD\s*0\.00/)).toBeInTheDocument();
    expect(item.getByText(/Gross USD\s*0\.00.*Retention USD\s*0\.00/)).toBeInTheDocument();
  });
  it("renders positive USD cents at the managed row",async()=>{
    sources.awards[0].currency_code="USD";
    const item=await row({currency_code:"USD"});
    expect(item.getByText(/Net USD\s*100\.01/)).toBeInTheDocument();
    expect(item.getByText(/Gross USD\s*100\.01/)).toBeInTheDocument();
  });
  it.each([{currency_code:null},{award_handoff_revision_id:null}])("refuses an affirmative currency amount when its binding is unavailable: %j",async(overrides)=>{
    const item=await row(overrides);
    expect(item.getByText("Net Unassessed")).toBeInTheDocument();
    expect(item.getByText(/Amounts unassessed: retained terms version and currency/)).toBeInTheDocument();
    expect(item.queryByText(/\$100\.01|Net EUR/)).toBeNull();
  });
  it("keeps absent money separate from a recorded zero and leaves old-version applicability unassessed",async()=>{
    const item=await row({net_amount:null,amount:undefined,retention_amount:"0.00",handoff_applicable_revision_id:null});
    expect(item.getByText("Net Unassessed")).toBeInTheDocument();
    expect(item.getByText(/Gross Unassessed.*Retention EUR\s*0\.00/)).toBeInTheDocument();
    expect(item.getByText(/Current applicability unassessed/)).toBeInTheDocument();
  });
  it("offers the status control on a row bound to award conditions (KI-2026-11-16-141)",async()=>{
    sources.rows=[invoice({status:"submitted"})];
    render(await ReimbursementLane({workspaceId:"w1",canWriteInvoices:true,resolvedParams:{focusInvoiceId:"i1"}}));
    const item=within(document.getElementById("invoice-record-i1")!);
    expect(item.getByRole("button",{name:"Mark approved for payment"})).toBeInTheDocument();
    expect(item.getByRole("button",{name:"Mark rejected"})).toBeInTheDocument();
  });
  it("leaves ordinary unmanaged USD rows available",async()=>{
    sources.awards=[{id:"a1",project_id:"p1",title:"Synthetic legacy award",current_handoff_revision_id:null,latest_handoff_revision_id:null,currency_code:null}];
    const item=await row({award_handoff_revision_id:null,handoff_applicable_revision_id:null,currency_code:null});
    expect(item.getByText("$100.01")).toBeInTheDocument();
    expect(item.queryByText(/Original terms/)).toBeNull();
  });
});
