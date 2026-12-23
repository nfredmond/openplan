/**
 * Nevada County 2026-03-24 screening run — canonical evidence catalog.
 *
 * This module is the single source of truth for the verbatim caveats,
 * validation metrics, screening gate, and facility ranking that both the
 * public `/examples` page and the authed `/county-runs/[id]` surface render.
 * Keeping the strings here prevents the language from drifting between the
 * public transparency view and the operator-facing view.
 *
 * All strings must match the validation artifact at
 * `data/screening-runs/nevada-county-runtime-norenumber-freeze-20260324/
 *  validation/validation_summary.json`.
 *
 * If that artifact is re-validated or superseded, update this module and
 * cross-check both consumers before shipping.
 */


/**
 * The run's worst validation figure, as a NUMBER. Every surface that states
 * this figure derives it from here (the gate reason, the metrics table, the
 * /examples rail, /legal's published ceiling) so the copies cannot drift —
 * /legal carried its own hardcoded "237.62" that would have silently gone
 * stale the moment a new example was published (2026-08-03 review).
 */
export const NEVADA_COUNTY_MAX_APE_PERCENT = 237.62;

export const NEVADA_COUNTY_SCREENING_GATE = {
  statusLabel: "internal prototype only",
  reason: `At least one core facility has ${NEVADA_COUNTY_MAX_APE_PERCENT}% absolute percent error, above the 50.00% critical-facility threshold.`,
} as const;

export const NEVADA_COUNTY_CAVEATS_VERBATIM: readonly string[] = [
  "screening-grade only",
  "OSM default speeds/capacities",
  "tract fragments are not calibrated TAZs",
  "jobs are estimated from tract-scale demographic proxies",
  "external gateways are inferred from major boundary-crossing roads",
];

export type NevadaCountyValidationMetric = {
  label: string;
  value: string;
  note?: string;
};

export const NEVADA_COUNTY_VALIDATION_METRICS: readonly NevadaCountyValidationMetric[] = [
  { label: "Stations total", value: "5" },
  { label: "Stations matched", value: "5 of 5" },
  { label: "Median APE", value: "27.4%" },
  { label: "Mean APE", value: "68.75%" },
  { label: "Min APE", value: "4.10%" },
  {
    label: "Max APE",
    value: `${NEVADA_COUNTY_MAX_APE_PERCENT}%`,
    note: "Above the 50% critical-facility threshold: disqualifies this run from outward modeling claims.",
  },
  { label: "Spearman ρ (facility ranking)", value: "0.40" },
];

export type NevadaCountyFacilityRankingRow = {
  station: string;
  observed: string;
  modeled: string;
  obsRank: number;
  modRank: number;
};

export const NEVADA_COUNTY_FACILITY_RANKING: readonly NevadaCountyFacilityRankingRow[] = [
  { station: "SR 20 at Jct Rte 49", observed: "45,500", modeled: "73,666", obsRank: 1, modRank: 1 },
  { station: "SR 20 at Brunswick Rd", observed: "35,500", modeled: "30,975", obsRank: 2, modRank: 3 },
  { station: "SR 49 at South Grass Valley", observed: "26,000", modeled: "27,067", obsRank: 3, modRank: 4 },
  { station: "SR 20 at Penn Valley Dr", observed: "17,500", modeled: "12,705", obsRank: 4, modRank: 5 },
  { station: "SR 174 at Brunswick Rd", observed: "10,300", modeled: "34,775", obsRank: 5, modRank: 2 },
];

export const NEVADA_COUNTY_RUN_CONTEXT = {
  runId: "nevada-county-runtime-norenumber-freeze-20260324",
  engine: "AequilibraE screening runtime",
  createdAt: "2026-03-24T19:42:28Z",
  countsSource: "Caltrans 2023 priority counts (five-station subset)",
} as const;

/**
 * Four of the five count locations fit this map. Penn Valley is west of the frame.
 * The basemap uses Census 2023 TIGER/Line roads (the pilot's network_links.geojson)
 * over USGS 3DEP shaded relief (1/3 arc-second, n40w122 and n40w121).
 * Faced north, EPSG:32610, 7 m pixels, top left 663008.52 E, 4346597.48 N.
 * Percentages locate the corresponding Caltrans points on the 1600 by 1200 image,
 * from workers/aequilibrae_worker/data/validation/nevada_county_aadt_2023_caltrans_raw.geojson.
 * These are count sites, not inferred locations of assigned model links.
 */
export const NEVADA_COUNTY_COUNT_MAP = {
  title: "Grass Valley traffic counts",
  place: "Grass Valley",
  region: "Nevada County, California",
  image: "/grass-valley.webp",
  stations: [
    { station: "SR 20 at Brunswick Rd", x: 57.614, y: 22.344 },
    { station: "SR 20 at Jct Rte 49", x: 33.556, y: 56.86 },
    { station: "SR 49 at South Grass Valley", x: 40.615, y: 68.942 },
    { station: "SR 174 at Brunswick Rd", x: 78.046, y: 70.777 },
  ].map(({ station, x, y }) => {
    const count = NEVADA_COUNTY_FACILITY_RANKING.find((row) => row.station === station);
    if (!count) throw new Error(`Missing published count for ${station}`);
    return { station, x, y, observed: count.observed };
  }),
} as const;
