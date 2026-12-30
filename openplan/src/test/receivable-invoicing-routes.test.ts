import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COUNTED_INVOICE_COLUMNS, countedInvoicesQuery, type CountedInvoiceFixture } from "./helpers/counted-invoices-fake";
import { NextRequest } from "next/server";
import { WORKSPACE_CALENDAR_COLUMNS } from "@/lib/time/workspace-calendar";

const createClientMock = vi.fn();
const createServiceRoleClientMock = vi.fn();
const createApiAuditLoggerMock = vi.fn();
const authGetUserMock = vi.fn();

// workspace_members
const membersMaybeSingleMock = vi.fn();
const membersEqUserMock = vi.fn(() => ({ maybeSingle: membersMaybeSingleMock }));
const membersEqWorkspaceMock = vi.fn(() => ({ eq: membersEqUserMock }));
const membersSelectMock = vi.fn(() => ({ eq: membersEqWorkspaceMock }));

// invoicing_clients
const clientLookupSingleMock = vi.fn();
const clientLookupEqMock = vi.fn(() => ({ single: clientLookupSingleMock }));
const clientSelectMock = vi.fn(() => ({ eq: clientLookupEqMock }));
const clientInsertSingleMock = vi.fn();
const clientInsertSelectMock = vi.fn(() => ({ single: clientInsertSingleMock }));
const clientInsertMock = vi.fn(() => ({ select: clientInsertSelectMock }));
const clientUpdateSingleMock = vi.fn();
const clientUpdateSelectMock = vi.fn(() => ({ single: clientUpdateSingleMock }));
const clientUpdateEqMock = vi.fn(() => ({ select: clientUpdateSelectMock }));
const clientUpdateMock = vi.fn(() => ({ eq: clientUpdateEqMock }));

// invoicing_engagements
const engagementSingleMock = vi.fn();
const engagementEqMock = vi.fn(() => ({ single: engagementSingleMock }));
const engagementSelectMock = vi.fn(() => ({ eq: engagementEqMock }));
const engagementInsertSingleMock = vi.fn();
const engagementInsertSelectMock = vi.fn(() => ({ single: engagementInsertSingleMock }));
const engagementInsertMock = vi.fn(() => ({ select: engagementInsertSelectMock }));
const engagementUpdateSingleMock = vi.fn();
const engagementUpdateSelectMock = vi.fn(() => ({ single: engagementUpdateSingleMock }));
const engagementUpdateMatchMock = vi.fn(() => ({ select: engagementUpdateSelectMock }));
const engagementUpdateMock = vi.fn(() => ({ match: engagementUpdateMatchMock }));

// projects
const projectSingleMock = vi.fn();
const projectEqMock = vi.fn(() => ({ single: projectSingleMock }));
const projectSelectMock = vi.fn(() => ({ eq: projectEqMock }));

// project_deliverables / project_milestones — select().in() lists
const deliverablesInMock = vi.fn();
const deliverablesSelectMock = vi.fn(() => ({ in: deliverablesInMock }));
const milestonesInMock = vi.fn();
const milestonesSelectMock = vi.fn(() => ({ in: milestonesInMock }));

// invoicing_time_entries — select().in() lookups plus update().in() writes.
// The void-unstamp path awaits update().in() directly (thenable); the stamp
// path chains .is("billed_line_item_id", null).select("id") and verifies the
// row count. Override timeEntryStampResult to simulate a lost race.
let timeEntryStampResult:
  | ((ids: string[]) => { data: Array<{ id: string }> | null; error: { message: string } | null })
  | null = null;
const timeEntrySelectInMock = vi.fn();
const timeEntrySelectMock = vi.fn(() => ({ in: timeEntrySelectInMock }));
const stampFilters = { eq: vi.fn().mockReturnThis(), gte: vi.fn().mockReturnThis(), lte: vi.fn().mockReturnThis() };
const timeEntryUpdateInMock = vi.fn((_column: unknown, ids: unknown) => ({
  then: (resolve: (value: unknown) => void) => resolve({ error: null }),
  is: vi.fn(() => ({
    ...stampFilters,
    select: vi.fn(async () =>
      timeEntryStampResult
        ? timeEntryStampResult(ids as string[])
        : { data: (ids as string[]).map((id) => ({ id })), error: null }
    ),
  })),
}));
const timeEntryUpdateMock = vi.fn(() => ({ in: timeEntryUpdateInMock }));

// client_invoices — detail single, awaited list (NTE read), GET list chain,
// insert, update. One self-returning chain serves every select shape.
const invoiceDetailSingleMock = vi.fn();
const invoiceListResultMock = vi.fn(() => ({ data: [] as unknown[], error: null as { message: string } | null }));
const invoiceLimitMock = vi.fn();
type InvoiceQueryChain = {
  eq: (...args: unknown[]) => InvoiceQueryChain;
  order: (...args: unknown[]) => { limit: typeof invoiceLimitMock };
  single: typeof invoiceDetailSingleMock;
  then: (resolve: (value: unknown) => void) => void;
};
const invoiceQueryChain: InvoiceQueryChain = {
  eq: vi.fn(() => invoiceQueryChain),
  order: () => ({ limit: invoiceLimitMock }),
  single: invoiceDetailSingleMock,
  then: (resolve) => resolve(invoiceListResultMock()),
};
/** The invoices the engagement summary counted, read for their currencies. */
let countedInvoices: CountedInvoiceFixture[] = [];
const invoiceSelectMock = vi.fn((columns?: string) =>
  columns === COUNTED_INVOICE_COLUMNS ? countedInvoicesQuery(countedInvoices) : invoiceQueryChain);
const invoiceInsertSingleMock = vi.fn();
const invoiceInsertSelectMock = vi.fn(() => ({ single: invoiceInsertSingleMock }));
const invoiceInsertMock = vi.fn(() => ({ select: invoiceInsertSelectMock }));
const invoiceUpdateSingleMock = vi.fn();
const invoiceUpdateSelectMock = vi.fn(() => ({ single: invoiceUpdateSingleMock }));
const invoiceUpdateEqMock = vi.fn(() => ({ select: invoiceUpdateSelectMock, eq:vi.fn().mockReturnThis(), is:vi.fn().mockReturnThis() }));
const invoiceUpdateMock = vi.fn(() => ({ eq: invoiceUpdateEqMock }));

// client_invoice_line_items — insert().select() for new sets, plain awaited
// insert for the compensating snapshot restore (thenable, like the rate-entries
// restore mock), select().eq() for the current set, delete().eq().
const lineInsertSelectMock = vi.fn();
const lineRestoreResultMock = vi.fn(() => ({ error: null as { message: string } | null }));
const lineInsertMock = vi.fn(() => ({
  select: lineInsertSelectMock,
  then: (resolve: (value: { error: { message: string } | null }) => void) => resolve(lineRestoreResultMock()),
}));
const lineSelectEqMock = vi.fn();
const lineSelectMock = vi.fn(() => ({ eq: lineSelectEqMock }));
const lineDeleteEqMock = vi.fn();
const lineDeleteMock = vi.fn(() => ({ eq: lineDeleteEqMock }));

// replace_client_invoice_lines: rpc().select(projection) resolves the new line rows.
const rpcSelectMock = vi.fn();
const summaryRpcMock = vi.fn<() => { data: unknown; error: { code?: string; message: string } | null }>();
const rpcMock = vi.fn((name: string, _args: unknown) => name === "engagement_billed_summaries_v1" ? Promise.resolve(summaryRpcMock()) : { select: rpcSelectMock });

// service-role client: the compensating delete of a half-created invoice.
const serviceInvoiceDeleteEqMock = vi.fn();
const serviceInvoiceDeleteMock = vi.fn(() => ({ eq: serviceInvoiceDeleteEqMock }));
const serviceFromMock = vi.fn((table: string) => {
  if (table === "client_invoices") {
    return { delete: serviceInvoiceDeleteMock };
  }
  throw new Error(`Unexpected service table: ${table}`);
});

// workspaces: the calendar read (time zone) behind sent and paid dates.
const workspaceCalendarMaybeSingleMock = vi.fn(
  async (): Promise<{ data: unknown; error: { message: string } | null }> => ({
    data: { time_zone: null, home_country_code: null },
    error: null,
  })
);
const workspaceCalendarEqMock = vi.fn((column: string, value: string) => {
  void column;
  void value;
  return { maybeSingle: workspaceCalendarMaybeSingleMock };
});
const workspaceCalendarSelectMock = vi.fn((columns: string) => {
  void columns;
  return { eq: workspaceCalendarEqMock };
});

