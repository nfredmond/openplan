import { beforeEach, describe, expect, it, vi } from "vitest";
import { htmlToPdfBlocks } from "@/lib/reports/pdf-text";
import { writeTextPdf } from "@/lib/reports/pdf-writer";
import { NextRequest } from "next/server";
import { awardTermsFixture, handoffId } from "./fixtures/grants/award-handoff";
import type { AwardTerms } from "@/lib/grants/award-handoff";
import type { CloseableFundingAward } from "@/app/api/funding-awards/[awardId]/award-closure";

/**
 * THE ROUTE THAT ASSEMBLES THE REIMBURSEMENT WORKSHEET.
 *
 * The pure builder is tested next door; what can only be tested HERE is what
 * the route does with reads that fail, and with a caller naming the wrong
 * workspace. One of those is a money-safety rule and the reason this file
 * exists:
 *
 *   A FAILED INVOICE READ MUST NOT PRODUCE A WORKSHEET. A packet reading
 *   "claimed to date $0.00" against a $250,000 award is not a degraded
 *   document — it is a database error wearing an actionable fact, and an
 *   agency would act on it. The route refuses.
 *
 * A cost-ledger failure is deliberately NOT symmetric: it is detail rather than
 * the award position, so the packet still leaves the building with the failure
 * printed on it. That asymmetry is the thing most likely to be "tidied up" by a
 * later edit, so both halves are asserted.
 *
 * A mocked Supabase client cannot catch a missing projection, so the select
 * strings are asserted directly (see `public-engagement-page.test.tsx` for the
 * same technique) — a worksheet that never asked for `paid_date` would render
 * every payment date as unrecorded and be green all the way down.
 */

const createClientMock = vi.fn();
const costRead = vi.fn();
const seen = "2026-01-15T00:00:00.123456+00:00";
const createApiAuditLoggerMock = vi.fn();
const auditWarnMock = vi.fn();
const renderReportPdfMock = vi.fn();
const buildWorksheetHtmlMock = vi.fn();
const authGetUserMock = vi.fn();

