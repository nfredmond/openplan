/**
 * E5b — spatial / ecological representativeness SCREENING. Compares the ACS
 * demographics of the tracts engagement respondents came from against the
 * population-weighted average of the study area's tract rates: "did comments
 * come disproportionately from higher-income / lower-minority *tracts* than the
 * corridor as a whole?"
 *
 * WHY THAT AVERAGE AND NOT THE AREA'S CENSUS RATE. Answers that came in
 * proportion to population would average to exactly this figure, so any gap is
 * about who answered. The census rate divides by each table's own universe, so
 * it can differ from this average and is never what the label may call it.
 *
 * This is ECOLOGICAL — it infers context from geography, NOT from individuals —
 * over a self-selected, small-N, non-probability sample. It is a cue to check
 * outreach reach, never a statistical sample, a representativeness finding, or a
 * civil-rights determination. The pure math lives here (population- vs
 * respondent-weighted tract means + point-in-polygon assignment); the route does
 * the external ACS/TIGERweb fetching and caches the result.
 */

import type { CensusTractData, CensusTractOverlayAvailability } from "@/lib/data-sources/census";

export const REPRESENTATIVENESS_SCREENING_CAVEAT =
  "Ecological (area-based) screening: compares the ACS demographics of the tracts respondents came from against the population-weighted average of study-area tract rates, which can differ from the census rate for the area. It infers context from geography, not individuals, over a self-selected, small-N, non-probability sample: a cue to check who outreach reached, NOT a statistical sample, a representativeness finding, or a civil-rights determination.";

export type RepresentativenessMetricKey = "minority" | "belowPoverty" | "zeroVehicle" | "transit";

type MetricConfig = {
  key: RepresentativenessMetricKey;
  label: string;
  /** Per-tract value as a percent (0–100), or null when undefined for the tract. */
  value: (tract: CensusTractData) => number | null;
  /** Per-tract baseline weight (the ACS universe for this metric). */
  weight: (tract: CensusTractData) => number;
};

function rate(numerator: number, denominator: number): number | null {
  return denominator > 0 ? (numerator / denominator) * 100 : null;
}

/** A tract's share, or null where the ACS gave no count for it. A withheld count is not a zero. */
function read(share: keyof CensusTractOverlayAvailability, value: MetricConfig["value"]): MetricConfig["value"] {
  return (tract) => (tract.overlayAvailability?.[share] === false ? null : value(tract));
}

const METRICS: MetricConfig[] = [
  { key: "minority", label: "Residents of color (ACS)", value: read("pctMinority", (t) => t.pctMinority), weight: (t) => t.population },
  { key: "belowPoverty", label: "Residents below poverty", value: read("pctBelowPoverty", (t) => t.pctBelowPoverty), weight: (t) => t.population },
  {
    key: "zeroVehicle",
    label: "Zero-vehicle households",
    value: read("zeroVehiclePct", (t) => rate(t.zeroVehicleHouseholds, t.totalHouseholds)),
    weight: (t) => t.totalHouseholds,
  },
  {
    key: "transit",
    label: "Transit commuters",
    value: read("transitCommutePct", (t) => rate(t.transitCommuters, t.totalCommuters)),
    weight: (t) => t.totalCommuters,
  },
];

export type RepresentativenessMetric = {
  key: RepresentativenessMetricKey;
  label: string;
  /** Weighted average of the study area's tract rates (0–100), null if undefined. See `TRACT_AVERAGE_LABELS`. */
  baselinePct: number | null;
  /** Respondent-weighted implied share (0–100), null if no respondents/undefined. */
  respondentPct: number | null;
  /** respondentPct / baselinePct, null if not computable. <1 → under-represented. */
  representationRatio: number | null;
  status: "over" | "under" | "balanced" | "insufficient";
};

/** What `baselinePct` is, by measure: each is weighted by the people or households it is a share of. */
export const TRACT_AVERAGE_LABELS: Record<RepresentativenessMetricKey, string> = {
  minority: "population-weighted tract average",
  belowPoverty: "population-weighted tract average",
  zeroVehicle: "household-weighted tract average",
  transit: "commuter-weighted tract average",
};

