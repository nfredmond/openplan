import { beforeEach, describe, expect, it, vi } from "vitest";
import { COUNTED_INVOICE_COLUMNS, countedInvoicesQuery, type CountedInvoiceFixture } from "./helpers/counted-invoices-fake";
import { NextRequest } from "next/server";
import { currencyMix } from "@/lib/money/currency-mix";
import { buildClientInvoiceHtml } from "@/lib/invoicing/invoice-pdf";
import { paidButOpen, settlementPosition } from "@/lib/invoicing/contracts/closeout";
import type { SettlementEvent } from "@/lib/invoicing/contracts/closeout-schema";
import type { ContractState } from "@/lib/invoicing/contracts/schema";

const {position,restricted} = vi.hoisted(()=>({position:vi.fn(),restricted:vi.fn()}));
vi.mock("@/lib/invoicing/contracts/invoice-position-server",()=>({readAssignmentInvoicePosition:position,assignmentInvoicePositionRestricted:restricted}));
const createClientMock = vi.fn();
const createApiAuditLoggerMock = vi.fn();
const authGetUserMock = vi.fn();
const renderReportPdfMock = vi.fn();
const summaryRpcMock = vi.fn();

// workspace_members
const membersMaybeSingleMock = vi.fn();
const membersEqUserMock = vi.fn(() => ({ maybeSingle: membersMaybeSingleMock }));
const membersEqWorkspaceMock = vi.fn(() => ({ eq: membersEqUserMock }));
const membersSelectMock = vi.fn(() => ({ eq: membersEqWorkspaceMock }));

// client_invoices — detail single plus the awaited engagement-invoices list.
const invoiceDetailSingleMock = vi.fn();
const invoiceListResultMock = vi.fn(() => ({ data: [] as unknown[], error: null as { message: string } | null }));
type InvoiceQueryChain = {
  eq: (...args: unknown[]) => InvoiceQueryChain;
  single: typeof invoiceDetailSingleMock;
  then: (resolve: (value: unknown) => void) => void;
};
const invoiceQueryChain: InvoiceQueryChain = {
  eq: vi.fn(() => invoiceQueryChain),
  single: invoiceDetailSingleMock,
  then: (resolve) => resolve(invoiceListResultMock()),
};
/** The invoices the engagement summary counted, read for their currencies. */
let countedInvoices: CountedInvoiceFixture[] = [];
const invoiceSelectMock = vi.fn((columns?: string) =>
  columns === COUNTED_INVOICE_COLUMNS ? countedInvoicesQuery(countedInvoices) : invoiceQueryChain);

// workspaces
const workspaceSingleMock = vi.fn();
const workspaceEqMock = vi.fn(() => ({ single: workspaceSingleMock }));
const workspaceSelectMock = vi.fn(() => ({ eq: workspaceEqMock }));

// invoicing_clients
const clientSingleMock = vi.fn();
const clientEqMock = vi.fn(() => ({ single: clientSingleMock }));
const clientSelectMock = vi.fn(() => ({ eq: clientEqMock }));

// invoicing_engagements
const engagementSingleMock = vi.fn();
const engagementWorkspaceEqMock = vi.fn(() => ({ single: engagementSingleMock }));
const engagementEqMock = vi.fn(() => ({ eq: engagementWorkspaceEqMock, single: engagementSingleMock }));
const engagementSelectMock = vi.fn(() => ({ eq: engagementEqMock }));

// client_invoice_line_items — select().eq().order() resolves the ordered list
const lineOrderMock = vi.fn();
const lineEqMock = vi.fn(() => ({ order: lineOrderMock }));
const lineSelectMock = vi.fn(() => ({ eq: lineEqMock }));

const fromMock = vi.fn((table: string) => {
  if (table === "workspace_members") {
    return { select: membersSelectMock };
  }
  if (table === "client_invoices") {
    return { select: invoiceSelectMock };
  }
  if (table === "workspaces") {
    return { select: workspaceSelectMock };
  }
  if (table === "invoicing_clients") {
    return { select: clientSelectMock };
  }
  if (table === "invoicing_engagements") {
    return { select: engagementSelectMock };
  }
  if (table === "client_invoice_line_items") {
    return { select: lineSelectMock };
  }
  throw new Error(`Unexpected table: ${table}`);
});

