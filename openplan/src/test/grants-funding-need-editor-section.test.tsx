import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/projects/project-funding-profile-editor", () => ({
  ProjectFundingProfileEditor: (props: { projectId: string; initialLocalMatchNeedAmount?: number | null }) => (
    <div
      data-testid="funding-profile-editor"
      data-project-id={props.projectId}
      data-local-match={JSON.stringify(props.initialLocalMatchNeedAmount)}
    />
  ),
}));

import { GrantsFundingNeedEditorSection } from "@/components/grants/grants-funding-need-editor-section";

const baseProject = {
  project: { id: "project-1", name: "Grass Valley Corridor" },
  opportunityCount: 3,
  localMatchNeedAmount: 25000,
  notes: "Add anchor next cycle",
};

describe("GrantsFundingNeedEditorSection", () => {
  it("renders section header, anchor badge, and underlying profile editor", () => {
    render(
      <GrantsFundingNeedEditorSection
        fundingNeedEditorProject={baseProject}
        fundingNeedAnchorProjectsCount={4}
        activeFocusedProjectId={null}
      />
    );

    expect(screen.getByRole("heading", { name: /^Funding need for / })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        name: /Funding need for Grass Valley Corridor/,
      })
    ).toBeInTheDocument();
    expect(screen.getByText("4 projects without a funding need")).toBeInTheDocument();
    expect(screen.getByTestId("funding-profile-editor")).toHaveAttribute(
      "data-project-id",
      "project-1"
    );
  });

  it("leaves a match nobody entered blank instead of zero", () => {
    render(
      <GrantsFundingNeedEditorSection
        fundingNeedEditorProject={{ ...baseProject, localMatchNeedAmount: null }}
        fundingNeedAnchorProjectsCount={1}
        activeFocusedProjectId="project-1"
      />
    );
    expect(screen.getByTestId("funding-profile-editor")).toHaveAttribute("data-local-match", "null");
    expect(screen.queryByText(/Local match/)).toBeNull();
  });

  it("uses singular label when only one project missing an anchor", () => {
    render(
      <GrantsFundingNeedEditorSection
        fundingNeedEditorProject={baseProject}
        fundingNeedAnchorProjectsCount={1}
        activeFocusedProjectId={null}
      />
    );

    expect(screen.getByText("1 project without a funding need")).toBeInTheDocument();
  });

  it("omits the focused callout when the project is not the focused one", () => {
    render(
      <GrantsFundingNeedEditorSection
        fundingNeedEditorProject={baseProject}
        fundingNeedAnchorProjectsCount={4}
        activeFocusedProjectId="project-other"
      />
    );

    expect(screen.queryByText("Selected")).not.toBeInTheDocument();
  });

  it("renders the focused callout with opportunity count and local match when focused", () => {
    render(
      <GrantsFundingNeedEditorSection
        fundingNeedEditorProject={baseProject}
        fundingNeedAnchorProjectsCount={4}
        activeFocusedProjectId="project-1"
      />
    );

    expect(screen.getByText("Selected")).toBeInTheDocument();
    expect(
      screen.getByText(/3 linked opportunities/)
    ).toBeInTheDocument();
    expect(screen.getByText(/Local match \$25,000/)).toBeInTheDocument();
  });

  it("uses singular opportunity wording when there is a single linked opportunity", () => {
    render(
      <GrantsFundingNeedEditorSection
        fundingNeedEditorProject={{ ...baseProject, opportunityCount: 1, localMatchNeedAmount: 0 }}
        fundingNeedAnchorProjectsCount={1}
        activeFocusedProjectId="project-1"
      />
    );

    expect(screen.getByText(/1 linked opportunity/)).toBeInTheDocument();
    expect(screen.queryByText(/Local match/)).not.toBeInTheDocument();
  });
});
