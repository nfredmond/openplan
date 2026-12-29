"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/state-block";
import { StatusBadge } from "@/components/ui/status-badge";
import { fetchStoredRun } from "@/components/runs/fetch-stored-run";
import { normalizeMapViewState, summarizeMapViewState } from "@/lib/analysis/map-view-state";
import { describeReadFailure, describeRequestFailure } from "@/lib/http/request-failure";

export type Run = {
  id: string;
  project_id?: string | null;
  title: string;
  query_text: string;
  created_at: string;
  corridor_geojson?: GeoJSON.Polygon | GeoJSON.MultiPolygon | null;
  metrics?: Record<string, unknown> | null;
  result_geojson?: GeoJSON.FeatureCollection | null;
  summary_text?: string | null;
  ai_interpretation?: string | null;
};

type RunHistoryProps = {
  workspaceId: string;
  /** runs.delete, as the delete route checks. */
  canDelete: boolean;
  onLoadRun?: (run: Run) => void;
  onCompareRun?: (run: Run) => void;
  onClearComparison?: () => void;
  currentRunId?: string;
  currentRunTitle?: string | null;
  currentRunCreatedAt?: string | null;
  comparisonRunId?: string;
  comparisonRunTitle?: string | null;
  comparisonRunCreatedAt?: string | null;
};

const RUN_PAGE_SIZE = 25;
/** The most rows one request may ask for; the route refuses more. */
const RUN_PAGE_MAX = 200;
const MAP_CONTEXT_PRIORITY = [
  "Project overlay",
  "Crash filter",
  "Tract theme",
  "Overlay mode",
  "Overlay geometry",
  "Census tracts",
  "Crash layer",
] as const;

function formatDate(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }

  return parsed.toLocaleString("en-US");
}

function prioritizeMapContext(items: Array<{ label: string; value: string }>): Array<{ label: string; value: string }> {
  const priority = new Map<string, number>(MAP_CONTEXT_PRIORITY.map((label, index) => [label, index]));

  return [...items].sort((left, right) => {
    const leftPriority = priority.get(left.label) ?? Number.MAX_SAFE_INTEGER;
    const rightPriority = priority.get(right.label) ?? Number.MAX_SAFE_INTEGER;
    return leftPriority - rightPriority || left.label.localeCompare(right.label);
  });
}

