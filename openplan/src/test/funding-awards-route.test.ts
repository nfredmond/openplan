vi.mock("server-only", () => ({}));
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { OBLIGATION_DATE_MESSAGE } from "@/lib/projects/award-obligation";

const createClientMock = vi.fn();
const createApiAuditLoggerMock = vi.fn();
const authGetUserMock = vi.fn();
const loadProjectAccessMock = vi.fn();
const rebuildProjectRtpPostureMock = vi.fn();

const PROJECT_ID = "44444444-4444-4444-8444-444444444444";
const WORKSPACE_ID = "33333333-3333-4333-8333-333333333333";
const AWARD_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const awardsOrderMock = vi.fn();
const awardsEqMock = vi.fn(() => ({ order: awardsOrderMock }));
const awardsSelectMock = vi.fn(() => ({ eq: awardsEqMock, order: awardsOrderMock }));
const awardsSingleMock = vi.fn();
const awardsInsertSelectMock = vi.fn(() => ({ single: awardsSingleMock }));
const awardsInsertMock = vi.fn(() => ({ select: awardsInsertSelectMock }));
const milestonesInsertMock = vi.fn();
/** The row the create route inserted, typed for property checks. */
const insertedAward = () => (awardsInsertMock.mock.calls as unknown as Array<[Record<string, unknown>]>)[0][0];
const closeoutCommandMock = vi.fn();
const awardsDeleteSelectMock = vi.fn();
const awardsDeleteMock = vi.fn(() => ({ eq: vi.fn(() => ({ select: awardsDeleteSelectMock })) }));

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

vi.mock("@/lib/programs/api", () => ({
  loadProjectAccess: (...args: unknown[]) => loadProjectAccessMock(...args),
}));

// The one writer of closure columns (20261117000000), called with the service role.
vi.mock("@/lib/grants/award-handoff-server", () => ({
  runFundingAwardCloseoutCommand: (...args: unknown[]) => closeoutCommandMock(...args),
}));

vi.mock("@/lib/projects/rtp-posture-writeback", () => ({
  rebuildProjectRtpPosture: (...args: unknown[]) => rebuildProjectRtpPostureMock(...args),
}));

import { GET as getFundingAwards, POST as postFundingAwards } from "@/app/api/funding-awards/route";

