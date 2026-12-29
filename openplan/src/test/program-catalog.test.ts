import { describe, expect, it } from "vitest";
import { buildProgramReadiness, buildProgramWorkflowSummary, summarizePursuedDollars } from "@/lib/programs/catalog";

describe("program readiness helpers", () => {
  it("marks a package ready when metadata and linked evidence are present", () => {
    expect(
      buildProgramReadiness({
        cycleName: "2027 RTIP",
        hasProject: true,
        planCount: 2,
        reportCount: 1,
        engagementCampaignCount: 1,
        sponsorAgency: "Nevada County Transportation Commission",
        fiscalYearStart: 2027,
        fiscalYearEnd: 2030,
        nominationDueAt: "2026-06-01T17:00:00.000Z",
        adoptionTargetAt: "2026-09-01T17:00:00.000Z",
      })
    ).toMatchObject({
      ready: true,
      status: "ready",
      label: "Package basis ready",
      readyCheckCount: 8,
      missingCheckCount: 0,
    });
  });

  it("surfaces the first missing programming gap without inventing a score", () => {
    expect(
      buildProgramReadiness({
        cycleName: "",
        hasProject: false,
        planCount: 0,
        reportCount: 0,
        engagementCampaignCount: 0,
        sponsorAgency: null,
        fiscalYearStart: null,
        fiscalYearEnd: null,
        nominationDueAt: null,
        adoptionTargetAt: null,
      })
    ).toMatchObject({
      ready: false,
      status: "incomplete",
      label: "Needs setup",
      reason: "Name the programming cycle or package lane.",
      missingCheckCount: 8,
    });
  });

  it("builds workflow cues for a submitted package", () => {
    const readiness = buildProgramReadiness({
      cycleName: "2027 RTIP",
      hasProject: true,
      planCount: 2,
      reportCount: 1,
      engagementCampaignCount: 1,
      sponsorAgency: "Nevada County Transportation Commission",
      fiscalYearStart: 2027,
      fiscalYearEnd: 2030,
      nominationDueAt: "2026-06-01T17:00:00.000Z",
      adoptionTargetAt: "2026-09-01T17:00:00.000Z",
    });

    expect(
      buildProgramWorkflowSummary({
        programStatus: "submitted",
        readiness,
        planCount: 2,
        reportCount: 1,
        generatedReportCount: 1,
        engagementCampaignCount: 1,
        approvedEngagementItemCount: 3,
        pendingEngagementItemCount: 1,
      })
    ).toMatchObject({
      label: "Awaiting programming action",
      packageLabel: "Submission logged",
      packageTone: "info",
    });
  });
});

// The programs list and a cycle's page both total through this, so one call set gives one figure.
describe("likely dollars across pursued calls", () => {
  const call = (amount: number | null, change: Partial<Parameters<typeof summarizePursuedDollars>[0][number]> = {}) => ({
    decision_state: "pursue", opportunity_status: "open", expected_award_amount: amount, has_source_backed_issuance: false, ...change,
  });

  it("leaves out a pursued call that already has an award notice on file", () => {
    expect(summarizePursuedDollars([call(200000), call(300000, { has_source_backed_issuance: true })])).toEqual({
      amount: 200000, note: "For calls you are pursuing.",
    });
    // A harmless difference stays counted: no notice, whatever the status says about opening.
    expect(summarizePursuedDollars([call(200000), call(300000, { opportunity_status: "upcoming" })]).amount).toBe(500000);
  });

  it("does not count a call with only a notice as a pursued call missing its amount", () => {
    expect(summarizePursuedDollars([call(null, { has_source_backed_issuance: true })])).toEqual({
      amount: 0, note: "No calls are being pursued.",
    });
  });
});
