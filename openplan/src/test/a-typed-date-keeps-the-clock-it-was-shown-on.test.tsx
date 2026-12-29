import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EngagementCampaignControls } from "@/components/engagement/engagement-campaign-controls";
import { FundingOpportunityDetailsEditor } from "@/components/grants/funding-opportunity-details-editor";
import { ProgramDetailControls } from "@/components/programs/program-detail-controls";
import { AwardDetailsEditor } from "@/components/projects/award-details-editor";
import { RecordEditControl } from "@/components/projects/record-edit-control";
import { resolvePortalMapFraming } from "@/lib/engagement/public-portal-data";
import type { WorkspaceCalendar } from "@/lib/time/workspace-calendar";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

/**
 * Someone changes the workspace time zone while a form is open, and the page
 * reloads its data under it. The times in the form were shown on the old
 * clock, so a time typed there is read on that clock too.
 */

const ID = "11111111-1111-4111-8111-111111111111";
const STORED = "2027-03-01T17:00:00+00:00";

const forms: Array<[string, (calendar: WorkspaceCalendar) => ReactElement, string | null, RegExp, string, string]> = [
  ["a program", (calendar) => (
    <ProgramDetailControls
      program={{
        id: ID, title: "2027 RTIP", summary: null, status: "draft", program_type: "rtip", cycle_name: "2027", project_id: null, sponsor_agency: null, funding_classification: null, owner_label: null, cadence_label: null,
        fiscal_year_start: 2027, fiscal_year_end: 2032, nomination_due_at: STORED, adoption_target_at: null,
      }}
      projects={[]} projectsUnreadable={false} plans={[]} reports={[]} engagementCampaigns={[]} linksUnreadable={false} calendar={calendar}
      selectedLinks={{ plans: [], reports: [], engagementCampaigns: [], relatedProjects: [] }}
    />
  ), null, /^Nomination due/, "Save program record", "nominationDueAt"],
  ["a campaign", (calendar) => (
    <EngagementCampaignControls
      campaign={{
        id: ID, title: "Listening", summary: null, status: "active", engagement_type: "comment_collection", project_id: null,
        rtp_cycle_id: null, rtp_cycle_chapter_id: null, participation_starts_at: null, participation_ends_at: STORED,
      }}
      projects={[]} calendar={calendar}
    />
  ), null, /^Participation closes/, "Save campaign", "participationEndsAt"],
  ["an award", (calendar) => (
    <AwardDetailsEditor
      award={{
        id: ID, title: "Ridge", awarded_amount: 1, match_amount: 0, match_posture: "partial", obligation_due_at: STORED,
        spending_status: "active", risk_flag: "none", notes: null,
      }}
      calendar={calendar}
    />
  ), "Edit award", /^Obligation due/, "Save award", "obligationDueAt"],
  ["a request for proposals", (calendar) => (
    <FundingOpportunityDetailsEditor
      opportunityId={ID} workspaceId={ID} fromCatalog={false} isProposal calendar={calendar}
      details={{
        status: "open", title: "RFP", agencyName: null, ownerLabel: null, cadenceLabel: null, summary: null, solicitationNumber: null,
        submissionFormatNote: null, questionsDueAt: STORED,
      }}
    />
  ), "Edit details", /^Questions due/, "Save details", "questionsDueAt"],
  ["a meeting", (calendar) => (
    <RecordEditControl
      projectId={ID} recordId={ID} recordType="meeting" canWrite calendar={calendar}
      values={{ title: "Kickoff", meetingAt: "2027-03-01T09:00", attendeesSummary: null, notes: null }}
    />
  ), "Edit", /^Date and time/, "Save changes", "meetingAt"],
];

const writes: Array<Record<string, unknown>> = [];
beforeEach(() => {
  writes.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") writes.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify({
      mapFraming: resolvePortalMapFraming({}), rtpTargets: { cycles: [] }, linkedProjectIds: [], award: {}, opportunity: {},
      submissionGeofence: { enabled: false, canEnable: false, areaState: "unset", areaLabel: null },
    }), { status: 200, headers: { "content-type": "application/json" } });
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each(forms)("%s", async (_name, form, open, label, save, field) => {
  const { rerender } = render(form({ timeZone: "America/Chicago", source: "workspace_setting" }));
  if (open) fireEvent.click(screen.getByText(open));
  rerender(form({ timeZone: "America/New_York", source: "workspace_setting" }));
  const input = screen.getByLabelText(label);
  expect(input).toHaveAccessibleName(/America\/Chicago/);
  fireEvent.change(input, { target: { value: "2027-03-02T17:00" } });
  fireEvent.click(screen.getByRole("button", { name: save }));
  await waitFor(() => expect(writes).toHaveLength(1));
  // 5 p.m. in Chicago, not in New York.
  expect(writes[0][field]).toBe("2027-03-02T23:00:00.000Z");
});
