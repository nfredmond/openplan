import type {
  AnalysisContextResponse,
  AnalysisResult,
  CorridorGeometry,
} from "@/app/(app)/explore/_components/_types";

type LinkedDataset = AnalysisContextResponse["linkedDatasets"][number];

export const corridorGeojson: CorridorGeometry = {
  type: "Polygon",
  coordinates: [
    [
      [-121.1, 39.1],
      [-121.0, 39.1],
      [-121.0, 39.2],
      [-121.1, 39.2],
      [-121.1, 39.1],
    ],
  ],
};

export function buildDataset(overrides: Partial<LinkedDataset> = {}): LinkedDataset {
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

export function buildAnalysisResult(overrides: Partial<AnalysisResult> = {}): AnalysisResult {
  return {
    runId: "run-1",
    title: "Corridor screen",
    createdAt: "2026-04-20T10:00:00.000Z",
    summary: "Summary",
    geojson: {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          geometry: corridorGeojson,
          properties: {
            kind: "census_tract",
            geoid: "06061000100",
            pctBelowPoverty: 18,
          },
        },
        {
          type: "Feature",
          geometry: corridorGeojson,
          properties: {
            kind: "analysis_corridor",
          },
        },
        {
          type: "Feature",
          geometry: {
            type: "Point",
            coordinates: [-121.05, 39.15],
          },
          properties: {
            kind: "crash_point",
            fatalCount: 1,
            injuryCount: 3,
          },
        },
      ],
    },
    metrics: {
      accessibilityScore: 81,
      safetyScore: 72,
      equityScore: 78,
      overallScore: 77,
    },
    ...overrides,
  };
}
