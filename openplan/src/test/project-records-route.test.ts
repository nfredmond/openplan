import { readDecision, readMeeting } from "@/lib/projects/meeting-date";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const createClientMock = vi.fn();
const createServiceRoleClientMock = vi.fn();
const createApiAuditLoggerMock = vi.fn();
const authGetUserMock = vi.fn();
const projectsSingleMock = vi.fn();

const projectMilestonesSingleMock = vi.fn();
const projectMilestonesSelectMock = vi.fn(() => ({ single: projectMilestonesSingleMock }));
const projectMilestonesInsertMock = vi.fn(() => ({ select: projectMilestonesSelectMock }));

const projectSubmittalsSingleMock = vi.fn();
const projectSubmittalsSelectMock = vi.fn(() => ({ single: projectSubmittalsSingleMock }));
const projectSubmittalsInsertMock = vi.fn(() => ({ select: projectSubmittalsSelectMock }));

const projectDeliverablesSingleMock = vi.fn();
const projectDeliverablesSelectMock = vi.fn(() => ({ single: projectDeliverablesSingleMock }));
const projectDeliverablesInsertMock = vi.fn(() => ({ select: projectDeliverablesSelectMock }));

const projectIssuesSingleMock = vi.fn();
const projectIssuesSelectMock = vi.fn(() => ({ single: projectIssuesSingleMock }));
const projectIssuesInsertMock = vi.fn(() => ({ select: projectIssuesSelectMock }));

const projectDecisionsSingleMock = vi.fn();
const projectDecisionsInsertMock = vi.fn((row: Record<string, unknown>) => { void row; return { select: () => ({ single: projectDecisionsSingleMock }) }; });
const projectMeetingsSingleMock = vi.fn();
const projectMeetingsInsertMock = vi.fn((row: Record<string, unknown>) => { void row; return { select: () => ({ single: projectMeetingsSingleMock }) }; });
const workspaceCalendarMaybeSingleMock = vi.fn();
const workspaceCalendarSelectMock = vi.fn(() => ({ eq: () => ({ maybeSingle: workspaceCalendarMaybeSingleMock }) }));

const projectsSelectEqMock = vi.fn(() => ({ single: projectsSingleMock }));
const projectsSelectMock = vi.fn(() => ({ eq: projectsSelectEqMock }));

const membershipMaybeSingleMock = vi.fn();
const membershipSelectMock = vi.fn(() => ({
  eq: () => ({ eq: () => ({ maybeSingle: membershipMaybeSingleMock }) }),
}));

