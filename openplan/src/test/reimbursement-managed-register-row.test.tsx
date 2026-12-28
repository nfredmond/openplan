import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReimbursementLane } from "@/app/(app)/invoicing/_components/reimbursement-lane";

const caller = vi.hoisted(() => ({
  composer: vi.fn(), linker: vi.fn(), projection: vi.fn(),
  awardRead: "complete" as "complete" | "capped" | "failed" | "uncounted" | "pending",
}));
const sources=vi.hoisted(()=>({rows:[] as Array<Record<string,unknown>>,awards:[] as Array<Record<string,unknown>>,calendarRow:{} as Record<string,unknown>|null,calendarError:null as {message:string}|null,composerCalendars:[] as unknown[],selects:[] as Array<{table:string;columns:string}>}));
type ReadResult={data:Array<Record<string,unknown>>;error:{message:string}|null;count:number|null};
type ReadQuery={select:(columns:string,options?:unknown)=>ReadQuery;eq:()=>ReadQuery;in:()=>ReadQuery;order:()=>Promise<ReadResult>;maybeSingle:()=>Promise<{data:Record<string,unknown>|null;error:{message:string}|null}>;then:Promise<ReadResult>["then"]};
vi.mock("server-only",()=>({}));
vi.mock("next/navigation",()=>({useRouter:()=>({refresh:vi.fn()})}));
vi.mock("@/components/invoicing/invoice-record-composer",()=>({InvoiceRecordComposer:(props:{workspaceCalendar:unknown})=>{caller.composer(props);sources.composerCalendars.push(props.workspaceCalendar);return null;}}));
vi.mock("@/components/invoicing/invoice-funding-award-linker",()=>({InvoiceFundingAwardLinker:(props: unknown)=>{caller.linker(props);return null;}}));
vi.mock("@/components/invoicing/invoice-triage-link-copy",()=>({InvoiceTriageLinkCopy:()=>null}));
vi.mock("@/components/operations/workspace-runtime-cue",()=>({WorkspaceRuntimeCue:()=>null}));
vi.mock("@/lib/operations/workspace-summary",()=>({loadWorkspaceOperationsSummaryForWorkspace:async()=>({nextCommand:null})}));
vi.mock("@/lib/supabase/server",()=>({createClient:async()=>({from:(table:string)=>{
  const data=table==="billing_invoice_records" ? sources.rows : table==="funding_awards" ? sources.awards : table==="projects" ? [{id:"p1",name:"Synthetic project",status:"active",delivery_phase:null}] : [];
  const result:ReadResult={data,error:null,count:data.length};
  if (table === "funding_awards") {
    if (caller.awardRead === "capped") result.count = data.length + 1;
    if (caller.awardRead === "uncounted") result.count = null;
    if (caller.awardRead === "failed") result.error = { message: "Award read unavailable" };
    if (caller.awardRead === "pending") result.error = { message: "column funding_awards.closure_basis does not exist" };
  }
  const completed=Promise.resolve(result);
  const query:ReadQuery={select:(columns:string,options?:unknown)=>{caller.projection(table,columns,options);sources.selects.push({table,columns});return query;},eq:()=>query,in:()=>query,order:()=>completed,maybeSingle:async()=>({data:table==="workspaces"?sources.calendarRow:null,error:table==="workspaces"?sources.calendarError:null}),then:completed.then.bind(completed)};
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
beforeEach(()=>{vi.clearAllMocks();caller.awardRead="complete";sources.calendarRow={};sources.calendarError=null;sources.composerCalendars=[];sources.rows=[];sources.selects=[];sources.awards=[{id:"a1",project_id:"p1",title:"Synthetic award",current_handoff_revision_id:"r2",latest_handoff_revision_id:"r2",currency_code:"EUR"}];});

describe("reviewing award suggestions in the reimbursement register", () => {
  const draft = {
    funding_award_id: null, funding_awards: null, status: "draft",
    currency_code: null, award_handoff_revision_id: null, handoff_applicable_revision_id: null,
  };
  const award = {
    id: "a1", project_id: "p1", title: "Synthetic assistance", spending_status: "active", closure_basis: null,
    current_handoff_revision_id: null, latest_handoff_revision_id: null, currency_code: null,
  };

  it.each(["active", "not_started", "delayed"])("shows a review suggestion for one %s award without claiming a saved link", async (status) => {
    sources.awards = [{ ...award, spending_status: status, latest_handoff_revision_id: "pending" }];
    const item = await row(draft);
    expect(caller.projection).toHaveBeenCalledWith("funding_awards",
      "id, project_id, title, spending_status, closure_basis, current_handoff_revision_id, latest_handoff_revision_id, currency_code, obligated_on", { count: "exact" });
    expect(caller.projection).toHaveBeenCalledWith("billing_invoice_records", expect.stringContaining("id, project_id, funding_award_id, invoice_number"), { count: "exact" });
    const options = [{ id: "a1", projectId: "p1", title: "Synthetic assistance", managed: true, spendingStatus: status, closureBasis: null }];
    expect(caller.linker).toHaveBeenCalledWith(expect.objectContaining({ exactMatchFundingAwardId: "a1", currentFundingAwardId: null, fundingAwards: options }));
    expect(caller.composer).toHaveBeenCalledWith(expect.objectContaining({ fundingAwards: options }));
    expect(item.getByText("Possible award link")).toBeInTheDocument();
    expect(item.getByText("Review the suggested award")).toBeInTheDocument();
    expect(document.body).toHaveTextContent("Review a possible award link");
    expect(document.body).toHaveTextContent("This invoice has no saved award link.");
    expect(document.body).not.toHaveTextContent(/only eligible|only safe|exact relink|exact match ready|link saved for/i);
  });

  it.each(["failed", "capped", "uncounted", "pending"] as const)("withholds award choices on a %s award read without losing invoice records", async (kind) => {
    sources.awards = [award];
    caller.awardRead = kind;
    sources.rows = [invoice(draft)];
    render(await ReimbursementLane({ workspaceId: "w1", canWriteInvoices: true, resolvedParams: { focusInvoiceId: "i1" } }));
    expect(document.getElementById("invoice-record-i1")).toHaveTextContent("Synthetic invoice");
    expect(document.body).toHaveTextContent("The full award list is unavailable.");
    expect(document.body).not.toHaveTextContent(/possible award link|suggested award|eligible award/i);
    expect(caller.composer).not.toHaveBeenCalled();
    expect(caller.linker).toHaveBeenCalledWith(expect.objectContaining({ exactMatchFundingAwardId: null, fundingAwards: [], canWrite: false }));
  });

  it.each([["fully_spent", "reconciled_with_balance"], ["fully_spent", "recorded_on_import"], ["unknown", null], [null, null]])(
    "does not suggest a %s award with basis %s or drop its history", async (status, basis) => {
      sources.awards = [{ ...award, spending_status: status, closure_basis: basis }];
      await row(draft);
      expect(document.body).not.toHaveTextContent(/possible award link|suggested award|eligible award/i);
      expect(caller.linker).toHaveBeenCalledWith(expect.objectContaining({
        exactMatchFundingAwardId: null,
        fundingAwards: [expect.objectContaining({ spendingStatus: status, closureBasis: basis, managed: false })],
      }));
    }
  );

  it("counts a second closed award and keeps an ambiguous request unlinked", async () => {
    sources.awards = [award, { ...award, id: "a2", spending_status: "fully_spent", current_handoff_revision_id: "retained" }];
    await row(draft);
    expect(document.body).not.toHaveTextContent(/possible award link|suggested award|eligible award/i);
    expect(caller.linker).toHaveBeenCalledWith(expect.objectContaining({ exactMatchFundingAwardId: null, fundingAwards: [
      expect.objectContaining({ managed: false }), expect.objectContaining({ managed: true }),
    ] }));
  });

  it("counts all four suggestions while showing only three follow-ups", async () => {
    sources.awards = [1,2,3,4].map((n) => ({ ...award, id: "a" + n, project_id: "p" + n }));
    sources.rows = [1,2,3,4].map((n) => invoice({ ...draft, id: "i" + n, project_id: "p" + n, invoice_number: "SYN-" + n }));
    render(await ReimbursementLane({ workspaceId: "w1", canWriteInvoices: true, resolvedParams: {} }));
    expect(document.body).toHaveTextContent("4 requests with a possible award link. Review each before saving.");
    expect(within(document.body).getAllByText(/Review a possible award link/)).toHaveLength(3);
    expect(within(document.body).getAllByText("Review the suggested award")).toHaveLength(4);
    expect(document.body).toHaveTextContent("Project name unavailable");
    expect(document.body).not.toHaveTextContent(/in the queue below|Project p2/);
  });
});

describe("actual reimbursement register row",()=>{
  const californiaCounty = {
    home_geography_source: "tigerweb", home_geography_kind: "county", home_geography_ref: "06057",
    home_country_code: "US", home_subdivision_code: "CA",
  };
  function expectCaliforniaGuidance() {
    expect(caller.projection).toHaveBeenCalledWith("workspaces",
      "home_geography_source, home_geography_kind, home_geography_ref, home_country_code, home_subdivision_code", undefined);
    expect(caller.composer).toHaveBeenCalledWith(expect.objectContaining({
      reimbursementProfile: expect.objectContaining({ profileId: "us_ca_lapm_reimbursement_v1" }),
    }));
  }

  it("describes supporting document status and separately prepared funder forms", async () => {
    await row();
    const view = within(document.body);
    expect(view.getByText("Supporting documents: complete")).toBeInTheDocument();
    expect(view.getByText("Staff prepare any required funder forms, exhibits and certified pay applications separately.")).toBeInTheDocument();
    expect(view.queryByText(/whether the backup documents are attached/)).toBeNull();
  });
  it("explains the recorded deferred-forms process instead of its internal label", async () => {
    const item = await row({ reimbursement_profile_id: "us_ca_lapm_reimbursement_v1", reimbursement_posture: "deferred_exact_forms" });
    expect(item.getByText("Recorded reimbursement process: The reimbursement record is tracked now; the exact LAPM exhibit and form ids are attached later.")).toBeInTheDocument();
    expect(item.queryByText(/Reimbursement posture:|Exact forms deferred/)).toBeNull();
    const projection = sources.selects.find((read) => read.table === "billing_invoice_records")!.columns.split(",").map((part) => part.trim());
    for (const field of ["notes", "reimbursement_profile_id", "reimbursement_posture", "caltrans_posture"]) expect(projection).toContain(field);
  });
  it("uses the saved record process even when workspace guidance differs", async () => {
    sources.calendarRow = californiaCounty;
    const item = await row({ reimbursement_profile_id: "us_federal_generic_reimbursement_v1", reimbursement_posture: "final_only", caltrans_posture: "deferred_exact_forms" });
    expect(item.getByText("Recorded reimbursement process: One reimbursement invoice at project completion. Honest for small awards, but the agency carries every cost until closeout. Name that cash-flow risk before choosing this posture.")).toBeInTheDocument();
    expect(item.queryByText(/exact LAPM exhibit/)).toBeNull();
    expectCaliforniaGuidance();
  });
  it.each([
    { reimbursement_profile_id: "retired_process_v1", reimbursement_posture: "deferred_exact_forms", label: "Deferred exact forms" },
    { reimbursement_profile_id: null, reimbursement_posture: null, caltrans_posture: "deferred_exact_forms", label: "Deferred exact forms" },
    { reimbursement_profile_id: "us_ca_lapm_reimbursement_v1", reimbursement_posture: "legacy_process", label: "Legacy process" },
  ])("keeps unavailable process details distinct without borrowing another process: %j", async ({ label, ...saved }) => {
    sources.calendarRow = californiaCounty;
    const item = await row(saved);
    expect(item.getByText(`Recorded reimbursement process: ${label}. Process details are unavailable for this record.`)).toBeInTheDocument();
    expect(item.queryByText(/exact LAPM exhibit/)).toBeNull();
    expectCaliforniaGuidance();
  });
  it.each([null, undefined, ""])("keeps an unrecorded reimbursement process unknown: %s", async (posture) => {
    const item = await row({ reimbursement_profile_id: "us_ca_lapm_reimbursement_v1", reimbursement_posture: posture, caltrans_posture: null });
    expect(item.getByText("Reimbursement process not recorded.")).toBeInTheDocument();
    expect(item.queryByText(/Recorded reimbursement process:/)).toBeNull();
  });
  it.each(["us_ca_lapm_reimbursement_v1", "retired_process_v1"])("preserves staff notes ahead of the process explanation for %s", async (profileId) => {
    const notes = "Staff checked the claim against the executed agreement. Retain the signed worksheet.";
    const item = await row({ notes, reimbursement_profile_id: profileId, reimbursement_posture: "deferred_exact_forms" });
    expect(item.getByText(notes, { exact: true })).toBeInTheDocument();
    expect(item.queryByText(/Recorded reimbursement process:/)).toBeNull();
  });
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
  it("lets a writer correct a draft and update its documents from the row, with the version it read", async () => {
    sources.rows = [invoice({ status: "draft", updated_at: "2026-12-20T18:00:00+00:00", period_start: "2026-10-01", period_end: null })];
    render(await ReimbursementLane({ workspaceId: "w1", canWriteInvoices: true, resolvedParams: {} }));
    const item = within(document.getElementById("invoice-record-i1")!);
    expect(item.getByText("Period 2026-10-01 to end not recorded")).toBeInTheDocument();
    expect(item.getByRole("button", { name: "Update document status" })).toBeInTheDocument();
    fireEvent.click(item.getByRole("button", { name: "Edit Synthetic invoice" }));
    expect(item.getByLabelText("Gross amount")).toHaveValue("100.01");
    expect(item.getByLabelText("Period start")).toHaveValue("2026-10-01");
    const columns = sources.selects.find((read) => read.table === "billing_invoice_records")!.columns.split(",").map((part) => part.trim());
    for (const field of ["updated_at", "period_start", "period_end", "retention_percent", "consultant_name"]) expect(columns).toContain(field);
  });
  describe("costs before the award's obligated date", () => {
    const flag = /before the award was obligated on 2026-03-01/;
    const january = { status: "submitted", period_start: "2026-01-01", period_end: "2026-01-31", invoice_date: "2026-04-05" };
    const obligate = (on: string | null) => { sources.awards = [{ ...sources.awards[0], obligated_on: on }]; };

    it("names both dates on a request logged before the obligated date was entered", async () => {
      obligate("2026-03-01");
      const item = await row(january);
      expect(item.getByText(
        "This request's period starts 2026-01-01, before the award was obligated on 2026-03-01. Costs before that date are generally not reimbursable unless the agreement allows them."
      )).toBeInTheDocument();
      expect(item.getByText("Period 2026-01-01 to 2026-01-31")).toBeInTheDocument();
      expect(document.body).not.toHaveTextContent(/ineligible/i);
    });
    it("falls back to the invoice date when no period was recorded", async () => {
      obligate("2026-03-01");
      const item = await row({ status: "draft", period_start: null, invoice_date: "2026-02-28" });
      expect(item.getByText(/^This request is dated 2026-02-28, before the award was obligated on 2026-03-01\./)).toBeInTheDocument();
    });
    it.each([
      ["starts on the obligated date", "2026-03-01", { ...january, period_start: "2026-03-01", period_end: "2026-03-31" }],
      ["was rejected", "2026-03-01", { ...january, status: "rejected" }],
      ["is on an award with no obligated date", null, january],
      ["has no award", "2026-03-01", { ...january, funding_award_id: null, funding_awards: null }],
    ])("does not flag a request that %s", async (_why, on, request) => {
      obligate(on);
      const item = await row(request);
      expect(item.queryByText(flag)).toBeNull();
      expect(document.body).not.toHaveTextContent(flag);
    });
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
