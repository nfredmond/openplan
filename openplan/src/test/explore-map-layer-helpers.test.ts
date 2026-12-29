import { tractMeasurePaint } from "@/lib/cartographic/tract-measure-classes";
import { describe, expect, it } from "vitest";

import {
  buildPointThematicOverlayColorExpression,
  buildCrashLayerFilter,
  buildRunTitle,
  buildThematicOverlayPaintExpression,
  canRenderDatasetCoverageOverlay,
  canRenderDatasetThematicOverlay,
  coerceNumber,
  formatCurrency,
  formatPercent,
  formatSourceToken,
  compareMapViews,
  describeMapViewMatch,
  getComparisonNarrativeLead,
  prioritizeMapComparisonRows,
} from "@/app/(app)/explore/_components/_helpers";
import { describeMovement } from "@/lib/analysis/compare";
import { normalizeMapViewState, summarizeMapViewState } from "@/lib/analysis/map-view-state";
import { screeningScorePaint } from "@/lib/cartographic/screening-score-ramp";
import { buildAnalysisCorridorFillExpression } from "@/app/(app)/explore/_components/explore-analysis-layer-install";
import type { AnalysisContextResponse } from "@/app/(app)/explore/_components/_types";

type LinkedDataset = AnalysisContextResponse["linkedDatasets"][number];

function buildDataset(overrides: Partial<LinkedDataset> = {}): LinkedDataset {
  return {
    datasetId: "dataset-1",
    name: "Equity screen",
    status: "ready",
    geographyScope: "tract",
    geometryAttachment: "tract",
    thematicMetricKey: "pctBelowPoverty",
    thematicMetricLabel: "Poverty share",
    relationshipType: "project_context",
    vintageLabel: "2022",
    lastRefreshedAt: "2026-04-20T09:00:00.000Z",
    connectorLabel: "Local upload",
    overlayReady: true,
    thematicReady: true,
    ...overrides,
  };
}

