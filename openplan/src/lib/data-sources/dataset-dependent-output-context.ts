import type { DatasetLineageReadinessLevel } from "./dataset-lineage-readiness";
import { hasFittingMapLayer } from "./record-input";

export type DatasetDependentOutputLevel = "output_ready" | "review_ready" | "blocked" | "registry_only";

export type DatasetDependentOutputSurface = "project_link" | "analysis_overlay" | "thematic_map" | "report_appendix";

export type DatasetDependentOutputHint = {
  key: DatasetDependentOutputSurface;
  label: string;
  ready: boolean;
  detail: string;
};

export type DatasetDependentOutputContextInput = {
  status?: string | null;
  linkedProjectCount?: number | null;
  lineageLevel: DatasetLineageReadinessLevel;
  /** Its geographic level is one a map can draw. A fact about the record, whatever its status. */
  hasMappableGeography: boolean;
  /** A map layer that fits its level and a color variable are set, whatever its status. */
  hasMapLayerAndColor: boolean;
  latestRefreshStatus?: string | null;
  latestRefreshAt?: string | null;
};

export type DatasetDependentOutputContext = {
  level: DatasetDependentOutputLevel;
  label: string;
  detail: string;
  dependentOutputCount: number;
  needs: string[];
  hints: DatasetDependentOutputHint[];
};

const MAPPABLE_LEVELS = new Set(["point", "route", "corridor", "tract", "county", "region", "statewide", "national"]);

/** What a dataset record holds for maps, whatever its status. A map still draws only a Ready one. */
export function datasetMapFacts(dataset: {
  geography_scope: string;
  geometry_attachment: string;
  thematic_metric_key: string | null;
}): Pick<DatasetDependentOutputContextInput, "hasMappableGeography" | "hasMapLayerAndColor"> {
  return {
    hasMappableGeography: MAPPABLE_LEVELS.has(dataset.geography_scope),
    hasMapLayerAndColor: hasFittingMapLayer({
      geographyScope: dataset.geography_scope,
      geometryAttachment: dataset.geometry_attachment,
      thematicMetricKey: dataset.thematic_metric_key,
    }),
  };
}

function normalized(value: string | null | undefined): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function isLineageReportReady(level: DatasetLineageReadinessLevel): boolean {
  return level === "complete" || level === "usable";
}

function makeHint(
  key: DatasetDependentOutputSurface,
  label: string,
  ready: boolean,
  readyDetail: string,
  missingDetail: string
): DatasetDependentOutputHint {
  return {
    key,
    label,
    ready,
    detail: ready ? readyDetail : missingDetail,
  };
}

export function resolveDatasetDependentOutputContext(
  input: DatasetDependentOutputContextInput
): DatasetDependentOutputContext {
  const status = normalized(input.status || "draft");
  const refreshStatus = normalized(input.latestRefreshStatus);
  const linkedProjectCount = Math.max(0, input.linkedProjectCount ?? 0);
  const hasProjectLink = linkedProjectCount > 0;
  const statusReady = status === "ready";
  const refreshBlocked = refreshStatus === "failed" || refreshStatus === "cancelled";
  const statusBlocked = status === "error";
  const statusNeedsReview = status === "stale" || status === "refreshing" || refreshStatus === "running" || refreshStatus === "queued";
  const lineageReportReady = isLineageReportReady(input.lineageLevel);
  const reportAppendixReady = hasProjectLink && statusReady && lineageReportReady && !refreshBlocked;
  // A map draws only a Ready dataset, so each map use waits on the status as
  // well as on its own field. The two are kept apart so that what is listed
  // as needed is the thing that is really missing.
  const overlayReady = statusReady && input.hasMappableGeography;
  const thematicReady = statusReady && input.hasMapLayerAndColor;
  const setReadyFirst = "Set the status to Ready first.";

  const hints: DatasetDependentOutputHint[] = [
    makeHint(
      "project_link",
      "A linked project",
      hasProjectLink,
      `${pluralize(linkedProjectCount, "project")} linked.`,
      "Link at least one project before citing this as evidence."
    ),
    makeHint(
      "analysis_overlay",
      "Showing on a map",
      overlayReady,
      "Corridor analysis can draw this dataset as a coverage area.",
      input.hasMappableGeography ? setReadyFirst : "Give it a geographic level a map can draw."
    ),
    makeHint(
      "thematic_map",
      "Coloring a map",
      thematicReady,
      "A map layer and a color variable are set.",
      input.hasMapLayerAndColor ? setReadyFirst : "Choose a map layer and a color variable."
    ),
    makeHint(
      "report_appendix",
      "Citing in a report",
      reportAppendixReady,
      "Enough is recorded to cite this in a report appendix after review.",
      "Needs ready status, most details recorded and a linked project before a report cites it."
    ),
  ];

  // What stands between this dataset and "Ready for reports", one entry for
  // each thing that is really missing. A use that is not ready is not itself
  // a need: a Draft dataset with its geography needs Ready status, not a
  // geography. A map layer is never one, because a dataset is ready without
  // it and several geographic levels have no layer that fits.
  const needs = [
    hasProjectLink ? null : "A linked project",
    statusReady ? null : "Ready status",
    input.hasMappableGeography ? null : "A mappable geography",
    lineageReportReady ? null : "More recorded details",
    refreshBlocked ? "A refresh that succeeds" : null,
  ].filter((need): need is string => need !== null);
  const dependentOutputCount = hints.filter((hint) => hint.ready).length;

  if (statusBlocked || refreshBlocked) {
    return {
      level: "blocked",
      label: "Do not use yet",
      detail: refreshBlocked
        ? "The latest refresh failed or was cancelled. Check the data before reports or maps use it."
        : "This dataset is marked as an error. Fix it before reports or maps use it.",
      dependentOutputCount,
      needs,
      hints,
    };
  }

  if (!hasProjectLink) {
    return {
      level: "registry_only",
      label: "No linked project",
      detail: "No project is linked to this dataset.",
      dependentOutputCount,
      needs,
      hints,
    };
  }

  if (reportAppendixReady && (thematicReady || overlayReady) && !statusNeedsReview) {
    return {
      level: "output_ready",
      label: "Ready for reports",
      detail: "Linked to a project, with enough recorded to use in reports and maps after review.",
      dependentOutputCount,
      needs,
      hints,
    };
  }

  return {
    level: "review_ready",
    label: statusNeedsReview ? "Check the refresh" : "Needs details",
    detail: statusNeedsReview
      ? "A project uses this dataset, but its refresh is unfinished or out of date. Check it before maps or reports rely on it."
      : "A project uses this dataset. See what is listed under Needs before reports or maps rely on it.",
    dependentOutputCount,
    needs,
    hints,
  };
}

export function toneForDatasetDependentOutputLevel(
  level: DatasetDependentOutputLevel
): "info" | "success" | "warning" | "danger" | "neutral" {
  if (level === "output_ready") return "success";
  if (level === "review_ready") return "warning";
  if (level === "blocked") return "danger";
  return "neutral";
}
