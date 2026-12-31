import { invalidHistories, deposit } from "./helpers/request-receipt-rows";
import { REQUEST_RECEIPT_COLUMNS } from "@/lib/invoicing/invoice-records";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CURRENT_TERMS_SELECT } from "@/lib/grants/award-handoff";
import { NextRequest } from "next/server";

const createClientMock = vi.fn();
const createServiceRoleClientMock = vi.fn();
const createApiAuditLoggerMock = vi.fn();
const authGetUserMock = vi.fn();

const workspaceMembersMaybeSingleMock = vi.fn();
const workspaceMembersEqUserMock = vi.fn(() => ({ maybeSingle: workspaceMembersMaybeSingleMock }));
const workspaceMembersEqWorkspaceMock = vi.fn(() => ({ eq: workspaceMembersEqUserMock }));
const workspaceMembersSelectMock = vi.fn(() => ({ eq: workspaceMembersEqWorkspaceMock }));

const calendarRead = vi.fn();
const calendarEq = vi.fn(() => ({ maybeSingle: calendarRead }));
const calendarSelect = vi.fn(() => ({ eq: calendarEq }));

const fundingAwardsSingleMock = vi.fn();
const fundingAwardsEqMock = vi.fn(() => ({ single: fundingAwardsSingleMock, eq: () => ({ single: fundingAwardsSingleMock }) }));
const fundingAwardsSelectMock = vi.fn((_columns: string) => ({ eq: fundingAwardsEqMock }));

const billingInvoicesSingleMock = vi.fn();
const awardClaimsLimit = vi.fn();
const billingInvoicesEqMock = vi.fn(() => ({ single: billingInvoicesSingleMock, eq: () => ({ limit: awardClaimsLimit }) }));
const billingInvoicesSelectMock = vi.fn((_columns: string) => ({ eq: billingInvoicesEqMock }));

const billingInvoicesUpdateSingleMock = vi.fn();
const billingInvoicesUpdateSelectMock = vi.fn((_columns: string) => ({ single: billingInvoicesUpdateSingleMock }));
const billingInvoicesUpdateEqMock = vi.fn();
const billingInvoicesUpdateFilterMock = vi.fn();
const billingInvoicesUpdateMock = vi.fn();

const fromMock = vi.fn((table: string) => {
  if (table === "workspaces") return { select: calendarSelect };
  if (table === "workspace_members") {
    return { select: workspaceMembersSelectMock };
  }

  if (table === "funding_awards") {
    return { select: fundingAwardsSelectMock };
  }

  if (table === "billing_invoice_records") {
    return { select: billingInvoicesSelectMock, update: billingInvoicesUpdateMock };
  }

  if (table === "assistant_action_executions") {
    return {
      insert: vi.fn().mockResolvedValue({ error: null }),
    };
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
  createServiceRoleClient: (...args: unknown[]) => createServiceRoleClientMock(...args),
}));

vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: (...args: unknown[]) => createApiAuditLoggerMock(...args),
}));

import { DELETE as deleteInvoice, PATCH as patchInvoice } from "@/app/api/invoicing/invoices/[invoiceId]/route";

const reviewedAt = "2026-12-29T20:00:00.123456+00:00";

