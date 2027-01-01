import { invalidHistories, deposit, paidClaim } from "./helpers/request-receipt-rows";
import { REQUEST_RECEIPT_COLUMNS } from "@/lib/invoicing/invoice-records";
import { render } from "@testing-library/react";
import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from "vitest";
// These cases compare funder reimbursements. Documented client settlement has its own populated reader tests.
vi.mock("@/components/invoicing/contracts/cash-position",()=>({ContractCashPosition:()=>null}));

/**
 * ONE INVOICE RECORD, TWO SCREENS, AND THE TWO NUMBERS A PLANNER RECONCILES.
 *
 * The defect this file guards: the RTP cycle and registry surfaces summarise
 * paid / outstanding / uninvoiced reimbursement rounded to whole dollars,
 * while the invoicing register renders THE SAME `billing_invoice_records` to
 * the cent. A planner reconciling a draw against a plan got two different
 * numbers for one fact, with nothing on either screen saying which one had
 * been rounded.
 *
 * So the rule, and what is asserted below:
 *
 *   Two surfaces may print the same underlying record differently ONLY if the
 *   rounding surface says, on the screen, that it rounds.
 *
 * Both figures below come from the SAME fixture records through the SAME
 * `summarizeBillingInvoiceRecords`. Nothing here hand-writes a total: a
 * described fixture would let the two screens agree in the test and disagree
 * in the product.
 *
 * ============================================================================
 * THE BROWSER'S LOCALE IS STUBBED FOR THIS WHOLE FILE, ON PURPOSE
 * ============================================================================
 *
 * Four surfaces used to build `Intl.NumberFormat` with an undefined locale,
 * which resolves to the BROWSER's. The same stored measure then rendered one
 * way on a planner's laptop and another on an auditor's. `beforeAll` below
 * replaces `Intl.NumberFormat` so that an undefined locale resolves to de-DE —
 * where the grouping and decimal separators are swapped and the symbol trails
 * the number. Every assertion in this file is therefore also an assertion that
 * the code under test passed an explicit locale.
 *
 * `stubLocaleIsLive` is the negative control. Without it, a stub that had
 * quietly stopped working would let every locale assertion pass for the wrong
 * reason.
 */

/** ICU uses non-breaking spaces around a currency code; assertions normalise. */
const spaces = (value: string) => value.replace(/\s/g, " ");

const BROWSER_LOCALE = "de-DE";
const OriginalNumberFormat = Intl.NumberFormat;

beforeAll(() => {
  const Stub = function (
    this: unknown,
    locales?: Intl.LocalesArgument,
    options?: Intl.NumberFormatOptions
  ) {
    return new OriginalNumberFormat(locales ?? BROWSER_LOCALE, options);
  } as unknown as typeof Intl.NumberFormat;
  Stub.supportedLocalesOf = OriginalNumberFormat.supportedLocalesOf;
  Intl.NumberFormat = Stub;
});

afterAll(() => {
  Intl.NumberFormat = OriginalNumberFormat;
});

const createClientMock = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createClient: (...args: unknown[]) => createClientMock(...args),
}));

/**
 * One register, three records. The amounts are deliberately NOT whole dollars:
 * a fixture of round numbers cannot tell a rounding surface from an exact one.
 */
const INVOICE_RECORDS = [
  { request_receipts: [], status: "submitted", amount: 12000.34, retention_percent: 0, retention_amount: 0, due_date: null },
  { request_receipts: [], status: "approved_for_payment", amount: 345.33, retention_percent: 0, retention_amount: 0, due_date: null },
  { request_receipts: [], status: "paid", amount: 9000.5, retention_percent: 0, retention_amount: 0, due_date: null },
];