export type RepresentativenessResult = {
  metrics: RepresentativenessMetric[];
  /** Respondents assignable to a study-area tract. */
  respondentCount: number;
  /** Tracts in the study area. */
  tractCount: number;
  underRepresented: RepresentativenessMetricKey[];
  caveat: string;
};

/**
 * Where the study-area bbox came from, strongest first.
 *
 * The point of preferring anything over `respondent_extent` is that a screen
 * whose job is finding who did NOT respond cannot be baselined on who did. A
 * comment cluster in one corner otherwise shrinks the study area to itself and
 * masks everyone it never reached — the exact blind spot this metric exists to
 * expose.
 *
 * `project_place` — the area the project itself states (20260728000009) — is the
 * strongest: it is the area the work covers, declared by a planner, independent
 * of who happened to answer.
 *
 * `project_corridor` is next: the corridor LineStrings linked to the campaign's
 * project. Narrower than the project's area and still independent of
 * respondents, but it describes an alignment rather than a catchment.
 *
 * `respondent_extent` is the fallback, and it is a disclosed weakness rather
 * than a neutral default. Until 20260728000009 it was the ONLY value this could
 * ever take, because no project could state an area and no route could create a
 * corridor — so every representativeness result ever produced was circular.
 */
export type StudyAreaSource = "respondent_extent" | "project_corridor" | "project_place";

/** Union bbox over corridor LineStrings ([lng, lat] pairs). Null when empty. */
export function bboxOfCorridorLines(lines: Array<[number, number][]>): LngLatBbox | null {
  return bboxOfPoints(lines.flat().map(([lng, lat]) => ({ lng, lat })));
}

/** The cached, campaign-level result persisted to representativeness_json. */
export type CampaignRepresentativeness = RepresentativenessResult & {
  computedAt: string;
  /** Approved, geolocated comments considered. */
  locatedRespondentCount: number;
  /** Of those, how many fell inside a study-area tract (== respondentCount). */
  studyAreaSource: StudyAreaSource;
};

export type LngLatBbox = { minLon: number; minLat: number; maxLon: number; maxLat: number };

/** Bounding box of respondent points (the engagement footprint), or null if none. */
export function bboxOfPoints(points: Array<{ lng: number; lat: number }>): LngLatBbox | null {
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  let any = false;
  for (const point of points) {
    if (!Number.isFinite(point.lng) || !Number.isFinite(point.lat)) continue;
    any = true;
    minLon = Math.min(minLon, point.lng);
    maxLon = Math.max(maxLon, point.lng);
    minLat = Math.min(minLat, point.lat);
    maxLat = Math.max(maxLat, point.lat);
  }
  return any ? { minLon, minLat, maxLon, maxLat } : null;
}

/** Expand a bbox by a degree buffer (≈2 km at 0.02°) so a tight cluster still
 * yields a study area with surrounding tracts to compare against. */
export function bufferBbox(bbox: LngLatBbox, bufferDeg = 0.02): LngLatBbox {
  return {
    minLon: bbox.minLon - bufferDeg,
    minLat: bbox.minLat - bufferDeg,
    maxLon: bbox.maxLon + bufferDeg,
    maxLat: bbox.maxLat + bufferDeg,
  };
}