vi.mock("@/lib/supabase/server", () => ({ createClient: createClientMock }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/observability/audit", () => ({ createApiAuditLogger: createApiAuditLoggerMock }));
vi.mock("@/lib/reports/pdf", () => ({ renderReportPdf: renderReportPdfMock }));

// The builder is spied, not replaced: the route must be shown to hand it the
// LEDGER's figures. The real implementation still produces the HTML.
vi.mock("@/lib/invoicing/reimbursement-worksheet", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/invoicing/reimbursement-worksheet")>();
  buildWorksheetHtmlMock.mockImplementation(actual.buildReimbursementWorksheetHtml);
  return { ...actual, buildReimbursementWorksheetHtml: buildWorksheetHtmlMock };
});

const { GET } = await import("@/app/api/funding-awards/[awardId]/drawdown-worksheet/route");
const { evaluateFundingAwardCloseoutCoverage } = await import("@/app/api/funding-awards/[awardId]/award-closure");

const AWARD_ID = "11111111-1111-4111-8111-111111111111";
const WORKSPACE_ID = "22222222-2222-4222-8222-222222222222";
const PROJECT_ID = "33333333-3333-4333-8333-333333333333";
const USER_ID = "44444444-4444-4444-8444-444444444444";
const deposit = {
  id: handoffId(503), day: "2026-02-10", kind: "payment", amount: "980.00", disallowed: "20.00",
  withdrawn: false, corrects: null, reference: "Current", note: "Excluded costs",
  recorded_at: "2026-02-10T10:00:00+00:00", line: 1,
};

type TableResult = { data: unknown; error: { message: string } | null; count?: number | null };

/** Every `.select()` string the route issued, by table. */
let selects: Record<string, string[]>;
let selectOptions: Record<string, unknown[]>;
/** Every filter the route applied, by table: `eq:column=value`, `gte:…`, `lte:…`. */
let filters: Record<string, string[]>;
let tableResults: Record<string, TableResult>;

/**
 * A chainable Supabase stand-in that RECORDS what it was asked for.
 *
 * A fake that records nothing proves nothing about a service-role read path —
 * the `.eq()` chain IS the access control here, so it is captured and asserted.
 */
function makeChain(table: string, options?: { count?: string }) {
  const record = (kind: string, column: string, value: unknown) => {
    (filters[table] ??= []).push(`${kind}:${column}=${String(value)}`);
  };
  const result = () => {
    const raw = tableResults[table] ?? { data: [], error: null };
    return { ...raw, count: options?.count === "exact"
      ? Object.hasOwn(raw, "count") ? raw.count : Array.isArray(raw.data) ? raw.data.length : null
      : null };
  };

  const chain: Record<string, unknown> = {
    eq: (column: string, value: unknown) => (record("eq", column, value), chain),
    gte: (column: string, value: unknown) => (record("gte", column, value), chain),
    lte: (column: string, value: unknown) => (record("lte", column, value), chain),
    order: () => Promise.resolve(result()),
    maybeSingle: () => Promise.resolve(result()),
    single: () => Promise.resolve(result()),
    then: (resolve: (value: TableResult) => void) => resolve(result()),
  };
  return chain;
}

function setDefaults() {
  tableResults = {
    funding_awards: {
      data: {
        id: AWARD_ID,
        workspace_id: WORKSPACE_ID,
        project_id: PROJECT_ID,
        title: "Ridge Corridor Safety Improvements",
        spending_status: "active",
        awarded_amount: "250000.00",
        match_amount: "32362.50",
        match_posture: "secured",
      },
      error: null,
    },
    projects: {
      data: { id: PROJECT_ID, workspace_id: WORKSPACE_ID, name: "Ridge Corridor" },
      error: null,
    },
    workspace_members: { data: { workspace_id: WORKSPACE_ID, role: "viewer" }, error: null },
    billing_invoice_records: {
      data: [
        {
          id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          funding_award_id: AWARD_ID, workspace_id: WORKSPACE_ID, project_id: PROJECT_ID,
          updated_at: seen,
          request_receipts: [],
          invoice_number: "RB-2026-001",
          status: "paid",
          amount: "80000.00",
          retention_percent: 5,
          retention_amount: 0,
          invoice_date: "2026-01-15",
          due_date: "2026-02-14",
          paid_date: "2026-02-10",
        },
      ],
      error: null,
    },
    project_spend_entries: {
      data: [
        { id: handoffId(21), project_id: PROJECT_ID, entry_date: "2026-01-08", description: "Traffic counts", vendor_label: "Sierra Counts", amount: "4210.75" },
      ],
      error: null,
    },
    workspaces: {
      data: {
        id: WORKSPACE_ID,
        name: "Sierra Regional Transportation Agency",
        // `home_geography_source` is what makes the row parse at all — a
        // workspace with codes but no source has not stated where it works.
        home_geography_source: "place_boundary",
        home_geography_kind: "county",
        home_geography_ref: "48453",
        home_country_code: "US",
        home_subdivision_code: "TX",
      },
      error: null,
    },
  };
}

const CURRENT_REVISION_ID = handoffId(101);
const NEWER_REVISION_ID = handoffId(102);

/** Synthetic current terms, with their complete immutable source-link set. */
function setManagedTerms(): AwardTerms {
  const award = tableResults.funding_awards.data as Record<string, unknown>;
  Object.assign(award, { current_handoff_revision_id: CURRENT_REVISION_ID, latest_handoff_revision_id: CURRENT_REVISION_ID, currency_code: "USD" });
  const terms = awardTermsFixture();
  terms.ceiling = "250000.00";
  terms.match = "32362.50";
  tableResults.funding_award_handoff_revisions = {
    data: { id: CURRENT_REVISION_ID, award_id: AWARD_ID, workspace_id: WORKSPACE_ID, project_id: PROJECT_ID, terms }, error: null,
  };
  tableResults.funding_award_handoff_sources = {
    data: terms.sources.map((source) => ({ revision_id: CURRENT_REVISION_ID, family: source.family, source_id: source.id })), error: null,
  };
  for (const row of tableResults.billing_invoice_records.data as Record<string, unknown>[]) {
    Object.assign(row, { funding_award_id: AWARD_ID, workspace_id: WORKSPACE_ID, project_id: PROJECT_ID,
      award_handoff_revision_id: CURRENT_REVISION_ID, handoff_applicable_revision_id: null, currency_code: "USD", net_amount: "76000.00", retention_amount: "4000.00" });
  }
  return terms;
}

function recordAuthorization(terms: AwardTerms, state: "authorized" | "not_authorized", amount: string | null) {
  terms.authorization = { state, amount, amountCurrencyCode: amount === null ? null : "USD", sourceId: terms.noticeSourceId,
    unknownReason: "Amount separately assessed", authority: "PRIVATE-AUTHORITY", scope: "PRIVATE-SCOPE", period: "PRIVATE-PERIOD", evidence: "PRIVATE-AUTHORIZATION-PROVISION" };
}

function request(query = `workspaceId=${WORKSPACE_ID}`) {
  return new NextRequest(`http://localhost/api/funding-awards/${AWARD_ID}/drawdown-worksheet?${query}`);
}

function context() {
  return { params: Promise.resolve({ awardId: AWARD_ID }) };
}

/** The HTML the route actually handed the renderer. */
function renderedHtml(): string {
  expect(renderReportPdfMock).toHaveBeenCalled();
  return renderReportPdfMock.mock.calls[0][0] as string;
}

beforeEach(() => {
  vi.clearAllMocks();
  selects = {};
  selectOptions = {};
  filters = {};
  setDefaults();
  costRead.mockResolvedValue({ data: null, error: { message: "schema unavailable" } });

  authGetUserMock.mockResolvedValue({ data: { user: { id: USER_ID } } });
  createClientMock.mockResolvedValue({
    rpc: costRead,
    auth: { getUser: authGetUserMock },
    from: (table: string) => ({
      select: (columns: string, options?: { count?: string }) => {
        (selects[table] ??= []).push(columns);
        (selectOptions[table] ??= []).push(options);
        return makeChain(table, options);
      },
    }),
  });
  createApiAuditLoggerMock.mockReturnValue({
    info: vi.fn(),
    warn: auditWarnMock,
    error: vi.fn(),
  });
  renderReportPdfMock.mockResolvedValue({
    bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
    engine: "chrome",
    pageCount: null,
    disclosure: null,
  });
});

describe("GET the reimbursement worksheet", () => {
  const costs = {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", seen, gross: "80000.00", status: "paid",
    canEdit: false, canRelease: false, readOnly: null, costs: [], history: [],
  };

  it("separates listed costs and the unlisted balance from all period spending", async () => {
    const row = { id: handoffId(21), description: "Survey <A>", day: "2025-12-15", vendor: "R & D" };
    costRead.mockResolvedValue({ data: [{ ...costs,
      history: [{ ...row, amount: "60.01", cost: "100", at: seen, kind: "link" }],
      costs: [{ ...row, amount: "59", held: "60.01", contract: false, unavailable: null }],
    }] });
    await GET(request(), context());
    expect(costRead).toHaveBeenCalledWith("read_request_costs", { p_invoices: [costs.id], p_picker: false });
    const [requests, period] = renderedHtml().split("Recorded project costs in this period");
    expect(requests).toContain("Costs in request RB-2026-001");
    expect(requests).toContain("Survey &lt;A&gt;");
    expect(requests).toContain("Claimed more than the recorded cost");
    expect(requests).toContain("Not linked to a cost: $79,939.99");
    expect(period).toContain("The project ledger covers all costs entered for this period. A request may claim only part of them.");
    expect(period).toContain("$4,210.75");
    expect(period).not.toContain("$4,270.76");
    const { bytes } = writeTextPdf({ title: "Cost worksheet", generatedAt: null, blocks: htmlToPdfBlocks(renderedHtml()) });
    const printed = new TextDecoder().decode(bytes);
    expect(printed).toContain("$79,939.99");
    expect(printed).toContain("$60.01");
    expect(printed).toContain("$4,210.75");
  });

  it("leaves a request with no listed costs alone", async () => {
    costRead.mockResolvedValue({ data: [costs] });
    await GET(request(), context());
    expect(renderedHtml()).not.toMatch(/Costs in request|Not linked to a cost|could not be loaded/);
  });

  it.each([null, [], [{ ...costs, seen: "changed" }]])("discloses an unavailable or stale request list", async data => {
    costRead.mockResolvedValue({ data });
    await GET(request(), context());
    expect(renderedHtml()).toContain("Costs listed on requests could not be loaded.");
  });

  it("returns the packet as a PDF attachment", async () => {
    const response = await GET(request(), context());

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("content-disposition")).toContain(
      "reimbursement-worksheet-ridge-corridor-safety-improvements.pdf"
    );
    expect(renderReportPdfMock.mock.calls[0][1]).toMatchObject({
      title: "Reimbursement worksheet",
    });
  });

  /**
   * The per-page footer is the ONLY disclaimer that reaches every page of the
   * built-in tier — the HTML's `position: fixed` page-footer is a Chrome-only
   * mechanism, so a Chrome-less self-hosted deployment printed middle pages of
   * claim figures with nothing saying who produced them. The route must hand
   * the renderer the DISCLAIMER, not the document title.
   */
  it("feeds the renderer the disclaimer as its per-page footer, not the document title", async () => {
    await GET(request(), context());

    // Imported here, not at the top: this module is mocked by a factory above,
    // and a static import would evaluate it before the mock exists.
    const { WORKSHEET_DOCUMENT_TITLE, WORKSHEET_FOOTER_NOTE } = await import(
      "@/lib/invoicing/reimbursement-worksheet"
    );

    const options = renderReportPdfMock.mock.calls[0][1] as { footerLabel?: string };
    expect(options.footerLabel).toContain(`${WORKSHEET_FOOTER_NOTE} | Ridge`);
    // SHA-256 of the documented domain and synthetic award UUID, first 12 hex digits.
    expect(options.footerLabel).toMatch(/\[B3537BBB273E\] Open$/);
    expect(options.footerLabel).not.toContain(AWARD_ID);
    expect(options.footerLabel).not.toBe(WORKSHEET_DOCUMENT_TITLE);
    expect(options.footerLabel).toMatch(/not a funder's form/i);
  });

  it.each([
    ["active", " Open"], ["delayed", " Open"], ["not_started", " Open"],
    ["fully_spent", " Closed"], [null, ""], ["unknown", ""],
  ])("prints only the recorded spending status for %s and requests its source", async (status, label) => {
    const award = tableResults.funding_awards.data as Record<string, unknown>;
    award.spending_status = status;
    await GET(request(), context());
    const fields = selects.funding_awards[0].split(",").map((field) => field.trim());
    expect(fields).toEqual(expect.arrayContaining(["id", "title", "spending_status"]));
    const footer = renderReportPdfMock.mock.calls[0][1].footerLabel as string;
    expect(footer.slice(footer.lastIndexOf("["))).toBe(`[B3537BBB273E]${label}`);
  });

  it("distinguishes duplicate award titles and keeps a reference through a rename", async () => {
    await GET(request(), context());
    const first = renderReportPdfMock.mock.calls.at(-1)![1].footerLabel as string;
    const award = tableResults.funding_awards.data as Record<string, unknown>;
    const secondId = "55555555-5555-4555-8555-555555555555";
    award.id = secondId;
    (tableResults.billing_invoice_records.data as Record<string, unknown>[])[0].funding_award_id = secondId;
    await GET(new NextRequest(`http://localhost/api/funding-awards/${secondId}/drawdown-worksheet?workspaceId=${WORKSPACE_ID}`), {
      params: Promise.resolve({ awardId: secondId }),
    });
    const second = renderReportPdfMock.mock.calls.at(-1)![1].footerLabel as string;
    expect(second).toMatch(/\[5DA29637991F\] Open$/);
    expect(second).not.toBe(first);
    expect(second).not.toContain(secondId);

    award.title = "Renamed canal bank award";
    await GET(new NextRequest(`http://localhost/api/funding-awards/${secondId}/drawdown-worksheet?workspaceId=${WORKSPACE_ID}`), {
      params: Promise.resolve({ awardId: secondId }),
    });
    const renamed = renderReportPdfMock.mock.calls.at(-1)![1].footerLabel as string;
    expect(renamed).toMatch(/\[5DA29637991F\] Open$/);
    expect(renamed).toContain("Renamed");
    expect(renderReportPdfMock.mock.calls.at(-1)![0]).toContain("Renamed canal bank award");
  });

  it("keeps unbounded award titles and private records out of repeated renderer text", async () => {
    const award = tableResults.funding_awards.data as Record<string, unknown>;
    const title = "Canal bank ".repeat(1000) + "FULL-ORIGINAL-TITLE-END";
    award.title = title;
    award.notes = "PRIVATE-AWARD-NOTE";
    award.closure_note = "PRIVATE-CLOSURE-NOTE";
    await GET(request(), context());
    const options = renderReportPdfMock.mock.calls.at(-1)![1] as { title: string; footerLabel: string };
    expect(options.title).toBe("Reimbursement worksheet");
    expect(options.footerLabel.length).toBeLessThan(140);
    expect(options.footerLabel).not.toContain(AWARD_ID);
    expect(options.footerLabel).not.toContain("PRIVATE-");
    expect(options.footerLabel).toContain("Canal bank");
    expect(options.footerLabel).toMatch(/\[B3537BBB273E\] Open$/);
    expect(renderedHtml()).toContain(title);
  });

  const original = { ...deposit, amount: "400.00", disallowed: "0.00", reference: "Superseded" };
  const withdrawal = { ...original, id: handoffId(504), corrects: original.id, withdrawn: true, reason: "Wrong request" };

  describe("worksheet and close-out on the same receipt history", () => {
    const payment = { ...deposit, amount: "880.00" };
    const release = { ...payment, id: handoffId(505), kind: "retention", amount: "100.00", disallowed: "0.00" };
    const firstRelease = { ...release, amount: "50.00", reference: "EFT-571" };
    const secondRelease = { ...firstRelease, id: handoffId(511), amount: "50", reference: "eft-571" };
    const revision = { ...secondRelease, corrects: firstRelease.id, reason: "Bank statement correction" };
    const withdrawn = { ...payment, id: handoffId(506), corrects: payment.id, withdrawn: true, reason: "Wrong request" };
    const corrected = { ...payment, id: handoffId(507), corrects: payment.id, reason: "Bank adjustment" };
    const denial = { ...payment, id: handoffId(508), amount: "0.00", day: "2026-02-12" };
    const earlier = { ...payment, id: handoffId(509), amount: "400", disallowed: "0", day: "2026-02-09" };
    const balance = { ...payment, amount: "480" };
    const paid = { status: "paid", amount: "1000", retention_amount: "100", retention_percent: 0, paid_date: payment.day };
    const open = { ...paid, status: "approved_for_payment", paid_date: null };

    function setClaim(invoice: object) {
      const award = tableResults.funding_awards.data as CloseableFundingAward;
      award.awarded_amount = 1000;
      const [row] = tableResults.billing_invoice_records.data as Record<string, unknown>[];
      Object.assign(row, invoice);
      if (row.paid_date === undefined) delete row.paid_date;
      return award;
    }

    const invalid = [
      ["correction without a target", paid, [{ ...firstRelease, amount: "40" }, { ...revision, amount: "60", corrects: null }]],
      ["duplicate active release", paid, [firstRelease, secondRelease]],
      ["duplicate with a different disallowance", paid, [{ ...firstRelease, amount: "40" }, { ...secondRelease, amount: "40", disallowed: "20" }]],
      ["release replacing payment", paid, [payment, { ...release, corrects: payment.id, reason: "Changed" }]],
      ["payment replacing release", paid, [release, { ...payment, corrects: release.id, reason: "Changed" }]],
      ["withdrawal amount", paid, [payment, { ...withdrawn, amount: "300.00" }]],
      ["withdrawal disallowance", paid, [payment, { ...withdrawn, disallowed: "19.99" }]],
      ["withdrawal day", paid, [payment, { ...withdrawn, day: "2026-02-09" }]],
      ["withdrawal reference", paid, [payment, { ...withdrawn, reference: "Other" }]],
      ["withdrawal note", paid, [payment, { ...withdrawn, note: "Other" }]],
      ["unexplained correction", paid, [payment, { ...corrected, reason: " " }]],
      ["unexplained denial", paid, [{ ...payment, note: null }]],
      ["full denial with released retention", paid, [{ ...payment, amount: "0", disallowed: "900" }, release]],
      ["empty receipt", open, [{ ...payment, amount: "0", disallowed: "0.00" }]],
      ["empty superseded receipt", paid, [{ ...payment, amount: "0", disallowed: "0" }, corrected]],
      ["earlier paid date", { ...paid, paid_date: "2026-02-09" }, [payment, release]],
      ["later paid date", { ...paid, paid_date: denial.day }, [{ ...payment, disallowed: "0" }, denial]],
      ["null paid date", { ...paid, paid_date: null }, [payment]],
      ["missing selected paid date", { ...paid, paid_date: undefined }, [payment]],
      ["payment before invoice", open, [{ ...earlier, day: "2026-01-14" }]],
      ["release before last payment", paid, [payment, { ...release, day: earlier.day }]],
      ["release before manual payment", paid, [{ ...release, day: earlier.day }]],
    ] as const;

    it.each(invalid)("refuses %s before HTML or PDF assembly", async (_label, invoice, request_receipts) => {
      setClaim({ ...invoice, request_receipts });
      expect((await GET(request(), context())).status).toBe(503);
      expect(buildWorksheetHtmlMock).not.toHaveBeenCalled();
      expect(renderReportPdfMock).not.toHaveBeenCalled();
    });

    it.each(invalid)("withholds close-out coverage on %s", async (_label, invoice, request_receipts) => {
      const award = setClaim({ ...invoice, request_receipts });
      const result = await evaluateFundingAwardCloseoutCoverage({ supabase: await createClientMock(), award });
      expect(result).toMatchObject({ outcome: "read_failed", code: "incomplete_invoice_read" });
      expect(result).not.toHaveProperty("coverage");
    });

    it.each([
      ["independent payment and release", paid, [payment, release], 980, 0],
      ["release listed first", paid, [release, payment], 980, 0],
      ["last positive payment listed first", paid, [balance, earlier], 880, 100],
      ["last positive payment listed last", paid, [earlier, balance], 880, 100],
      ["undated one-step payment", { ...paid, paid_date: null }, [], 900, 100],
      ["manual payment and release", paid, [release], 1000, 0],
      ["same reference after correction", paid, [revision, firstRelease], 950, 50],
      ["same reference with different amounts", paid, [{ ...firstRelease, amount: "40" }, { ...secondRelease, amount: "60" }], 1000, 0],
      ["different references", paid, [firstRelease, { ...secondRelease, reference: "EFT-572" }], 1000, 0],
      ["unreferenced releases", paid, [{ ...firstRelease, reference: null }, { ...secondRelease, reference: null }], 1000, 0],
      ["denied retention", paid, [{ ...release, amount: "0", disallowed: "100" }], 900, 0],
      ["fully retained claim", { ...paid, retention_amount: "1000" }, [], 0, 1000],
      ["zero claim", { ...paid, amount: "0", retention_amount: "0" }, [], 0, 0],
      ["partial payment", open, [original], 0, 0],
      ["partial denial", open, [denial], 0, 0],
      ["withdrawal before rejection", { ...open, status: "rejected" }, [withdrawal, original], 0, 0],
      ["manual payment after withdrawal", paid, [original, withdrawal], 900, 100],
      ["replacement in the same save", paid, [withdrawn, payment, { ...balance, amount: "900", disallowed: "0", id: handoffId(510) }], 900, 100],
      ["corrected payment", paid, [corrected, { ...payment, day: "2026-02-11", amount: "900", disallowed: "0" }], 880, 100],
      ["later denial and release", paid, [denial, { ...payment, disallowed: "0" }, { ...release, day: denial.day }], 980, 0],
      ["decimal percentage", { ...paid, amount: "1280.15", retention_amount: "0", retention_percent: "10" },
        [{ ...payment, amount: "1152.13", disallowed: "0" }], 1152.13, 128.02],
    ] as const)("agrees on cash and retention for %s", async (_label, invoice, request_receipts, cash, held) => {
      const award = setClaim({ ...invoice, request_receipts });
      expect((await GET(request(), context())).status).toBe(200);
      expect(buildWorksheetHtmlMock.mock.calls[0][0].ledger).toMatchObject({ paidToDate: cash, retentionHeld: held });
      expect(renderReportPdfMock).toHaveBeenCalledOnce();
      const result = await evaluateFundingAwardCloseoutCoverage({ supabase: await createClientMock(), award });
      expect(result).toMatchObject({
        outcome: "evaluated", coverage: { paidAmount: cash, retentionHeld: held },
        earned: cash === 1000, reconcilable: cash < 1000 && held === 0 && invoice.status !== "approved_for_payment",
      });
    });
  });

  describe.each(["ordinary", "managed"])("%s receipt history", (kind) => {
    it.each([
      ["omitted", undefined], ["null", null], ["non-array", {}], ["partial row", [{ id: deposit.id }]],
      ["missing denial", [{ ...deposit, disallowed: undefined }]],
      ["invalid amount", [{ ...deposit, amount: "980.001" }]],
      ["invalid withdrawal", [{ ...deposit, withdrawn: "false" }]],
      ["partial settlement", [{ ...deposit, amount: "400" }]],
      ["unknown kind", [{ ...deposit, kind: "other" }]],
      ["invalid day", [{ ...deposit, day: "2026-02-30" }]],
      ["duplicate", [deposit, deposit]],
      ["missing original", [{ ...deposit, corrects: handoffId(504), reason: "Updated amount" }]],
    ] as const)("refuses %s on a later invoice before assembly", async (_label, history) => {
      const invoices = tableResults.billing_invoice_records.data as Record<string, unknown>[];
      const second: Record<string, unknown> = { ...invoices[0], id: handoffId(505) };
      invoices.push(second);
      if (kind === "managed") setManagedTerms();
      Object.assign(second, { amount: "1000", net_amount: "1000", retention_amount: 0, retention_percent: 0 });
      if (history === undefined) delete second.request_receipts;
      else second.request_receipts = history;
      expect((await GET(request(), context())).status).toBe(503);
      expect(buildWorksheetHtmlMock).not.toHaveBeenCalled();
      expect(renderReportPdfMock).not.toHaveBeenCalled();
    });
  });

  it.each(["award_handoff_revision_id", "handoff_applicable_revision_id"])(
    "refuses a deposit on a request bound through %s before reporting the full net as paid", async field => {
      setManagedTerms();
      const [invoice] = tableResults.billing_invoice_records.data as Record<string, unknown>[];
      Object.assign(invoice, {
        award_handoff_revision_id: null, [field]: CURRENT_REVISION_ID,
        amount: "1000", net_amount: "1000", retention_amount: 0, retention_percent: 0, request_receipts: [deposit],
      });
      expect((await GET(request(), context())).status).toBe(503);
      expect(selects.billing_invoice_records[0].split(", ")).toContain(field);
      expect(buildWorksheetHtmlMock).not.toHaveBeenCalled();
      expect(renderReportPdfMock).not.toHaveBeenCalled();
    },
  );

  it("keeps a deposit predating the award terms outside the managed total", async () => {
    setManagedTerms();
    const [invoice] = tableResults.billing_invoice_records.data as Record<string, unknown>[];
    Object.assign(invoice, {
      award_handoff_revision_id: null, amount: "1000", net_amount: "1000",
      retention_amount: 0, retention_percent: 0, request_receipts: [deposit],
    });
    expect((await GET(request(), context())).status).toBe(200);
    expect(buildWorksheetHtmlMock.mock.calls[0][0].ledger.managed.invoices.state).toBe("unassessed");
  });

  it("rejects a receipt repeated on two different requests", async () => {
    const invoices = tableResults.billing_invoice_records.data as Record<string, unknown>[];
    Object.assign(invoices[0], { amount: "1000", retention_percent: 0, request_receipts: [deposit] });
    invoices.push({ ...invoices[0], id: handoffId(505) });
    expect((await GET(request(), context())).status).toBe(503);
    expect(renderReportPdfMock).not.toHaveBeenCalled();
  });

  it.each([
    ["settlement", "paid", 0, [
      { ...deposit, corrects: handoffId(504), reason: "Costs excluded" },
      { ...deposit, id: handoffId(504), amount: "1000", disallowed: "0", reference: "Superseded" },
    ], 980, "$980.00", 980, 0, "Not paid by the funder $20.00"],
    ["partial deposit", "approved_for_payment", 0, [{ ...deposit, amount: "400", disallowed: "0" }],
      0, "$0.00", 400, 600, "Still due $600.00"],
    ["retention release", "paid", 100, [
      { ...deposit, amount: "400", disallowed: "0" },
      { ...deposit, id: handoffId(506), amount: "500", disallowed: "0" },
      { ...deposit, id: handoffId(504), kind: "retention", amount: "100", disallowed: "0" },
    ], 1000, "$1,000.00", 1000, 0, "Released retention"],
    ["manual payment after withdrawal", "paid", 0, [original, withdrawal],
      1000, "$1,000.00", 1000, 0, "Received so far $1,000.00"],
  ] as const)("prints the claim, settled total and detail for a %s", async (_label, status, retention, history, paid, printedPaid, received, due, detail) => {
    const [invoice] = tableResults.billing_invoice_records.data as Record<string, unknown>[];
    Object.assign(invoice, { amount: "1000", retention_percent: 0, retention_amount: retention,
      status, paid_date: status === "paid" ? deposit.day : null, request_receipts: history });
    expect((await GET(request(), context())).status).toBe(200);
    expect(buildWorksheetHtmlMock.mock.calls[0][0].ledger).toMatchObject({
      claimedGrossToDate: 1000, paidToDate: paid, retentionHeld: 0,
      lines: [{ deposits: { received, stillDue: due } }],
    });
    const html = renderedHtml();
    const paidRow = html.split("Paid to date (net of retention)")[1].split("</tr>")[0];
    expect(paidRow).toContain(printedPaid);
    expect(html).toContain(detail);
    expect(html).not.toContain("Superseded");
  });

  it.each(["CAD", "USD", "ZZZ"])("checks the award's %s currency before printing a USD deposit", async currency_code => {
    Object.assign(tableResults.funding_awards.data as object, { currency_code });
    const invoices = tableResults.billing_invoice_records.data as Record<string, unknown>[];
    Object.assign(invoices[0], { currency_code: "USD", request_receipts: [{
      ...deposit, amount: "76000", disallowed: "0",
    }] });
    const response = await GET(request(), context());
    expect(selects.funding_awards[0].split(", ")).toContain("currency_code");
    expect(response.status).toBe(422);
    expect((await response.json()).error).toContain("US dollars");
    expect(renderReportPdfMock).not.toHaveBeenCalled();
  });

  it("withholds the ordinary worksheet when a payment is in another currency", async () => {
    const invoices = tableResults.billing_invoice_records.data as Record<string, unknown>[];
    invoices.push({ ...invoices[0], id: handoffId(501), invoice_number: "CAD-40", currency_code: "CAD", amount: "40.00" });
    const response = await GET(request(), context());
    expect(response.status).toBe(422);
    expect((await response.json()).error).toContain("US dollars");
    expect(renderReportPdfMock).not.toHaveBeenCalled();
  });

  it("asks the database for every column the ledger needs, including the payment date", async () => {
    await GET(request(), context());

    const invoiceSelect = selects.billing_invoice_records?.[0] ?? "";
    expect(invoiceSelect.split(", ")).toContain("request_receipts:request_receipt_history");
    for (const column of ["amount", "retention_percent", "retention_amount", "status", "paid_date", "over_ceiling_note"]) {
      expect(invoiceSelect, `the invoice read never asked for ${column}`).toContain(column);
    }
    // Scoped to THIS award, not to the workspace's whole register.
    expect(filters.billing_invoice_records).toContain(`eq:funding_award_id=${AWARD_ID}`);
  });

  describe("requests that start before the award's obligated date", () => {
    const early = /before the award was obligated on/;
    const obligate = (on: string | null) => {
      (tableResults.funding_awards.data as Record<string, unknown>).obligated_on = on;
    };
    const invoices = () => tableResults.billing_invoice_records.data as Record<string, unknown>[];

    it.each([["an ordinary", false], ["a version-bound", true]])("names them with both dates on %s award's worksheet", async (_kind, managed) => {
      obligate("2026-03-01");
      Object.assign(invoices()[0], { period_start: "2026-01-01", period_end: "2026-01-31", invoice_date: "2026-04-05" });
      invoices().push(
        { ...invoices()[0], id: handoffId(601), invoice_number: "RB-2026-002", status: "submitted", period_start: null, invoice_date: "2026-02-10", paid_date: null },
        { ...invoices()[0], id: handoffId(602), invoice_number: "RB-2026-003", status: "rejected", period_start: "2026-02-01" },
        { ...invoices()[0], id: handoffId(603), invoice_number: "RB-2026-004", status: "draft", period_start: "2026-03-01", paid_date: null },
      );
      if (managed) setManagedTerms();
      expect((await GET(request(), context())).status).toBe(200);
      expect(selects.billing_invoice_records[0].split(", ")).toContain("period_start");
      const html = renderedHtml();
      expect(html).toContain(
        "<li>2 requests start before the award was obligated on 2026-03-01: RB-2026-001 (period starts 2026-01-01); RB-2026-002 (dated 2026-02-10). The agreement decides whether their costs qualify.</li>"
      );
      expect(html).not.toMatch(/ineligible/i);
    });

    it("names a single request in the singular", async () => {
      obligate("2026-03-01");
      invoices()[0].period_start = "2026-02-28";
      await GET(request(), context());
      expect(renderedHtml()).toContain(
        "1 request starts before the award was obligated on 2026-03-01: RB-2026-001 (period starts 2026-02-28). The agreement decides whether its costs qualify."
      );
    });

    it.each([
      ["starts on the obligated date", "2026-03-01", { period_start: "2026-03-01", invoice_date: "2026-01-15" }],
      ["was rejected", "2026-03-01", { period_start: "2026-01-01", status: "rejected" }],
      ["is on an award with no obligated date", null, { period_start: "2026-01-01" }],
    ])("prints no line for a request that %s", async (_why, on, fields) => {
      obligate(on);
      Object.assign(invoices()[0], fields);
      expect((await GET(request(), context())).status).toBe(200);
      expect(renderedHtml()).not.toMatch(early);
    });
  });

  it("carries dedicated ceiling explanations from the database into the rendered packet", async () => {
    const invoice = (tableResults.billing_invoice_records.data as Record<string, unknown>[])[0];
    invoice.over_ceiling_note = "Dedicated <amendment> evidence";
    invoice.notes = "PRIVATE general note";
    const response = await GET(request(), context());
    expect(response.status).toBe(200);
    expect(buildWorksheetHtmlMock.mock.calls[0][0].ledger.lines[0].overCeilingNote).toBe("Dedicated <amendment> evidence");
    expect(renderedHtml()).toContain("Dedicated &lt;amendment&gt; evidence");
    expect(renderedHtml()).not.toContain("PRIVATE general note");
  });

  it("refuses a packet when the dedicated ceiling evidence column is unavailable", async () => {
    tableResults.billing_invoice_records = { data: null, error: { message: "column billing_invoice_records.over_ceiling_note does not exist" } };
    const response = await GET(request(), context());
    expect(response.status).toBe(503);
    expect(renderReportPdfMock).not.toHaveBeenCalled();
    for (const columns of selects.billing_invoice_records) expect(columns.split(", ")).toContain("over_ceiling_note");
  });

  it("hands the builder the ledger's own figures", async () => {
    await GET(request(), context());

    const data = buildWorksheetHtmlMock.mock.calls[0][0];
    // 80,000 gross at 5% -> 4,000 retention, 76,000 net, and it is paid.
    expect(data.ledger.claimedGrossToDate).toBe(80000);
    expect(data.ledger.paidToDate).toBe(76000);
    expect(data.ledger.retentionHeld).toBe(4000);
    expect(data.ledger.recordedAwardCeiling).toBe(250000);
    expect(data.ledger.remainingAgainstCeiling).toBe(170000);
    expect(renderedHtml()).toContain("$170,000.00");
  });

  it("scopes the project cost ledger to the requested period", async () => {
    await GET(request(`workspaceId=${WORKSPACE_ID}&periodStart=2026-01-01&periodEnd=2026-02-28`), context());

    expect(selects.project_spend_entries).toEqual(["id, project_id, entry_date, description, vendor_label, amount"]);
    expect(selectOptions.project_spend_entries).toEqual([{ count: "exact" }]);
    expect(renderedHtml()).toContain("Traffic counts");
    expect(renderedHtml()).toContain("$4,210.75");
    expect(filters.project_spend_entries).toEqual(
      expect.arrayContaining([
        `eq:project_id=${PROJECT_ID}`,
        "gte:entry_date=2026-01-01",
        "lte:entry_date=2026-02-28",
      ])
    );
  });

  it("binds the reimbursement process from the workspace's own geography", async () => {
    await GET(request(), context());
    const data = buildWorksheetHtmlMock.mock.calls[0][0];
    // A Texas workspace is COVERED by the nationwide tier — a real match, so
    // nothing is disclosed as assumed.
    expect(data.profile.selection).toBe("jurisdiction_matched");
    expect(renderedHtml()).not.toContain("This process was not chosen for this workspace.");
  });

  it("discloses the interim default when the workspace has not said where it works", async () => {
    tableResults.workspaces = {
      data: { id: WORKSPACE_ID, name: "Sierra Regional Transportation Agency" },
      error: null,
    };

    const response = await GET(request(), context());

    expect(response.status).toBe(200);
    expect(buildWorksheetHtmlMock.mock.calls[0][0].profile.selection).toBe("interim_unconfigured_default");
    expect(renderedHtml()).toContain("This process was not chosen for this workspace.");
  });

  it("says so on the packet when the workspace row itself could not be read", async () => {
    tableResults.workspaces = { data: null, error: { message: "connection reset by peer" } };

    const response = await GET(request(), context());

    // A packet without the workspace's name is degraded, not wrong — but the
    // degradation is disclosed rather than silently shown as the default.
    expect(response.status).toBe(200);
    expect(renderedHtml()).toContain("could not be read, so the reimbursement process shown is the interim default");
  });
});

describe("a failed read never becomes a zero", () => {
  it("REFUSES rather than rendering a worksheet of zeros when the invoice read fails", async () => {
    tableResults.billing_invoice_records = { data: null, error: { message: "connection reset by peer" } };

    const response = await GET(request(), context());

    expect(response.status).toBe(500);
    expect(renderReportPdfMock).not.toHaveBeenCalled();
    await expect(response.json()).resolves.toMatchObject({
      error: expect.stringContaining("no worksheet can be produced"),
    });
  });

  it("calls an unapplied migration a setup gap (503), not a fault (500)", async () => {
    tableResults.billing_invoice_records = {
      data: null,
      error: { message: 'column billing_invoice_records.funding_award_id does not exist' },
    };

    const response = await GET(request(), context());

    expect(response.status).toBe(503);
    expect(renderReportPdfMock).not.toHaveBeenCalled();
  });

  it.each([
    ["a deposit", deposit, 200],
    ["only a disallowance", { ...deposit, amount: "0", disallowed: "1000" }, 503],
  ] as const)("retries WITHOUT paid_date when the column does not exist and the claim has %s", async (_label, receipt, status) => {
    // Only an older deployment missing the payment date takes this fallback.
    const [invoice] = tableResults.billing_invoice_records.data as Record<string, unknown>[];
    delete invoice.paid_date;
    Object.assign(invoice, { amount: "1000", retention_percent: 0, request_receipts: [receipt] });
    let call = 0;
    createClientMock.mockResolvedValue({
      auth: { getUser: authGetUserMock },
      from: (table: string) => ({
        select: (columns: string, options?: { count?: string }) => {
          (selects[table] ??= []).push(columns);
          (selectOptions[table] ??= []).push(options);
          if (table === "billing_invoice_records") {
            call += 1;
            if (call === 1) {
              tableResults.billing_invoice_records = {
                data: null,
                error: { message: 'column billing_invoice_records.paid_date does not exist' },
              };
            } else {
              tableResults.billing_invoice_records = { data: [invoice], error: null };
            }
          }
          return makeChain(table, options);
        },
      }),
    });

    const response = await GET(request(), context());

    expect(response.status).toBe(status);
    expect(selects.billing_invoice_records?.[0]).toContain("paid_date");
    expect(selects.billing_invoice_records?.[1]).not.toContain("paid_date");
    expect(selects.billing_invoice_records?.[1].split(", ")).toContain("over_ceiling_note");
    expect(selects.billing_invoice_records?.[1].split(", ")).toEqual(expect.arrayContaining(["rejection_reason", "resubmits_invoice_id", "request_receipts:request_receipt_history"]));
    if (status === 503) {
      expect(buildWorksheetHtmlMock).not.toHaveBeenCalled();
      expect(renderReportPdfMock).not.toHaveBeenCalled();
      return;
    }
    expect(renderedHtml()).toContain("Payment dates are unavailable on this installation.");
    expect(buildWorksheetHtmlMock.mock.calls[0][0].ledger.paidToDate).toBe(980);
    expect(renderedHtml()).not.toContain("OpenPlan does not record a payment date");
  });

  it("does NOT retry a permission failure as if it were a pending migration", async () => {
    tableResults.billing_invoice_records = {
      data: null,
      error: { message: "permission denied for table billing_invoice_records" },
    };

    const response = await GET(request(), context());

    expect(response.status).toBe(500);
    // One read, not two: a refusal must not be papered over by a narrower retry.
    expect(selects.billing_invoice_records).toHaveLength(1);
  });

  it("still produces the packet when the COST ledger fails, with the failure printed on it", async () => {
    tableResults.project_spend_entries = { data: null, error: { message: "connection reset by peer" } };

    const response = await GET(request(), context());

    expect(response.status).toBe(200);
    const html = renderedHtml();
    expect(html).toContain("could not be read");
    expect(html).toContain("This is not a statement that no costs were recorded.");
    expect(html).not.toContain("No cost entries recorded for this period.");
  });

  it("marks project costs unassessed when a retained handoff lacks cost-to-version links", async () => {
    const award = tableResults.funding_awards.data as Record<string, unknown>;
    award.latest_handoff_revision_id = "55555555-5555-4555-8555-555555555555";
    const response = await GET(request(), context());
    expect(response.status).toBe(200);
    expect(buildWorksheetHtmlMock.mock.calls[0][0].costs).toMatchObject({ ok: false, pending: false, unassessed: true });
    expect(renderedHtml()).toContain("applicability to this claim is unassessed");
    expect(renderedHtml()).not.toContain("cost ledger could not be read");
  });
});

describe("who may read a worksheet", () => {
  it("rejects an unauthenticated caller", async () => {
    authGetUserMock.mockResolvedValue({ data: { user: null } });
    const response = await GET(request(), context());
    expect(response.status).toBe(401);
  });

  it("answers 'not found' when the caller names a different workspace", async () => {
    // Which awards exist elsewhere is not this caller's business, so the answer
    // is 404 rather than a 403 that confirms the award exists.
    const response = await GET(request("workspaceId=99999999-9999-4999-8999-999999999999"), context());
    expect(response.status).toBe(404);
    expect(renderReportPdfMock).not.toHaveBeenCalled();
  });

  it("refuses a non-member", async () => {
    tableResults.workspace_members = { data: null, error: null };
    const response = await GET(request(), context());
    expect(response.status).toBe(403);
    expect(renderReportPdfMock).not.toHaveBeenCalled();
  });

  it("lets a viewer read one — a worksheet is a read, not a write", async () => {
    tableResults.workspace_members = { data: { workspace_id: WORKSPACE_ID, role: "viewer" }, error: null };
    const response = await GET(request(), context());
    expect(response.status).toBe(200);
  });

  it("rejects a malformed period instead of guessing at one", async () => {
    const response = await GET(request(`workspaceId=${WORKSPACE_ID}&periodStart=January`), context());
    expect(response.status).toBe(400);
  });

  it("rejects a period whose start falls after its end", async () => {
    const response = await GET(
      request(`workspaceId=${WORKSPACE_ID}&periodStart=2026-06-01&periodEnd=2026-01-01`),
      context()
    );
    expect(response.status).toBe(400);
  });

  it("requires the workspace to be named at all", async () => {
    const response = await GET(request(""), context());
    expect(response.status).toBe(400);
  });
});


describe("complete worksheet invoice inputs", () => {
  it("requests exact counts and the managed invoice identity fields", async () => {
    expect((await GET(request(), context())).status).toBe(200);
    expect(selectOptions.billing_invoice_records).toEqual([{ count: "exact" }]);
    for (const field of ["award_handoff_revision_id", "currency_code", "handoff_applicable_revision_id"]) {
      expect(selects.billing_invoice_records[0].split(", ")).toContain(field);
    }
    expect(filters.billing_invoice_records).toContain(`eq:funding_award_id=${AWARD_ID}`);
  });
  it("refuses a capped or unavailable invoice count before rendering money", async () => {
    tableResults.billing_invoice_records.count = 2;
    expect((await GET(request(), context())).status).toBe(503);
    expect(renderReportPdfMock).not.toHaveBeenCalled();
    tableResults.billing_invoice_records.count = null;
    expect((await GET(request(), context())).status).toBe(503);
    expect(renderReportPdfMock).not.toHaveBeenCalled();
  });
});


describe("current recorded worksheet terms", () => {
  it("reads the selected current revision and complete supporting source identities within the award scope", async () => {
    setManagedTerms();
    expect((await GET(request(), context())).status).toBe(200);
    const awardColumns = selects.funding_awards[0].split(",").map((field) => field.trim());
    expect(awardColumns).toEqual(expect.arrayContaining(["id", "workspace_id", "project_id", "current_handoff_revision_id", "latest_handoff_revision_id", "currency_code", "awarded_amount", "match_amount"]));
    expect(selects.funding_award_handoff_revisions).toEqual(["id, workspace_id, project_id, award_id, terms"]);
    expect(filters.funding_award_handoff_revisions).toEqual([
      `eq:id=${CURRENT_REVISION_ID}`, `eq:award_id=${AWARD_ID}`, `eq:workspace_id=${WORKSPACE_ID}`, `eq:project_id=${PROJECT_ID}`,
    ]);
    expect(selects.funding_award_handoff_sources).toEqual(["revision_id, family, source_id"]);
    expect(selectOptions.funding_award_handoff_sources).toEqual([{ count: "exact" }]);
    expect(filters.funding_award_handoff_sources).toEqual([`eq:revision_id=${CURRENT_REVISION_ID}`]);
  });

  it("states authorization and acceptance in plain facts without source text or serialized records", async () => {
    const terms = setManagedTerms();
    recordAuthorization(terms, "authorized", "120000.01");
    terms.acceptance = "accepted";
    terms.acceptanceSourceId = terms.noticeSourceId;
    terms.acceptanceEvidence = "PRIVATE-ACCEPTANCE-PROVISION";
    terms.applicability = "PRIVATE-APPLICABILITY-TEXT";
    terms.sources[0].citation = "PRIVATE-SOURCE-CITATION";
    expect((await GET(request(), context())).status).toBe(200);
    const html = renderedHtml();
    expect(html).toContain("Spending is authorized in the current recorded terms.");
    expect(html).toContain("Recorded authorization amount is 120000.01 USD.");
    expect(html).toContain("The recipient has accepted the current recorded terms.");
    expect(html).toContain("The grant ceiling is the recorded funding limit. It does not establish spending authority.");
    expect(html).toContain("The reimbursement profile is process guidance. Its applicability to this award is unassessed.");
    expect(html).not.toContain("PRIVATE-");
    expect(html).not.toContain(terms.noticeSourceId);
    const notices = buildWorksheetHtmlMock.mock.calls[0][0].assemblyNotices.join(" ");
    expect(notices).not.toMatch(/[{}]|sourceId|acceptanceEvidence|amountCurrencyCode/);
  });

  it.each([
    ["authorized", "0.00", "Spending is authorized in the current recorded terms.", "Recorded authorization amount is 0.00 USD."],
    ["not_authorized", "0.00", "Spending is not authorized in the current recorded terms.", "Recorded authorization amount is 0.00 USD."],
    ["authorized", null, "Spending is authorized in the current recorded terms.", "Authorization amount is unassessed."],
    ["not_authorized", null, "Spending is not authorized in the current recorded terms.", "Authorization amount is unassessed."],
    ["not_recorded", null, "Current spending authority is not recorded and remains unassessed.", "Authorization amount is unassessed."],
  ] as const)("keeps %s authority and amount %s separate from the grant ceiling", async (state, amount, authorityText, amountText) => {
    const terms = setManagedTerms();
    if (state !== "not_recorded") recordAuthorization(terms, state, amount);
    expect((await GET(request(), context())).status).toBe(200);
    expect(renderedHtml()).toContain(authorityText);
    expect(renderedHtml()).toContain(amountText);
    expect(renderedHtml()).not.toContain("Recorded authorization amount is 250000.00");
    expect(renderedHtml()).not.toContain("PRIVATE-");
  });

  it("preserves an independently sourced authorization currency rather than substituting the award currency", async () => {
    const terms = setManagedTerms();
    recordAuthorization(terms, "authorized", "1234.56");
    terms.authorization.amountCurrencyCode = "CAD";
    expect((await GET(request(), context())).status).toBe(200);
    expect(renderedHtml()).toContain("Recorded authorization amount is 1234.56 CAD.");
    expect(renderedHtml()).not.toContain("Recorded authorization amount is 1234.56 USD.");
  });

  it.each([
    ["declined", "The recipient has declined the current recorded terms."],
    ["pending", "Recipient acceptance of the current recorded terms is pending."],
    ["not_recorded", "Recipient acceptance of the current recorded terms is not recorded and remains unassessed."],
  ] as const)("describes recipient acceptance %s without implying consent", async (state, text) => {
    const terms = setManagedTerms();
    terms.acceptance = state;
    if (state === "declined") {
      terms.acceptanceSourceId = terms.noticeSourceId;
      terms.acceptanceEvidence = "PRIVATE-DECLINE-PROVISION";
    }
    expect((await GET(request(), context())).status).toBe(200);
    expect(renderedHtml()).toContain(text);
    expect(renderedHtml()).not.toContain("The recipient has accepted");
    expect(renderedHtml()).not.toContain("PRIVATE-");
  });

  it("prints a rescinded award's worksheet and says the award was rescinded on page 1 and in the footer", async () => {
    const footer = () => (renderReportPdfMock.mock.calls.at(-1) as unknown as [string, { footerLabel: string }])[1].footerLabel;
    const terms = setManagedTerms();
    expect((await GET(request(), context())).status).toBe(200);
    expect(renderedHtml()).not.toContain("rescinded");
    expect(footer()).toMatch(/\] Open$/);
    terms.issuanceDisposition = { state: "rescinded", evidence: "PRIVATE-RESCISSION", priorRevisionId: NEWER_REVISION_ID };
    renderReportPdfMock.mockClear();
    expect((await GET(request(), context())).status).toBe(200);
    // Said on page 1, above the first figures, and once.
    const [beforeFigures, rest] = renderedHtml().split("Award position, award to date");
    expect(beforeFigures).toContain('<p class="alert">The funder rescinded this award, according to its current recorded terms.');
    expect(rest).not.toContain("The funder rescinded this award");
    expect(footer()).toMatch(/\] Rescinded$/);
    expect(renderedHtml()).toContain("does not establish that any cost can still be reimbursed");
    expect(renderedHtml()).not.toContain("PRIVATE-");
  });

  it("keeps newer retained terms distinct from the current authority and acceptance", async () => {
    setManagedTerms();
    (tableResults.funding_awards.data as Record<string, unknown>).latest_handoff_revision_id = NEWER_REVISION_ID;
    expect((await GET(request(), context())).status).toBe(200);
    expect(renderedHtml()).toContain("Newer retained terms are not current.");
    expect(renderedHtml()).toContain("Current spending authority is not recorded and remains unassessed.");
    expect(filters.funding_award_handoff_revisions).toContain(`eq:id=${CURRENT_REVISION_ID}`);
    expect(filters.funding_award_handoff_revisions).not.toContain(`eq:id=${NEWER_REVISION_ID}`);
    expect(renderedHtml()).not.toContain("The recipient has accepted");
  });

  it("leaves authority and acceptance unassessed when retained terms have no current pointer", async () => {
    setManagedTerms();
    (tableResults.funding_awards.data as Record<string, unknown>).current_handoff_revision_id = null;
    expect((await GET(request(), context())).status).toBe(200);
    expect(renderedHtml()).toContain("Retained terms have no current applicable version.");
    expect(renderedHtml()).toContain("Current spending authority, authorization amount and recipient acceptance are unassessed.");
    expect(selects.funding_award_handoff_revisions).toBeUndefined();
    expect(selects.funding_award_handoff_sources).toBeUndefined();
  });

  it.each(["id", "award_id", "workspace_id", "project_id"])("refuses returned current terms with a mismatched %s", async (field) => {
    setManagedTerms();
    (tableResults.funding_award_handoff_revisions.data as Record<string, unknown>)[field] = handoffId(999);
    const response = await GET(request(), context());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "Current award terms unavailable" });
    expect(renderReportPdfMock).not.toHaveBeenCalled();
  });

  it.each(["missing", "failed"])("refuses %s current terms without disclosing protected read details", async (kind) => {
    setManagedTerms();
    const currentRead = tableResults.funding_award_handoff_revisions;
    if (kind === "missing") currentRead.data = null;
    else currentRead.error = { message: "PRIVATE-CURRENT-READ-ERROR" };
    const response = await GET(request(), context());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "Current award terms unavailable" });
    expect(renderReportPdfMock).not.toHaveBeenCalled();
  });

  it.each(["currency", "ceiling", "match", "effective", "malformed", "unsupported precision", "acceptance source", "authorization source", "authorization currency", "authorization provision"])("refuses current terms with %s gaps or contradictions", async (kind) => {
    const terms = setManagedTerms();
    if (kind === "currency") terms.currency.code = "CAD";
    if (kind === "ceiling") terms.ceiling = "250000.01";
    if (kind === "match") terms.match = "32362.51";
    if (kind === "effective") terms.effective = false;
    if (kind === "malformed") delete (terms as Partial<AwardTerms>).authorization;
    if (kind === "unsupported precision") { terms.currency.code = "JPY"; (tableResults.funding_awards.data as Record<string, unknown>).currency_code = "JPY"; }
    if (kind === "acceptance source") { terms.acceptance = "accepted"; terms.acceptanceEvidence = "PRIVATE-ACCEPTANCE"; }
    if (kind.startsWith("authorization ")) {
      recordAuthorization(terms, "authorized", "1.00");
      if (kind === "authorization source") terms.authorization.sourceId = null;
      if (kind === "authorization currency") terms.authorization.amountCurrencyCode = null;
      if (kind === "authorization provision") terms.authorization.evidence = "Unresolved";
    }
    const response = await GET(request(), context());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "Current award terms unavailable" });
    expect(renderReportPdfMock).not.toHaveBeenCalled();
  });

  it.each(["awarded_amount", "match_amount", "currency_code"])("refuses invalid recorded award %s rather than substituting current terms", async (field) => {
    setManagedTerms();
    (tableResults.funding_awards.data as Record<string, unknown>)[field] = null;
    const response = await GET(request(), context());
    expect(response.status).toBe(503);
    expect(renderReportPdfMock).not.toHaveBeenCalled();
  });

  it.each(["failed", "missing", "empty", "capped", "unknown count", "wrong revision", "wrong source", "wrong family", "duplicate", "extra"])("refuses %s current supporting evidence without a partial worksheet", async (kind) => {
    const terms = setManagedTerms();
    const sourceRead = tableResults.funding_award_handoff_sources;
    const rows = sourceRead.data as Record<string, unknown>[];
    if (kind === "failed") sourceRead.error = { message: "PRIVATE-SOURCE-READ-ERROR" };
    if (kind === "missing") sourceRead.data = null;
    if (kind === "empty") sourceRead.data = [];
    if (kind === "capped") sourceRead.count = rows.length + 1;
    if (kind === "unknown count") sourceRead.count = null;
    if (kind === "wrong revision") rows[0].revision_id = NEWER_REVISION_ID;
    if (kind === "wrong source") rows[0].source_id = handoffId(999);
    if (kind === "wrong family") rows[0].family = "application_pdf";
    if (kind === "extra") rows.push({ ...rows[0], source_id: handoffId(998) });
    if (kind === "duplicate") {
      terms.sources.push({ ...terms.sources[0], id: handoffId(998) });
      rows.push({ ...rows[0] });
    }
    const response = await GET(request(), context());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "Current award terms unavailable" });
    expect(renderReportPdfMock).not.toHaveBeenCalled();
  });

  it("keeps project costs unassessed with a current pointer alone", async () => {
    setManagedTerms();
    (tableResults.funding_awards.data as Record<string, unknown>).latest_handoff_revision_id = null;
    expect((await GET(request(), context())).status).toBe(200);
    expect(selects.project_spend_entries).toBeUndefined();
    expect(buildWorksheetHtmlMock.mock.calls[0][0].costs).toMatchObject({ ok: false, unassessed: true });
    expect(renderedHtml()).toContain("applicability to this claim is unassessed");
  });
});