function supabaseReturning(records: unknown[], count: number | null = records.length) {
  const eq = vi.fn(async () => ({ data: records, count, error: null }));
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn((table: string) => {
    if (table !== "billing_invoice_records") throw new Error("Unexpected cash strip query");
    return { select };
  });
  return { from, select, eq };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("one invoice figure, two surfaces", () => {
  it("names only outstanding draws and reads the complete workspace including older claims", async () => {
    const { InvoicingCashStrip } = await import("@/app/(app)/invoicing/_components/invoicing-cash-strip");
    const db = supabaseReturning([
      ...Array.from({ length: 20 }, () => ({ ...INVOICE_RECORDS[2] })),
      { ...INVOICE_RECORDS[0], amount: 400, retention_percent: 10, retention_amount: 40 },
    ]);
    createClientMock.mockResolvedValue(db);
    const { container } = render(await InvoicingCashStrip({ workspaceId: "w1" }));
    expect(db.select).toHaveBeenCalledWith(`id, funding_award_id, status, amount, retention_percent, retention_amount, net_amount, due_date, award_handoff_revision_id, handoff_applicable_revision_id, currency_code, funding_awards(id, latest_handoff_revision_id, current_handoff_revision_id), ${REQUEST_RECEIPT_COLUMNS}`, { count: "exact" });
    expect(db.eq).toHaveBeenCalledWith("workspace_id", "w1");
    expect(container.textContent).toContain("Outstanding reimbursements");
    expect(container.textContent).toContain("$360.00");
    expect(container.textContent).not.toContain("Claimed from funders");
  });

  it("shows award-bound requests in their own currency beside the ordinary dollars, and says why when they cannot be added", async () => {
    const { InvoicingCashStrip } = await import("@/app/(app)/invoicing/_components/invoicing-cash-strip");
    const bound = { request_receipts: [], status: "submitted", amount: "100.01", retention_percent: 0, retention_amount: "0.00", net_amount: "100.01", due_date: "2020-01-01", award_handoff_revision_id: "r1", currency_code: "EUR" };
    createClientMock.mockResolvedValue(supabaseReturning([bound]));
    const exact = render(await InvoicingCashStrip({ workspaceId: "w1" })).container.textContent?.replace(/\u00a0/g, " ");
    expect(exact).toContain("€100.01");
    expect(exact).toContain("1 overdue totaling €100.01");
    expect(exact).not.toMatch(/\$|Not recorded/);
    createClientMock.mockResolvedValue(supabaseReturning([bound, INVOICE_RECORDS[0]]));
    const mixed = render(await InvoicingCashStrip({ workspaceId: "w1" })).container.textContent?.replace(/\u00a0/g, " ");
    expect(mixed).toContain("€100.01$12,000.34");
    expect(mixed).toContain("1 overdue totaling €100.01.");
    expect(mixed).toContain("Totals in different currencies are not added together.");
    expect(mixed).not.toMatch(/Not recorded|[Uu]nassessed/);
    createClientMock.mockResolvedValue(supabaseReturning([{ ...bound, net_amount: "90.00" }, INVOICE_RECORDS[0]]));
    const broken = render(await InvoicingCashStrip({ workspaceId: "w1" })).container.textContent;
    expect(broken).toContain("$12,000.342 requests in review");
    expect(broken).toContain("1 request left out: amount missing or not valid.");
    // Recorded before its award's terms were applied: nothing says which currency it is in.
    const early = { ...bound, award_handoff_revision_id: null, currency_code: null, funding_award_id: "a1", funding_awards: { id: "a1", latest_handoff_revision_id: "r1", current_handoff_revision_id: "r1" } };
    createClientMock.mockResolvedValue(supabaseReturning([early, INVOICE_RECORDS[0]]));
    const unbound = render(await InvoicingCashStrip({ workspaceId: "w1" })).container.textContent;
    expect(unbound).toContain("$12,000.342 requests in review");
    expect(unbound).toContain("1 request left out: no award terms or currency to add it under.");
  });

  // Walk defect 259: an overdue draft was counted after "1 request in review",
  // though it is in neither that count nor the amount above it.
  it("counts the same overdue requests as the register, and never a draft", async () => {
    const { InvoicingCashStrip } = await import("@/app/(app)/invoicing/_components/invoicing-cash-strip");
    const draft = { request_receipts: [], status: "draft", amount: 900.45, retention_percent: 0, retention_amount: 0, due_date: "2020-01-01" };
    const text = async (records: unknown[]) => {
      createClientMock.mockResolvedValue(supabaseReturning(records));
      const view = render(await InvoicingCashStrip({ workspaceId: "w1" }));
      const content = view.container.textContent?.replace(/\u00a0/g, " ") ?? "";
      view.unmount();
      return content;
    };
    expect(await text([INVOICE_RECORDS[0], draft])).toContain(
      "$12,000.341 request in review, submitted or approved for payment · none overdue."
    );
    expect(await text([{ ...INVOICE_RECORDS[0], due_date: "2020-01-01" }, draft, draft])).toContain(
      "1 request in review, submitted or approved for payment · 1 overdue totaling $12,000.34."
    );
    // The register's filter and its counts read the same rule.
    const { filterBillingInvoiceRecordsByOverdueStatus, summarizeBillingInvoiceRecords } = await import("@/lib/invoicing/invoice-records");
    const late = { ...INVOICE_RECORDS[0], due_date: "2020-01-01" };
    expect(filterBillingInvoiceRecordsByOverdueStatus([late, draft, draft], "overdue", null)).toEqual([late]);
    expect(summarizeBillingInvoiceRecords([late, draft, draft]).overdueCount).toBe(1);
  });

  it.each(invalidHistories)("withholds the cash balance for $problem history on the second invoice", async ({ fields: history }) => {
    const { InvoicingCashStrip } = await import("@/app/(app)/invoicing/_components/invoicing-cash-strip");
    const db = supabaseReturning([INVOICE_RECORDS[0], { ...paidClaim, ...history }]);
    createClientMock.mockResolvedValue(db);
    const { container } = render(await InvoicingCashStrip({ workspaceId: "w1" }));
    expect(container).toHaveTextContent("outstanding amount is unknown");
    expect(container).not.toHaveTextContent("$12,000.34");
    expect(db.select).toHaveBeenCalledOnce();
  });

  it("keeps a short payment separate from the cash still due on an open request", async () => {
    const { InvoicingCashStrip } = await import("@/app/(app)/invoicing/_components/invoicing-cash-strip");
    const db = supabaseReturning([
      { ...paidClaim, funding_award_id: null, request_receipts: [deposit] },
      { ...paidClaim, funding_award_id: null, id: "open", status: "approved_for_payment",
        request_receipts: [{ ...deposit, id: "partial", amount: "400", disallowed: "0" }] },
    ]);
    createClientMock.mockResolvedValue(db);
    const { container } = render(await InvoicingCashStrip({ workspaceId: "w1" }));
    expect(db.select).toHaveBeenCalledWith(expect.stringContaining("request_receipts:request_receipt_history"), { count: "exact" });
    expect(container).toHaveTextContent("Received so far $400.00 · Still due $600.00");
  });

  it.each([null, 4])("withholds a partial amount when the complete count is %s", async (count) => {
    const { InvoicingCashStrip } = await import("@/app/(app)/invoicing/_components/invoicing-cash-strip");
    createClientMock.mockResolvedValue(supabaseReturning(INVOICE_RECORDS, count));
    const { container } = render(await InvoicingCashStrip({ workspaceId: "w1" }));
    expect(container.textContent).toContain("outstanding amount is unknown");
    expect(container.textContent).not.toContain("$");
  });

  it("stubLocaleIsLive: a formatter built without a locale really does format in de-DE", () => {
    // The negative control. If this fails, every locale assertion below is
    // green for the wrong reason and proves nothing.
    const naive = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" }).format(1234.5);
    expect(naive).not.toContain("$1,234.50");
  });

  it("renders the ledger and plan summary to the same cent", async () => {
    const { summarizeBillingInvoiceRecords } = await import("@/lib/invoicing/invoice-records");
    const { InvoicingCashStrip } = await import("@/app/(app)/invoicing/_components/invoicing-cash-strip");
    const { RtpRegistryOverview } = await import("@/app/(app)/rtp/_components/rtp-registry-overview");

    // ONE derivation, feeding both screens — the same call the RTP cycle page
    // reaches through `summarizeProjectFundingStack`.
    const summary = summarizeBillingInvoiceRecords(INVOICE_RECORDS);
    expect(summary.outstandingNetAmount).toBeCloseTo(12345.67, 2);

    createClientMock.mockResolvedValue(supabaseReturning(INVOICE_RECORDS));
    const { container: ledger } = render(await InvoicingCashStrip({ workspaceId: "w1" }));
    const ledgerText = ledger.textContent ?? "";

    const { container: plan } = render(
      <RtpRegistryOverview
        actions={null}
        cycleCount={1}
        draftCount={1}
        publicReviewCount={0}
        adoptedCount={0}
        readyFoundationCount={1}
        linkedProjectCount={1}
        fundedProjectCount={0}
        likelyCoveredProjectCount={0}
        unfundedProjectCount={1}
        gapCountAtMost={false}
        needNotSetProjectCount={0}
        paidReimbursementTotal={summary.paidNetAmount}
        outstandingReimbursementTotal={summary.outstandingNetAmount}
        uninvoicedAwardTotal={0}
      />
    );
    const planText = plan.textContent ?? "";

    // The ledger is exact.
    expect(ledgerText).toContain("$12,345.67");
    expect(planText).toContain("$12,345.67");
    expect(planText).not.toContain("$12,346");
    expect(planText).not.toMatch(/rounded to the nearest dollar/i);
  });

  it("writes both figures in the pinned locale even though the browser's is de-DE", async () => {
    const { summarizeBillingInvoiceRecords } = await import("@/lib/invoicing/invoice-records");
    const { InvoicingCashStrip } = await import("@/app/(app)/invoicing/_components/invoicing-cash-strip");
    const { RtpRegistryOverview } = await import("@/app/(app)/rtp/_components/rtp-registry-overview");

    const summary = summarizeBillingInvoiceRecords(INVOICE_RECORDS);
    createClientMock.mockResolvedValue(supabaseReturning(INVOICE_RECORDS));

    const { container: ledger } = render(await InvoicingCashStrip({ workspaceId: "w1" }));
    const { container: plan } = render(
      <RtpRegistryOverview
        actions={null}
        cycleCount={1}
        draftCount={1}
        publicReviewCount={0}
        adoptedCount={0}
        readyFoundationCount={1}
        linkedProjectCount={1}
        fundedProjectCount={0}
        likelyCoveredProjectCount={0}
        unfundedProjectCount={1}
        gapCountAtMost={false}
        needNotSetProjectCount={0}
        paidReimbursementTotal={summary.paidNetAmount}
        outstandingReimbursementTotal={summary.outstandingNetAmount}
        uninvoicedAwardTotal={0}
      />
    );

    // de-DE would render "12.345,67 $" — a different string entirely.
    expect(ledger.textContent).toContain("$12,345.67");
    expect(ledger.textContent).not.toContain("12.345,67");
    expect(plan.textContent).toContain("$12,345.67");
    expect(plan.textContent).not.toContain("12.345,67");
  });
});

describe("the amount's own currency drives the formatting", () => {
  it("writes a measure's claim ledger in the profile's currency, not the browser's", async () => {
    const { formatMoney } = await import("@/lib/money/format");

    // A measure profile that declares euros. The figure is the agency's; the
    // machine reading it is irrelevant.
    expect(formatMoney(1234.5, { precision: "cents", currency: "EUR" })).toBe("€1,234.50");
    // …and the same figure in the default currency, from the same machine.
    expect(formatMoney(1234.5, { precision: "cents" })).toBe("$1,234.50");
  });

  it("does not invent cents for a currency that has none", async () => {
    const { formatMoney } = await import("@/lib/money/format");
    // "¥1,234.50" would state a precision the money does not have.
    expect(formatMoney(1234.5, { precision: "cents", currency: "JPY" })).toBe("¥1,235");
  });

  it("prints the code beside the number rather than 500ing on a typo'd currency", async () => {
    const { formatMoney, isSupportedCurrency } = await import("@/lib/money/format");

    // A well-formed but unassigned code is NOT a RangeError — ICU accepts any
    // three-letter code and prints it in place of a symbol. Every
    // `currency_code` column carries a `^[A-Z]{3}$` CHECK, so the catch
    // branches the old per-file formatters carried for this case could never
    // fire from the database. The behaviour they wanted was already the
    // platform's, and it is asserted here so nobody "fixes" it back.
    expect(isSupportedCurrency("USF")).toBe(true);
    // ICU separates the code from the number with a NARROW NO-BREAK SPACE, so
    // the assertion normalises whitespace rather than pretending it is a space.
    expect(spaces(formatMoney(1234.5, { precision: "cents", currency: "USF" }))).toBe("USF 1,234.50");

    // A MALFORMED code is the one Intl refuses — reachable from an import or a
    // request body, which no CHECK constraint sees. Never a silent
    // substitution to USD: that would MISLABEL the unit on every figure.
    expect(isSupportedCurrency("US")).toBe(false);
    expect(spaces(formatMoney(1234.5, { precision: "cents", currency: "US" }))).toBe("US 1,234.50");
  });
});

describe("formatMoney precision", () => {
  it("requires the caller to choose, and rounds only when asked", async () => {
    const { formatMoney } = await import("@/lib/money/format");
    expect(formatMoney(1234.5, { precision: "whole" })).toBe("$1,235");
    expect(formatMoney(1234.5, { precision: "cents" })).toBe("$1,234.50");
    // `auto` is the RTP financial-element spelling: whole dollars written
    // whole, but a floating-point 0.30000000000000004 written to the cent
    // rather than as "$0.3".
    expect(formatMoney(1200000, { precision: "auto" })).toBe("$1,200,000");
    expect(formatMoney(0.1 + 0.2, { precision: "auto" })).toBe("$0.30");
  });

  it("keeps an absent amount absent instead of turning it into zero", async () => {
    const { formatMoney } = await import("@/lib/money/format");
    expect(formatMoney(null, { precision: "cents" })).toBe("Not recorded");
    expect(formatMoney(undefined, { precision: "whole" })).toBe("Not recorded");
    // The empty string is the dangerous one: `Number("")` is a confident zero.
    expect(formatMoney("", { precision: "cents" })).toBe("Not recorded");
    expect(formatMoney("not a number", { precision: "cents", absent: "N/A" })).toBe("N/A");
    // A real zero is a recorded fact and still reads as one.
    expect(formatMoney(0, { precision: "cents" })).toBe("$0.00");
  });
});

describe("formatMoneyRange", () => {
  it("writes a band, collapses a certain one, and refuses a half-known one", async () => {
    const { formatMoneyRange } = await import("@/lib/money/format");
    expect(formatMoneyRange(-4000, 12000, { precision: "whole" })).toBe("-$4,000–$12,000");
    // Reversed input is still a band, not a negative-width one.
    expect(formatMoneyRange(12000, -4000, { precision: "whole" })).toBe("-$4,000–$12,000");
    // "$4,000–$4,000" reads as a data error, not as a certain estimate.
    expect(formatMoneyRange(4000, 4000, { precision: "whole" })).toBe("$4,000");
    // Half a range is not a range.
    expect(formatMoneyRange(4000, null, { precision: "whole" })).toBe("Not recorded");
  });
});
