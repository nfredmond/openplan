import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { EngagementSurveyResults } from "@/components/engagement/survey-results-panel";
import type { SurveyQuestionAggregation } from "@/lib/engagement/survey-responses";

const questions: SurveyQuestionAggregation[] = [
  {
    questionId: "q1",
    questionType: "single_choice",
    family: "choice",
    prompt: "Top priority?",
    answeredCount: 12,
    aggregation: { n: 12, lowN: false, rows: [{ option_id: "a", label: "Bike lane", count: 8, pct: 8 / 12 }, { option_id: "b", label: "Bus stop", count: 4, pct: 4 / 12 }], otherTexts: [] },
  },
  {
    questionId: "q2",
    questionType: "free_text",
    family: "text",
    prompt: "Anything else?",
    answeredCount: 3,
    aggregation: { n: 3, lowN: true, answered: 3, sample: ["More trees please"] },
  },
];

describe("EngagementSurveyResults", () => {
  it("uses the joint row as the denominator and never prints a suppressed margin", () => {
    const { rerender } = render(<EngagementSurveyResults approvedResponseCount={50} questions={[]} comparison={{
      state: "shown", tables: [{ joint: 40, skipped: 10, rowPrompt: "Travel", columnPrompt: "Priority",
        columns: ["Shade", "Shelters"], rows: [{ label: "Bus", counts: [30, 10], total: 40 }] }],
    }} />);
    expect(screen.getByRole("table", { name: /Travel.*Priority/ })).toBeInTheDocument();
    expect(screen.getByText("30 · 75%")).toBeInTheDocument();
    expect(screen.getByText(/40 answered both.*10 skipped/)).toBeInTheDocument();
    rerender(<EngagementSurveyResults approvedResponseCount={50} questions={[]} comparison={{ state: "withheld", tables: [] }} />);
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByText(/protect small groups/)).toBeInTheDocument();
    expect(screen.queryByText("No active survey questions.")).toBeNull();
  });

  it("says how many more responses wait for review, and nothing when none do", () => {
    const { rerender } = render(<EngagementSurveyResults approvedResponseCount={12} waitingForReviewCount={1} questions={[]} />);
    expect(screen.getByText(/12 approved responses\..* 1 more is waiting for review\./)).toBeInTheDocument();

    rerender(<EngagementSurveyResults approvedResponseCount={12} questions={[]} />);
    expect(screen.queryByText(/waiting for review/)).toBeNull();
  });

  it("renders per-question aggregates and says whose answers these are", () => {
    render(<EngagementSurveyResults approvedResponseCount={12} questions={questions} />);
    expect(screen.getByText("Top priority?")).toBeTruthy();
    expect(screen.getByText("Bike lane")).toBeTruthy();
    expect(screen.getByText("Anything else?")).toBeTruthy();
    expect(screen.getByText("More trees please")).toBeTruthy();
    // Still honest that this is not a sample, in words a planner can repeat.
    expect(screen.getByText(/12 approved responses\. These are the people who chose to answer, not a sample of the whole community\./)).toBeTruthy();
  });

  it("warns about too few responses on low-response questions only", () => {
    render(<EngagementSurveyResults approvedResponseCount={12} questions={questions} />);
    // q2 (n=3) gets the warning; q1 (n=12) does not.
    expect(screen.getAllByText("Only 3 responses. Fewer than 10 is too few to show a pattern.")).toHaveLength(1);
  });

  it("renders nothing-but-empty when there are no active questions", () => {
    render(<EngagementSurveyResults approvedResponseCount={5} questions={[]} />);
    expect(screen.getByText("No active survey questions.")).toBeTruthy();
  });

  describe("a planner can read and quote the results without exporting a file", () => {
    const scale = (labels?: string[]): SurveyQuestionAggregation => ({
      questionId: "q3",
      configurationVersionId: "0b9f6a52-3c1d-4e8f-9a7b-5d2c1e0f4a36",
      questionType: "likert",
      family: "scale",
      prompt: "The crossing feels safe.",
      answeredCount: 12,
      aggregation: { n: 12, lowN: false, mean: 3.5, distribution: { 1: 2, 2: 1, 3: 2, 4: 4, 5: 3 }, topBoxPct: 0.25, labels: labels ?? null },
    });
    const written = (count: number, withTexts = true): SurveyQuestionAggregation => {
      const texts = Array.from({ length: count }, (_, i) => `Answer number ${i + 1}`);
      return {
        questionId: "q4",
        configurationVersionId: "0b9f6a52-3c1d-4e8f-9a7b-5d2c1e0f4a36",
        questionType: "free_text",
        family: "text",
        prompt: "What would you change?",
        answeredCount: count,
        aggregation: { n: count, lowN: false, answered: count, sample: texts.slice(0, 10), ...(withTexts ? { texts } : {}) },
      };
    };
    const ranking: SurveyQuestionAggregation = {
      questionId: "q5",
      configurationVersionId: "0b9f6a52-3c1d-4e8f-9a7b-5d2c1e0f4a36",
      questionType: "ranking",
      family: "choice",
      prompt: "Rank these projects.",
      answeredCount: 12,
      aggregation: { n: 12, lowN: false, partialCoverage: true, rows: [{ option_id: "a", label: "Sidewalks", bordaScore: 20, meanRank: 1.4, timesRanked: 12 }] },
    };
    const mapped: SurveyQuestionAggregation = {
      questionId: "q6",
      configurationVersionId: "0b9f6a52-3c1d-4e8f-9a7b-5d2c1e0f4a36",
      questionType: "map_point",
      family: "geo",
      prompt: "Where is it hard to cross?",
      answeredCount: 12,
      aggregation: { n: 12, lowN: false, points: [[0, 0], [1, 1]], clusterCount: 2 },
    };

    it("names scale points the way staff typed them", () => {
      render(
        <EngagementSurveyResults
          approvedResponseCount={12}
          questions={[scale(["Strongly disagree", "Disagree", "Neutral", "Agree", "Strongly agree"])]}
        />
      );

      expect(screen.getByText("1 · Strongly disagree")).toBeTruthy();
      expect(screen.getByText("5 · Strongly agree")).toBeTruthy();
      expect(screen.getByText(/25% chose “Strongly agree”/)).toBeTruthy();
    });

    it("falls back to the number when no labels were typed", () => {
      render(<EngagementSurveyResults approvedResponseCount={12} questions={[scale()]} />);

      expect(screen.getByText("5")).toBeTruthy();
      expect(screen.getByText(/25% chose the highest point/)).toBeTruthy();
    });

    it("shows ten written answers and keeps the rest one click away", () => {
      const { container } = render(<EngagementSurveyResults approvedResponseCount={14} questions={[written(14)]} />);

      const disclosure = container.querySelector("details") as HTMLDetailsElement;
      // Closed until asked for: a long list must not push the next question away.
      expect(disclosure.open).toBe(false);
      expect(within(disclosure).getByText("Show all 14")).toBeTruthy();
      expect(within(disclosure).getAllByRole("listitem", { hidden: true }).map((li) => li.textContent)).toEqual([
        "Answer number 11", "Answer number 12", "Answer number 13", "Answer number 14",
      ]);
      // The first ten sit outside it.
      expect(container.querySelectorAll("li")).toHaveLength(14);
      expect(disclosure.contains(screen.getByText("Answer number 10"))).toBe(false);
    });

    it("offers no disclosure when everything already fits", () => {
      const { container } = render(<EngagementSurveyResults approvedResponseCount={10} questions={[written(10)]} />);

      expect(container.querySelector("details")).toBeNull();
      expect(container.querySelectorAll("li")).toHaveLength(10);
    });

    it("says how many answers are not on the page instead of implying it showed them all", () => {
      const { container } = render(<EngagementSurveyResults approvedResponseCount={503} questions={[written(503)]} />);

      expect(screen.getByText("Show the first 500 of 503")).toBeTruthy();
      expect(container.querySelectorAll("li")).toHaveLength(500);
      expect(screen.getByText("3 more in Export survey answers.")).toBeTruthy();
    });

    it("still counts what it cannot list when a summary carries only the first ten", () => {
      render(<EngagementSurveyResults approvedResponseCount={14} questions={[written(14, false)]} />);

      expect(screen.getByText("4 more in Export survey answers.")).toBeTruthy();
    });

    it("prints no record id and none of the analyst's words", () => {
      const { container } = render(
        <EngagementSurveyResults
          approvedResponseCount={12}
          questions={[
            ...questions.map((q) => ({ ...q, configurationVersionId: "0b9f6a52-3c1d-4e8f-9a7b-5d2c1e0f4a36" })),
            scale(),
            written(14),
            ranking,
            mapped,
            { ...questions[0], questionId: "q7", configurationVersionId: null, interpretationUnavailable: true, aggregation: null },
          ]}
        />
      );

      const text = container.textContent ?? "";
      expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
      expect(text).not.toMatch(/borda|top-box|screening|statistically|Point \d|Historical definition/i);
      // What replaced them says the same thing plainly.
      expect(screen.getByText("A higher score means ranked higher more often.")).toBeTruthy();
      expect(screen.getByText("Score 20 · average rank 1.4")).toBeTruthy();
      expect(screen.getByText("2 mapped points in 2 areas, each about a third of a mile across.")).toBeTruthy();
    });

    it("says when a card holds answers from before the question changed, or after it left the survey", () => {
      render(
        <EngagementSurveyResults
          approvedResponseCount={12}
          questions={[
            { ...questions[0], asked: "now" },
            { ...questions[0], questionId: "q8", prompt: "Top concern?", asked: "changed" },
            { ...questions[0], questionId: "q9", prompt: "Dropped?", asked: "removed" },
          ]}
        />
      );

      expect(screen.getAllByText("Answers from before this question was changed.")).toHaveLength(1);
      expect(screen.getAllByText("This question is no longer on the survey.")).toHaveLength(1);
    });
  });
});
