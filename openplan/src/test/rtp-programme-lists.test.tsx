/**
 * The project lists a board reads.
 *
 * The arithmetic here is trivial and the honesty is not. Three things have to
 * hold, and each is a way a plan could misstate what it commits to:
 *
 *   1. An unpriced project never contributes 0 to a subtotal, and a group
 *      containing one says its total is partial. A subtotal that silently
 *      omitted a project would read as complete.
 *   2. Illustrative projects are never summed with constrained ones. They sit
 *      outside the fiscally constrained programme by regulation.
 *   3. A project assigned to no period is shown, not dropped. A costed project
 *      belonging to nowhere is a gap somebody has to close, and hiding it is
 *      how it stays open.
 */
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import {
  RtpProgrammeLists,
  type RtpProgrammeListEntry,
} from "@/app/(app)/rtp/[rtpCycleId]/_components/rtp-programme-lists";

import { buildProjectFundingStackSummary } from "@/lib/projects/funding";
import { buildRtpPriorityRationale } from "@/lib/rtp/priority-scoring";
import { resolveRtpPriorityCriteria } from "@/lib/rtp/priority-frameworks";
import { RTP_PRIORITY_CRITERIA } from "@/lib/rtp/priority-criteria";

const PLAN = { financial_basis_year: 2026, annual_inflation_rate: null };
const BANDS = [
  { id: "band-1", label: "First ten years", startYear: 2026, endYear: 2035 },
  { id: "band-2", label: "Later years", startYear: 2036, endYear: 2050 },
];

function entry(overrides: Partial<RtpProgrammeListEntry> & { id: string }): RtpProgrammeListEntry {
  return {
    portfolioRole: "constrained",
    horizonBandId: "band-1",
    estimatedCost: 10_000_000,
    costBasisYear: 2026,
    priorityRationale: null,
    project: { id: `p-${overrides.id}`, name: `Project ${overrides.id}`, status: "active", summary: null },
    priority: { summary: { composite: 0, scoredCriteria: 0, tier: "unscored" }, narrative: "" },
    funding: {
      pipelineLabel: "Likely covered",
      pipelineStatus: "likely_covered",
      hasTargetNeed: true,
      committedFundingAmount: 0,
      unfundedAfterLikelyAmount: 0,
    },
    ...overrides,
  };
}

function groupNamed(bandLabel: string, roleLabel: string) {
  const headings = screen.getAllByRole("heading", { level: 3 });
  const heading = headings.find((node) => node.textContent?.includes(bandLabel));
  if (!heading) throw new Error(`No group for band ${bandLabel}`);
  // The <section> wrapping this heading, whose header also carries the role.
  let node: HTMLElement | null = heading.closest("section");
  while (node && !node.textContent?.includes(roleLabel)) node = node.parentElement?.closest("section") ?? null;
  if (!node) throw new Error(`No ${roleLabel} group for band ${bandLabel}`);
  return node;
}

afterEach(() => cleanup());

describe("grouping", () => {
  it("keeps cents in each project and the period subtotal", () => {
    render(<RtpProgrammeLists cycleId="cycle" plan={PLAN} bands={BANDS} readFailed={false}
      entries={[entry({ id: "a", estimatedCost: 250_000.50 }), entry({ id: "b", estimatedCost: 21_360_000 })]} />);
    expect(screen.getByText(/\$250,000\.50/)).toBeInTheDocument();
    expect(screen.getByText(/\$21,610,000\.50 across 2 projects/)).toBeInTheDocument();
  });

  it("adds stored decimal costs without losing the last cent", () => {
    render(<RtpProgrammeLists cycleId="cycle" plan={PLAN} bands={BANDS} readFailed={false}
      entries={[entry({ id: "a", estimatedCost: "99999999999999.99" }), entry({ id: "b", estimatedCost: "0.02" })]} />);
    expect(screen.getByText(/\$99,999,999,999,999\.99/)).toBeInTheDocument();
    expect(screen.getByText(/\$100,000,000,000,000\.01 across 2 projects/)).toBeInTheDocument();
  });

  it("groups by period first and portfolio role second", () => {
    render(
      <RtpProgrammeLists cycleId="cycle-1" plan={PLAN}
        bands={BANDS}
        readFailed={false}
        entries={[
          entry({ id: "a" }),
          entry({ id: "b", horizonBandId: "band-2" }),
          entry({ id: "c", portfolioRole: "illustrative" }),
        ]}
      />
    );

    const headings = screen.getAllByRole("heading", { level: 3 }).map((node) => node.textContent);
    // Band order follows the bands array, not insertion order.
    expect(headings[0]).toContain("First ten years");
    expect(headings[headings.length - 1]).toContain("Later years");
    expect(headings.filter((text) => text?.includes("First ten years"))).toHaveLength(2);
  });

  it("shows a project assigned to no period rather than dropping it", () => {
    render(
      <RtpProgrammeLists cycleId="cycle-1" plan={PLAN}
        bands={BANDS}
        readFailed={false}
        entries={[entry({ id: "orphan", horizonBandId: null })]}
      />
    );

    expect(screen.getByText(/No period assigned/)).toBeInTheDocument();
    expect(screen.getByText("Project orphan")).toBeInTheDocument();
  });
});

