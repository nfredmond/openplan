import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const creatorProps = vi.fn();

vi.mock("@/components/projects/project-funding-award-creator", () => ({
  ProjectFundingAwardCreator: (props: Record<string, unknown>) => {
    creatorProps(props);
    return <div data-testid="project-funding-award-creator" />;
  },
}));

import { GrantsAwardConversionSection } from "@/components/grants/grants-award-conversion-section";

type Opportunity = Parameters<typeof GrantsAwardConversionSection>[0]["awardedOpportunitiesMissingRecords"][number];

const opportunity = {
  id: "opportunity-1",
  title: "Safe Routes 2026",
  summary: null,
  expected_award_amount: 250000,
  updated_at: "2026-12-01T18:00:00Z",
  decision_state: "pursue",
  agency_name: "State DOT",
  program: { id: "program-1", title: "Active transportation", funding_classification: null },
  project: { id: "project-1", name: "Main Street crossings" },
} as unknown as Opportunity;

function renderSection(
  focusedId: string | null,
  calendar: Parameters<typeof GrantsAwardConversionSection>[0]["workspaceCalendar"] = { timeZone: "America/Chicago", source: "workspace_setting" }
) {
  creatorProps.mockReset();
  return render(
    <GrantsAwardConversionSection
      awardedOpportunitiesMissingRecords={[opportunity]}
      awardConversionOpportunity={opportunity}
      activeFocusedOpportunityId={focusedId}
      awardCommandCallout={null}
      canWriteGrants
      workspaceCalendar={calendar}
    />
  );
}

/**
 * Grants > Awards told planners how the page was built: "Selected workspace
 * priority", an "award creator" that was "pre-targeted" to "the exact
 * committed award flagged next in the queue", and a form that would "Convert"
 * an opportunity "so reimbursement and invoicing can start from the shared
 * grant record".
 */
describe("the awarded opportunities list speaks plainly", () => {
  it("marks the selected opportunity with one word and no build notes", () => {
    const { container } = renderSection("opportunity-1");
    const text = container.textContent ?? "";

    for (const phrase of ["workspace priority", "pre-targeted", "award creator", "flagged next", "shared grant record", "Convert "]) {
      expect(text, phrase).not.toContain(phrase);
    }
    expect(screen.getByText("Selected")).toBeInTheDocument();
    // The form is still the selected opportunity's, and still stands out.
    expect(container.querySelector("#grants-award-conversion-composer")?.className).toContain("ring-2");
    expect(creatorProps).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: "project-1",
        defaultOpportunityId: "opportunity-1",
        defaultTitle: "Safe Routes 2026 award",
      })
    );
    expect((creatorProps.mock.calls[0][0] as { description?: string }).description).toBe("Safe Routes 2026");
  });

  // The stamp once read "12/24/2026, 2:53:53 PM" on the server's own clock, with no zone.
  it("writes the update time on the workspace clock and names the zone", () => {
    renderSection(null);
    expect(screen.getByText("Updated December 1, 2026 at 12:00 (America/Chicago)")).toBeInTheDocument();
  });

  it("says when the workspace has no time zone, or its calendar could not be read", () => {
    const unset = renderSection(null, { timeZone: "UTC", source: "utc_fallback" });
    expect(screen.getByText("Updated December 1, 2026 at 18:00 (UTC, no workspace time zone set)")).toBeInTheDocument();
    unset.unmount();
    renderSection(null, null);
    expect(screen.getByText("Updated December 1, 2026 at 18:00 (UTC, workspace calendar unavailable)")).toBeInTheDocument();
  });

  // The save needs programs.write, so a role without it is told so in the form's place.
  it("gives a role that cannot record awards a sentence where the form would be", () => {
    creatorProps.mockReset();
    const { container } = render(
      <GrantsAwardConversionSection
        awardedOpportunitiesMissingRecords={[opportunity]}
        awardConversionOpportunity={opportunity}
        activeFocusedOpportunityId={null}
        awardCommandCallout={null}
        canWriteGrants={false}
        workspaceCalendar={null}
      />
    );
    expect(creatorProps).not.toHaveBeenCalled();
    expect(container.querySelector("#grants-award-conversion-composer")?.textContent).toBe(
      "Your current access does not allow recording awards."
    );
    expect(screen.getByText("Safe Routes 2026")).toBeInTheDocument();
    expect(screen.getByText("Award record missing")).toBeInTheDocument();
  });

  it("shows no selection mark when nothing is selected", () => {
    const { container } = renderSection(null);
    expect(screen.queryByText("Selected")).toBeNull();
    expect(container.querySelector("#grants-award-conversion-composer")?.className).not.toContain("ring-2");
    expect(screen.getByText("Award record missing")).toBeInTheDocument();
    expect(screen.getByText("Safe Routes 2026")).toBeInTheDocument();
  });
});
