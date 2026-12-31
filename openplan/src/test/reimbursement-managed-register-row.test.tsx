import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CURRENT_TERMS_SELECT } from "@/lib/grants/award-handoff";
import { ID_FILTER_BATCH_SIZE } from "@/lib/supabase/paged-read";
import { ReimbursementLane } from "@/app/(app)/invoicing/_components/reimbursement-lane";
import * as availability from "@/lib/invoicing/receipt-entry";
import { deposit } from "./helpers/request-receipt-rows";

const caller = vi.hoisted(() => ({
  refresh: vi.fn(), composer: vi.fn(), linker: vi.fn(), projection: vi.fn(),
  awardRead: "complete" as "complete" | "capped" | "failed" | "uncounted" | "pending",
}));
const sources=vi.hoisted(()=>({rows:[] as Array<Record<string,unknown>>,awards:[] as Array<Record<string,unknown>>,calendarRow:{} as Record<string,unknown>|null,calendarError:null as {message:string}|null,composerCalendars:[] as unknown[],selects:[] as Array<{table:string;columns:string}>,evidence:{} as Record<string,Array<Record<string,unknown>>>,cutOff:null as string|null}));
type ReadResult={data:Array<Record<string,unknown>>;error:{message:string}|null;count:number|null};
type ReadQuery={select:(columns:string,options?:unknown)=>ReadQuery;eq:()=>ReadQuery;in:(column:string,values:string[])=>ReadQuery;order:()=>ReadQuery;range:(from:number,to:number)=>Promise<ReadResult>;maybeSingle:()=>Promise<{data:Record<string,unknown>|null;error:{message:string}|null}>;then:Promise<ReadResult>["then"]};
vi.mock("server-only",()=>({}));
vi.mock("next/navigation",()=>({useRouter:()=>({refresh:caller.refresh})}));
vi.mock("@/components/invoicing/invoice-record-composer",()=>({InvoiceRecordComposer:(props:{workspaceCalendar:unknown})=>{caller.composer(props);sources.composerCalendars.push(props.workspaceCalendar);return null;}}));
vi.mock("@/components/invoicing/invoice-funding-award-linker",()=>({InvoiceFundingAwardLinker:(props: unknown)=>{caller.linker(props);return null;}}));
vi.mock("@/components/invoicing/invoice-triage-link-copy",()=>({InvoiceTriageLinkCopy:()=>null}));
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
  let keep=(_row:Record<string,unknown>)=>true;
  // Pages like the server: only the columns asked for, in id order, at most 1,000 rows, and an error after a cut-off.
  const range=async(from:number,to:number):Promise<ReadResult>=>{
    if(sources.cutOff===table&&from>0)return {data:[],error:{message:"statement timeout"},count:null};
    const columns=sources.selects.findLast((read)=>read.table===table)!.columns.replace(/\(.*?\)/g,"").split(",").map((column)=>column.trim());
    const rows=(sources.evidence[table]??[]).filter(keep).slice(from,Math.min(to+1,from+1000));
    return {data:rows.map((row)=>Object.fromEntries(columns.map((column)=>[column,row[column]??null]))),error:null,count:null};
  };
  const query:ReadQuery={select:(columns:string,options?:unknown)=>{caller.projection(table,columns,options);sources.selects.push({table,columns});return query;},eq:()=>query,in:(column:string,values:string[])=>{if(values.length>ID_FILTER_BATCH_SIZE)throw new Error("Too many ids in one filter");keep=(row)=>values.includes(row[column] as string);return query;},order:()=>query,range,maybeSingle:async()=>({data:table==="workspaces"?sources.calendarRow:null,error:table==="workspaces"?sources.calendarError:null}),then:completed.then.bind(completed)};
  return query;
}})}));

