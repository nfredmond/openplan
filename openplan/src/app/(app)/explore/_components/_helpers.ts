import type { ExpressionSpecification, LngLatBoundsLike } from "mapbox-gl";
import { screeningScorePaint } from "@/lib/cartographic/screening-score-ramp";
import { PROXY_FLAG_PAINT, tractMeasurePaint } from "@/lib/cartographic/tract-measure-classes";
import type { ComparisonMovement } from "@/lib/analysis/compare";
import {
  NOT_RECORDED,
  type CrashSeverityFilter,
  type CrashUserFilter,
  type OverlayIdentity,
} from "@/lib/analysis/map-view-state";
import { titleize } from "@/lib/ui/value-label";

export { titleize };
import type { StatusTone } from "@/lib/ui/status";
import type { AnalysisContextResponse, CorridorGeometry, Position } from "./_types";
import type { ComparisonNarrativeLead, MapViewComparisonRow, MapViewSummaryItem } from "./explore-results-types";
import { formatMoney } from "@/lib/money/format";
import { shortRunTitle } from "@/lib/whole-words";

export function collectPositions(geometry: CorridorGeometry): Position[] {
  if (geometry.type === "Polygon") {
    return geometry.coordinates.flat();
  }

  return geometry.coordinates.flat(2);
}

export function getBoundsFromGeometry(geometry: CorridorGeometry): LngLatBoundsLike | null {
  const positions = collectPositions(geometry);

  if (!positions.length) {
    return null;
  }

  let minLng = positions[0][0];
  let minLat = positions[0][1];
  let maxLng = positions[0][0];
  let maxLat = positions[0][1];

  positions.forEach(([lng, lat]) => {
    minLng = Math.min(minLng, lng);
    minLat = Math.min(minLat, lat);
    maxLng = Math.max(maxLng, lng);
    maxLat = Math.max(maxLat, lat);
  });

  return [
    [minLng, minLat],
    [maxLng, maxLat],
  ];
}

export function formatSourceToken(value: string | undefined): string {
  if (!value) return "Unknown";
  return value
    .replaceAll(/[-_]+/g, " ")
    .replaceAll(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

const MAP_CONTEXT_PRIORITY = [
  "Project overlay",
  "Crash filter",
  "Tract theme",
  "Overlay mode",
  "Overlay geometry",
  "Census tracts",
  "Crash layer",
] as const;

export function buildRunTitle(value: string): string {
  return shortRunTitle(value) || "Untitled corridor analysis";
}

/** Pair up the saved settings of two runs. A setting either run never saved is not a difference. */
export function compareMapViews(
  current: readonly MapViewSummaryItem[],
  baseline: readonly MapViewSummaryItem[]
): MapViewComparisonRow[] {
  const labels = Array.from(new Set([...current, ...baseline].map((item) => item.label)));
  const find = (items: readonly MapViewSummaryItem[], label: string) => items.find((item) => item.label === label);
  const read = (items: readonly MapViewSummaryItem[], label: string) => {
    const value = find(items, label)?.value;
    if (value !== undefined) return value;
    // The overlay rows exist only while an overlay is on.
    return items.some((item) => item.label === "Project overlay" && item.value === "None" && !item.overlay) ? "No overlay" : NOT_RECORDED;
  };

  return labels.map((label) => {
    const pair = { label, current: read(current, label), baseline: read(baseline, label) };
    const overlays = [find(current, label)?.overlay, find(baseline, label)?.overlay];
    if (overlays[0] && overlays[1]) return compareOverlays(pair, overlays[0], overlays[1]);
    const recorded = pair.current !== NOT_RECORDED && pair.baseline !== NOT_RECORDED;
    return { ...pair, changed: recorded ? pair.current !== pair.baseline : null };
  });
}

/** Two overlays match when they show the same measure of the same dataset, whatever they are called. */
function compareOverlays(
  pair: Pick<MapViewComparisonRow, "label" | "current" | "baseline">,
  current: OverlayIdentity,
  baseline: OverlayIdentity
): MapViewComparisonRow {
  const sameDataset = current.dataset === baseline.dataset;
  if (sameDataset && (current.measure === null || baseline.measure === null)) {
    const shown = (value: string, overlay: OverlayIdentity) => (overlay.measure === null ? `${value} (measure not recorded)` : value);
    return { ...pair, current: shown(pair.current, current), baseline: shown(pair.baseline, baseline), changed: null };
  }
  const changed = !sameDataset || current.measure !== baseline.measure;
  return changed && pair.current === pair.baseline
    ? { ...pair, baseline: `${pair.baseline} (${sameDataset ? "another measure" : "another dataset"})`, changed }
    : { ...pair, changed };
}

/** Differences first, then settings not recorded, then matches. */
export function prioritizeMapComparisonRows(rows: readonly MapViewComparisonRow[]): MapViewComparisonRow[] {
  const priority = new globalThis.Map<string, number>(MAP_CONTEXT_PRIORITY.map((label, index) => [label, index]));
  const rank = (row: MapViewComparisonRow) => (row.changed ? 0 : row.changed === null ? 1 : 2);

  return [...rows].sort((left, right) => {
    if (rank(left) !== rank(right)) return rank(left) - rank(right);

    const leftPriority = priority.get(left.label) ?? Number.MAX_SAFE_INTEGER;
    const rightPriority = priority.get(right.label) ?? Number.MAX_SAFE_INTEGER;

    return leftPriority - rightPriority || left.label.localeCompare(right.label);
  });
}

export function describeMapViewMatch(rows: readonly MapViewComparisonRow[]): { label: string; tone: StatusTone } {
  const compared = rows.filter((row) => row.changed !== null).length;
  const changed = rows.filter((row) => row.changed).length;
  if (compared === 0) return { label: "Map settings not recorded", tone: "neutral" };
  if (changed > 0) return { label: changed === 1 ? "1 map setting differs" : `${changed} map settings differ`, tone: "warning" };
  return compared < rows.length
    ? { label: "Recorded map settings match", tone: "neutral" }
    : { label: "Map settings match", tone: "success" };
}

export function getComparisonNarrativeLead(
  movement: ComparisonMovement,
  /** The same count for the scores alone, which is what a reader looks at first. */
  scores: ComparisonMovement,
  mapView: { label: string; tone: StatusTone },
  /** Why some figures may not be subtracted at all, when that is the case. */
  incomparableReason: string | null = null
): ComparisonNarrativeLead {
  return {
    title: `${movement.label}.`,
    detail: [
      movement.compared > 0 && scores.compared < scores.total
        ? `${scores.compared === 0 ? "None" : scores.compared} of the ${scores.total} scores could be compared.`
        : null,
      incomparableReason ?? (movement.compared === 0 ? "No score or count has a value in both runs." : null),
      `${mapView.label}.`,
    ].filter(Boolean).join(" "),
    tone: movement.compared < movement.total || mapView.tone === "warning" ? "warning" : "neutral",
  };
}

/** Explore rounds to the dollar; an absent amount stays absent, never $0. */
export function formatCurrency(value: number | null | undefined): string {
  return formatMoney(value, { precision: "whole", absent: "Not measured" });
}

export function coerceNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

export function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return "Not measured";
  }

  return `${value}%`;
}

