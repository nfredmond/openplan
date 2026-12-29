import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { RtpCycleOverviewSummary } from "@/app/(app)/rtp/[rtpCycleId]/_components/rtp-cycle-overview-summary";
import { RtpCyclePhaseControls } from "@/components/rtp/rtp-cycle-phase-controls";
import { buildRtpCycleReadiness, buildRtpCycleWorkflowSummary, planReviewNow } from "@/lib/rtp/catalog";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const INTERNAL_WORDS = /_|\b(seeded|shell|preset|posture|phase default|records?|cycle-level|portfolio)\b/i;

describe("the regional plan overview", () => {
  it("names the phase in words when linked reports can be reset", () => {
    render(
      <RtpCyclePhaseControls
        cycle={{ id: "cycle-1", status: "public_review" }}
        linkedPacketReports={[{ id: "report-1", title: "Board report" }]}
      />
    );

    expect(document.querySelector(".module-section-description")).toBeNull();
    expect(screen.getByText("Recommended report sections").nextElementSibling).toHaveTextContent("Public Review");
    expect(screen.getByRole("checkbox", { name: /Reset linked reports to the recommended sections/ })).toBeChecked();
    expect(document.body).not.toHaveTextContent(/public_review|preset|phase default/);

    fireEvent.change(screen.getByRole("combobox"), { target: { value: "adopted" } });
    expect(screen.getByText("Recommended report sections").nextElementSibling).toHaveTextContent("Adopted");
  });

  it.each(["draft", "public_review", "adopted"])("summarizes a %s plan without internal words", (status) => {
    const cycle = {
      geography_label: "Example region",
      horizon_start_year: 2027,
      horizon_end_year: 2050,
      adoption_target_date: "2027-06-16",
      public_review_open_at: "2026-12-14",
      public_review_close_at: "2027-02-12",
    };
    const readiness = buildRtpCycleReadiness({
      geographyLabel: cycle.geography_label,
      horizonStartYear: cycle.horizon_start_year,
      horizonEndYear: cycle.horizon_end_year,
      adoptionTargetDate: cycle.adoption_target_date,
      publicReviewOpenAt: cycle.public_review_open_at,
      publicReviewCloseAt: cycle.public_review_close_at,
    });
    const overview = (gapCountAtMost: boolean, projectLinkCount = 9) => (
      <RtpCycleOverviewSummary
        chaptersState="ok"
        chapterCount={7}
        chapterReadyForReviewCount={2}
        chapterCompleteCount={4}
        projectLinksState="ok"
        projectLinkCount={projectLinkCount}
        fundingReadFailed={false}
        fundedProjectCount={0}
        likelyCoveredProjectCount={0}
        unfundedProjectCount={2}
        gapCountAtMost={gapCountAtMost}
        needNotSetProjectCount={7}
        scenarioComparisonState="ok"
        scenarioComparisonIndicatorCount={0}
        scenarioComparisonReadyCount={0}
        workflow={buildRtpCycleWorkflowSummary({ status, readiness, reviewNow: planReviewNow({ status }, { calendar: null, campaigns: [] }) })}
        cycle={cycle}
        calendar={{ timeZone: "UTC", source: "workspace_setting" }}
      />
    );
    const { container, rerender } = render(overview(true));
    expect(container).toHaveTextContent("0 more likely covered, at most 2 with a gap, 7 with no funding need set.");
    rerender(overview(false));
    expect(container).toHaveTextContent("0 more likely covered, 2 with a gap, 7 with no funding need set.");
    // A project whose award cannot be compared is in none of the other groups.
    rerender(overview(false, 10));
    expect(container).toHaveTextContent("0 more likely covered, 2 with a gap, 7 with no funding need set, 1 not assessed.");
    expect(container.textContent).not.toMatch(INTERNAL_WORDS);
  });

  it.each([
    [2027, 3],
    // Every detail missing: the list must not stop short of the count.
    [null, 4],
  ])("counts missing plan details in the summary and names each one once", (horizonStartYear, missing) => {
    const readiness = buildRtpCycleReadiness({
      geographyLabel: null,
      horizonStartYear,
      horizonEndYear: 2050,
      adoptionTargetDate: null,
      publicReviewOpenAt: null,
      publicReviewCloseAt: null,
    });
    const workflow = buildRtpCycleWorkflowSummary({
      status: "draft", readiness, reviewNow: planReviewNow({ status: "draft" }, { calendar: null, campaigns: [] }),
    });

    expect(workflow.detail).toBe(`${missing} of 4 plan details still missing.`);
    expect(new Set(workflow.actionItems).size).toBe(missing);
    expect(workflow.actionItems).not.toContain(workflow.detail);
  });

  it("lists for a draft only the steps a read found still to do", () => {
    const readiness = buildRtpCycleReadiness({
      geographyLabel: "Region", horizonStartYear: 2027, horizonEndYear: 2050, adoptionTargetDate: "2027-03-15",
      publicReviewOpenAt: "2027-01-01T00:00:00Z", publicReviewCloseAt: "2027-02-01T00:00:00Z",
    });
    const steps = (done?: Parameters<typeof buildRtpCycleWorkflowSummary>[0]["done"]) =>
      buildRtpCycleWorkflowSummary({ status: "draft", readiness, done, reviewNow: planReviewNow({ status: "draft", public_review_open_at: "2099-01-01" }, { calendar: null, campaigns: [] }) }).actionItems;
    expect(steps({ projects: false, chapters: false, engagement: false })).toEqual(["Link projects.", "Start the chapters.", "Link a campaign to this plan."]);
    expect(steps({ projects: true, chapters: true, engagement: false })).toEqual(["Link a campaign to this plan."]);
    expect(steps({ projects: true, chapters: true, engagement: true })).toEqual([]);
    // A fact nobody read is not a step to do.
    expect(steps({ projects: undefined, chapters: false })).toEqual(["Start the chapters."]);
    expect(steps()).toEqual([]);
  });
});
