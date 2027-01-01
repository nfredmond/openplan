import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/projects/project-funding-profile-editor", () => ({
  ProjectFundingProfileEditor: () => <div data-testid="project-funding-profile-editor" />,
}));

vi.mock("@/components/projects/project-funding-award-creator", () => ({
  ProjectFundingAwardCreator: () => <div data-testid="project-funding-award-creator" />,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

import { ProjectFundingPanel } from "@/app/(app)/projects/[projectId]/_components/project-funding-panel";
import { ProjectPostureUnified } from "@/app/(app)/projects/[projectId]/_components/project-posture-unified";
import { summarizeBillingInvoiceRecords } from "@/lib/invoicing/invoice-records";
import { buildProjectFundingStackSummary } from "@/lib/projects/funding";

/**
 * A FUNDING NEED NOBODY ENTERED IS NOT A ZERO NEED, AND A MATCH NOBODY ENTERED
 * IS NOT A ZERO MATCH.
 *
 * Lane 84's run-through recorded a $200,000 award on a Plumas County, CA
 * project with no funding need saved. The Funding tab printed "Funding need
 * $0.00" and "Still unfunded $0.00", while the scan two panels down said "No
 * amount, target not set" for the same fact. A second award recorded with no
 * match printed "Match $0.00" on its line, while the reimbursement worksheet
 * for the same award printed "Not recorded". Both columns are NOT NULL
 * DEFAULT 0, so a zero cannot be told from an empty field.
 *
 * A need saved as 0 is a fact a planner typed and prints as $0.00 (review 88).
 * The match column cannot tell a typed $0 from a blank one, so the award line
 * says "$0.00 or not entered" instead of claiming either. Managed (version-bound) awards keep their own unassessed rendering and are
 * not exercised here.
 */

const PROJECT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const WORKSPACE_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const AWARD_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- fixture rows mirror the page's loose row types
type Loose = any;

function award(matchAmount: string, matchPosture: string) {
  return {
    id: AWARD_ID,
    project_id: PROJECT_ID,
    program_id: null,
    funding_opportunity_id: null,
    title: "Demonstration award",
    awarded_amount: "200000.00",
    match_amount: matchAmount,
    match_posture: matchPosture,
    obligation_due_at: null,
    expenditure_deadline_at: null,
    spending_status: "active",
    closure_basis: null,
    closed_at: null,
    closure_note: null,
    reopened_at: null,
    risk_flag: "none",
    notes: null,
    updated_at: "2026-11-16T00:00:00.000Z",
    created_at: "2026-11-16T00:00:00.000Z",
    opportunity: null,
    program: null,
  };
}

function renderPanel({ need, managed = false, released = 0, matchAmount = "50000.00", matchPosture = "partial", awardsReadFailed = false, callsReadFailed = false, calls = [75000] }: { need: number | null; managed?: boolean; released?: number; matchAmount?: string; matchPosture?: string; awardsReadFailed?: boolean; callsReadFailed?: boolean; calls?: Array<number | null> }) {
  const opportunities = calls.map((amount, index) => ({
    id: `call-${index}`, title: `Call ${index}`, opportunity_status: "open", decision_state: "pursue", expected_award_amount: amount, has_source_backed_issuance: false,
  }));
  const awards = [award(matchAmount, matchPosture)];
  if (managed) Object.assign(awards[0], { current_handoff_revision_id: "terms", latest_handoff_revision_id: "terms", currency_code: "USD" });
  if (released) Object.assign(awards[0], { spending_status: "fully_spent", closure_basis: "reconciled_with_balance", closure_released_amount: released, closed_at: "2026-11-17T00:00:00Z" });
  const profile = need === null ? null : { funding_need_amount: need, local_match_need_amount: 0, notes: null };
  const summary = buildProjectFundingStackSummary(profile as Loose, awards as Loose, opportunities as Loose, [], { opportunitiesUnread: callsReadFailed });
  return render(
    <ProjectFundingPanel calendar={null} timeZone="UTC"
      projectId={PROJECT_ID}
      workspaceId={WORKSPACE_ID}
      canWriteAwards
      projectFundingProfile={profile as Loose}
      projectFundingProfilePending={false}
      fundingAwardsPending={false}
      fundingAwardsReadFailed={awardsReadFailed}
      fundingOpportunitiesPending={false}
      fundingAwards={awards as Loose}
      fundingOpportunities={opportunities as Loose}
      fundingOpportunitiesReadFailed={callsReadFailed}
      fundingStackSummary={summary}
      fundingNeedAmount={summary.fundingNeedAmount}
      committedFundingAmount={summary.committedFundingAmount}
      committedMatchAmount={summary.committedMatchAmount}
      likelyFundingAmount={summary.likelyFundingAmount}
      remainingFundingGap={summary.unfundedAfterLikelyAmount ?? 0}
      awardWatchCount={0}
      nextObligationAward={null}
      pursueFundingCount={0}
      monitorFundingCount={0}
      skipFundingCount={0}
      openFundingCount={0}
      invoiceSummaryByFundingAwardId={new Map([[AWARD_ID, summarizeBillingInvoiceRecords([])]])}
      invoiceRecordsByFundingAwardId={new Map([[AWARD_ID, []]]) as Loose}
      unlinkedProjectInvoices={[]}
      unlinkedProjectInvoiceSummary={summarizeBillingInvoiceRecords([])}
      comparisonBackedFundingReport={null}
    />
  );
}

/** The value printed in the summary card whose label is `label`. */
function cardValue(label: string): string {
  const card = screen.getAllByText(label, { selector: "p.module-summary-label" })[0].closest(".module-summary-card") as HTMLElement;
  return within(card).getByText((_, element) => element?.classList.contains("module-summary-value") ?? false).textContent ?? "";
}

/** The award's own money line under its title. */
function awardLine(): string {
  return screen.getByText((_, element) => element?.tagName === "P" && (element.textContent ?? "").startsWith("Awarded $200,000.00")).textContent ?? "";
}

describe("the Funding tab says Not recorded for money nobody entered", () => {
  it("distinguishes an unassessed gap from a missing need", () => {
    renderPanel({ need: 200000, managed: true });
    const heading = screen.getByText("Funding needs and awards");
    expect(heading.nextElementSibling).toHaveTextContent("Award limits do not authorize spending");
    expect(screen.getAllByText(/Award limits do not authorize spending/)).toHaveLength(1);
    expect(screen.queryByText(/^Recorded award ceilings:/)).toBeNull();
    expect(screen.getByText("Award limit $200,000.00. Match $50,000.00.")).toBeInTheDocument();
    expect(screen.queryByText(/Review the retained terms/)).toBeNull();
    expect(cardValue("Funding need")).toBe("$200,000.00");
    expect(cardValue("Still unfunded")).toBe("Not assessed");
  });

  it("keeps the original award limit beside the reduced commitment after closeout", () => {
    renderPanel({ need: 200000, managed: true, released: 40000.01 });
    expect(cardValue("Committed awards")).toBe("$159,999.99");
    expect(screen.getByText("Award limit $200,000.00. Committed $159,999.99. Match $50,000.00.")).toBeInTheDocument();
    const card = screen.getByText("Committed awards").closest(".module-summary-card") as HTMLElement;
    expect(within(card).getByText("$40,000.01 released at closeout.")).toBeInTheDocument();
  });

  it("prints no zero for a funding need nobody saved, and does not compute a gap from it", () => {
    renderPanel({ need: null });
    expect(cardValue("Funding need")).toBe("Not recorded");
    expect(cardValue("Still unfunded")).toBe("Not assessed");
    // The award itself is still counted: the rule touches only the missing fact.
    expect(cardValue("Committed awards")).toBe("$200,000.00");
  });

  it("prints the need and the gap when a need is saved", () => {
    renderPanel({ need: 300000, calls: [] });
    expect(cardValue("Funding need")).toBe("$300,000.00");
    expect(cardValue("Still unfunded")).toBe("$100,000.00");
  });

  it("prints a need saved as zero as $0.00, not as Not recorded", () => {
    renderPanel({ need: 0 });
    expect(cardValue("Funding need")).toBe("$0.00");
    expect(cardValue("Still unfunded")).not.toBe("Not assessed");
  });

  it("says a zero match may be a typed $0 or a blank field, never only not recorded", () => {
    renderPanel({ need: null, matchAmount: "0.00", matchPosture: "partial" });
    expect(awardLine()).toContain("Match $0.00 or not entered");
    expect(awardLine()).not.toContain("not recorded");
    expect(cardValue("Required match")).toBe("Unassessed");
    expect(screen.getByText("1 award left out of match: zero or not entered.")).toBeInTheDocument();
  });

  it("says not required when the posture records that no match is needed", () => {
    renderPanel({ need: null, matchAmount: "0.00", matchPosture: "not_required" });
    expect(awardLine()).toContain("Match not required");
    expect(cardValue("Required match")).toBe("$0.00");
  });

  it("prints a recorded match as its amount", () => {
    renderPanel({ need: null, matchAmount: "50000.00", matchPosture: "partial" });
    expect(awardLine()).toContain("Match $50,000.00 required");
  });

  it("gives no likely total when the awards that could already cover those calls did not load", () => {
    const loaded = renderPanel({ need: 300000 });
    expect(cardValue("Likely dollars")).toBe("$75,000.00");
    loaded.unmount();
    renderPanel({ need: 300000, awardsReadFailed: true });
    expect(cardValue("Likely dollars")).toBe("Unknown");
  });

  it("counts a pursued call with no amount apart, on both cards, and never as $0", () => {
    const partial = renderPanel({ need: 300000, calls: [75000, null] });
    for (const label of ["Likely dollars", "Likely pursued"]) expect(cardValue(label)).toBe("$75,000.00");
    expect(screen.getAllByText("No amount on 1 pursued call.")).toHaveLength(2);
    expect(cardValue("Still unfunded")).toBe("At most $25,000.00");
    expect(screen.getAllByText("Possible gap").length).toBeGreaterThan(0);
    expect(screen.queryByText("Gap remains")).toBeNull();
    expect(screen.getByText("At least 92% covered by committed + likely funding")).toBeInTheDocument();
    expect(screen.getByText("$200,000.00 committed, at least $75,000.00 likely, leaving at most $25,000.00 still unfunded, not counting local match, against a $300,000.00 target need.")).toBeInTheDocument();
    partial.unmount();

    const none = renderPanel({ need: 300000, calls: [null] });
    for (const label of ["Likely dollars", "Likely pursued"]) expect(cardValue(label)).toBe("Not recorded");
    expect(screen.getAllByText("No amount on 1 pursued call.")).toHaveLength(2);
    expect(screen.getByText(/likely amount not recorded, leaving at most \$100,000\.00/)).toBeInTheDocument();
    expect(screen.getByText("At most $100,000.00 still unfunded, not counting local match")).toBeInTheDocument();
    none.unmount();

    // A typed $0 is an amount.
    renderPanel({ need: 300000, calls: [0] });
    expect(cardValue("Likely dollars")).toBe("$0.00");
    expect(cardValue("Still unfunded")).toBe("$100,000.00");
    expect(screen.getByText("67% covered by committed + likely funding")).toBeInTheDocument();
    expect(screen.getAllByText("Gap remains").length).toBeGreaterThan(0);
  });

  it("does not say there are no pursued calls when the calls did not load", () => {
    renderPanel({ need: 300000, calls: [], callsReadFailed: true });
    expect(cardValue("Likely dollars")).toBe("Unknown");
    expect(screen.queryByText(/No pursued calls/)).toBeNull();
    expect(screen.getByText("$200,000.00 committed, likely amount unknown, leaving at most $100,000.00 still unfunded, not counting local match, against a $300,000.00 target need.")).toBeInTheDocument();
    expect(cardValue("Still unfunded")).toBe("At most $100,000.00");
    expect(screen.getByText("At least 67% covered by committed + likely funding")).toBeInTheDocument();
    expect(screen.queryByText("Gap remains")).toBeNull();
    expect(screen.getByText("$200,000 committed, likely amount unknown, against a $300,000 target.")).toBeInTheDocument();
    expect(screen.getAllByText("Funding calls could not be read. Reload the page to confirm the gap.").length).toBeGreaterThan(0);
  });
});

describe("the saved funding line on the project overview", () => {
  function savedLine(fundingNeedAmount: number) {
    const { container } = render(
      <ProjectPostureUnified
        timeZone="UTC"
        rtpPosture={{ fundingNeedAmount, committedFundingAmount: 200000, remainingFundingGap: Math.max(fundingNeedAmount - 200000, 0), awardCount: 1 } as Loose}
        rtpPostureUpdatedAt="2026-11-16T00:00:00.000Z"
        aerialPosture={null}
        aerialPostureUpdatedAt={null}
      />
    );
    const label = Array.from(container.querySelectorAll("p")).find((p) => p.textContent === "Funding");
    expect(label?.parentElement).toHaveClass("flex-wrap");
    expect(label?.parentElement?.querySelector("[data-slot=badge]")).toHaveClass("whitespace-normal");
    return container.textContent ?? "";
  }

  it("shows the current commitment when a saved total still includes released money", () => {
    const saved = { committedFundingAmount: 200000, awardCount: 1 };
    const current = buildProjectFundingStackSummary(null, [{ awarded_amount: 200000, spending_status: "fully_spent",
      closure_basis: "reconciled_with_balance", closure_released_amount: 40000 }]);
    const { container } = render(<ProjectPostureUnified timeZone="UTC" rtpPosture={saved as Loose}
      currentFunding={current} rtpPostureUpdatedAt={null} aerialPosture={null} aerialPostureUpdatedAt={null} />);
    expect(container).toHaveTextContent("Committed $160,000.00 ($40,000.00 released at closeout)");
    expect(container).not.toHaveTextContent("$200,000");
    expect(saved.committedFundingAmount).toBe(200000);
  });

  it("shows award terms as money, without the records' ids", () => {
    const award = { id: AWARD_ID, awarded_amount: "800000.00", match_amount: "100000.00", currency_code: "USD", current_handoff_revision_id: WORKSPACE_ID, latest_handoff_revision_id: WORKSPACE_ID };
    const { label, reason, comparableFunding } = buildProjectFundingStackSummary(null, [award], [], []);
    const { container } = render(
      <ProjectPostureUnified timeZone="UTC" rtpPosture={{ label, reason, comparableFunding } as Loose}
        rtpPostureUpdatedAt="2026-11-16T00:00:00.000Z" aerialPosture={null} aerialPostureUpdatedAt={null} />
    );
    expect(container).toHaveTextContent("$800,000 awarded, $100,000 match.");
    expect(container).not.toHaveTextContent(WORKSPACE_ID);
    expect(container).not.toHaveTextContent(/800000 USD|Recorded award ceilings/);
  });

  it("says the need is not set, not a remaining gap of $0", () => {
    expect(savedLine(0)).toContain("Committed $200,000.00 · funding need not set · 1 award on record");
    expect(savedLine(0)).not.toContain("remaining gap");
    expect(savedLine(300000)).toContain("remaining gap $100,000.00, not counting local match");
  });
});