describe("worksheet source precision and scope", () => {
  it.each([
    ["retained cents", "123456789012.34", "123456789012.34"],
    ["zero string", "0.00", "0.00"],
    ["null", null, null], ["absent", undefined, null], ["numeric zero", 0, 0],
  ])("passes %s released balance unchanged to the worksheet", async (_label, value, expected) => {
    const award = tableResults.funding_awards.data as Record<string, unknown>;
    Object.assign(award, { spending_status: "fully_spent", closure_basis: "reconciled_with_balance", closure_released_amount: value,
      closed_at: "2026-12-15T01:30:00Z" });
    Object.assign(tableResults.workspaces.data as Record<string, unknown>, { time_zone: "America/Los_Angeles" });
    expect((await GET(request(), context())).status).toBe(200);
    expect(buildWorksheetHtmlMock.mock.calls[0][0].award.closure).toMatchObject({ releasedAmount: expected, closedOn: "2026-12-14" });
  });

  it("keeps the full scoped invoice register and date projections for annual and period rendering", async () => {
    setManagedTerms();
    const invoices = tableResults.billing_invoice_records.data as Record<string, unknown>[];
    invoices.push({ ...invoices[0], id: handoffId(501), invoice_number: "RB-2025-099", invoice_date: "2025-12-31", paid_date: "2026-01-05" });
    expect((await GET(request(`workspaceId=${WORKSPACE_ID}&periodStart=2026-01-01&periodEnd=2026-02-28`), context())).status).toBe(200);
    const columns = selects.billing_invoice_records[0].split(",").map((field) => field.trim());
    for (const field of ["id", "funding_award_id", "workspace_id", "project_id", "invoice_number", "invoice_date", "paid_date", "net_amount", "award_handoff_revision_id", "handoff_applicable_revision_id", "currency_code"]) expect(columns).toContain(field);
    expect(filters.billing_invoice_records).toEqual([
      `eq:funding_award_id=${AWARD_ID}`, `eq:workspace_id=${WORKSPACE_ID}`,
    ]);
    const rows = buildWorksheetHtmlMock.mock.calls[0][0].ledger.managed.invoices.rows;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ invoice_number: "RB-2026-001", invoice_date: "2026-01-15", paid_date: "2026-02-10" });
    expect(rows[1]).toMatchObject({ invoice_number: "RB-2025-099", invoice_date: "2025-12-31", paid_date: "2026-01-05" });
    expect(buildWorksheetHtmlMock.mock.calls[0][0].period).toEqual({ start: "2026-01-01", end: "2026-02-28" });
  });

  it.each(["award identity", "project identity", "project workspace", "membership workspace"])("refuses mismatched %s before reading financial evidence", async (kind) => {
    if (kind === "award identity") (tableResults.funding_awards.data as Record<string, unknown>).id = handoffId(999);
    if (kind === "project identity") (tableResults.projects.data as Record<string, unknown>).id = handoffId(999);
    if (kind === "project workspace") (tableResults.projects.data as Record<string, unknown>).workspace_id = handoffId(999);
    if (kind === "membership workspace") (tableResults.workspace_members.data as Record<string, unknown>).workspace_id = handoffId(999);
    expect((await GET(request(), context())).status).toBe(kind === "award identity" ? 404 : 403);
    expect(selects.billing_invoice_records).toBeUndefined();
    expect(selects.funding_award_handoff_revisions).toBeUndefined();
    expect(renderReportPdfMock).not.toHaveBeenCalled();
  });
});