function jsonRequest(payload: unknown) {
  return new NextRequest("http://localhost/api/funding-awards", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

let workspaceTimeZone: string | null = null;
let workspaceReads: string[] = [];

describe("/api/funding-awards", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    createApiAuditLoggerMock.mockReturnValue(mockAudit);
    authGetUserMock.mockResolvedValue({ data: { user: { id: "22222222-2222-4222-8222-222222222222" } } });

    awardsOrderMock.mockResolvedValue({
      data: [
        {
          id: AWARD_ID,
          project_id: PROJECT_ID,
          title: "ATP award",
          awarded_amount: 1750000,
          match_amount: 250000,
          match_posture: "secured",
          spending_status: "active",
          risk_flag: "watch",
        },
      ],
      error: null,
    });

    awardsSingleMock.mockResolvedValue({
      data: {
        id: AWARD_ID,
        project_id: PROJECT_ID,
        title: "ATP award",
        awarded_amount: 1750000,
      },
      error: null,
    });

    loadProjectAccessMock.mockResolvedValue({
      supabase: null,
      project: { id: PROJECT_ID, workspace_id: WORKSPACE_ID },
      membership: { workspace_id: WORKSPACE_ID, role: "admin" },
      error: null,
      allowed: true,
    });

    rebuildProjectRtpPostureMock.mockResolvedValue({
      posture: {
        status: "funded",
        pipelineStatus: "funded",
        committedFundingAmount: 1_750_000,
        fundingNeedAmount: 1_500_000,
      },
      updatedAt: "2026-04-16T12:00:00.000Z",
      error: null,
    });

    milestonesInsertMock.mockResolvedValue({ error: null });
    closeoutCommandMock.mockResolvedValue({
      outcome: "done",
      result: { status: "closed", closureBasis: "recorded_on_import", closedAt: "2026-11-17T03:00:00.000Z", milestoneFiled: false },
    });
    awardsDeleteSelectMock.mockResolvedValue({ data: [{ id: AWARD_ID }], error: null });

    createClientMock.mockResolvedValue({
      auth: { getUser: authGetUserMock },
      from: vi.fn((table: string) => {
        if (table === "funding_awards") {
          return {
            select: awardsSelectMock,
            insert: awardsInsertMock,
            delete: awardsDeleteMock,
          };
        }
        if (table === "project_milestones") {
          return {
            insert: (...args: unknown[]) => milestonesInsertMock(...args),
          };
        }
        if (table === "workspaces") {
          return {
            select: (columns: string) => {
              workspaceReads.push(columns);
              return {
                eq: (column: string, value: string) => ({
                  maybeSingle: async () => {
                    workspaceReads.push(`${column}=${value}`);
                    return { data: { time_zone: workspaceTimeZone, home_country_code: null }, error: null };
                  },
                }),
              };
            },
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      }),
    });
  });

  it("GET lists funding awards", async () => {
    const response = await getFundingAwards(new NextRequest(`http://localhost/api/funding-awards?projectId=${PROJECT_ID}`));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      awards: [expect.objectContaining({ id: AWARD_ID, title: "ATP award" })],
    });
  });

  it("POST creates a funding award and rebuilds RTP posture", async () => {
    const response = await postFundingAwards(
      jsonRequest({
        projectId: PROJECT_ID,
        title: "ATP award",
        awardedAmount: 1750000,
        matchAmount: 250000,
      })
    );

    expect(response.status).toBe(201);
    expect(awardsInsertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        workspace_id: WORKSPACE_ID,
        project_id: PROJECT_ID,
        title: "ATP award",
        awarded_amount: 1750000,
      })
    );
    expect(rebuildProjectRtpPostureMock).toHaveBeenCalledTimes(1);
    const call = rebuildProjectRtpPostureMock.mock.calls[0]?.[0] as {
      projectId: string;
      workspaceId: string;
    };
    expect(call.projectId).toBe(PROJECT_ID);
    expect(call.workspaceId).toBe(WORKSPACE_ID);
    expect(mockAudit.info).toHaveBeenCalledWith(
      "rtp_posture_rebuilt",
      expect.objectContaining({
        awardId: AWARD_ID,
        projectId: PROJECT_ID,
        status: "funded",
      })
    );
  });

  it("emits an obligation milestone when obligationDueAt is provided", async () => {
    const response = await postFundingAwards(
      jsonRequest({
        projectId: PROJECT_ID,
        title: "ATP award",
        awardedAmount: 1750000,
        obligationDueAt: "2026-07-01T00:00:00.000Z",
      })
    );

    expect(response.status).toBe(201);
    expect(milestonesInsertMock).toHaveBeenCalledTimes(1);
    expect(milestonesInsertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        project_id: PROJECT_ID,
        funding_award_id: AWARD_ID,
        milestone_type: "obligation",
        phase_code: "programming",
        status: "scheduled",
        target_date: "2026-07-01",
      })
    );
    expect(mockAudit.info).toHaveBeenCalledWith(
      "funding_award_obligation_milestone_created",
      expect.objectContaining({
        awardId: AWARD_ID,
        projectId: PROJECT_ID,
        targetDate: "2026-07-01",
      })
    );
  });

  it("refuses an obligation that is still tomorrow in the workspace", async () => {
    vi.useFakeTimers({ now: new Date("2026-04-11T01:00:00Z"), toFake: ["Date"] });
    try {
      workspaceTimeZone = "America/Los_Angeles";
      const send = (obligatedOn: string) => postFundingAwards(jsonRequest({
        projectId: PROJECT_ID, title: "ATP award", awardedAmount: 1000, obligatedOn,
      }));
      expect((await send("2026-04-11")).status).toBe(400);
      expect(awardsInsertMock).not.toHaveBeenCalled();
      expect((await send("2026-04-10")).status).toBe(201);
    } finally {
      workspaceTimeZone = null;
      vi.useRealTimers();
    }
  });

  it("files the obligation milestone as complete when the award is already obligated", async () => {
    const send = (obligatedOn?: string) =>
      postFundingAwards(jsonRequest({
        projectId: PROJECT_ID,
        title: "2027 HSIP award",
        awardedAmount: 300000,
        obligationDueAt: "2026-07-01T00:00:00.000Z",
        ...(obligatedOn ? { obligatedOn } : {}),
      }));

    expect((await send("2026-04-10")).status).toBe(201);
    expect(milestonesInsertMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ milestone_type: "obligation", status: "complete", actual_date: "2026-04-10" })
    );

    expect((await send()).status).toBe(201);
    expect(milestonesInsertMock.mock.calls.at(-1)?.[0]).toMatchObject({ status: "scheduled" });
    expect(milestonesInsertMock.mock.calls.at(-1)?.[0]).not.toHaveProperty("actual_date");
  });

  it("stores an expenditure deadline, and writes no milestone for it", async () => {
    /**
     * The lapse date (20260812000010) is a SECOND award deadline, not a synonym
     * for the obligation one. Two things are asserted together because they are
     * one decision: the column is written, and no mirror milestone is created
     * for it. A milestone here would put the same lapse on a planner's list
     * twice — once from the reminder sweep and once from the milestone source —
     * and /my-work only de-duplicates the obligation pair.
     */
    const response = await postFundingAwards(
      jsonRequest({
        projectId: PROJECT_ID,
        title: "ATP award",
        awardedAmount: 1750000,
        expenditureDeadlineAt: "2027-06-30T00:00:00.000Z",
      })
    );

    expect(response.status).toBe(201);
    expect(awardsInsertMock).toHaveBeenCalledWith(
      expect.objectContaining({
        expenditure_deadline_at: "2027-06-30T00:00:00.000Z",
        // The two dates are independent: sending one must not fill in the other.
        obligation_due_at: null,
      })
    );
    expect(milestonesInsertMock).not.toHaveBeenCalled();
  });

  it("records no expenditure deadline when none was entered", async () => {
    // Never "today", never the obligation date, never a program default: an
    // agency that did not state a lapse date does not have one in OpenPlan.
    const response = await postFundingAwards(
      jsonRequest({
        projectId: PROJECT_ID,
        title: "ATP award",
        awardedAmount: 1750000,
        obligationDueAt: "2026-07-01T00:00:00.000Z",
      })
    );

    expect(response.status).toBe(201);
    expect(awardsInsertMock).toHaveBeenCalledWith(
      expect.objectContaining({ expenditure_deadline_at: null })
    );
  });

  it("skips milestone creation when obligationDueAt is not provided", async () => {
    const response = await postFundingAwards(
      jsonRequest({
        projectId: PROJECT_ID,
        title: "ATP award",
        awardedAmount: 1750000,
      })
    );

    expect(response.status).toBe(201);
    expect(milestonesInsertMock).not.toHaveBeenCalled();
  });

  it("warns but still returns 201 when obligation milestone insert fails", async () => {
    milestonesInsertMock.mockResolvedValue({ error: { message: "milestone insert failed", code: "23505" } });

    const response = await postFundingAwards(
      jsonRequest({
        projectId: PROJECT_ID,
        title: "ATP award",
        awardedAmount: 1750000,
        obligationDueAt: "2026-07-01T00:00:00.000Z",
      })
    );

    expect(response.status).toBe(201);
    expect(mockAudit.warn).toHaveBeenCalledWith(
      "funding_award_obligation_milestone_failed",
      expect.objectContaining({
        awardId: AWARD_ID,
        projectId: PROJECT_ID,
        message: "milestone insert failed",
      })
    );
  });

  it("warns but still returns 201 when RTP posture rebuild fails", async () => {
    rebuildProjectRtpPostureMock.mockResolvedValue({
      posture: null,
      updatedAt: null,
      error: { message: "update failed", code: "23505" },
    });

    const response = await postFundingAwards(
      jsonRequest({
        projectId: PROJECT_ID,
        title: "ATP award",
        awardedAmount: 1750000,
      })
    );

    expect(response.status).toBe(201);
    expect(mockAudit.warn).toHaveBeenCalledWith(
      "rtp_posture_rebuild_failed",
      expect.objectContaining({
        awardId: AWARD_ID,
        projectId: PROJECT_ID,
        message: "update failed",
      })
    );
  });

  /**
   * An award used to be creatable already closed, by picking "Fully spent" from
   * a dropdown. That skipped the entire close-out contract — no coverage check,
   * no close-out milestone, no posture rebuild — and, with no PATCH route at the
   * time, permanently, because close-out answers `already_closed` to every
   * subsequent attempt. These pin both halves of the fix: the bare status value
   * is refused, and the legitimate need it was serving has its own named,
   * audited, self-labelling path.
   */
  it("refuses to create an award already closed by a bare spending status", async () => {
    const response = await postFundingAwards(
      jsonRequest({
        projectId: PROJECT_ID,
        title: "Historic ATP award",
        awardedAmount: 500000,
        spendingStatus: "fully_spent",
      })
    );

    expect(response.status).toBe(422);
    const json = await response.json();
    // A refusal that names its real reason has to name the way through, or a
    // planner with a genuinely historical award concludes the product cannot
    // record their situation.
    expect(json.details).toContain("recordClosedOnImport");
    expect(json.details).toContain("account for any released balance");
    expect(json.details).not.toMatch(/fully spent/i);
    expect(awardsInsertMock).not.toHaveBeenCalled();
  });

  it("creates an imported closure as an assertion, stamped and audited as one", async () => {
    const response = await postFundingAwards(
      jsonRequest({
        projectId: PROJECT_ID,
        title: "Historic ATP award",
        awardedAmount: 500000,
        recordClosedOnImport: { note: "Closed by the county in FY22; final invoice held by the sponsor." },
      })
    );

    expect(response.status).toBe(201);
    const json = await response.json();
    expect(json.closureBasis).toBe("recorded_on_import");
    expect(json.details).toContain("No invoice coverage was checked");

    // The award is created open, then closed by the close-out command: the
    // database refuses closure columns written any other way (20261117000000).
    expect(awardsInsertMock).toHaveBeenCalledWith(expect.objectContaining({ spending_status: "not_started" }));
    expect(insertedAward()).not.toHaveProperty("closure_basis");
    expect(closeoutCommandMock).toHaveBeenCalledWith({
      actorId: "22222222-2222-4222-8222-222222222222",
      awardId: AWARD_ID,
      event: "recorded_on_import",
      note: "Closed by the county in FY22; final invoice held by the sponsor.",
      calendarDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      reopenSpendingStatus: null,
    });
    expect(json.award).toMatchObject({ spending_status: "fully_spent", closure_basis: "recorded_on_import", closed_at: "2026-11-17T03:00:00.000Z" });
    expect(mockAudit.info).toHaveBeenCalledWith(
      "funding_award_recorded_closed_on_import",
      expect.objectContaining({ awardId: AWARD_ID, closureBasis: "recorded_on_import" })
    );
    expect(awardsDeleteMock).not.toHaveBeenCalled();
  });

  it("removes the new award when the close-out command refuses the imported closure", async () => {
    closeoutCommandMock.mockResolvedValueOnce({ outcome: "refused", status: 422, message: "A closure recorded on import needs a written basis", detail: null });
    const response = await postFundingAwards(
      jsonRequest({ projectId: PROJECT_ID, title: "Historic ATP award", awardedAmount: 500000, recordClosedOnImport: { note: "Closed in FY22." } })
    );
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({ error: "A closure recorded on import needs a written basis", details: "The award was not created." });
    expect(awardsDeleteMock).toHaveBeenCalledTimes(1);
    expect(milestonesInsertMock).not.toHaveBeenCalled();
  });

  it("stores the date the award was obligated, as a calendar day", async () => {
    await postFundingAwards(jsonRequest({ projectId: PROJECT_ID, title: "ATP award", awardedAmount: 1000, obligatedOn: "2026-02-12" }));
    expect(awardsInsertMock).toHaveBeenCalledWith(expect.objectContaining({ obligated_on: "2026-02-12" }));
    const bad = await postFundingAwards(jsonRequest({ projectId: PROJECT_ID, title: "ATP award", awardedAmount: 1000, obligatedOn: "2026-02-12T00:00:00Z" }));
    expect(bad.status).toBe(400);
  });

  it("refuses an award obligated on a day still ahead", async () => {
    const response = await postFundingAwards(jsonRequest({ projectId: PROJECT_ID, title: "ATP award", awardedAmount: 1000, obligatedOn: "2999-01-01" }));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: OBLIGATION_DATE_MESSAGE });
    expect(awardsInsertMock).not.toHaveBeenCalled();
  });

  it("never records an imported closure without a stated basis", async () => {
    const response = await postFundingAwards(
      jsonRequest({
        projectId: PROJECT_ID,
        title: "Historic ATP award",
        awardedAmount: 500000,
        recordClosedOnImport: { note: "   " },
      })
    );

    expect(response.status).toBe(400);
    expect(awardsInsertMock).not.toHaveBeenCalled();
  });

  it("refuses two instructions about the spending status in one create", async () => {
    const response = await postFundingAwards(
      jsonRequest({
        projectId: PROJECT_ID,
        title: "Historic ATP award",
        awardedAmount: 500000,
        spendingStatus: "active",
        recordClosedOnImport: { note: "Closed in FY22." },
      })
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "Conflicting spending-status intents" });
    expect(awardsInsertMock).not.toHaveBeenCalled();
  });

  it("leaves an ordinary open award with no closure claim on it at all", async () => {
    await postFundingAwards(
      jsonRequest({ projectId: PROJECT_ID, title: "ATP award", awardedAmount: 1750000 })
    );

    expect(awardsInsertMock).toHaveBeenCalledWith(expect.objectContaining({ spending_status: "not_started", obligated_on: null }));
    for (const column of ["closure_basis", "closed_at", "closed_by", "closure_note"]) {
      expect(insertedAward()).not.toHaveProperty(column);
    }
    expect(closeoutCommandMock).not.toHaveBeenCalled();
  });

  it("dates the obligation milestone on the workspace's calendar day", async () => {
    // 05:00 UTC Jul 1 is 10 p.m. Jun 30 in Los Angeles, the day the planner picked.
    workspaceTimeZone = "America/Los_Angeles";
    workspaceReads = [];
    try {
      const response = await postFundingAwards(
        jsonRequest({ projectId: PROJECT_ID, title: "ATP award", awardedAmount: 1750000, obligationDueAt: "2026-07-01T05:00:00.000Z" })
      );
      expect(response.status).toBe(201);
      expect(milestonesInsertMock).toHaveBeenCalledWith(expect.objectContaining({ target_date: "2026-06-30" }));
      expect(workspaceReads).toEqual(["time_zone, home_country_code", `id=${WORKSPACE_ID}`]);
    } finally {
      workspaceTimeZone = null;
    }
  });
  it("refuses a member who asks to create an award already closed on import (awards.close)", async () => {
    loadProjectAccessMock.mockResolvedValue({
      supabase: null,
      project: { id: PROJECT_ID, workspace_id: WORKSPACE_ID },
      membership: { workspace_id: WORKSPACE_ID, role: "member" },
      error: null,
      allowed: true,
    });
    const response = await postFundingAwards(
      jsonRequest({
        projectId: PROJECT_ID,
        title: "Historic ATP award",
        awardedAmount: 500000,
        recordClosedOnImport: { note: "Closed by the county in FY22." },
      })
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "Only a workspace owner or admin can close out, reconcile, record a closure for, or reopen an award." });
    expect(closeoutCommandMock).not.toHaveBeenCalled();
  });
});