const fromMock = vi.fn((table: string) => {
  if (table === "workspaces") {
    return { select: workspaceCalendarSelectMock };
  }
  if (table === "workspace_members") {
    return { select: membersSelectMock };
  }
  if (table === "invoicing_clients") {
    return { select: clientSelectMock, insert: clientInsertMock, update: clientUpdateMock };
  }
  if (table === "invoicing_engagements") {
    return { select: engagementSelectMock, insert: engagementInsertMock, update: engagementUpdateMock };
  }
  if (table === "projects") {
    return { select: projectSelectMock };
  }
  if (table === "project_deliverables") {
    return { select: deliverablesSelectMock };
  }
  if (table === "project_milestones") {
    return { select: milestonesSelectMock };
  }
  if (table === "invoicing_time_entries") {
    return { select: timeEntrySelectMock, update: timeEntryUpdateMock };
  }
  if (table === "client_invoices") {
    return { select: invoiceSelectMock, insert: invoiceInsertMock, update: invoiceUpdateMock };
  }
  if (table === "client_invoice_line_items") {
    return { select: lineSelectMock, insert: lineInsertMock, delete: lineDeleteMock };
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

import { POST as postClient } from "@/app/api/invoicing/clients/route";
import { PATCH as patchClient } from "@/app/api/invoicing/clients/[clientId]/route";
import { POST as postEngagement } from "@/app/api/invoicing/engagements/route";
import { PATCH as patchEngagement } from "@/app/api/invoicing/engagements/[engagementId]/route";
import {
  GET as listClientInvoices,
  POST as postClientInvoice,
} from "@/app/api/invoicing/client-invoices/route";
import { PATCH as patchClientInvoice } from "@/app/api/invoicing/client-invoices/[invoiceId]/route";

const WORKSPACE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_WORKSPACE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const USER = "22222222-2222-4222-8222-222222222222";
const CLIENT = "33333333-3333-4333-8333-333333333333";
const ENGAGEMENT = "44444444-4444-4444-8444-444444444444";
const OTHER_ENGAGEMENT = "45454545-4545-4545-8454-454545454545";
const PROJECT = "55555555-5555-4555-8555-555555555555";
const OTHER_PROJECT = "56565656-5656-4556-8565-565656565656";
const DELIVERABLE = "66666666-6666-4666-8666-666666666666";
const INVOICE = "77777777-7777-4777-8777-777777777777";
const LINE_ITEM_1 = "88888888-8888-4888-8888-888888888888";
const LINE_ITEM_2 = "89898989-8989-4889-8898-898989898989";
const OTHER_LINE_ITEM = "80808080-8080-4880-8808-808080808080";
const TIME_ENTRY = "99999999-9999-4999-8999-999999999999";

function jsonRequest(url: string, method: string, payload: unknown) {
  return new NextRequest(url, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

const sourceTime = {
  id: TIME_ENTRY, workspace_id: WORKSPACE, engagement_id: ENGAGEMENT,
  billed_line_item_id: null, billable: true, entry_date: "2026-12-01",
};

const invoicePayload = {
  workspaceId: WORKSPACE,
  clientId: CLIENT,
  engagementId: ENGAGEMENT,
  invoiceNumber: "INV-001",
  allDates: true,
  lineItems: [
    {
      description: "Corridor study, July",
      quantity: 10,
      unitAmount: 150,
      sourceTimeEntryIds: [TIME_ENTRY],
    },
  ],
};

function summarySnapshot(ceiling: string | null = null, billed = "0.00", draft = "0.00", billedMissing = "0") {
  return { data: { version: 1, workspace_id: WORKSPACE, engagement_id: ENGAGEMENT, exclude_invoice_id: null, complete: true, error: null,
    data: [{ engagement_id: ENGAGEMENT, not_to_exceed_amount: ceiling,
      billed: { amount: billed, missing: billedMissing, invalid: "0" }, draft: { amount: draft, missing: "0", invalid: "0" } }] }, error: null };
}

beforeEach(() => {
  vi.clearAllMocks();
  countedInvoices = [];
  createApiAuditLoggerMock.mockReturnValue(mockAudit);
  summaryRpcMock.mockReset().mockReturnValue(summarySnapshot());

  authGetUserMock.mockResolvedValue({ data: { user: { id: USER } } });

  membersMaybeSingleMock.mockResolvedValue({
    data: { workspace_id: WORKSPACE, role: "owner" },
    error: null,
  });

  clientLookupSingleMock.mockResolvedValue({
    data: { id: CLIENT, workspace_id: WORKSPACE },
    error: null,
  });
  clientInsertSingleMock.mockResolvedValue({
    data: { id: CLIENT, workspace_id: WORKSPACE, name: "River County RTPA" },
    error: null,
  });
  clientUpdateSingleMock.mockResolvedValue({
    data: { id: CLIENT, workspace_id: WORKSPACE, name: "River County RTPA" },
    error: null,
  });

  engagementSingleMock.mockResolvedValue({
    data: {
      id: ENGAGEMENT,
      workspace_id: WORKSPACE,
      client_id: CLIENT,
      project_id: null,
      not_to_exceed_amount: null,
    },
    error: null,
  });
  engagementInsertSingleMock.mockResolvedValue({
    data: { id: ENGAGEMENT, workspace_id: WORKSPACE, client_id: CLIENT, title: "On-call modeling" },
    error: null,
  });
  engagementUpdateSingleMock.mockResolvedValue({
    data: { id: ENGAGEMENT, workspace_id: WORKSPACE, client_id: CLIENT, title: "On-call modeling" },
    error: null,
  });

  projectSingleMock.mockResolvedValue({
    data: { id: PROJECT, workspace_id: WORKSPACE },
    error: null,
  });

  deliverablesInMock.mockResolvedValue({ data: [{ id: DELIVERABLE, project_id: PROJECT }], error: null });
  milestonesInMock.mockResolvedValue({ data: [], error: null });

  timeEntrySelectInMock.mockResolvedValue({
    data: [sourceTime],
    error: null,
  });
  timeEntryStampResult = null;

  invoiceDetailSingleMock.mockResolvedValue({
    data: {
      id: INVOICE,
      workspace_id: WORKSPACE,
      engagement_id: ENGAGEMENT,
      project_id: PROJECT,
      status: "draft",
      retention_percent: 0,
      invoice_date: "2026-10-01",
    },
    error: null,
  });
  invoiceListResultMock.mockReturnValue({ data: [], error: null });
  invoiceLimitMock.mockResolvedValue({ data: [], error: null });
  invoiceInsertSingleMock.mockResolvedValue({
    data: { id: INVOICE, workspace_id: WORKSPACE, invoice_number: "INV-001", status: "draft" },
    error: null,
  });
  invoiceUpdateSingleMock.mockResolvedValue({
    data: { id: INVOICE, workspace_id: WORKSPACE, invoice_number: "INV-001", status: "draft" },
    error: null,
  });

  lineInsertSelectMock.mockResolvedValue({
    data: [{ id: LINE_ITEM_1, invoice_id: INVOICE, position: 0, amount: 1500 }],
    error: null,
  });
  lineRestoreResultMock.mockReturnValue({ error: null });
  lineSelectEqMock.mockResolvedValue({
    data: [
      {
        id: LINE_ITEM_1,
        invoice_id: INVOICE,
        position: 0,
        description: "Old line",
        quantity: null,
        unit_label: null,
        unit_amount: null,
        amount: 100,
        deliverable_id: null,
        milestone_id: null,
      },
    ],
    error: null,
  });
  lineDeleteEqMock.mockResolvedValue({ error: null });

  serviceInvoiceDeleteEqMock.mockResolvedValue({ error: null });

  rpcSelectMock.mockResolvedValue({
    data: [{ id: LINE_ITEM_2, invoice_id: INVOICE, position: 0, description: "Revised scope", amount: 250 }],
    error: null,
  });

  createClientMock.mockResolvedValue({
    auth: { getUser: authGetUserMock },
    from: fromMock,
    rpc: rpcMock,
  });
  createServiceRoleClientMock.mockReturnValue({ from: serviceFromMock });
});

describe("POST /api/invoicing/clients", () => {
  it("returns 401 when unauthenticated", async () => {
    authGetUserMock.mockResolvedValueOnce({ data: { user: null } });

    const response = await postClient(
      jsonRequest("http://localhost/api/invoicing/clients", "POST", { workspaceId: WORKSPACE, name: "River County RTPA" })
    );

    expect(response.status).toBe(401);
  });

  it("returns 403 when a member-role user attempts a client write", async () => {
    membersMaybeSingleMock.mockResolvedValueOnce({
      data: { workspace_id: WORKSPACE, role: "member" },
      error: null,
    });

    const response = await postClient(
      jsonRequest("http://localhost/api/invoicing/clients", "POST", { workspaceId: WORKSPACE, name: "River County RTPA" })
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: "Owner or admin role required for invoice writes" });
  });

  it("creates a client", async () => {
    const response = await postClient(
      jsonRequest("http://localhost/api/invoicing/clients", "POST", {
        workspaceId: WORKSPACE,
        name: "River County RTPA",
        clientKind: "public_agency",
        contactEmail: "billing@example.gov",
      })
    );

    expect(response.status).toBe(201);
    expect(clientInsertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        workspace_id: WORKSPACE,
        name: "River County RTPA",
        client_kind: "public_agency",
        contact_email: "billing@example.gov",
        created_by: USER,
      })
    );
  });
});

describe("PATCH /api/invoicing/clients/[clientId]", () => {
  const context = { params: Promise.resolve({ clientId: CLIENT }) };

  it("hides a client from another workspace as not found", async () => {
    clientLookupSingleMock.mockResolvedValueOnce({
      data: { id: CLIENT, workspace_id: OTHER_WORKSPACE },
      error: null,
    });

    const response = await patchClient(
      jsonRequest(`http://localhost/api/invoicing/clients/${CLIENT}`, "PATCH", {
        workspaceId: WORKSPACE,
        name: "Renamed",
      }),
      context
    );

    expect(response.status).toBe(404);
    expect(clientUpdateMock).not.toHaveBeenCalled();
  });

  it("updates a client", async () => {
    const response = await patchClient(
      jsonRequest(`http://localhost/api/invoicing/clients/${CLIENT}`, "PATCH", {
        workspaceId: WORKSPACE,
        name: "Renamed",
        notes: null,
      }),
      context
    );

    expect(response.status).toBe(200);
    expect(clientUpdateMock).toHaveBeenCalledWith({ name: "Renamed", notes: null });
  });

  it("names a policy refusal when the update matches no rows, rather than 'Failed to update'", async () => {
    // The route read this client back through the caller's own client and
    // passed the role check, so zero matched rows is the database refusing a
    // write the application had already allowed — a 500 that says so.
    clientUpdateSingleMock.mockResolvedValueOnce({
      data: null,
      error: { details: "The result contains 0 rows", code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" },
    });

    const response = await patchClient(
      jsonRequest(`http://localhost/api/invoicing/clients/${CLIENT}`, "PATCH", {
        workspaceId: WORKSPACE,
        name: "Renamed",
      }),
      context
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      error: "The client was not saved",
      details: expect.stringContaining("not be allowed to make this change"),
    });
    expect(mockAudit.error).toHaveBeenCalledWith(
      "invoicing_client_update_matched_no_rows",
      expect.objectContaining({ clientId: CLIENT, workspaceId: WORKSPACE })
    );
    expect(mockAudit.error).not.toHaveBeenCalledWith("invoicing_client_update_failed", expect.anything());
  });
});

describe("POST /api/invoicing/engagements", () => {
  it("rejects a client from another workspace", async () => {
    clientLookupSingleMock.mockResolvedValueOnce({
      data: { id: CLIENT, workspace_id: OTHER_WORKSPACE },
      error: null,
    });

    const response = await postEngagement(
      jsonRequest("http://localhost/api/invoicing/engagements", "POST", {
        workspaceId: WORKSPACE,
        clientId: CLIENT,
        title: "On-call modeling",
      })
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "Client is not available in the requested workspace",
    });
    expect(engagementInsertMock).not.toHaveBeenCalled();
  });

  it("refuses a contract ending before it starts", async () => {
    const response = await postEngagement(jsonRequest("http://localhost/api/invoicing/engagements", "POST", {
      workspaceId: WORKSPACE, clientId: CLIENT, title: "Planning", startDate: "2027-04-02", endDate: "2027-04-01",
    }));
    expect(response.status).toBe(400);
    expect(engagementInsertMock).not.toHaveBeenCalled();
  });

  it("creates an engagement with a not-to-exceed ceiling", async () => {
    const response = await postEngagement(
      jsonRequest("http://localhost/api/invoicing/engagements", "POST", {
        workspaceId: WORKSPACE,
        clientId: CLIENT,
        projectId: PROJECT,
        title: "On-call modeling",
        billingBasis: "time_and_materials",
        notToExceedAmount: 50000,
      })
    );

    expect(response.status).toBe(201);
    expect(engagementInsertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        workspace_id: WORKSPACE,
        client_id: CLIENT,
        project_id: PROJECT,
        title: "On-call modeling",
        billing_basis: "time_and_materials",
        not_to_exceed_amount: 50000,
        created_by: USER,
      })
    );
  });
});

