import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CampaignAccessibilityEditor } from "@/components/engagement/campaign-accessibility-editor";
import { EngagementCampaignControls } from "@/components/engagement/engagement-campaign-controls";
import { StaffAndRatesPanel } from "@/components/invoicing/staff-and-rates-panel";
import { TimeEntryRowControls } from "@/components/invoicing/time-entry-row-controls";
import { PlanDetailControls } from "@/components/plans/plan-detail-controls";
import { FundingOpportunityDecisionControls } from "@/components/programs/funding-opportunity-decision-controls";
import { ProjectFundingProfileEditor } from "@/components/projects/project-funding-profile-editor";
import { ProjectIdentityEditor } from "@/components/projects/project-identity-editor";
import { RtpLinkCostEditor } from "@/components/projects/rtp-link-cost-editor";
import { ReportDetailControls } from "@/components/reports/report-detail-controls";
import { RtpCycleDetailsEditor } from "@/components/rtp/rtp-cycle-details-editor";
import { ScenarioEntryRegistry } from "@/components/scenarios/scenario-entry-registry";
import { ScenarioSetControls } from "@/components/scenarios/scenario-set-controls";
import { resolvePortalMapFraming } from "@/lib/engagement/public-portal-data";
import { EMPTY_PLACE_OF_RECORD } from "@/lib/geographies/place-of-record";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }) }));

/**
 * Each form was opened before a colleague changed the same record. Saving one
 * field used to send every field back as this page first read it, which put the
 * colleague's edit back. The save names only what this planner changed.
 */

const ID = "11111111-1111-4111-8111-111111111111";
const CYCLE = "22222222-2222-4222-8222-222222222222";
const CHAPTER = "33333333-3333-4333-8333-333333333333";
const RUN = "44444444-4444-4444-8444-444444444444";
const MODEL_RUN = "55555555-5555-4555-8555-555555555555";

