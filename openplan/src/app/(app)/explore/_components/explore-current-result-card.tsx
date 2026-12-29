"use client";

import { useEffect } from "react";
import Link from "next/link";
import {
  CORRIDOR_ANALYSIS_DOES_NOT_ANSWER,
  CORRIDOR_ANALYSIS_TRAFFIC_HREF,
} from "@/lib/analysis/what-this-answers";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/ui/status-badge";
import type { ComparisonMovement } from "@/lib/analysis/compare";
import type { DecisionUseDisclosure } from "@/lib/analysis/decision-use";
import { scoreWithheldReason } from "@/lib/analysis/score-presentation";
import { ANALYSIS_RUN_RESULT_ANCHOR } from "@/lib/analysis/run-link";
import { focusAnchor } from "@/lib/ui/focus-anchor";
import type { StatusTone } from "@/lib/ui/status";
import type { AnalysisResult } from "./_types";
import { withPlanningContext } from "@/lib/projects/planning-context";
import type {
  MapViewSummaryItem,
  ResultScoreTile,
  ResultStatusBadge,
  SourceTransparency,
} from "./explore-results-types";

type ExploreCurrentResultCardProps = {
  analysisResult: AnalysisResult;
  comparisonActive: boolean;
  currentRunTitle: string;
  currentRunTimestampLabel: string;
  currentRunNarrativeLabel: string;
  currentRunMapContextLabel: string;
  currentMapViewSummary: MapViewSummaryItem[];
  /** How far this run may be carried into a decision — rendered as visible text. */
  decisionUse: DecisionUseDisclosure;
  resultScoreTiles: ResultScoreTile[];
  resultStatusBadges: ResultStatusBadge[];
  sourceTransparency: SourceTransparency[];
  sourceReviewCount: number;
  comparisonMovement: ComparisonMovement;
  comparisonMapView: { label: string; tone: StatusTone };
  onExportMetrics: () => void;
  onExportGeojson: () => void;
  projectId?: string | null;
};

