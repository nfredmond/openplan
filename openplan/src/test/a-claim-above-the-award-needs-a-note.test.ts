import { invalidHistories, deposit, paidClaim } from "./helpers/request-receipt-rows";
import { REQUEST_RECEIPT_COLUMNS } from "@/lib/invoicing/invoice-records";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { sortedSelectColumns } from "./helpers/sorted-select-columns";

/**
 * KI-2026-11-16-131: nothing refused or warned when claims passed the award.
 * The status route now refuses a move that newly counts a request as claimed
 * on an award when the award's claimed gross would pass its ceiling, unless
 * the planner explains it in the award-specific worksheet field.
 * The mock checks the route's projections and writes. Live tests cover locks,
 * direct writes, role checks and the database's independent calculation.
 *
 * The award: $100,000.00 ceiling. Its other requests, by hand:
 *   A paid       60,000  claimed
 *   B submitted  30,000  claimed
 *   C draft      50,000  not claimed
 *   D rejected   20,000  not claimed
 *   claimed before the move = 90,000
 */
const WORKSPACE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const AWARD_ID = "77777777-7777-4777-8777-777777777777";
const INVOICE_ID = "99999999-9999-4999-8999-999999999999";

const review = { awardId: AWARD_ID, requestId: INVOICE_ID, gross: 15000, ceiling: 100000, claimedAfter: 105000 };
const legacyColumns = `id, workspace_id, project_id, funding_award_id, invoice_number, consultant_name, billing_basis, status, period_start, period_end, invoice_date, due_date, amount, retention_percent, retention_amount, net_amount, award_handoff_revision_id, currency_code, handoff_applicable_revision_id, supporting_docs_status, submitted_to, caltrans_posture, notes, created_at, updated_at, ${REQUEST_RECEIPT_COLUMNS}`;
const invoiceColumns = `${legacyColumns}, reimbursement_profile_id, reimbursement_posture, reimbursement_profile_selection, rejection_reason, resubmits_invoice_id, paid_date, over_ceiling_note`;

const createClientMock = vi.fn();
const createApiAuditLoggerMock = vi.fn();
const mockAudit = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

let invoiceRow: Record<string, unknown>;
let awardRow: Record<string, unknown>;
let awardInvoices: { data: unknown[] | null; error: unknown; count: number | null };
const updateMock = vi.fn();
const executionInsert = vi.fn();
let updateMatched: boolean;
const updateFilter = vi.fn();
const invoiceRead = vi.fn();
const updateSelect = vi.fn();
const awardRead = vi.fn();
const scopeRead = vi.fn();
let updateError: { code: string; message: string; hint?: string; details?: string } | null;
const awardInvoicesSelectMock = vi.fn();

function from(table: string) {
  if (table === "workspace_members") {
    return {
      select: () => ({
        eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { workspace_id: WORKSPACE_ID, role: "owner" }, error: null }) }) }),
      }),
    };
  }
  if (table === "funding_awards") {
    return { select: (columns: string) => {
      awardRead(columns);
      return {
        eq(column: string, value: string) { scopeRead(table, column, value); return this; },
        single: async () => ({ data: awardRow, error: null }),
      };
    } };
  }
  if (table === "billing_invoice_records") {
    return {
      select: (columns: string, options?: { count?: string }) => ({
        eq: (column: string, id: string) => ({
          eq: (field: string, workspace: string) => {
            scopeRead(table, column, id);
            scopeRead(table, field, workspace);
            return { limit: async () => {
              awardInvoicesSelectMock(columns, options, column);
              return awardInvoices;
            } };
          },
          single: async () => {
            invoiceRead(columns);
            return { data: invoiceRow, error: null };
          },
        }),
      }),
      update: (payload: Record<string, unknown>) => {
        updateMock(payload);
        const query = {
          eq(field: string, value: unknown) { updateFilter("eq", field, value); return this; },
          filter(field: string, operator: string, value: unknown) { updateFilter(operator, field, value); return this; },
          match(values: Record<string, unknown>) { for (const [field, value] of Object.entries(values)) updateFilter("eq", field, value); return this; },
          select(columns: string) {
            updateSelect(columns);
            return { single: async () => ({ data: updateError || !updateMatched ? null : { ...invoiceRow, ...payload }, error: updateError }) };
          },
        };
        return query;
      },
    };
  }
  throw new Error(`Unexpected table: ${table}`);
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: (...args: unknown[]) => createClientMock(...args),
  createServiceRoleClient: () => ({
    from(table: string) {
      if (table !== "assistant_action_executions") throw new Error(`Unexpected audit table: ${table}`);
      return { insert: executionInsert };
    },
  }),
}));
vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: (...args: unknown[]) => createApiAuditLoggerMock(...args),
}));

