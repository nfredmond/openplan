import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import fs from "node:fs";
import path from "node:path";

const createClientMock = vi.fn();
const authGetUserMock = vi.fn();

const mockAudit = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

vi.mock("@/lib/supabase/server", () => ({
  createClient: (...args: unknown[]) => createClientMock(...args),
}));

vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: () => mockAudit,
}));

import { DELETE, PATCH, POST } from "@/app/api/projects/[projectId]/spend-entries/route";

const PROJECT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const WORKSPACE_ID = "33333333-3333-4333-8333-333333333333";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const DELIVERABLE_ID = "44444444-4444-4444-8444-444444444444";
const ENTRY_ID = "55555555-5555-4555-8555-555555555555";

const projectMaybeSingleMock = vi.fn();
const membershipMaybeSingleMock = vi.fn();
const deliverableMaybeSingleMock = vi.fn();

const insertSingleMock = vi.fn();
const insertSelectMock = vi.fn(() => ({ single: insertSingleMock }));
const insertMock = vi.fn(() => ({ select: insertSelectMock }));

const updateMaybeSingleMock = vi.fn();
const updateSelectMock = vi.fn(() => ({ maybeSingle: updateMaybeSingleMock }));
const updateProjectEqMock = vi.fn(() => ({ select: updateSelectMock }));
const updateIdEqMock = vi.fn(() => ({ eq: updateProjectEqMock }));
const updateMock = vi.fn(() => ({ eq: updateIdEqMock }));

const deleteMaybeSingleMock = vi.fn();
const deleteSelectMock = vi.fn(() => ({ maybeSingle: deleteMaybeSingleMock }));
const deleteProjectEqMock = vi.fn(() => ({ select: deleteSelectMock }));
const deleteIdEqMock = vi.fn(() => ({ eq: deleteProjectEqMock }));
const deleteMock = vi.fn(() => ({ eq: deleteIdEqMock }));

// The workspace calendar read: select(columns).eq("id", workspaceId).maybeSingle().
const workspaceCalendarMaybeSingleMock = vi.fn();
const workspaceCalendarEqMock = vi.fn((_column: string, _value: string) => ({
  maybeSingle: workspaceCalendarMaybeSingleMock,
}));
const workspaceCalendarSelectMock = vi.fn((_columns: string) => ({ eq: workspaceCalendarEqMock }));

function supabaseMock() {
  return {
    auth: { getUser: authGetUserMock },
    from: vi.fn((table: string) => {
      if (table === "projects") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({ maybeSingle: projectMaybeSingleMock })),
          })),
        };
      }
      if (table === "workspace_members") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(() => ({ maybeSingle: membershipMaybeSingleMock })),
            })),
          })),
        };
      }
      if (table === "project_deliverables") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({ maybeSingle: deliverableMaybeSingleMock })),
          })),
        };
      }
      if (table === "project_spend_entries") {
        return { insert: insertMock, update: updateMock, delete: deleteMock };
      }
      if (table === "workspaces") {
        return { select: workspaceCalendarSelectMock };
      }
      throw new Error(`Unexpected table: ${table}`);
    }),
  };
}

