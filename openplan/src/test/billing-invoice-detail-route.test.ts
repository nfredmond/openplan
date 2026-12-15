import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
const fundingAwardsEqMock = vi.fn(() => ({ single: fundingAwardsSingleMock }));
const fundingAwardsSelectMock = vi.fn(() => ({ eq: fundingAwardsEqMock }));

const billingInvoicesSingleMock = vi.fn();
const awardClaimsLimit = vi.fn();
const billingInvoicesEqMock = vi.fn(() => ({ single: billingInvoicesSingleMock, limit: awardClaimsLimit }));
const billingInvoicesSelectMock = vi.fn(() => ({ eq: billingInvoicesEqMock }));

const billingInvoicesUpdateSingleMock = vi.fn();
const billingInvoicesUpdateSelectMock = vi.fn(() => ({ single: billingInvoicesUpdateSingleMock }));
const billingInvoicesUpdateEqMock = vi.fn();
const billingInvoicesUpdateFilterMock = vi.fn();
const billingInvoicesUpdateMock = vi.fn(() => ({ eq: billingInvoicesUpdateEqMock }));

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

import { PATCH as patchInvoice } from "@/app/api/invoicing/invoices/[invoiceId]/route";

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
    createServiceRoleClientMock.mockReset();
    awardClaimsLimit.mockResolvedValue({ data: [], count: 0, error: null });
    calendarRead.mockResolvedValue({ data: { time_zone: "America/Los_Angeles", home_country_code: "US" }, error: null });
    const conditions = { eq: billingInvoicesUpdateEqMock, filter: billingInvoicesUpdateFilterMock, select: billingInvoicesUpdateSelectMock };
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
        id: "99999999-9999-4999-8999-999999999999",
        workspace_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        project_id: null,
        funding_award_id: null,
        invoice_date: null,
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
    expect(fundingAwardsSelectMock).toHaveBeenCalledWith("id, awarded_amount, latest_handoff_revision_id");
    expect(billingInvoicesSelectMock).toHaveBeenCalledWith("id, status, amount", { count: "exact" });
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

  it("reports a zero-row update as a refused write, not as an opaque failure", async () => {
    // `.maybeSingle()`-shaped news that nothing changed: no error, no row.
    billingInvoicesUpdateSingleMock.mockResolvedValueOnce({ data: null, error: null });

    const response = await patchInvoice(
      jsonRequest({
        workspaceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        status: "submitted",
      }),
      { params: Promise.resolve({ invoiceId: "99999999-9999-4999-8999-999999999999" }) }
    );

    // The invoice was already read back through the caller's own client and
    // cleared the workspace and role checks, so zero rows is the database
    // refusing a write the application allowed — a 500 that says which.
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.error).toBe("The invoice was not saved");
    expect(body.details).toContain("row-level security");
    expect(mockAudit.error).toHaveBeenCalledWith(
      "billing_invoice_update_matched_no_rows",
      expect.objectContaining({ invoiceId: "99999999-9999-4999-8999-999999999999" })
    );
    expect(mockAudit.error).not.toHaveBeenCalledWith("billing_invoice_update_failed", expect.anything());
  });

  it("reports a PGRST116 update the same way, without retrying against the legacy select", async () => {
    billingInvoicesUpdateSingleMock.mockResolvedValueOnce({
      data: null,
      error: { details: "The result contains 0 rows", code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" },
    });

    const response = await patchInvoice(
      jsonRequest({
        workspaceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        status: "submitted",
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
        status: "submitted",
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
        ["funding_award_id", "is", null], ["invoice_date", "eq", "2026-12-14"],
      ]);
      expect(billingInvoicesUpdateEqMock.mock.calls).toEqual([
        ["id", request.id], ["status", "approved_for_payment"], ["amount", "400.00"], ["workspace_id", workspace.workspaceId],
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

  it("answers a relink onto an award that already uses the number as a conflict", async () => {
    billingInvoicesUpdateSingleMock.mockResolvedValueOnce({ data: null, error: { code: "23505", message: "duplicate key" } });
    const response = await patchInvoice(
      jsonRequest({ ...workspace, fundingAwardId: "77777777-7777-4777-8777-777777777777" }),
      invoiceParams
    );
    expect(response.status).toBe(409);
    expect((await response.json()).error).toContain("already uses this number");
  });
});
