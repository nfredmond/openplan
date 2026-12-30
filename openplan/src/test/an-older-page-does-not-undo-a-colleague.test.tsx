import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { cloneElement, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CampaignAccessibilityEditor } from "@/components/engagement/campaign-accessibility-editor";
import { EngagementCampaignControls } from "@/components/engagement/engagement-campaign-controls";
import { EngagementSurveyBuilder } from "@/components/engagement/survey-builder";
import { ClientComposer } from "@/components/invoicing/client-composer";
import { EngagementComposer } from "@/components/invoicing/engagement-composer";
import { StaffAndRatesPanel } from "@/components/invoicing/staff-and-rates-panel";
import { TimeEntryRowControls } from "@/components/invoicing/time-entry-row-controls";
import { PlanDetailControls } from "@/components/plans/plan-detail-controls";
import { FundingOpportunityDecisionControls } from "@/components/programs/funding-opportunity-decision-controls";
import { ProgramDetailControls } from "@/components/programs/program-detail-controls";
import { ProjectFundingProfileEditor } from "@/components/projects/project-funding-profile-editor";
import { ProjectIdentityEditor } from "@/components/projects/project-identity-editor";
import { RtpLinkCostEditor } from "@/components/projects/rtp-link-cost-editor";
import { ReportDetailControls } from "@/components/reports/report-detail-controls";
import { RtpCycleDetailsEditor } from "@/components/rtp/rtp-cycle-details-editor";
import { RtpFinancialLedgerEditor } from "@/components/rtp/rtp-financial-ledger-editor";
import { RtpHorizonBandEditor } from "@/components/rtp/rtp-horizon-band-editor";
import { RtpPerformanceMeasureEditor } from "@/components/rtp/rtp-performance-measure-editor";
import { ScenarioEntryRegistry } from "@/components/scenarios/scenario-entry-registry";
import { ScenarioSetControls } from "@/components/scenarios/scenario-set-controls";
import { resolvePortalMapFraming } from "@/lib/engagement/public-portal-data";
import { EMPTY_PLACE_OF_RECORD } from "@/lib/geographies/place-of-record";
import { mayHaveUnsavedWork } from "@/lib/ui/unsaved-work";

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

const QUESTION = {
  id: "question", campaign_id: ID, category_id: null, question_type: "free_text" as const, prompt: "What matters most?", help_text: "Saved help",
  required: false, is_active: true, sort_order: 0, config_json: { maxLength: 200 }, status: "published" as const,
};

