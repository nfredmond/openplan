import { fireEvent, render, screen } from "@testing-library/react";
import type { ComponentPropsWithoutRef } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: ComponentPropsWithoutRef<"a"> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("@/components/programs/funding-opportunity-decision-controls", () => ({
  FundingOpportunityDecisionControls: (props: { opportunityId: string; awardHref?: string | null }) => (
    <div data-testid="decision-controls" data-opportunity-id={props.opportunityId} data-award-href={props.awardHref ?? ""} />
  ),
}));

import { GrantsOpportunityRegistryCard } from "@/components/grants/grants-opportunity-registry-card";
import type { ProjectGrantModelingEvidence } from "@/lib/grants/modeling-evidence";
import type { FundingOpportunityRow } from "@/lib/grants/page-helpers";
import { GRANT_PROGRAM_CATALOG, grantProgramTrackedAs } from "@/lib/grants/program-catalog";

type Opportunity = Parameters<typeof GrantsOpportunityRegistryCard>[0]["opportunity"];

const baseOpportunity = {
  id: "op-1",
  workspace_id: "ws-1",
  program_id: null,
  project_id: "project-1",
  title: "Bridge Replacement HBP",
  opportunity_status: "open" as FundingOpportunityRow["opportunity_status"],
  decision_state: "pursuing" as FundingOpportunityRow["decision_state"],
  agency_name: "Caltrans",
  owner_label: "Program lead",
  cadence_label: "Annual",
  expected_award_amount: 500000,
  opens_at: "2026-02-01T00:00:00Z",
  closes_at: "2027-06-30T00:00:00Z",
  decision_due_at: "2026-07-01T00:00:00Z",
  fit_notes: "Strong fit",
  readiness_notes: "NEPA cleared",
  decision_rationale: "Board approved pursue",
  decided_at: null,
  summary: "Replace aging bridge.",
  updated_at: "2026-03-01T00:00:00Z",
  created_at: "2026-01-01T00:00:00Z",
  programs: null,
  projects: null,
  program: null,
  project: { id: "project-1", name: "Main St Bridge" },
} as unknown as Opportunity;

const decisionReadyEvidence: ProjectGrantModelingEvidence = {
  projectId: "project-1",
  comparisonBackedCount: 1,
  leadComparisonReport: {
    id: "report-1",
    title: "Main St Bridge Grant Evidence Packet",
    href: "/reports/report-1#packet-release-review",
    packetFreshness: {
      label: "Packet current",
      tone: "success",
      detail: "Packet is current.",
    },
    comparisonAggregate: {
      comparisonSnapshotCount: 1,
      readyComparisonSnapshotCount: 1,
      indicatorDeltaCount: 2,
      latestComparisonSnapshotUpdatedAt: "2026-04-14T17:30:00.000Z",
    },
    comparisonDigest: {
      headline: "1 saved comparison · 1 ready",
      detail: "2 indicator deltas are already summarized.",
    },
  },
};