describe("worksheet completeness at the award and selected period", () => {
  it.each(["2026-02-29", "0000-01-01", "2026-06-31"])("rejects a nonexistent calendar day %s before reading", async (date) => {
    for (const field of ["periodStart", "periodEnd"]) {
      const result = await GET(request(`workspaceId=${WORKSPACE_ID}&${field}=${date}`), context());
      expect(result.status).toBe(400);
    }
    expect(selects.funding_awards).toBeUndefined();
  });

  it("includes a projectless historical invoice linked to this award", async () => {
    (tableResults.billing_invoice_records.data as Record<string, unknown>[])[0].project_id = null;
    expect((await GET(request(), context())).status).toBe(200);
    expect(filters.billing_invoice_records).toEqual([`eq:funding_award_id=${AWARD_ID}`, `eq:workspace_id=${WORKSPACE_ID}`]);
    expect(renderedHtml()).toContain("RB-2026-001");
    expect(renderedHtml()).toContain("$76,000.00");
    expect(renderedHtml()).toContain("2026-02-10");
    expect(renderedHtml()).not.toContain("Payment dates are unavailable");
  });

  it.each(["workspace_id", "project_id", "funding_award_id", "duplicate", "missing", "status", "amount"])(
    "refuses a worksheet with invalid invoice evidence for %s", async (field) => {
      const rows = tableResults.billing_invoice_records.data as Record<string, unknown>[];
      if (field === "duplicate") rows.push({ ...rows[0] });
      else if (field === "missing") delete rows[0].project_id;
      else rows[0][field] = field === "amount" ? null : handoffId(99);
      expect((await GET(request(), context())).status).toBe(503);
      expect(buildWorksheetHtmlMock).not.toHaveBeenCalled();
      expect(renderReportPdfMock).not.toHaveBeenCalled();
    }
  );

  it.each(["rejection_reason", "resubmits_invoice_id", "over_ceiling_note", "request_receipt_history"])(
    "does not retry a missing %s as a missing payment date", async (field) => {
      tableResults.billing_invoice_records = { data: null, error: { message: `column billing_invoice_records.${field} does not exist` } };
      expect((await GET(request(), context())).status).toBe(503);
      expect(selects.billing_invoice_records).toHaveLength(1);
      expect(renderReportPdfMock).not.toHaveBeenCalled();
    }
  );

  it.each(["capped", "uncounted", "duplicate", "project", "before", "after", "missing amount", "fractional cent"])(
    "withholds period costs for %s evidence without losing the award ledger", async (fault) => {
      const result = tableResults.project_spend_entries;
      const rows = result.data as Record<string, unknown>[];
      if (fault === "capped") result.count = 2;
      if (fault === "uncounted") result.count = null;
      if (fault === "duplicate") rows.push({ ...rows[0] });
      if (fault === "project") rows[0].project_id = handoffId(999);
      if (fault === "before") rows[0].entry_date = "2025-12-31";
      if (fault === "after") rows[0].entry_date = "2026-03-01";
      if (fault === "missing amount") rows[0].amount = null;
      if (fault === "fractional cent") rows[0].amount = "15.007";
      const response = await GET(request(`workspaceId=${WORKSPACE_ID}&periodStart=2026-01-01&periodEnd=2026-02-28`), context());
      expect(response.status).toBe(200);
      expect(auditWarnMock).toHaveBeenCalledWith(
        "worksheet_cost_ledger_read_failed", expect.objectContaining({ awardId: AWARD_ID, projectId: PROJECT_ID })
      );
      expect(renderedHtml()).toContain("cost ledger could not be read");
      expect(renderedHtml()).toContain("$76,000.00");
      expect(renderedHtml()).not.toMatch(/Traffic counts|Sierra Counts|No cost entries recorded/);
    }
  );
});