/** A bbox as a closed GeoJSON Polygon (for the ACS corridor fetch). */
export function bboxToPolygon(bbox: LngLatBbox): { type: "Polygon"; coordinates: number[][][] } {
  return {
    type: "Polygon",
    coordinates: [
      [
        [bbox.minLon, bbox.minLat],
        [bbox.maxLon, bbox.minLat],
        [bbox.maxLon, bbox.maxLat],
        [bbox.minLon, bbox.maxLat],
        [bbox.minLon, bbox.minLat],
      ],
    ],
  };
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Weighted mean of a per-tract percent, skipping tracts with null value or
 * non-positive weight. */
function weightedMean(
  tracts: CensusTractData[],
  valueFn: (t: CensusTractData) => number | null,
  weightFn: (t: CensusTractData) => number
): number | null {
  let numerator = 0;
  let denominator = 0;
  for (const tract of tracts) {
    const value = valueFn(tract);
    const weight = weightFn(tract);
    if (value === null || !(weight > 0)) continue;
    numerator += value * weight;
    denominator += weight;
  }
  return denominator > 0 ? numerator / denominator : null;
}

/**
 * Compare respondent-implied tract demographics to the study-area baseline.
 * `respondentCountByGeoid` maps a tract geoid → how many respondents fell in it.
 * `balancedBandPct` (default 0.2) is the ratio band that counts as "balanced".
 */
export function buildRepresentativeness(
  tracts: CensusTractData[],
  respondentCountByGeoid: Map<string, number>,
  options?: { balancedBandPct?: number }
): RepresentativenessResult {
  const band = options?.balancedBandPct ?? 0.2;
  const respondentWeight = (tract: CensusTractData) => respondentCountByGeoid.get(tract.geoid) ?? 0;
  const respondentTotal = tracts.reduce((sum, tract) => sum + respondentWeight(tract), 0);

  const metrics: RepresentativenessMetric[] = METRICS.map((metric) => {
    const usable = tracts.filter((tract) => metric.value(tract) !== null && metric.weight(tract) > 0);
    const baselinePct = weightedMean(tracts, metric.value, metric.weight);
    const respondentPct = respondentTotal > 0 ? weightedMean(tracts, metric.value, respondentWeight) : null;

    let representationRatio: number | null = null;
    let status: RepresentativenessMetric["status"] = "insufficient";
    // One tract is compared with itself, so its ratio is 1.00 whatever the
    // comments say. A tract whose count was withheld does not make two.
    if (usable.length >= 2 && baselinePct !== null && respondentPct !== null && baselinePct > 0) {
      representationRatio = respondentPct / baselinePct;
      status =
        representationRatio < 1 - band ? "under" : representationRatio > 1 + band ? "over" : "balanced";
    }

    return {
      key: metric.key,
      label: metric.label,
      baselinePct: baselinePct === null ? null : round1(baselinePct),
      respondentPct: respondentPct === null ? null : round1(respondentPct),
      representationRatio: representationRatio === null ? null : round2(representationRatio),
      status,
    };
  });

  return {
    metrics,
    respondentCount: respondentTotal,
    tractCount: tracts.length,
    underRepresented: metrics.filter((m) => m.status === "under").map((m) => m.key),
    caveat: REPRESENTATIVENESS_SCREENING_CAVEAT,
  };
}

// ---- Point-in-polygon (ray casting) — assign respondent points to tracts ----

type Ring = number[][];

function pointInRing(lng: number, lat: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersects = yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

type PolygonGeometry =
  | { type: "Polygon"; coordinates: number[][][] }
  | { type: "MultiPolygon"; coordinates: number[][][][] };

/** True if the point is inside the polygon's outer ring and not inside a hole. */
export function pointInPolygon(lng: number, lat: number, geometry: PolygonGeometry): boolean {
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  for (const polygon of polygons) {
    if (polygon.length === 0) continue;
    if (!pointInRing(lng, lat, polygon[0])) continue;
    let inHole = false;
    for (let h = 1; h < polygon.length; h += 1) {
      if (pointInRing(lng, lat, polygon[h])) {
        inHole = true;
        break;
      }
    }
    if (!inHole) return true;
  }
  return false;
}

export type TractFeature = { geoid: string; geometry: PolygonGeometry | null };

/**
 * Assign each respondent point to the first tract whose polygon contains it and
 * return per-geoid respondent counts. Points outside every tract are dropped
 * (they're outside the study area). Pure — the tract polygons come from the
 * route's TIGERweb fetch.
 */
export function assignRespondentsToTracts(
  respondents: Array<{ lng: number; lat: number }>,
  tractFeatures: TractFeature[]
): Map<string, number> {
  const counts = new Map<string, number>();
  const withGeometry = tractFeatures.filter(
    (t): t is TractFeature & { geometry: PolygonGeometry } => t.geometry !== null
  );
  for (const respondent of respondents) {
    if (!Number.isFinite(respondent.lng) || !Number.isFinite(respondent.lat)) continue;
    for (const tract of withGeometry) {
      if (pointInPolygon(respondent.lng, respondent.lat, tract.geometry)) {
        counts.set(tract.geoid, (counts.get(tract.geoid) ?? 0) + 1);
        break;
      }
    }
  }
  return counts;
}