export function ExploreCurrentResultCard({
  analysisResult,
  comparisonActive,
  currentRunTitle,
  currentRunTimestampLabel,
  currentRunNarrativeLabel,
  currentRunMapContextLabel,
  currentMapViewSummary,
  decisionUse,
  resultScoreTiles,
  resultStatusBadges,
  sourceTransparency,
  sourceReviewCount,
  comparisonMovement,
  comparisonMapView,
  onExportMetrics,
  onExportGeojson,
  projectId = null,
}: ExploreCurrentResultCardProps) {
  // A link to a saved run names this card, which is not on the page until the run has been read.
  useEffect(() => {
    if (window.location.hash !== `#${ANALYSIS_RUN_RESULT_ANCHOR}`) return;
    const card = document.getElementById(ANALYSIS_RUN_RESULT_ANCHOR);
    if (!card) return;
    focusAnchor(card);
    // jsdom has no scrollIntoView; a browser always does.
    card.scrollIntoView?.({ block: "start" });
  }, []);

  return (
    <Card
      id={ANALYSIS_RUN_RESULT_ANCHOR}
      className={[
        "analysis-explore-surface analysis-explore-surface-current scroll-mt-24",
        comparisonActive ? "is-paired" : "",
      ].join(" ")}
    >
      <CardHeader className="gap-3 border-b border-border px-6 py-5">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge tone={comparisonActive ? "warning" : "neutral"}>
            {comparisonActive ? "Paired with baseline" : "Standalone review"}
          </StatusBadge>
          <StatusBadge tone={analysisResult.aiInterpretationSource === "ai" ? "info" : "warning"}>
            {analysisResult.aiInterpretationSource === "ai" ? "AI-assisted narrative" : "Narrative written without AI"}
          </StatusBadge>
          <StatusBadge tone={currentMapViewSummary.length > 0 ? "success" : "neutral"}>
            {currentMapViewSummary.length > 0 ? "Map settings saved" : "Map settings not saved"}
          </StatusBadge>
        </div>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <CardTitle className="text-[1.05rem] font-semibold text-foreground"><h2 className="min-w-0 [overflow-wrap:anywhere]">Current result</h2></CardTitle>
            {comparisonActive || analysisResult.aiInterpretationSource === "ai" ? (
              <CardDescription className="max-w-xl text-sm leading-6 text-muted-foreground">
                {comparisonActive
                  ? "The active run stays paired with the pinned baseline below so the comparison stays easy to follow."
                  : "AI wrote part of this summary. A person must review it before it is shared."}
              </CardDescription>
            ) : null}
          </div>
          <div className="analysis-run-identity-panel is-current">
            <p className="analysis-run-identity-eyebrow">Active run</p>
            <p className="analysis-run-identity-title">{currentRunTitle}</p>
            <p className="analysis-run-identity-meta">{currentRunTimestampLabel}</p>
            <p className="analysis-run-identity-record">{analysisResult.runId}</p>
            <div className="analysis-run-identity-chip-row">
              <span className="analysis-run-identity-chip">Narrative: {currentRunNarrativeLabel}</span>
              <span className="analysis-run-identity-chip">Map settings: {currentRunMapContextLabel}</span>
            </div>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4 px-6 py-5">
        {comparisonActive ? (
          <div className="analysis-run-pair-bridge">
            <div>
              <p className="analysis-run-pair-bridge-label">Current and baseline context</p>
              <p className="analysis-run-pair-bridge-copy">
                Review identity, capture timing, and map posture in one pass before reading the comparison board. The current result stays live; the baseline stays pinned.
              </p>
            </div>
            <div className="analysis-run-pair-bridge-badges">
              <StatusBadge tone={comparisonMovement.changed > 0 ? "info" : "neutral"}>{comparisonMovement.label}</StatusBadge>
              <StatusBadge tone={comparisonMapView.tone}>{comparisonMapView.label}</StatusBadge>
            </div>
          </div>
        ) : null}

        <div className="rounded-[0.75rem] border border-border bg-foreground/[0.04] p-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="max-w-[16rem]">
              <p className="text-label font-semibold text-[color:var(--accent-2)]">Current run status</p>
              <p className="mt-3 text-4xl font-semibold text-foreground">
                {typeof analysisResult.metrics.overallScore === "number" ? analysisResult.metrics.overallScore : "Withheld"}
              </p>
              <p className="mt-2 text-sm text-muted-foreground">
                {typeof analysisResult.metrics.overallScore === "number"
                  ? "OpenPlan screening composite. No qualitative score bands have been validated."
                  : scoreWithheldReason(analysisResult.metrics, "overallScore") ?? "Composite overall score is withheld because required source evidence is unavailable; supported component evidence remains below."}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {resultStatusBadges.map((item) => (
                <StatusBadge key={item.label} tone={item.tone} title={item.title}>
                  {item.label}
                </StatusBadge>
              ))}
            </div>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {resultScoreTiles.map((item) => (
              <div
                key={item.label}
                className={[
                  "rounded-[0.5rem] border border-border bg-foreground/[0.04] p-4 ",
                  item.emphasis ? "sm:col-span-2 bg-[linear-gradient(180deg,rgba(34,197,94,0.12),rgba(255,255,255,0.035))]" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-label font-semibold text-muted-foreground">{item.label}</p>
                  {item.estimated ? (
                    <StatusBadge tone="warning" title={item.estimatedNote}>
                      Estimated
                    </StatusBadge>
                  ) : null}
                </div>
                <p className="mt-2 text-3xl font-semibold text-foreground">{item.value}</p>
                <p className="mt-2 text-xs leading-5 text-muted-foreground">{item.note}</p>
                {item.estimated && item.estimatedNote ? (
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">{item.estimatedNote}</p>
                ) : null}
              </div>
            ))}
          </div>

          {/*
            The run's decision-use boundary, in visible text rather than only a
            badge tooltip. It sits directly under the scores because it is the
            sentence that bounds them: the scores are a screen, and the one thing
            a planner must not do is carry a screen into a determination.
          */}
          <div className="mt-4 rounded-[0.5rem] border border-amber-300/20 bg-amber-400/[0.06] px-4 py-3">
            <p className="text-label font-semibold text-status-warn">
              {decisionUse.label}
            </p>
            <p className="mt-2 text-xs leading-5 text-foreground">{decisionUse.detail}</p>
            {/*
              WHAT THIS RESULT IS NOT, beside the result rather than in help.

              A tester ran this to answer "how much traffic and how much
              driving", read scores for accessibility, safety and equity, and had
              to work out for themselves that the question had not been answered.
              Saying it here costs one sentence; not saying it cost them the job.
            */}
            <p className="mt-2 text-xs leading-5 text-foreground">
              {CORRIDOR_ANALYSIS_DOES_NOT_ANSWER}{" "}
              <Link
                href={withPlanningContext(CORRIDOR_ANALYSIS_TRAFFIC_HREF, projectId)}
                className="underline underline-offset-2"
              >
                Run a travel model
              </Link>
              .
            </p>
            {projectId ? (
              <div className="mt-4 border-t border-amber-200/15 pt-4" data-testid="project-effect-answer">
                <p className="text-label font-semibold text-status-warn">
                  Project question and screening limits
                </p>
                <dl className="mt-3 grid gap-3 sm:grid-cols-3">
                  <div>
                    <dt className="text-xs font-semibold text-foreground">Traffic after the build</dt>
                    <dd className="mt-1 text-xs leading-5 text-muted-foreground">
                      Not measured by this run. These are current conditions, not a project forecast.
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold text-foreground">Change in miles driven</dt>
                    <dd className="mt-1 text-xs leading-5 text-muted-foreground">
                      Not measured by this run. No checked baseline-versus-build result is attached.
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold text-foreground">Whether benefits justify cost</dt>
                    <dd className="mt-1 text-xs leading-5 text-muted-foreground">
                      Cannot be determined from a current-conditions screen. Do not treat the scores below as project benefits.
                    </dd>
                  </div>
                </dl>
                <Link
                  href={withPlanningContext(CORRIDOR_ANALYSIS_TRAFFIC_HREF, projectId)}
                  className="mt-3 inline-flex text-xs font-semibold text-status-warn underline underline-offset-2"
                >
                  Start the guided baseline-versus-build setup
                </Link>
              </div>
            ) : null}
          </div>
        </div>

        <div className="rounded-[0.5rem] border border-border bg-black/15 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-label font-semibold text-muted-foreground">Output actions</h3>
              <p className="mt-2 text-sm text-muted-foreground">
                Export the numeric record or geometry package for audit, sharing, or downstream reporting.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={onExportMetrics}>
                Export Metrics CSV
              </Button>
              <Button type="button" variant="outline" onClick={onExportGeojson}>
                Export Result GeoJSON
              </Button>
            </div>
          </div>
        </div>

        <div className="rounded-[0.5rem] border border-border bg-foreground/[0.04] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-label font-semibold text-muted-foreground">Map review context</h3>
              <p className="mt-2 text-sm text-muted-foreground">
                The map layers and filters used with this result.
              </p>
            </div>
            <StatusBadge tone={currentMapViewSummary.length > 0 ? "success" : "neutral"}>
              {currentMapViewSummary.length > 0 ? `${currentMapViewSummary.length} settings` : "None saved"}
            </StatusBadge>
          </div>
          {currentMapViewSummary.length > 0 ? (
            <div className="analysis-context-summary-grid mt-4">
              {currentMapViewSummary.map((item) => (
                <div key={`${item.label}-${item.value}`} className="analysis-context-summary-row">
                  <p className="analysis-context-summary-label">{item.label}</p>
                  <p className="analysis-context-summary-value">{item.value}</p>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-4 text-xs text-muted-foreground">
              OpenPlan will preserve the active map-view context once those settings are saved on the run record.
            </p>
          )}
        </div>

        <div className="grid gap-3">
          <div className="rounded-[0.5rem] border border-border bg-foreground/[0.04] p-4">
            <h3 className="text-label font-semibold text-muted-foreground">Summary brief</h3>
            <p className="mt-3 text-sm leading-6 text-foreground">{analysisResult.summary}</p>
          </div>

          {analysisResult.aiInterpretationSource === "ai" && analysisResult.aiInterpretation ? (
            <div className="rounded-[0.5rem] border border-[color:color-mix(in_srgb,var(--accent-2)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--accent-2)_8%,var(--panel-solid))] p-4 ">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-label font-semibold text-[color:var(--accent-2)]">AI interpretation</p>
                <StatusBadge tone="info">Human review required</StatusBadge>
              </div>
              <p className="mt-3 text-sm leading-6 text-foreground">{analysisResult.aiInterpretation}</p>
            </div>
          ) : null}
        </div>

        <div className="rounded-[0.5rem] border border-border bg-foreground/[0.04] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-label font-semibold text-muted-foreground">Data source checks</h3>
              <p className="mt-2 text-sm text-muted-foreground">Review source quality, fallback behavior, and narrative inputs before sharing results.</p>
            </div>
            <StatusBadge tone={sourceReviewCount > 0 ? "warning" : "success"}>
              {sourceReviewCount > 0 ? `${sourceReviewCount} ${sourceReviewCount === 1 ? "item" : "items"} to review` : "Source checks look good"}
            </StatusBadge>
          </div>
          <div className="mt-4 space-y-3">
            {sourceTransparency.map((item) => (
              <div key={item.key} className="rounded-[0.5rem] border border-border bg-black/18 px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium text-foreground">{item.label}</p>
                  <StatusBadge tone={item.tone}>{item.status}</StatusBadge>
                </div>
                <p className="mt-2 text-xs leading-5 text-muted-foreground">{item.detail}</p>
              </div>
            ))}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