function jsonRequest(method: "POST" | "PATCH", payload: unknown) {
  return new NextRequest(`http://localhost/api/projects/${PROJECT_ID}/spend-entries`, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

function deleteRequest(entryId: string | null) {
  const search = entryId ? `?entryId=${entryId}` : "";
  return new NextRequest(`http://localhost/api/projects/${PROJECT_ID}/spend-entries${search}`, {
    method: "DELETE",
  });
}

function routeContext(projectId: string = PROJECT_ID) {
  return { params: Promise.resolve({ projectId }) };
}

const VALID_CREATE = {
  amount: 1250.5,
  description: "Traffic counts subconsultant",
};

describe("/api/projects/[projectId]/spend-entries", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authGetUserMock.mockResolvedValue({ data: { user: { id: USER_ID } } });
    createClientMock.mockResolvedValue(supabaseMock());
    projectMaybeSingleMock.mockResolvedValue({
      data: { id: PROJECT_ID, workspace_id: WORKSPACE_ID },
      error: null,
    });
    membershipMaybeSingleMock.mockResolvedValue({
      data: { workspace_id: WORKSPACE_ID, role: "admin" },
      error: null,
    });
    deliverableMaybeSingleMock.mockResolvedValue({
      data: { id: DELIVERABLE_ID, project_id: PROJECT_ID },
      error: null,
    });
    insertSingleMock.mockResolvedValue({
      data: { id: ENTRY_ID, project_id: PROJECT_ID, amount: 1250.5 },
      error: null,
    });
    updateMaybeSingleMock.mockResolvedValue({
      data: { id: ENTRY_ID, project_id: PROJECT_ID, amount: 900 },
      error: null,
    });
    deleteMaybeSingleMock.mockResolvedValue({ data: { id: ENTRY_ID }, error: null });
    workspaceCalendarMaybeSingleMock.mockReset();
    workspaceCalendarMaybeSingleMock.mockResolvedValue({
      data: { time_zone: "America/Los_Angeles", home_country_code: "US" },
      error: null,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("rejects a non-uuid project id", async () => {
    const response = await POST(jsonRequest("POST", VALID_CREATE), routeContext("nope"));
    expect(response.status).toBe(400);
  });

  it("requires an authenticated user", async () => {
    authGetUserMock.mockResolvedValue({ data: { user: null } });
    const response = await POST(jsonRequest("POST", VALID_CREATE), routeContext());
    expect(response.status).toBe(401);
    expect(insertMock).not.toHaveBeenCalled();
  });

  it("404s on a project outside RLS visibility", async () => {
    projectMaybeSingleMock.mockResolvedValue({ data: null, error: null });
    const response = await POST(jsonRequest("POST", VALID_CREATE), routeContext());
    expect(response.status).toBe(404);
  });

  it("denies roles without invoices.write", async () => {
    membershipMaybeSingleMock.mockResolvedValue({
      data: { workspace_id: WORKSPACE_ID, role: "member" },
      error: null,
    });
    const response = await POST(jsonRequest("POST", VALID_CREATE), routeContext());
    expect(response.status).toBe(403);
    expect(insertMock).not.toHaveBeenCalled();
  });

  it("refuses a deliverable that belongs to a different project", async () => {
    deliverableMaybeSingleMock.mockResolvedValue({
      data: { id: DELIVERABLE_ID, project_id: "99999999-9999-4999-8999-999999999999" },
      error: null,
    });

    const response = await POST(
      jsonRequest("POST", { ...VALID_CREATE, deliverableId: DELIVERABLE_ID }),
      routeContext()
    );

    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/does not belong to this project/i);
    expect(insertMock).not.toHaveBeenCalled();
  });

  it("records a spend entry with attribution and server-side identity", async () => {
    const response = await POST(
      jsonRequest("POST", {
        ...VALID_CREATE,
        deliverableId: DELIVERABLE_ID,
        entryDate: "2026-07-01",
        vendorLabel: "Counts Co",
      }),
      routeContext()
    );

    expect(response.status).toBe(201);
    const inserted = (insertMock.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect(inserted.project_id).toBe(PROJECT_ID);
    expect(inserted.deliverable_id).toBe(DELIVERABLE_ID);
    expect(inserted.entry_date).toBe("2026-07-01");
    expect(inserted.amount).toBe(1250.5);
    expect(inserted.vendor_label).toBe("Counts Co");
    expect(inserted.created_by).toBe(USER_ID);
  });

  /**
   * A BLANK ENTRY DATE IS TODAY ON THE WORKSPACE'S CALENDAR.
   *
   * The route used to omit entry_date and let the column default
   * (CURRENT_DATE) stamp the database server's UTC day, so a spend saved at
   * 6 p.m. Pacific on October 14 was dated October 15.
   */
  describe("a blank entry date", () => {
    async function insertedEntryDateAt(instant: string, timeZone: string | null, workspaceId = WORKSPACE_ID) {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(instant));
      projectMaybeSingleMock.mockResolvedValue({ data: { id: PROJECT_ID, workspace_id: workspaceId }, error: null });
      membershipMaybeSingleMock.mockResolvedValue({ data: { workspace_id: workspaceId, role: "admin" }, error: null });
      workspaceCalendarMaybeSingleMock.mockResolvedValue({
        data: { time_zone: timeZone, home_country_code: null },
        error: null,
      });

      const response = await POST(jsonRequest("POST", VALID_CREATE), routeContext());
      expect(response.status).toBe(201);
      const inserted = (insertMock.mock.calls.at(-1) as unknown[])[0] as Record<string, unknown>;
      return inserted.entry_date;
    }

    it("is the Pacific date at 6 p.m. Pacific, not the UTC date", async () => {
      expect(await insertedEntryDateAt("2026-10-15T01:00:00Z", "America/Los_Angeles")).toBe("2026-10-14");
    });

    it("reads the calendar of the project's own workspace", async () => {
      const otherWorkspace = "66666666-6666-4666-8666-666666666666";
      await insertedEntryDateAt("2026-10-15T01:00:00Z", "America/Los_Angeles");
      await insertedEntryDateAt("2026-10-15T01:00:00Z", "Asia/Tokyo", otherWorkspace);

      expect(workspaceCalendarSelectMock).toHaveBeenCalledWith("time_zone, home_country_code");
      expect(workspaceCalendarEqMock.mock.calls).toEqual([
        ["id", WORKSPACE_ID],
        ["id", otherWorkspace],
      ]);
    });

    it("follows standard time after US DST ends on November 1", async () => {
      // 11:30 p.m. PST on November 1; at the summer offset it would be November 2.
      expect(await insertedEntryDateAt("2026-11-02T07:30:00Z", "America/Los_Angeles")).toBe("2026-11-01");
      expect(await insertedEntryDateAt("2026-11-02T08:00:00Z", "America/Los_Angeles")).toBe("2026-11-02");
    });

    it("follows zones far from UTC on both sides", async () => {
      // 11 p.m. October 14 in Honolulu; 1 a.m. October 15 in Tokyo.
      expect(await insertedEntryDateAt("2026-10-15T09:00:00Z", "Pacific/Honolulu")).toBe("2026-10-14");
      expect(await insertedEntryDateAt("2026-10-14T16:00:00Z", "Asia/Tokyo")).toBe("2026-10-15");
    });

    it("is the UTC date, said in the audit log, when the calendar cannot be read", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-10-15T01:00:00Z"));
      workspaceCalendarMaybeSingleMock.mockResolvedValue({
        data: null,
        error: { message: "column workspaces.time_zone does not exist" },
      });

      const response = await POST(jsonRequest("POST", VALID_CREATE), routeContext());

      expect(response.status).toBe(201);
      const inserted = (insertMock.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
      expect(inserted.entry_date).toBe("2026-10-15");
      expect(mockAudit.warn).toHaveBeenCalledWith("workspace_calendar_unreadable", {
        workspaceId: WORKSPACE_ID,
        message: "column workspaces.time_zone does not exist",
      });
    });

    it("does not read the calendar when the planner gave a date", async () => {
      const response = await POST(jsonRequest("POST", { ...VALID_CREATE, entryDate: "2026-07-01" }), routeContext());

      expect(response.status).toBe(201);
      const inserted = (insertMock.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
      expect(inserted.entry_date).toBe("2026-07-01");
      expect(workspaceCalendarSelectMock).not.toHaveBeenCalled();
    });
  });

  it("PATCH refuses a cross-project deliverable reattribution", async () => {
    deliverableMaybeSingleMock.mockResolvedValue({
      data: { id: DELIVERABLE_ID, project_id: "99999999-9999-4999-8999-999999999999" },
      error: null,
    });

    const response = await PATCH(
      jsonRequest("PATCH", { entryId: ENTRY_ID, deliverableId: DELIVERABLE_ID }),
      routeContext()
    );

    expect(response.status).toBe(400);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("PATCH updates the entry scoped to the project and 404s when it is missing", async () => {
    const response = await PATCH(jsonRequest("PATCH", { entryId: ENTRY_ID, amount: 900 }), routeContext());
    expect(response.status).toBe(200);
    expect(updateIdEqMock).toHaveBeenCalledWith("id", ENTRY_ID);
    expect(updateProjectEqMock).toHaveBeenCalledWith("project_id", PROJECT_ID);

    updateMaybeSingleMock.mockResolvedValue({ data: null, error: null });
    const missing = await PATCH(jsonRequest("PATCH", { entryId: ENTRY_ID, amount: 900 }), routeContext());
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ error: "No such spend entry" });
    expect(mockAudit.warn).toHaveBeenCalledWith(
      "spend_entry_update_matched_no_rows",
      expect.objectContaining({ projectId: PROJECT_ID, entryId: ENTRY_ID })
    );
  });

  it("PATCH still 500s when the update fails for a real database reason", async () => {
    updateMaybeSingleMock.mockResolvedValue({
      data: null,
      error: { code: "42501", message: "permission denied for table project_spend_entries" },
    });

    const response = await PATCH(jsonRequest("PATCH", { entryId: ENTRY_ID, amount: 900 }), routeContext());

    expect(response.status).toBe(500);
    // The database's own words go to the audit log, never to the planner.
    expect(await response.json()).toEqual({ error: "The entry was not saved. Try again." });
    expect(mockAudit.error).toHaveBeenCalledWith(
      "spend_entry_update_failed",
      expect.objectContaining({ entryId: ENTRY_ID })
    );
  });

  describe("an entry another record already relies on", () => {
    const REFUSALS = [
      ["23514", "This cost is on a reimbursement request. Reduce the claim first", "This cost is on a reimbursement request. Reduce or remove the claim there first."],
      ["42501", "Mapped actuals require a recorded correction", "This entry is already part of a contract or work program. Correct it there."],
      ["42501", "Contract source requires a traceable correction", "This entry is already part of a contract or work program. Correct it there."],
      ["23514", "Reopen the contract before changing its financial source", "This entry belongs to a closed contract. Reopen the contract to change it."],
      ["PT409", "This accounting period is closed. Record authorized reopening in Saved reconciliation before changing its sources.", "This entry is in a closed accounting period. Reopen the period to change it."],
    ] as const;

    it.each(REFUSALS)("answers 409 in plain words on %s: %s", async (code, message, error) => {
      updateMaybeSingleMock.mockResolvedValue({ data: null, error: { code, message } });
      deleteMaybeSingleMock.mockResolvedValue({ data: null, error: { code, message } });

      const edited = await PATCH(jsonRequest("PATCH", { entryId: ENTRY_ID, amount: 900 }), routeContext());
      const deleted = await DELETE(deleteRequest(ENTRY_ID), routeContext());

      for (const response of [edited, deleted]) {
        expect(response.status).toBe(409);
        expect(await response.json()).toEqual({ error });
      }
    });

    // The route matches the triggers' words, so a reworded trigger would quietly
    // turn these refusals back into a 500. The migrations are the authority.
    it("matches words the database's triggers raise with that code", () => {
      const directory = path.join(process.cwd(), "supabase/migrations");
      const migrations = fs.readdirSync(directory).map((file) => fs.readFileSync(path.join(directory, file), "utf8")).join("\n");
      for (const [code, message] of REFUSALS) {
        expect(migrations, message).toContain(`RAISE EXCEPTION '${message}' USING ERRCODE='${code}'`);
      }
    });

    it("keeps a failed delete for any other reason a failure", async () => {
      deleteMaybeSingleMock.mockResolvedValue({ data: null, error: { code: "42501", message: "permission denied for table project_spend_entries" } });

      const response = await DELETE(deleteRequest(ENTRY_ID), routeContext());

      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: "The entry was not deleted. Try again." });
    });
  });

  it("PATCH and DELETE refuse a member without invoices.write", async () => {
    membershipMaybeSingleMock.mockResolvedValue({ data: { workspace_id: WORKSPACE_ID, role: "member" }, error: null });

    expect((await PATCH(jsonRequest("PATCH", { entryId: ENTRY_ID, amount: 900 }), routeContext())).status).toBe(403);
    expect((await DELETE(deleteRequest(ENTRY_ID), routeContext())).status).toBe(403);
    expect(updateMock).not.toHaveBeenCalled();
    expect(deleteMock).not.toHaveBeenCalled();
  });

  it("DELETE removes a ledger row, scoped to the project", async () => {
    const response = await DELETE(deleteRequest(ENTRY_ID), routeContext());
    expect(response.status).toBe(200);
    expect(deleteIdEqMock).toHaveBeenCalledWith("id", ENTRY_ID);
    expect(deleteProjectEqMock).toHaveBeenCalledWith("project_id", PROJECT_ID);
    expect((await response.json()).deleted).toBe(true);
  });

  it("DELETE 404s when the entry is not in this project", async () => {
    deleteMaybeSingleMock.mockResolvedValue({ data: null, error: null });
    const response = await DELETE(deleteRequest(ENTRY_ID), routeContext());
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: "No such spend entry" });
    expect(mockAudit.warn).toHaveBeenCalledWith(
      "spend_entry_delete_matched_no_rows",
      expect.objectContaining({ projectId: PROJECT_ID, entryId: ENTRY_ID })
    );
  });

  // The other shape of the same news: a `.single()`-style PGRST116 is zero rows
  // matched, not a broken server.
  it("DELETE 404s on a PGRST116 'no rows' error instead of 500ing", async () => {
    deleteMaybeSingleMock.mockResolvedValue({
      data: null,
      error: { details: "The result contains 0 rows", code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" },
    });

    const response = await DELETE(deleteRequest(ENTRY_ID), routeContext());

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: "No such spend entry" });
    expect(mockAudit.error).not.toHaveBeenCalled();
  });

  it("DELETE 400s without a valid entryId", async () => {
    const response = await DELETE(deleteRequest(null), routeContext());
    expect(response.status).toBe(400);
    expect(deleteMock).not.toHaveBeenCalled();
  });
});