const writes: Array<Record<string, unknown>> = [];
beforeEach(() => {
  writes.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "PATCH") {
        writes.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({ question: QUESTION }), { status: 200 });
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
let typedIn: HTMLElement;
let was: string;
const type = (label: string | RegExp, value: string) => {
  typedIn = screen.getByLabelText(label);
  was = (typedIn as HTMLInputElement).value;
  fireEvent.change(typedIn, { target: { value } });
};

const plan = (
  <PlanDetailControls
    plan={{
      id: ID, title: "Active transportation plan", summary: "Saved summary", status: "draft", plan_type: "corridor",
      project_id: ID, geography_label: "Countywide", horizon_year: 2045,
    }}
    projects={[{ id: ID, name: "Main Street" }]}
  />
);
const program = (
  <ProgramDetailControls
    program={{
      id: ID, title: "2027 RTIP", summary: null, status: "draft", program_type: "rtip", cycle_name: "2027", project_id: null, sponsor_agency: null, funding_classification: "formula", owner_label: null, cadence_label: "Biennial",
      fiscal_year_start: 2027, fiscal_year_end: 2032, nomination_due_at: null, adoption_target_at: null,
    }}
    projects={[]} projectsUnreadable={false} plans={[]} reports={[]} engagementCampaigns={[]} linksUnreadable={false} calendar={null}
    selectedLinks={{ plans: [], reports: [], engagementCampaigns: [], relatedProjects: [] }}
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
    rtpCycleId={ID} initialTitle="2050 plan" initialGeographyLabel="Countywide" initialHorizonStartYear={2025} initialHorizonEndYear={2050} initialFinancialBasisYear={null} initialAnnualInflationRate={null}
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

const CLIENT = {
  id: "client", name: "City", clientKind: "public_agency", billingAddress: "1 Main St", contactName: "Ana", contactEmail: "ana@example.test", notes: "Saved notes",
};
const billingClient = <ClientComposer workspaceId={ID} canWrite client={CLIENT} />;
const contract = (
  <EngagementComposer
    workspaceId={ID} canWrite clients={[{ id: "client", name: "City" }]} projects={[{ id: ID, name: "Main Street" }]}
    engagement={{
      id: "contract", clientId: "client", projectId: ID, title: "On-call", referenceCode: "TO-3", engagementKind: "on_call", billingBasis: "lump_sum",
      notToExceedAmount: "250000.00", startDate: "2026-01-01", endDate: "2026-12-31", status: "active", notes: "Signed",
    }}
  />
);
const BANDS = [
  { id: "near", label: "Near term", startYear: 2025, endYear: 2035, escalationTargetYear: 2030, costEstimateBasis: "itemized" as const, sortOrder: 0 },
];
const LINE = { id: "line", horizonBandId: "near", entryKind: "revenue" as const, sourceName: "Sales tax", amount: "5000000.00", amountBasisYear: 2025, notes: "Saved notes" };
const period = <RtpHorizonBandEditor rtpCycleId={ID} bands={BANDS} canWrite />;
const moneyLine = <RtpFinancialLedgerEditor rtpCycleId={ID} bands={BANDS} lines={[LINE]} canWrite />;
// The same two after a colleague's change.
const periodNow = <RtpHorizonBandEditor rtpCycleId={ID} bands={[{ ...BANDS[0], endYear: 2040 }]} canWrite />;
it("lets the period totals and Add a line wrap together in a narrow card", () => {
  render(moneyLine);
  const row = screen.getByRole("button", { name: "Add a line" }).parentElement;
  expect(row).toHaveClass("flex-wrap", "[overflow-wrap:anywhere]");
});

it("shows an empty side of a period as missing and a zero line as zero", () => {
  render(<RtpFinancialLedgerEditor rtpCycleId={ID} bands={BANDS} lines={[{ ...LINE, amount: "0" }]} canWrite />);
  expect(screen.getByText("Revenue as entered").parentElement).toHaveTextContent("$0");
  expect(screen.getByText("Costs as entered").parentElement).toHaveTextContent("Not recorded");
});

it("names the price year to use only when the plan has one", () => {
  const view = render(moneyLine);
  press("Add a line");
  const year = () => screen.getByLabelText(/^Base year of this amount/);
  expect(year()).not.toHaveAttribute("placeholder", "Leave blank to use the plan's base year");
  view.rerender(<RtpFinancialLedgerEditor rtpCycleId={ID} bands={BANDS} lines={[LINE]} canWrite planBasisYear={2025} />);
  expect(year().getAttribute("placeholder")).toContain("2025");
});

it("marks the base year and keeps the line on an invalid year", () => {
  render(moneyLine);
  press("Add a line");
  type("Source or cost name", "Local tax");
  type("Amount (US dollars)", "12.34");
  const year = screen.getByLabelText(/^Base year of this amount/);
  fireEvent.change(year, { target: { value: "1200" } });
  press("Add line");
  expect(year).toHaveFocus();
  expect(year).toHaveAttribute("aria-invalid", "true");
  expect(year).toHaveAccessibleDescription(/1900.*2200/);
  expect(screen.getByDisplayValue("Local tax")).toBeInTheDocument();
});

it("marks a bad amount beside the field and returns focus on add and edit", () => {
  for (const adding of [true, false]) {
    const view = render(moneyLine);
    press(adding ? "Add a line" : "Edit Sales tax");
    if (adding) type("Source or cost name", "Local tax");
    type("Amount (US dollars)", "12abc");
    press(adding ? "Add line" : "Save line");
    const amount = screen.getByLabelText("Amount (US dollars)");
    expect(amount).toHaveFocus();
    expect(amount).toHaveAttribute("aria-invalid", "true");
    expect(amount).toHaveAccessibleDescription(/Give the amount in dollars and cents/);
    expect(amount.parentElement).toContainElement(screen.getByRole("alert"));
    expect(amount).toHaveValue("12abc");
    type("Amount (US dollars)", "12.00");
    expect(amount).not.toHaveAttribute("aria-invalid", "true");
    view.unmount();
  }
});

const moneyLineNow = <RtpFinancialLedgerEditor rtpCycleId={ID} bands={BANDS} lines={[{ ...LINE, amount: 6000000 }]} canWrite />;
const measure = (
  <RtpPerformanceMeasureEditor
    rtpCycleId={ID} canWrite
    measures={[{
      id: "measure", label: "Traffic deaths", unit: "people", baselineValue: "0.0000", baselineYear: 2024,
      targetValue: "0.0000", targetYear: 2050, dataSource: "State records", notes: null, sortOrder: 0,
    }]}
  />
);
const surveyQuestion = (
  <EngagementSurveyBuilder campaignId={ID} categories={[]} canWrite initialQuestions={[QUESTION]} />
);

type Case = [name: string, form: ReactElement, edit: () => void, save: string | RegExp, sent: Record<string, unknown>];

const oneField: Case[] = [
  ["a plan", plan, () => type("Title", "ATP"), /save/i, { title: "ATP", replaces: { title: "Active transportation plan" } }],
  ["a program", program, () => type("Title", "2029 RTIP"), "Save program record", { title: "2029 RTIP", replaces: { title: "2027 RTIP" } }],
  ["a program's lead", program, () => type("Program lead", "Ana Ortiz"), "Save program record", { ownerLabel: "Ana Ortiz", replaces: { ownerLabel: null } }],
  ["a program's emptied frequency", program, () => type("Program frequency", ""), "Save program record", { cadenceLabel: null, replaces: { cadenceLabel: "Biennial" } }],
  ["a program's funding type", program, () => type("Funding type", "mixed"), "Save program record", { fundingClassification: "mixed", replaces: { fundingClassification: "formula" } }],
  ["a scenario set", scenarioSet, () => type("Planning question", "How fast?"), /save/i, { planningQuestion: "How fast?" }],
  ["a scenario", scenarioEntry, () => type("Label", "Existing"), "Save entry", { label: "Existing" }],
  ["a campaign", campaign, () => type("Title", "Open house"), "Save campaign", { title: "Open house" }],
  ["a campaign's contact", accessibility, () => type("Phone", "555-0100"), "Save", { accessibilityContactPhone: "555-0100" }],
  ["a regional plan's details", planDetails, () => { press("Edit plan details"); type("Plan title", "2055 plan"); }, "Save details", { title: "2055 plan", replaces: { title: "2050 plan" } }],
  ["a project", project, () => { press("Edit project"); type(/name/i, "Main St"); }, /^save/i, { name: "Main St" }],
  ["a funding need", fundingNeed, () => type("Funding need", "3,000,000"), "Save funding profile", { fundingNeedAmount: 3000000 }],
  ["a cost in a plan", planCost, () => { press("Edit cost"); type("Cost is in dollars of year", "2027"); }, "Save cost", { linkId: CYCLE, costBasisYear: 2027 }],
  ["a funding decision", decision, () => type("Fit notes", "Strong fit"), "Save decision", { fitNotes: "Strong fit" }],
  ["a report", report, () => type("Title", "Safety report"), "Save details", { title: "Safety report", replaces: { title: "Safety packet" } }],
  ["a time entry", timeEntry, () => { press("Correct"); type("Corrected hours", "3"); }, "Save correction", { workspaceId: ID, hours: 3 }],
  ["a staff record", invoicing, () => { press("Edit"); type("Title for Sam", "Lead"); }, "Save staff record", { workspaceId: ID, title: "Lead" }],
  ["a billing client", billingClient, () => { press("Edit client"); type("Contact name", "Ben"); }, "Save client", { workspaceId: ID, contactName: "Ben" }],
  ["a billing client's emptied notes", billingClient, () => { press("Edit client"); type("Notes", ""); }, "Save client", { workspaceId: ID, notes: null }],
  ["a contract", contract, () => { press("Edit contract"); type("Status", "closed"); }, "Save contract", { workspaceId: ID, status: "closed" }],
  ["a plan period", period, () => { press("Edit"); type("What this period is called", "First ten years"); }, "Save period", { bandId: "near", label: "First ten years" }],
  ["a revenue line", moneyLine, () => { press("Edit Sales tax"); type(/^notes/i, "Checked"); }, "Save line", { assumptionId: "line", notes: "Checked" }],
  ["a performance measure", measure, () => { press("Edit Traffic deaths"); type(/^Data source/, "2025 records"); }, "Save measure", { measureId: "measure", dataSource: "2025 records" }],
  ["a survey question", surveyQuestion, () => { press(/What matters most/); type("Help text", "One line is fine"); }, "Save", { helpText: "One line is fine" }],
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

  // A report takes typing during a save and keeps it as the next change.
  const keepsLaterTyping = ["a report"];
  it.each(oneField.filter(([name]) => !keepsLaterTyping.includes(name)))("takes no typing on %s while it saves, and gives it back when that fails", async (_name, form, edit, save) => {
    let answer: (response: Response) => void = () => undefined;
    const load = fetch;
    vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) =>
      init?.method === "PATCH" ? new Promise<Response>((resolve) => { answer = resolve; }) : load(url, init)));
    render(form);
    edit();
    const typed = (typedIn as HTMLInputElement).value;
    press(save);
    await waitFor(() => expect(typedIn).toBeDisabled());
    answer(new Response(JSON.stringify({ error: "Not saved." }), { status: 500 }));
    await waitFor(() => expect(typedIn).toBeEnabled());
    expect(typedIn).toHaveValue(typedIn.getAttribute("type") === "number" ? Number(typed) : typed);
  });

  // A trailing space or another way to write the same number is not an edit, so it is not sent beside one.
  const sameValue: Case[] = [
    ["a plan", plan, () => { type("Title", "Active transportation plan "); type("Horizon year", "2045.0"); type("Summary", "New"); }, /save/i, { summary: "New", replaces: { summary: "Saved summary" } }],
    ["a regional plan's details", planDetails, () => { press("Edit plan details"); type("Geography label", " Countywide"); type("Map pin latitude", "39.20"); type("Summary", "New"); }, "Save details", { summary: "New", replaces: { summary: "Saved summary" } }],
    ["a program", program, () => { type(/^Fiscal year start/i, "2027.0"); type("Title", "2029 RTIP"); }, "Save program record", { title: "2029 RTIP", replaces: { title: "2027 RTIP" } }],
    ["a project", project, () => { press("Edit project"); type("Summary", "Saved summary "); type(/name/i, "Main St"); }, /^save/i, { name: "Main St" }],
    ["a cost in a plan", planCost, () => { press("Edit cost"); type("Programmed cost in this plan", "40,000,000"); type("Cost is in dollars of year", "2027"); }, "Save cost", { linkId: CYCLE, costBasisYear: 2027 }],
    ["a funding decision", decision, () => { type("Likely award amount", "250,000.00"); type("Fit notes", "Strong fit"); }, "Save decision", { fitNotes: "Strong fit" }],
    ["a scenario", scenarioEntry, () => { type("Sort order", "00"); type("Label", "Existing"); }, "Save entry", { label: "Existing" }],
  ];
  it.each([
    ["plan", plan, "Summary"], ["campaign", campaign, "Summary"], ["funding", fundingNeed, "Notes"],
  ] as const)("warns about unsaved %s text until it is undone", async (_, form, label) => {
    render(form);
    const field = screen.getByLabelText(label) as HTMLTextAreaElement;
    const original = field.value;
    const canLeave = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    expect(canLeave()).toBe(true);
    fireEvent.change(field, { target: { value: "Unfinished" } });
    expect(canLeave()).toBe(false);
    fireEvent.change(field, { target: { value: original } });
    await waitFor(() => expect(canLeave()).toBe(true));
  });

  // A question asked with nothing to lose teaches people to dismiss it.
  it.each(oneField)("counts typing in %s as unsaved only until it is undone or saved", async (_name, form, edit, save) => {
    render(form);
    expect(mayHaveUnsavedWork()).toBe(false);
    edit();
    expect(mayHaveUnsavedWork()).toBe(true);
    const typed = (typedIn as HTMLInputElement).value;
    fireEvent.change(typedIn, { target: { value: was } });
    expect(mayHaveUnsavedWork()).toBe(false);
    fireEvent.change(typedIn, { target: { value: typed } });
    press(save);
    await waitFor(() => expect(writes).toHaveLength(1));
    await waitFor(() => expect(mayHaveUnsavedWork()).toBe(false));
  });

  it("saves another field of a contract whose stored dates are reversed, and still checks a changed date", async () => {
    render(
      <EngagementComposer
        workspaceId={ID} canWrite clients={[{ id: "client", name: "City" }]} projects={[]}
        engagement={{
          id: "contract", clientId: "client", projectId: null, title: "On-call", referenceCode: null, engagementKind: "on_call", billingBasis: null,
          notToExceedAmount: null, startDate: "2026-12-31", endDate: "2026-01-01", status: "active", notes: null,
        }}
      />
    );
    press("Edit contract");
    expect(screen.getByLabelText("End date")).toHaveAccessibleDescription(/before the start date/);
    type("End date", "2026-02-01");
    press("Save contract");
    expect(writes).toHaveLength(0);
    type("End date", "2026-01-01");
    type("Notes", "Closed out");
    press("Save contract");
    await waitFor(() => expect(writes).toEqual([{ workspaceId: ID, notes: "Closed out" }]));
  });

  it("explains a reversed contract beside the end date", () => {
    render(contract);
    press("Edit contract");
    type("End date", "2025-12-30");
    press("Save contract");
    expect(screen.getByLabelText("End date")).toHaveAccessibleDescription(/before the start date/);
    expect(writes).toHaveLength(0);
  });

  it.each(sameValue)("does not send an unchanged value retyped on %s", async (_name, form, edit, save, sent) => {
    render(form);
    edit();
    press(save);
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toEqual(sent);
  });

  it("keeps an unsaved funding note when the page reloads with a colleague's amount", async () => {
    const { rerender } = render(fundingNeed);
    type("Funding need", "3000000");
    type("Notes", "My note");
    rerender(<ProjectFundingProfileEditor projectId={ID} initialFundingNeedAmount={2600000} initialLocalMatchNeedAmount={700000} initialNotes="Their notes" />);
    expect(screen.getByLabelText("Funding need")).toHaveValue("3000000");
    expect(screen.getByLabelText("Notes")).toHaveValue("My note");
    // Nothing was typed here, so it shows what the page brought and is not sent.
    expect(screen.getByLabelText("Local match need")).toHaveValue("700000");
    press("Save funding profile");
    await waitFor(() => expect(writes).toEqual([{ fundingNeedAmount: 3000000, notes: "My note" }]));
  });

  // Fields one check reads together are sent together, so a pair cannot be half stale.
  const pairs: Case[] = [
    ["a plan's horizon", planDetails, () => { press("Edit plan details"); type("Horizon end year", "2055"); }, "Save details", { horizonStartYear: 2025, horizonEndYear: 2055, replaces: { horizonStartYear: 2025, horizonEndYear: 2050 } }],
    ["a scenario's evidence", scenarioEntry, () => type(/evidence|run/i, `model:${MODEL_RUN}`), "Save entry", { attachedRunId: null, attachedModelRunId: MODEL_RUN, replaceAttachment: { kind: "analysis", id: RUN } }],
  ];
  it.each(pairs)("keeps %s together", async (_name, form, edit, save, sent) => {
    render(form);
    edit();
    press(save);
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toEqual(sent);
  });

  it("retains the observed evidence when a launch refreshes the page during an edit", async () => {
    const { rerender } = render(scenarioEntry);
    type("Attached run", "");
    const newer = { ...scenarioEntry.props.entries[0], attached_run_id: ID, attachedRun: { id: ID, title: "Newer launch" } };
    rerender(cloneElement(scenarioEntry, { entries: [newer] }));
    press("Save entry");
    await waitFor(() => expect(writes).toEqual([{
      attachedRunId: null, attachedModelRunId: null, replaceAttachment: { kind: "analysis", id: RUN },
    }]));
  });

  it.each(["entry", "other"])("labels an older model option by its actual launch from %s", origin => {
    const entry = {
      ...scenarioEntry.props.entries[0], attached_run_id: null, attachedRun: null, attached_model_run_id: MODEL_RUN,
      attachedModelRun: { id: MODEL_RUN, run_title: "Older model", engine_key: "aequilibrae", status: "succeeded", scenario_entry_id: origin },
    };
    render(cloneElement(scenarioEntry, { entries: [entry], modelRunOptions: [] }));
    const option = screen.getByRole("option", { name: /Older model/ });
    expect(option.textContent?.includes("launched from this entry")).toBe(origin === "entry");
    type("Attached run", "");
    press("Save entry");
    expect(writes[0]).toEqual({ attachedRunId: null, attachedModelRunId: null, replaceAttachment: { kind: "model", id: MODEL_RUN } });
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
    ["a funding decision", decision, "Save decision"], ["a report", report, "Save details"],
  ] as Array<[string, ReactElement, string | RegExp]>)("says so and sends nothing when nothing changed on %s", async (_name, form, save) => {
    render(form);
    press(save);
    expect(await screen.findByText("No changes to save.")).toBeInTheDocument();
    expect(writes).toEqual([]);
  });

  it.each([
    ["a billing client", billingClient, "Edit client", "Save client"], ["a contract", contract, "Edit contract", "Save contract"],
    ["a plan period", period, "Edit", "Save period"], ["a revenue line", moneyLine, "Edit Sales tax", "Save line"],
    ["a performance measure", measure, "Edit Traffic deaths", "Save measure"],
  ])("closes the form and sends nothing when nothing changed on %s", async (_name, form, open, save) => {
    render(form);
    press(open);
    press(save);
    await waitFor(() => expect(screen.queryByRole("button", { name: save })).toBeNull());
    expect(writes).toEqual([]);
  });

  it("says so when nothing changed on a survey question", () => {
    render(surveyQuestion);
    press(/What matters most/);
    press("Save");
    expect(screen.getByText("No changes to save.")).toBeInTheDocument();
    expect(writes).toEqual([]);
  });

  // A settings form is filled when its page opens and stays on screen, so a
  // refresh after a save used to leave it showing what a colleague had replaced.
  const renamed = (form: ReactElement<Record<string, object>>, record: string) =>
    cloneElement(form, { [record]: { ...form.props[record], title: "Renamed by a colleague" } });
  const settings: Array<[string, ReactElement<Record<string, object>>, string, string | RegExp, string]> = [
    ["a plan", plan, "plan", /save/i, "Active transportation plan"],
    ["a program", program, "program", "Save program record", "2027 RTIP"],
    ["a report", report, "report", "Save details", "Safety packet"],
  ];
  it.each(settings)("shows a colleague's new title on %s and keeps the words typed here", async (_name, form, record, save) => {
    const { rerender } = render(form);
    type("Summary", "My words");
    rerender(renamed(form, record));
    expect(screen.getByLabelText("Title")).toHaveValue("Renamed by a colleague");
    expect(screen.getByLabelText("Summary")).toHaveValue("My words");
    press(save);
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toMatchObject({ summary: "My words" });
    expect(writes[0]).not.toHaveProperty("title");
    expect(await screen.findByText("Saved.")).toBeInTheDocument();

    // The new title is now the starting point for the next edit.
    type("Title", "Agreed title");
    press(save);
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]).toEqual({ title: "Agreed title", replaces: { title: "Renamed by a colleague" } });
  });

  it.each(settings)("never replaces a title typed on %s", async (_name, form, record, save, opened) => {
    const { rerender } = render(form);
    type("Title", "My title");
    rerender(renamed(form, record));
    expect(screen.getByLabelText("Title")).toHaveValue("My title");
    press(save);
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toMatchObject({ title: "My title" });
    // The save still names the title this form opened on, so the route can refuse it.
    expect(writes[0].replaces).toEqual({ title: opened });
  });

  it.each([
    ...settings.map(([name, form, , save]) => [name, form, () => type("Title", "My title"), save] as const),
    ["a regional plan's details", planDetails, () => { press("Edit plan details"); type("Plan title", "My title"); }, "Save details"] as const,
  ])("explains a lost connection or a web page answer on %s in plain words", async (_name, form, edit, save) => {
    const load = fetch;
    let answer = async (): Promise<Response> => { throw new TypeError("Failed to fetch"); };
    vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => init?.method === "PATCH" ? answer() : load(url, init)));
    render(form);
    edit();
    press(save);
    expect(await screen.findByRole("alert")).toHaveTextContent(/^OpenPlan did not receive a response while trying to save the /);
    answer = async () => new Response("<html>oops</html>", { status: 502 });
    press(save);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/not saved\. Try again\.$/));
    expect(typedIn).toHaveValue("My title");
  });

  it.each(settings)("keeps the draft on %s and gives the reason when the save changed nothing", async (_name, form, _record, save) => {
    const load = fetch;
    vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => init?.method === "PATCH"
      ? Promise.resolve(new Response(JSON.stringify({ error: "The record was not saved", details: "Nothing was saved. The record may have been removed." }), { status: 500 }))
      : load(url, init)));
    render(form);
    type("Title", "My title");
    press(save);
    expect(await screen.findByRole("alert")).toHaveTextContent("The record may have been removed.");
    expect(screen.getByLabelText("Title")).toHaveValue("My title");
    expect(screen.queryByText("Saved.")).toBeNull();
    expect(mayHaveUnsavedWork()).toBe(true);
  });

  it("opens a billing client as the page now shows it", async () => {
    const { rerender } = render(billingClient);
    // A colleague renamed it, and the page has since reloaded.
    rerender(<ClientComposer workspaceId={ID} canWrite client={{ ...CLIENT, name: "City of Fairview" }} />);
    press("Edit client");
    expect(screen.getByLabelText("Client name")).toHaveValue("City of Fairview");
    type("Contact name", "Ben");
    press("Save client");
    await waitFor(() => expect(writes).toEqual([{ workspaceId: ID, contactName: "Ben" }]));
  });

  it.each([
    ["a plan period", period, periodNow, "Edit", () => type("What this period is called", "First years"), "Save period", { bandId: "near", label: "First years" }],
    ["a revenue line", moneyLine, moneyLineNow, "Edit Sales tax", () => type(/^notes/i, "Checked"), "Save line", { assumptionId: "line", notes: "Checked" }],
  ] as Array<[string, ReactElement, ReactElement, string, () => void, string, Record<string, unknown>]>)(
    "keeps a colleague's change to %s that arrived while its form was open",
    async (_name, form, now, open, edit, save, sent) => {
      const { rerender } = render(form);
      press(open);
      rerender(now);
      edit();
      press(save);
      await waitFor(() => expect(writes).toEqual([sent]));
    }
  );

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

it.each([
 [contract,"Edit contract","Contract title","Save contract","Edit contract"],
 [timeEntry,"Correct","Corrected date","Save correction","Correct"],
 [invoicing,"Edit","Name for Sam","Save staff record","Edit"],
 [invoicing,"Reprice","Name for 2026 rates","Save rate table","Reprice"]
] as const)("returns focus after an invoice edit %#", async (view,trigger,field,save,back)=>{
 render(view);
 press(trigger);
 expect(screen.getByLabelText(field)).toHaveFocus();
 if(trigger==="Correct") type("Corrected hours","3");
 else if(trigger==="Edit contract")type("Status","closed");
 else type(field,"New name");
 press(save);
 expect(await screen.findByText("Saved.")).toBeTruthy();
 expect(screen.getByRole("button",{name:back})).toHaveFocus();
});
it.each([["Add staff","Name"],["Add rate table","Table name"]])("focuses %s", (trigger,placeholder)=>{
 render(invoicing);
 press(trigger);
 expect(screen.getByPlaceholderText(placeholder)).toHaveFocus();
 press("Cancel");
 expect(screen.getByRole("button",{name:trigger})).toHaveFocus();
});
