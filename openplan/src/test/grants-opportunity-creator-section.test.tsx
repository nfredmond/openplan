import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/programs/funding-opportunity-creator", () => ({
  FundingOpportunityCreator: (props: {
    title: string;
    description: string;
    defaultProjectId: string | null;
  }) => (
    <div data-testid="opportunity-creator" data-default-project-id={props.defaultProjectId ?? "none"}>
      <div data-testid="creator-title">{props.title}</div>
      <div data-testid="creator-description">{props.description}</div>
    </div>
  ),
}));

import { GrantsOpportunityCreatorSection } from "@/components/grants/grants-opportunity-creator-section";

const baseProject = { id: "project-1", name: "Grass Valley Corridor" };
const emptyOptions = { programs: [], projects: [] };

describe("GrantsOpportunityCreatorSection", () => {
  it("renders the default title and description when no project is focused", () => {
    render(
      <GrantsOpportunityCreatorSection
        calendar={null}
        fundingOpportunityCreatorProject={null}
        fundingOpportunityCreatorMode="default"
        focusedFundingGapProject={null}
        focusedFundingSourcingProject={null}
        activeFocusedProjectId={null}
        programOptions={emptyOptions.programs}
        projectOptions={emptyOptions.projects}
      />
    );

    expect(screen.getByTestId("creator-title")).toHaveTextContent("New funding opportunity");
    expect(screen.getByTestId("creator-description")).toHaveTextContent(
      "Add a grant or proposal, and link it to a project or program."
    );
    expect(screen.queryByText("Selected")).not.toBeInTheDocument();
  });

  it("uses sourcing-mode title when focused on a sourcing project", () => {
    render(
      <GrantsOpportunityCreatorSection
        calendar={null}
        fundingOpportunityCreatorProject={baseProject}
        fundingOpportunityCreatorMode="sourcing"
        focusedFundingGapProject={null}
        focusedFundingSourcingProject={{ fundingNeedAmount: 300000, localMatchNeedAmount: 50000 }}
        activeFocusedProjectId="project-1"
        programOptions={emptyOptions.programs}
        projectOptions={emptyOptions.projects}
      />
    );

    expect(screen.getByTestId("creator-title")).toHaveTextContent(
      "Funding opportunity for Grass Valley Corridor"
    );
    expect(screen.getByText("Selected")).toBeInTheDocument();
    expect(screen.getByText(/Funding need \$300,000/)).toBeInTheDocument();
    expect(screen.getByText(/Local match \$50,000/)).toBeInTheDocument();
  });

  it("uses gap-mode title and remaining-gap callout when focused on a gap project", () => {
    render(
      <GrantsOpportunityCreatorSection
        calendar={null}
        fundingOpportunityCreatorProject={baseProject}
        fundingOpportunityCreatorMode="gap"
        focusedFundingGapProject={{
          summary: {
            unfundedAfterLikelyAmount: 120000,
            likelyFundingAmount: 80000,
            fundingNeedAmount: 200000,
          },
        }}
        focusedFundingSourcingProject={null}
        activeFocusedProjectId="project-1"
        programOptions={emptyOptions.programs}
        projectOptions={emptyOptions.projects}
      />
    );

    expect(screen.getByTestId("creator-title")).toHaveTextContent(
      "Additional funding for Grass Valley Corridor"
    );
    expect(screen.getByText(/Remaining gap \$120,000/)).toBeInTheDocument();
    expect(screen.getByText(/Pursued \$80,000/)).toBeInTheDocument();
    expect(screen.getByText(/Need \$200,000/)).toBeInTheDocument();
  });

  it("says the gap is at most that figure when a pursued call has no amount", () => {
    render(
      <GrantsOpportunityCreatorSection
        calendar={null}
        fundingOpportunityCreatorProject={baseProject}
        fundingOpportunityCreatorMode="gap"
        focusedFundingGapProject={{
          summary: { unfundedAfterLikelyAmount: 120000, likelyFundingAmount: 80000, fundingNeedAmount: 200000, pursuedWithoutAmountCount: 1, gapAtMost: true },
        }}
        focusedFundingSourcingProject={null}
        activeFocusedProjectId="project-1"
        programOptions={emptyOptions.programs}
        projectOptions={emptyOptions.projects}
      />
    );
    expect(screen.getByText("Remaining gap at most $120,000.00 (no amount on 1 pursued call), not counting local match · Pursued at least $80,000.00 · Need $200,000.00")).toBeInTheDocument();
  });

  it("does not show focused callout when creator project is not the active focused project", () => {
    render(
      <GrantsOpportunityCreatorSection
        calendar={null}
        fundingOpportunityCreatorProject={baseProject}
        fundingOpportunityCreatorMode="sourcing"
        focusedFundingGapProject={null}
        focusedFundingSourcingProject={{ fundingNeedAmount: 100000, localMatchNeedAmount: 0 }}
        activeFocusedProjectId="project-other"
        programOptions={emptyOptions.programs}
        projectOptions={emptyOptions.projects}
      />
    );

    expect(screen.queryByText("Selected")).not.toBeInTheDocument();
  });
});