describe("PATCH /api/invoicing/engagements/[engagementId]", () => {
  const context = { params: Promise.resolve({ engagementId: ENGAGEMENT }) };

  it("hides an engagement from another workspace as not found", async () => {
    engagementSingleMock.mockResolvedValueOnce({
      data: { id: ENGAGEMENT, workspace_id: OTHER_WORKSPACE },
      error: null,
    });

    const response = await patchEngagement(
      jsonRequest(`http://localhost/api/invoicing/engagements/${ENGAGEMENT}`, "PATCH", {
        workspaceId: WORKSPACE,
        status: "closed",
      }),
      context
    );

    expect(response.status).toBe(404);
    expect(engagementUpdateMock).not.toHaveBeenCalled();
  });

  it("checks a changed date against the other stored date and allows a one-day contract", async () => {
    for (const endDate of ["2027-04-01", "2027-04-02"]) {
      engagementSingleMock.mockResolvedValueOnce({
        data: { id: ENGAGEMENT, workspace_id: WORKSPACE, client_id: CLIENT, start_date: "2027-04-02", updated_at: "2026-12-01T10:20:00Z" }, error: null,
      });
      const response = await patchEngagement(jsonRequest(`http://localhost/api/invoicing/engagements/${ENGAGEMENT}`,
        "PATCH", { workspaceId: WORKSPACE, endDate }), context);
      expect(engagementSelectMock).toHaveBeenCalledWith(expect.stringContaining("start_date, end_date, updated_at"));
      expect(response.status).toBe(endDate === "2027-04-01" ? 400 : 200);
    }
    expect(engagementUpdateMatchMock).toHaveBeenCalledWith({ id: ENGAGEMENT, updated_at: "2026-12-01T10:20:00Z" });
    expect(engagementUpdateMock).toHaveBeenCalledOnce();
  });

  it("saves another field of a contract whose stored dates are reversed", async () => {
    engagementSingleMock.mockResolvedValueOnce({
      data: { id: ENGAGEMENT, workspace_id: WORKSPACE, client_id: CLIENT, start_date: "2027-04-02", end_date: "2027-04-01" }, error: null,
    });
    const response = await patchEngagement(jsonRequest(`http://localhost/api/invoicing/engagements/${ENGAGEMENT}`,
      "PATCH", { workspaceId: WORKSPACE, status: "closed" }), context);
    expect(response.status).toBe(200);
    expect(engagementUpdateMock).toHaveBeenCalledWith({ status: "closed" });
  });

  it("updates engagement status and clears the ceiling", async () => {
    const response = await patchEngagement(
      jsonRequest(`http://localhost/api/invoicing/engagements/${ENGAGEMENT}`, "PATCH", {
        workspaceId: WORKSPACE,
        status: "closed",
        notToExceedAmount: null,
      }),
      context
    );

    expect(response.status).toBe(200);
    expect(engagementUpdateMock).toHaveBeenCalledWith({ status: "closed", not_to_exceed_amount: null });
  });

  it("names a policy refusal when the update matches no rows, rather than 'Failed to update'", async () => {
    // `.maybeSingle()`'s shape of the same news: no error, no row.
    engagementUpdateSingleMock.mockResolvedValueOnce({ data: null, error: null });

    const response = await patchEngagement(
      jsonRequest(`http://localhost/api/invoicing/engagements/${ENGAGEMENT}`, "PATCH", {
        workspaceId: WORKSPACE,
        status: "closed",
      }),
      context
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      error: "The contract was not saved",
      details: expect.stringContaining("not be allowed to make this change"),
    });
    expect(mockAudit.error).toHaveBeenCalledWith(
      "invoicing_engagement_update_matched_no_rows",
      expect.objectContaining({ engagementId: ENGAGEMENT, workspaceId: WORKSPACE })
    );
    expect(mockAudit.error).not.toHaveBeenCalledWith("invoicing_engagement_update_failed", expect.anything());
  });
});

