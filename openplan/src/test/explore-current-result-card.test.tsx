import { fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { describeMovement } from "@/lib/analysis/compare";
import { analysisRunHref } from "@/lib/analysis/run-link";
import { ExploreCurrentResultCard } from "@/app/(app)/explore/_components/explore-current-result-card";
import {
  CORRIDOR_DECISION_USE_STATUS,
  resolveDecisionUseDisclosure,
} from "@/lib/analysis/decision-use";

type Props = ComponentProps<typeof ExploreCurrentResultCard>;

const resultGeojson: GeoJSON.FeatureCollection = {
  type: "FeatureCollection",
  features: [],
};

function buildProps(overrides: Partial<Props> = {}): Props {
  return {
    analysisResult: {
      runId: "run-current",
      title: "Downtown access check",
      createdAt: "2026-04-20T09:00:00.000Z",
      summary: "Downtown access improves under the active corridor package.",
      aiInterpretation: "Treat the score as a planning screen, then verify locally.",
      aiInterpretationSource: "ai",
      geojson: resultGeojson,
      metrics: {
        overallScore: 75,
        accessibilityScore: 78,
        safetyScore: 72,
        equityScore: 74,
      },
    },
    comparisonActive: false,
    currentRunTitle: "Downtown access check",
    currentRunTimestampLabel: "Apr 20, 2026, 9:00 AM",
    currentRunNarrativeLabel: "AI-assisted",
    currentRunMapContextLabel: "Captured",
    currentMapViewSummary: [
      { label: "Crash layer", value: "Fatal crashes visible" },
      { label: "Tract metric", value: "Minority share" },
    ],
    resultScoreTiles: [
      { label: "Access", value: "78", note: "Transit access score." },
      { label: "Safety", value: "72", note: "Crash safety score." },
    ],
    resultStatusBadges: [{ label: "High confidence", tone: "success" }],
    // Built by the real resolver from the real persisted field, not described —
    // a hand-written disclosure would prove only that the card renders strings.
    decisionUse: resolveDecisionUseDisclosure({ decisionUseStatus: CORRIDOR_DECISION_USE_STATUS }),
    sourceTransparency: [
      {
        key: "census",
        label: "Census / ACS 5-Year",
        status: "Available",
        detail: "ACS tract inputs are present.",
        tone: "success",
      },
    ],
    sourceReviewCount: 0,
    comparisonMovement: describeMovement([]),
    comparisonMapView: { label: "Map settings match", tone: "success" },
    onExportMetrics: vi.fn(),
    onExportGeojson: vi.fn(),
    ...overrides,
  };
}

describe("ExploreCurrentResultCard", () => {
  it("renders the standalone deterministic fallback posture when map context is pending", () => {
    render(
      <ExploreCurrentResultCard
        {...buildProps({
          analysisResult: {
            runId: "run-fallback",
            summary: "Fallback summary is still reviewable.",
            aiInterpretationSource: "fallback",
            geojson: resultGeojson,
            metrics: {
              accessibilityScore: 61,
              safetyScore: 58,
              equityScore: 63,
            },
          },
          currentRunTitle: "Untitled run",
          currentRunTimestampLabel: "Time unavailable",
          currentRunNarrativeLabel: "Fallback",
          currentRunMapContextLabel: "Pending",
          currentMapViewSummary: [],
          resultStatusBadges: [{ label: "Needs review", tone: "warning" }],
          sourceReviewCount: 1,
          sourceTransparency: [
            {
              key: "ai",
              label: "Narrative source",
              status: "Fallback",
              detail: "AI interpretation was unavailable for this run.",
              tone: "warning",
            },
          ],
        })}
      />
    );

    expect(screen.getByRole("heading", { level: 2, name: "Current result" })).toBeInTheDocument();
    expect(screen.getByText("Standalone review")).toBeInTheDocument();
    expect(screen.getByText("Narrative written without AI")).toBeInTheDocument();
    expect(screen.getByText("Map settings not saved")).toBeInTheDocument();
    expect(screen.getByText("None saved")).toBeInTheDocument();
    expect(screen.getByText("Narrative: Fallback")).toBeInTheDocument();
    expect(screen.getByText("1 item to review")).toBeInTheDocument();
    expect(screen.getByText("Fallback summary is still reviewable.")).toBeInTheDocument();
    expect(screen.queryByText("AI interpretation")).not.toBeInTheDocument();
    expect(screen.queryByText(/Operator-facing/)).not.toBeInTheDocument();
  });

  it("asks for a person's review when AI wrote part of the summary", () => {
    render(<ExploreCurrentResultCard {...buildProps()} />);

    expect(screen.getByText(/AI wrote part of this summary\. A person must review it before it is shared\./)).toBeInTheDocument();
    expect(screen.queryByText(/Operator-facing/)).not.toBeInTheDocument();
  });

  it("shows an Estimated badge and explanation on tiles backed by fallback sources", () => {
    render(
      <ExploreCurrentResultCard
        {...buildProps({
          resultScoreTiles: [
            { label: "Access", value: "78", note: "Transit access score." },
            {
              label: "Safety",
              value: "72",
              note: "Crash safety score.",
              estimated: true,
              estimatedNote: "Crash source API unavailable, area-based estimate.",
            },
          ],
        })}
      />
    );

    expect(screen.getByText("Estimated")).toBeInTheDocument();
    expect(screen.getByText("Estimated")).toHaveAttribute(
      "title",
      "Crash source API unavailable, area-based estimate."
    );
    expect(screen.getByText("Crash source API unavailable, area-based estimate.")).toBeInTheDocument();
  });

  it("surfaces paired comparison context and dispatches export callbacks", () => {
    const onExportMetrics = vi.fn();
    const onExportGeojson = vi.fn();

    render(
      <ExploreCurrentResultCard
        {...buildProps({
          comparisonActive: true,
          comparisonMovement: describeMovement([{ delta: 2 }, { delta: 0 }, { delta: null }]),
          comparisonMapView: { label: "2 map settings differ", tone: "warning" },
          onExportMetrics,
          onExportGeojson,
        })}
      />
    );

    expect(screen.getByText("Paired with baseline")).toBeInTheDocument();
    expect(screen.getByText("1 of 2 compared figures changed")).toBeInTheDocument();
    expect(screen.getByText("2 map settings differ")).toBeInTheDocument();
    expect(screen.getByText("2 settings")).toBeInTheDocument();
    expect(screen.getByText("Source checks look good")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Export Metrics CSV" }));
    fireEvent.click(screen.getByRole("button", { name: "Export Result GeoJSON" }));

    expect(onExportMetrics).toHaveBeenCalledTimes(1);
    expect(onExportGeojson).toHaveBeenCalledTimes(1);
  });

  it("answers a project-effect question without presenting current conditions as a forecast", () => {
    render(<ExploreCurrentResultCard {...buildProps({ projectId: "project-1" })} />);

    expect(screen.getByText("Project question and screening limits")).toBeInTheDocument();
    expect(screen.getByText(/not measured by this run\. these are current conditions/i)).toBeInTheDocument();
    expect(screen.getByText(/cannot be determined from a current-conditions screen/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /start the guided baseline-versus-build setup/i })).toHaveAttribute(
      "href",
      "/models?projectId=project-1",
    );
  });

  it("does not offer a project comparison when the run is not attached to a project", () => {
    render(<ExploreCurrentResultCard {...buildProps({ projectId: null })} />);
    expect(screen.queryByTestId("project-effect-answer")).not.toBeInTheDocument();
  });

  it("shows no AI box when the saved text is only the computed summary again", () => {
    const { analysisResult } = buildProps();
    const { rerender } = render(<ExploreCurrentResultCard {...buildProps()} />);
    expect(screen.getByText("AI interpretation")).toBeInTheDocument();
    rerender(
      <ExploreCurrentResultCard
        {...buildProps({ analysisResult: { ...analysisResult, aiInterpretation: analysisResult.summary, aiInterpretationSource: "summary-fallback" } })}
      />
    );
    expect(screen.queryByText("AI interpretation")).not.toBeInTheDocument();
    expect(screen.getAllByText(analysisResult.summary)).toHaveLength(1);
  });

  describe("opened from a link to the run's result", () => {
    afterEach(() => window.history.replaceState(null, "", "/"));

    it("puts the reader on the result", () => {
      window.history.replaceState(null, "", analysisRunHref("run-current"));
      const { container } = render(<ExploreCurrentResultCard {...buildProps()} />);
      expect(container.querySelector("#analysis-run-result")).toHaveFocus();
    });

    it("leaves focus alone when no link asked for the result", () => {
      window.history.replaceState(null, "", "/explore?runId=run-current");
      render(<ExploreCurrentResultCard {...buildProps()} />);
      expect(document.body).toHaveFocus();
    });
  });
});