describe("subtotals never treat an unpriced project as zero", () => {
  it("reports a whole-group total when every project is priced", () => {
    render(
      <RtpProgrammeLists cycleId="cycle-1" plan={PLAN}
        bands={BANDS}
        readFailed={false}
        entries={[entry({ id: "a", estimatedCost: 10_000_000 }), entry({ id: "b", estimatedCost: 15_000_000 })]}
      />
    );

    expect(screen.getByText("$25,000,000 across 2 projects")).toBeInTheDocument();
  });

  /*
    The period table refuses to add amounts priced in different years. The list
    under it added them: $100 of 2020 and $200 of 2025 read "$300 across 2 projects".
  */
  it.each([
    ["no inflation rate", null],
    ["an inflation rate, because the list prints amounts before escalation", 0.05],
  ])("gives each price year its own subtotal with %s", (_name, rate) => {
    render(
      <RtpProgrammeLists cycleId="cycle-1" plan={{ financial_basis_year: 2025, annual_inflation_rate: rate }}
        bands={BANDS}
        readFailed={false}
        entries={[
          entry({ id: "a", estimatedCost: 200, costBasisYear: 2025 }),
          entry({ id: "b", estimatedCost: "100.10", costBasisYear: 2020 }),
          // No year of its own, so it is priced in the plan's year.
          entry({ id: "c", estimatedCost: "0.25", costBasisYear: null }),
          entry({ id: "d", estimatedCost: null, costBasisYear: null }),
        ]}
      />
    );

    expect(
      screen.getByText("$100.10 in 2020 dollars and $200.25 in 2025 dollars so far, 1 of 4 projects has no cost recorded")
    ).toBeInTheDocument();
    expect(screen.queryByText(/\$300/)).toBeNull();
  });

  it("treats a cost with no price year as the period table does", () => {
    const entries = [
      entry({ id: "a", estimatedCost: 100, costBasisYear: 2020 }),
      entry({ id: "b", estimatedCost: 200, costBasisYear: null }),
    ];
    const list = (rate: number | string | null) => (
      <RtpProgrammeLists cycleId="cycle-1" plan={{ financial_basis_year: null, annual_inflation_rate: rate }}
        bands={BANDS} readFailed={false} entries={entries} />
    );
    const { rerender } = render(list(null));
    expect(screen.getByText("$300 across 2 projects")).toBeInTheDocument();
    rerender(list("0.05"));
    expect(screen.getByText("$100 in 2020 dollars and $200 with no price year across 2 projects")).toBeInTheDocument();
  });

  it("says the total is PARTIAL when one project has no cost", () => {
    render(
      <RtpProgrammeLists cycleId="cycle-1" plan={PLAN}
        bands={BANDS}
        readFailed={false}
        entries={[entry({ id: "a", estimatedCost: 10_000_000 }), entry({ id: "b", estimatedCost: null })]}
      />
    );

    // The number is still shown — it is true as far as it goes — but it is
    // labelled so nobody reads it as the group's cost.
    expect(screen.getByText(/\$10,000,000 so far/)).toBeInTheDocument();
    expect(screen.getByText(/1 of 2 projects has no cost recorded/)).toBeInTheDocument();
  });

  it("never renders $0 for a group where nothing is priced", () => {
    render(
      <RtpProgrammeLists cycleId="cycle-1" plan={PLAN}
        bands={BANDS}
        readFailed={false}
        entries={[entry({ id: "a", estimatedCost: null }), entry({ id: "b", estimatedCost: null })]}
      />
    );

    expect(screen.getByText("No costs recorded for these 2 projects")).toBeInTheDocument();
    expect(screen.queryByText("$0")).not.toBeInTheDocument();
  });

  it("shows a per-project row as 'No cost recorded' rather than a zero", () => {
    render(
      <RtpProgrammeLists cycleId="cycle-1" plan={PLAN} bands={BANDS} readFailed={false} entries={[entry({ id: "a", estimatedCost: null })]} />
    );

    expect(screen.getByText("No cost recorded")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Add the plan cost/ })).toBeNull();
  });

  it("takes a person who may change the plan to where the cost is entered", () => {
    render(
      <RtpProgrammeLists cycleId="cycle-1" plan={PLAN} bands={BANDS} readFailed={false} entries={[entry({ id: "a", estimatedCost: null })]} addProjects={<button>Add projects</button>} />
    );

    expect(screen.getByRole("link", { name: /Add the plan cost for/ })).toHaveAttribute(
      "href",
      expect.stringMatching(/^\/projects\/[^/]+#project-rtp-cost-a$/)
    );
  });
});