describe("POST /api/invoicing/client-invoices", () => {
  it("returns 401 when unauthenticated", async () => {
    authGetUserMock.mockResolvedValueOnce({ data: { user: null } });

    const response = await postClientInvoice(
      jsonRequest("http://localhost/api/invoicing/client-invoices", "POST", invoicePayload)
    );

    expect(response.status).toBe(401);
  });

  it("refuses a viewer before looking up or linking any invoice hours", async () => {
    membersMaybeSingleMock.mockResolvedValueOnce({ data: { workspace_id: WORKSPACE, role: "viewer" }, error: null });
    const response = await postClientInvoice(jsonRequest("http://localhost/api/invoicing/client-invoices", "POST", invoicePayload));
    expect(response.status).toBe(403);
    expect(timeEntrySelectMock).not.toHaveBeenCalled();
    expect(invoiceInsertMock).not.toHaveBeenCalled();
  });

  it("rejects a client from another workspace", async () => {
    clientLookupSingleMock.mockResolvedValueOnce({
      data: { id: CLIENT, workspace_id: OTHER_WORKSPACE },
      error: null,
    });

    const response = await postClientInvoice(
      jsonRequest("http://localhost/api/invoicing/client-invoices", "POST", invoicePayload)
    );

    expect(response.status).toBe(400);
    expect(invoiceInsertMock).not.toHaveBeenCalled();
  });

  it("rejects an engagement that does not belong to the selected client", async () => {
    engagementSingleMock.mockResolvedValueOnce({
      data: {
        id: ENGAGEMENT,
        workspace_id: WORKSPACE,
        client_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        project_id: null,
        not_to_exceed_amount: null,
      },
      error: null,
    });

    const response = await postClientInvoice(
      jsonRequest("http://localhost/api/invoicing/client-invoices", "POST", invoicePayload)
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "Contract does not belong to the selected client",
    });
    expect(invoiceInsertMock).not.toHaveBeenCalled();
  });

  it("rejects a line deliverable outside the invoice's project", async () => {
    deliverablesInMock.mockResolvedValueOnce({
      data: [{ id: DELIVERABLE, project_id: OTHER_PROJECT }],
      error: null,
    });

    const response = await postClientInvoice(
      jsonRequest("http://localhost/api/invoicing/client-invoices", "POST", {
        ...invoicePayload,
        projectId: PROJECT,
        lineItems: [{ description: "Task 1 deliverable", amount: 5000, deliverableId: DELIVERABLE }],
      })
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "Line item deliverable does not belong to the invoice's project",
    });
    expect(invoiceInsertMock).not.toHaveBeenCalled();
  });

  it.each([
    [{ entry_date: "2026-11-30" }, 409],
    [{ entry_date: "2027-01-01" }, 409],
    [{ billable: false }, 409],
    [{ workspace_id: OTHER_WORKSPACE }, 400],
    [{ id: OTHER_LINE_ITEM }, 400],
  ] as const)("checks saved sources against the final period and ownership %j", async (change, status) => {
    timeEntrySelectInMock.mockResolvedValueOnce({ data: [{ ...sourceTime, ...change }], error: null });
    const response = await postClientInvoice(jsonRequest("http://localhost/api/invoicing/client-invoices", "POST", {
      ...invoicePayload, allDates: false, periodStart: "2026-12-01", periodEnd: "2026-12-31",
    }));
    expect(response.status).toBe(status);
    expect(timeEntrySelectMock).toHaveBeenCalledWith("id, workspace_id, engagement_id, billed_line_item_id, entry_date, billable");
    expect(invoiceInsertMock).not.toHaveBeenCalled();
  });

  it("requires a complete period or explicit all dates for time, even when a pull is bypassed", async () => {
    for (const dates of [{ allDates: false }, { periodEnd: "2026-12-01" }, { allDates: false, periodStart: "2026-12-01" }]) {
      const response = await postClientInvoice(jsonRequest("http://localhost/api/invoicing/client-invoices", "POST", {
        ...invoicePayload, ...dates,
      }));
      expect(response.status).toBe(400);
    }
    expect(invoiceInsertMock).not.toHaveBeenCalled();
  });

  it("rechecks scope and both inclusive boundaries when linking the hours", async () => {
    const response = await postClientInvoice(jsonRequest("http://localhost/api/invoicing/client-invoices", "POST", {
      ...invoicePayload, allDates: false, periodStart: "2026-12-01", periodEnd: "2026-12-01",
    }));
    expect(response.status).toBe(201);
    expect(stampFilters.eq.mock.calls).toEqual([["workspace_id", WORKSPACE], ["engagement_id", ENGAGEMENT], ["billable", true]]);
    expect(stampFilters.gte).toHaveBeenCalledWith("entry_date", "2026-12-01");
    expect(stampFilters.lte).toHaveBeenCalledWith("entry_date", "2026-12-01");
  });

  it("checks every batch before writing and refuses a failed last read", async () => {
    const ids = Array.from({ length: 1001 }, (_, i) => `99999999-9999-4999-8999-${String(i).padStart(12, "0")}`);
    timeEntrySelectInMock.mockImplementation(async (_key: string, batch: string[]) => batch.includes(ids[1000])
      ? { data: null, error: { message: "offline" } }
      : { data: batch.map((id) => ({ ...sourceTime, id })), error: null });
    const response = await postClientInvoice(jsonRequest("http://localhost/api/invoicing/client-invoices", "POST", {
      ...invoicePayload,
      lineItems: [0, 500, 1000].map((i) => ({ description: "Planning", amount: 1, sourceTimeEntryIds: ids.slice(i, i + 500) })),
    }));
    expect(response.status).toBe(500);
    expect(timeEntrySelectInMock.mock.calls.flatMap(([, batch]) => batch)).toEqual(ids);
    expect(timeEntrySelectInMock.mock.calls.every(([, batch]) => batch.length <= 100)).toBe(true);
    expect(invoiceInsertMock).not.toHaveBeenCalled();
  });

  it("names the line whose source hour was deleted before the save", async () => {
    timeEntrySelectInMock.mockResolvedValueOnce({ data: [sourceTime], error: null });
    const response = await postClientInvoice(jsonRequest("http://localhost/api/invoicing/client-invoices", "POST", {
      ...invoicePayload,
      lineItems: [...invoicePayload.lineItems, { description: "Deleted hour", amount: 1, sourceTimeEntryIds: [OTHER_LINE_ITEM.toUpperCase()] }],
    }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ timeLine: 1, error: expect.stringContaining("Remove the affected line") });
    expect(invoiceInsertMock).not.toHaveBeenCalled();
  });

  it("rejects a time entry from another engagement", async () => {
    timeEntrySelectInMock.mockResolvedValueOnce({
      data: [{ id: TIME_ENTRY, workspace_id: WORKSPACE, engagement_id: OTHER_ENGAGEMENT, billed_line_item_id: null }],
      error: null,
    });

    const response = await postClientInvoice(
      jsonRequest("http://localhost/api/invoicing/client-invoices", "POST", invoicePayload)
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: "Time does not belong to the invoice's contract. Remove the affected line and pull time again.",
      timeLine: 0,
    });
    expect(invoiceInsertMock).not.toHaveBeenCalled();
  });

  it("answers 409 when a source time entry is already billed", async () => {
    timeEntrySelectInMock.mockResolvedValueOnce({
      data: [
        { id: TIME_ENTRY, workspace_id: WORKSPACE, engagement_id: ENGAGEMENT, billed_line_item_id: OTHER_LINE_ITEM },
      ],
      error: null,
    });

    const response = await postClientInvoice(
      jsonRequest("http://localhost/api/invoicing/client-invoices", "POST", invoicePayload)
    );

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining("already billed"), timeLine: 0 });
    expect(invoiceInsertMock).not.toHaveBeenCalled();
  });

  it("retains an explicit invoice currency and preserves missing legacy currency without a default",async()=>{
    const explicit=await postClientInvoice(jsonRequest("http://localhost/api/invoicing/client-invoices","POST",{...invoicePayload,currencyCode:"eur"}));
    expect(explicit.status).toBe(201);expect(invoiceInsertMock).toHaveBeenLastCalledWith(expect.objectContaining({currency_code:"EUR"}));
    const legacy=await postClientInvoice(jsonRequest("http://localhost/api/invoicing/client-invoices","POST",invoicePayload));
    expect(legacy.status).toBe(201);expect(invoiceInsertMock).toHaveBeenLastCalledWith(expect.objectContaining({currency_code:null}));
  });
  it("refuses malformed invoice currency before writing an invoice",async()=>{
    const response=await postClientInvoice(jsonRequest("http://localhost/api/invoicing/client-invoices","POST",{...invoicePayload,currencyCode:"dollars"}));
    expect(response.status).toBe(400);expect(invoiceInsertMock).not.toHaveBeenCalled();
  });

  // An invoice once saved with Invoice date 2026-12-10 and Due 2026-12-01.
  // These dates have no edit path after the create, so the create refuses.
  it("refuses a due date before the invoice date, and a period that ends before it starts", async () => {
    const send = (dates: Record<string, string>) =>
      postClientInvoice(jsonRequest("http://localhost/api/invoicing/client-invoices", "POST", { ...invoicePayload, ...dates }));

    const due = await send({ invoiceDate: "2026-12-10", dueDate: "2026-12-01" });
    expect(due.status).toBe(422);
    expect((await due.json()).error).toBe("The due date cannot be before the invoice date.");
    const period = await send({ periodStart: "2026-12-15", periodEnd: "2026-12-14" });
    expect(period.status).toBe(422);
    expect((await period.json()).error).toBe("The billing period cannot end before it starts.");
    expect(invoiceInsertMock).not.toHaveBeenCalled();
  });

  it("accepts a due date on the invoice date, a due date alone and blank dates", async () => {
    for (const dates of [
      { invoiceDate: "2026-12-10", dueDate: "2026-12-10" },
      { dueDate: "2026-12-01" },
      { invoiceDate: "2026-12-10", dueDate: "", periodStart: "2026-12-01", periodEnd: "2026-12-01" },
    ]) {
      const response = await postClientInvoice(
        jsonRequest("http://localhost/api/invoicing/client-invoices", "POST", { ...invoicePayload, ...dates, allDates: !dates.periodStart })
      );
      expect(response.status).toBe(201);
      expect(invoiceInsertMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ invoice_date: dates.invoiceDate ?? null, due_date: dates.dueDate || null })
      );
    }
  });

  it("refuses a date that is not a calendar day before writing", async () => {
    for (const value of ["2026-02-29", "12/10/2026", "soon"]) {
      const response = await postClientInvoice(
        jsonRequest("http://localhost/api/invoicing/client-invoices", "POST", { ...invoicePayload, dueDate: value })
      );
      expect(response.status).toBe(400);
      expect((await response.json()).error).toContain("valid calendar date");
    }
    expect(invoiceInsertMock).not.toHaveBeenCalled();
  });

  it("creates the invoice, computes line amounts server-side, and stamps source time entries", async () => {
    const response = await postClientInvoice(
      jsonRequest("http://localhost/api/invoicing/client-invoices", "POST", invoicePayload)
    );

    expect(response.status).toBe(201);
    // 10 h × 150 = 1500 — the server's unit math, not a client-sent amount.
    expect(invoiceInsertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        workspace_id: WORKSPACE,
        client_id: CLIENT,
        engagement_id: ENGAGEMENT,
        invoice_number: "INV-001",
        status: "draft",
        subtotal_amount: 1500,
        total_amount: 1500,
        created_by: USER,
      })
    );
    expect(lineInsertMock).toHaveBeenCalledWith([
      expect.objectContaining({ invoice_id: INVOICE, position: 0, amount: 1500 }),
    ]);
    expect(timeEntryUpdateMock).toHaveBeenCalledWith({ billed_line_item_id: LINE_ITEM_1 });
    expect(timeEntryUpdateInMock).toHaveBeenCalledWith("id", [TIME_ENTRY]);

    const body = await response.json();
    expect(body.invoice).toMatchObject({ id: INVOICE });
    expect(body.lineItems).toHaveLength(1);
    expect(body.nteWarning).toBeUndefined();
  });

  it("409s and rolls back when a concurrent invoice wins the stamp race", async () => {
    // The pre-insert unbilled read passed, but by stamp time another invoice
    // claimed the hours: the conditional update matches zero rows.
    timeEntryStampResult = () => ({ data: [], error: null });

    const response = await postClientInvoice(
      jsonRequest("http://localhost/api/invoicing/client-invoices", "POST", invoicePayload)
    );

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: expect.stringContaining("concurrent invoice"), timeLine: 0,
    });
    // The whole create is undone — no half-billed invoice survives the race.
    expect(serviceInvoiceDeleteMock).toHaveBeenCalled();
    expect(serviceInvoiceDeleteEqMock).toHaveBeenCalledWith("id", INVOICE);
  });

  it("deletes the invoice (compensating, via the service role) when the line insert fails", async () => {
    lineInsertSelectMock.mockResolvedValueOnce({
      data: null,
      error: { message: "numeric field overflow", code: "22003" },
    });

    const response = await postClientInvoice(
      jsonRequest("http://localhost/api/invoicing/client-invoices", "POST", invoicePayload)
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      error: expect.stringContaining("rolled back"),
    });
    expect(serviceInvoiceDeleteMock).toHaveBeenCalled();
    expect(serviceInvoiceDeleteEqMock).toHaveBeenCalledWith("id", INVOICE);
    // The stamp never ran: the invoice was gone before any time entry was touched.
    expect(timeEntryUpdateMock).not.toHaveBeenCalled();
  });

  it("maps a duplicate invoice number to an honest 409", async () => {
    invoiceInsertSingleMock.mockResolvedValueOnce({
      data: null,
      error: { message: 'duplicate key value violates unique constraint "uq_client_invoices_workspace_invoice_number"', code: "23505" },
    });

    const response = await postClientInvoice(
      jsonRequest("http://localhost/api/invoicing/client-invoices", "POST", invoicePayload)
    );

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: expect.stringContaining("already used in this workspace"),
    });
    expect(lineInsertMock).not.toHaveBeenCalled();
  });

  it("warns without blocking when the invoice pushes the engagement over its not-to-exceed", async () => {
    engagementSingleMock.mockResolvedValueOnce({
      data: {
        id: ENGAGEMENT,
        workspace_id: WORKSPACE,
        client_id: CLIENT,
        project_id: null,
        not_to_exceed_amount: 10000,
      },
      error: null,
    });
    summaryRpcMock.mockReturnValueOnce(summarySnapshot("10000", "8000"));
    countedInvoices = [{ engagement_id: ENGAGEMENT, status: "paid", subtotal_amount: 8000, currency_code: null }];

    const response = await postClientInvoice(
      jsonRequest("http://localhost/api/invoicing/client-invoices", "POST", {
        ...invoicePayload,
        lineItems: [{ description: "Model calibration", quantity: 10, unitAmount: 500 }],
      })
    );

    expect(response.status).toBe(201);
    const body = await response.json();
    // 8000 billed + 5000 this invoice = 13000 against a 10000 ceiling.
    expect(body.nteWarning).toEqual({ basis: "legacy_terms_unassessed", billedToDate: 8000, projectedBilledToDate: 13000, notToExceed: 10000, overBy: 3000 });
    expect(body.invoice).toMatchObject({ id: INVOICE });
    expect(body.ntePositionSource).toEqual({ state: "complete" });
    expect(rpcMock).toHaveBeenCalledWith("engagement_billed_summaries_v1", { p_workspace_id: WORKSPACE, p_engagement_id: ENGAGEMENT, p_exclude_invoice_id: null });
    expect(rpcMock.mock.invocationCallOrder[0]).toBeLessThan(invoiceInsertMock.mock.invocationCallOrder[0]);
  });
  it("names the other unsent drafts beside the warning and leaves them out of its figures", async () => {
    engagementSingleMock.mockResolvedValueOnce({ data: { id: ENGAGEMENT, workspace_id: WORKSPACE, client_id: CLIENT, project_id: null, not_to_exceed_amount: 1000 }, error: null });
    summaryRpcMock.mockReturnValueOnce(summarySnapshot("1000", "100", "451.88"));
    countedInvoices = [
      { engagement_id: ENGAGEMENT, invoice_number: "INV-A", status: "sent", subtotal_amount: "100", currency_code: null },
      { engagement_id: ENGAGEMENT, invoice_number: "INV-B", status: "draft", subtotal_amount: "400", currency_code: null },
      { engagement_id: ENGAGEMENT, invoice_number: "INV-C", status: "draft", subtotal_amount: "51.88", currency_code: null },
    ];
    const body = await (await postClientInvoice(jsonRequest("http://localhost/api/invoicing/client-invoices", "POST", { ...invoicePayload, lineItems: [{ description: "New work", amount: 1000 }] }))).json();
    expect(body.nteWarning).toEqual({
      basis: "legacy_terms_unassessed", billedToDate: 100, projectedBilledToDate: 1100, notToExceed: 1000, overBy: 100,
      otherDrafts: { invoiceNumbers: ["INV-B", "INV-C"], amount: 451.88 },
    });
  });
  for (const [count, projectedCents, overCents] of [
    [45, "4500000000000056", "4400000000000057"],
    [91, "9100000000000010", "9000000000000011"],
    [100, "10000000000000001", "9900000000000002"],
  ] as const) {
    it(`serializes exact projected warning cents from ${count} legitimate rows`, async () => {
      engagementSingleMock.mockResolvedValueOnce({ data: { id: ENGAGEMENT, workspace_id: WORKSPACE, client_id: CLIENT, project_id: null, not_to_exceed_amount: "999999999999.99" }, error: null });
      countedInvoices = Array.from({ length: count }, () => ({ engagement_id: ENGAGEMENT, status: "sent", subtotal_amount: "999999999999.99", currency_code: "EUR" }));
      const totals = { 45: "44999999999999.55", 91: "90999999999999.09", 100: "99999999999999.00" };
      summaryRpcMock.mockReturnValueOnce(summarySnapshot("999999999999.99", totals[count]));
      const response = await postClientInvoice(jsonRequest("http://localhost/api/invoicing/client-invoices", "POST", { ...invoicePayload, currencyCode: "EUR", lineItems: [{ description: "New work", amount: 1.01 }] }));
      expect(response.status).toBe(201);
      const body = await response.json();
      // Parse the JSON decimal spelling independently, without production money helpers.
      function cents(value: number | string) {
        expect(String(value)).toMatch(/^\d+(?:\.\d{1,2})?$/);
        const [whole, fraction = ""] = String(value).split(".");
        return BigInt(whole + fraction.padEnd(2, "0"));
      }
      expect(cents(body.nteWarning.projectedBilledToDate)).toBe(BigInt(projectedCents));
      expect(cents(body.nteWarning.overBy)).toBe(BigInt(overCents));
      expect(body.nteWarning.basis).toBe("legacy_terms_unassessed");
      expect(body.nteWarning).not.toHaveProperty("currencyCode");
      expect(rpcMock).toHaveBeenCalledWith("engagement_billed_summaries_v1", { p_workspace_id: WORKSPACE, p_engagement_id: ENGAGEMENT, p_exclude_invoice_id: null });
      // The invoice rows verify the currency and reconcile the two reads.
      expect(invoiceSelectMock.mock.calls).toEqual([[COUNTED_INVOICE_COLUMNS], [COUNTED_INVOICE_COLUMNS]]);
      expect(engagementSelectMock).toHaveBeenCalledWith("id, workspace_id, client_id, project_id, not_to_exceed_amount");
      expect(invoiceInsertMock).toHaveBeenCalled();
    });
  }

  it.each(["EUR", "JPY"])("keeps %s on the invoice without asserting a warning currency", async (currencyCode) => {
    engagementSingleMock.mockResolvedValueOnce({ data: { id: ENGAGEMENT, workspace_id: WORKSPACE, client_id: CLIENT, project_id: null, not_to_exceed_amount: "10.00" }, error: null });
    countedInvoices = [{ engagement_id: ENGAGEMENT, status: "sent", subtotal_amount: "10.01", currency_code: currencyCode }];
    summaryRpcMock.mockReturnValueOnce(summarySnapshot("10.00", "10.01"));
    const response = await postClientInvoice(jsonRequest("http://localhost/api/invoicing/client-invoices", "POST", { ...invoicePayload, currencyCode, lineItems: [{ description: "New work", amount: 1.01 }] }));
    expect(response.status).toBe(201);
    expect((await response.json()).nteWarning).toEqual({ basis: "legacy_terms_unassessed", billedToDate: 10.01, projectedBilledToDate: 11.02, notToExceed: 10, overBy: 1.02 });
    expect(invoiceInsertMock).toHaveBeenCalledWith(expect.objectContaining({ currency_code: currencyCode }));
    expect(rpcMock).toHaveBeenCalledWith("engagement_billed_summaries_v1", { p_workspace_id: WORKSPACE, p_engagement_id: ENGAGEMENT, p_exclude_invoice_id: null });
    expect(invoiceSelectMock.mock.calls).toEqual([[COUNTED_INVOICE_COLUMNS], [COUNTED_INVOICE_COLUMNS]]);
    expect(engagementSelectMock).toHaveBeenCalledWith("id, workspace_id, client_id, project_id, not_to_exceed_amount");
  });

  // US$8,000 billed plus a C$5,000 invoice came back as 13,000 against the not-to-exceed.
  it.each([
    ["states another currency than the invoices already billed", [{ id: "a", engagement_id: ENGAGEMENT, status: "sent", currency_code: "USD", subtotal_amount: "8000" }], "CAD"],
    ["joins invoices that already state two currencies", [
      { id: "a", engagement_id: ENGAGEMENT, status: "sent", currency_code: "USD", subtotal_amount: "4000" },
      { id: "b", engagement_id: ENGAGEMENT, status: "paid", currency_code: "CAD", subtotal_amount: "4000" },
    ], "USD"],
  ])("makes no over-limit comparison when the invoice %s", async (_case, counted, currencyCode) => {
    engagementSingleMock.mockResolvedValueOnce({ data: { id: ENGAGEMENT, workspace_id: WORKSPACE, client_id: CLIENT, project_id: null, not_to_exceed_amount: 10000 }, error: null });
    summaryRpcMock.mockReturnValueOnce(summarySnapshot("10000", "8000"));
    countedInvoices = counted;
    const response = await postClientInvoice(jsonRequest("http://localhost/api/invoicing/client-invoices", "POST", { ...invoicePayload, currencyCode, lineItems: [{ description: "Model calibration", quantity: 10, unitAmount: 500 }] }));
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.nteWarning).toBeUndefined();
    expect(body.nteNotCompared).toEqual({ currencies: ["CAD", "USD"] });
    expect(mockAudit.warn).toHaveBeenCalledWith("nte_not_compared_mixed_currency", expect.objectContaining({ currencies: ["CAD", "USD"] }));
  });

  it("does not mention a comparison when the engagement has no not-to-exceed", async () => {
    engagementSingleMock.mockResolvedValueOnce({ data: { id: ENGAGEMENT, workspace_id: WORKSPACE, client_id: CLIENT, project_id: null, not_to_exceed_amount: null }, error: null });
    summaryRpcMock.mockReturnValueOnce(summarySnapshot(null, "8"));
    countedInvoices = [{ engagement_id: ENGAGEMENT, status: "paid", subtotal_amount: 8, currency_code: "USD" }];
    const body = await (await postClientInvoice(jsonRequest("http://localhost/api/invoicing/client-invoices", "POST", { ...invoicePayload, currencyCode: "CAD" }))).json();
    expect(body.nteWarning).toBeUndefined();
    expect(body.nteNotCompared).toBeUndefined();
  });

  it.each([
    ["the one currency already billed", "USD", "USD"], ["a currency the older invoices do not", null, "USD"],
    ["no currency", "USD", undefined],
  ])("still warns when the invoice states %s", async (_case, currency_code, currencyCode) => {
    engagementSingleMock.mockResolvedValueOnce({ data: { id: ENGAGEMENT, workspace_id: WORKSPACE, client_id: CLIENT, project_id: null, not_to_exceed_amount: 10000 }, error: null });
    summaryRpcMock.mockReturnValueOnce(summarySnapshot("10000", "8000"));
    countedInvoices = [{ id: "a", engagement_id: ENGAGEMENT, status: "sent", currency_code, subtotal_amount: "8000" }];
    const response = await postClientInvoice(jsonRequest("http://localhost/api/invoicing/client-invoices", "POST", { ...invoicePayload, currencyCode, lineItems: [{ description: "Model calibration", quantity: 10, unitAmount: 500 }] }));
    const body = await response.json();
    expect(body.nteWarning).toMatchObject({ projectedBilledToDate: 13000, overBy: 3000 });
    expect(body.nteNotCompared).toBeUndefined();
  });

  it("audits unavailable billed position and still accepts invoice creation", async () => {
    engagementSingleMock.mockResolvedValueOnce({ data: { id: ENGAGEMENT, workspace_id: WORKSPACE, client_id: CLIENT, project_id: null, not_to_exceed_amount: 10 }, error: null });
    summaryRpcMock.mockReturnValueOnce(summarySnapshot("10", "0", "0", "1"));
    const response = await postClientInvoice(jsonRequest("http://localhost/api/invoicing/client-invoices", "POST", invoicePayload));
    expect(response.status).toBe(201);
    expect((await response.json()).nteWarning).toBeUndefined();
    expect(mockAudit.warn).toHaveBeenCalledWith("nte_position_unavailable", expect.objectContaining({ unavailable: { billedToDate: "missing" } }));
  });

  it("audits an invalid ceiling and still accepts invoice creation", async () => {
    engagementSingleMock.mockResolvedValueOnce({ data: { id: ENGAGEMENT, workspace_id: WORKSPACE, client_id: CLIENT, project_id: null, not_to_exceed_amount: "10junk" }, error: null });
    summaryRpcMock.mockReturnValueOnce(summarySnapshot("10junk"));
    const response = await postClientInvoice(jsonRequest("http://localhost/api/invoicing/client-invoices", "POST", invoicePayload));
    expect(response.status).toBe(201);
    expect((await response.json()).nteWarning).toBeUndefined();
    expect(mockAudit.warn).toHaveBeenCalledWith("nte_position_unavailable", expect.objectContaining({ unavailable: { notToExceed: "invalid" } }));
  });

  it.each([
    ["PGRST202", "Could not find the function public.engagement_billed_summaries_v1(p_engagement_id, p_exclude_invoice_id, p_workspace_id) in the schema cache", "pending"],
    ["42501", "permission denied for table client_invoices", "unavailable"],
    ["XX000", "summary dependency failed", "unavailable"],
  ])("ESComplete preserves %s failure while creating an authorized draft", async (code, message, state) => {
    summaryRpcMock.mockReturnValueOnce({ data: null, error: { code, message } });
    const response = await postClientInvoice(jsonRequest("http://localhost/api/invoicing/client-invoices", "POST", invoicePayload));
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.ntePositionSource).toEqual({ state });
    expect(body.nteWarning).toBeUndefined();
    expect(invoiceInsertMock).toHaveBeenCalled();
    expect(mockAudit.warn).toHaveBeenCalledWith("nte_position_read_failed", expect.objectContaining({ state, code, message }));
  });

});