export function canRenderDatasetCoverageOverlay(
  dataset: AnalysisContextResponse["linkedDatasets"][number] | null | undefined
): boolean {
  if (!dataset?.overlayReady) {
    return false;
  }

  return ["tract", "corridor", "route", "point"].includes(dataset.geographyScope);
}

export function canRenderDatasetThematicOverlay(
  dataset: AnalysisContextResponse["linkedDatasets"][number] | null | undefined
): boolean {
  return Boolean(
    dataset?.thematicReady &&
      (dataset.geographyScope === "tract" ||
        dataset.geographyScope === "corridor" ||
        dataset.geographyScope === "route" ||
        dataset.geographyScope === "point")
  );
}

// Defined with the tract classes so the map and the legend share them.
export { NO_DATA_FILL_COLOR, paintWhereMeasured } from "@/lib/cartographic/tract-measure-classes";

export function buildThematicOverlayPaintExpression(metricKey: string | null | undefined): ExpressionSpecification {
  if (metricKey === "pctBelowPoverty") {
    return tractMeasurePaint("pctBelowPoverty");
  }

  if (metricKey === "medianIncome") {
    return tractMeasurePaint("medianIncome");
  }

  if (metricKey === "isDisadvantaged") {
    return PROXY_FLAG_PAINT;
  }

  if (metricKey === "zeroVehiclePct") {
    return tractMeasurePaint("zeroVehiclePct");
  }

  if (metricKey === "transitCommutePct") {
    return tractMeasurePaint("transitCommutePct");
  }

  if (metricKey === "overallScore" || metricKey === "accessibilityScore" || metricKey === "safetyScore" || metricKey === "equityScore") {
    return screeningScorePaint(metricKey);
  }

  return tractMeasurePaint("pctMinority");
}

export function buildPointThematicOverlayColorExpression(metricKey: string | null | undefined): ExpressionSpecification {
  if (metricKey === "pedestrianInvolved") {
    return ["case", ["==", ["get", "pedestrianInvolved"], true], "#ec4899", "#334155"];
  }

  if (metricKey === "bicyclistInvolved") {
    return ["case", ["==", ["get", "bicyclistInvolved"], true], "#22c55e", "#334155"];
  }

  if (metricKey === "fatalCount") {
    return [
      "interpolate",
      ["linear"],
      ["coalesce", ["to-number", ["get", "fatalCount"]], 0],
      0,
      "#fbbf24",
      1,
      "#f97316",
      2,
      "#dc2626",
    ];
  }

  if (metricKey === "injuryCount") {
    return [
      "interpolate",
      ["linear"],
      ["coalesce", ["to-number", ["get", "injuryCount"]], 0],
      0,
      "#38bdf8",
      1,
      "#2563eb",
      3,
      "#1d4ed8",
      5,
      "#172554",
    ];
  }

  return [
    "match",
    ["get", "severityBucket"],
    "fatal",
    "#ef4444",
    "severe_injury",
    "#fb923c",
    "injury",
    "#facc15",
    "#94a3b8",
  ];
}

export function buildCrashLayerFilter(
  crashSeverityFilter: CrashSeverityFilter,
  crashUserFilter: CrashUserFilter
): ExpressionSpecification {
  const filter: ExpressionSpecification = ["all", ["==", ["geometry-type"], "Point"], ["==", ["get", "kind"], "crash_point"]];

  if (crashSeverityFilter !== "all") {
    (filter as unknown[]).push(["==", ["get", "severityBucket"], crashSeverityFilter]);
  }

  if (crashUserFilter === "pedestrian") {
    (filter as unknown[]).push(["==", ["get", "pedestrianInvolved"], true]);
  } else if (crashUserFilter === "bicycle") {
    (filter as unknown[]).push(["==", ["get", "bicyclistInvolved"], true]);
  } else if (crashUserFilter === "vru") {
    (filter as unknown[]).push([
      "any",
      ["==", ["get", "pedestrianInvolved"], true],
      ["==", ["get", "bicyclistInvolved"], true],
    ]);
  }

  return filter;
}