describe("the illustrative list is kept apart from the constrained programme", () => {
  it("never sums an illustrative project into the constrained subtotal", () => {
    render(
      <RtpProgrammeLists cycleId="cycle-1" plan={PLAN}
        bands={BANDS}
        readFailed={false}
        entries={[
          entry({ id: "a", estimatedCost: 10_000_000 }),
          entry({ id: "big", portfolioRole: "illustrative", estimatedCost: 900_000_000 }),
        ]}
      />
    );

    const constrained = groupNamed("First ten years", "Constrained");
    expect(within(constrained).getByText("$10,000,000 across 1 project")).toBeInTheDocument();
    // The $900M illustrative project must not appear in the constrained total.
    expect(within(constrained).queryByText(/910,000,000/)).toBeNull();
    expect(within(constrained).queryByText("Project big")).toBeNull();
  });
});

describe("read failures and empties are distinguished", () => {
  it("offers the project list as a spreadsheet file only when there is a list to download", () => {
    const { rerender } = render(
      <RtpProgrammeLists cycleId="cycle-1" plan={PLAN} entries={[entry({ id: "a" })]} bands={BANDS} readFailed={false} />
    );
    const link = screen.getByRole("link", { name: "Download project list (CSV)" });
    expect(link.getAttribute("href")).toBe("/api/rtp-cycles/cycle-1/export?format=csv");
    expect(link.hasAttribute("download")).toBe(true);

    rerender(<RtpProgrammeLists cycleId="cycle-1" plan={PLAN} entries={[]} bands={BANDS} readFailed={false} />);
    expect(screen.queryByRole("link", { name: "Download project list (CSV)" })).toBeNull();

    // A failed read has no list. A file from it would be a second, separate answer.
    rerender(<RtpProgrammeLists cycleId="cycle-1" plan={PLAN} entries={[entry({ id: "a" })]} bands={BANDS} readFailed />);
    expect(screen.queryByRole("link", { name: "Download project list (CSV)" })).toBeNull();
  });

  it("says the lists could not be read, not that the plan has no projects", () => {
    render(<RtpProgrammeLists cycleId="cycle-1" plan={PLAN} bands={BANDS} readFailed entries={[]} />);

    expect(screen.getByText("Project lists unavailable")).toBeInTheDocument();
    expect(screen.queryByText("No projects linked")).toBeNull();
  });

  it("shows the ordinary empty state when the read SUCCEEDED and there is nothing", () => {
    render(<RtpProgrammeLists cycleId="cycle-1" plan={PLAN} bands={BANDS} readFailed={false} entries={[]} />);

    expect(screen.getByText("No projects linked")).toBeInTheDocument();
  });
});