function invoice(overrides:Record<string,unknown>={}) {
  return {request_receipts:[],id:"i1",project_id:"p1",funding_award_id:"a1",invoice_number:"Synthetic invoice",consultant_name:null,billing_basis:"lump_sum",status:"paid",invoice_date:null,due_date:null,amount:"100.01",retention_amount:"0.00",retention_percent:"0",net_amount:"100.01",award_handoff_revision_id:"r1",handoff_applicable_revision_id:"r2",currency_code:"EUR",supporting_docs_status:"complete",submitted_to:null,caltrans_posture:"lapm_conformed",notes:null,created_at:null,funding_awards:{id:"a1",title:"Synthetic award"},...overrides};
}
async function row(overrides:Record<string,unknown>={}) {
  sources.rows=[invoice(overrides)];
  render(await ReimbursementLane({workspaceId:"w1",canWriteInvoices:false,resolvedParams:{focusInvoiceId:"i1"}}));
  const node=document.getElementById("invoice-record-i1");expect(node).not.toBeNull();
  return within(node!);
}
afterEach(()=>{cleanup();vi.useRealTimers();vi.restoreAllMocks();});
beforeEach(()=>{vi.clearAllMocks();caller.awardRead="complete";sources.calendarRow={};sources.calendarError=null;sources.composerCalendars=[];sources.rows=[];sources.selects=[];sources.evidence={};sources.cutOff=null;sources.awards=[{id:"a1",project_id:"p1",title:"Synthetic award",current_handoff_revision_id:"r2",latest_handoff_revision_id:"r2",currency_code:"EUR"}];});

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
      `id, project_id, title, spending_status, closure_basis, current_handoff_revision_id, latest_handoff_revision_id, currency_code, obligated_on, ${CURRENT_TERMS_SELECT}`, { count: "exact" });
    expect(caller.projection).toHaveBeenCalledWith("billing_invoice_records", expect.stringContaining("id, project_id, funding_award_id, invoice_number"), { count: "exact" });
    const options = [{ id: "a1", projectId: "p1", title: "Synthetic assistance", managed: true, rescinded: false, spendingStatus: status, closureBasis: null }];
    expect(caller.linker).toHaveBeenCalledWith(expect.objectContaining({ exactMatchFundingAwardId: "a1", currentFundingAwardId: null, fundingAwards: options }));
    expect(caller.composer).toHaveBeenCalledWith(expect.objectContaining({ fundingAwards: options }));
    expect(item.getByText("Possible award link")).toBeInTheDocument();
    expect(item.getByText("Review the suggested award")).toBeInTheDocument();
    expect(document.body).toHaveTextContent("Review a possible award link");
    expect(document.body).toHaveTextContent("This invoice has no saved award link.");
    expect(document.body).not.toHaveTextContent(/only eligible|only safe|exact relink|exact match ready|link saved for/i);
  });

  it("keeps a historical short payment visible after the award gains conditions", async () => {
    const item = await row({ ...draft, status: "paid", currency_code: "USD", funding_award_id: "a1",
      amount: "1000", net_amount: "1000", paid_date: deposit.day, request_receipts: [deposit] });
    expect(caller.projection).toHaveBeenCalledWith("billing_invoice_records",
      expect.stringContaining("request_receipts:request_receipt_history"), { count: "exact" });
    expect(item.getByText(/Received so far \$980.00/)).toBeInTheDocument();
    expect(item.getAllByText(/Not paid by the funder \$20.00/).length).toBeGreaterThan(0);
    expect(item.getByText("Amounts need award terms and a currency.")).toBeInTheDocument();
  });

  it.each([
    ["complete", { line: 2 }], ["missing timestamp", { recorded_at: undefined }],
    ["invalid timestamp", { recorded_at: "not a date" }], ["missing line", { line: undefined }], ["invalid line", { line: 0 }],
  ] as const)("checks the order of same-day deposits before displaying history (%s)", async (kind, change) => {
    sources.awards = [];
    sources.rows = [invoice({ ...draft, status: "paid", amount: "1000", net_amount: "1000", paid_date: deposit.day,
      request_receipts: [{ ...deposit, id: "first", amount: "400", disallowed: "0" }, { ...deposit, amount: "580", line: 2, ...change }],
    })];
    render(await ReimbursementLane({ workspaceId: "w1", canWriteInvoices: false, resolvedParams: {} }));
    if (kind === "complete") {
      expect(document.body).toHaveTextContent("Received so far $980.00");
    } else {
      expect(document.body).toHaveTextContent("Reimbursement records partly unavailable");
      expect(document.body).not.toHaveTextContent("Received so far");
    }
  });

  it("returns to the focused invoice in Grants without a workspace recommendation", async () => {
    sources.rows = [invoice(draft)];
    render(await ReimbursementLane({ workspaceId: "w1", canWriteInvoices: true, resolvedParams: { focusInvoiceId: "i1" } }));
    expect(within(document.body).getByRole("link", { name: "Open reimbursement triage" }))
      .toHaveAttribute("href", "/grants?focusInvoiceId=i1#grants-reimbursement-triage");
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

it.each([false, true])("keeps a filtered correction through a held settlement and refresh (other overdue row %s)", async other => {
  vi.spyOn(availability, "RECEIPT_ENTRY_NOTICE", "get").mockReturnValue(null);
  const seen = "2026-04-20T08:04:10.123456+00:00";
  const updatedAt = "2026-04-21T00:00:00Z";
  const deposit = { corrects: null, withdrawn: false, id: crypto.randomUUID(), day: "2025-01-02", amount: "400", disallowed: "0",
    kind: "payment", recorded_at: seen, line: 1, reference: "First" };
  const entry = { kind: "payment", day: "2025-01-03", amount: "600" };
  const held = { requestId: crypto.randomUUID(), seen, entry: { rows: [entry] } };
  const key = "request-deposits:owner:i1";
  const lane = async (paid: boolean) => {
    const request = invoice({ amount: "1000", net_amount: "1000", due_date: "2025-01-05", currency_code: "USD",
      award_handoff_revision_id: null, handoff_applicable_revision_id: null, funding_award_id: null, funding_awards: null,
      updated_at: paid ? updatedAt : seen, paid_date: paid ? entry.day : null, status: paid ? "paid" : "approved_for_payment",
      request_receipts: paid ? [deposit, { ...deposit, ...entry, id: "final", reference: "Final" }] : [deposit] });
    sources.rows = [request, ...(other ? [invoice({ id: "i2", status: "submitted", due_date: "2025-01-03" })] : [])];
    return ReimbursementLane({ workspaceId: "w1", owner: "owner", canWriteInvoices: true, resolvedParams: { overdue: "overdue" } });
  };
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ updatedAt }));
  vi.stubGlobal("fetch", fetcher);
  try {
    const view = render(await lane(false));
    const item = within(document.getElementById("invoice-record-i1")!);
    fireEvent.click(item.getByText(/Deposits ·/));
    fireEvent.click(item.getByText("Correct"));
    fireEvent.change(item.getByLabelText("Reference"), { target: { value: "Corrected reference" } });
    fireEvent.change(item.getByLabelText("Reason for change"), { target: { value: "Bank statement" } });
    localStorage.setItem(key, JSON.stringify(held));
    fireEvent.click(item.getByText("Save entries"));
    fireEvent.click(await view.findByText("Save changes"));
    fireEvent.click(await view.findByText("Retry save"));
    await view.findByText(/entries are still unsaved/);
    expect(caller.refresh).toHaveBeenCalledOnce();
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual(held);
    expect(view.getByText("Save entries")).toBeDisabled();
    view.rerender(await lane(true));
    expect(view.getByText(/This request is no longer overdue/)).toBeVisible();
    expect(view.getByLabelText("Reference")).toHaveValue("Corrected reference");
    expect(view.getByLabelText("Reason for change")).toHaveValue("Bank statement");
    expect(view.getByText(/Deposits · Received so far/)).toHaveTextContent("$1,000.00");
    expect(view.getByText("Save entries")).toBeDisabled();
    expect(Boolean(document.getElementById("invoice-record-i2"))).toBe(other);
    expect(document.body).not.toHaveTextContent("$1,000.00 net overdue");
    fireEvent.click(view.getByText("Review complete"));
    expect(fetcher).toHaveBeenCalledOnce();
    if (other) {
      fireEvent.click(view.getByText("Cancel entry"));
    } else {
      fetcher.mockResolvedValueOnce(Response.json({ updatedAt: "2026-04-22T00:00:00Z" }));
      fireEvent.click(view.getByText("Save entries"));
      fireEvent.click(await view.findByText("Save changes"));
      await view.findByText("No requests match these filters.");
      await waitFor(() => expect(view.queryByLabelText("Reference")).toBeNull());
      expect(JSON.parse(fetcher.mock.calls[1][1].body)).toMatchObject({ seen: updatedAt, entry: { rows: [{
        corrects: deposit.id, reference: "Corrected reference", reason: "Bank statement",
      }] } });
    }
    expect(view.queryByText(/Deposits · Received so far/)).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(other ? 1 : 2);
  } finally {
    localStorage.removeItem(key);
    vi.unstubAllGlobals();
  }
});