function jsonRequest(payload: unknown) {
  return new NextRequest("http://localhost/api/invoicing/invoices/invoice-1", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

describe("PATCH /api/invoicing/invoices/[invoiceId]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    billingInvoicesSingleMock.mockReset();
    billingInvoicesUpdateSingleMock.mockReset();
    billingInvoicesUpdateMock.mockImplementation(() => ({ eq: billingInvoicesUpdateEqMock }));
    createServiceRoleClientMock.mockReset();
    awardClaimsLimit.mockResolvedValue({ data: [], count: 0, error: null });
    calendarRead.mockResolvedValue({ data: { time_zone: "America/Los_Angeles", home_country_code: "US" }, error: null });
    const conditions = { eq: billingInvoicesUpdateEqMock, filter: billingInvoicesUpdateFilterMock, match: () => conditions, select: billingInvoicesUpdateSelectMock };
    billingInvoicesUpdateEqMock.mockReturnValue(conditions);
    billingInvoicesUpdateFilterMock.mockReturnValue(conditions);
    createApiAuditLoggerMock.mockReturnValue(mockAudit);

    authGetUserMock.mockResolvedValue({
      data: { user: { id: "22222222-2222-4222-8222-222222222222" } },
    });

    workspaceMembersMaybeSingleMock.mockResolvedValue({
      data: {
        workspace_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        role: "owner",
      },
      error: null,
    });

    billingInvoicesSingleMock.mockResolvedValue({
      data: {
        request_receipts: [],
        id: "99999999-9999-4999-8999-999999999999",
        workspace_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        project_id: null,
        funding_award_id: null,
        invoice_date: null,
        updated_at: reviewedAt,
        status: "approved_for_payment",
        amount: "400.00",
      },
      error: null,
    });

    fundingAwardsSingleMock.mockResolvedValue({
      data: {
        id: "77777777-7777-4777-8777-777777777777",
        workspace_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        project_id: "11111111-1111-4111-8111-111111111111",
        awarded_amount: "1000.00",
        latest_handoff_revision_id: null,
      },
      error: null,
    });

    billingInvoicesUpdateSingleMock.mockResolvedValue({
      data: {
        id: "99999999-9999-4999-8999-999999999999",
        project_id: "11111111-1111-4111-8111-111111111111",
        funding_award_id: "77777777-7777-4777-8777-777777777777",
      },
      error: null,
    });

    createClientMock.mockResolvedValue({
      auth: { getUser: authGetUserMock },
      from: fromMock,
    });
    createServiceRoleClientMock.mockReturnValue({
      from: vi.fn((table: string) => {
        if (table === "assistant_action_executions") {
          return {
            insert: vi.fn().mockResolvedValue({ error: null }),
          };
        }
        throw new Error(`Unexpected service table: ${table}`);
      }),
    });
  });

  it("links an invoice to a funding award and inherits the award project when the invoice has none", async () => {
    const response = await patchInvoice(
      jsonRequest({
        workspaceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        fundingAwardId: "77777777-7777-4777-8777-777777777777",
      }),
      { params: Promise.resolve({ invoiceId: "99999999-9999-4999-8999-999999999999" }) }
    );

    expect(response.status).toBe(200);
    expect(fundingAwardsSelectMock).toHaveBeenCalledWith("id, awarded_amount, latest_handoff_revision_id, current_handoff_revision_id, currency_code");
    expect(billingInvoicesSelectMock).toHaveBeenCalledWith(`id, status, amount, retention_percent, retention_amount, award_handoff_revision_id, handoff_applicable_revision_id, currency_code, ${REQUEST_RECEIPT_COLUMNS}`, { count: "exact" });
    expect(billingInvoicesEqMock).toHaveBeenCalledWith("funding_award_id", "77777777-7777-4777-8777-777777777777");
    expect(awardClaimsLimit).toHaveBeenCalledExactlyOnceWith(1000);
    expect(billingInvoicesUpdateMock).toHaveBeenCalledWith({
      project_id: "11111111-1111-4111-8111-111111111111",
      funding_award_id: "77777777-7777-4777-8777-777777777777",
    });
  });

  it("refuses relinking a claimed invoice when the other requests are incomplete", async () => {
    awardClaimsLimit.mockResolvedValueOnce({ data: [], count: 1, error: null });
    const response = await patchInvoice(
      jsonRequest({ ...workspace, fundingAwardId: "77777777-7777-4777-8777-777777777777" }),
      invoiceParams
    );
    expect(response.status).toBe(503);
    expect((await response.json()).error).toContain("ceiling was not checked");
    expect(billingInvoicesUpdateMock).not.toHaveBeenCalled();
  });

  it.each([false, true])("reports a zero-row update as a refused write with separately decoded receipts (populated %s)", async (populated) => {
    const read = await billingInvoicesSingleMock();
    read.data.request_receipts = populated ? [
      { ...deposit, amount: "100", disallowed: "0" },
      { ...deposit, id: "undo", amount: "100", disallowed: "0", corrects: deposit.id, withdrawn: true, reason: "Duplicate", line: 2 },
    ] : [];
    billingInvoicesSingleMock.mockResolvedValueOnce(read).mockResolvedValueOnce(structuredClone(read));
    // `.maybeSingle()`-shaped news that nothing changed: no error, no row.
    billingInvoicesUpdateSingleMock.mockResolvedValueOnce({ data: null, error: null });

    const response = await patchInvoice(
      jsonRequest({
        workspaceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        status: "submitted", reviewedAt,
      }),
      { params: Promise.resolve({ invoiceId: "99999999-9999-4999-8999-999999999999" }) }
    );

    // The invoice was already read back through the caller's own client and
    // cleared the workspace and role checks, so zero rows is the database
    // refusing a write the application allowed — a 500 that says which.
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.error).toBe("The invoice was not saved");
    expect(body.details).toContain("not be allowed to make this change");
    expect(mockAudit.error).toHaveBeenCalledWith(
      "billing_invoice_update_matched_no_rows",
      expect.objectContaining({ invoiceId: "99999999-9999-4999-8999-999999999999" })
    );
    expect(mockAudit.error).not.toHaveBeenCalledWith("billing_invoice_update_failed", expect.anything());
  });

  it("reports a changed timestamp even if the same receipt history is returned", async () => {
    const read = await billingInvoicesSingleMock();
    read.data.updated_at = "2026-12-29T20:00:00Z";
    read.data.request_receipts = [];
    billingInvoicesSingleMock.mockResolvedValueOnce(read).mockResolvedValueOnce({
      data: { ...read.data, updated_at: "2026-12-29T21:00:00Z" }, error: null,
    });
    billingInvoicesUpdateSingleMock.mockResolvedValueOnce({ data: null, error: null });
    const response = await patchInvoice(jsonRequest({ ...workspace, status: "submitted", reviewedAt: read.data.updated_at }), invoiceParams);
    expect(billingInvoicesUpdateMock).toHaveBeenCalledOnce();
    expect(response.status).toBe(409);
    expect((await response.json()).error).toMatch(/request changed/i);
  });

  it("reports a PGRST116 update the same way, without retrying against the legacy select", async () => {
    billingInvoicesUpdateSingleMock.mockResolvedValueOnce({
      data: null,
      error: { details: "The result contains 0 rows", code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" },
    });

    const response = await patchInvoice(
      jsonRequest({
        workspaceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        status: "submitted", reviewedAt,
      }),
      { params: Promise.resolve({ invoiceId: "99999999-9999-4999-8999-999999999999" }) }
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ error: "The invoice was not saved" });
    // Zero rows is not the pending-profile-schema case, so the legacy-select
    // fallback must not fire a second update.
    expect(billingInvoicesUpdateMock).toHaveBeenCalledTimes(1);
  });

  it("still answers 500 with the original wording when the update genuinely fails", async () => {
    billingInvoicesUpdateSingleMock.mockResolvedValueOnce({
      data: null,
      error: { code: "57014", message: "canceling statement due to statement timeout" },
    });

    const response = await patchInvoice(
      jsonRequest({
        workspaceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        status: "submitted", reviewedAt,
      }),
      { params: Promise.resolve({ invoiceId: "99999999-9999-4999-8999-999999999999" }) }
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ error: "Failed to update invoice record" });
    expect(mockAudit.error).toHaveBeenCalledWith("billing_invoice_update_failed", expect.anything());
  });

  it("reports a zero-row link the same way, and records the assistant action as failed", async () => {
    // The link path runs the update inside withAssistantActionAudit, so the
    // zero-row signal has to survive being thrown through that wrapper —
    // an action that saved nothing must not be audited as succeeded.
    const executionsInsertMock = vi.fn().mockResolvedValue({ error: null });
    createServiceRoleClientMock.mockReturnValueOnce({
      from: vi.fn((table: string) => {
        if (table === "assistant_action_executions") {
          return { insert: executionsInsertMock };
        }
        throw new Error(`Unexpected service table: ${table}`);
      }),
    });
    billingInvoicesUpdateSingleMock.mockResolvedValueOnce({ data: null, error: null });

    const response = await patchInvoice(
      jsonRequest({
        workspaceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        fundingAwardId: "77777777-7777-4777-8777-777777777777",
      }),
      { params: Promise.resolve({ invoiceId: "99999999-9999-4999-8999-999999999999" }) }
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ error: "The invoice was not saved" });
    expect(mockAudit.error).toHaveBeenCalledWith(
      "billing_invoice_update_matched_no_rows",
      expect.objectContaining({ invoiceId: "99999999-9999-4999-8999-999999999999" })
    );
    expect(mockAudit.error).not.toHaveBeenCalledWith("billing_invoice_update_failed", expect.anything());
    expect(executionsInsertMock).toHaveBeenCalledWith(expect.objectContaining({ outcome: "failed" }));
  });

  it("rejects linking a funding award that does not match the invoice project", async () => {
    billingInvoicesSingleMock.mockResolvedValueOnce({
      data: {
        request_receipts: [],
        id: "99999999-9999-4999-8999-999999999999",
        workspace_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        project_id: "33333333-3333-4333-8333-333333333333",
        funding_award_id: null,
      },
      error: null,
    });

    const response = await patchInvoice(
      jsonRequest({
        workspaceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        fundingAwardId: "77777777-7777-4777-8777-777777777777",
      }),
      { params: Promise.resolve({ invoiceId: "99999999-9999-4999-8999-999999999999" }) }
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "Funding award must match the linked invoice project" });
  });

  // Request custody (20261117000100, KI-2026-11-16-135, -136, -137).
  const invoiceParams = { params: Promise.resolve({ invoiceId: "99999999-9999-4999-8999-999999999999" }) };
  const workspace = { workspaceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" };

  it("asks for the funder's reason before marking a request rejected", async () => {
    const response = await patchInvoice(jsonRequest({ ...workspace, status: "rejected" }), invoiceParams);
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain("needs the reason");
    expect(billingInvoicesUpdateMock).not.toHaveBeenCalled();
  });

  describe("payment on the workspace calendar", () => {
    const pay = (paidDate: string) => patchInvoice(jsonRequest({ ...workspace, status: "paid", paidDate }), invoiceParams);

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-15T06:36:00Z"));
    });
    afterEach(() => { vi.useRealTimers(); });

    it("refuses tomorrow in California even when UTC has already turned over", async () => {
      const response = await pay("2026-12-15");
      expect(response.status).toBe(422);
      expect((await response.json()).error).toContain("in the future on the workspace calendar");
      expect(billingInvoicesUpdateMock).not.toHaveBeenCalled();
      expect(calendarSelect).toHaveBeenCalledWith("time_zone, home_country_code");
      expect(calendarEq).toHaveBeenCalledWith("id", workspace.workspaceId);
    });

    it("refuses a historical invoice with an unreadable date before writing", async () => {
      billingInvoicesSingleMock.mockResolvedValueOnce({
        data: {
          request_receipts: [],
          id: "99999999-9999-4999-8999-999999999999", workspace_id: workspace.workspaceId,
          funding_award_id: null, invoice_date: "-infinity", status: "approved_for_payment", amount: "45.00",
        }, error: null,
      });
      const response = await pay("2026-12-14");
      expect(response.status).toBe(422);
      expect((await response.json()).error).toContain("Check the recorded invoice date");
      expect(billingInvoicesUpdateMock).not.toHaveBeenCalled();
    });

    it("checks the invoice date and keeps the reviewed date through the update", async () => {
      const request = {
        request_receipts: [],
        id: "99999999-9999-4999-8999-999999999999", workspace_id: workspace.workspaceId,
        funding_award_id: null, invoice_date: "2026-12-14", status: "approved_for_payment", amount: "400.00",
      };
      billingInvoicesSingleMock.mockResolvedValue({ data: request, error: null });
      const tooSoon = await pay("2026-12-13");
      expect(tooSoon.status).toBe(422);
      expect((await tooSoon.json()).error).toContain("before the invoice date");
      expect(billingInvoicesUpdateMock).not.toHaveBeenCalled();
      expect(billingInvoicesSelectMock).toHaveBeenCalledWith(expect.stringMatching(/\binvoice_date\b/));
      expect((await pay("2026-12-14")).status).toBe(200);
      expect(billingInvoicesUpdateMock).toHaveBeenCalledWith(expect.objectContaining({ paid_date: "2026-12-14" }));
      expect(billingInvoicesUpdateFilterMock.mock.calls).toEqual([
        ["project_id", "is", null], ["funding_award_id", "is", null],
        ["status", "eq", "approved_for_payment"], ["workspace_id", "eq", workspace.workspaceId],
        ["amount", "eq", "400.00"], ["invoice_date", "eq", "2026-12-14"],
      ]);
      expect(billingInvoicesUpdateEqMock.mock.calls).toEqual([
        ["id", request.id],
      ]);
    });

    it("accepts a genuine new day east of UTC and preserves a missing invoice date", async () => {
      vi.setSystemTime(new Date("2026-12-15T11:00:00Z"));
      calendarRead.mockResolvedValue({ data: { time_zone: "Pacific/Kiritimati", home_country_code: "KI" }, error: null });
      expect((await pay("2026-12-16")).status).toBe(200);
      expect(billingInvoicesUpdateFilterMock).toHaveBeenCalledWith("invoice_date", "is", null);
      expect(billingInvoicesUpdateMock).toHaveBeenCalledWith(expect.objectContaining({ paid_date: "2026-12-16" }));
    });

    it("uses the normal UTC fallback for an existing workspace without a zone", async () => {
      calendarRead.mockResolvedValue({ data: { time_zone: null, home_country_code: "US" }, error: null });
      expect((await pay("2026-12-15")).status).toBe(200);
      expect((await pay("2026-12-16")).status).toBe(422);
      expect(billingInvoicesUpdateMock).toHaveBeenCalledTimes(1);
    });

    it("does not assume a day for a missing, invalid or unreadable workspace calendar", async () => {
      for (const result of [
        { data: null, error: null },
        { data: null, error: { message: "private calendar error" } },
        { data: { time_zone: "Unrecognised/Name", home_country_code: "US" }, error: null },
      ]) {
        calendarRead.mockResolvedValueOnce(result);
        const response = await pay("2026-12-14");
        expect(response.status).toBe(503);
        expect((await response.json()).error).toBe("Could not verify the workspace calendar. Check the time zone and try again.");
      }
      expect(billingInvoicesUpdateMock).not.toHaveBeenCalled();
    });

    it("refuses impossible payment dates before attempting a write", async () => {
      for (const day of ["2026-02-29", "2026-11-31", "0000-01-01", "2026-13-01"]) {
        const response = await pay(day);
        expect(response.status).toBe(400);
        expect((await response.json()).error).toBe("Use a valid payment date.");
      }
      expect(billingInvoicesUpdateMock).not.toHaveBeenCalled();
    });

    it("refuses a changed payment without retrying through the old schema", async () => {
      billingInvoicesUpdateSingleMock.mockResolvedValueOnce({ data: null, error: null });
      expect((await pay("2026-12-14")).status).toBe(409);
      billingInvoicesUpdateSingleMock.mockResolvedValueOnce({ data: null, error: { code: "42703", message: "column paid_date does not exist" } });
      expect((await pay("2026-12-14")).status).toBe(409);
      expect(billingInvoicesUpdateMock).toHaveBeenCalledTimes(2);
    });

    it("refuses member payments without reading the workspace calendar", async () => {
      workspaceMembersMaybeSingleMock.mockResolvedValueOnce({ data: { workspace_id: workspace.workspaceId, role: "member" }, error: null });
      expect((await pay("2026-12-14")).status).toBe(403);
      expect(calendarRead).not.toHaveBeenCalled();
      expect(billingInvoicesUpdateMock).not.toHaveBeenCalled();
    });
  });

  it("asks for the payment date before marking a request paid", async () => {
    const response = await patchInvoice(jsonRequest({ ...workspace, status: "paid" }), invoiceParams);
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain("payment date");
    expect(billingInvoicesUpdateMock).not.toHaveBeenCalled();
  });

  it("refuses a reason or a payment date sent without the move it belongs to", async () => {
    for (const body of [{ ...workspace, status: "submitted", rejectionReason: "Returned" }, { ...workspace, status: "submitted", paidDate: "2026-11-01" }]) {
      const response = await patchInvoice(jsonRequest(body), invoiceParams);
      expect(response.status).toBe(400);
      if ("paidDate" in body) {
        expect((await response.json()).error).toBe("Enter a payment date only when marking a request paid.");
      }
    }
    expect(billingInvoicesUpdateMock).not.toHaveBeenCalled();
  });

  it("writes the reason and the payment date with their moves", async () => {
    await patchInvoice(jsonRequest({ ...workspace, status: "rejected", rejectionReason: "Revise the invoice date" }), invoiceParams);
    expect(billingInvoicesUpdateMock).toHaveBeenLastCalledWith(expect.objectContaining({ status: "rejected", rejection_reason: "Revise the invoice date" }));
    await patchInvoice(jsonRequest({ ...workspace, status: "paid", paidDate: "2026-11-01" }), invoiceParams);
    expect(billingInvoicesUpdateMock).toHaveBeenLastCalledWith(expect.objectContaining({ status: "paid", paid_date: "2026-11-01" }));
  });

  it("answers the database's request rule as the planner's mistake, not a server failure", async () => {
    billingInvoicesUpdateSingleMock.mockResolvedValueOnce({
      data: null,
      error: { code: "23514", message: "A request is marked paid only after it is approved for payment" },
    });
    const response = await patchInvoice(jsonRequest({ ...workspace, status: "paid", paidDate: "2026-11-01" }), invoiceParams);
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "A request is marked paid only after it is approved for payment" });
    expect(billingInvoicesUpdateMock).toHaveBeenCalledTimes(1);
  });

  it("does not repeat the database's own words when it refuses a value", async () => {
    const message = 'new row for relation "billing_invoice_records" violates check constraint "billing_invoice_amount_check"';
    billingInvoicesUpdateSingleMock.mockResolvedValueOnce({ data: null, error: { code: "23514", message } });
    const response = await patchInvoice(jsonRequest({ ...workspace, status: "paid", paidDate: "2026-11-01" }), invoiceParams);
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "Nothing was saved. One of the answers is not allowed. Check each one, then try again." });
  });

  it("answers a relink onto an award that already uses the number as a conflict", async () => {
    billingInvoicesUpdateSingleMock.mockResolvedValueOnce({ data: null, error: { code: "23505", message: "duplicate key" } });
    const response = await patchInvoice(
      jsonRequest({ ...workspace, fundingAwardId: "77777777-7777-4777-8777-777777777777" }),
      invoiceParams
    );
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error).toContain("already uses this number");
    expect(body.code).toBe("duplicate_invoice_number");
  });

  /**
   * KI-2026-11-17-011. An approved or paid request counts toward its award's
   * paid coverage, so removing or replacing that award rewrites two awards'
   * ledgers after the fact.
   */
  describe("an approved or paid request stays on its award", () => {
    const savedAward = "66666666-6666-4666-8666-666666666666";
    const otherAward = "77777777-7777-4777-8777-777777777777";
    const project = "11111111-1111-4111-8111-111111111111";

    function requestIs(status: string, fundingAwardId: string | null) {
      billingInvoicesSingleMock.mockResolvedValueOnce({
        data: {
          request_receipts: [],
          id: "99999999-9999-4999-8999-999999999999",
          workspace_id: workspace.workspaceId,
          project_id: project,
          funding_award_id: fundingAwardId,
          invoice_date: null,
          status,
          amount: "400.00",
        },
        error: null,
      });
    }

    it.each([
      ["approved_for_payment", null, "This request is approved for payment, so it stays on its award."],
      ["approved_for_payment", otherAward, "This request is approved for payment, so it stays on its award."],
      ["paid", null, "This request is paid, so it stays on its award."],
      ["paid", otherAward, "This request is paid, so it stays on its award."],
    ])("refuses a %s request changing its award to %s", async (status, fundingAwardId, message) => {
      requestIs(status, savedAward);
      const response = await patchInvoice(jsonRequest({ ...workspace, fundingAwardId }), invoiceParams);
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: message });
      expect(fundingAwardsSelectMock).not.toHaveBeenCalled();
      expect(billingInvoicesUpdateMock).not.toHaveBeenCalled();
      expect(mockAudit.warn).toHaveBeenCalledWith("fixed_award_link_refused", expect.objectContaining({ status }));
    });

    it("refuses the change even when a reviewed link and a status move come with it", async () => {
      requestIs("approved_for_payment", savedAward);
      const response = await patchInvoice(
        jsonRequest({
          ...workspace,
          fundingAwardId: null,
          status: "rejected",
          rejectionReason: "Wrong award",
          reviewedLink: { projectId: project, fundingAwardId: savedAward, awardProjectId: null },
        }),
        invoiceParams
      );
      expect(response.status).toBe(409);
      expect((await response.json()).error).toBe("This request is approved for payment, so it stays on its award.");
      expect(billingInvoicesUpdateMock).not.toHaveBeenCalled();
    });

    it.each(["draft", "internal_review", "submitted", "rejected"])("still lets a %s request be unlinked", async (status) => {
      requestIs(status, savedAward);
      const response = await patchInvoice(jsonRequest({ ...workspace, fundingAwardId: null }), invoiceParams);
      expect(response.status).toBe(200);
      expect(billingInvoicesUpdateMock).toHaveBeenCalledWith(expect.objectContaining({ funding_award_id: null }));
    });

    it("still lets a paid request with no award be linked for the first time", async () => {
      requestIs("paid", null);
      const response = await patchInvoice(jsonRequest({ ...workspace, fundingAwardId: otherAward }), invoiceParams);
      expect(response.status).toBe(200);
      expect(billingInvoicesUpdateMock).toHaveBeenCalledWith(expect.objectContaining({ funding_award_id: otherAward }));
    });

    it("still marks an approved request paid when the award it is already on is sent with the move", async () => {
      requestIs("approved_for_payment", savedAward);
      fundingAwardsSingleMock.mockResolvedValueOnce({
        data: { id: savedAward, workspace_id: workspace.workspaceId, project_id: project, awarded_amount: "1000.00", latest_handoff_revision_id: null },
        error: null,
      });
      const response = await patchInvoice(
        jsonRequest({ ...workspace, fundingAwardId: savedAward, status: "paid", paidDate: "2026-11-01" }),
        invoiceParams
      );
      expect(response.status).toBe(200);
      expect(billingInvoicesUpdateMock).toHaveBeenCalledWith(expect.objectContaining({ status: "paid", paid_date: "2026-11-01" }));
    });
  });

  describe("invoice link review and concurrent changes", () => {
    const awardId = "77777777-7777-4777-8777-777777777777";
    const projectId = "11111111-1111-4111-8111-111111111111";
    const otherId = "33333333-3333-4333-8333-333333333333";
    const revisionId = "55555555-5555-4555-8555-555555555555";
    const reviewedLink = { projectId: null, fundingAwardId: null, awardProjectId: projectId };
    const invoiceReadColumns = `id, workspace_id, project_id, funding_award_id, award_handoff_revision_id, currency_code, handoff_applicable_revision_id, status, amount, retention_percent, retention_amount, period_start, period_end, invoice_date, due_date, updated_at, ${REQUEST_RECEIPT_COLUMNS}`;
    const awardReadColumns = `id, workspace_id, project_id, latest_handoff_revision_id, current_handoff_revision_id, currency_code, spending_status, ${CURRENT_TERMS_SELECT}`;

    // Reads honor the real select. Writes evaluate real filters after the race.
    function arrange() {
      const state = {
        invoice: {
          request_receipts: [],
          id: "99999999-9999-4999-8999-999999999999", workspace_id: workspace.workspaceId,
          project_id: null, funding_award_id: null, status: "draft", amount: "400.00", invoice_date: null,
          award_handoff_revision_id: null, currency_code: null, handoff_applicable_revision_id: null,
        } as Record<string, unknown>,
        award: {
          id: awardId, workspace_id: workspace.workspaceId, project_id: projectId,
          latest_handoff_revision_id: null, current_handoff_revision_id: null, currency_code: "USD",
        } as Record<string, unknown>,
        savedAt: null as string | null,
        beforeWrite: null as (() => void) | null,
        pendingProfile: false,
        writeError: null as { code: string; message: string; details?: string } | null,
        awardError: null as { message: string } | null,
        saved: [] as Record<string, unknown>[],
        conditions: [] as [string, string, unknown][][],
      };
      const project = (row: Record<string, unknown>, columns: string) => Object.fromEntries(
        columns.split(",").map(column => column.trim().split(":")[0]).filter(column => column in row).map(column => [column, row[column]])
      );
      billingInvoicesSelectMock.mockImplementation((columns: string) => {
        billingInvoicesSingleMock.mockImplementation(async () => ({ data: project(state.invoice, columns), error: null }));
        return { eq: billingInvoicesEqMock };
      });
      fundingAwardsSelectMock.mockImplementation((columns: string) => {
        fundingAwardsSingleMock.mockImplementation(async () => ({ data: project(state.award, columns), error: state.awardError }));
        return { eq: fundingAwardsEqMock };
      });
      billingInvoicesUpdateMock.mockImplementation((payload: Record<string, unknown>) => {
        const conditions: [string, string, unknown][] = [];
        state.conditions.push(conditions);
        const query = {
          eq(column: string, value: unknown) {
            billingInvoicesUpdateEqMock(column, value); conditions.push([column, "eq", value]); return this;
          },
          filter(column: string, operator: string, value: unknown) {
            billingInvoicesUpdateFilterMock(column, operator, value); conditions.push([column, operator, value]); return this;
          },
          match(values: Record<string, unknown>) {
            for (const [column, value] of Object.entries(values)) conditions.push([column, "eq", value]);
            return this;
          },
          select(columns: string) {
            billingInvoicesUpdateSelectMock(columns);
            return { single: async () => {
              if (state.pendingProfile) {
                state.pendingProfile = false;
                return { data: null, error: { code: "42703", message: "column reimbursement_profile_id does not exist" } };
              }
              state.beforeWrite?.();
              if (state.writeError) return { data: null, error: state.writeError };
              const matches = conditions.every(([column, operator, value]) =>
                operator === "is" ? value === null && state.invoice[column] === null :
                  operator === "eq" && value != null && state.invoice[column] === value
              );
              if (!matches) return { data: null, error: null };
              const changes = Object.fromEntries(Object.entries(payload).filter(([, value]) => value !== undefined));
              state.saved.push(changes); Object.assign(state.invoice, changes);
              if (state.savedAt) state.invoice.updated_at = state.savedAt;
              return { data: project(state.invoice, columns), error: null };
            } };
          },
        };
        return query;
      });
      return state;
    }
    afterEach(() => {
      billingInvoicesSelectMock.mockImplementation(() => ({ eq: billingInvoicesEqMock }));
      fundingAwardsSelectMock.mockImplementation(() => ({ eq: fundingAwardsEqMock }));
    });

    it.each([false, true])("returns the timestamp for the next review with legacy=%s", async legacy => {
      const state = arrange();
      state.pendingProfile = legacy;
      state.invoice.updated_at = reviewedAt;
      state.savedAt = "2026-12-29T20:00:00.123457+00:00";
      const response = await patchInvoice(jsonRequest({ ...workspace, status: "internal_review", reviewedAt }), invoiceParams);
      expect(response.status).toBe(200);
      expect((await response.json()).invoice.updated_at).toBe(state.savedAt);
    });

    it.each(["internal_review", "submitted"])("matches the reviewed cost list atomically for %s", async status => {
      const state = arrange();
      state.invoice.status = status === "submitted" ? "internal_review" : "draft";
      state.invoice.updated_at = reviewedAt;
      const send = (version?: string) => patchInvoice(jsonRequest({ ...workspace, status, reviewedAt: version }), invoiceParams);
      expect((await send()).status).toBe(400);
      expect((await send("2026-12-29T20:00:00.123455+00:00")).status).toBe(409);
      expect(billingInvoicesUpdateMock).not.toHaveBeenCalled();
      // Replacing costs leaves every other invoice filter, including gross, unchanged.
      const replacement = "2026-12-29T20:00:00.123457+00:00";
      state.beforeWrite = () => { state.invoice.updated_at = replacement; };
      const raced = await send(reviewedAt);
      expect(raced.status).toBe(409);
      expect(state.saved).toEqual([]);
      expect(state.conditions[0]).toContainEqual(["updated_at", "eq", reviewedAt]);
      expect((await send(replacement)).status).toBe(200);
      expect(state.saved).toEqual([expect.objectContaining({ status })]);
    });

    it("accepts an older form sending the recorded currency alone for an ordinary award", async () => {
      const state = arrange();
      const response = await patchInvoice(jsonRequest({ ...workspace, fundingAwardId: awardId, currencyCode: "USD" }), invoiceParams);
      expect(response.status).toBe(200);
      expect(fundingAwardsSelectMock).toHaveBeenCalledExactlyOnceWith(awardReadColumns);
      expect(state.saved).toEqual([{ project_id: projectId, funding_award_id: awardId }]);
    });

    it.each(["currency changed", "retained latest", "retained current", "missing latest", "missing current", "reviewed form", "explicit revision"])(
      "refuses ambiguous older award currency when %s", async kind => {
        const state = arrange();
        if (kind === "currency changed") state.award.currency_code = "EUR";
        if (kind === "retained latest") state.award.latest_handoff_revision_id = revisionId;
        if (kind === "retained current") state.award.current_handoff_revision_id = revisionId;
        if (kind === "missing latest") delete state.award.latest_handoff_revision_id;
        if (kind === "missing current") delete state.award.current_handoff_revision_id;
        const response = await patchInvoice(jsonRequest({
          ...workspace, fundingAwardId: awardId, currencyCode: "USD",
          ...(kind === "reviewed form" ? { reviewedLink } : {}),
          ...(kind === "explicit revision" ? { awardHandoffRevisionId: revisionId } : {}),
        }), invoiceParams);
        expect(response.status).toBe(409);
        expect(await response.json()).toEqual({
          error: "The request or award link has changed. Review the current project and award before saving.",
        });
        expect(state.saved).toEqual([]);
        expect(billingInvoicesUpdateMock).not.toHaveBeenCalled();
      }
    );

    it("accepts a reviewed ordinary link using the selected invoice and destination projections", async () => {
      const state = arrange();
      expect((await patchInvoice(jsonRequest({ ...workspace, fundingAwardId: awardId, reviewedLink }), invoiceParams)).status).toBe(200);
      expect(billingInvoicesSelectMock).toHaveBeenCalledExactlyOnceWith(invoiceReadColumns);
      expect(fundingAwardsSelectMock).toHaveBeenCalledExactlyOnceWith(awardReadColumns);
      expect(state.conditions).toEqual([[
        ["id", "eq", state.invoice.id], ["project_id", "is", null], ["funding_award_id", "is", null],
        ["status", "eq", "draft"], ["workspace_id", "eq", workspace.workspaceId], ["amount", "eq", "400.00"],
        ["invoice_date", "is", null],
      ]]);
      expect(state.saved).toEqual([{ project_id: projectId, funding_award_id: awardId }]);
    });
    it.each(["unlink", "same project", "award without project", "managed"])("preserves the current invoice project on a reviewed %s", async kind => {
      const state = arrange();
      state.invoice.project_id = projectId; state.invoice.funding_award_id = otherId;
      if (kind === "award without project") state.award.project_id = null;
      if (kind === "managed") Object.assign(state.award, { latest_handoff_revision_id: revisionId, current_handoff_revision_id: revisionId });
      const destination = kind === "unlink" ? null : awardId;
      expect((await patchInvoice(jsonRequest({ ...workspace, fundingAwardId: destination,
        reviewedLink: { projectId, fundingAwardId: otherId, awardProjectId: kind === "unlink" ? null : state.award.project_id },
        ...(kind === "managed" ? { awardHandoffRevisionId: revisionId, currencyCode: "USD" } : {}),
      }), invoiceParams)).status).toBe(200);
      expect(state.saved).toEqual([expect.objectContaining({ project_id: projectId, funding_award_id: destination })]);
      expect(state.conditions[0]).toContainEqual(["project_id", "eq", projectId]);
      expect(state.conditions[0]).toContainEqual(["funding_award_id", "eq", otherId]);
      if (kind === "managed") expect(state.saved[0]).toMatchObject({ award_handoff_revision_id: revisionId, currency_code: "USD" });
      if (kind === "unlink") expect(fundingAwardsSelectMock).not.toHaveBeenCalled();
    });
    it.each(invalidHistories)("refuses an award link for $problem receipt history on the request", async ({ fields: history }) => {
      const state = arrange();
      delete state.invoice.request_receipts;
      Object.assign(state.invoice, { status: "paid", currency_code: "USD", amount: "1000.00" }, history);
      Object.assign(state.award, { latest_handoff_revision_id: revisionId, current_handoff_revision_id: revisionId });
      const response = await patchInvoice(jsonRequest({ ...workspace, fundingAwardId: awardId, reviewedLink,
        awardHandoffRevisionId: revisionId, currencyCode: "USD" }), invoiceParams);
      expect(response.status).toBe(503);
      expect(billingInvoicesUpdateMock).not.toHaveBeenCalled();
      expect(state.saved).toEqual([]);
    });

    it("refuses to bind a request with deposit history to award conditions", async () => {
      const state = arrange();
      Object.assign(state.invoice, { currency_code: "USD", status: "paid", request_receipts: [{ ...deposit, amount: "380" }] });
      Object.assign(state.award, { latest_handoff_revision_id: revisionId, current_handoff_revision_id: revisionId });
      const response = await patchInvoice(jsonRequest({ ...workspace, fundingAwardId: awardId, reviewedLink,
        awardHandoffRevisionId: revisionId, currencyCode: "USD" }), invoiceParams);
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ error: expect.stringMatching(/deposit history/) });
      expect(state.saved).toEqual([]);
    });

    it("refuses to move a request to a rescinded award, and keeps one already there", async () => {
      const link = { ...workspace, fundingAwardId: awardId, reviewedLink, awardHandoffRevisionId: revisionId, currencyCode: "USD" };
      const terms = { latest_handoff_revision_id: revisionId, current_handoff_revision_id: revisionId };
      for (const [current_terms, status, error] of [
        [{ state: "rescinded" }, 409, "The funder rescinded this award, so no request can be added to it."],
        [null, 503, "The award's current terms could not be read, so the request was not added to it. Try again."],
      ] as const) {
        const state = arrange();
        Object.assign(state.award, terms, { current_terms });
        const response = await patchInvoice(jsonRequest(link), invoiceParams);
        expect(response.status).toBe(status);
        expect(await response.json()).toEqual({ error });
        expect(state.saved).toEqual([]);
      }
      const state = arrange();
      Object.assign(state.award, terms, { current_terms: { state: "rescinded" } });
      Object.assign(state.invoice, { project_id: projectId, funding_award_id: awardId, award_handoff_revision_id: revisionId, currency_code: "USD" });
      const kept = await patchInvoice(jsonRequest({ ...link, reviewedLink: { projectId, fundingAwardId: awardId, awardProjectId: projectId } }), invoiceParams);
      expect(kept.status).toBe(200);
    });
    it.each([
      { reviewedLink }, { fundingAwardId: awardId, reviewedLink: {} },
      { fundingAwardId: awardId, reviewedLink: null },
      { fundingAwardId: awardId, reviewedLink: { fundingAwardId: null, awardProjectId: projectId } },
      { fundingAwardId: awardId, reviewedLink: { projectId: null, awardProjectId: projectId } },
      { fundingAwardId: awardId, reviewedLink: { projectId: null, fundingAwardId: null } },
      { fundingAwardId: awardId, reviewedLink: { ...reviewedLink, extra: "unreviewed" } },
      { fundingAwardId: awardId, reviewedLink: { ...reviewedLink, projectId: "not-a-uuid" } },
      { fundingAwardId: awardId, reviewedLink: { ...reviewedLink, fundingAwardId: false } },
      { fundingAwardId: awardId, reviewedLink: { ...reviewedLink, fundingAwardId: "not-a-uuid" } },
      { fundingAwardId: awardId, reviewedLink: { ...reviewedLink, awardProjectId: 12 } },
      { fundingAwardId: awardId, reviewedLink: { ...reviewedLink, awardProjectId: "not-a-uuid" } },
      { status: "submitted", reviewedLink },
    ])("requires a strict complete reviewed link and an explicit award patch %j", async body => {
      arrange();
      expect((await patchInvoice(jsonRequest({ ...workspace, ...body }), invoiceParams)).status).toBe(400);
      expect(billingInvoicesUpdateMock).not.toHaveBeenCalled(); expect(authGetUserMock).not.toHaveBeenCalled();
    });
    it.each(["project_id", "funding_award_id"])("refuses a stale reviewed invoice %s before reading the destination", async column => {
      for (const value of [otherId, undefined]) {
        const state = arrange();
        if (value === undefined) delete state.invoice[column]; else state.invoice[column] = value;
        const response = await patchInvoice(jsonRequest({ ...workspace, fundingAwardId: awardId, reviewedLink }), invoiceParams);
        expect(response.status).toBe(409); expect((await response.json()).error).toContain("link has changed");
      }
      expect(fundingAwardsSelectMock).not.toHaveBeenCalled(); expect(billingInvoicesUpdateMock).not.toHaveBeenCalled();
    });
    it.each([null, otherId, undefined])("refuses a stale or missing destination project %s", async project => {
      const state = arrange();
      if (project === undefined) delete state.award.project_id; else state.award.project_id = project;
      expect((await patchInvoice(jsonRequest({ ...workspace, fundingAwardId: awardId, reviewedLink }), invoiceParams)).status).toBe(409);
      expect(state.saved).toEqual([]); expect(billingInvoicesUpdateMock).not.toHaveBeenCalled();
    });
    it.each(["workspace", "unavailable", "conflict", "unlink destination"])("refuses an ambiguous reviewed destination %s", async kind => {
      const state = arrange();
      if (kind === "workspace") state.award.workspace_id = otherId;
      if (kind === "unavailable") state.awardError = { message: "not available" };
      if (kind === "conflict") state.invoice.project_id = otherId;
      expect((await patchInvoice(jsonRequest({ ...workspace, fundingAwardId: kind === "unlink destination" ? null : awardId,
        reviewedLink: { ...reviewedLink, projectId: state.invoice.project_id },
      }), invoiceParams)).status).toBe(409);
      expect(billingInvoicesUpdateMock).not.toHaveBeenCalled();
    });
    it.each([
      {}, { awardHandoffRevisionId: revisionId }, { currencyCode: "USD" },
      { awardHandoffRevisionId: otherId, currencyCode: "USD" }, { awardHandoffRevisionId: revisionId, currencyCode: "EUR" },
    ])("requires both current managed terms before linking %j", async terms => {
      const state = arrange();
      Object.assign(state.award, { latest_handoff_revision_id: revisionId, current_handoff_revision_id: revisionId });
      expect((await patchInvoice(jsonRequest({ ...workspace, fundingAwardId: awardId, reviewedLink, ...terms }), invoiceParams)).status).toBe(409);
      expect(billingInvoicesUpdateMock).not.toHaveBeenCalled();
    });
    it.each(["ordinary", "unlink", "missing current revision"])("refuses supplied managed terms after a destination downgrade to %s", async kind => {
      const state = arrange();
      if (kind === "missing current revision") state.award.latest_handoff_revision_id = revisionId;
      expect((await patchInvoice(jsonRequest({ ...workspace, fundingAwardId: kind === "unlink" ? null : awardId,
        awardHandoffRevisionId: revisionId, currencyCode: "USD",
      }), invoiceParams)).status).toBe(409);
      expect(billingInvoicesUpdateMock).not.toHaveBeenCalled();
    });
    const races = ["project_id", "funding_award_id", "status", "workspace_id", "amount", "invoice_date"].flatMap(column =>
      ["status", "link", "unlink"].flatMap(operation => [false, true].map(legacy => ({ column, operation, legacy })))
    );
    it.each(races)("refuses a concurrent $column change during $operation with legacy=$legacy", async ({ column, operation, legacy }) => {
      const state = arrange();
      const changed = column === "status" ? "rejected" : column === "amount" ? "800.00" : column === "invoice_date" ? "2026-12-14" : otherId;
      state.pendingProfile = legacy; state.beforeWrite = () => { state.invoice[column] = changed; };
      const body = operation === "status" ? { status: "rejected", rejectionReason: "Returned" } : {
        fundingAwardId: operation === "unlink" ? null : awardId,
        reviewedLink: { ...reviewedLink, awardProjectId: operation === "unlink" ? null : projectId },
      };
      const response = await patchInvoice(jsonRequest({ ...workspace, ...body }), invoiceParams);
      expect(response.status).toBe(409);
      expect(state.invoice[column]).toBe(changed); expect(state.saved).toEqual([]);
      expect(billingInvoicesUpdateMock).toHaveBeenCalledTimes(legacy ? 2 : 1);
      if (legacy) {
        expect(state.conditions[1]).toEqual(state.conditions[0]);
        expect(billingInvoicesUpdateSelectMock.mock.calls[1][0]).not.toContain("reimbursement_profile_id");
      }
      if (operation === "status") expect((await response.json()).error).toBe("This request changed. Reload and try again.");
    });
    it.each([false, true])("refuses a concurrent managed link with legacy=%s", async legacy => {
      const state = arrange(); state.pendingProfile = legacy;
      Object.assign(state.award, { latest_handoff_revision_id: revisionId, current_handoff_revision_id: revisionId });
      state.beforeWrite = () => { state.invoice.project_id = otherId; };
      expect((await patchInvoice(jsonRequest({ ...workspace, fundingAwardId: awardId, reviewedLink,
        awardHandoffRevisionId: revisionId, currencyCode: "USD",
      }), invoiceParams)).status).toBe(409);
      expect(state.saved).toEqual([]); expect(state.invoice.project_id).toBe(otherId);
      expect(billingInvoicesUpdateMock).toHaveBeenCalledTimes(legacy ? 2 : 1);
    });
    it("accepts a reviewed link when both projects are explicitly null", async () => {
      const state = arrange(); state.award.project_id = null;
      expect((await patchInvoice(jsonRequest({ ...workspace, fundingAwardId: awardId,
        reviewedLink: { ...reviewedLink, awardProjectId: null },
      }), invoiceParams)).status).toBe(200);
      expect(state.saved).toEqual([{ project_id: null, funding_award_id: awardId }]);
    });
    it.each([false, true])("supports an unreviewed old caller with null invoice fields and legacy=%s", async legacy => {
      const state = arrange(); state.invoice.status = null; state.invoice.amount = null; state.pendingProfile = legacy;
      expect((await patchInvoice(jsonRequest({ ...workspace, status: "rejected", rejectionReason: "Returned" }), invoiceParams)).status).toBe(200);
      expect(state.conditions[0]).toContainEqual(["status", "is", null]);
      expect(state.conditions[0]).toContainEqual(["amount", "is", null]); expect(state.saved).toHaveLength(1);
    });
    it("normalizes absent old invoice fields into null guards without an undefined filter", async () => {
      const state = arrange();
      for (const column of ["project_id", "funding_award_id", "status", "amount"]) delete state.invoice[column];
      state.beforeWrite = () => { Object.assign(state.invoice, { project_id: null, funding_award_id: null, status: null, amount: null }); };
      expect((await patchInvoice(jsonRequest({ ...workspace, status: "rejected", rejectionReason: "Returned" }), invoiceParams)).status).toBe(200);
      expect(state.conditions[0].filter(([, operator]) => operator === "is")).toEqual([
        ["project_id", "is", null], ["funding_award_id", "is", null], ["status", "is", null], ["amount", "is", null], ["invoice_date", "is", null],
      ]);
    });
    it.each([false, true])("requires a reviewed date to match even after fallback with legacy=%s", async legacy => {
      const state = arrange();
      state.invoice.invoice_date = "2026-12-10";
      state.pendingProfile = legacy;
      state.beforeWrite = () => { state.invoice.invoice_date = "2026-12-09"; };
      const response = await patchInvoice(jsonRequest({ ...workspace, fundingAwardId: awardId, reviewedLink }), invoiceParams);
      expect(response.status).toBe(409);
      expect((await response.json()).error).toContain("Reload the request and check the award");
      expect(state.saved).toEqual([]);
      expect(state.invoice.invoice_date).toBe("2026-12-09");
      expect(state.conditions).toHaveLength(legacy ? 2 : 1);
      for (const conditions of state.conditions) expect(conditions).toContainEqual(["invoice_date", "eq", "2026-12-10"]);
    });
    it("refuses a reviewed link matching zero rows without a legacy retry", async () => {
      const state = arrange();
      state.writeError = { code: "PGRST116", message: "Singular row expected", details: "The result contains 0 rows" };
      const response = await patchInvoice(jsonRequest({ ...workspace, fundingAwardId: awardId, reviewedLink }), invoiceParams);
      expect(response.status).toBe(409); expect((await response.json()).error).toContain("Reload the request and check the award");
      expect(billingInvoicesUpdateMock).toHaveBeenCalledTimes(1); expect(state.saved).toEqual([]);
    });
    it("preserves a real reviewed-link write failure without masking it as a stale link", async () => {
      const state = arrange(); state.writeError = { code: "57014", message: "canceling statement due to statement timeout" };
      const response = await patchInvoice(jsonRequest({ ...workspace, fundingAwardId: awardId, reviewedLink }), invoiceParams);
      expect(response.status).toBe(500); expect((await response.json()).error).toBe("Failed to update invoice record");
      expect(billingInvoicesUpdateMock).toHaveBeenCalledTimes(1); expect(state.saved).toEqual([]);
    });

    describe("draft corrections and document status", () => {
      const openedAt = "2026-12-20T18:00:00.123456+00:00";
      function draft(overrides: Record<string, unknown> = {}) {
        const state = arrange();
        Object.assign(state.invoice, {
          project_id: projectId, funding_award_id: awardId, amount: 10500, retention_percent: 5, retention_amount: 525,
          net_amount: 9975, period_start: "2026-10-01", period_end: "2026-10-31", updated_at: openedAt, ...overrides,
        });
        return state;
      }
      const send = (body: Record<string, unknown>) => patchInvoice(jsonRequest({ ...workspace, ...body }), invoiceParams);
      const edit = (changes: Record<string, unknown>, editedFrom: unknown = openedAt) => send({ edit: changes, editedFrom });

      it("corrects the amount and works out retention and net to the cent", async () => {
        const state = draft();
        expect((await edit({ amount: "1050.00" })).status).toBe(200);
        expect(state.saved).toEqual([{ amount: 1050, retention_percent: 5, retention_amount: 52.5, net_amount: 997.5 }]);
        // The award, project and status are never part of an edit.
        expect(state.invoice).toMatchObject({ status: "draft", funding_award_id: awardId, project_id: projectId });
      });

      it("changes only the other fields sent, and clears one sent empty", async () => {
        const state = draft();
        expect((await edit({ invoiceNumber: " 2A ", dueDate: "", notes: "Revised" })).status).toBe(200);
        expect(state.saved).toEqual([{ invoice_number: "2A", due_date: null, notes: "Revised" }]);
      });

      it.each(["internal_review", "submitted", "approved_for_payment", "paid", "rejected"])("refuses an edit of a request that is %s", async (status) => {
        const state = draft({ status });
        const response = await edit({ amount: "1050.00" });
        expect(response.status).toBe(409);
        expect((await response.json()).error).toContain("Only a draft can be edited.");
        expect(state.saved).toEqual([]);
        expect(billingInvoicesUpdateMock).not.toHaveBeenCalled();
      });

      it("refuses an edit made from an older version, before or during the save", async () => {
        const state = draft();
        const stale = await edit({ amount: "1050.00" }, "2026-12-19T18:00:00.000000+00:00");
        expect(stale.status).toBe(409);
        expect(billingInvoicesUpdateMock).not.toHaveBeenCalled();
        // Another session changes only the retention, which no other filter compares.
        state.beforeWrite = () => { Object.assign(state.invoice, { retention_percent: 10, updated_at: "2026-12-20T18:05:00+00:00" }); };
        const raced = await edit({ amount: "1050.00" });
        expect(raced.status).toBe(409);
        expect(await raced.json()).toEqual({ error: "This request changed. Reload and try again." });
        expect(state.saved).toEqual([]);
      });

      it.each([
        [{ amount: "0" }, 400, "above zero"],
        [{ amount: "1,050.00" }, 422, "two decimal places"],
        [{ amount: "10.005" }, 422, "two decimal places"],
        [{ retentionPercent: "101" }, 422, "retention"],
        [{ periodEnd: "2026-09-30" }, 422, "cannot end before it starts"],
        [{ dueDate: "2026-02-30" }, 400, "valid calendar date"],
        [{ invoiceDate: "2026-12-10", dueDate: "2026-12-01" }, 422, "due date cannot be before the invoice date"],
        [{ invoiceNumber: "  " }, 400, "Invoice number: Fill this in."],
        [{ status: "submitted" }, 400, "This entry is incomplete. Check each box and try again."],
        [{}, 400, "This entry is incomplete. Check each box and try again."],
      ])("refuses %j and saves nothing", async (changes, status, message) => {
        const state = draft();
        const response = await edit(changes);
        expect(response.status).toBe(status);
        expect((await response.json()).error).toContain(message);
        expect(state.saved).toEqual([]);
      });

      it("compares a corrected date with the saved one, and leaves a saved pair alone when neither is sent", async () => {
        const state = draft({ invoice_date: "2026-12-10", due_date: "2026-12-01" });
        for (const changes of [{ invoiceDate: "2026-12-02" }, { dueDate: "2026-12-09" }]) {
          const response = await edit(changes);
          expect(response.status).toBe(422);
          expect((await response.json()).error).toBe("The due date cannot be before the invoice date.");
        }
        expect(state.saved).toEqual([]);
        expect((await edit({ notes: "Revised" })).status).toBe(200);
        expect(state.saved).toEqual([{ notes: "Revised" }]);
      });

      it("keeps an edit apart from a status move, an award change and an unnamed version", async () => {
        const state = draft();
        for (const body of [
          { edit: { amount: "1" }, editedFrom: openedAt, status: "submitted" },
          { edit: { amount: "1" }, editedFrom: openedAt, fundingAwardId: null },
          { edit: { amount: "1" } },
          { supportingDocsStatus: "complete", status: "submitted" },
        ]) expect((await send(body)).status).toBe(400);
        expect(state.saved).toEqual([]);
      });

      it("warns when the corrected period starts before the award was obligated", async () => {
        const state = draft();
        state.award.obligated_on = "2026-09-15";
        expect(await (await edit({ notes: "Same period" })).json()).not.toHaveProperty("warnings");
        const body = await (await edit({ periodStart: "2026-09-01" })).json();
        expect(body.warnings).toEqual([expect.objectContaining({ code: "costs_before_obligation" })]);
        state.awardError = { message: "not available" };
        expect((await edit({ notes: "Again" })).status).toBe(503);
      });

      it("answers a number already used on the award as a conflict", async () => {
        const state = draft();
        state.writeError = { code: "23505", message: "duplicate key value" };
        const response = await edit({ invoiceNumber: "1" });
        expect(response.status).toBe(409);
        expect((await response.json()).error).toContain("already uses this number");
      });

      it("saves the document status on an open request and refuses it on a settled one", async () => {
        for (const status of ["draft", "submitted", "approved_for_payment"]) {
          const state = draft({ status });
          expect((await send({ supportingDocsStatus: "complete" })).status).toBe(200);
          expect(state.saved).toEqual([{ supporting_docs_status: "complete" }]);
        }
        for (const status of ["paid", "rejected"]) {
          const state = draft({ status });
          expect((await send({ supportingDocsStatus: "complete" })).status).toBe(409);
          expect(state.saved).toEqual([]);
        }
      });

      it("keeps both changes with owners and administrators, and away from the Planner Agent", async () => {
        const changes = [{ edit: { amount: "1" }, editedFrom: openedAt }, { supportingDocsStatus: "complete" }];
        const state = draft();
        for (const body of changes) {
          workspaceMembersMaybeSingleMock.mockResolvedValueOnce({ data: { workspace_id: workspace.workspaceId, role: "member" }, error: null });
          expect((await send(body)).status).toBe(403);
          const agent = new NextRequest("http://localhost/api/invoicing/invoices/invoice-1", {
            method: "PATCH",
            headers: { "content-type": "application/json", "x-openplan-assistant-execution-source": "planner_agent_quick_link" },
            body: JSON.stringify({ ...workspace, ...body }),
          });
          expect((await patchInvoice(agent, invoiceParams)).status).toBe(400);
        }
        expect(state.saved).toEqual([]);
      });
    });
  });
});