const mockAudit = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

vi.mock("@/lib/supabase/server", () => ({
  createClient: (...args: unknown[]) => createClientMock(...args),
}));

vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: (...args: unknown[]) => createApiAuditLoggerMock(...args),
}));

vi.mock("@/lib/reports/pdf", () => ({
  renderReportPdf: (...args: unknown[]) => renderReportPdfMock(...args),
}));

import { GET as getInvoicePdf } from "@/app/api/invoicing/client-invoices/[invoiceId]/pdf/route";
import { resolveProjectEvidenceCandidateBytes } from "@/lib/project-evidence-bundles/bytes";
import type { ProjectEvidenceCandidate } from "@/lib/project-evidence-bundles/contracts";

const WORKSPACE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER = "22222222-2222-4222-8222-222222222222";
const CLIENT = "33333333-3333-4333-8333-333333333333";
const ENGAGEMENT = "44444444-4444-4444-8444-444444444444";
const INVOICE = "77777777-7777-4777-8777-777777777777";

function summarySnapshot(ceiling: string | null = null, billed = "0", draft = "0", missing = "0") {
  return { data: { version: 1, workspace_id: WORKSPACE, engagement_id: ENGAGEMENT, exclude_invoice_id: null, complete: true, error: null,
    data: [{ engagement_id: ENGAGEMENT, not_to_exceed_amount: ceiling, billed: { amount: billed, missing, invalid: "0" }, draft: { amount: draft, missing: "0", invalid: "0" } }] }, error: null };
}

type Kind=SettlementEvent["kind"];
/** The position the register works out for a sent invoice with these entries recorded. */
function issued(gross:string,retention:string,entries:Partial<Record<Kind,string>>={},schemaVersion=7){
  const settlements=Object.entries(entries).map(([kind,amount],index)=>({id:String(index),version:1,source_receipt:{id:"",checksum:"",storageRef:"",bytes:null},created_at:"",
    content:{eventId:String(index),sourceKey:"",direction:"outgoing",invoiceId:INVOICE,invoiceVersion:"v",date:"2026-08-01",kind,amount,currency:"USD",state:"recorded",documentId:"",sourceReference:"",correctionEvidence:"",legacyActualId:null}}));
  return settlementPosition({schemaVersion,actuals:[],receivedInvoices:[],closeout:{settlements},
    invoices:[{id:INVOICE,invoice_number:"INV",status:"sent",subtotal_amount:gross,retention_amount:retention,currency_code:"USD",invoice_date:"2026-07-15",sent_date:"2026-07-15",updated_at:"v"}]} as unknown as ContractState)[0];
}

const baseHtmlData = {
  workspace: { name: "Sierra Planning Collective" },
  client: {
    name: "River County RTPA",
    billing_address: "101 Main Street\nRiverton",
    contact_name: "A. Accounts",
    contact_email: "ap@example.gov",
  },
  invoice: {
    invoice_number: "INV-042",
    status: "sent",
    invoice_date: "2026-07-15",
    period_start: "2026-06-01",
    period_end: "2026-06-30",
    due_date: "2026-08-15",
    subtotal_amount: 5000,
    retention_percent: 0,
    retention_amount: 0,
    total_amount: 5000,
    payment_terms: "Net 30 from receipt",
    currency_code: "USD",
    notes: "June progress billing",
  },
  lineItems: [
    { description: "Corridor model calibration", quantity: 20, unit_label: "hour", unit_amount: 150, amount: 3000 },
    { description: "Public workshop synthesis", quantity: null, unit_label: null, unit_amount: null, amount: 2000 },
  ],
  engagement: null,
  engagementBilled: null,
};

