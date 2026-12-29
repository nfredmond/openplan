import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/projects/project-funding-profile-editor", () => ({
  ProjectFundingProfileEditor: () => <div data-testid="funding-profile-form" />,
}));
vi.mock("@/components/projects/project-funding-award-creator", () => ({
  ProjectFundingAwardCreator: () => <div data-testid="award-form" />,
}));
vi.mock("@/components/programs/funding-opportunity-decision-controls", () => ({
  FundingOpportunityDecisionControls: () => <div data-testid="decision-form" />,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { ProjectFundingPanel } from "@/app/(app)/projects/[projectId]/_components/project-funding-panel";
import { summarizeBillingInvoiceRecords } from "@/lib/invoicing/invoice-records";
import { buildProjectFundingStackSummary } from "@/lib/projects/funding";

/**
 * Walk defect 240 on the project's Funding tab. The funding target, the award
 * form and each opportunity's decision form save through routes that need
 * programs.write, and a viewer was offered all three.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- fixture rows mirror the page's loose row types
type Loose = any;

const opportunity = {
  id: "op-1", title: "Crossing grant", opportunity_status: "open", decision_state: "pursue", agency_name: null,
  expected_award_amount: 250000, closes_at: null, summary: null, updated_at: "2026-12-01T00:00:00Z",
  fit_notes: "Fits the corridor plan", readiness_notes: null, decision_rationale: "Board direction", program: null,
};

function renderPanel(canWriteAwards: boolean) {
  const profile = { funding_need_amount: 300000, local_match_need_amount: 0, notes: "Match from the road fund" };
  const summary = buildProjectFundingStackSummary(profile as Loose, [], [opportunity] as Loose, []);
  return render(
    <ProjectFundingPanel calendar={null} timeZone="UTC"
      projectId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
      workspaceId="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
      canWriteAwards={canWriteAwards}
      projectFundingProfile={profile as Loose}
      projectFundingProfilePending={false}
      fundingAwardsPending={false}
      fundingOpportunitiesPending={false}
      fundingAwards={[]}
      fundingOpportunities={[opportunity] as Loose}
      fundingStackSummary={summary}
      fundingNeedAmount={summary.fundingNeedAmount}
      committedFundingAmount={summary.committedFundingAmount}
      committedMatchAmount={summary.committedMatchAmount}
      likelyFundingAmount={summary.likelyFundingAmount}
      remainingFundingGap={summary.unfundedAfterLikelyAmount ?? 0}
      awardWatchCount={0}
      nextObligationAward={null}
      pursueFundingCount={1}
      monitorFundingCount={0}
      skipFundingCount={0}
      pursuedFundingAmount={250000}
      openFundingCount={1}
      invoiceSummaryByFundingAwardId={new Map()}
      invoiceRecordsByFundingAwardId={new Map()}
      unlinkedProjectInvoices={[]}
      unlinkedProjectInvoiceSummary={summarizeBillingInvoiceRecords([])}
      comparisonBackedFundingReport={null}
    />
  );
}

describe("the project Funding tab for a reader", () => {
  it("shows the saved target, notes and decision with no form that would be refused", () => {
    renderPanel(false);
    for (const form of ["funding-profile-form", "award-form", "decision-form"]) expect(screen.queryByTestId(form), form).toBeNull();
    expect(screen.getByText("Funding notes: Match from the road fund")).toBeInTheDocument();
    expect(screen.getByText("Fits the corridor plan")).toBeInTheDocument();
    expect(screen.getByText("Board direction")).toBeInTheDocument();
    expect(screen.getByText("No readiness notes recorded yet.")).toBeInTheDocument();
  });

  it("still gives the forms to a role that can save them", () => {
    renderPanel(true);
    for (const form of ["funding-profile-form", "award-form", "decision-form"]) expect(screen.getByTestId(form), form).toBeInTheDocument();
  });
});