const writes: Array<Record<string, unknown>> = [];
beforeEach(() => {
  writes.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "PATCH") {
        writes.push(JSON.parse(String(init.body)));
        return new Response("{}", { status: 200 });
      }
      return new Response(
        JSON.stringify({
          mapFraming: resolvePortalMapFraming({}),
          submissionGeofence: { enabled: false, canEnable: false, areaState: "unset", areaLabel: null },
          rtpTargets: { cycles: [{ id: CYCLE, title: "2050 plan", status: "draft", chapters: [{ id: CHAPTER, title: "Policy" }] }] },
          linkedProjectIds: [ID],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    })
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

const plan = (
  <PlanDetailControls
    plan={{
      id: ID, title: "Active transportation plan", summary: "Saved summary", status: "draft", plan_type: "corridor",
      project_id: ID, geography_label: "Countywide", horizon_year: 2045,
    }}
    projects={[{ id: ID, name: "Main Street" }]}
  />
);
const scenarioSet = (
  <ScenarioSetControls scenarioSetId={ID} title="Growth options" summary="Saved summary" planningQuestion="Where to grow?" status="draft" />
);
const scenarioEntry = (
  <ScenarioEntryRegistry
    calendar={null} scenarioSetId={ID} scenarioSetTitle="Growth options" planningQuestion={null} projectId={ID}
    entries={[{
      id: "entry", entry_type: "baseline", label: "Today", summary: "Saved summary", assumptions_json: { growth: 1 },
      attached_run_id: RUN, attached_model_run_id: null, status: "draft", sort_order: 0, updated_at: "2026-03-01T10:00:00Z",
      attachedRun: { id: RUN, title: "Studio run" },
    }]}
    runs={[{ id: RUN, title: "Studio run", created_at: "2026-03-01T10:00:00Z" }]}
    models={[]}
    modelRunOptions={[{ id: MODEL_RUN, title: "Worker run", engineKey: "aequilibrae", status: "succeeded", scenarioEntryId: null }]}
    baselineEntryId="entry" linkedReports={[]} canWrite
  />
);
const campaign = (
  <EngagementCampaignControls
    campaign={{
      id: ID, title: "Listening campaign", summary: "Saved summary", status: "active", engagement_type: "comment_collection",
      project_id: ID, rtp_cycle_id: CYCLE, rtp_cycle_chapter_id: CHAPTER,
      participation_starts_at: "2026-10-01T15:00:37+00:00", participation_ends_at: null,
    }}
    projects={[{ id: ID, name: "Main Street" }]}
  />
);
const accessibility = (
  <CampaignAccessibilityEditor
    campaignId={ID} portalIsLive={false}
    initial={{ contactLabel: "ADA Coordinator", contactEmail: "ada@example.test", contactPhone: null, alternateFormats: null }}
  />
);
const planDetails = (
  <RtpCycleDetailsEditor
    rtpCycleId={ID} initialTitle="2050 plan" initialGeographyLabel="Countywide" initialHorizonStartYear={2025} initialHorizonEndYear={2050}
    initialAdoptionTargetDate="2026-10-01" initialPublicReviewOpenAt="2026-05-01T15:00:37+00:00" initialPublicReviewCloseAt={null}
    initialSummary="Saved summary" initialAnchorLatitude={39.2} initialAnchorLongitude={-121} calendar={null}
  />
);
const project = (
  <ProjectIdentityEditor
    project={{
      id: ID, name: "Main Street", summary: "Saved summary", status: "active", planType: "corridor_plan", deliveryPhase: "scoping",
      place: EMPTY_PLACE_OF_RECORD,
    }}
    canWrite
  />
);
const fundingNeed = (
  <ProjectFundingProfileEditor projectId={ID} initialFundingNeedAmount={2500000} initialLocalMatchNeedAmount={500000} initialNotes="Saved notes" />
);
const planCost = (
  <RtpLinkCostEditor
    projectId={ID} linkId={CYCLE} bands={[{ id: CHAPTER, label: "Near term", startYear: 2025, endYear: 2035 }]}
    initialEstimatedCost={40000000} initialCostBasisYear={2026} initialHorizonBandId={CHAPTER} canWrite
  />
);
const decision = (
  <FundingOpportunityDecisionControls
    opportunityId={ID} initialDecisionState="pursue" initialExpectedAwardAmount={250000} initialFitNotes="Saved fit"
    initialReadinessNotes="Saved readiness" initialDecisionRationale="Saved rationale"
  />
);
const report = (
  <ReportDetailControls report={{ id: ID, title: "Safety packet", summary: "Saved summary", status: "draft", hasGeneratedArtifact: false }} />
);
const timeEntry = (
  <TimeEntryRowControls workspaceId={ID} timeEntryId="time" entryDate="2026-08-01" hours={2} billable billed={false} canWrite />
);
const invoicing = (
  <StaffAndRatesPanel
    workspaceId={ID} canWrite engagements={[]}
    staff={[{ id: "staff", name: "Sam", title: "Planner", defaultLaborCategory: "Planner II", active: true, userId: null }]}
    rateTables={[{
      id: "table", name: "2026 rates", engagementId: null, engagementTitle: null, effectiveDate: "2026-01-01",
      entries: [{ laborCategory: "Planner II", hourlyRate: 120 }],
    }]}
  />
);

type Case = [name: string, form: ReactElement, edit: () => void, save: string | RegExp, sent: Record<string, unknown>];

const oneField: Case[] = [
  ["a plan", plan, () => type("Title", "ATP"), /save/i, { title: "ATP" }],
  ["a scenario set", scenarioSet, () => type("Planning question", "How fast?"), /save/i, { planningQuestion: "How fast?" }],
  ["a scenario", scenarioEntry, () => type("Label", "Existing"), "Save entry", { label: "Existing" }],
  ["a campaign", campaign, () => type("Title", "Open house"), "Save campaign", { title: "Open house" }],
  ["a campaign's contact", accessibility, () => type("Phone", "555-0100"), "Save", { accessibilityContactPhone: "555-0100" }],
  ["a regional plan's details", planDetails, () => { press("Edit plan details"); type("Plan title", "2055 plan"); }, "Save details", { title: "2055 plan" }],
  ["a project", project, () => { press("Edit project"); type(/name/i, "Main St"); }, /^save/i, { name: "Main St" }],
  ["a funding need", fundingNeed, () => type("Funding need", "3,000,000"), "Save funding profile", { fundingNeedAmount: 3000000 }],
  ["a cost in a plan", planCost, () => { press("Edit cost"); type("Cost is in dollars of year", "2027"); }, "Save cost", { linkId: CYCLE, costBasisYear: 2027 }],
  ["a funding decision", decision, () => type("Fit notes", "Strong fit"), "Save decision", { fitNotes: "Strong fit" }],
  ["a report", report, () => type("Title", "Safety report"), "Save metadata", { title: "Safety report" }],
  ["a time entry", timeEntry, () => { press("Correct"); type("Corrected hours", "3"); }, "Save correction", { workspaceId: ID, hours: 3 }],
  ["a staff record", invoicing, () => { press("Edit"); type("Title for Sam", "Lead"); }, "Save staff record", { workspaceId: ID, title: "Lead" }],
  ["a rate table's name", invoicing, () => { press("Reprice"); type("Name for 2026 rates", "Rates"); }, "Save rate table", { workspaceId: ID, name: "Rates" }],
];

describe("a save from an older page names only what was changed", () => {
  it.each(oneField)("%s", async (_name, form, edit, save, sent) => {
    render(form);
    edit();
    press(save);
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toEqual(sent);
  });

  // Fields one check reads together are sent together, so a pair cannot be half stale.
  const pairs: Case[] = [
    ["a plan's horizon", planDetails, () => { press("Edit plan details"); type("Horizon end year", "2055"); }, "Save details", { horizonStartYear: 2025, horizonEndYear: 2055 }],
    ["a scenario's evidence", scenarioEntry, () => type(/evidence|run/i, `model:${MODEL_RUN}`), "Save entry", { attachedRunId: null, attachedModelRunId: MODEL_RUN }],
  ];
  it.each(pairs)("keeps %s together", async (_name, form, edit, save, sent) => {
    render(form);
    edit();
    press(save);
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toEqual(sent);
  });

  it("keeps a campaign's plan and chapter together", async () => {
    render(campaign);
    fireEvent.change(await screen.findByLabelText(/chapter/i), { target: { value: "" } });
    press("Save campaign");
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toEqual({ rtpCycleId: CYCLE, rtpCycleChapterId: null });
  });

  it.each([
    ["a plan", plan, /save/i], ["a scenario set", scenarioSet, /save/i], ["a scenario", scenarioEntry, "Save entry"],
    ["a campaign", campaign, "Save campaign"], ["a funding need", fundingNeed, "Save funding profile"],
    ["a funding decision", decision, "Save decision"], ["a report", report, "Save metadata"],
  ] as Array<[string, ReactElement, string | RegExp]>)("says so and sends nothing when nothing changed on %s", async (_name, form, save) => {
    render(form);
    press(save);
    expect(await screen.findByText("No changes to save.")).toBeInTheDocument();
    expect(writes).toEqual([]);
  });

  it("sends a value typed back to what the page first showed, once another was saved", async () => {
    render(fundingNeed);
    type("Funding need", "3000000");
    press("Save funding profile");
    await waitFor(() => expect(writes).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save funding profile" })).toBeEnabled());
    type("Funding need", "2500000");
    press("Save funding profile");
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]).toEqual({ fundingNeedAmount: 2500000 });
  });

  it("opens a correction on the entry as the register now shows it", async () => {
    const { rerender } = render(timeEntry);
    // A colleague made it five hours, and the register has since reloaded.
    rerender(<TimeEntryRowControls workspaceId={ID} timeEntryId="time" entryDate="2026-08-01" hours={5} billable billed={false} canWrite />);
    press("Correct");
    expect(screen.getByLabelText("Corrected hours")).toHaveValue(5);
    type("Corrected hours", "2");
    press("Save correction");
    await waitFor(() => expect(writes).toEqual([{ workspaceId: ID, hours: 2 }]));
  });
});