describe("GET /api/invoicing/client-invoices", () => {
  it("lists invoices with the client and engagement joined, disclosing truncation", async () => {
    invoiceLimitMock.mockResolvedValueOnce({
      data: [
        {
          id: INVOICE,
          invoice_number: "INV-001",
          invoicing_clients: { name: "River County RTPA" },
          invoicing_engagements: { title: "On-call modeling" },
        },
      ],
      error: null,
    });

    const response = await listClientInvoices(
      new NextRequest(`http://localhost/api/invoicing/client-invoices?workspaceId=${WORKSPACE}&status=draft`)
    );

    expect(response.status).toBe(200);
    expect(invoiceSelectMock).toHaveBeenCalledWith(
      expect.stringContaining("invoicing_clients(name), invoicing_engagements(title)")
    );
    const body = await response.json();
    expect(body.invoices).toHaveLength(1);
    expect(body.hasMore).toBe(false);
  });

  it("reports hasMore: true when the page sits exactly at the 500-row cap", async () => {
    invoiceLimitMock.mockResolvedValueOnce({
      data: Array.from({ length: 500 }, (_, index) => ({ id: `invoice-${index}` })),
      error: null,
    });

    const response = await listClientInvoices(
      new NextRequest(`http://localhost/api/invoicing/client-invoices?workspaceId=${WORKSPACE}`)
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.hasMore).toBe(true);
  });
});