describe("buildClientInvoiceHtml", () => {
  it("carries the issuer, the bill-to block, and every line item", () => {
    const html = buildClientInvoiceHtml(baseHtmlData);

    expect(html).toContain("Sierra Planning Collective");
    expect(html).toContain("River County RTPA");
    expect(html).toContain("101 Main Street");
    expect(html).toContain("A. Accounts");
    expect(html).toContain("ap@example.gov");
    expect(html).toContain("INV-042");
    expect(html).toContain("Corridor model calibration");
    expect(html).toContain("Public workshop synthesis");
    expect(html).toContain("Net 30 from receipt");
    expect(html).toContain("June progress billing");
    expect(html).toContain("$5,000.00");
  });

  it("shows the retention row only when a retention percentage is withheld", () => {
    const withoutRetention = buildClientInvoiceHtml(baseHtmlData);
    expect(withoutRetention).not.toContain("Retention withheld");

    const withRetention = buildClientInvoiceHtml({
      ...baseHtmlData,
      invoice: {
        ...baseHtmlData.invoice,
        retention_percent: 10,
        retention_amount: 500,
        total_amount: 4500,
      },
    });
    expect(withRetention).toContain("Retention withheld (10%)");
    expect(withRetention).toContain("$500.00");
    expect(withRetention).toContain("$4,500.00");
  });

  // A $1,000 invoice with 10% held back, so the client was asked for $900.
  it.each<[string,Partial<Record<Kind,string>>,[string,string][]]>([
    ["nothing recorded",{},[]],
    ["paid but for retention",{payment:"900.00"},[["Payments received","−$900.00"],["Amount due now","$0.00"],["Retention still held","$100.00"]]],
    ["part paid",{payment:"500.00"},[["Payments received","−$500.00"],["Amount due now","$400.00"],["Retention still held","$100.00"]]],
    ["a credit, a refund and adjustments",{adjustment_debit:"10.00",credit:"50.25",payment:"500.00",refund:"20.00"},[["Adjustments","$10.00"],["Credits","−$50.25"],["Payments received","−$500.00"],["Refunds paid","$20.00"],["Amount due now","$379.75"],["Retention still held","$100.00"]]],
    ["part of the retention released",{retention_release:"40.00",payment:"900.00"},[["Retention released","$40.00"],["Payments received","−$900.00"],["Amount due now","$40.00"],["Retention still held","$60.00"]]],
    ["all retention released and overpaid",{retention_release:"100.00",payment:"1000.01"},[["Retention released","$100.00"],["Payments received","−$1,000.01"],["Amount due now","$0.00"],["Overpaid","$0.01"]]],
    ["a payment into retention, where the amount due is not known",{payment:"950.00"},[["Payments received","−$950.00"]]],
  ])("prints figures that add up: %s",(_label,entries,expected)=>{
    const html=buildClientInvoiceHtml({...baseHtmlData,position:issued("1000.00","100.00",entries),
      invoice:{...baseHtmlData.invoice,subtotal_amount:1000,retention_percent:10,retention_amount:100,total_amount:900}});
    const rows=[...html.matchAll(/<tr[^>]*><td>([^<]*)<\/td><td class="num">([^<]*)<\/td><\/tr>/g)].map(([,label,amount])=>[label,amount]);
    expect(rows).toEqual([["Subtotal","$1,000.00"],["Retention withheld (10%)","−$100.00"],["Invoice total","$900.00"],...expected]);
    // The rows between the total and the amount due sum to it, less what was overpaid.
    const value=(label:string)=>Math.round(Number((rows.find(r=>r[0]===label)?.[1]??"0").replace("−","-").replace(/[$,]/g,""))*100);
    const due=rows.findIndex(r=>r[0]==="Amount due now");
    if(due>0)expect(rows.slice(2,due).reduce((sum,[label])=>sum+value(label),0)).toBe(value("Amount due now")-value("Overpaid"));
  });
  it("leaves out payments that are not the whole record",()=>{
    const partial={...issued("1000.00","0.00",{payment:"10.00"}),warnings:["An earlier payment or credit has no amount."]};
    expect(buildClientInvoiceHtml({...baseHtmlData,position:partial})).not.toMatch(/Payments received|Amount due now/);
  });

  it("adds the engagement reference and not-to-exceed context when linked", () => {
    const html = buildClientInvoiceHtml({
      ...baseHtmlData,
      engagement: {
        title: "On-call modeling",
        reference_code: "TO-7",
        not_to_exceed_amount: 50000,
      },
      engagementBilled: {
        billedToDate: 18000,
        draftedUnbilled: 0,
        notToExceed: 50000,
        remaining: 32000,
        isOverNte: false,
        source: { state: "complete" },
        currencies: currencyMix(["USD", "USD"]),
      },
    });

    expect(html).toContain("Contract: On-call modeling (Ref TO-7)");
    expect(html).toContain("<p>Billed to date $18,000.00 before retention. Contract limit $50,000.00. Remaining $32,000.00.</p>");
  });

  it.each([
    ["draft", "Billed on other invoices $0.00 before retention. Contract limit $50,000.00. Remaining before this invoice $50,000.00."],
    [null, "Billed on other invoices $0.00 before retention. Contract limit $50,000.00. Remaining before this invoice $50,000.00."],
    ["sent", "Billed to date $0.00 before retention. Contract limit $50,000.00. Remaining $50,000.00."],
    ["paid", "Billed to date $0.00 before retention. Contract limit $50,000.00. Remaining $50,000.00."],
  ])("says the contract figures are without this invoice until it is sent (status %s)", (status, figures) => {
    const html = buildClientInvoiceHtml({
      ...baseHtmlData,
      invoice: { ...baseHtmlData.invoice, status },
      engagement: { title: "On-call modeling", not_to_exceed_amount: 50000 },
      engagementBilled: { billedToDate: 0, draftedUnbilled: 5000, notToExceed: 50000, remaining: 50000, isOverNte: false, source: { state: "complete" }, currencies: currencyMix(["USD"]) },
    });
    expect(html).toContain(`<p>${figures}</p>`);
  });

  it.each([
    ["EUR", "€5,000.00", "€3,000.00", "€90,999,999,999,999.09", "€50,000.01", "-€90,999,999,949,999.08"],
    ["CAD", "CA$5,000.00", "CA$3,000.00", "CA$90,999,999,999,999.09", "CA$50,000.01", "-CA$90,999,999,949,999.08"],
  ])("prints exact contract figures in %s and nothing about drafts or for staff", (currencyCode, invoiceTotal, lineAmount, billed, limit, remaining) => {
    const html = buildClientInvoiceHtml({
      ...baseHtmlData,
      invoice: { ...baseHtmlData.invoice, currency_code: currencyCode },
      engagement: { title: "Legacy context", not_to_exceed_amount: "50000.01" },
      engagementBilled: { billedToDate: "90999999999999.09", draftedUnbilled: "91999999999999.08", notToExceed: "50000.01", remaining: "-90999999949999.08", isOverNte: true, source: { state: "complete" }, currencies: currencyMix([currencyCode]) },
    });
    const context = html.match(/<div class="engagement-context">([\s\S]*?)<\/div>/)![1];
    expect(context).toContain(`<p>Billed to date ${billed} before retention. Contract limit ${limit}.</p>`);
    expect(context).not.toContain(remaining);
    expect(context).not.toMatch(/draft|91,999|no currency|compare the numbers/i);
    expect(html).toContain(invoiceTotal);
    expect(html).toContain(lineAmount);
  });

  it("escapes every user-entered string — markup in a description arrives as text", () => {
    const html = buildClientInvoiceHtml({
      ...baseHtmlData,
      workspace: { name: 'Acme & Sons <Planning>' },
      client: { ...baseHtmlData.client, name: '"River" & Co' },
      invoice: {
        ...baseHtmlData.invoice,
        notes: "<img src=x onerror=alert(1)>",
        payment_terms: "Net 30 & no <b>bold</b> claims",
      },
      lineItems: [{ description: '<script>alert("boom")</script>', amount: 100 }],
      engagement: { title: "<script>steal()</script>", reference_code: null, not_to_exceed_amount: null },
    });

    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>bold</b>");
    expect(html).toContain("&lt;script&gt;alert(&quot;boom&quot;)&lt;/script&gt;");
    expect(html).toContain("Acme &amp; Sons &lt;Planning&gt;");
    expect(html).toContain("&quot;River&quot; &amp; Co");
  });

  it("does not invent dollars for a legacy invoice without a currency",()=>{
    const html=buildClientInvoiceHtml({...baseHtmlData,invoice:{...baseHtmlData.invoice,currency_code:null}});
    expect(html).toContain("5,000.00 (no currency stated)");
    expect(html).not.toContain("$5,000.00");
  });

  it("formats amounts in the invoice's own currency code when one is recorded", () => {
    const html = buildClientInvoiceHtml({
      ...baseHtmlData,
      invoice: { ...baseHtmlData.invoice, currency_code: "EUR" },
    });

    expect(html).toContain("€5,000.00");
    expect(html).not.toContain("$5,000.00");
  });
});

