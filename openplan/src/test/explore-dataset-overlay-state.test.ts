import { describe, expect, it } from "vitest";

import { buildDatasetOverlayState } from "@/app/(app)/explore/_components/explore-dataset-overlay-state";
import { buildAnalysisResult, buildDataset, corridorGeojson } from "./helpers/explore-overlay";

describe("buildDatasetOverlayState", () => {
  it("builds tract thematic overlay features from census tract result geometry", () => {
    const state = buildDatasetOverlayState({
      selectedDataset: buildDataset(),
      analysisResult: buildAnalysisResult(),
      corridorGeojson,
    });

    expect(state.mode).toBe("thematic_overlay");
    expect(state.geographyScope).toBe("tract");
    expect(state.featureCollection.features).toHaveLength(1);
    expect(state.featureCollection.features[0].properties).toMatchObject({
      kind: "census_tract",
      geoid: "06061000100",
      overlayDatasetName: "Equity screen",
      overlayDatasetId: "dataset-1",
      overlayMode: "thematic_overlay",
      overlayMetricKey: "pctBelowPoverty",
    });
  });

  it("builds corridor overlay features with analysis metric properties", () => {
    const state = buildDatasetOverlayState({
      selectedDataset: buildDataset({
        geographyScope: "corridor",
        geometryAttachment: "analysis_corridor",
        thematicMetricKey: null,
        thematicReady: false,
      }),
      analysisResult: buildAnalysisResult(),
      corridorGeojson,
    });

    expect(state.mode).toBe("coverage_footprint");
    expect(state.geographyScope).toBe("corridor");
    expect(state.featureCollection.features).toHaveLength(1);
    expect(state.featureCollection.features[0].properties).toMatchObject({
      kind: "dataset_coverage_corridor",
      overlayDatasetName: "Equity screen",
      overlayMode: "coverage_footprint",
      overallScore: 77,
      accessibilityScore: 81,
      safetyScore: 72,
      equityScore: 78,
    });
  });

  it("returns an empty overlay when no renderable dataset is selected", () => {
    const state = buildDatasetOverlayState({
      selectedDataset: buildDataset({ overlayReady: false }),
      analysisResult: buildAnalysisResult(),
      corridorGeojson,
    });

    expect(state.mode).toBeNull();
    expect(state.geographyScope).toBeNull();
    expect(state.featureCollection).toEqual({ type: "FeatureCollection", features: [] });
  });

  it("builds point thematic overlay features from crash point result geometry", () => {
    const state = buildDatasetOverlayState({
      selectedDataset: buildDataset({
        geographyScope: "point",
        geometryAttachment: "analysis_crash_points",
        thematicMetricKey: "fatalCount",
        thematicMetricLabel: "Fatal crashes",
      }),
      analysisResult: buildAnalysisResult(),
      corridorGeojson,
    });

    expect(state.mode).toBe("thematic_overlay");
    expect(state.geographyScope).toBe("point");
    expect(state.featureCollection.features).toHaveLength(1);
    expect(state.featureCollection.features[0].properties).toMatchObject({
      kind: "crash_point",
      fatalCount: 1,
      injuryCount: 3,
      overlayDatasetName: "Equity screen",
      overlayDatasetId: "dataset-1",
      overlayMode: "thematic_overlay",
      overlayMetricKey: "fatalCount",
    });
  });
});