describe("explore map layer helpers", () => {
  it("builds crash layer filters for severity and user-type toggles", () => {
    expect(buildCrashLayerFilter("all", "all")).toEqual([
      "all",
      ["==", ["geometry-type"], "Point"],
      ["==", ["get", "kind"], "crash_point"],
    ]);

    expect(buildCrashLayerFilter("fatal", "pedestrian")).toEqual([
      "all",
      ["==", ["geometry-type"], "Point"],
      ["==", ["get", "kind"], "crash_point"],
      ["==", ["get", "severityBucket"], "fatal"],
      ["==", ["get", "pedestrianInvolved"], true],
    ]);

    expect(buildCrashLayerFilter("severe_injury", "bicycle")).toEqual([
      "all",
      ["==", ["geometry-type"], "Point"],
      ["==", ["get", "kind"], "crash_point"],
      ["==", ["get", "severityBucket"], "severe_injury"],
      ["==", ["get", "bicyclistInvolved"], true],
    ]);

    expect(buildCrashLayerFilter("injury", "vru")).toEqual([
      "all",
      ["==", ["geometry-type"], "Point"],
      ["==", ["get", "kind"], "crash_point"],
      ["==", ["get", "severityBucket"], "injury"],
      [
        "any",
        ["==", ["get", "pedestrianInvolved"], true],
        ["==", ["get", "bicyclistInvolved"], true],
      ],
    ]);
  });

  it("keeps run titles usable for saved Explore analyses", () => {
    expect(buildRunTitle("   ")).toBe("Untitled corridor analysis");
    expect(buildRunTitle("  Downtown access check  ")).toBe("Downtown access check");
    expect(buildRunTitle("A".repeat(61))).toBe(`${"A".repeat(57)}...`);
  });

  it("prioritizes changed map comparison rows before unchanged rows", () => {
    const rows = [
      { label: "Overlay mode", current: "Coverage", baseline: "Coverage", changed: false },
      { label: "Alpha", current: "Current", baseline: "Baseline", changed: true },
      { label: "Crash filter", current: "Fatal", baseline: "All", changed: true },
      { label: "Tract theme", current: "Minority", baseline: "Minority", changed: false },
      { label: "Overlay geometry", current: "Tract", baseline: "Corridor", changed: true },
    ];

    const sorted = prioritizeMapComparisonRows(rows);

    expect(sorted.map((row) => row.label)).toEqual([
      "Crash filter",
      "Overlay geometry",
      "Alpha",
      "Tract theme",
      "Overlay mode",
    ]);
    expect(rows.map((row) => row.label)).toEqual([
      "Overlay mode",
      "Alpha",
      "Crash filter",
      "Tract theme",
      "Overlay geometry",
    ]);
  });

  it("leads with what was compared, and counts only that", () => {
    const moved = describeMovement([{ delta: 2 }, { delta: 0 }, { delta: null }]);
    const oneScore = describeMovement([{ delta: 2 }, { delta: null }, { delta: null }, { delta: null }]);
    const full = describeMovement([{ delta: 0 }, { delta: 0 }]);
    const match = { label: "Map settings match", tone: "success" as const };

    expect(getComparisonNarrativeLead(full, full, match)).toEqual({
      title: "No change in 2 figures.", detail: "Map settings match.", tone: "neutral",
    });
    expect(getComparisonNarrativeLead(moved, oneScore, match)).toEqual({
      title: "1 of 2 compared figures changed.",
      detail: "1 of the 4 scores could be compared. Map settings match.",
      tone: "warning",
    });
    const none = describeMovement([{ delta: null }, { delta: null }]);
    expect(getComparisonNarrativeLead(none, none, match).title).toBe("Nothing could be compared.");
    expect(getComparisonNarrativeLead(none, none, match).detail).toMatch(/^No score or count has a value in both runs\./);
    expect(getComparisonNarrativeLead(none, none, match, "The runs use different crash sources.").detail)
      .toMatch(/^The runs use different crash sources\./);
  });

  it("never counts a setting a run did not record as a difference", () => {
    const saved = summarizeMapViewState({
      tractMetric: "poverty", showTracts: true, showCrashes: true, crashSeverityFilter: "all", crashUserFilter: "all", activeDatasetOverlayId: null,
    });
    const rows = compareMapViews(saved, []);
    expect(rows.map((row) => row.baseline)).toEqual(rows.map(() => "Not recorded"));
    expect(rows.every((row) => row.changed === null)).toBe(true);
    expect(describeMapViewMatch(rows)).toEqual({ label: "Map settings not recorded", tone: "neutral" });

    const partly = compareMapViews(saved, summarizeMapViewState({ tractMetric: "income", showTracts: true }));
    expect(partly.filter((row) => row.changed).map((row) => row.label)).toEqual(["Tract theme"]);
    expect(describeMapViewMatch(partly)).toEqual({ label: "1 map setting differs", tone: "warning" });
    expect(describeMapViewMatch(compareMapViews(saved, summarizeMapViewState({ showTracts: true }))).label)
      .toBe("Recorded map settings match");
    expect(describeMapViewMatch(compareMapViews(saved, saved))).toEqual({ label: "Map settings match", tone: "success" });
  });

  it("matches overlays on the dataset and measure, not on their names", () => {
    const base = {
      tractMetric: "poverty", showTracts: true, showCrashes: true, crashSeverityFilter: "all", crashUserFilter: "all",
    } as const;
    const overlay = (over: Record<string, unknown> = {}) => summarizeMapViewState(normalizeMapViewState({
      ...base, activeDatasetOverlayId: "a",
      activeOverlayContext: { datasetId: "a", datasetName: "Counts", overlayMode: "coverage_footprint", geometryAttachment: "analysis_corridor", ...over },
    }));
    const compare = (left: ReturnType<typeof overlay>, right: ReturnType<typeof overlay>) => {
      const rows = compareMapViews(left, right);
      return { ...rows.find((row) => row.label === "Project overlay"), says: describeMapViewMatch(rows).label };
    };

    expect(compare(overlay(), overlay())).toMatchObject({ changed: false, says: "Map settings match" });
    expect(compare(overlay(), overlay({ datasetId: "b" }))).toMatchObject({
      changed: true, current: "Counts", baseline: "Counts (another dataset)", says: "1 map setting differs",
    });
    // The same dataset under a new name is still the same dataset.
    expect(compare(overlay(), overlay({ datasetName: "Traffic counts" }))).toMatchObject({ changed: false, says: "Map settings match" });

    const measure = (key: string | null) => overlay({ overlayMode: "thematic_overlay", thematicMetricKey: key, thematicMetricLabel: "Volume" });
    expect(compare(measure("am"), measure("am")).changed).toBe(false);
    expect(compare(measure("am"), measure("pm"))).toMatchObject({ changed: true, baseline: "Counts · Volume (another measure)" });
    expect(compare(measure("am"), measure(null))).toMatchObject({
      changed: null, baseline: "Counts · Volume (measure not recorded)", says: "Recorded map settings match",
    });

    // An older run saved only a name, or only that something was selected.
    const nameOnly = summarizeMapViewState(normalizeMapViewState({ ...base, activeOverlayContext: { datasetName: "Counts", overlayMode: "coverage_footprint" } }));
    expect(compare(overlay(), nameOnly)).toMatchObject({ changed: null, baseline: "Not recorded" });
    expect(compare(nameOnly, nameOnly).changed).toBeNull();
    const selected = (id: string) => summarizeMapViewState(normalizeMapViewState({ ...base, activeDatasetOverlayId: id }));
    expect(compare(selected("a"), selected("a"))).toMatchObject({ changed: null, baseline: "Selected (measure not recorded)" });
    expect(compare(selected("a"), selected("b")).changed).toBe(true);
    expect(compare(overlay(), summarizeMapViewState({ ...base, activeDatasetOverlayId: null })).changed).toBe(true);
  });

  it("formats source tokens and numeric display values for Explore side panels", () => {
    expect(formatSourceToken(undefined)).toBe("Unknown");
    expect(formatSourceToken("ccrs-ca")).toBe("Ccrs Ca");
    expect(formatSourceToken("  census__acs---tracts  ")).toBe("Census Acs Tracts");

    expect(formatCurrency(1250000)).toBe("$1,250,000");
    expect(formatCurrency(null)).toBe("Not measured");
    expect(formatCurrency(Number.NaN)).toBe("Not measured");

    expect(formatPercent(12.5)).toBe("12.5%");
    expect(formatPercent(undefined)).toBe("Not measured");

    expect(coerceNumber(42)).toBe(42);
    expect(coerceNumber(" 7.5 ")).toBe(7.5);
    expect(coerceNumber("not-a-number")).toBeNull();
    expect(coerceNumber(Number.POSITIVE_INFINITY)).toBeNull();
  });

  it("gates dataset overlay renderability by readiness and geography scope", () => {
    expect(canRenderDatasetCoverageOverlay(buildDataset())).toBe(true);
    expect(canRenderDatasetThematicOverlay(buildDataset())).toBe(true);

    expect(canRenderDatasetCoverageOverlay(buildDataset({ geographyScope: "point" }))).toBe(true);
    expect(canRenderDatasetThematicOverlay(buildDataset({ geographyScope: "point" }))).toBe(true);

    expect(canRenderDatasetCoverageOverlay(buildDataset({ overlayReady: false }))).toBe(false);
    expect(canRenderDatasetThematicOverlay(buildDataset({ thematicReady: false }))).toBe(false);

    expect(canRenderDatasetCoverageOverlay(buildDataset({ geographyScope: "county" }))).toBe(false);
    expect(canRenderDatasetThematicOverlay(buildDataset({ geographyScope: "county" }))).toBe(false);
    expect(canRenderDatasetCoverageOverlay(null)).toBe(false);
    expect(canRenderDatasetThematicOverlay(undefined)).toBe(false);
  });

  it("builds thematic paint expressions for score and point overlay metrics", () => {
    expect(buildThematicOverlayPaintExpression("overallScore")).toEqual(screeningScorePaint("overallScore"));

    expect(buildThematicOverlayPaintExpression(undefined)).toEqual(tractMeasurePaint("pctMinority"));

    expect(buildPointThematicOverlayColorExpression("fatalCount")).toEqual([
      "interpolate",
      ["linear"],
      ["coalesce", ["to-number", ["get", "fatalCount"]], 0],
      0,
      "#fbbf24",
      1,
      "#f97316",
      2,
      "#dc2626",
    ]);
    expect(buildPointThematicOverlayColorExpression("pedestrianInvolved")).toEqual([
      "case",
      ["==", ["get", "pedestrianInvolved"], true],
      "#ec4899",
      "#334155",
    ]);
  });

  it("renders a corridor with a withheld composite in neutral gray, not as a score", () => {
    const expression = buildAnalysisCorridorFillExpression();
    expect(expression[0]).toBe("case");
    expect(expression.at(-1)).toBe("#64748b");
    expect(JSON.stringify(expression)).not.toContain('"coalesce"');
  });
});