import { PATCH } from "@/app/api/invoicing/invoices/[invoiceId]/route";

const reviewedAt = "2026-12-29T20:00:00.123456+00:00";

function patch(body: Record<string, unknown>) {
  return PATCH(
    new NextRequest(`http://localhost/api/invoicing/invoices/${INVOICE_ID}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceId: WORKSPACE_ID, ...(body.status === "internal_review" ? { reviewedAt } : {}), ...body }),
    }),
    { params: Promise.resolve({ invoiceId: INVOICE_ID }) }
  );
}

const others = [
  { request_receipts: [], id: "a", status: "paid", amount: 60000 },
  { request_receipts: [], id: "b", status: "submitted", amount: 30000 },
  { request_receipts: [], id: "c", status: "draft", amount: 50000 },
  { request_receipts: [], id: "d", status: "rejected", amount: 20000 },
];

describe("a claim above the award ceiling needs a note (KI-2026-11-16-131)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    updateError = null;
    updateMatched = true;
    executionInsert.mockResolvedValue({ error: null });
    createApiAuditLoggerMock.mockReturnValue(mockAudit);
    createClientMock.mockResolvedValue({
      auth: { getUser: async () => ({ data: { user: { id: "22222222-2222-4222-8222-222222222222" } } }) },
      from,
    });
    invoiceRow = {
      request_receipts: [],
      id: INVOICE_ID,
      workspace_id: WORKSPACE_ID,
      project_id: null,
      funding_award_id: AWARD_ID,
      status: "draft",
      updated_at: reviewedAt,
      amount: 15000,
      invoice_date: null,
      notes: "Phase 2 design",
    };
    awardRow = { id: AWARD_ID, workspace_id: WORKSPACE_ID, project_id: null, awarded_amount: 100000, latest_handoff_revision_id: null };
    awardInvoices = { data: [...others, { id: INVOICE_ID, status: "draft", amount: 15000, request_receipts: [] }], error: null, count: 5 };
  });

  it.each(invalidHistories)("refuses a ceiling check for $problem history on the second claim", async ({ fields: history }) => {
    awardInvoices = { data: [others[0], { ...paidClaim, ...history }], count: 2, error: null };
    const response = await patch({ status: "internal_review" });
    expect(response.status).toBe(503);
    expect((await response.json()).error).toContain("ceiling was not checked");
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("checks gross claims after verifying a short payment and a payment with retention", async () => {
    awardRow.awarded_amount = 16999;
    awardInvoices = { data: [
      { ...paidClaim, request_receipts: [deposit] },
      { ...paidClaim, id: "held", retention_amount: 100, retention_percent: 10, net_amount: 900,
        request_receipts: [{ ...deposit, id: "net", amount: "900", disallowed: "0" }] },
    ], count: 2, error: null };
    const response = await patch({ status: "internal_review" });
    expect(response.status).toBe(422);
    expect((await response.json()).overCeiling).toMatchObject({ claimedAfter: 17000, excess: 1 });
    expect(awardInvoicesSelectMock.mock.calls[0][0].split(", ")).toContain("request_receipts:request_receipt_history");
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("refuses a move into review that passes the ceiling, says why, and saves nothing", async () => {
    const response = await patch({ status: "internal_review" });
    const body = await response.json();

    expect(response.status).toBe(422);
    expect(body.code).toBe("over_award_ceiling");
    expect(body.error).toBe(
      "This would bring claims on the award to $105,000.00, $5,000.00 above its $100,000.00 ceiling. Add a note saying why to claim above the award."
    );
    expect(body.overCeilingReview).toEqual(review);
    expect(body.overCeiling).toEqual({ ceiling: 100000, claimedBefore: 90000, claimedAfter: 105000, excess: 5000 });
    expect(updateMock).not.toHaveBeenCalled();
    expect(awardRead).toHaveBeenCalledWith("id, awarded_amount, latest_handoff_revision_id, current_handoff_revision_id, currency_code");
    expect(invoiceRead).toHaveBeenCalledWith(`id, workspace_id, project_id, funding_award_id, award_handoff_revision_id, currency_code, handoff_applicable_revision_id, status, amount, retention_percent, retention_amount, period_start, period_end, invoice_date, due_date, updated_at, ${REQUEST_RECEIPT_COLUMNS}`);
    expect(awardInvoicesSelectMock).toHaveBeenCalledWith(`id, status, amount, retention_percent, retention_amount, award_handoff_revision_id, handoff_applicable_revision_id, currency_code, ${REQUEST_RECEIPT_COLUMNS}`, { count: "exact" }, "funding_award_id");
  });

  it.each([
    ["request", { currency_code: "CAD" }],
    ["request", { handoff_applicable_revision_id: "old" }],
    ["claim", { currency_code: "CAD" }],
    ["claim", { award_handoff_revision_id: "old" }],
    ["award", { currency_code: "USD" }],
    ["award", { current_handoff_revision_id: "unknown" }],
  ] as const)("checks currency before claiming against the ceiling with incompatible %s %j", async (side, fields) => {
    const claim = { request_receipts: [], id: "a", status: "paid", amount: 980, currency_code: "USD" };
    awardRow.awarded_amount = 1000;
    invoiceRow.amount = 40;
    Object.assign(side === "award" ? awardRow : side === "request" ? invoiceRow : claim, fields);
    awardInvoices = { data: [claim], count: 1, error: null };
    const response = await patch({ status: "internal_review" });
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: expect.stringContaining("currency") });
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("scopes currency reads to the workspace and award and counts only other claims", async () => {
    invoiceRow.currency_code = "USD";
    awardInvoices.data = others.map(row => ({ ...row, currency_code: ["c", "d"].includes(row.id) ? "CAD" : null }));
    awardInvoices.count = others.length;
    const response = await patch({ status: "internal_review" });
    expect((await response.json()).overCeilingReview).toEqual(review);
    expect(scopeRead.mock.calls).toEqual([
      ["funding_awards", "id", AWARD_ID], ["funding_awards", "workspace_id", WORKSPACE_ID],
      ["billing_invoice_records", "funding_award_id", AWARD_ID], ["billing_invoice_records", "workspace_id", WORKSPACE_ID],
    ]);
  });

  it("reports a currency change under lock without inviting another explanation", async () => {
    invoiceRow.amount = 1;
    updateError = { code: "23514", message: "Check the currency and award conditions before claiming", hint: "incompatible_claim_currency" };
    const response = await patch({ status: "internal_review" });
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: updateError.message });
  });

  it("allows a move that lands exactly on the ceiling (drafts and rejected requests count in none of it)", async () => {
    invoiceRow.amount = 10000;
    const response = await patch({ status: "internal_review" });

    expect(response.status).toBe(200);
    expect(updateMock).toHaveBeenCalledTimes(1);
    expect(updateMock.mock.calls[0][0]).not.toHaveProperty("notes");
    expect(updateMock.mock.calls[0][0]).not.toHaveProperty("over_ceiling_input");
    expect(updateSelect.mock.calls.map(([fields]) => sortedSelectColumns(fields))).toEqual([sortedSelectColumns(invoiceColumns)]);
  });

  it("uses the legacy projection only for an ordinary update against an older schema", async () => {
    invoiceRow.amount = 10000;
    invoiceRow.invoice_date = "2026-12-02";
    updateError = { code: "42703", message: "column reimbursement_profile_id does not exist" };
    updateSelect.mockImplementationOnce(() => undefined).mockImplementationOnce(() => { updateError = null; });
    const response = await patch({ status: "internal_review" });
    expect(response.status).toBe(200);
    expect(updateSelect.mock.calls.map(([fields]) => sortedSelectColumns(fields))).toEqual([
      sortedSelectColumns(invoiceColumns), sortedSelectColumns(legacyColumns),
    ]);
    expect(updateMock.mock.calls).toEqual([[expect.objectContaining({ status: "internal_review" })], [updateMock.mock.calls[0][0]]]);
    const guarded = [
      ["eq", "id", INVOICE_ID], ["is", "project_id", null], ["eq", "funding_award_id", AWARD_ID],
      ["eq", "status", "draft"], ["eq", "workspace_id", WORKSPACE_ID], ["eq", "amount", 10000],
      ["eq", "invoice_date", "2026-12-02"], ["eq", "updated_at", reviewedAt],
    ];
    expect(updateFilter.mock.calls).toEqual([...guarded, ...guarded]);
  });

  it("refuses a ceiling note after another editor replaces costs at the same gross", async () => {
    const first = await patch({ status: "internal_review" });
    expect(first.status).toBe(422);
    const { overCeilingReview } = await first.json();
    expect(overCeilingReview).toEqual(review);
    invoiceRow.updated_at = "2026-12-29T20:00:00.123457+00:00";
    const retry = await patch({ status: "internal_review", overCeilingReview, overCeilingNote: "Amendment" });
    expect(retry.status).toBe(409);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("saves a scoped exception without copying or overwriting general notes", async () => {
    const response = await patch({ status: "internal_review", overCeilingReview: review, overCeilingNote: "Change order 3 raised the agreement." });

    expect(response.status).toBe(200);
    expect(updateMock.mock.calls[0][0]).toMatchObject({
      status: "internal_review",
      over_ceiling_input: { ...review, note: "Change order 3 raised the agreement." },
    });
    expect(updateMock.mock.calls[0][0]).not.toHaveProperty("notes");
    expect(updateFilter.mock.calls).toEqual([
      ["eq", "id", INVOICE_ID], ["is", "project_id", null], ["eq", "funding_award_id", AWARD_ID],
      ["eq", "status", "draft"], ["eq", "workspace_id", WORKSPACE_ID], ["eq", "amount", 15000],
      ["is", "invoice_date", null], ["eq", "updated_at", reviewedAt],
    ]);
    expect(updateSelect.mock.calls.map(([fields]) => sortedSelectColumns(fields))).toEqual([sortedSelectColumns(invoiceColumns)]);
  });

  it("does not re-check a request that was already claimed", async () => {
    invoiceRow.status = "submitted";
    invoiceRow.amount = 50000;
    const response = await patch({ status: "approved_for_payment" });

    expect(response.status).toBe(200);
    expect(awardInvoicesSelectMock).not.toHaveBeenCalled();
  });

  it("refuses to check against a short read rather than sum part of the award", async () => {
    awardInvoices = { ...awardInvoices, count: 6 };
    const response = await patch({ status: "internal_review" });

    expect(response.status).toBe(503);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("refuses a note with neither a status change nor an award link", async () => {
    const response = await patch({ overCeilingNote: "No move here." });
    expect(response.status).toBe(400);
  });

  it("checks a claimed request relinked to another award, and saves the relink with a note (review 95)", async () => {
    invoiceRow.status = "submitted";
    invoiceRow.invoice_date = "2026-12-03";
    invoiceRow.funding_award_id = "66666666-6666-4666-8666-666666666666";
    const refused = await patch({ fundingAwardId: AWARD_ID });
    expect(refused.status).toBe(422);
    expect(updateMock).not.toHaveBeenCalled();

    const saved = await patch({ fundingAwardId: AWARD_ID, overCeilingReview: review, overCeilingNote: "Moved to the award that funds this phase." });
    expect(saved.status).toBe(200);
    expect(updateFilter.mock.calls).toEqual([
      ["eq", "id", INVOICE_ID], ["is", "project_id", null], ["eq", "funding_award_id", invoiceRow.funding_award_id],
      ["eq", "status", "submitted"], ["eq", "workspace_id", WORKSPACE_ID], ["eq", "amount", 15000],
      ["eq", "invoice_date", "2026-12-03"],
    ]);
    expect(executionInsert).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      outcome: "succeeded", input_summary: { invoiceId: INVOICE_ID, fundingAwardId: AWARD_ID },
    }));
    expect(updateMock.mock.calls[0][0]).toMatchObject({
      funding_award_id: AWARD_ID,
      over_ceiling_input: { ...review, note: "Moved to the award that funds this phase." },
    });
  });

  it("keeps the selected request unlinked until the scoped update succeeds", async () => {
    invoiceRow.status = "submitted";
    invoiceRow.funding_award_id = null;
    const response = await patch({ fundingAwardId: AWARD_ID, overCeilingReview: review, overCeilingNote: "  Amendment confirmed  " });
    expect(response.status).toBe(200);
    expect(updateFilter).toHaveBeenCalledWith("is", "funding_award_id", null);
    expect(updateMock.mock.calls[0][0].over_ceiling_input.note).toBe("Amendment confirmed");
  });

  it("refuses an explanation when the reviewed row no longer matches and never retries it", async () => {
    updateError = { code: "PGRST116", message: "Singular row expected", details: "The result contains 0 rows" };
    const response = await patch({ status: "internal_review", overCeilingReview: review, overCeilingNote: "Amended ceiling" });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: expect.stringContaining("Reload the request and check the award") });
    expect(updateMock).toHaveBeenCalledTimes(1);
    expect(updateSelect).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("over_ceiling_note"));
  });

  it.each(["empty", "PGRST116"])("audits a reviewed relink matching no row as a failure (%s)", async (result) => {
    invoiceRow.status = "submitted";
    invoiceRow.funding_award_id = "66666666-6666-4666-8666-666666666666";
    updateMatched = false;
    if (result === "PGRST116") {
      updateError = { code: "PGRST116", message: "Singular row expected", details: "The result contains 0 rows" };
    }
    const response = await patch({ fundingAwardId: AWARD_ID, overCeilingReview: review, overCeilingNote: "Phase change" });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: expect.stringContaining("Reload the request and check the award") });
    expect(updateMock).toHaveBeenCalledTimes(1);
    expect(executionInsert).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      workspace_id: WORKSPACE_ID, action_kind: "link_billing_invoice_funding_award",
      outcome: "failed", execution_source: "manual",
      input_summary: { invoiceId: INVOICE_ID, fundingAwardId: AWARD_ID },
    }));
    expect(mockAudit.info).not.toHaveBeenCalledWith("billing_invoice_updated", expect.anything());
  });

  it("asks for a fresh review instead of offering stale figures after a concurrent claim", async () => {
    invoiceRow.amount = 10000;
    updateError = { code: "23514", message: "Claims exceed the award ceiling.", hint: "over_award_ceiling" };
    const response = await patch({ status: "internal_review" });
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: expect.stringContaining("Try the action again to review the current figures"), code: "over_award_ceiling" });
    expect(updateMock).toHaveBeenCalledTimes(1);
  });

  it("refuses a stale explanation and never silently drops it on a schema retry", async () => {
    invoiceRow.amount = 10000;
    expect((await patch({ status: "internal_review", overCeilingNote: "Old decision" })).status).toBe(409);
    expect(updateMock).not.toHaveBeenCalled();
    invoiceRow.amount = 10000.01;
    updateError = { code: "42703", message: "column over_ceiling_note does not exist" };
    expect((await patch({ status: "internal_review", overCeilingReview: { ...review, gross: 10000.01, claimedAfter: 100000.01 }, overCeilingNote: "One cent correction" })).status).toBe(409);
    expect(updateMock).toHaveBeenCalledTimes(1);
  });

  it("requires a review of this request, award and the same figures, including the final write", async () => {
    for (const stale of [undefined, { awardId: WORKSPACE_ID }, { requestId: WORKSPACE_ID }, { gross: 14999.99 },
      { ceiling: 99999.99 }, { claimedAfter: 105000.01 }]) {
      const refused = await patch({
        status: "internal_review", overCeilingReview: stale && { ...review, ...stale }, overCeilingNote: "Original basis",
      });
      expect(refused.status).toBe(409);
      expect(updateMock).not.toHaveBeenCalled();
    }
    updateError = { code: "23514", message: "Review the current figures.", hint: "ceiling_review_changed" };
    const race = await patch({ status: "internal_review", overCeilingReview: review, overCeilingNote: "Original basis" });
    expect(race.status).toBe(409);
    expect(await race.json()).toEqual({ error: updateError.message });
    expect(updateMock).toHaveBeenCalledTimes(1);
  });

  it("never treats an absent claim list and zero count as an empty list", async () => {
    awardInvoices = { data: null, count: 0, error: null };
    expect((await patch({ status: "internal_review" })).status).toBe(503);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("preserves the distinct path for version-bound terms", async () => {
    awardRow.latest_handoff_revision_id = "55555555-5555-4555-8555-555555555555";
    expect((await patch({ status: "internal_review" })).status).toBe(200);
    expect(updateMock.mock.calls[0][0]).not.toHaveProperty("over_ceiling_input");
    expect(awardInvoicesSelectMock).not.toHaveBeenCalled();
  });
});