describe("PATCH /api/invoicing/client-invoices/[invoiceId]", () => {
  const context = { params: Promise.resolve({ invoiceId: INVOICE }) };

  it("hides an invoice from another workspace as not found", async () => {
    invoiceDetailSingleMock.mockResolvedValueOnce({
      data: { id: INVOICE, workspace_id: OTHER_WORKSPACE, status: "draft" },
      error: null,
    });

    const response = await patchClientInvoice(
      jsonRequest(`http://localhost/api/invoicing/client-invoices/${INVOICE}`, "PATCH", {
        workspaceId: WORKSPACE,
        status: "sent",
      }),
      context
    );

    expect(response.status).toBe(404);
    expect(invoiceUpdateMock).not.toHaveBeenCalled();
  });

  it("refuses to replace line items once the invoice has been sent", async () => {
    invoiceDetailSingleMock.mockResolvedValueOnce({
      data: {
        id: INVOICE,
        workspace_id: WORKSPACE,
        engagement_id: ENGAGEMENT,
        project_id: PROJECT,
        status: "sent",
        retention_percent: 0,
      },
      error: null,
    });

    const response = await patchClientInvoice(
      jsonRequest(`http://localhost/api/invoicing/client-invoices/${INVOICE}`, "PATCH", {
        workspaceId: WORKSPACE,
        lineItems: [{ description: "Replacement line", amount: 100 }],
      }),
      context
    );

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: expect.stringContaining("Void it and reissue"),
    });
    expect(lineDeleteMock).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
    expect(invoiceUpdateMock).not.toHaveBeenCalled();
  });

  it("stamps sent_date on draft → sent", async () => {
    const response = await patchClientInvoice(
      jsonRequest(`http://localhost/api/invoicing/client-invoices/${INVOICE}`, "PATCH", {
        workspaceId: WORKSPACE,
        status: "sent",
      }),
      context
    );

    expect(response.status).toBe(200);
    expect(invoiceUpdateMock).toHaveBeenCalledWith(
      expect.objectContaining({ status: "sent", sent_date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) })
    );
  });

  it("refuses to mark a draft invoice paid", async () => {
    const response = await patchClientInvoice(
      jsonRequest(`http://localhost/api/invoicing/client-invoices/${INVOICE}`, "PATCH", {
        workspaceId: WORKSPACE,
        status: "paid",
      }),
      context
    );

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: "Only a sent invoice can be marked paid" });
    expect(invoiceUpdateMock).not.toHaveBeenCalled();
  });

  it("voiding releases every time entry stamped to the invoice's lines", async () => {
    invoiceDetailSingleMock.mockResolvedValueOnce({
      data: {
        id: INVOICE,
        workspace_id: WORKSPACE,
        engagement_id: ENGAGEMENT,
        project_id: PROJECT,
        status: "sent",
        retention_percent: 0,
      },
      error: null,
    });
    lineSelectEqMock.mockResolvedValueOnce({
      data: [
        { id: LINE_ITEM_1, invoice_id: INVOICE, position: 0, description: "A", amount: 100 },
        { id: LINE_ITEM_2, invoice_id: INVOICE, position: 1, description: "B", amount: 200 },
      ],
      error: null,
    });

    const response = await patchClientInvoice(
      jsonRequest(`http://localhost/api/invoicing/client-invoices/${INVOICE}`, "PATCH", {
        workspaceId: WORKSPACE,
        status: "void",
      }),
      context
    );

    expect(response.status).toBe(200);
    expect(invoiceUpdateMock).toHaveBeenCalledWith(expect.objectContaining({ status: "void" }));
    // The unstamp: billed_line_item_id cleared on every entry pointing at the lines.
    expect(timeEntryUpdateMock).toHaveBeenCalledWith({ billed_line_item_id: null });
    expect(timeEntryUpdateInMock).toHaveBeenCalledWith("billed_line_item_id", [LINE_ITEM_1, LINE_ITEM_2]);
  });

  it("replaces a draft invoice's lines, links and totals through one database function call", async () => {
    const response = await patchClientInvoice(
      jsonRequest(`http://localhost/api/invoicing/client-invoices/${INVOICE}`, "PATCH", {
        workspaceId: WORKSPACE,
        lineItems: [{ description: "Revised scope", amount: 250 }],
      }),
      context
    );

    expect(response.status).toBe(200);
    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(rpcMock).toHaveBeenCalledWith("replace_client_invoice_lines", {
      p_invoice_id: INVOICE,
      p_lines: [
        {
          description: "Revised scope",
          quantity: null,
          unit_label: null,
          unit_amount: null,
          amount: 250,
          deliverable_id: null,
          milestone_id: null,
          source_time_entry_ids: [],
        },
      ],
      p_subtotal_amount: 250,
      p_retention_amount: 0,
      p_total_amount: 250,
    });
    // The response lines carry the full line projection.
    expect(rpcSelectMock).toHaveBeenCalledWith(
      "id, invoice_id, position, description, quantity, unit_label, unit_amount, amount, deliverable_id, milestone_id, created_at, updated_at"
    );
    // No piecewise writes: the old delete, insert, stamp and restore sequence is gone.
    expect(lineDeleteMock).not.toHaveBeenCalled();
    expect(lineInsertMock).not.toHaveBeenCalled();
    expect(timeEntryUpdateMock).not.toHaveBeenCalled();
    // The function stored the totals, so the route only reads the invoice back.
    expect(invoiceUpdateMock).not.toHaveBeenCalled();
    expect(invoiceSelectMock).toHaveBeenLastCalledWith(
      expect.stringContaining("subtotal_amount, retention_percent, retention_amount, total_amount")
    );
    expect(await response.json()).toMatchObject({
      lineItems: [expect.objectContaining({ id: LINE_ITEM_2, amount: 250 })],
    });
  });

  it.each([
    ["keeps its own hour inside the period", "2026-12-01", { billed_line_item_id: LINE_ITEM_1 }, 200],
    ["keeps its own hour outside the period", "2026-12-01", { billed_line_item_id: LINE_ITEM_1, entry_date: "2026-12-02" }, 200],
    ["keeps its own hour with one period date", null, { billed_line_item_id: LINE_ITEM_1 }, 200],
    ["refuses a new hour outside the period", "2026-12-01", { entry_date: "2026-12-02" }, 409],
    ["refuses a new hour with one period date", null, {}, 400],
    ["refuses another invoice's hour", "2026-12-01", { billed_line_item_id: OTHER_LINE_ITEM }, 409],
  ])("a replaced draft %s", async (_case, periodEnd, change, status) => {
    invoiceDetailSingleMock.mockResolvedValueOnce({ data: {
      id: INVOICE, workspace_id: WORKSPACE, engagement_id: ENGAGEMENT, project_id: PROJECT, status: "draft",
      retention_percent: 0, period_start: "2026-12-01", period_end: periodEnd,
    }, error: null });
    timeEntrySelectInMock.mockResolvedValueOnce({ data: [{ ...sourceTime, ...change }], error: null });
    const response = await patchClientInvoice(jsonRequest(`http://localhost/api/invoicing/client-invoices/${INVOICE}`,
      "PATCH", { workspaceId: WORKSPACE, lineItems: invoicePayload.lineItems }), context);
    expect(response.status).toBe(status);
    expect(invoiceSelectMock).toHaveBeenCalledWith(expect.stringContaining("period_start, period_end"));
    expect(rpcMock).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
  });

  it("passes computed line amounts, time links and retention totals to the function", async () => {
    invoiceDetailSingleMock.mockResolvedValueOnce({
      data: {
        id: INVOICE,
        workspace_id: WORKSPACE,
        engagement_id: ENGAGEMENT,
        project_id: PROJECT,
        status: "draft",
        retention_percent: 10,
      },
      error: null,
    });

    const response = await patchClientInvoice(
      jsonRequest(`http://localhost/api/invoicing/client-invoices/${INVOICE}`, "PATCH", {
        workspaceId: WORKSPACE,
        lineItems: [
          {
            description: "Corridor study, August",
            quantity: 10,
            unitLabel: " hours ",
            unitAmount: 150,
            amount: 1,
            deliverableId: DELIVERABLE,
            sourceTimeEntryIds: [TIME_ENTRY],
          },
        ],
      }),
      context
    );

    expect(response.status).toBe(200);
    expect(rpcMock).toHaveBeenCalledWith("replace_client_invoice_lines", {
      p_invoice_id: INVOICE,
      p_lines: [
        {
          description: "Corridor study, August",
          quantity: 10,
          unit_label: "hours",
          unit_amount: 150,
          amount: 1500,
          deliverable_id: DELIVERABLE,
          milestone_id: null,
          source_time_entry_ids: [TIME_ENTRY],
        },
      ],
      p_subtotal_amount: 1500,
      p_retention_amount: 150,
      p_total_amount: 1350,
    });
  });

  it("reports that nothing changed when the database function fails", async () => {
    rpcSelectMock.mockResolvedValueOnce({
      data: null,
      error: { message: "numeric field overflow", code: "22003" },
    });

    const response = await patchClientInvoice(
      jsonRequest(`http://localhost/api/invoicing/client-invoices/${INVOICE}`, "PATCH", {
        workspaceId: WORKSPACE,
        lineItems: [{ description: "Revised scope", amount: 250 }],
        status: "sent",
      }),
      context
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      error: "Failed to replace the invoice's line items; nothing was changed",
    });
    // A failed replacement stops the request: no compensating writes and no send.
    expect(lineInsertMock).not.toHaveBeenCalled();
    expect(timeEntryUpdateMock).not.toHaveBeenCalled();
    expect(invoiceUpdateMock).not.toHaveBeenCalled();
  });

  it("answers 409 with the function's refusal when a concurrent invoice billed a time entry", async () => {
    rpcSelectMock.mockResolvedValueOnce({
      data: null,
      error: { message: "One or more time entries are already billed on another invoice", code: "PT409" },
    });

    const response = await patchClientInvoice(
      jsonRequest(`http://localhost/api/invoicing/client-invoices/${INVOICE}`, "PATCH", {
        workspaceId: WORKSPACE,
        lineItems: [{ description: "Corridor study", amount: 100, sourceTimeEntryIds: [TIME_ENTRY] }],
      }),
      context
    );

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "One or more time entries are already billed on another invoice" });
    expect(invoiceUpdateMock).not.toHaveBeenCalled();
  });

  it("answers 403 when the function refuses the caller's role", async () => {
    rpcSelectMock.mockResolvedValueOnce({
      data: null,
      error: { message: "Owner or admin role required for invoice writes", code: "42501" },
    });

    const response = await patchClientInvoice(
      jsonRequest(`http://localhost/api/invoicing/client-invoices/${INVOICE}`, "PATCH", {
        workspaceId: WORKSPACE,
        lineItems: [{ description: "Revised scope", amount: 250 }],
      }),
      context
    );

    expect(response.status).toBe(403);
    expect(invoiceUpdateMock).not.toHaveBeenCalled();
  });

  it("sends after a replacement with a status-only update, because the function stored the totals", async () => {
    const response = await patchClientInvoice(
      jsonRequest(`http://localhost/api/invoicing/client-invoices/${INVOICE}`, "PATCH", {
        workspaceId: WORKSPACE,
        lineItems: [{ description: "Revised scope", amount: 250 }],
        status: "sent",
      }),
      context
    );

    expect(response.status).toBe(200);
    expect(rpcMock).toHaveBeenCalledTimes(1);
    expect(invoiceUpdateMock).toHaveBeenCalledWith({
      status: "sent",
      sent_date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    });
  });

  it("names a policy refusal when the status update matches no rows, rather than 'Failed to update invoice'", async () => {
    invoiceUpdateSingleMock.mockResolvedValueOnce({
      data: null,
      error: { details: "The result contains 0 rows", code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" },
    });

    const response = await patchClientInvoice(
      jsonRequest(`http://localhost/api/invoicing/client-invoices/${INVOICE}`, "PATCH", {
        workspaceId: WORKSPACE,
        status: "sent",
      }),
      context
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      error: "The invoice was not saved",
      details: expect.stringContaining("not be allowed to make this change"),
    });
    expect(mockAudit.error).toHaveBeenCalledWith(
      "client_invoice_update_matched_no_rows",
      expect.objectContaining({ invoiceId: INVOICE, workspaceId: WORKSPACE, lineItemsReplaced: false })
    );
    expect(mockAudit.error).not.toHaveBeenCalledWith("client_invoice_update_failed", expect.anything());
  });

  it("says the lines and totals were saved when only the status change matched no rows", async () => {
    invoiceUpdateSingleMock.mockResolvedValueOnce({ data: null, error: null });

    const response = await patchClientInvoice(
      jsonRequest(`http://localhost/api/invoicing/client-invoices/${INVOICE}`, "PATCH", {
        workspaceId: WORKSPACE,
        lineItems: [{ description: "Revised scope", amount: 250 }],
        status: "sent",
      }),
      context
    );

    // The replacement landed with its totals, so "nothing was saved" would be
    // a lie; what the caller has to act on is the status change.
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      error: "The line items and totals were saved, but the status change was not",
      details: expect.stringContaining("saved together"),
    });
    expect(mockAudit.error).toHaveBeenCalledWith(
      "client_invoice_update_matched_no_rows",
      expect.objectContaining({ invoiceId: INVOICE, lineItemsReplaced: true })
    );
  });
});