const fromMock = vi.fn((table: string) => {
  if (table === "projects") {
    return { select: projectsSelectMock };
  }

  if (table === "project_milestones") {
    return { insert: projectMilestonesInsertMock };
  }

  if (table === "project_submittals") {
    return { insert: projectSubmittalsInsertMock };
  }

  if (table === "project_deliverables") {
    return { insert: projectDeliverablesInsertMock };
  }

  if (table === "project_issues") {
    return { insert: projectIssuesInsertMock };
  }

  if (table === "project_decisions") {
    return { insert: projectDecisionsInsertMock };
  }

  if (table === "project_meetings") {
    return { insert: projectMeetingsInsertMock };
  }

  if (table === "workspaces") {
    return { select: workspaceCalendarSelectMock };
  }

  if (table === "assistant_action_executions") {
    return {
      insert: vi.fn().mockResolvedValue({ error: null }),
    };
  }

  if (table === "workspace_members") {
    return { select: membershipSelectMock };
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

import { POST as postRecord } from "@/app/api/projects/[projectId]/records/route";

function jsonRequest(payload: unknown) {
  return new NextRequest("http://localhost/api/projects/11111111-1111-4111-8111-111111111111/records", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

describe("POST /api/projects/[projectId]/records", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createApiAuditLoggerMock.mockReturnValue(mockAudit);

    authGetUserMock.mockResolvedValue({
      data: { user: { id: "22222222-2222-4222-8222-222222222222" } },
    });

    membershipMaybeSingleMock.mockResolvedValue({ data: { role: "member" }, error: null });

    projectsSingleMock.mockResolvedValue({
      data: {
        id: "11111111-1111-4111-8111-111111111111",
        workspace_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        name: "Nevada County Safety Action Program",
      },
      error: null,
    });

    projectMilestonesSingleMock.mockResolvedValue({
      data: {
        id: "aaaa1111-3333-4333-8333-333333333333",
        title: "LAPM authorization packet ready",
        status: "scheduled",
        phase_code: "initiation",
        milestone_type: "authorization",
        target_date: "2026-03-20",
        created_at: "2026-03-13T07:00:00.000Z",
      },
      error: null,
    });

    projectSubmittalsSingleMock.mockResolvedValue({
      data: {
        id: "bbbb1111-3333-4333-8333-333333333333",
        title: "Invoice backup packet",
        status: "submitted",
        submittal_type: "invoice_backup",
        due_date: "2026-03-18",
        created_at: "2026-03-13T07:05:00.000Z",
      },
      error: null,
    });

    projectDeliverablesSingleMock.mockResolvedValue({
      data: {
        id: "33333333-3333-4333-8333-333333333333",
        title: "Draft board-ready safety memo",
        summary: "Summarize the recommended safety package.",
        owner_label: "Elena",
        due_date: "2026-03-20",
        status: "in_progress",
        budget_amount: 25000,
        percent_complete: 40,
        created_at: "2026-03-13T07:00:00.000Z",
      },
      error: null,
    });

    projectIssuesSingleMock.mockResolvedValue({
      data: {
        id: "44444444-4444-4444-8444-444444444444",
        title: "Traffic count package still missing",
        description: "Need latest counts from field team.",
        severity: "high",
        status: "open",
        owner_label: "Priya",
        created_at: "2026-03-13T07:10:00.000Z",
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

  it("returns 401 when unauthenticated", async () => {
    authGetUserMock.mockResolvedValueOnce({ data: { user: null } });

    const response = await postRecord(
      jsonRequest({ recordType: "deliverable", title: "Draft board-ready safety memo" }),
      { params: Promise.resolve({ projectId: "11111111-1111-4111-8111-111111111111" }) }
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: "Unauthorized" });
  });

  it("creates a milestone for an accessible project", async () => {
    const response = await postRecord(
      jsonRequest({
        recordType: "milestone",
        title: "LAPM authorization packet ready",
        milestoneType: "authorization",
        phaseCode: "initiation",
        status: "scheduled",
        ownerLabel: "Elena",
        targetDate: "2026-03-20",
      }),
      { params: Promise.resolve({ projectId: "11111111-1111-4111-8111-111111111111" }) }
    );

    expect(response.status).toBe(201);
    expect(projectMilestonesInsertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        project_id: "11111111-1111-4111-8111-111111111111",
        title: "LAPM authorization packet ready",
        milestone_type: "authorization",
        phase_code: "initiation",
        status: "scheduled",
        owner_label: "Elena",
        target_date: "2026-03-20",
        created_by: "22222222-2222-4222-8222-222222222222",
      })
    );

    expect(await response.json()).toMatchObject({
      recordType: "milestone",
      record: {
        id: "aaaa1111-3333-4333-8333-333333333333",
        title: "LAPM authorization packet ready",
      },
    });
  });

  it("creates a submittal for an accessible project", async () => {
    const response = await postRecord(
      jsonRequest({
        recordType: "submittal",
        title: "Invoice backup packet",
        submittalType: "invoice_backup",
        status: "submitted",
        agencyLabel: "Caltrans D3 Local Assistance",
        referenceNumber: "INV-7",
        dueDate: "2026-03-18",
        reviewCycle: 2,
      }),
      { params: Promise.resolve({ projectId: "11111111-1111-4111-8111-111111111111" }) }
    );

    expect(response.status).toBe(201);
    expect(projectSubmittalsInsertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        project_id: "11111111-1111-4111-8111-111111111111",
        title: "Invoice backup packet",
        submittal_type: "invoice_backup",
        status: "submitted",
        agency_label: "Caltrans D3 Local Assistance",
        reference_number: "INV-7",
        due_date: "2026-03-18",
        review_cycle: 2,
        created_by: "22222222-2222-4222-8222-222222222222",
      })
    );

    expect(await response.json()).toMatchObject({
      recordType: "submittal",
      record: {
        id: "bbbb1111-3333-4333-8333-333333333333",
        title: "Invoice backup packet",
      },
    });
  });

  it("creates a deliverable for an accessible project", async () => {
    const response = await postRecord(
      jsonRequest({
        recordType: "deliverable",
        title: "Draft board-ready safety memo",
        summary: "Summarize the recommended safety package.",
        ownerLabel: "Elena",
        dueDate: "2026-03-20",
        status: "in_progress",
        budgetAmount: 25000,
        percentComplete: 40,
      }),
      { params: Promise.resolve({ projectId: "11111111-1111-4111-8111-111111111111" }) }
    );

    expect(response.status).toBe(201);
    expect(projectDeliverablesInsertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        project_id: "11111111-1111-4111-8111-111111111111",
        title: "Draft board-ready safety memo",
        summary: "Summarize the recommended safety package.",
        owner_label: "Elena",
        due_date: "2026-03-20",
        status: "in_progress",
        budget_amount: 25000,
        percent_complete: 40,
        created_by: "22222222-2222-4222-8222-222222222222",
      })
    );

    expect(await response.json()).toMatchObject({
      recordType: "deliverable",
      record: {
        id: "33333333-3333-4333-8333-333333333333",
        title: "Draft board-ready safety memo",
      },
    });
  });

  it("omits budget columns entirely when the fields are not provided", async () => {
    const response = await postRecord(
      jsonRequest({
        recordType: "deliverable",
        title: "Draft board-ready safety memo",
      }),
      { params: Promise.resolve({ projectId: "11111111-1111-4111-8111-111111111111" }) }
    );

    expect(response.status).toBe(201);
    const insertPayload = (projectDeliverablesInsertMock.mock.calls[0] as unknown[])?.[0] as Record<string, unknown>;
    // Absent means absent — never 0, and never a column the schema might not have yet.
    expect("budget_amount" in insertPayload).toBe(false);
    expect("percent_complete" in insertPayload).toBe(false);
  });

  it("explains a failed save in plain words and keeps the database's text in the log", async () => {
    projectMilestonesSingleMock.mockResolvedValueOnce({ data: null, error: { code: "23505", message: "MARKER unique constraint" } });
    const response = await postRecord(jsonRequest({ recordType: "milestone", title: "Hearing" }), {
      params: Promise.resolve({ projectId: "11111111-1111-4111-8111-111111111111" }),
    });
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: "Failed to create milestone",
      details: "Nothing was saved. A record with the same details already exists.",
    });
    expect(JSON.stringify(mockAudit.error.mock.calls)).toContain("MARKER");
  });

  it("rejects a percent complete above 100", async () => {
    const response = await postRecord(
      jsonRequest({
        recordType: "deliverable",
        title: "Draft board-ready safety memo",
        percentComplete: 101,
      }),
      { params: Promise.resolve({ projectId: "11111111-1111-4111-8111-111111111111" }) }
    );

    expect(response.status).toBe(400);
    expect(projectDeliverablesInsertMock).not.toHaveBeenCalled();
  });

  it("rejects a negative budget amount", async () => {
    const response = await postRecord(
      jsonRequest({
        recordType: "deliverable",
        title: "Draft board-ready safety memo",
        budgetAmount: -1,
      }),
      { params: Promise.resolve({ projectId: "11111111-1111-4111-8111-111111111111" }) }
    );

    expect(response.status).toBe(400);
    expect(projectDeliverablesInsertMock).not.toHaveBeenCalled();
  });

  it("creates an issue for an accessible project", async () => {
    const response = await postRecord(
      jsonRequest({
        recordType: "issue",
        title: "Traffic count package still missing",
        description: "Need latest counts from field team.",
        severity: "high",
        status: "open",
        ownerLabel: "Priya",
      }),
      { params: Promise.resolve({ projectId: "11111111-1111-4111-8111-111111111111" }) }
    );

    expect(response.status).toBe(201);
    expect(projectIssuesInsertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        project_id: "11111111-1111-4111-8111-111111111111",
        title: "Traffic count package still missing",
        description: "Need latest counts from field team.",
        severity: "high",
        status: "open",
        owner_label: "Priya",
        created_by: "22222222-2222-4222-8222-222222222222",
      })
    );

    expect(await response.json()).toMatchObject({
      recordType: "issue",
      record: {
        id: "44444444-4444-4444-8444-444444444444",
        title: "Traffic count package still missing",
      },
    });
  });

  it("returns 404 when the project is not found", async () => {
    projectsSingleMock.mockResolvedValueOnce({ data: null, error: { message: "not found" } });

    const response = await postRecord(
      jsonRequest({ recordType: "deliverable", title: "Draft board-ready safety memo" }),
      { params: Promise.resolve({ projectId: "11111111-1111-4111-8111-111111111111" }) }
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: "Project not found" });
  });

  it("refuses a viewer and creates no record", async () => {
    // The project-record tables inherit the project's role-blind write policy,
    // so a viewer could reach every insert below through RLS alone.
    membershipMaybeSingleMock.mockResolvedValue({ data: { role: "viewer" }, error: null });

    const response = await postRecord(
      jsonRequest({ recordType: "deliverable", title: "Draft board-ready safety memo" }),
      { params: Promise.resolve({ projectId: "11111111-1111-4111-8111-111111111111" }) }
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: "Viewers have read-only access to this workspace",
    });
    expect(projectDeliverablesInsertMock).not.toHaveBeenCalled();
  });

  it("still creates for a member, an admin, and an owner", async () => {
    for (const role of ["member", "admin", "owner"]) {
      projectDeliverablesInsertMock.mockClear();
      membershipMaybeSingleMock.mockResolvedValue({ data: { role }, error: null });

      const response = await postRecord(
        jsonRequest({ recordType: "deliverable", title: "Draft board-ready safety memo" }),
        { params: Promise.resolve({ projectId: "11111111-1111-4111-8111-111111111111" }) }
      );

      expect(response.status, `${role} should still be able to create a project record`).toBe(201);
      expect(projectDeliverablesInsertMock).toHaveBeenCalledTimes(1);
    }
  });

  it("refuses a typed decision that carries the budget route's own clear text, and accepts one that only mentions the budget", async () => {
    projectDecisionsSingleMock.mockResolvedValue({ data: { id: "decision-1" }, error: null });
    const params = { params: Promise.resolve({ projectId: "11111111-1111-4111-8111-111111111111" }) };
    const decision = { recordType: "decision", title: "Project budget of $500,000.00 cleared", rationale: "Council vote." };
    const impactSummary = "No project budget is entered. Approved December 1, 2026.";
    // Proposed too: approving it later would make it read as a clear.
    for (const status of ["approved", "proposed"]) {
      const refused = await postRecord(jsonRequest({ ...decision, status, impactSummary }), params);
      expect(refused.status).toBe(400);
      expect(await refused.json()).toEqual({ error: "Clear the budget on the Funding tab. That records the decision." });
    }
    expect(projectDecisionsInsertMock).not.toHaveBeenCalled();

    expect((await postRecord(jsonRequest({ ...decision, status: "approved" }), params)).status).toBe(201);
    expect((await postRecord(jsonRequest({ ...decision, title: "Project budget of $500,000.00 adopted", impactSummary }), params)).status).toBe(201);
  });

  describe("a decision or meeting saved with a date and no time", () => {
    const params = { params: Promise.resolve({ projectId: "11111111-1111-4111-8111-111111111111" }) };

    beforeEach(() => {
      projectDecisionsSingleMock.mockResolvedValue({ data: { id: "decision-1" }, error: null });
      projectMeetingsSingleMock.mockResolvedValue({ data: { id: "meeting-1" }, error: null });
      workspaceCalendarMaybeSingleMock.mockResolvedValue({ data: { time_zone: "America/Chicago", home_country_code: "US" }, error: null });
    });

    it("is stored at the start of that day on the workspace calendar, not at midnight UTC", async () => {
      // Sent as it is, Postgres reads 2026-07-14 as midnight UTC: 7 p.m. on the 13th in Chicago.
      projectDecisionsSingleMock.mockImplementationOnce(async () => ({ data: projectDecisionsInsertMock.mock.calls[0][0], error: null }));
      const decision = await postRecord(
        jsonRequest({ recordType: "decision", title: "Build the north side first", rationale: "More students walk there.", decidedAt: "2026-07-14" }),
        params
      );
      expect(decision.status).toBe(201);
      expect((await decision.json()).record).toMatchObject({ decided_at: "2026-07-14", impact_summary: null });
      expect(projectDecisionsInsertMock.mock.calls[0][0]).toMatchObject({ decided_at: "2026-07-14T05:00:00.000Z" });

      const meeting = await postRecord(jsonRequest({ recordType: "meeting", title: "Plan review", meetingAt: "2026-12-16" }), params);
      expect(meeting.status).toBe(201);
      expect(projectMeetingsInsertMock.mock.calls[0][0]).toMatchObject({ meeting_at: "2026-12-16T06:00:00.000Z" });
    });

    it("keeps copied markers and actual noon decisions timed even on the same day", async () => {
      const at = "2026-07-14T17:00:00.000Z";
      const impact = `[OpenPlan decision v1 d1 2026-07-14 ${Date.parse(at)}]\nExtend the route`;
      const decision = { recordType: "decision", title: "Extend", rationale: "Access", impactSummary: impact };
      await postRecord(jsonRequest({ ...decision, decidedAt: "2026-07-14" }), params);
      await postRecord(jsonRequest({ ...decision, decidedAt: at }), params);
      const [day, timed] = projectDecisionsInsertMock.mock.calls.map(([record]) => ({
        id: String(record.id), decided_at: String(record.decided_at), impact_summary: String(record.impact_summary),
      }));
      expect(readDecision(day)).toMatchObject({ decided_at: "2026-07-14", impact_summary: impact });
      expect(readDecision({ ...day, id: timed.id }).decided_at).toBe(day.decided_at);
      expect(readDecision({ ...day, decided_at: at }).decided_at).toBe(at);
      expect(readDecision(timed)).toMatchObject({ decided_at: at, impact_summary: impact });
    });

    it("keeps an explicit day distinct from a meeting held at the same instant", async () => {
      for (const meetingAt of ["2026-12-16", "2026-12-16T06:00:00.000Z"]) {
        const result = await postRecord(jsonRequest({ recordType: "meeting", title: "Workshop", meetingAt, notes: "Agenda" }), params);
        expect(result.status).toBe(201);
      }
      const [day, timed] = projectMeetingsInsertMock.mock.calls.map(([row]) => row);
      expect(day.meeting_at).toBe(timed.meeting_at);
      const row = { id: String(day.id), meeting_at: "2026-12-16T06:00:00+00:00", notes: String(day.notes) };
      expect(readMeeting(row)).toMatchObject({ notes: "Agenda", meeting_at: "2026-12-16" });
      expect(readMeeting({ ...row, id: "another" }).meeting_at).toBe(row.meeting_at);
      expect(readMeeting({ ...row, meeting_at: "2026-12-16T07:00:00Z" }).meeting_at).toBe("2026-12-16T07:00:00Z");
      expect(day.notes).not.toBe(timed.notes);
      expect(timed.notes).toBe("Agenda");
    });

    it("leaves a full date and time exactly as sent, and a missing one empty", async () => {
      await postRecord(
        jsonRequest({ recordType: "decision", title: "Use colored concrete", rationale: "The downtown group asked.", decidedAt: "2026-10-08T23:30:00.000Z" }),
        params
      );
      await postRecord(jsonRequest({ recordType: "decision", title: "Drop the overpass", rationale: "It costs too much." }), params);
      expect(projectDecisionsInsertMock.mock.calls[0][0]).toMatchObject({ decided_at: "2026-10-08T23:30:00.000Z" });
      expect(projectDecisionsInsertMock.mock.calls[1][0]).toMatchObject({ decided_at: null });
      expect(workspaceCalendarSelectMock).not.toHaveBeenCalled();
    });
  });

  it("refuses a new record completed or sent on a day still ahead", async () => {
    const params = { params: Promise.resolve({ projectId: "11111111-1111-4111-8111-111111111111" }) };
    workspaceCalendarMaybeSingleMock.mockResolvedValue({ data: { time_zone: "America/Chicago", home_country_code: "US" }, error: null });

    const milestone = await postRecord(jsonRequest({ recordType: "milestone", title: "Open to traffic", status: "complete", actualDate: "2999-01-01" }), params);
    expect(milestone.status).toBe(400);
    expect(await milestone.json()).toEqual({ error: "The completion date cannot be in the future." });
    const submittal = await postRecord(jsonRequest({ recordType: "submittal", title: "Packet", submittedAt: "2999-01-01T12:00:00Z" }), params);
    expect(submittal.status).toBe(400);
    expect(projectMilestonesInsertMock).not.toHaveBeenCalled();
    expect(projectSubmittalsInsertMock).not.toHaveBeenCalled();

    // A target date is a plan, and yesterday's completion is a fact.
    const planned = await postRecord(jsonRequest({ recordType: "milestone", title: "Open to traffic", targetDate: "2999-01-01", actualDate: "2026-07-14" }), params);
    expect(planned.status).toBe(201);
  });

  describe("a new decision with an outcome", () => {
    const params = { params: Promise.resolve({ projectId: "11111111-1111-4111-8111-111111111111" }) };
    const decide = (fields: Record<string, unknown>) =>
      postRecord(jsonRequest({ recordType: "decision", title: "Build the north side first", rationale: "More students walk there.", ...fields }), params);

    beforeEach(() => {
      projectDecisionsSingleMock.mockResolvedValue({ data: { id: "decision-1" }, error: null });
      workspaceCalendarMaybeSingleMock.mockResolvedValue({ data: { time_zone: "America/Chicago", home_country_code: "US" }, error: null });
    });

    it("is refused when it was decided on a day still ahead", async () => {
      for (const status of ["approved", "rejected"]) {
        for (const decidedAt of ["2999-01-01T12:00:00.000Z", "2999-01-01"]) {
          const response = await decide({ status, decidedAt });
          expect(response.status, `${status} ${decidedAt}`).toBe(400);
          expect(await response.json()).toEqual({ error: "Enter the date it was decided, today or earlier." });
        }
      }
      expect(projectDecisionsInsertMock).not.toHaveBeenCalled();
    });

    it("saves with a past date, and a proposed one may be dated ahead", async () => {
      expect((await decide({ status: "approved", decidedAt: "2026-07-14T17:00:00.000Z" })).status).toBe(201);
      expect((await decide({ status: "proposed", decidedAt: "2999-01-01T12:00:00.000Z" })).status).toBe(201);
      expect((await decide({ decidedAt: "2999-01-01T12:00:00.000Z" })).status).toBe(201);
      expect(projectDecisionsInsertMock).toHaveBeenCalledTimes(3);
    });
  });

  it("refuses a date it cannot read as a real day or an exact time, and takes a blank completion date", async () => {
    const params = { params: Promise.resolve({ projectId: "11111111-1111-4111-8111-111111111111" }) };
    for (const payload of [
      { recordType: "milestone", title: "Open to traffic", actualDate: "2031-1-1" },
      { recordType: "milestone", title: "Open to traffic", actualDate: "2026-02-31" },
      { recordType: "submittal", title: "Packet", submittedAt: "2031-01-01T12:00" },
      { recordType: "decision", title: "Build it", rationale: "Needed.", status: "approved", decidedAt: "2031-01-01T12:00" },
    ]) {
      expect((await postRecord(jsonRequest(payload), params)).status, JSON.stringify(payload)).toBe(400);
    }
    expect(projectMilestonesInsertMock).not.toHaveBeenCalled();
    expect(projectSubmittalsInsertMock).not.toHaveBeenCalled();
    expect(projectDecisionsInsertMock).not.toHaveBeenCalled();

    // The form sends an empty date field as "".
    expect((await postRecord(jsonRequest({ recordType: "milestone", title: "Open to traffic", actualDate: "" }), params)).status).toBe(201);
    expect(projectMilestonesInsertMock).toHaveBeenCalledWith(expect.objectContaining({ actual_date: null }));
  });
});