export function RunHistory({
  workspaceId,
  canDelete,
  onLoadRun,
  onCompareRun,
  onClearComparison,
  currentRunId,
  currentRunTitle,
  currentRunCreatedAt,
  comparisonRunId,
  comparisonRunTitle,
  comparisonRunCreatedAt,
}: RunHistoryProps) {
  const { confirm, confirmDialog } = useConfirmDialog();
  // List rows carry metrics but no map data or written results. The full run
  // is read by id when the planner opens it or pins it.
  const [runs, setRuns] = useState<Run[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const [error, setError] = useState<string>("");
  // Shown beside the row it is about, or beside Show older when runId is null.
  const [actionError, setActionError] = useState<{ runId: string | null; message: string } | null>(null);
  const [opening, setOpening] = useState<{ runId: string; as: "current" | "baseline" } | null>(null);
  const shownRef = useRef<{ workspaceId: string; ids: string[] }>({ workspaceId: "", ids: [] });
  const [deletingRunId, setDeletingRunId] = useState<string | null>(null);

  const readPage = useCallback(
    async (offset: number, limit: number) => {
      const response = await fetch(
        `/api/runs?workspaceId=${encodeURIComponent(workspaceId)}&view=list&limit=${limit}&offset=${offset}`,
        { method: "GET" }
      );

      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(payload.error ?? "Failed to load runs.");
      }

      const payload = (await response.json()) as { runs?: Run[]; total?: number | null };
      return { runs: payload.runs ?? [], total: payload.total ?? null };
    },
    [workspaceId]
  );

  const showRuns = useCallback(
    (next: Run[], nextTotal: number | null) => {
      shownRef.current = { workspaceId, ids: next.map((run) => run.id) };
      setRuns(next);
      setTotal(nextTotal);
    },
    [workspaceId]
  );

  const fetchRuns = useCallback(async () => {
    if (!workspaceId) {
      showRuns([], null);
      return;
    }

    setIsLoading(true);
    setError("");

    try {
      // Keep as many rows open as the planner had already asked for.
      const shown = shownRef.current.workspaceId === workspaceId ? shownRef.current.ids.length : 0;
      const page = await readPage(0, Math.min(RUN_PAGE_MAX, Math.max(RUN_PAGE_SIZE, shown)));
      showRuns(page.runs, page.total);
    } catch (fetchError) {
      setError(describeReadFailure(fetchError, "load the run history"));
    } finally {
      setIsLoading(false);
    }
  }, [readPage, showRuns, workspaceId]);

  const showOlder = async () => {
    setIsLoadingOlder(true);
    setActionError(null);

    try {
      const page = await readPage(runs.length, RUN_PAGE_SIZE);
      const older = page.runs.filter((run) => !runs.some((shown) => shown.id === run.id));
      // Nothing new means the list changed since it was read, so read it again.
      if (older.length === 0) await fetchRuns();
      else showRuns([...runs, ...older], page.total);
    } catch (fetchError) {
      setActionError({ runId: null, message: describeReadFailure(fetchError, "load older runs") });
    } finally {
      setIsLoadingOlder(false);
    }
  };

  const openRun = async (runId: string, as: "current" | "baseline") => {
    setOpening({ runId, as });
    setActionError(null);

    try {
      const run = await fetchStoredRun(workspaceId, runId);
      if (!run) {
        setActionError({ runId, message: "This run was not found. It may have been deleted." });
        return;
      }
      if (as === "current") onLoadRun?.(run);
      else onCompareRun?.(run);
    } catch (openError) {
      setActionError({ runId, message: describeReadFailure(openError, "open the run") });
    } finally {
      setOpening(null);
    }
  };

  useEffect(() => {
    const shown = shownRef.current;
    if (currentRunId && shown.workspaceId === workspaceId && shown.ids.includes(currentRunId)) return;
    void fetchRuns();
    // A successful Explore run is saved after this component's first read.
    // Refreshing when the active id is one the list does not hold makes that
    // new row visible; opening a listed run reads nothing again.
  }, [currentRunId, fetchRuns, workspaceId]);

  const deleteRun = async (id: string) => {
    if (deletingRunId) {
      return;
    }

    // Named, because a run history is a list of near-identical rows and
    // "this analysis run" identifies none of them once the dialog covers the
    // list. Falls back to the unnamed wording only if the row has gone.
    const run = runs.find((candidate) => candidate.id === id);
    const confirmed = await confirm({
      headline: "Analysis run deletion",
      prompt: run ? `Delete “${run.title}”?` : "Delete this analysis run?",
      consequence:
        "This action cannot be undone. The run's results, its map, and its written interpretation go with it.",
      confirmLabel: "Delete this run",
    });

    if (!confirmed) {
      return;
    }

    setActionError(null);
    setDeletingRunId(id);

    try {
      const response = await fetch(`/api/runs?id=${encodeURIComponent(id)}&confirm=true`, {
        method: "DELETE",
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        setActionError({ runId: id, message: payload.error ?? "Failed to delete run." });
        return;
      }

      await fetchRuns();
    } catch (deleteError) {
      setActionError({ runId: id, message: describeRequestFailure(deleteError, "delete the run") });
    } finally {
      setDeletingRunId((current) => (current === id ? null : current));
    }
  };

  const hasActiveComparison = Boolean(comparisonRunId);
  const hasLoadedRun = Boolean(currentRunId);
  const formattedCurrentTimestamp = currentRunCreatedAt ? formatDate(currentRunCreatedAt) : null;
  const formattedComparisonTimestamp = comparisonRunCreatedAt ? formatDate(comparisonRunCreatedAt) : null;

  return (
    <article
      id="analysis-run-history"
      className={[
        "module-section-surface",
        "module-run-history-surface",
        hasActiveComparison ? "has-active-baseline" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="module-section-header">
        <div className="module-section-heading">
          <h2 className="module-section-title">Analysis run history</h2>
        </div>

        <div className="module-run-history-toolbar">
          {total !== null ? <StatusBadge tone="neutral">{total.toLocaleString("en-US")} stored</StatusBadge> : null}
          {currentRunId ? <StatusBadge tone="info">Current loaded</StatusBadge> : null}
          {comparisonRunId ? <StatusBadge tone="warning">Baseline pinned</StatusBadge> : null}
        </div>
      </div>

      {hasLoadedRun ? (
        <div className={["module-run-history-bridge", hasActiveComparison ? "is-active" : "is-idle"].join(" ")}>
          <div className="module-run-history-bridge-grid">
            <div className="module-run-history-bridge-block">
              <p className="module-run-history-bridge-label">Current results</p>
              <p className="module-run-history-bridge-value">
                {currentRunTitle ?? "Untitled run"}
              </p>
              {formattedCurrentTimestamp ? (
                <p className="module-run-history-bridge-meta">{formattedCurrentTimestamp}</p>
              ) : null}
            </div>

            <div className="module-run-history-bridge-flow" aria-hidden="true">
              <span className="module-run-history-bridge-dot" />
            </div>

            <div className="module-run-history-bridge-block">
              <p className="module-run-history-bridge-label">Pinned baseline</p>
              <p className="module-run-history-bridge-value">{comparisonRunTitle ?? "None"}</p>
              {formattedComparisonTimestamp ? (
                <p className="module-run-history-bridge-meta">{formattedComparisonTimestamp}</p>
              ) : null}
            </div>

            {hasActiveComparison && onClearComparison ? (
              <div className="module-run-history-bridge-actions">
                <Button type="button" variant="ghost" size="sm" onClick={onClearComparison}>
                  Clear baseline
                </Button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="mt-5 module-record-list">
        {isLoading ? (
          <LoadingState compact label="Loading run history" />
        ) : null}
        {error ? <ErrorState compact title="Run history unavailable" description={error} /> : null}

        {!isLoading && !error && runs.length === 0 ? (
          <EmptyState
            compact
            title="No analysis runs yet"
            description="Run your first corridor analysis and it will appear here."
          />
        ) : null}

        {runs.map((run) => {
          const isCurrent = run.id === currentRunId;
          const isComparison = run.id === comparisonRunId;
          const mapViewSummary = prioritizeMapContext(
            summarizeMapViewState(normalizeMapViewState(run.metrics?.mapViewState))
          );
          const primaryMapContext = mapViewSummary.slice(0, 4);
          const additionalContextCount = Math.max(0, mapViewSummary.length - primaryMapContext.length);
          const compareDisabled = isCurrent || isComparison || !run.metrics || Boolean(opening);
          const compareLabel = isCurrent
            ? "Current run"
            : isComparison
              ? "Pinned baseline"
              : run.metrics
                ? hasActiveComparison
                  ? "Replace baseline"
                  : "Use as baseline"
                : "Needs metrics";
          const loadLabel = isCurrent ? "Loaded" : "Load run";
          const showClearBaselineAction = Boolean(isComparison && onClearComparison);

          return (
            <article
              key={run.id}
              id={isComparison ? "analysis-run-history-baseline" : isCurrent ? "analysis-run-history-current" : undefined}
              className={[
                "module-record-row",
                "module-run-history-row",
                "is-interactive",
                isCurrent ? "is-selected" : "",
                !isCurrent && isComparison ? "is-comparison" : "",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              <div className="module-record-head module-run-history-layout">
                <div className="module-record-main">
                  {isCurrent || isComparison ? (
                    <div className="module-record-kicker">
                      {isCurrent ? <StatusBadge tone="info">Current</StatusBadge> : null}
                      {isComparison ? <StatusBadge tone="warning">Baseline</StatusBadge> : null}
                    </div>
                  ) : null}

                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <p className="module-record-title">{run.title}</p>
                      <p className="module-record-stamp">{formatDate(run.created_at)}</p>
                    </div>
                    <p className="module-record-summary line-clamp-2">
                      {run.query_text || "No query text was saved with this run."}
                    </p>
                  </div>

                  {primaryMapContext.length > 0 ? (
                    <div className="module-record-meta">
                      {primaryMapContext.map((item) => (
                        <span key={`${run.id}-${item.label}`} className="module-record-chip">
                          {item.label}: {item.value}
                        </span>
                      ))}
                      {additionalContextCount > 0 ? (
                        <span className="module-record-chip">+{additionalContextCount} more</span>
                      ) : null}
                    </div>
                  ) : null}
                  {actionError?.runId === run.id ? (
                    <ErrorState compact title="Not completed" description={actionError.message} />
                  ) : null}
                </div>

                <aside className="module-run-history-sidecar">
                  <div className="module-run-history-action-group">
                    {onLoadRun ? (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => void openRun(run.id, "current")}
                        disabled={isCurrent || Boolean(opening)}
                      >
                        {opening?.runId === run.id && opening.as === "current" ? "Loading…" : loadLabel}
                      </Button>
                    ) : null}
                    {onCompareRun ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void openRun(run.id, "baseline")}
                        disabled={compareDisabled}
                      >
                        {opening?.runId === run.id && opening.as === "baseline" ? "Loading…" : compareLabel}
                      </Button>
                    ) : null}
                    {showClearBaselineAction ? (
                      <Button type="button" variant="ghost" size="sm" onClick={onClearComparison}>
                        Clear baseline
                      </Button>
                    ) : null}
                    {canDelete ? (
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        onClick={() => void deleteRun(run.id)}
                        disabled={Boolean(deletingRunId)}
                      >
                        {deletingRunId === run.id ? "Deleting…" : "Delete run"}
                      </Button>
                    ) : null}
                  </div>
                </aside>
              </div>
            </article>
          );
        })}

        {actionError && actionError.runId === null ? (
          <ErrorState compact title="Older runs unavailable" description={actionError.message} />
        ) : null}
        {runs.length > 0 && (total === null || runs.length < total) ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="justify-self-start"
            onClick={() => void showOlder()}
            disabled={isLoading || isLoadingOlder}
          >
            {isLoadingOlder ? "Loading…" : "Show older"}
          </Button>
        ) : null}
      </div>
      {confirmDialog}
    </article>
  );
}