/**
 * SENT AND PAID DATES ARE THE WORKSPACE'S DAY (KI-2026-10-12-016).
 *
 * 01:00 UTC on Oct 13 is 6 p.m. Oct 12 in Los Angeles; the UTC date already
 * reads Oct 13, which is what an invoice sent that evening was stamped with.
 */
describe("PATCH /api/invoicing/client-invoices/[invoiceId]: the date stamped", () => {
  const context = { params: Promise.resolve({ invoiceId: INVOICE }) };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-13T01:00:00Z"));
    // Reset, not clear: a zone queued for a case that never read it must not
    // leak into the next case.
    workspaceCalendarMaybeSingleMock.mockReset();
    workspaceCalendarMaybeSingleMock.mockResolvedValue({ data: { time_zone: null, home_country_code: null }, error: null });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function send(status: "sent" | "paid") {
    return patchClientInvoice(
      jsonRequest(`http://localhost/api/invoicing/client-invoices/${INVOICE}`, "PATCH", { workspaceId: WORKSPACE, status }),
      context
    );
  }

  it("stamps sent_date with the workspace's calendar day", async () => {
    workspaceCalendarMaybeSingleMock.mockResolvedValueOnce({
      data: { time_zone: "America/Los_Angeles", home_country_code: "US" },
      error: null,
    });
    const response = await send("sent");
    expect(response.status).toBe(200);
    expect(invoiceUpdateMock).toHaveBeenCalledWith(expect.objectContaining({ status: "sent", sent_date: "2026-10-12" }));
    expect(workspaceCalendarSelectMock).toHaveBeenCalledWith(WORKSPACE_CALENDAR_COLUMNS);
    expect(workspaceCalendarEqMock).toHaveBeenCalledWith("id", WORKSPACE);
  });

  it("stamps paid_date with the workspace's calendar day", async () => {
    invoiceDetailSingleMock.mockResolvedValueOnce({
      data: { id: INVOICE, workspace_id: WORKSPACE, engagement_id: ENGAGEMENT, project_id: PROJECT, status: "sent", retention_percent: 0 },
      error: null,
    });
    workspaceCalendarMaybeSingleMock.mockResolvedValueOnce({
      data: { time_zone: "America/Los_Angeles", home_country_code: "US" },
      error: null,
    });
    const response = await send("paid");
    expect(response.status).toBe(200);
    expect(invoiceUpdateMock).toHaveBeenCalledWith(expect.objectContaining({ status: "paid", paid_date: "2026-10-12" }));
  });

  it("stamps the UTC day when no zone is recorded", async () => {
    const response = await send("sent");
    expect(response.status).toBe(200);
    expect(invoiceUpdateMock).toHaveBeenCalledWith(expect.objectContaining({ sent_date: "2026-10-13" }));
  });
});

/**
 * THE PLANNER ENTERS THE REAL DAY. "Mark paid" used to record the day the
 * button was pressed, and the database keeps both dates for good, so payments
 * entered in January carried January dates on the register.
 *
 * Same clock as above: 01:00 UTC on Oct 13 is still Oct 12 in Los Angeles.
 */