describe("GET /api/invoicing/client-invoices/[invoiceId]/pdf", () => {
  const context = { params: Promise.resolve({ invoiceId: INVOICE }) };

  beforeEach(() => {
    vi.clearAllMocks();
    createApiAuditLoggerMock.mockReturnValue(mockAudit);
    position.mockReset().mockResolvedValue([issued("5000.00","0.00")]);
    restricted.mockReset().mockResolvedValue(false);
    summaryRpcMock.mockReset().mockResolvedValue(summarySnapshot());
    countedInvoices = [];

    authGetUserMock.mockResolvedValue({ data: { user: { id: USER } } });
    membersMaybeSingleMock.mockResolvedValue({
      data: { workspace_id: WORKSPACE, role: "member" },
      error: null,
    });

    invoiceDetailSingleMock.mockResolvedValue({
      data: {
        id: INVOICE,
        workspace_id: WORKSPACE,
        client_id: CLIENT,
        engagement_id: ENGAGEMENT,
        invoice_number: "INV 042/July",
        status: "sent",
        invoice_date: "2026-07-15",
        subtotal_amount: 5000,
        retention_percent: 0,
        retention_amount: 0,
        total_amount: 5000,
        currency_code: "USD",
      },
      error: null,
    });
    invoiceListResultMock.mockReturnValue({ data: [], error: null });

    workspaceSingleMock.mockResolvedValue({
      data: { id: WORKSPACE, name: "Sierra Planning Collective" },
      error: null,
    });
    clientSingleMock.mockResolvedValue({
      data: { name: "River County RTPA", billing_address: null, contact_name: null, contact_email: null },
      error: null,
    });
    engagementSingleMock.mockResolvedValue({
      data: { id: ENGAGEMENT, title: "On-call modeling", reference_code: "TO-7", not_to_exceed_amount: null },
      error: null,
    });
    lineOrderMock.mockResolvedValue({
      count: 1,
      data: [{ description: "Corridor model calibration", quantity: 20, unit_label: "hour", unit_amount: 150, amount: 3000, position: 0 }],
      error: null,
    });

    renderReportPdfMock.mockResolvedValue({
      bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      engine: "chrome",
      pageCount: null,
      disclosure: null,
    });

    createClientMock.mockResolvedValue({
      auth: { getUser: authGetUserMock },
      from: fromMock,
      rpc: summaryRpcMock,
    });
  });

  /** The contract's name and nothing else: no figure, no draft, no note meant for staff. */
  const onlyTheContract = (html: string, name: string) =>
    expect(html.match(/<div class="engagement-context">([\s\S]*?)<\/div>/)![1].replace(/<[^>]+>/g, "").trim()).toBe(`Contract: ${name}`);

  it("reports payments and the documented balance, excluding staff cautions and other invoices",async()=>{
    position.mockResolvedValueOnce([
     {...issued("5000.00","0.00",{payment:"555.00"}),id:"other"},
     {...issued("5000.00","0.00",{payment:"800.15"}),warnings:[paidButOpen]}
    ]);
    await getInvoicePdf(new NextRequest(`http://localhost/api/invoicing/client-invoices/${INVOICE}/pdf`),context);
    expect(position).toHaveBeenCalledWith(ENGAGEMENT);
    const html=renderReportPdfMock.mock.calls[0][0] as string;
    expect(html).toContain("Payments received");
    expect(html).toContain("$800.15");
    expect(html).toContain("Amount due now");
    expect(html).toContain("$4,199.85");
    expect(html).not.toMatch(/marked paid|555.00/);
  });

  it.each([["failed",null],["left this invoice out",[]]])("prints no PDF when the payments read %s",async(_label,read)=>{
    position.mockResolvedValueOnce(read);
    const response=await getInvoicePdf(new NextRequest(`http://localhost/api/invoicing/client-invoices/${INVOICE}/pdf`),context);
    expect(response.status).toBe(500);
    expect((await response.json()).error).toBe("The payments on this invoice could not be read. Try again.");
    expect(renderReportPdfMock).not.toHaveBeenCalled();
  });

  it("prints the invoice as issued for a reader who may not see balances",async()=>{
    position.mockResolvedValueOnce(null);
    restricted.mockResolvedValueOnce(true);
    const response=await getInvoicePdf(new NextRequest(`http://localhost/api/invoicing/client-invoices/${INVOICE}/pdf`),context);
    expect(response.status).toBe(200);
    expect(renderReportPdfMock.mock.calls[0][0]).not.toMatch(/Payments received|Amount due now/);
  });

  // Everyone who can open the project's files can open the bundle, whoever made it.
  it.each(["sent","paid"])("freezes a %s invoice as issued, even for a maker who sees the payments",async(status)=>{
    position.mockResolvedValue([issued("5000.00","0.00",{payment:"800.15"})]);
    engagementSingleMock.mockResolvedValue({data:{id:ENGAGEMENT,title:"On-call modeling",reference_code:"TO-7",not_to_exceed_amount:"10000"},error:null});
    summaryRpcMock.mockResolvedValue(summarySnapshot("10000","5000"));
    countedInvoices=[{id:INVOICE,engagement_id:ENGAGEMENT,status,currency_code:"USD",subtotal_amount:"5000.00"}];
    const read=await invoiceDetailSingleMock();
    invoiceDetailSingleMock.mockResolvedValue({...read,data:{...read.data,status}});
    const direct=await getInvoicePdf(new NextRequest(`http://localhost/api/invoicing/client-invoices/${INVOICE}/pdf`),context);
    expect(direct.status).toBe(200);
    const candidate={sourceId:"invoice_pdfs",recordId:INVOICE} as ProjectEvidenceCandidate;
    const kept=await resolveProjectEvidenceCandidateBytes(await createClientMock(),null,{id:"project",workspace_id:WORKSPACE},candidate);
    expect(kept.filename).toBe("invoice-inv-042-july.pdf");
    const [opened,frozen]=renderReportPdfMock.mock.calls.map(([html])=>html as string);
    const recorded=/Payments received|800\.15|Amount due now|4,199\.85|Billed to date|Contract limit|Remaining|>Paid</;
    expect(opened).toMatch(recorded);
    expect(frozen).not.toMatch(recorded);
    expect(frozen).toContain("Sent");
    expect(frozen).toContain("$5,000.00");
    onlyTheContract(frozen,"On-call modeling (Ref TO-7)");
    expect(position).toHaveBeenCalledTimes(1);
  });

  it("freezes an invoice whose payments cannot be read",async()=>{
    position.mockResolvedValue(null);
    const candidate={sourceId:"invoice_pdfs",recordId:INVOICE} as ProjectEvidenceCandidate;
    await expect(resolveProjectEvidenceCandidateBytes(await createClientMock(),null,{id:"project",workspace_id:WORKSPACE},candidate)).resolves.toMatchObject({contentType:"application/pdf"});
  });

  it("never prints an unsent draft on the client's copy", async () => {
    engagementSingleMock.mockResolvedValueOnce({ data: { id: ENGAGEMENT, title: "On-call modeling", reference_code: null, not_to_exceed_amount: "10000" }, error: null });
    summaryRpcMock.mockResolvedValueOnce(summarySnapshot("10000", "5000", "1234.56"));
    countedInvoices = [
      { id: "a", engagement_id: ENGAGEMENT, status: "sent", currency_code: "USD", subtotal_amount: "5000.00" },
      { id: "b", engagement_id: ENGAGEMENT, status: "draft", currency_code: "USD", subtotal_amount: "1234.56" },
    ];
    await getInvoicePdf(new NextRequest(`http://localhost/api/invoicing/client-invoices/${INVOICE}/pdf`), context);
    const html = renderReportPdfMock.mock.calls[0][0] as string;
    expect(html).toContain("Billed to date $5,000.00 before retention. Contract limit $10,000.00. Remaining $5,000.00.");
    expect(html).not.toMatch(/draft|1,234\.56/i);
  });

  it("returns 401 when unauthenticated", async () => {
    authGetUserMock.mockResolvedValueOnce({ data: { user: null } });

    const response = await getInvoicePdf(
      new NextRequest(`http://localhost/api/invoicing/client-invoices/${INVOICE}/pdf`),
      context
    );

    expect(response.status).toBe(401);
    expect(renderReportPdfMock).not.toHaveBeenCalled();
  });

  it("answers 404 when the invoice is not visible to the caller", async () => {
    invoiceDetailSingleMock.mockResolvedValueOnce({ data: null, error: { message: "0 rows" } });

    const response = await getInvoicePdf(
      new NextRequest(`http://localhost/api/invoicing/client-invoices/${INVOICE}/pdf`),
      context
    );

    expect(response.status).toBe(404);
    expect(renderReportPdfMock).not.toHaveBeenCalled();
  });

  it("refuses when the caller has no membership in the invoice's workspace", async () => {
    membersMaybeSingleMock.mockResolvedValueOnce({ data: null, error: null });

    const response = await getInvoicePdf(
      new NextRequest(`http://localhost/api/invoicing/client-invoices/${INVOICE}/pdf`),
      context
    );

    expect(response.status).toBe(403);
    expect(renderReportPdfMock).not.toHaveBeenCalled();
  });

  it("does not produce a PDF with a truncated line list", async () => {
    lineOrderMock.mockResolvedValueOnce({ data: [{ description: "First", amount: 100 }], count: 2, error: null });
    const response = await getInvoicePdf(new NextRequest(`http://localhost/api/invoicing/client-invoices/${INVOICE}/pdf`), context);
    expect(response.status).toBe(500);
    expect(lineSelectMock).toHaveBeenCalledWith(expect.stringContaining("quantity, unit_label, unit_amount, amount"), { count: "exact" });
    expect(renderReportPdfMock).not.toHaveBeenCalled();
  });

  it("retains exact aggregate cents through artifact assembly and HTML", async () => {
    engagementSingleMock.mockResolvedValueOnce({ data: { id: ENGAGEMENT, title: "Precision fixture", not_to_exceed_amount: "999999999999.99" }, error: null });
    countedInvoices = Array.from({ length: 45 }, () => ({ engagement_id: ENGAGEMENT, status: "sent", subtotal_amount: "999999999999.99", currency_code: "USD" }));
    summaryRpcMock.mockResolvedValueOnce(summarySnapshot("999999999999.99", "44999999999999.55"));
    const response = await getInvoicePdf(new NextRequest(`http://localhost/api/invoicing/client-invoices/${INVOICE}/pdf`), context);
    expect(response.status).toBe(200);
    const html = renderReportPdfMock.mock.calls[0][0] as string;
    expect(html).toContain("Billed to date $44,999,999,999,999.55 before retention. Contract limit $999,999,999,999.99.");
    expect(html).not.toContain("Remaining -");
    expect(summaryRpcMock).toHaveBeenCalledWith("engagement_billed_summaries_v1", { p_workspace_id: WORKSPACE, p_engagement_id: ENGAGEMENT, p_exclude_invoice_id: null });
    expect(invoiceSelectMock).not.toHaveBeenCalledWith("id, status, engagement_id, subtotal_amount, retention_percent, retention_amount, total_amount");
    expect(engagementSelectMock).toHaveBeenCalledWith("id, title, reference_code, not_to_exceed_amount");
  });

  it.each([[null], ["USD"]])("names the contract alone when an older invoice states no currency (other states %s)", async (currency_code) => {
    engagementSingleMock.mockResolvedValueOnce({ data: { id: ENGAGEMENT, title: "Older invoices", not_to_exceed_amount: "10000" }, error: null });
    summaryRpcMock.mockResolvedValueOnce(summarySnapshot("10000", "8000", "30"));
    countedInvoices = [
      { id: "a", engagement_id: ENGAGEMENT, status: "sent", currency_code: null, subtotal_amount: "5000.00" },
      { id: "b", engagement_id: ENGAGEMENT, status: "paid", currency_code, subtotal_amount: "3000.00" },
      { id: "c", engagement_id: ENGAGEMENT, status: "draft", currency_code: null, subtotal_amount: "30.00" },
    ];
    await getInvoicePdf(new NextRequest(`http://localhost/api/invoicing/client-invoices/${INVOICE}/pdf`), context);
    const html = renderReportPdfMock.mock.calls[0][0] as string;
    onlyTheContract(html, "Older invoices");
  });

  it("names the contract alone when its invoices state two currencies", async () => {
    engagementSingleMock.mockResolvedValueOnce({ data: { id: ENGAGEMENT, title: "Two currencies", not_to_exceed_amount: "500" }, error: null });
    summaryRpcMock.mockResolvedValueOnce(summarySnapshot("500", "200", "30"));
    countedInvoices = [
      { id: "a", engagement_id: ENGAGEMENT, status: "sent", currency_code: "USD", subtotal_amount: "100.00" },
      { id: "b", engagement_id: ENGAGEMENT, status: "paid", currency_code: "CAD", subtotal_amount: "100.00" },
      { id: "c", engagement_id: ENGAGEMENT, status: "draft", currency_code: "USD", subtotal_amount: "30.00" },
    ];
    const response = await getInvoicePdf(new NextRequest(`http://localhost/api/invoicing/client-invoices/${INVOICE}/pdf`), context);
    expect(response.status).toBe(200);
    const html = renderReportPdfMock.mock.calls[0][0] as string;
    onlyTheContract(html, "Two currencies");
  });

  it("keeps an invoice artifact usable with an unavailable billed bucket", async () => {
    engagementSingleMock.mockResolvedValueOnce({ data: { id: ENGAGEMENT, title: "Missing fixture", not_to_exceed_amount: "bad" }, error: null });
    countedInvoices = [{ engagement_id: ENGAGEMENT, status: "draft", subtotal_amount: 2, currency_code: "USD" }];
    summaryRpcMock.mockResolvedValueOnce(summarySnapshot("bad", "0", "2", "1"));
    const response = await getInvoicePdf(new NextRequest(`http://localhost/api/invoicing/client-invoices/${INVOICE}/pdf`), context);
    expect(response.status).toBe(200);
    const html = renderReportPdfMock.mock.calls[0][0] as string;
    onlyTheContract(html, "Missing fixture");
  });

  it.each(["pending", "unavailable"])("ESComplete prints the invoice without contract figures when their snapshot is %s", async (state) => {
    summaryRpcMock.mockResolvedValueOnce({ data: null, error: state === "pending" ? {
      code: "PGRST202", message: "Could not find the function public.engagement_billed_summaries_v1(p_engagement_id, p_exclude_invoice_id, p_workspace_id) in the schema cache",
    } : { code: "42501", message: "permission denied for table client_invoices" } });
    const response = await getInvoicePdf(new NextRequest(`http://localhost/api/invoicing/client-invoices/${INVOICE}/pdf`), context);
    expect(response.status).toBe(200);
    const html = renderReportPdfMock.mock.calls[0][0] as string;
    onlyTheContract(html, "On-call modeling (Ref TO-7)");
    expect(summaryRpcMock).toHaveBeenCalledWith("engagement_billed_summaries_v1", { p_workspace_id: WORKSPACE, p_engagement_id: ENGAGEMENT, p_exclude_invoice_id: null });
    expect(engagementEqMock).toHaveBeenCalledWith("id", ENGAGEMENT);
    expect(engagementWorkspaceEqMock).toHaveBeenCalledWith("workspace_id", WORKSPACE);
  });

  it("renders through renderReportPdf and streams application/pdf as an attachment named for the invoice", async () => {
    const response = await getInvoicePdf(
      new NextRequest(`http://localhost/api/invoicing/client-invoices/${INVOICE}/pdf`),
      context
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="invoice-inv-042-july.pdf"');
    expect(response.headers.get("x-openplan-pdf-engine")).toBe("chrome");

    // THE one PDF pipeline: the invoice document goes through renderReportPdf,
    // fed by the HTML builder — no separate rendering path.
    expect(renderReportPdfMock).toHaveBeenCalledTimes(1);
    const [html, options] = renderReportPdfMock.mock.calls[0] as [string, { title: string; generatedAt: string | null }];
    // Its date is the invoice's own. No made-on date, so the same invoice gives the same file.
    expect(html.replace(/<[^>]+>/g, " ")).toMatch(/Invoice date\s+2026-\d\d-\d\d/);
    expect(options.generatedAt).toBeNull();
    expect(html).toContain("INV 042/July");
    expect(html).toContain("Sierra Planning Collective");
    expect(html).toContain("River County RTPA");
    expect(html).toContain("Corridor model calibration");
    expect(options.title).toBe("Invoice INV 042/July");

    const body = new Uint8Array(await response.arrayBuffer());
    expect([...body]).toEqual([0x25, 0x50, 0x44, 0x46]);
  });
});
