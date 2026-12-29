import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const createClientMock = vi.fn();
const createServiceRoleClientMock = vi.fn();
const createApiAuditLoggerMock = vi.fn();
const authGetUserMock = vi.fn();
const loadFundingOpportunityAccessMock = vi.fn();
const workspaceRowMock = vi.fn();

const OPPORTUNITY_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const WORKSPACE_ID = "33333333-3333-4333-8333-333333333333";

const fundingOpportunitiesSingleMock = vi.fn();
const fundingOpportunitiesSelectMock = vi.fn(() => ({ single: fundingOpportunitiesSingleMock }));
const fundingOpportunitiesQuery = { filter: vi.fn(), select: fundingOpportunitiesSelectMock };
const fundingOpportunitiesEqMock = vi.fn(() => fundingOpportunitiesQuery);
const fundingOpportunitiesUpdateMock = vi.fn(() => ({ eq: fundingOpportunitiesEqMock }));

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

vi.mock("@/lib/programs/api", () => ({
  loadFundingOpportunityAccess: (...args: unknown[]) => loadFundingOpportunityAccessMock(...args),
}));

import { PATCH as patchFundingOpportunity } from "@/app/api/funding-opportunities/[opportunityId]/route";

function jsonRequest(payload: unknown) {
  return new NextRequest(`http://localhost/api/funding-opportunities/${OPPORTUNITY_ID}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

describe("/api/funding-opportunities/[opportunityId]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fundingOpportunitiesQuery.filter.mockReturnValue(fundingOpportunitiesQuery);

    createApiAuditLoggerMock.mockReturnValue(mockAudit);
    authGetUserMock.mockResolvedValue({
      data: {
        user: { id: "22222222-2222-4222-8222-222222222222" },
      },
    });

    loadFundingOpportunityAccessMock.mockResolvedValue({
      supabase: null,
      opportunity: {
        id: OPPORTUNITY_ID,
        workspace_id: WORKSPACE_ID,
      },
      membership: {
        workspace_id: WORKSPACE_ID,
        role: "member",
      },
      error: null,
      allowed: true,
    });

    fundingOpportunitiesSingleMock.mockResolvedValue({
      data: {
        id: OPPORTUNITY_ID,
        workspace_id: WORKSPACE_ID,
        decision_state: "skip",
        decision_rationale: "Out of cycle.",
      },
      error: null,
    });

    workspaceRowMock.mockResolvedValue({ data: { time_zone: "UTC", home_country_code: "US" }, error: null });
    createClientMock.mockResolvedValue({
      auth: { getUser: authGetUserMock },
      from: vi.fn((table: string) => {
        if (table === "funding_opportunities") {
          return {
            update: fundingOpportunitiesUpdateMock,
          };
        }
        if (table === "workspaces") {
          return { select: () => ({ eq: () => ({ maybeSingle: workspaceRowMock }) }) };
        }
        if (table === "assistant_action_executions") {
          return {
            insert: vi.fn().mockResolvedValue({ error: null }),
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      }),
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

  it("PATCH updates the funding decision fields", async () => {
    const response = await patchFundingOpportunity(
      jsonRequest({
        decisionState: "skip",
        expectedAwardAmount: 325000,
        fitNotes: "Scoring fit is weak.",
        readinessNotes: "Project definition is not mature enough.",
        decisionRationale: "Out of cycle and below threshold for this package.",
      }),
      { params: Promise.resolve({ opportunityId: OPPORTUNITY_ID }) }
    );

    expect(response.status).toBe(200);
    expect(fundingOpportunitiesUpdateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        decision_state: "skip",
        expected_award_amount: 325000,
        fit_notes: "Scoring fit is weak.",
        readiness_notes: "Project definition is not mature enough.",
        decision_rationale: "Out of cycle and below threshold for this package.",
      })
    );
    expect(await response.json()).toMatchObject({
      opportunity: expect.objectContaining({
        id: OPPORTUNITY_ID,
        decision_state: "skip",
      }),
    });
  });

  describe("what the solicitation set", () => {
    const context = { params: Promise.resolve({ opportunityId: OPPORTUNITY_ID }) };

    it("saves the number, format rules and questions deadline and returns them", async () => {
      const response = await patchFundingOpportunity(
        jsonRequest({ solicitationNumber: " RFP-2026-015 ", submissionFormatNote: "  ", questionsDueAt: "2027-03-05T21:30:00.000Z" }),
        context
      );
      expect(response.status).toBe(200);
      const saved = {
        solicitation_number: "RFP-2026-015",
        submission_format_note: null,
        questions_due_at: "2027-03-05T21:30:00.000Z",
      };
      expect(fundingOpportunitiesUpdateMock).toHaveBeenCalledWith(saved);
      expect((await response.json()).opportunity).toMatchObject({ id: OPPORTUNITY_ID, ...saved });
    });

    it("leaves them out of the response when another field is saved", async () => {
      const response = await patchFundingOpportunity(jsonRequest({ title: "New title" }), context);
      expect((await response.json()).opportunity).not.toHaveProperty("questions_due_at");
      expect(fundingOpportunitiesSelectMock).toHaveBeenCalledWith(expect.not.stringContaining("questions_due_at"));
    });

    it.each([
      ["a number over 160 characters", { solicitationNumber: "R".repeat(161) }],
      ["format rules over 4,000 characters", { submissionFormatNote: "f".repeat(4001) }],
      ["a date with no time or zone", { questionsDueAt: "2027-03-05" }],
    ])("refuses %s", async (_name, body) => {
      expect((await patchFundingOpportunity(jsonRequest(body), context)).status).toBe(400);
      expect(fundingOpportunitiesUpdateMock).not.toHaveBeenCalled();
    });

    it("names the missing database update only when one of the three was being saved", async () => {
      const missing = { data: null, error: { message: "column funding_opportunities.questions_due_at does not exist" } };
      fundingOpportunitiesSingleMock.mockResolvedValueOnce(missing);
      const pending = await patchFundingOpportunity(jsonRequest({ questionsDueAt: null }), context);
      expect(pending.status).toBe(503);
      expect((await pending.json()).error).toContain("20260727000015_pursuit_kind_and_solicitation");

      fundingOpportunitiesSingleMock.mockResolvedValueOnce(missing);
      expect((await patchFundingOpportunity(jsonRequest({ title: "New title" }), context)).status).toBe(500);
    });

    it("stays closed to the Planner Agent, which may only record a decision", async () => {
      const request = jsonRequest({ decisionState: "pursue", questionsDueAt: "2027-03-05T21:30:00.000Z" });
      request.headers.set("x-openplan-assistant-execution-source", "planner_agent_quick_link");
      const response = await patchFundingOpportunity(request, context);
      expect(response.status).toBe(400);
      expect(fundingOpportunitiesUpdateMock).not.toHaveBeenCalled();
    });
  });

  it("PATCH reports an update that matched no rows as a refused write, not a broken one", async () => {
    // PostgREST answers `.single()` with PGRST116 when the UPDATE touched
    // nothing. The route already read this opportunity through the caller's own
    // client and passed the write gate, so the refusal came from below the
    // application — the answer names that instead of "Failed to update".
    fundingOpportunitiesSingleMock.mockResolvedValue({
      data: null,
      error: { details: "The result contains 0 rows", code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" },
    });

    const response = await patchFundingOpportunity(jsonRequest({ decisionState: "skip" }), {
      params: Promise.resolve({ opportunityId: OPPORTUNITY_ID }),
    });

    expect(response.status).toBe(500);
    const payload = await response.json();
    expect(payload.error).toBe("The funding opportunity was not saved");
    expect(payload.details).toContain("not be allowed to make this change");
    expect(mockAudit.error).toHaveBeenCalledWith(
      "funding_opportunity_update_matched_no_rows",
      expect.objectContaining({ opportunityId: OPPORTUNITY_ID, workspaceId: WORKSPACE_ID })
    );
    expect(mockAudit.error).not.toHaveBeenCalledWith(
      "funding_opportunity_update_failed",
      expect.anything()
    );
  });

  it("PATCH still answers a generic 500 when the update genuinely fails", async () => {
    fundingOpportunitiesSingleMock.mockResolvedValue({
      data: null,
      error: { code: "57014", message: "canceling statement due to statement timeout" },
    });

    const response = await patchFundingOpportunity(jsonRequest({ decisionState: "skip" }), {
      params: Promise.resolve({ opportunityId: OPPORTUNITY_ID }),
    });

    expect(response.status).toBe(500);
    expect((await response.json()).error).toBe("Failed to update funding opportunity");
    expect(mockAudit.error).toHaveBeenCalledWith(
      "funding_opportunity_update_failed",
      expect.objectContaining({ opportunityId: OPPORTUNITY_ID })
    );
  });

  it("PATCH refuses either date that puts the closing before the opening, against the saved one", async () => {
    loadFundingOpportunityAccessMock.mockResolvedValue({
      opportunity: { id: OPPORTUNITY_ID, workspace_id: WORKSPACE_ID, opens_at: "2027-05-01T15:00:00+00:00", closes_at: "2027-06-01T15:00:00+00:00" },
      membership: { workspace_id: WORKSPACE_ID, role: "member" },
      error: null,
      allowed: true,
    });
    const patch = (body: unknown) =>
      patchFundingOpportunity(jsonRequest(body), { params: Promise.resolve({ opportunityId: OPPORTUNITY_ID }) });

    for (const body of [{ closesAt: "2027-04-01T15:00:00.000Z" }, { opensAt: "2027-07-01T15:00:00.000Z" }]) {
      const response = await patch(body);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "Applications close before they open. Check both dates." });
    }
    expect(fundingOpportunitiesUpdateMock).not.toHaveBeenCalled();

    expect((await patch({ closesAt: "2027-05-15T15:00:00.000Z" })).status).toBe(200);
    expect((await patch({ closesAt: "2027-04-01T15:00:00.000Z", opensAt: null })).status).toBe(200);
  });

  it("PATCH compares a closing with a published opening day on the workspace's clock", async () => {
    loadFundingOpportunityAccessMock.mockResolvedValue({
      opportunity: {
        id: OPPORTUNITY_ID, workspace_id: WORKSPACE_ID, opens_at: "2027-05-01T00:00:00+00:00", closes_at: null,
        cadence_label: "grants.gov posted: verify current timing in the NOFO.",
      },
      membership: { workspace_id: WORKSPACE_ID, role: "member" },
      error: null,
      allowed: true,
    });
    const statusIn = async (zone: string, closesAt: string) => {
      workspaceRowMock.mockResolvedValue({ data: { time_zone: zone, home_country_code: "US" }, error: null });
      return (await patchFundingOpportunity(jsonRequest({ closesAt }), { params: Promise.resolve({ opportunityId: OPPORTUNITY_ID }) })).status;
    };
    // May 1 at 09:00 in Guam, then April 30 at 18:00 in Los Angeles.
    expect(await statusIn("Pacific/Guam", "2027-04-30T23:00:00.000Z")).toBe(200);
    expect(await statusIn("America/Los_Angeles", "2027-05-01T01:00:00.000Z")).toBe(400);
  });

  it("PATCH keeps a typed opening apart from a listing's published day, on a tracked listing only", async () => {
    const save = async (row: Record<string, unknown>, opensAt: string) => {
      loadFundingOpportunityAccessMock.mockResolvedValue({
        opportunity: { id: OPPORTUNITY_ID, workspace_id: WORKSPACE_ID, opens_at: null, closes_at: null, ...row },
        membership: { workspace_id: WORKSPACE_ID, role: "member" },
        error: null,
        allowed: true,
      });
      await patchFundingOpportunity(jsonRequest({ opensAt }), { params: Promise.resolve({ opportunityId: OPPORTUNITY_ID }) });
      return fundingOpportunitiesUpdateMock.mock.lastCall as unknown;
    };
    const listing = { summary: "grants.gov opportunity FTA-2027-001 (posted). Verify it." };
    // January 4 at 4 p.m. in Los Angeles is midnight UTC on the 5th.
    expect(await save(listing, "2027-01-05T00:00:00.000Z")).toEqual([{ opens_at: "2027-01-05T00:00:00.001Z" }]);
    expect(await save(listing, "2027-01-05T00:01:00.000Z")).toEqual([{ opens_at: "2027-01-05T00:01:00.000Z" }]);
    expect(await save({ summary: "Entered by hand" }, "2027-01-05T00:00:00.000Z")).toEqual([{ opens_at: "2027-01-05T00:00:00.000Z" }]);
  });

  it("PATCH still saves other fields on a record whose dates are already out of order", async () => {
    loadFundingOpportunityAccessMock.mockResolvedValue({
      opportunity: { id: OPPORTUNITY_ID, workspace_id: WORKSPACE_ID, opens_at: "2027-05-01T15:00:00+00:00", closes_at: "2027-04-01T15:00:00+00:00" },
      membership: { workspace_id: WORKSPACE_ID, role: "member" },
      error: null,
      allowed: true,
    });
    const response = await patchFundingOpportunity(jsonRequest({ title: "Renamed call" }), {
      params: Promise.resolve({ opportunityId: OPPORTUNITY_ID }),
    });
    expect(response.status).toBe(200);
  });
});