describe("PATCH /api/invoicing/client-invoices/[invoiceId]: an entered sent or paid date", () => {
  const context = { params: Promise.resolve({ invoiceId: INVOICE }) };
  const LOS_ANGELES = { data: { time_zone: "America/Los_Angeles", home_country_code: "US" }, error: null };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-13T01:00:00Z"));
    workspaceCalendarMaybeSingleMock.mockReset();
    workspaceCalendarMaybeSingleMock.mockResolvedValue(LOS_ANGELES);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function invoiceIs(row: Record<string, unknown>) {
    invoiceDetailSingleMock.mockResolvedValueOnce({
      data: { id: INVOICE, workspace_id: WORKSPACE, engagement_id: ENGAGEMENT, project_id: PROJECT, retention_percent: 0, ...row },
      error: null,
    });
  }

  function patch(body: Record<string, unknown>) {
    return patchClientInvoice(
      jsonRequest(`http://localhost/api/invoicing/client-invoices/${INVOICE}`, "PATCH", { workspaceId: WORKSPACE, ...body }),
      context
    );
  }

  it("only fills a missing due date when sending, never before the invoice date",async()=>{
    for(const [dueDate,expected] of [["2026-09-29",422],["2026-02-30",400],["2026-10-31",200]] as const){
      invoiceIs({status:"draft",invoice_date:"2026-09-30",due_date:null});
      expect((await patch({status:"sent",sentDate:"2026-10-01",dueDate})).status).toBe(expected);
      invoiceDetailSingleMock.mockReset();
    }
    expect(invoiceUpdateMock).toHaveBeenCalledOnce();
    expect(invoiceUpdateMock).toHaveBeenCalledWith({status:"sent",sent_date:"2026-10-01",due_date:"2026-10-31"});
  });

  it("says why a contract-billed invoice keeps its due date and cannot be voided once sent", async () => {
    // Stands in for the retained_contract_invoice trigger: only the status, its dates and updated_at may change.
    const migration = readFileSync("supabase/migrations/20260911000002_contract_billing.sql", "utf8");
    const message = "Contract billing identity is retained; record a documented credit or payment";
    expect(migration).toContain(message);
    const guarded = (was: string) => {
      invoiceIs({ status: was, invoice_date: "2026-09-30", due_date: null });
      invoiceUpdateMock.mockImplementationOnce(((change: Record<string, unknown>) => {
        const kept = Object.keys(change).every((key) => ["status", "sent_date", "paid_date"].includes(key));
        const voided = was === "sent" && change.status === "void";
        const single = async () => kept && !voided ? { data: { id: INVOICE }, error: null } : { data: null, error: { code: "23514", message } };
        const chain: Record<string, unknown> = { single };
        for (const method of ["eq", "is", "select"]) chain[method] = () => chain;
        return chain;
      }) as never);
    };
    guarded("draft");
    const dated = await patch({ status: "sent", sentDate: "2026-10-01", dueDate: "2026-10-31" });
    expect(dated.status).toBe(409);
    expect((await dated.json()).error).toContain("its due date is fixed. Void it and prepare it again");
    guarded("draft");
    expect((await patch({ status: "sent", sentDate: "2026-10-01", dueDate: null })).status).toBe(200);
    guarded("sent");
    const voided = await patch({ status: "void" });
    expect(voided.status).toBe(409);
    expect((await voided.json()).error).toContain("Record a credit under Settlement.");
  });

  it("records the sent date the planner entered", async () => {
    invoiceIs({ status: "draft", invoice_date: "2026-09-30" });
    const response = await patch({ status: "sent", sentDate: "2026-10-01" });
    expect(response.status).toBe(200);
    expect(invoiceUpdateMock).toHaveBeenCalledWith({ status: "sent", sent_date: "2026-10-01" });
  });

  it("never lets an invoice go out without an invoice date, and stores the one entered with it", async () => {
    const undated = { status: "draft", invoice_date: null, due_date: "2026-10-31" };
    for (const [body, status, error] of [
      [{ sentDate: "2026-10-05" }, 422, "Enter the invoice date before marking this invoice sent."],
      [{}, 422, "Enter the invoice date before marking this invoice sent."],
      [{ sentDate: "2026-10-05", invoiceDate: "2026-11-01" }, 422, "The due date cannot be before the invoice date."],
      [{ sentDate: "2026-10-05", invoiceDate: "2026-10-06" }, 422, "The sent date cannot be before the invoice date."],
      [{ sentDate: "2026-10-05", invoiceDate: "2026-02-30" }, 400, "Use a valid invoice date."],
    ] as const) {
      invoiceIs(undated);
      const response = await patch({ status: "sent", ...body });
      expect(response.status, JSON.stringify(body)).toBe(status);
      expect(await response.json()).toEqual({ error });
      invoiceDetailSingleMock.mockReset();
    }
    expect(invoiceUpdateMock).not.toHaveBeenCalled();

    invoiceIs(undated);
    expect((await patch({ status: "sent", sentDate: "2026-10-05", invoiceDate: "2026-10-01" })).status).toBe(200);
    expect(invoiceUpdateMock).toHaveBeenCalledWith({ status: "sent", sent_date: "2026-10-05", invoice_date: "2026-10-01" });
  });

  it("does not replace an invoice date already on the draft, or take one with another step", async () => {
    invoiceIs({ status: "draft", invoice_date: "2026-09-30" });
    const response = await patch({ status: "sent", sentDate: "2026-10-05", invoiceDate: "2026-10-01" });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "This invoice already has an invoice date. Reload to see it." });
    const wrongStep = await patch({ status: "paid", paidDate: "2026-10-05", invoiceDate: "2026-10-01" });
    expect(wrongStep.status).toBe(400);
    expect(await wrongStep.json()).toEqual({ error: "Enter an invoice date only when marking an invoice sent." });
    expect(invoiceUpdateMock).not.toHaveBeenCalled();
  });

  it("records the paid date the planner entered", async () => {
    invoiceIs({ status: "sent", invoice_date: "2026-09-30", sent_date: "2026-10-01" });
    const response = await patch({ status: "paid", paidDate: "2026-10-10" });
    expect(response.status).toBe(200);
    expect(invoiceUpdateMock).toHaveBeenCalledWith({ status: "paid", paid_date: "2026-10-10" });
  });

  it("accepts the same day for the invoice, sent and paid dates", async () => {
    invoiceIs({ status: "sent", invoice_date: "2026-10-12", sent_date: "2026-10-12" });
    const response = await patch({ status: "paid", paidDate: "2026-10-12" });
    expect(response.status).toBe(200);
    expect(invoiceUpdateMock).toHaveBeenCalledWith({ status: "paid", paid_date: "2026-10-12" });
  });

  it("refuses tomorrow on the workspace calendar, though the server's date already reads that day", async () => {
    invoiceIs({ status: "draft", invoice_date: "2026-09-30" });
    const response = await patch({ status: "sent", sentDate: "2026-10-13" });
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "The sent date is in the future on the workspace calendar." });
    expect(invoiceUpdateMock).not.toHaveBeenCalled();

    // The same date is today where no zone is recorded, so the refusal above
    // came from the workspace's day and not from a fixed rule.
    workspaceCalendarMaybeSingleMock.mockResolvedValueOnce({ data: { time_zone: null, home_country_code: null }, error: null });
    invoiceIs({ status: "draft", invoice_date: "2026-09-30" });
    expect((await patch({ status: "sent", sentDate: "2026-10-13" })).status).toBe(200);
    expect(invoiceUpdateMock).toHaveBeenCalledWith({ status: "sent", sent_date: "2026-10-13" });
  });

  it("refuses a paid date in the future", async () => {
    invoiceIs({ status: "sent", invoice_date: "2026-09-30", sent_date: "2026-10-01" });
    const response = await patch({ status: "paid", paidDate: "2026-10-13" });
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "The paid date is in the future on the workspace calendar." });
    expect(invoiceUpdateMock).not.toHaveBeenCalled();
  });

  it("refuses a sent date before the invoice date", async () => {
    invoiceIs({ status: "draft", invoice_date: "2026-10-05" });
    const response = await patch({ status: "sent", sentDate: "2026-10-04" });
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "The sent date cannot be before the invoice date." });
    expect(invoiceUpdateMock).not.toHaveBeenCalled();
  });

  it("refuses a paid date before the sent date", async () => {
    invoiceIs({ status: "sent", invoice_date: "2026-09-30", sent_date: "2026-10-05" });
    const response = await patch({ status: "paid", paidDate: "2026-10-04" });
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "The paid date cannot be before the sent date." });
    expect(invoiceUpdateMock).not.toHaveBeenCalled();
  });

  it("holds a sent invoice with no sent date on record to its invoice date", async () => {
    invoiceIs({ status: "sent", invoice_date: "2026-10-05", sent_date: null });
    const response = await patch({ status: "paid", paidDate: "2026-10-04" });
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "The paid date cannot be before the invoice date." });
  });

  it("lets a draft dated after today be marked sent today, and still refuses a future sent date", async () => {
    invoiceIs({ status: "draft", invoice_date: "2026-10-20" });
    const response = await patch({ status: "sent", sentDate: "2026-10-12" });
    expect(response.status).toBe(200);
    expect(invoiceUpdateMock).toHaveBeenCalledWith({ status: "sent", sent_date: "2026-10-12" });

    invoiceUpdateMock.mockClear();
    invoiceIs({ status: "draft", invoice_date: "2026-10-20" });
    const ahead = await patch({ status: "sent", sentDate: "2026-10-20" });
    expect(ahead.status).toBe(422);
    expect(await ahead.json()).toEqual({ error: "The sent date is in the future on the workspace calendar." });
    expect(invoiceUpdateMock).not.toHaveBeenCalled();
  });

  it("holds a sent date to an invoice dated today", async () => {
    invoiceIs({ status: "draft", invoice_date: "2026-10-12" });
    const response = await patch({ status: "sent", sentDate: "2026-10-11" });
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "The sent date cannot be before the invoice date." });
    expect(invoiceUpdateMock).not.toHaveBeenCalled();
  });

  it("lets a sent invoice dated after today, with no sent date on record, be marked paid", async () => {
    invoiceIs({ status: "sent", invoice_date: "2026-10-20", sent_date: null });
    const response = await patch({ status: "paid", paidDate: "2026-10-12" });
    expect(response.status).toBe(200);
    expect(invoiceUpdateMock).toHaveBeenCalledWith({ status: "paid", paid_date: "2026-10-12" });
  });

  it("answers 503 and writes nothing when the calendar cannot be read for an entered date", async () => {
    workspaceCalendarMaybeSingleMock.mockResolvedValueOnce({ data: null, error: { message: "connection reset" } });
    invoiceIs({ status: "draft", invoice_date: "2026-09-30" });
    const response = await patch({ status: "sent", sentDate: "2026-10-01" });
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "Could not verify the workspace calendar. Check the time zone and try again." });
    expect(invoiceUpdateMock).not.toHaveBeenCalled();
  });

  it("answers 503 for an entered date when the saved time zone is not one the calendar accepts", async () => {
    workspaceCalendarMaybeSingleMock.mockResolvedValueOnce({ data: { time_zone: "Not/AZone", home_country_code: "US" }, error: null });
    invoiceIs({ status: "sent", invoice_date: "2026-09-30", sent_date: "2026-10-01" });
    const response = await patch({ status: "paid", paidDate: "2026-10-10" });
    expect(response.status).toBe(503);
    expect(invoiceUpdateMock).not.toHaveBeenCalled();
  });

  it("refuses a date sent with the wrong step, and a date that is not a real day", async () => {
    const misplaced = "Enter a sent date only when marking an invoice sent, and a paid date only when marking it paid.";
    for (const body of [
      { status: "paid", sentDate: "2026-10-01" },
      { status: "sent", paidDate: "2026-10-01" },
      { status: "void", paidDate: "2026-10-01" },
      { lineItems: [{ description: "Line", amount: 1 }], sentDate: "2026-10-01" },
    ]) {
      const response = await patch(body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(await response.json()).toEqual({ error: misplaced });
    }

    const invalidSent = await patch({ status: "sent", sentDate: "2026-02-30" });
    expect(invalidSent.status).toBe(400);
    expect(await invalidSent.json()).toEqual({ error: "Use a valid sent date." });
    const invalidPaid = await patch({ status: "paid", paidDate: "10/01/2026" });
    expect(invalidPaid.status).toBe(400);
    expect(await invalidPaid.json()).toEqual({ error: "Use a valid paid date." });
    expect(invoiceUpdateMock).not.toHaveBeenCalled();
  });

  it("leaves the lines as they were when the date sent with them is refused", async () => {
    invoiceIs({ status: "draft", invoice_date: "2026-09-30" });
    const response = await patch({
      status: "sent",
      sentDate: "2026-10-13",
      lineItems: [{ description: "Revised scope", amount: 250 }],
    });
    expect(response.status).toBe(422);
    expect(rpcMock).not.toHaveBeenCalledWith("replace_client_invoice_lines", expect.anything());
    expect(invoiceUpdateMock).not.toHaveBeenCalled();
  });

  it("still refuses to mark a draft paid when a paid date comes with it", async () => {
    invoiceIs({ status: "draft", invoice_date: "2026-09-30" });
    const response = await patch({ status: "paid", paidDate: "2026-10-10" });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: "Only a sent invoice can be marked paid" });
    expect(invoiceUpdateMock).not.toHaveBeenCalled();
  });
});