describe("the project's own funding is labelled as a different question", () => {
  it("does not present funding figures as the plan's programmed cost", () => {
    render(
      <RtpProgrammeLists cycleId="cycle-1" plan={PLAN}
        bands={BANDS}
        readFailed={false}
        entries={[
          entry({
            id: "a",
            estimatedCost: 10_000_000,
            funding: {
              pipelineLabel: "Partially covered",
              pipelineStatus: "partially_covered",
              hasTargetNeed: true,
              committedFundingAmount: 3_000_000,
              unfundedAfterLikelyAmount: 7_000_000,
            },
          }),
        ]}
      />
    );

    // Both numbers appear, and the funding pair is explicitly attributed to the
    // PROJECT rather than to this plan — merging them would tell a reader the
    // plan is funded when it is not.
    expect(screen.getByText(/Project funding: \$3,000,000 committed/)).toBeInTheDocument();
    expect(screen.getByText("$10,000,000")).toBeInTheDocument();
  });

  it("says the funding need is not set instead of $0 still to raise", () => {
    const unset = buildProjectFundingStackSummary(null, []);
    render(
      <RtpProgrammeLists cycleId="cycle-1" plan={PLAN}
        bands={BANDS}
        readFailed={false}
        entries={[
          entry({ id: "unset", funding: unset }),
          entry({ id: "covered" }),
          entry({ id: "pursued", funding: buildProjectFundingStackSummary({ funding_need_amount: 100 }, [], [{ decision_state: "pursue", expected_award_amount: 100 }]) }),
          entry({ id: "unpriced", funding: buildProjectFundingStackSummary({ funding_need_amount: 100 }, [], [{ decision_state: "pursue", expected_award_amount: null }]) }),
        ]}
      />
    );

    const row = (name: string) => screen.getByRole("link", { name }).closest("li") as HTMLElement;
    expect(within(row("Project unset")).getByText("Funding need not set")).toBeInTheDocument();
    expect(row("Project unset")).toHaveTextContent("Project funding: $0 committed");
    expect(row("Project unset")).not.toHaveTextContent(/still to raise|unknown/);
    expect(row("Project unpriced")).toHaveTextContent("Possible gap");
    expect(row("Project unpriced")).toHaveTextContent("at most $100 (no amount on 1 pursued call) still to raise");
    expect(row("Project unpriced")).not.toHaveTextContent("being pursued");
    expect(row("Project pursued")).toHaveTextContent("$0 still to raise if the calls being pursued are won, not counting local match");
    // A need that is met really does leave $0.
    expect(row("Project covered")).toHaveTextContent("$0 still to raise");
  });
});

describe("assessment coverage stays beside each programme entry", () => {
  it("shows partial and unrated entries without a lower-priority badge while retaining complete tiers", () => {
    const criteria = resolveRtpPriorityCriteria(null);
    const full = Object.fromEntries(RTP_PRIORITY_CRITERIA.map((criterion) => [criterion.key, 3]));
    render(<RtpProgrammeLists cycleId="cycle-1" plan={PLAN} bands={BANDS} readFailed={false} entries={[
      entry({ id: "partial", priority: buildRtpPriorityRationale({ safety: 2 }, criteria) }),
      entry({ id: "unrated", priorityRationale: "Saved planner rationale" }),
      entry({ id: "complete", priority: buildRtpPriorityRationale(full, criteria) }),
    ]} />);
    expect(screen.getByText("Partial score 11/100 · 1 of 8 criteria rated")).toBeInTheDocument();
    expect(screen.getByText("Unscored · 0 of 8 criteria rated")).toBeInTheDocument();
    expect(screen.getByText("Priority 100/100 (High priority) · 8 of 8 criteria rated")).toBeInTheDocument();
    expect(screen.getByText("Saved planner rationale")).toBeInTheDocument();
    expect(screen.getByText(/Unrated criteria remain unassessed/)).toBeInTheDocument();
    expect(screen.queryByText(/lower priority/i)).toBeNull();
    expect(screen.getByText(/Incomplete assessments follow without a priority ranking/)).toBeInTheDocument();
  });
});
