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
 * Walk defects 240 and 258 on the project's Funding tab. The funding target,
 * the award form and each opportunity's decision form save through routes that
 * need programs.write, and a viewer was offered all three. The posture badges
 * do not wrap by default, and a grid child may be narrower than its content,
 * so "Reimbursement posture unknown" ran over the column beside it.
 *
 * Blind category: jsdom lays nothing out, so the badge test pins the classes
 * that let it wrap, not the pixels.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- fixture rows mirror the page's loose row types
type Loose = any;

const opportunity = {
  id: "op-1", title: "Crossing grant", opportunity_status: "open", decision_state: "pursue", agency_name: null,
  expected_award_amount: 250000, closes_at: null, summary: null, updated_at: "2026-12-01T00:00:00Z",
  fit_notes: "Fits the corridor plan", readiness_notes: null, decision_rationale: "Board direction", program: null,
};

function renderPanel(canWriteAwards: boolean, overrides: Loose = {}) {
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
      openFundingCount={1}
      invoiceSummaryByFundingAwardId={new Map()}
      invoiceRecordsByFundingAwardId={new Map()}
      unlinkedProjectInvoices={[]}
      unlinkedProjectInvoiceSummary={summarizeBillingInvoiceRecords([])}
      comparisonBackedFundingReport={null}
      {...overrides}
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

  it("keeps the unfunded award and empty ledger consistent with the project scan", () => {
    const awards = [{ id: "one", project_id: "project", title: "Bridge", awarded_amount: 100000, match_amount: 50000,
      risk_flag: "none", match_posture: "unfunded", spending_status: "active", updated_at: "2026-12-01T00:00:00Z" }];
    const contributions = { histories: new Map([["one", { current: [], past: [], repeated: [] }]]) };
    const profile = { funding_need_amount: 100000, local_match_need_amount: 50000 };
    const summary = buildProjectFundingStackSummary(profile, awards, [], [], { contributions });
    renderPanel(false, { fundingAwards: awards, projectFundingProfile: profile, fundingStackSummary: summary,
      committedMatchAmount: summary.committedMatchAmount, contributionRead: contributions });
    expect(document.body).toHaveTextContent("No match committed");
    expect(document.body).toHaveTextContent("Still needed: $50,000.00");
    expect(document.body).toHaveTextContent("Award match status: Unfunded");
    expect(document.body).not.toHaveTextContent("Match covered");
  });

  it.each([true, false])("distinguishes a denied profile from an empty one, denied %s", denied => {
    const awards = [{ id: "one", project_id: "project", title: "Bridge", awarded_amount: 100000, match_amount: 50000,
      risk_flag: "none", match_posture: "unfunded", spending_status: "active", updated_at: "2026-12-01T00:00:00Z" }];
    const contributions = { histories: new Map([["one", { current: [], past: [], repeated: [] }]]) };
    const summary = buildProjectFundingStackSummary(null, awards, [], [], { contributions });
    renderPanel(true, { fundingAwards: awards, projectFundingProfile: null, projectFundingProfileReadFailed: denied,
      fundingStackSummary: summary, committedMatchAmount: summary.committedMatchAmount, contributionRead: contributions });
    expect(document.body).toHaveTextContent("Award shortfall $50,000.");
    expect(document.body).toHaveTextContent(denied ? "Project match target unavailable." : "Project match target not recorded.");
    expect(Boolean(screen.queryByTestId("funding-profile-form"))).toBe(!denied);
    expect(screen.getByTestId("award-form")).toBeInTheDocument();
    if (denied) {
      expect(document.body).toHaveTextContent("Funding profile unavailable");
      expect(document.body).not.toHaveTextContent(/No funding need|target not set|target not recorded|need is set/i);
    }
  });

  it("leaves a denied target unassessed when there is no award shortfall", () => {
    renderPanel(true, { projectFundingProfile: null, projectFundingProfileReadFailed: true,
      fundingStackSummary: buildProjectFundingStackSummary(null, []) });
    expect(document.body).toHaveTextContent("Project match target unavailable.");
    expect(document.body).not.toHaveTextContent(/Match covered|Match target not set|No local match need/);
    expect(screen.queryByTestId("funding-profile-form")).toBeNull();
  });

  it("still gives the forms to a role that can save them", () => {
    renderPanel(true);
    for (const form of ["funding-profile-form", "award-form", "decision-form"]) expect(screen.getByTestId(form), form).toBeInTheDocument();
  });

  it.each([false, true])("limits contribution controls to the award finance role, can close %s", canCloseAwards => {
    const awards = [{ id: "one", project_id: "project", title: "Bridge", awarded_amount: 100, match_amount: 0,
      risk_flag: "none", match_posture: "partial", spending_status: "active", updated_at: "2026-12-01T00:00:00Z" }];
    renderPanel(true, {
      fundingAwards: awards, fundingStackSummary: buildProjectFundingStackSummary(null, awards as Loose, [], []),
      canCloseAwards, contributionRead: { userId: "user", histories: new Map([["one", { current: [], past: [], repeated: [] }]]) },
    });
    expect(screen.getByText(/Match required: \$0\.00 or not entered/)).toBeInTheDocument();
    expect(screen.getByText("No contributions recorded")).toBeInTheDocument();
    expect(!!screen.queryByRole("button", { name: "Add contribution to Bridge" })).toBe(canCloseAwards);
  });

  it("says once that contributions could not be read, whatever the number of awards", () => {
    const awards = ["one", "two"].map(id => ({ id, project_id: "project", title: `Award ${id}`, awarded_amount: 100, match_amount: 5,
      risk_flag: "none", match_posture: "partial", spending_status: "active", updated_at: "2026-12-01T00:00:00Z" }));
    renderPanel(true, {
      fundingAwards: awards, fundingStackSummary: buildProjectFundingStackSummary(null, awards as Loose, [], []),
      canCloseAwards: true, contributionRead: { userId: "user", histories: null, problem: "Contributions unread." },
    });
    expect(screen.getAllByRole("alert").map(alert => alert.textContent)).toEqual(["Contributions unread."]);
    expect(screen.getAllByText(/^Award (one|two)$/).length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText(/No contributions recorded|Match required/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Add contribution/ })).toBeNull();
  });

  const register = () => Object.fromEntries(
    ["Tracked", "Pursue", "Monitor", "Skip", "Open now", "Likely dollars"].map((label) => [
      label, screen.queryByText(label, { selector: ".module-summary-label" })?.nextElementSibling?.textContent,
    ])
  );

  it("counts the calls when both reads arrived", () => {
    renderPanel(true);
    expect(register()).toEqual({ Tracked: "1", Pursue: "1", Monitor: "0", Skip: "0", "Open now": "1", "Likely dollars": "$250,000.00" });
  });

  it("shows no counts after a failed read of the calls", () => {
    renderPanel(true, { fundingOpportunitiesReadFailed: true, fundingOpportunities: [] });
    expect(Object.values(register())).toEqual(Array(6).fill("Unknown"));
    expect(screen.getByText(/could not be read, so none are listed/)).toBeInTheDocument();
  });

  it.each(["fundingAwardsReadFailed", "fundingAwardsPending"])("withholds every figure that rests on the awards under %s", (state) => {
    renderPanel(true, { [state]: true });
    expect(register()).toEqual({
      Tracked: "1", Pursue: "Unknown", Monitor: "Unknown", Skip: "Unknown", "Open now": "Unknown", "Likely dollars": "Unknown",
    });
    expect(screen.getByText("The awards for these calls could not be read.")).toBeInTheDocument();
  });

  it.each([[false], [true]])("asks about a closed award whose date is recorded instead of calling the date missing, beside an obligated one: %s", (mixed) => {
    const row = (overrides: Loose) => ({
      title: "Award", awarded_amount: 100, match_amount: 0, risk_flag: "none", match_posture: "unassessed", updated_at: "2026-12-01T00:00:00Z",
      obligation_due_at: "2026-10-01T17:00:00Z", ...overrides,
    });
    const awards = [
      row({ id: "closed", spending_status: "fully_spent", closure_basis: "recorded_on_import", closed_at: "2026-11-01T17:00:00Z" }),
      ...(mixed ? [row({ id: "obligated", spending_status: "active", obligated_on: "2026-09-01" })] : []),
    ];
    renderPanel(false, { fundingAwards: awards, fundingStackSummary: buildProjectFundingStackSummary(null, awards as Loose, [], []) });
    // The card and the review lane.
    expect(screen.getAllByText("Check closed awards")).toHaveLength(2);
    expect(screen.getAllByText("The closure record does not show when funds were obligated.")).toHaveLength(2);
    expect(document.body).not.toHaveTextContent(/No obligation date recorded|missing obligation date|Add obligation dates to your awards/);
  });

  it("lets each posture badge wrap inside its own column", () => {
    renderPanel(false);
    const badges = screen.getAllByText("Nothing to claim yet");
    // The claims card and the review row.
    expect(badges).toHaveLength(2);
    for (const badge of badges) {
      expect(badge).toHaveAttribute("data-slot", "badge");
      expect(badge.className).toMatch(/\bmax-w-full\b/);
      expect(badge.className).toMatch(/\bwhitespace-normal\b/);
      expect(badge.className).not.toMatch(/\bwhitespace-nowrap\b/);
    }
  });

  it("keeps an award with unresolved currency out of project coverage and the dollar breakdown", () => {
    const profile = { funding_need_amount: 1000, local_match_need_amount: 200 };
    const awards = [{ id: "one", title: "Bridge", awarded_amount: 1000, match_amount: 200, currency_code: "CAD",
      match_posture: "secured", spending_status: "active", risk_flag: "none", updated_at: "2026-12-01T00:00:00Z" }];
    const summary = buildProjectFundingStackSummary(profile, awards);
    renderPanel(false, { fundingAwards: awards, fundingOpportunities: [], projectFundingProfile: profile,
      fundingStackSummary: summary, committedFundingAmount: summary.committedFundingAmount,
      committedMatchAmount: summary.committedMatchAmount, fundingNeedAmount: summary.fundingNeedAmount });
    expect(document.body).toHaveTextContent("no currency in current award terms");
    expect(document.body).toHaveTextContent("Check the award currency before comparing reimbursements.");
    expect(document.body).toHaveTextContent("Not assessed");
    expect(document.body).not.toHaveTextContent(/Awarded \$1,000|Match \$200|100% covered|\bFunded\b|NaN/);
  });

  it("names a rescinded award and keeps its money out of the committed total", () => {
    const row = (id: string, awarded_amount: string, state: string) => ({
      id, title: `Award ${id}`, awarded_amount, match_amount: "0.00", currency_code: "USD", spending_status: "active", risk_flag: "none",
      match_posture: "unassessed", updated_at: "2026-12-01T00:00:00Z", current_handoff_revision_id: `rev-${id}`, latest_handoff_revision_id: `rev-${id}`,
      current_terms: { state },
    });
    const awards = [row("standing", "40000.00", "source_confirmed"), row("gone", "900000.00", "rescinded")] as Loose;
    const claim = (id: string) => ({
      id: `inv-${id}`, funding_award_id: id, award_handoff_revision_id: `rev-${id}`, currency_code: "USD", status: "paid",
      amount: "1000.00", retention_percent: "0", retention_amount: "0.00", net_amount: "1000.00", invoice_date: null, due_date: null, paid_date: null,
    });
    renderPanel(true, {
      fundingAwards: awards, fundingStackSummary: buildProjectFundingStackSummary(null, awards, [], []),
      invoiceRecordsByFundingAwardId: new Map(awards.map((award: Loose) => [award.id, [claim(award.id)]])),
    });
    expect(screen.getAllByText("Rescinded by the funder")).toHaveLength(1);
    expect(screen.getByText("Ceiling before it was rescinded: $900,000.00. Not counted in the totals.")).toBeInTheDocument();
    expect(document.body).toHaveTextContent("1 award left out: rescinded by the funder.");
    expect(document.body).not.toHaveTextContent("$940,000.00");
    expect(document.body).toHaveTextContent("$40,000.00");
    // The standing award still says what is left to claim. The rescinded one says only what was claimed and paid.
    expect(screen.getAllByText(/^Remaining against recorded award ceiling/)).toHaveLength(1);
    expect(screen.getByText("Remaining against recorded award ceiling USD 39,000.00.")).toBeInTheDocument();
    expect(screen.getByText(/^Claimed gross USD 1,000\.00\. Paid net USD 1,000\.00\.$/)).toBeInTheDocument();
  });

  it("says once how many awards are left out of match, with or without award conditions", () => {
    const blank = { id: "b", title: "Award b", awarded_amount: "40000.00", match_amount: "0.00", spending_status: "active", risk_flag: "none", match_posture: "partial", updated_at: "2026-12-01T00:00:00Z" };
    const managed = { ...blank, id: "a", title: "Award a", currency_code: "USD", current_handoff_revision_id: "rev-a", latest_handoff_revision_id: "rev-a" };
    for (const awards of [[blank], [managed, blank]] as Loose[]) {
      const { unmount } = renderPanel(true, { fundingAwards: awards, fundingStackSummary: buildProjectFundingStackSummary(null, awards, [], []) });
      expect(document.body.textContent?.match(/1 award left out of match/g)).toHaveLength(1);
      unmount();
    }
  });

  it("does not say the need is missing beside a recorded need once an award has terms", () => {
    const awards = [{
      id: "a", title: "Award a", awarded_amount: "40000.00", match_amount: "0.00", currency_code: "USD", spending_status: "active", risk_flag: "none",
      match_posture: "unassessed", updated_at: "2026-12-01T00:00:00Z", current_handoff_revision_id: "rev-a", latest_handoff_revision_id: "rev-a",
    }] as Loose;
    const fundingStackSummary = buildProjectFundingStackSummary({ funding_need_amount: 300000 }, awards, [], []);
    const { unmount } = renderPanel(true, { fundingAwards: awards, fundingStackSummary });
    expect(screen.getByText("Funding need", { selector: ".module-summary-label" }).nextElementSibling).toHaveTextContent("$300,000.00");
    expect(screen.getByText("Expected funding not compared")).toBeInTheDocument();
    expect(screen.queryByText("Funding target not set yet")).toBeNull();
    unmount();
    renderPanel(true, { fundingAwards: awards, fundingStackSummary, projectFundingProfile: null });
    expect(screen.getByText("Funding target not set yet")).toBeInTheDocument();
  });
});
