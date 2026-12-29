import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ProgramReadinessCard } from "@/app/(app)/programs/[programId]/_components/program-overview-cards";
import { buildProgramReadiness, buildProgramWorkflowSummary, formatFiscalWindow, summarizePursuedDollars } from "@/lib/programs/catalog";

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

  it("names a single fiscal year once", () => {
    expect(formatFiscalWindow(2027, 2027)).toBe("FY 2027");
    expect(formatFiscalWindow(2027, 2030)).toBe("FY 2027-30");
    expect(formatFiscalWindow(2027, null)).toBe("FY 2027+");
    expect(formatFiscalWindow(null, null)).toBe("No fiscal window");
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

describe("the program readiness card", () => {
  it("lists each missing item once", () => {
    const readiness = buildProgramReadiness({
      cycleName: "2027 to 2030",
      hasProject: true,
      planCount: 0,
      reportCount: 0,
      engagementCampaignCount: 0,
      sponsorAgency: "Example agency",
      fiscalYearStart: 2027,
      fiscalYearEnd: 2030,
      nominationDueAt: "2027-02-12",
      adoptionTargetAt: null,
    });
    const workflow = buildProgramWorkflowSummary({
      programStatus: "assembling",
      readiness,
      planCount: 0,
      reportCount: 0,
      generatedReportCount: 0,
      engagementCampaignCount: 0,
      approvedEngagementItemCount: 0,
      pendingEngagementItemCount: 0,
    });
    const html = renderToStaticMarkup(createElement(ProgramReadinessCard, { readiness, workflow, basisUnreadable: false }));

    expect(readiness.nextSteps).toHaveLength(3);
    for (const step of readiness.nextSteps) expect(html.split(step)).toHaveLength(2);
    expect(html).toContain("3 of 8 items still missing.");
  });
});

// The programs list and a cycle's page both total through this, so one call set gives one figure.
describe("likely dollars across pursued calls", () => {
  const call = (amount: number | null, change: Partial<Parameters<typeof summarizePursuedDollars>[0][number]> = {}) => ({
    id: "call", decision_state: "pursue", opportunity_status: "open", expected_award_amount: amount, has_source_backed_issuance: false, ...change,
  });

  it("leaves out a pursued call that already has an award notice on file", () => {
    expect(summarizePursuedDollars([call(200000), call(300000, { has_source_backed_issuance: true })], [])).toEqual({
      amount: 200000, note: "For pursued calls with no award yet.",
    });
    // A harmless difference stays counted: no notice, whatever the status says about opening.
    expect(summarizePursuedDollars([call(200000), call(300000, { opportunity_status: "upcoming" })], []).amount).toBe(500000);
  });

  it("leaves out a pursued call that a recorded award names", () => {
    const calls = [call(200000), call(null, { id: "awarded" })];
    expect(summarizePursuedDollars(calls, [{ funding_opportunity_id: "awarded" }])).toEqual({
      amount: 200000, note: "For pursued calls with no award yet.",
    });
    expect(summarizePursuedDollars(calls, [{ funding_opportunity_id: "another" }]).note).toBe(
      "1 of 2 pursued calls with no award yet have an amount."
    );
  });

  it("does not count a call with only a notice as a pursued call missing its amount", () => {
    expect(summarizePursuedDollars([call(null, { has_source_backed_issuance: true })], [])).toEqual({
      amount: 0, note: "No pursued calls without an award.",
    });
  });
});