describe("DELETE /api/invoicing/invoices/[invoiceId]", () => {
  const invoiceId = "99999999-9999-4999-8999-999999999999";
  const workspaceId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const userId = "22222222-2222-4222-8222-222222222222";
  const updatedAt = "2026-12-20T18:00:00.123456+00:00";
  const removed = { id: invoiceId, invoice_number: "INV-1", amount: 400 };
  const deleteRow = vi.fn();
  let filters: Array<[string, unknown]>;

  beforeEach(() => {
    vi.clearAllMocks();
    filters = [];
    createApiAuditLoggerMock.mockReturnValue(mockAudit);
    authGetUserMock.mockResolvedValue({ data: { user: { id: userId } } });
    workspaceMembersMaybeSingleMock.mockResolvedValue({ data: { workspace_id: workspaceId, role: "admin" }, error: null });
    billingInvoicesSingleMock.mockReset().mockResolvedValue({ data: { id: invoiceId, workspace_id: workspaceId, status: "draft" }, error: null });
    deleteRow.mockReset().mockResolvedValue({ data: removed, error: null });
    createClientMock.mockResolvedValue({ auth: { getUser: authGetUserMock }, from: fromMock });
    const chain = {
      eq: (column: string, value: unknown) => { filters.push([column, value]); return chain; },
      select: () => ({ maybeSingle: deleteRow }),
    };
    createServiceRoleClientMock.mockReset().mockReturnValue({
      from: (table: string) => { expect(table).toBe("billing_invoice_records"); return { delete: () => chain }; },
    });
  });

  const send = (query: Record<string, string> = {}, headers: Record<string, string> = {}) =>
    deleteInvoice(
      new NextRequest(`http://localhost/api/invoicing/invoices/${invoiceId}?${new URLSearchParams({ workspaceId, updatedAt, ...query })}`, { method: "DELETE", headers }),
      { params: Promise.resolve({ invoiceId }) }
    );

  it("deletes only the draft the planner saw, and records what it held", async () => {
    expect((await send()).status).toBe(200);
    expect(Object.fromEntries(filters)).toEqual({ id: invoiceId, workspace_id: workspaceId, status: "draft", updated_at: updatedAt });
    expect(mockAudit.info).toHaveBeenCalledWith("billing_invoice_draft_deleted", { invoiceId, workspaceId, userId, deleted: removed });
  });

  it.each(["internal_review", "submitted", "approved_for_payment", "paid", "rejected"])("never deletes a request that is %s", async (status) => {
    billingInvoicesSingleMock.mockResolvedValue({ data: { id: invoiceId, workspace_id: workspaceId, status }, error: null });
    const response = await send();
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "Only a draft can be deleted. This request has left draft." });
    expect(createServiceRoleClientMock).not.toHaveBeenCalled();
  });

  it.each([
    ["a member", 403, () => workspaceMembersMaybeSingleMock.mockResolvedValue({ data: { workspace_id: workspaceId, role: "member" }, error: null })],
    ["someone outside the workspace", 403, () => workspaceMembersMaybeSingleMock.mockResolvedValue({ data: null, error: null })],
    ["a signed-out caller", 401, () => authGetUserMock.mockResolvedValue({ data: { user: null } })],
    ["a request from another workspace", 404, () => billingInvoicesSingleMock.mockResolvedValue({ data: { id: invoiceId, workspace_id: userId, status: "draft" }, error: null })],
    ["a failed read", 503, () => billingInvoicesSingleMock.mockResolvedValue({ data: null, error: { message: "connection reset" } })],
  ])("refuses %s before reaching the service role", async (_case, status, arrange) => {
    arrange();
    expect((await send()).status).toBe(status);
    expect(createServiceRoleClientMock).not.toHaveBeenCalled();
  });

  it.each([
    ["was demoted", { workspace_id: workspaceId, role: "member" }],
    ["left the workspace", null],
  ])("keeps the draft when the admin %s after the first check", async (_case, later) => {
    workspaceMembersMaybeSingleMock
      .mockResolvedValueOnce({ data: { workspace_id: workspaceId, role: "admin" }, error: null })
      .mockResolvedValueOnce({ data: later, error: null });
    expect((await send()).status).toBe(403);
    expect(createServiceRoleClientMock).not.toHaveBeenCalled();
  });

  it("refuses the Planner Agent and a call that does not name the version it saw", async () => {
    expect((await send({}, { "x-openplan-assistant-execution-source": "planner_agent_quick_link" })).status).toBe(403);
    expect((await send({ updatedAt: "" })).status).toBe(400);
    expect(createServiceRoleClientMock).not.toHaveBeenCalled();
  });

  it.each([
    ["changed while the planner was deciding", { data: null, error: null }, 409, "This request changed. Reload and try again."],
    ["sits on a closed award", { data: null, error: { code: "23514", message: "Reopen the closed award" } }, 409, "This award is closed. Reopen it before deleting the draft."],
    ["fails in the database", { data: null, error: { code: "57014", message: "timeout" } }, 500, "The draft was not deleted. Try again."],
  ])("says so when the draft %s", async (_case, result, status, error) => {
    deleteRow.mockResolvedValue(result);
    const response = await send();
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error });
    expect(mockAudit.info).not.toHaveBeenCalled();
  });
});