describe("GrantsOpportunityRegistryCard", () => {
  it("shows an overdue application only after its local closing day and only while pursued", () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-05T09:00:00Z") });
    try {
      const card = (timeZone: string, awardRecorded = false) => <GrantsOpportunityRegistryCard
        calendar={{ timeZone, source: "workspace_setting" }}
        opportunity={{ ...baseOpportunity, decision_state: "pursue", closes_at: "2027-01-04T23:59:59Z", awardRecorded }}
        activeFocusedOpportunityId={null} projectGrantModelingEvidence={null} projectLinkOptions={null} />;
      const { rerender } = render(card("America/Los_Angeles"));
      expect(screen.getByText("Application overdue")).toBeInTheDocument();
      expect(screen.queryByText(/^(Open|Closing soon)$/)).toBeNull();
      rerender(card("Pacific/Honolulu"));
      expect(screen.queryByText("Application overdue")).toBeNull();
      expect(screen.getByText("Closing soon")).toBeInTheDocument();
      rerender(card("America/Los_Angeles", true));
      expect(screen.getByText("Award linked")).toBeInTheDocument();
      expect(screen.queryByText("Application overdue")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("renders the opportunity title, status badges, and chips", () => {
    render(
      <GrantsOpportunityRegistryCard
        opportunity={baseOpportunity}
        activeFocusedOpportunityId={null}
        projectGrantModelingEvidence={null}
        projectLinkOptions={[]}
      />
    );

    expect(
      screen.getByRole("heading", { name: "Bridge Replacement HBP" })
    ).toBeInTheDocument();
    expect(screen.getByText(/Agency Caltrans/)).toBeInTheDocument();
    // The same names the forms use for these two boxes.
    expect(screen.getByText("Lead contact Program lead")).toBeInTheDocument();
    expect(screen.getByText("Application frequency Annual")).toBeInTheDocument();
    expect(screen.queryByText(/^(Owner|Cadence) /)).toBeNull();
    expect(screen.getByText(/Project Main St Bridge/)).toBeInTheDocument();
    expect(screen.getByTestId("decision-controls")).toHaveAttribute(
      "data-opportunity-id",
      "op-1"
    );
    expect(screen.queryByText("Selected")).not.toBeInTheDocument();
    expect(screen.queryByText("Modeling-backed")).not.toBeInTheDocument();
  });

  it("shows entered dates on the workspace clock, with the zone named", () => {
    render(
      <GrantsOpportunityRegistryCard
        opportunity={{
          ...baseOpportunity,
          opens_at: "2027-02-01T15:00:00+00:00",
          closes_at: "2027-03-04T23:00:00+00:00",
          decision_due_at: "2027-02-20T02:00:00+00:00",
          updated_at: "2027-01-10T03:30:00+00:00",
        }}
        activeFocusedOpportunityId={null}
        projectGrantModelingEvidence={null}
        calendar={{ timeZone: "America/Chicago", source: "workspace_setting" }}
      />
    );

    expect(screen.getByText("Opens Feb 1, 2027, 9:00 AM CST")).toBeInTheDocument();
    expect(screen.getByText("Closes Mar 4, 2027, 5:00 PM CST")).toBeInTheDocument();
    // 02:00 UTC on the 20th is still the 19th in Chicago, and so is the stamp's evening.
    // The decision date carries its time and zone like the other two, so a
    // workspace with no saved zone reads "(UTC)" instead of an unexplained day.
    expect(screen.getByText("Decision due Feb 19, 2027, 8:00 PM CST")).toBeInTheDocument();
    expect(screen.getByText("Updated Jan 9, 2027")).toBeInTheDocument();
  });

  it("tells the details form which catalog program the title names, by the catalog's own rule", () => {
    const program = GRANT_PROGRAM_CATALOG[0];
    // The catalog matches the title alone, in any case, whatever the agency says.
    expect(grantProgramTrackedAs(` ${program.name.toUpperCase()} `)).toBe(program);
    expect(grantProgramTrackedAs(`${program.name} 2027`)).toBeNull();
    expect(grantProgramTrackedAs(null)).toBeNull();

    render(
      <GrantsOpportunityRegistryCard
        opportunity={{ ...baseOpportunity, title: program.name.toUpperCase(), agency_name: "Another agency" }}
        activeFocusedOpportunityId={null}
        projectGrantModelingEvidence={null}
        projectLinkOptions={[]}
      />
    );
    fireEvent.click(screen.getByText("Edit details"));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Truck route update" } });
    expect(
      screen.getByText(`With a new title, the catalog will no longer count this opportunity as ${program.name}.`)
    ).toBeInTheDocument();
  });

  it("tells the dates form the saved decision, so only a pursue-or-skip date is warned about", () => {
    const note = "The decision deadline is after applications close.";
    const dated = { ...baseOpportunity, closes_at: "2027-01-04T17:00:00+00:00", decision_due_at: "2027-01-20T17:00:00+00:00" };
    const monitored = render(
      <GrantsOpportunityRegistryCard
        opportunity={{ ...dated, decision_state: "monitor" }}
        activeFocusedOpportunityId={null}
        projectGrantModelingEvidence={null}
        projectLinkOptions={[]}
      />
    );
    fireEvent.click(screen.getByText("Edit recorded dates"));
    expect(screen.getByText(note)).toBeInTheDocument();
    monitored.unmount();

    render(
      <GrantsOpportunityRegistryCard
        opportunity={{ ...dated, decision_state: "under_review" }}
        activeFocusedOpportunityId={null}
        projectGrantModelingEvidence={null}
        projectLinkOptions={[]}
      />
    );
    fireEvent.click(screen.getByText("Edit recorded dates"));
    // The form is open, so a missing note is the decision state and not a closed form.
    expect(screen.getByLabelText("Grant decision deadline (UTC, workspace calendar unavailable)")).toBeInTheDocument();
    expect(screen.queryByText(note)).toBeNull();
  });

  // The form said "Lead contact" and "Application frequency". The card showed
  // the same two values as "Owner" and "Cadence".
  it("names the lead contact and application frequency as its own form does", () => {
    render(
      <GrantsOpportunityRegistryCard
        opportunity={baseOpportunity}
        activeFocusedOpportunityId={null}
        projectGrantModelingEvidence={null}
        projectLinkOptions={[]}
      />
    );
    fireEvent.click(screen.getByText("Edit details"));
    for (const [label, value] of [["Lead contact", "Program lead"], ["Application frequency", "Annual"]]) {
      expect(screen.getByLabelText(label)).toHaveValue(value);
      expect(screen.getByText(`${label} ${value}`)).toBeInTheDocument();
    }
  });

  it("labels a grant pursuit as a grant application (rows without pursuit_kind included)", () => {
    render(
      <GrantsOpportunityRegistryCard
        opportunity={baseOpportunity}
        activeFocusedOpportunityId={null}
        projectGrantModelingEvidence={null}
      />
    );

    expect(screen.getByText("Grant application")).toBeInTheDocument();
    expect(screen.queryByText("Proposal")).not.toBeInTheDocument();
  });

  it("labels a proposal pursuit and surfaces its solicitation number", () => {
    const proposal = {
      ...baseOpportunity,
      pursuit_kind: "proposal",
      solicitation_number: "RFP-2026-014",
      submission_format_note: "Portal upload, 20-page limit.",
      questions_due_at: "2027-03-04T23:59:59.000Z",
    } as Opportunity;

    render(
      <GrantsOpportunityRegistryCard
        opportunity={proposal}
        activeFocusedOpportunityId={null}
        projectGrantModelingEvidence={null}
        projectLinkOptions={[]}
        calendar={{ timeZone: "America/Chicago", source: "workspace_setting" }}
      />
    );

    expect(screen.getByText("Portal upload, 20-page limit.")).toBeInTheDocument();
    // A planner typed this time, so it is never read as a date with no time.
    expect(screen.getByText(/^Questions due .*5:59 PM/)).toBeInTheDocument();
    fireEvent.click(screen.getByText("Edit details"));
    expect(screen.getByLabelText("Questions due (America/Chicago)")).toHaveValue("2027-03-04T17:59");
    expect(screen.getByText("Proposal")).toBeInTheDocument();
    expect(screen.getByText(/Solicitation RFP-2026-014/)).toBeInTheDocument();
    expect(screen.queryByText("Grant application")).not.toBeInTheDocument();
    // The application workspace panel speaks the proposal language.
    expect(screen.getByText("Proposal workspace")).toBeInTheDocument();
  });

  it("offers the forms only to callers who may write grants", () => {
    const card = (projectLinkOptions: Array<{ id: string; name: string }> | null) => (
      <GrantsOpportunityRegistryCard
        opportunity={baseOpportunity}
        activeFocusedOpportunityId={null}
        projectGrantModelingEvidence={null}
        projectLinkOptions={projectLinkOptions}
      />
    );
    const { rerender } = render(card(null));
    const forms = ["Edit details", "Edit recorded dates", "Record a decision and notes", "Make maps for this application"];
    for (const form of forms) expect(screen.queryByText(form), form).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Award conditions" })).not.toBeInTheDocument();
    // The saved record stays readable.
    expect(screen.getByText("Strong fit")).toBeInTheDocument();
    rerender(card([]));
    for (const form of forms) expect(screen.getByText(form), form).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Award conditions" })).toBeInTheDocument();
  });

  // Walk defect 240: every save behind this card needs programs.write, and a
  // viewer was offered the decision form, the dates form and the draft button.
  it("reads the saved decision and notes to a viewer once, with no form on the card", () => {
    const card = (projectLinkOptions: [] | null, awardRecorded = false) => (
      <GrantsOpportunityRegistryCard
        opportunity={{ ...baseOpportunity, awardRecorded }}
        activeFocusedOpportunityId="op-1"
        projectGrantModelingEvidence={null}
        projectLinkOptions={projectLinkOptions}
      />
    );
    const { rerender } = render(card(null));
    expect(screen.queryByTestId("decision-controls")).toBeNull();
    expect(screen.queryByText("Record a decision and notes")).toBeNull();
    expect(screen.queryByText("Edit recorded dates")).toBeNull();
    expect(screen.queryByTestId("narrative-draft-panel")).toBeNull();
    expect(screen.queryByRole("link", { name: "Award conditions" })).toBeNull();
    // The card's own list and badge are the record. A second copy under the focused card made a viewer read each note twice.
    expect(screen.queryByText("Decision and notes")).toBeNull();
    for (const text of ["Strong fit", "NEPA cleared", "Board approved pursue", "Pursuing"]) expect(screen.getAllByText(text), text).toHaveLength(1);
    for (const role of ["textbox", "combobox", "checkbox"]) expect(screen.queryAllByRole(role), role).toHaveLength(0);
    // The dates stay on the card.
    expect(screen.getByText(/^Closes Jun 30, 2027/)).toBeInTheDocument();

    // Once an award is recorded there are conditions for a viewer to read.
    rerender(card(null, true));
    expect(screen.getByRole("link", { name: "Award conditions" })).toHaveAttribute("href", "/grants/award-conditions?opportunityId=op-1");

    rerender(card([]));
    expect(screen.getByTestId("decision-controls")).toBeInTheDocument();
    expect(screen.getByText("Edit recorded dates")).toBeInTheDocument();
    expect(screen.getByTestId("narrative-draft-panel")).toBeInTheDocument();
  });

  // Review of 240: the card handed a viewer the whole application workspace, whose saves all need programs.write.
  it("opens the application workspace to a viewer to read, and to an editor to set up", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ sections: [], attachments: [] }) })));
    const open = (projectLinkOptions: [] | null) => {
      const view = render(
        <GrantsOpportunityRegistryCard
          opportunity={baseOpportunity}
          activeFocusedOpportunityId={null}
          projectGrantModelingEvidence={null}
          projectLinkOptions={projectLinkOptions}
        />
      );
      fireEvent.click(screen.getByRole("button", { name: "Open application workspace" }));
      return view;
    };
    try {
      const viewer = open(null);
      expect(await screen.findByText("No application is set up for this opportunity yet.")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Start application" })).toBeNull();
      viewer.unmount();
      open([]);
      expect(await screen.findByRole("button", { name: "Start application" })).toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("points the decision at the award form, the project link step, or nowhere", () => {
    const awardHref = (overrides: Partial<Opportunity>, awardRecorded = false) => {
      const { unmount } = render(
        <GrantsOpportunityRegistryCard
          opportunity={{ ...baseOpportunity, ...overrides, awardRecorded } as Opportunity}
          activeFocusedOpportunityId={null}
          projectGrantModelingEvidence={null}
          projectLinkOptions={[]}
        />
      );
      const href = screen.getByTestId("decision-controls").getAttribute("data-award-href");
      unmount();
      return href;
    };
    expect(awardHref({})).toBe("/grants?focusOpportunityId=op-1#grants-award-conversion-composer");
    expect(awardHref({ project: null })).toBe("/grants?tab=awards&focusOpportunityId=op-1#award-opportunity-op-1");
    expect(awardHref({}, true)).toBe("");
  });

  it("shows focus ring + badge when the opportunity is the focused one and not awarded", () => {
    const { container } = render(
      <GrantsOpportunityRegistryCard
        opportunity={baseOpportunity}
        activeFocusedOpportunityId="op-1"
        projectGrantModelingEvidence={null}
      />
    );

    expect(screen.getByText("Selected")).toBeInTheDocument();
    expect(container.querySelector(".ring-2")).not.toBeNull();
  });

  it("does not focus-ring awarded opportunities even when focused", () => {
    const awarded = { ...baseOpportunity, opportunity_status: "awarded" } as Opportunity;
    const { container } = render(
      <GrantsOpportunityRegistryCard
        opportunity={awarded}
        activeFocusedOpportunityId="op-1"
        projectGrantModelingEvidence={null}
      />
    );

    expect(screen.queryByText("Selected")).not.toBeInTheDocument();
    expect(container.querySelector(".ring-2")).toBeNull();
  });

  it("shows Awarded once when the status and the decision both say it, and keeps two different chips", () => {
    const chips = (decision_state: string) => {
      const { container, unmount } = render(
        <GrantsOpportunityRegistryCard
          opportunity={{ ...baseOpportunity, opportunity_status: "awarded", decision_state } as Opportunity}
          activeFocusedOpportunityId={null}
          projectGrantModelingEvidence={null}
        />
      );
      const labels = [...container.querySelectorAll(".module-record-kicker > *")].map((chip) => chip.textContent);
      unmount();
      return labels;
    };
    expect(chips("awarded")).toEqual(["Grant application", "Awarded"]);
    expect(chips("pursue")).toEqual(["Grant application", "Awarded", "Pursue"]);
  });

  it("renders project-link and program-link when present", () => {
    const withProgram = {
      ...baseOpportunity,
      program: { id: "prog-1", title: "HBP", funding_classification: null },
    } as Opportunity;
    render(
      <GrantsOpportunityRegistryCard
        opportunity={withProgram}
        activeFocusedOpportunityId={null}
        projectGrantModelingEvidence={null}
      />
    );

    const projectLink = screen.getByRole("link", { name: /Open project funding/ });
    expect(projectLink).toHaveAttribute(
      "href",
      "/projects/project-1#project-funding-opportunities"
    );
    const programLink = screen.getByRole("link", { name: /Open program funding/ });
    expect(programLink).toHaveAttribute(
      "href",
      "/programs/prog-1#program-funding-opportunities"
    );
  });

  it("states the likely award it has, and says 'Not set' rather than $0 when there is none", () => {
    const { unmount } = render(
      <GrantsOpportunityRegistryCard
        opportunity={baseOpportunity}
        activeFocusedOpportunityId={null}
        projectGrantModelingEvidence={null}
      />
    );
    expect(screen.getByText("Likely $500,000")).toBeInTheDocument();
    unmount();

    const noEstimate = { ...baseOpportunity, expected_award_amount: null } as Opportunity;
    render(
      <GrantsOpportunityRegistryCard
        opportunity={noEstimate}
        activeFocusedOpportunityId={null}
        projectGrantModelingEvidence={null}
      />
    );
    expect(screen.getByText("Likely Not set")).toBeInTheDocument();
    expect(screen.queryByText("Likely $0")).toBeNull();
  });

  it("reads 'Not linked' when there is no project", () => {
    const noProject = { ...baseOpportunity, project: null } as Opportunity;
    render(
      <GrantsOpportunityRegistryCard
        opportunity={noProject}
        activeFocusedOpportunityId={null}
        projectGrantModelingEvidence={null}
      />
    );
    expect(screen.getByText(/Project Not linked/)).toBeInTheDocument();
  });

  it("renders evidence readiness guardrails without claiming application automation", () => {
    const readyOpportunity = {
      ...baseOpportunity,
      program: { id: "prog-1", title: "HBP", funding_classification: null },
      readiness_notes:
        "Source memo saved; local match and reimbursement timing require finance review.",
      decision_rationale: "Monitor until board confirms local match posture.",
    } as Opportunity;

    render(
      <GrantsOpportunityRegistryCard
        opportunity={readyOpportunity}
        activeFocusedOpportunityId={null}
        projectGrantModelingEvidence={decisionReadyEvidence}
      />
    );

    expect(screen.getByText("Application readiness checks")).toBeInTheDocument();
    expect(screen.getByText("Fit notes documented")).toBeInTheDocument();
    expect(screen.getByText("Source anchors documented")).toBeInTheDocument();
    expect(screen.getByText("Match and reimbursement noted")).toBeInTheDocument();
    expect(screen.getByText("Final review required")).toBeInTheDocument();
    expect(screen.getAllByText(/planning support only, not proof of award likelihood/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/submit/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/approved automatically/i)).not.toBeInTheDocument();
  });
});
