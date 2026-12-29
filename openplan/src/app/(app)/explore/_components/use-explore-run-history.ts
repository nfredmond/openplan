"use client";

import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { withPresentedHeadlineScores } from "@/lib/analysis/score-presentation";
import { presentRunSummary } from "@/lib/analysis/run-summary-presentation";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { fetchStoredRun } from "@/components/runs/fetch-stored-run";
import { describeReadFailure } from "@/lib/http/request-failure";
import type { Run } from "@/components/runs/RunHistory";
import {
  normalizeMapViewState,
  type CrashSeverityFilter,
  type CrashUserFilter,
} from "@/lib/analysis/map-view-state";
import { stripFactCitationTokens } from "@/lib/grants/narrative-grounding";
import type { AnalysisResult, CorridorGeometry, TractMetric } from "./_types";

type UseExploreRunHistoryParams = {
  workspaceId: string;
  analysisResult: AnalysisResult | null;
  setAnalysisResult: Dispatch<SetStateAction<AnalysisResult | null>>;
  setQueryText: Dispatch<SetStateAction<string>>;
  setSelectedProjectId: Dispatch<SetStateAction<string>>;
  setCorridorGeojson: Dispatch<SetStateAction<CorridorGeometry | null>>;
  setError: Dispatch<SetStateAction<string>>;
  setTractMetric: Dispatch<SetStateAction<TractMetric>>;
  setShowTracts: Dispatch<SetStateAction<boolean>>;
  setShowCrashes: Dispatch<SetStateAction<boolean>>;
  setCrashSeverityFilter: Dispatch<SetStateAction<CrashSeverityFilter>>;
  setCrashUserFilter: Dispatch<SetStateAction<CrashUserFilter>>;
  setActiveDatasetOverlayId: Dispatch<SetStateAction<string | null>>;
};

type UseExploreRunHistoryResult = {
  comparisonRun: Run | null;
  loadRun: (run: Run) => void;
  compareRun: (run: Run) => void;
  clearComparison: () => void;
};

