import type { DatasetLineageReadinessLevel } from "./dataset-lineage-readiness";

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
  overlayReady: boolean;
  thematicReady: boolean;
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
      "A mappable geography",
      input.overlayReady,
      "Corridor analysis can draw this dataset as a coverage area.",
      "Mark it ready and give it a geography before showing it on a map."
    ),
    makeHint(
      "thematic_map",
      "A map layer and color variable",
      input.thematicReady,
      "A map layer and a color variable are set.",
      "Choose a map layer and a color variable before coloring a map by it."
    ),
    makeHint(
      "report_appendix",
      "Report-ready details",
      reportAppendixReady,
      "Enough is recorded to cite this in a report appendix after review.",
      "Needs ready status, most details recorded and a linked project before a report cites it."
    ),
  ];

  const needs = hints.filter((hint) => !hint.ready).map((hint) => hint.label);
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

  if (reportAppendixReady && (input.thematicReady || input.overlayReady) && !statusNeedsReview) {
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
      : "A project uses this dataset. Add what is listed under Needs before a report cites it.",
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