it("checks the register owner's unresolved cost save without opening the picker", async () => {
  const id = crypto.randomUUID();
  const key = `request-costs:owner:${id}`;
  sources.rows = [invoice({ id, status: "internal_review", updated_at: "2026-05-01T10:00:00Z" })];
  localStorage.setItem(key, JSON.stringify({ requestId: crypto.randomUUID(), entry: { lines: [] } }));
  try {
    const view = render(await ReimbursementLane({ owner: "owner", workspaceId: "w1", canWriteInvoices: true, resolvedParams: {} }));
    expect(view.getByRole("button", { name: "Mark submitted" })).toBeDisabled();
  } finally {
    localStorage.removeItem(key);
  }
});

it("waits for the register to catch up with a newer cost list without fetching it twice", async () => {
  const id = crypto.randomUUID();
  const seen = "2026-05-01T10:00:00.123456+00:00";
  const lane = async (updated_at: string) => {
    sources.rows = [invoice({ id, status: "internal_review", updated_at })];
    return ReimbursementLane({ workspaceId: "w1", canWriteInvoices: true, resolvedParams: {} });
  };
  const read = vi.fn().mockResolvedValueOnce(Response.json({ owner: "owner", record: {
    id, seen, status: "internal_review", gross: "100.01", canEdit: false, canRelease: false,
    readOnly: "terms", costs: [], history: [],
  } }));
  vi.stubGlobal("fetch", read);
  try {
    const view = render(await lane("2026-05-01T10:00:00.123455+00:00"));
    const submit = () => view.getByRole("button", { name: "Mark submitted" });
    expect(submit()).toBeEnabled();
    expect(read).not.toHaveBeenCalled();
    fireEvent.click(view.getByText("Costs in this request"));
    await view.findByText("No costs listed");
    expect(submit()).toBeDisabled();
    view.rerender(await lane(seen));
    expect(submit()).toBeEnabled();
    expect(read).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("keeps the costs panel in place when a save gives the request a new version", async () => {
  const lane = async (updated_at: string) => {
    sources.rows = [invoice({ updated_at })];
    return ReimbursementLane({ workspaceId: "w1", canWriteInvoices: true, resolvedParams: { focusInvoiceId: "i1" } });
  };
  const view = render(await lane("2026-05-01T09:00:00Z"));
  const panel = view.getByText("Costs in this request");
  view.rerender(await lane("2026-05-01T10:00:00Z"));
  expect(view.getByText("Costs in this request")).toBe(panel);
});

describe("the evidence behind an award's badge", () => {
  const unmanaged = { id: "a1", project_id: "p1", title: "Ordinary award", current_handoff_revision_id: null, latest_handoff_revision_id: null, currency_code: null };
  const managed = { ...unmanaged, id: "a2", title: "Managed award", current_handoff_revision_id: "r2", latest_handoff_revision_id: "r2", currency_code: "USD" };
  const plain = { award_handoff_revision_id: null, handoff_applicable_revision_id: null, currency_code: null };
  const obligation = { funding_award_id: "a1", milestone_type: "obligation", status: "complete" };
  const submittal = (funding_award_id: string | null) => ({ project_id: "p1", funding_award_id, submitted_at: "2026-05-01T09:00:00Z" });
  beforeEach(() => {
    sources.awards = [unmanaged];
    sources.evidence = { active_project_milestones: [obligation], project_submittals: [submittal(null)] };
  });

  it("never counts a submittal bound to another award on the same project", async () => {
    sources.awards = [unmanaged, managed];
    sources.evidence.project_submittals = [submittal("a2")];
    const item = await row(plain);
    expect(item.getByText("Partially substantiated")).toBeInTheDocument();
    expect(item.getByText(/ · 0 project submittals$/)).toBeInTheDocument();
    expect(item.queryByText("Substantiated")).toBeNull();
  });

  it("counts a submittal bound to this award", async () => {
    sources.awards = [unmanaged, managed];
    sources.evidence.project_submittals = [submittal("a1")];
    expect((await row(plain)).getByText("Substantiated")).toBeInTheDocument();
  });

  it("does not guess which of two awards an unlinked submittal supports", async () => {
    sources.awards = [unmanaged, managed];
    const item = await row(plain);
    expect(item.getByText("Partially substantiated")).toBeInTheDocument();
    expect(item.getByText(/0 project submittals · 1 more on the project, award not recorded/)).toBeInTheDocument();
  });

  it("still credits an unlinked submittal to the only award on its project", async () => {
    const item = await row(plain);
    expect(item.getByText("Substantiated")).toBeInTheDocument();
    expect(item.queryByText(/award not recorded/)).toBeNull();
  });

  it.each(["active_project_milestones", "project_submittals"])("finds the only supporting record past the first 1,000 %s", async (table) => {
    const [support] = sources.evidence[table];
    const others = Array.from({ length: 1100 }, () => ({ ...support, funding_award_id: "a2" }));
    sources.awards = [unmanaged, { ...unmanaged, id: "a2", title: "Other award" }];
    sources.evidence.project_submittals = [submittal("a1")];
    sources.evidence[table] = [...others, { ...support, funding_award_id: "a1" }];
    expect((await row(plain)).getByText("Substantiated")).toBeInTheDocument();
  });

  it("credits evidence to an award in a later batch of awards", async () => {
    sources.awards = [...Array.from({ length: 150 }, (_, n) => ({ ...unmanaged, id: `x${n}`, project_id: `other-${n}` })), unmanaged];
    expect((await row(plain)).getByText("Substantiated")).toBeInTheDocument();
  });

  it.each(["active_project_milestones", "project_submittals"])("shows no badge when the %s read stops part way", async (table) => {
    sources.cutOff = table;
    const item = await row(plain);
    expect(item.queryByText(/substantiat/i)).toBeNull();
    expect(document.body).toHaveTextContent("Reimbursement records partly unavailable");
  });

  it("calls a managed award's fulfillment unavailable when its read stops part way", async () => {
    sources.awards = [{ ...managed, id: "a1" }];
    sources.evidence.funding_award_handoff_fulfillment = [{ award_id: "a1", revision_id: "r2", submittal_status: "accepted", submitted_at: "2026-05-01", fulfillment_evidence: "Receipt" }];
    expect((await row()).getByText("Substantiated")).toBeInTheDocument();
    cleanup();
    sources.cutOff = "funding_award_handoff_fulfillment";
    expect((await row()).getByText("Fulfillment unavailable")).toBeInTheDocument();
  });
});

describe("the totals above requests bound to award terms", () => {
  const tile = (label: string) => within(document.body).getByText(label, { selector: "p" }).parentElement!;
  const lane = async (rows: Array<Record<string, unknown>>, resolvedParams: Record<string, string> = {}) => {
    sources.rows = rows;
    render(await ReimbursementLane({ workspaceId: "w1", canWriteInvoices: false, resolvedParams }));
  };
  const ordinary = (overrides: Record<string, unknown>) =>
    invoice({ funding_award_id: null, funding_awards: null, award_handoff_revision_id: null, handoff_applicable_revision_id: null, currency_code: null, ...overrides });
  const spaced = (text: string) => text.replace(/\u00a0/g, " ");

  it("agrees with the paid row beneath it", async () => {
    const item = await row();
    expect(tile("Paid")).toHaveTextContent(/^Paid€100\.01$/);
    expect(tile("Net requested")).toHaveTextContent(/^Net requested€100\.01$/);
    expect(tile("Outstanding")).toHaveTextContent(/^Outstanding€0\.00$/);
    expect(item.getByText(/^Net €100\.01$/)).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/Not recorded\b(?! by)|Version-bound/);
  });

  it.each([true, false])("keeps historical deposits outside managed totals with controls only for writers (%s)", async canWriteInvoices => {
    vi.spyOn(availability, "RECEIPT_ENTRY_NOTICE", "get").mockReturnValue(null);
    sources.rows = [invoice({
      status: "approved_for_payment", award_handoff_revision_id: null, handoff_applicable_revision_id: null,
      currency_code: "USD", updated_at: "2026-12-29T01:00:00Z", request_receipts: [{
        corrects: null, withdrawn: false, id: "deposit", day: "2025-01-02", amount: "40", kind: "payment", disallowed: "0", recorded_at: "2026-12-29T01:00:00Z", line: 1,
      }],
    })];
    render(await ReimbursementLane({ workspaceId: "w1", owner: "owner", canWriteInvoices, resolvedParams: {} }));
    expect(tile("Net requested")).toHaveTextContent("Unassessed");
    expect(document.body).toHaveTextContent("Deposit history");
    for (const label of ["Record deposit", "Correct", "Withdraw"]) {
      expect(Boolean(within(document.body).queryByText(label))).toBe(canWriteInvoices);
    }
  });

  it("leaves out a request recorded before its award's terms, as its row does", async () => {
    const item = await row({ status: "submitted", award_handoff_revision_id: null, handoff_applicable_revision_id: null, currency_code: null });
    expect(item.getByText("Net not known")).toBeInTheDocument();
    for (const label of ["Net requested", "Outstanding"]) expect(tile(label)).toHaveTextContent(new RegExp(`^${label}Unassessed$`));
    expect(document.body).toHaveTextContent("1 request left out: no award terms or currency to add it under.");
  });

  it("adds paid and outstanding exactly, and names what was refused", async () => {
    await lane([
      invoice(),
      invoice({ id: "i2", status: "submitted", amount: "50.00", retention_amount: "5.00", net_amount: "45.00", due_date: "2020-01-01" }),
      invoice({ id: "i3", status: "rejected", amount: "9.00", retention_amount: "1.00", net_amount: "8.00" }),
    ]);
    expect(tile("Net requested")).toHaveTextContent(/€145\.01/);
    expect(tile("Outstanding")).toHaveTextContent(/€45\.00/);
    expect(document.body).toHaveTextContent(/1 rejected, holding €8\.00 the funder refused\./);
    const queue = within(document.body).getByText("Follow up first: 1").closest("details")!;
    expect(spaced(queue.textContent!)).toContain("€45.00");
    expect(queue).not.toHaveTextContent("$");
  });

  it("keeps a narrowed register's figures in the same currency", async () => {
    await lane([invoice({ status: "submitted", due_date: "2020-01-01" })], { linkage: "linked" });
    expect(document.body).toHaveTextContent(/€100\.01 net requested, €100\.01 outstanding\./);
    cleanup();
    await lane([invoice({ status: "submitted", due_date: "2020-01-01" })], { overdue: "overdue" });
    expect(document.body).toHaveTextContent(/€100\.01 net overdue\./);
    cleanup();
    await lane([invoice()], { linkage: "unlinked" });
    expect(document.body).toHaveTextContent("No requests match these filters.");
    expect(document.body).not.toHaveTextContent(/net requested,|\$/);
  });

  it("adds ordinary dollars and requests made under award terms in dollars, as the Grants page does", async () => {
    await lane([
      invoice({ currency_code: "USD" }),
      invoice({ id: "i2", currency_code: "USD", status: "rejected" }),
      ordinary({ id: "i3", status: "submitted", amount: "40.25", net_amount: "40.25" }),
      ordinary({ id: "i4", status: "rejected", amount: "7.00", net_amount: "7.00" }),
    ]);
    expect(tile("Net requested")).toHaveTextContent(/^Net requested\$140\.26$/);
    expect(tile("Outstanding")).toHaveTextContent(/^Outstanding\$40\.25$/);
    expect(tile("Paid")).toHaveTextContent(/^Paid\$100\.01$/);
    expect(document.body).toHaveTextContent(/2 rejected, holding \$107\.01 the funder refused\./);
  });

  it("totals each currency apart", async () => {
    await lane([invoice(), invoice({ id: "i2", currency_code: "USD" }), invoice({ id: "i3", currency_code: "USD" })]);
    expect(tile("Paid")).toHaveTextContent(/^Paid€100\.01\$200\.02$/);
    expect(document.body).toHaveTextContent("Totals in different currencies are not added together.");
  });

  it("leaves out only the request that cannot be added, and says why", async () => {
    await lane([invoice({ net_amount: "90.00" }), invoice({ id: "i2", status: "rejected", net_amount: "90.00" }), ordinary({ id: "i3" })]);
    expect(tile("Paid")).toHaveTextContent(/^Paid\$100\.01$/);
    expect(document.body).toHaveTextContent("1 rejected.");
    expect(document.body).not.toHaveTextContent("holding");
    expect(document.body).toHaveTextContent("1 request left out: amount missing or not valid.");
  });

  it("never counts a request with a currency but no award terms as dollars", async () => {
    await lane([invoice({ award_handoff_revision_id: null })]);
    expect(tile("Paid")).toHaveTextContent(/^PaidUnassessed$/);
    expect(document.body).toHaveTextContent("1 request left out: no award terms or currency to add it under.");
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

  it("writes a request's status in sentence case", async () => {
    const item = await row({ status: "approved_for_payment" });
    expect(item.getByText("Approved for payment")).toBeInTheDocument();
  });
  it("describes supporting document status and separately prepared funder forms", async () => {
    await row();
    const view = within(document.body);
    expect(view.getByText("Supporting documents: complete")).toBeInTheDocument();
    expect(view.getByText("Staff prepare any required funder forms, exhibits and certified pay applications separately.")).toBeInTheDocument();
    expect(view.queryByText(/whether the backup documents are attached/)).toBeNull();
  });
  it("explains the recorded deferred-forms process instead of its internal label", async () => {
    const item = await row({ reimbursement_profile_id: "us_ca_lapm_reimbursement_v1", reimbursement_posture: "deferred_exact_forms" });
    expect(item.getByText("The reimbursement record is tracked now; the exact LAPM exhibit and form ids are attached later.")).toBeInTheDocument();
    expect(item.queryByText(/Reimbursement posture:|Exact forms deferred/)).toBeNull();
    const projection = sources.selects.find((read) => read.table === "billing_invoice_records")!.columns.split(",").map((part) => part.trim());
    for (const field of ["notes", "reimbursement_profile_id", "reimbursement_posture", "caltrans_posture"]) expect(projection).toContain(field);
  });
  it("uses the saved record process even when workspace guidance differs", async () => {
    sources.calendarRow = californiaCounty;
    const item = await row({ reimbursement_profile_id: "us_federal_generic_reimbursement_v1", reimbursement_posture: "final_only", caltrans_posture: "deferred_exact_forms" });
    expect(item.getByText("One reimbursement invoice at project completion. Honest for small awards, but the agency carries every cost until closeout. Plan for that cost before you choose this.")).toBeInTheDocument();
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
    expect(item.getByText(`${label}. Process details are unavailable for this record.`)).toBeInTheDocument();
    expect(item.queryByText(/exact LAPM exhibit/)).toBeNull();
    expectCaliforniaGuidance();
  });
  it.each([null, undefined, ""])("keeps an unrecorded reimbursement process unknown: %s", async (posture) => {
    const item = await row({ reimbursement_profile_id: "us_ca_lapm_reimbursement_v1", reimbursement_posture: posture, caltrans_posture: null });
    expect(item.getByText("No reimbursement process specified.")).toBeInTheDocument();
    expect(item.queryByText("Reimbursement process")).toBeNull();
  });
  it.each(["us_ca_lapm_reimbursement_v1", "retired_process_v1"])("shows staff notes and keeps the process explanation closed for %s", async (profileId) => {
    const notes = "Staff checked the claim against the executed agreement. Retain the signed worksheet.";
    const item = await row({ notes, reimbursement_profile_id: profileId, reimbursement_posture: "deferred_exact_forms" });
    expect(item.getByText(notes, { exact: true })).toBeInTheDocument();
    // The process is one closed line on every row, not a paragraph on each.
    expect(item.getByText("Reimbursement process").closest("details")).not.toHaveAttribute("open");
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
  it("submits the exact version read in the register", async () => {
    const reviewedAt = "2026-12-20T18:00:00.123456+00:00";
    sources.rows = [invoice({ status: "internal_review", updated_at: reviewedAt })];
    const send = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ error: "Reload the request." }, { status: 409 }));
    vi.stubGlobal("fetch", send);
    render(await ReimbursementLane({ workspaceId: "w1", canWriteInvoices: true, resolvedParams: {} }));
    const item = within(document.getElementById("invoice-record-i1")!);
    fireEvent.click(item.getByRole("button", { name: "Mark submitted" }));
    await item.findByText("Reload the request.");
    expect(JSON.parse(String(send.mock.calls[0][1].body))).toEqual({ workspaceId: "w1", status: "submitted", reviewedAt });
  });

  it("lets a writer correct a draft and update its documents from the row, with the version it read", async () => {
    sources.rows = [invoice({ status: "draft", updated_at: "2026-12-20T18:00:00+00:00", period_start: "2026-10-01", period_end: null })];
    render(await ReimbursementLane({ workspaceId: "w1", canWriteInvoices: true, resolvedParams: {} }));
    const item = within(document.getElementById("invoice-record-i1")!);
    expect(item.getByText("Period Oct 1, 2026 to end not recorded")).toBeInTheDocument();
    expect(item.getByRole("button", { name: "Update document status" })).toBeInTheDocument();
    fireEvent.click(item.getByRole("button", { name: "Edit Synthetic invoice" }));
    expect(item.getByLabelText("Gross amount")).toHaveValue("100.01");
    expect(item.getByLabelText("Period start")).toHaveValue("2026-10-01");
    const columns = sources.selects.find((read) => read.table === "billing_invoice_records")!.columns.split(",").map((part) => part.trim());
    for (const field of ["updated_at", "period_start", "period_end", "retention_percent", "consultant_name"]) expect(columns).toContain(field);
  });
  describe("costs before the award's obligated date", () => {
    const flag = /before the award was obligated on Mar 1, 2026/;
    const january = { status: "submitted", period_start: "2026-01-01", period_end: "2026-01-31", invoice_date: "2026-04-05" };
    const obligate = (on: string | null) => { sources.awards = [{ ...sources.awards[0], obligated_on: on }]; };

    it("names both dates on a request logged before the obligated date was entered", async () => {
      obligate("2026-03-01");
      const item = await row(january);
      expect(item.getByText(
        "This request's period starts Jan 1, 2026, before the award was obligated on Mar 1, 2026. Costs before that date are generally not reimbursable unless the agreement allows them."
      )).toBeInTheDocument();
      expect(item.getByText("Period Jan 1, 2026 to Jan 31, 2026")).toBeInTheDocument();
      expect(document.body).not.toHaveTextContent(/ineligible/i);
    });
    it("falls back to the invoice date when no period was recorded", async () => {
      obligate("2026-03-01");
      const item = await row({ status: "draft", period_start: null, invoice_date: "2026-02-28" });
      expect(item.getByText(/^This request is dated Feb 28, 2026, before the award was obligated on Mar 1, 2026\./)).toBeInTheDocument();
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
    const item=await row({original_terms:{sequence:1}, applicable_terms:{sequence:2}});
    expect(caller.linker).toHaveBeenCalledWith(expect.objectContaining({hasRecordedTerms:true}));
    expect(item.getByText(/Net €100\.01/)).toBeInTheDocument();
    expect(item.getByText(/Gross €100\.01.*Retention €0\.00/)).toBeInTheDocument();
    expect(item.getByText(/Original terms revision 1. Currency EUR/)).toBeInTheDocument();
    expect(item.getByText(/Applies to revision 2 by amendment/)).toBeInTheDocument();
    expect(item.queryByText(/\$100\.01/)).toBeNull();
    const projection=sources.selects.find((read)=>read.table==="billing_invoice_records")!.columns;
    for(const field of ["amount","retention_amount","net_amount","currency_code","award_handoff_revision_id","handoff_applicable_revision_id"])expect(projection.split(",").map((part)=>part.trim())).toContain(field);
    expect(projection).toContain("original_terms:funding_award_handoff_revisions!award_handoff_revision_id(sequence)");
    expect(projection).toContain("applicable_terms:funding_award_handoff_revisions!handoff_applicable_revision_id(sequence)");
    expect(item.getByText("Synthetic invoice")).toBeInTheDocument();
  });
  it("retains explicit USD zero without treating it as missing",async()=>{
    sources.awards[0].currency_code="USD";
    const item=await row({amount:0,net_amount:"0.00",currency_code:"USD"});
    expect(item.getByText(/Net \$0\.00/)).toBeInTheDocument();
    expect(item.getByText(/Gross \$0\.00.*Retention \$0\.00/)).toBeInTheDocument();
  });
  it("renders positive USD cents at the managed row",async()=>{
    sources.awards[0].currency_code="USD";
    const item=await row({currency_code:"USD"});
    expect(item.getByText(/Net \$100\.01/)).toBeInTheDocument();
    expect(item.getByText(/Gross \$100\.01/)).toBeInTheDocument();
  });
  it.each([{currency_code:null},{award_handoff_revision_id:null}])("refuses an affirmative currency amount when its binding is unavailable: %j",async(overrides)=>{
    const item=await row(overrides);
    expect(item.getByText("Net not known")).toBeInTheDocument();
    expect(item.getByText(/Amounts need award terms and a currency/)).toBeInTheDocument();
    expect(item.queryByText(/[$€]100\.01|Net EUR/)).toBeNull();
  });
  it("keeps absent money separate from a recorded zero and leaves old-version applicability unassessed",async()=>{
    const item=await row({net_amount:null,amount:undefined,retention_amount:"0.00",handoff_applicable_revision_id:null});
    expect(item.getByText("Net not known")).toBeInTheDocument();
    expect(item.getByText(/Gross not known.*Retention €0\.00/)).toBeInTheDocument();
    expect(item.getByText(/Not confirmed under the current award terms/)).toBeInTheDocument();
  });
  it("offers the status control on a row bound to award conditions (KI-2026-11-16-141)",async()=>{
    sources.rows=[invoice({status:"submitted"})];
    render(await ReimbursementLane({workspaceId:"w1",canWriteInvoices:true,resolvedParams:{focusInvoiceId:"i1"}}));
    const item=within(document.getElementById("invoice-record-i1")!);
    expect(item.getByRole("button",{name:"Mark approved for payment"})).toBeInTheDocument();
    expect(item.getByRole("button",{name:"Mark rejected"})).toBeInTheDocument();
  });
  it("offers no resubmission of a rejected request once the funder rescinded its award",async()=>{
    const read=async(state:string|null)=>{
      cleanup();caller.composer.mockClear();
      sources.awards[0].current_terms=state?{state}:null;
      sources.rows=[invoice({status:"rejected"})];
      render(await ReimbursementLane({workspaceId:"w1",canWriteInvoices:true,resolvedParams:{focusInvoiceId:"i1",resubmit:"i1"}}));
      return {link:within(document.getElementById("invoice-record-i1")!).queryByRole("link",{name:/resubmit/i}),composer:caller.composer.mock.calls[0][0]};
    };
    // An award whose terms could not be read keeps the link; the server checks again.
    for(const state of ["issued",null]){
      const standing=await read(state);
      expect(standing.link).toBeInTheDocument();
      expect(standing.composer).toMatchObject({defaultFundingAwardId:"a1",resubmits:{invoiceId:"i1"}});
    }
    const rescinded=await read("rescinded");
    expect(rescinded.link).toBeNull();
    expect(rescinded.composer).not.toHaveProperty("resubmits");
    expect(rescinded.composer).not.toHaveProperty("defaultFundingAwardId");
  });
  it("leaves ordinary unmanaged USD rows available",async()=>{
    sources.awards=[{id:"a1",project_id:"p1",title:"Synthetic legacy award",current_handoff_revision_id:null,latest_handoff_revision_id:null,currency_code:null}];
    const item=await row({award_handoff_revision_id:null,handoff_applicable_revision_id:null,currency_code:null});
    expect(item.getByText("$100.01")).toBeInTheDocument();
    expect(item.queryByText(/Original terms/)).toBeNull();
  });
});