export function useExploreRunHistory({
  workspaceId,
  analysisResult,
  setAnalysisResult,
  setQueryText,
  setSelectedProjectId,
  setCorridorGeojson,
  setError,
  setTractMetric,
  setShowTracts,
  setShowCrashes,
  setCrashSeverityFilter,
  setCrashUserFilter,
  setActiveDatasetOverlayId,
}: UseExploreRunHistoryParams): UseExploreRunHistoryResult {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const runDeepLinkAppliedRef = useRef(false);
  const [isApplyingRunDeepLink, setIsApplyingRunDeepLink] = useState(
    () => Boolean(searchParams.get("runId") || searchParams.get("baselineRunId")),
  );
  const [comparisonRun, setComparisonRun] = useState<Run | null>(null);

  const loadRun = useCallback(
    (run: Run) => {
      setQueryText(run.query_text);
      setSelectedProjectId(run.project_id ?? "");

      if (run.corridor_geojson) {
        setCorridorGeojson(run.corridor_geojson as CorridorGeometry);
      }

      if (!run.metrics || !run.result_geojson || !run.summary_text) {
        setError("Selected run is missing result data and cannot be loaded.");
        return;
      }

      setComparisonRun((current) => (current?.id === run.id ? null : current));
      setError("");

      // Withheld scores are null here, as they are in reports. The stored run
      // is not changed; only map view state is ever written back.
      const runMetrics = withPresentedHeadlineScores(
        run.metrics as AnalysisResult["metrics"] & Record<string, unknown>,
      ) as AnalysisResult["metrics"];
      const persistedMapViewState = normalizeMapViewState(runMetrics?.mapViewState);

      if (persistedMapViewState?.tractMetric) setTractMetric(persistedMapViewState.tractMetric);
      if (typeof persistedMapViewState?.showTracts === "boolean") setShowTracts(persistedMapViewState.showTracts);
      if (typeof persistedMapViewState?.showCrashes === "boolean") setShowCrashes(persistedMapViewState.showCrashes);
      if (persistedMapViewState?.crashSeverityFilter) setCrashSeverityFilter(persistedMapViewState.crashSeverityFilter);
      if (persistedMapViewState?.crashUserFilter) setCrashUserFilter(persistedMapViewState.crashUserFilter);
      if (persistedMapViewState?.activeDatasetOverlayId !== undefined) {
        setActiveDatasetOverlayId(persistedMapViewState.activeDatasetOverlayId ?? null);
      }

      setAnalysisResult({
        runId: run.id,
        projectId: run.project_id ?? null,
        title: run.title,
        createdAt: run.created_at,
        metrics: runMetrics,
        geojson: run.result_geojson,
        // Saved prose that states a score the rule withholds is withheld with
        // a reason, as it is in reports. Judged on the stored metrics.
        summary: presentRunSummary(run.summary_text, run.metrics as Record<string, unknown>).text,
        // Withheld with the summary when it states a score the rule withholds;
        // the summary's notice says why.
        aiInterpretation:
          run.ai_interpretation &&
          !presentRunSummary(run.ai_interpretation, run.metrics as Record<string, unknown>).withheld
            ? stripFactCitationTokens(run.ai_interpretation)
            : undefined,
        aiInterpretationSource:
          (typeof runMetrics.aiInterpretationSource === "string" && runMetrics.aiInterpretationSource) ||
          (typeof runMetrics.dataQuality?.aiInterpretationSource === "string" && runMetrics.dataQuality?.aiInterpretationSource) ||
          (run.ai_interpretation ? "ai" : "fallback"),
      });
    },
    [
      setActiveDatasetOverlayId,
      setAnalysisResult,
      setCorridorGeojson,
      setCrashSeverityFilter,
      setCrashUserFilter,
      setError,
      setQueryText,
      setSelectedProjectId,
      setShowCrashes,
      setShowTracts,
      setTractMetric,
    ]
  );

  useEffect(() => {
    if (!workspaceId || runDeepLinkAppliedRef.current) {
      return;
    }

    const requestedRunId = searchParams.get("runId");
    const requestedBaselineRunId = searchParams.get("baselineRunId");

    if (!requestedRunId && !requestedBaselineRunId) {
      runDeepLinkAppliedRef.current = true;
      setIsApplyingRunDeepLink(false);
      return;
    }

    runDeepLinkAppliedRef.current = true;

    const applyRunDeepLink = async () => {
      try {
        const baselineRunId = requestedBaselineRunId === requestedRunId ? null : requestedBaselineRunId;
        const [currentRead, baselineRead] = await Promise.allSettled([
          requestedRunId ? fetchStoredRun(workspaceId, requestedRunId) : null,
          baselineRunId ? fetchStoredRun(workspaceId, baselineRunId) : null,
        ]);

        if (currentRead.status === "rejected") throw currentRead.reason;
        if (requestedRunId) {
          if (!currentRead.value) {
            throw new Error("The run in this link was not found in this workspace.");
          }

          loadRun(currentRead.value);
        }

        // A baseline that did not open never costs the planner the run itself.
        if (baselineRead.status === "rejected") {
          setError("The baseline run in this link could not be loaded. Choose one from the run history.");
        } else if (baselineRead.value) {
          setComparisonRun(baselineRead.value);
        } else if (baselineRunId) {
          setError("The baseline run in this link was not found. Choose another from the run history.");
        }
      } catch (deepLinkError) {
        setError(describeReadFailure(deepLinkError, "open the run in this link"));
      } finally {
        setIsApplyingRunDeepLink(false);
      }
    };

    void applyRunDeepLink();
  }, [loadRun, searchParams, setError, workspaceId]);

  const compareRun = useCallback(
    (run: Run) => {
      if (!analysisResult) {
        setError("Load or run an analysis first, then choose a comparison run.");
        return;
      }

      if (run.id === analysisResult.runId) {
        setError("Choose a different run to compare.");
        return;
      }

      if (!run.metrics) {
        setError("Selected run has no metrics available for comparison.");
        return;
      }

      setError("");
      setComparisonRun(run);
    },
    [analysisResult, setError]
  );

  const clearComparison = useCallback(() => {
    setError("");
    setComparisonRun(null);
  }, [setError]);

  useEffect(() => {
    // Do not erase a requested run before the asynchronous history read has a
    // chance to restore it. Both effects run after the same initial render;
    // the old URL-sync effect deleted runId while the read was still in flight.
    if (isApplyingRunDeepLink) return;

    const nextParams = new URLSearchParams(searchParams.toString());
    const currentRunId = analysisResult?.runId ?? null;
    const baselineRunId = comparisonRun?.id ?? null;
    const currentProjectId = analysisResult?.projectId ?? null;

    if (currentRunId) {
      nextParams.set("runId", currentRunId);
    } else {
      nextParams.delete("runId");
    }

    if (baselineRunId) {
      nextParams.set("baselineRunId", baselineRunId);
    } else {
      nextParams.delete("baselineRunId");
    }

    // Once a saved run is loaded, its database attribution becomes the URL
    // context. Before any run is loaded, leave an explicitly opened projectId
    // alone so entering Explore from a project does not clear itself.
    if (analysisResult) {
      if (currentProjectId) nextParams.set("projectId", currentProjectId);
      else nextParams.delete("projectId");
    }

    const currentRunParam = searchParams.get("runId");
    const currentBaselineParam = searchParams.get("baselineRunId");
    const currentProjectParam = searchParams.get("projectId");

    if (
      currentRunParam === currentRunId &&
      currentBaselineParam === baselineRunId &&
      (!analysisResult || currentProjectParam === currentProjectId)
    ) {
      return;
    }

    const nextQuery = nextParams.toString();
    router.replace(nextQuery ? `${pathname}?${nextQuery}` : pathname, { scroll: false });
  }, [analysisResult, comparisonRun?.id, isApplyingRunDeepLink, pathname, router, searchParams]);

  return {
    comparisonRun,
    loadRun,
    compareRun,
    clearComparison,
  };
}
