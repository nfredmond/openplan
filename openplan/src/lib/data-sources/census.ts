/**
 * Census / American Community Survey (ACS) data fetcher.
 *
 * Uses the Census Bureau API to pull demographics for census tracts
 * that intersect a given bounding box derived from a corridor polygon.
 *
 * Key tables used:
 *   - B01003_001E  Total population
 *   - B19013_001E  Median household income
 *   - B08301_001E  Total commuters (means of transport to work)
 *   - B08301_010E  Public transit commuters
 *   - B08301_019E  Walk commuters
 *   - B08301_018E  Bicycle commuters
 *   - B08301_021E  Work from home
 *   - B25044_001E  Vehicles available (total)
 *   - B25044_003E  Zero-vehicle households (owner)
 *   - B25044_010E  Zero-vehicle households (renter)
 *   - B03002_001E  Total population (race/ethnicity)
 *   - B03002_003E  White non-Hispanic
 *   - B03002_004E  Black/African American
 *   - B03002_012E  Hispanic/Latino
 *   - B17001_001E  Poverty status (total)
 *   - B17001_002E  Below poverty level
 */

import { censusApiKey, withCensusApiKey } from "./census-api-key";
import { fetchJsonWithRetry } from "./http";
import { pointInPolygon } from "@/lib/engagement/representativeness";

/** Source availability for numeric map fields; legacy raw counts stay compatible. */
export interface CensusTractOverlayAvailability {
  pctMinority: boolean;
  pctBelowPoverty: boolean;
  zeroVehiclePct: boolean;
  transitCommutePct: boolean;
  /** The other commute shares. No map field, but a corridor share skips a tract without its count. */
  walkCommutePct?: boolean;
  bikeCommutePct?: boolean;
  wfhCommutePct?: boolean;
}

export interface CensusTractData {
  /** Present on current ACS reads; absent on older saved inputs. */
  overlayAvailability?: CensusTractOverlayAvailability;
  /**
   * Shares the ACS gave people, households or commuters for, but no count. A
   * share whose universe is empty has no reading either, and is not listed:
   * nobody there can carry that burden.
   */
  withheldShares?: Array<keyof CensusTractOverlayAvailability>;
  /** The ACS gave no commuter total, which reads as 0 in `totalCommuters`. */
  commutersWithheld?: boolean;
  geoid: string;
  state: string;
  county: string;
  tract: string;
  population: number;
  medianIncome: number | null;
  totalCommuters: number;
  transitCommuters: number;
  walkCommuters: number;
  bikeCommuters: number;
  wfhCommuters: number;
  zeroVehicleHouseholds: number;
  totalHouseholds: number;
  pctMinority: number;
  pctBelowPoverty: number;
  // Raw counts retained alongside the derived percentages, because the
  // census_tracts table stores counts and its computed view derives the
  // percentages itself. Tract ingestion needs the counts; the corridor
  // scorecard uses the percentages. Keeping both means one ACS fetch serves
  // both rather than two parallel readers of the same endpoint.
  popWhiteNonHispanic: number;
  popBelowPoverty: number;
  /**
   * ACS B17001_001E — the population FOR WHOM POVERTY STATUS IS DETERMINED, and
   * the only correct denominator for a poverty rate. It is NOT the tract's total
   * population: ACS excludes institutionalized group quarters, military
   * barracks and college dormitories from this universe. Nationally the gap is a
   * few percent; in a tract containing a prison or a university it is enormous —
   * and those are exactly the tracts an equity finding turns on.
   *
   * Carried per tract rather than recomputed, because a rate can only be summed
   * across tracts as (sum of numerators / sum of denominators). Averaging
   * per-tract PERCENTAGES is what produced the defect this field fixes.
   */
  povertyUniverse: number;
  /**
   * ACS B03002_001E — the population universe for the race/ethnicity table, and
   * the denominator `pctMinority` was computed against. Kept for the same reason
   * as `povertyUniverse`: the corridor-level minority share is a sum of counts
   * over a sum of universes, never a mean of tract percentages.
   *
   * Both universes are 0 for a tract whose count the ACS withheld, so the tract
   * has no rate and adds to neither side of a corridor rate.
   */
  raceUniverse: number;
}

/**
 * Whether the returned demographics actually describe the drawn corridor or fell
 * back to the whole overlapping county set. This provenance MUST travel with the
 * numbers: a whole-county denominator read as if it were corridor-clipped is the
 * exact "confidently wrong" failure — the population/equity figures would be for
 * an area orders of magnitude larger than the study area, with nothing downstream
 * able to tell the difference.
 *
 * - `clipped`               — TIGER centroid clip succeeded; figures are corridor-scale.
 * - `touching_tracts`       — no block group center point fell inside the corridor
 *                             (a road-width corridor), so figures cover every tract
 *                             the corridor touches, each counted whole.
 * - `unclipped_county_fallback` — both lookups failed or were refused, so figures
 *                             cover the WHOLE overlapping county set.
 * - `empty`                 — no resolvable geography, or an outside answer the
 *                             figures depend on was missing (see
 *                             `censusIncompleteNote`); figures are zero.
 */
export type CensusClipStatus = "clipped" | "touching_tracts" | "unclipped_county_fallback" | "empty";

/** What a reader is told when the figures cover the tracts a corridor touches. */
export const CENSUS_TOUCHING_TRACTS_NOTE =
  "Figures cover every census tract this corridor touches. Tracts are counted whole, " +
  "so this is more people than live inside the corridor.";

export interface CensusClipProvenance {
  status: CensusClipStatus;
  /**
   * Tracts kept for the corridor: by center point when `clipped`, by touching
   * the corridor when `touching_tracts`, and 0 otherwise.
   */
  corridorTracts: number;
  /** Tracts in the overlapping counties — the size of the fallback set. */
  countyTracts: number;
  /**
   * Counties behind the figures. When figures are withheld, the counties they
   * depend on: those holding a kept tract, or every overlapping county for the
   * county fallback.
   */
  counties: number;
  /**
   * The four fields below are set only when figures are withheld, and then the
   * status is `empty`: what did come back would be a short total standing in for
   * the whole one. A county the kept tracts do not depend on never sets them.
   *
   * Counties whose census read failed.
   */
  countiesNotRead?: number;
  /** The reads failed and no Census API key was set, so a second run fails the same way. */
  censusKeyMissing?: boolean;
  /** Counties the Census answered for with no tract rows under that county code. */
  countiesWithoutFigures?: number;
  /** A corner's county lookup failed, so the county fallback could be missing a county. */
  countyLookupFailed?: boolean;
}

/** What a reader is told when census figures are withheld. Null when nothing was missing. */
export function censusIncompleteNote(clip: CensusClipProvenance): string | null {
  const of = (count: number) => `${count} of ${clip.counties} ${clip.counties === 1 ? "county" : "counties"} here`;
  if (clip.countiesNotRead && clip.censusKeyMissing) {
    return (
      "Census figures need a Census API key and none is set. " +
      "A workspace owner or admin can add a free one under Integration keys."
    );
  }
  if (clip.countiesNotRead) {
    return `The census read did not finish for ${of(clip.countiesNotRead)}, so census figures are withheld. Try again.`;
  }
  if (clip.countiesWithoutFigures) {
    return `Census returned no figures for ${of(clip.countiesWithoutFigures)}, so census figures are withheld.`;
  }
  if (clip.countyLookupFailed) {
    return "The county lookup did not finish for this study area, so census figures are withheld. Try again.";
  }
  return null;
}

/**
 * Which ACS universes actually had a denominator, per corridor.
 *
 * THE DEFECT THIS EXISTS FOR. Every scalar on `CensusSummary` is a `number`, and
 * every one of them is `0` when nothing was measured: `summarizeCensusTracts([])`
 * returns a fully-zeroed summary, and `pct(n, 0)` returns `0` rather than
 * refusing to answer. Those zeros then travelled as findings — "Population: 0",
 * "0% transit, 0% walk, 0% bike", "0% of households have zero vehicles" — into
 * the corridor scorecard, the deterministic summary, and (via
 * `buildInterpretationFacts`, which drops nulls and keeps zeros) into the
 * grant narrative as CITABLE facts. A corridor whose ACS read returned nothing
 * was therefore describable as a measured place with no people and no transit
 * riders, which is a stronger and more actionable claim than the truth.
 *
 * The crash lane already solved this shape: `CrashSummary.observed` is the fact,
 * and unobserved counts are nulled at the metrics boundary rather than narrated.
 * This is the same fix for the demographic lane, one universe at a time, because
 * an ACS read can answer some universes and not others.
 *
 * `false` means NOT MEASURED, which is a different fact from a measured zero and
 * must be rendered and cited differently. A tract with a genuine population of
 * zero (an industrial or park tract) is a measurement and stays `population:
 * true` — the discriminator is whether a DENOMINATOR existed, never whether the
 * numerator happened to be zero.
 */
export interface CensusMeasuredUniverses {
  /** Any tract rows at all. False means nothing below was measured either. */
  tracts: boolean;
  /** Population universe (B01003) — the denominator for the total-population figure. */
  population: boolean;
  /**
   * Race/ethnicity universe (B03002_001E) — the denominator for the minority
   * share. Separate from `population` because a tract can report a total
   * population while the race table is suppressed, and a minority share over a
   * suppressed universe is an absence, not 0%.
   */
  race: boolean;
  /**
   * Poverty universe (B17001_001E) — the denominator for the poverty share.
   * Separate from `population` for the same reason, and because the two are
   * genuinely different universes (see `CensusTractData.povertyUniverse`).
   */
  poverty: boolean;
  /** Commute universe (B08301 total) — the denominator for every mode share. */
  commuteMode: boolean;
  /**
   * Whether any tract gave both its commuters and that mode's count. False is a
   * mode the ACS withheld in every tract: its share is unknown, not 0%. Absent
   * on runs saved before these were kept.
   */
  transitCommute?: boolean;
  walkCommute?: boolean;
  bikeCommute?: boolean;
  wfhCommute?: boolean;
  /** Household universe (B25044 total) — the denominator for zero-vehicle share. */
  vehicleAccess: boolean;
  /** At least one tract reported a median income AND had population to weight it. */
  income: boolean;
}

export interface CensusSummary {
  tracts: CensusTractData[];
  totalPopulation: number;
  totalCommuters: number;
  medianIncomeWeighted: number | null;
  pctTransit: number;
  pctWalk: number;
  pctBike: number;
  pctWfh: number;
  pctZeroVehicle: number;
  pctMinority: number;
  pctBelowPoverty: number;
  /** How faithfully these figures describe the drawn corridor — see the type doc. */
  clip: CensusClipProvenance;
  /**
   * Which of the figures above are measurements and which are placeholder zeros.
   * Read this before narrating, rendering, or citing any of them — or call
   * `censusReportedFigures`, which applies it for you.
   */
  measured: CensusMeasuredUniverses;
}

/**
 * The corridor's ACS figures with every unmeasured one replaced by `null`.
 *
 * This is the boundary the rest of the app should consume. `null` is load-bearing
 * in three places at once: render sites already print "N/A" / "Not measured" for
 * it, `buildInterpretationFacts` DROPS null metrics so the model physically
 * cannot cite a figure nobody measured, and the deterministic summary can test it
 * to decide whether to write a sentence at all.
 */
export interface CensusReportedFigures {
  totalPopulation: number | null;
  medianIncome: number | null;
  pctTransit: number | null;
  pctWalk: number | null;
  pctBike: number | null;
  pctWfh: number | null;
  pctZeroVehicle: number | null;
  pctMinority: number | null;
  pctBelowPoverty: number | null;
}

/**
 * Apply the measurement coverage to the figures. One function, so the scorecard,
 * the narrative, the report, and the AI fact list cannot disagree about which
 * numbers exist — the divergence CLAUDE.md names as the seam-defect class.
 */
export function censusReportedFigures(census: CensusSummary): CensusReportedFigures {
  const measured = census.measured;
  return {
    totalPopulation: measured.tracts ? census.totalPopulation : null,
    medianIncome: measured.income ? census.medianIncomeWeighted : null,
    pctTransit: measured.commuteMode && measured.transitCommute !== false ? census.pctTransit : null,
    pctWalk: measured.commuteMode && measured.walkCommute !== false ? census.pctWalk : null,
    pctBike: measured.commuteMode && measured.bikeCommute !== false ? census.pctBike : null,
    pctWfh: measured.commuteMode && measured.wfhCommute !== false ? census.pctWfh : null,
    pctZeroVehicle: measured.vehicleAccess ? census.pctZeroVehicle : null,
    // Each share is withheld on ITS OWN universe. These used to ride on
    // `population`, which is a third universe again — so a tract set with people
    // but a suppressed race or poverty table published 0% as a measurement.
    pctMinority: measured.race ? census.pctMinority : null,
    pctBelowPoverty: measured.poverty ? census.pctBelowPoverty : null,
  };
}

/**
 * Why a universe has no figures, in a planner's words. Returned for the universes
 * that were NOT measured; `null` for the ones that were. The wording says what
 * did not happen, never "none found" — an unanswered read is not a finding of
 * zero.
 */
export function censusUniverseUnavailableNote(
  census: CensusSummary,
  universe: keyof CensusMeasuredUniverses
): string | null {
  if (census.measured[universe]) return null;
  if (!census.measured.tracts) {
    return (
      censusIncompleteNote(census.clip) ??
      "No census tract data was returned for this study area, so nothing here was measured."
    );
  }
  switch (universe) {
    case "population":
      return "The census tracts here reported no population universe, so population-weighted shares were not measured.";
    case "race":
      return "The census tracts here reported no race and ethnicity universe, so the minority share was not measured.";
    case "poverty":
      return "The census tracts here reported no population for whom poverty status was determined, so the poverty share was not measured.";
    case "commuteMode":
      return "The census tracts here reported no commuter universe, so commute mode shares were not measured.";
    case "vehicleAccess":
      return "The census tracts here reported no household universe, so vehicle access was not measured.";
    case "income":
      return "No census tract here reported a median household income that could be population-weighted.";
    default:
      return "This figure was not measured for the study area.";
  }
}

const EMPTY_CLIP: CensusClipProvenance = {
  status: "empty",
  corridorTracts: 0,
  countyTracts: 0,
  counties: 0,
};

const NOTHING_MEASURED: CensusMeasuredUniverses = {
  tracts: false,
  population: false,
  race: false,
  poverty: false,
  commuteMode: false,
  transitCommute: false,
  walkCommute: false,
  bikeCommute: false,
  wfhCommute: false,
  vehicleAccess: false,
  income: false,
};

interface BBox {
  minLon: number;
  minLat: number;
  maxLon: number;
  maxLat: number;
}

const CENSUS_BASE = "https://api.census.gov/data";
/**
 * The ACS 5-year vintage this module actually queries. Exported as the single
 * source of truth so provenance a consumer stamps on results (source id,
 * vintage, retrieval URL) is DERIVED from the year we fetched — never a separate
 * literal that can silently drift and claim the wrong vintage. Bump this one
 * place when a newer 5-year release lands.
 */
export const ACS_YEAR = "2023";
const ACS_DATASET = "acs/acs5";

/** Canonical ACS retrieval URL base for the vintage above (no key, no query). */
export const ACS_RETRIEVAL_URL = `${CENSUS_BASE}/${ACS_YEAR}/${ACS_DATASET}`;
// The key itself is attached by `withCensusApiKey` — the single place that
// knows how, so a new call site cannot omit it (see census-api-key.ts).

// TIGERweb's layers for the ACS year's own geography, so a county or tract id
// read here is one the ACS answers to. ACS 2023 and tigerWMS_ACS2023 are both
// the January 1, 2023 vintage (api.census.gov/data/2023/acs/acs5/geography.json
// and the service description, read 2026-12-28). The 2020 census layers and the
// FCC block lookup still file Connecticut under eight counties the ACS dropped
// in 2022. Layer numbers differ by service: check `?f=json` when ACS_YEAR changes.
const TIGER_ACS_LAYERS = `https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/tigerWMS_ACS${ACS_YEAR}/MapServer`;
/** Census tracts with their outlines. */
export const TIGER_ACS_TRACT_LAYER = `${TIGER_ACS_LAYERS}/8/query`;
// Block groups with their center points, used to clip the tract set to the
// corridor. Truncating the 12-digit GEOID to 11 digits gives the tract. The
// AequilibraE worker reads the 2020 layer: the same tracts outside Connecticut,
// with center points that differ by meters.
const TIGER_TRACT_LAYER = `${TIGER_ACS_LAYERS}/10/query`;
const TIGER_ACS_COUNTY_LAYER = `${TIGER_ACS_LAYERS}/82/query`;

const VARIABLES = [
  "B01003_001E", // total pop
  "B19013_001E", // median income
  "B08301_001E", // total commuters
  "B08301_010E", // transit
  "B08301_019E", // walk
  "B08301_018E", // bike
  "B08301_021E", // wfh
  "B25044_001E", // total HH (vehicles)
  "B25044_003E", // 0-veh owner
  "B25044_010E", // 0-veh renter
  "B03002_001E", // total pop (race)
  "B03002_003E", // white non-hisp
  "B17001_001E", // poverty total
  "B17001_002E", // below poverty
].join(",");

/**
 * Compute a bounding box from a GeoJSON polygon/multipolygon.
 */
/**
 * Bounding box of a study-area geometry, or null when it has no usable
 * coordinates.
 *
 * This MUST fail closed. It previously returned a Northern California box for a
 * degenerate geometry, and because the result feeds real ACS/LODES/crash
 * queries — not just a map camera — a user anywhere on Earth with an empty or
 * malformed geometry silently received demographics for Northern California.
 * Silently wrong is far worse than empty: nothing downstream could tell the
 * difference between "this is your area" and "this is somebody else's".
 */
export function bboxFromGeojson(geojson: { type: string; coordinates: number[][][] | number[][][][] }): BBox | null {
  const coords: number[][] = [];

  if (geojson.type === "Polygon") {
    for (const ring of geojson.coordinates as number[][][]) {
      for (const pt of ring) {
        coords.push(pt);
      }
    }
  } else {
    for (const poly of geojson.coordinates as number[][][][]) {
      for (const ring of poly) {
        for (const pt of ring) {
          coords.push(pt);
        }
      }
    }
  }

  if (coords.length === 0) {
    return null;
  }

  const lons = coords.map((c) => c[0]);
  const lats = coords.map((c) => c[1]);

  return {
    minLon: Math.min(...lons),
    maxLon: Math.max(...lons),
    minLat: Math.min(...lats),
    maxLat: Math.max(...lats),
  };
}

/**
 * The counties holding the bounding box's corners and center, under the codes
 * the ACS year uses. One request.
 *
 * `lookupFailed` is a request that did not come back. Points over open water
 * are answered with no county, which is not a failure.
 */
async function resolveCountiesFromBbox(
  bbox: BBox
): Promise<{ counties: Array<{ state: string; county: string }>; lookupFailed: boolean }> {
  const params = new URLSearchParams({
    geometry: JSON.stringify({
      points: [
        [bbox.minLon, bbox.minLat],
        [bbox.maxLon, bbox.minLat],
        [bbox.minLon, bbox.maxLat],
        [bbox.maxLon, bbox.maxLat],
        [(bbox.minLon + bbox.maxLon) / 2, (bbox.minLat + bbox.maxLat) / 2],
      ],
      spatialReference: { wkid: 4326 },
    }),
    geometryType: "esriGeometryMultipoint",
    inSR: "4326",
    spatialRel: "esriSpatialRelIntersects",
    outFields: "GEOID",
    returnGeometry: "false",
    f: "json",
  });
  const payload = await fetchJsonWithRetry<{ features?: Array<{ attributes?: { GEOID?: string } }>; error?: unknown }>(
    `${TIGER_ACS_COUNTY_LAYER}?${params.toString()}`,
    undefined,
    {
      timeoutMs: 20000,
      retries: 1,
      cacheTtlMs: 24 * 60 * 60 * 1000,
      cacheKey: `tiger-counties:${ACS_YEAR}:${bbox.minLon.toFixed(4)}:${bbox.minLat.toFixed(4)}:${bbox.maxLon.toFixed(4)}:${bbox.maxLat.toFixed(4)}`,
      // An answer naming no county is asked again on the next run.
      cacheWhen: (answer) => Boolean((answer as { features?: unknown[] } | null)?.features?.length),
    }
  );
  if (!payload || payload.error || !Array.isArray(payload.features)) return { counties: [], lookupFailed: true };

  const geoids = new Set(payload.features.map((feature) => String(feature.attributes?.GEOID ?? "")));
  return {
    counties: Array.from(geoids)
      .filter((geoid) => /^\d{5}$/.test(geoid))
      .map((geoid) => ({ state: geoid.slice(0, 2), county: geoid.slice(2) })),
    lookupFailed: false,
  };
}

/**
 * One county's tracts. Null is a read that failed. An empty list is the Census
 * answering that it has no tract rows under this county code, which a second
 * run will not change.
 */
async function fetchAcsForCounty({
  state,
  county,
}: {
  state: string;
  county: string;
}): Promise<CensusTractData[] | null> {
  const url = withCensusApiKey(
    `${CENSUS_BASE}/${ACS_YEAR}/${ACS_DATASET}?get=NAME,${VARIABLES}` +
      `&for=tract:*&in=state:${state}%20county:${county}`
  );

  const rows = await fetchJsonWithRetry<string[][]>(url, undefined, {
    timeoutMs: 14000,
    retries: 1,
    cacheTtlMs: 6 * 60 * 60 * 1000,
    cacheKey: `acs:${ACS_YEAR}:${state}:${county}`,
    emptyBody: [],
    // Only tract rows are kept. Anything else is asked again on the next run.
    cacheWhen: (payload) => Array.isArray(payload) && payload.length >= 2,
  });

  if (!Array.isArray(rows)) return null;
  if (rows.length < 2) return [];

  const header = rows[0];
  const colIndex = (name: string) => header.indexOf(name);

  return rows.slice(1).map((row) => {
    const num = (col: string): number => {
      const val = parseInt(row[colIndex(col)], 10);
      return isNaN(val) || val < 0 ? 0 : val;
    };
    const numOrNull = (col: string): number | null => {
      const val = parseInt(row[colIndex(col)], 10);
      return isNaN(val) || val < 0 ? null : val;
    };

    const totalPop = num("B01003_001E");
    // A SUPPRESSED COUNT IS NOT A ZERO. Reading a withheld white non-Hispanic
    // count as 0 made the tract 100% minority, and a withheld poverty count
    // made it 0% poor. A tract the ACS gave no count for has no reading for
    // that share: its universe here is 0, so it adds to neither side of the
    // rate in the corridor totals or in the stored tract table.
    const whiteCount = numOrNull("B03002_003E");
    const whiteNonHisp = whiteCount ?? 0;
    const totalPopRace = whiteCount === null ? 0 : num("B03002_001E");
    const povertyCount = numOrNull("B17001_002E");
    const belowPoverty = povertyCount ?? 0;
    const povertyTotal = povertyCount === null ? 0 : num("B17001_001E");
    const zeroVehOwner = numOrNull("B25044_003E");
    const zeroVehRenter = numOrNull("B25044_010E");
    const totalCommuters = num("B08301_001E");
    const transit = numOrNull("B08301_010E");
    const walk = numOrNull("B08301_019E");
    const bike = numOrNull("B08301_018E");
    const wfh = numOrNull("B08301_021E");
    const totalHH = num("B25044_001E");
    const withheld: Partial<Record<keyof CensusTractOverlayAvailability, boolean>> = {
      pctMinority: num("B03002_001E") > 0 && whiteCount === null,
      pctBelowPoverty: num("B17001_001E") > 0 && povertyCount === null,
      zeroVehiclePct: totalHH > 0 && (zeroVehOwner === null || zeroVehRenter === null),
      transitCommutePct: totalCommuters > 0 && transit === null,
      walkCommutePct: totalCommuters > 0 && walk === null,
      bikeCommutePct: totalCommuters > 0 && bike === null,
      wfhCommutePct: totalCommuters > 0 && wfh === null,
    };

    const stFips = row[colIndex("state")];
    const coFips = row[colIndex("county")];
    const trFips = row[colIndex("tract")];

    return {
      geoid: `${stFips}${coFips}${trFips}`,
      state: stFips,
      county: coFips,
      tract: trFips,
      population: totalPop,
      medianIncome: numOrNull("B19013_001E"),
      totalCommuters,
      transitCommuters: transit ?? 0,
      walkCommuters: walk ?? 0,
      bikeCommuters: bike ?? 0,
      wfhCommuters: wfh ?? 0,
      zeroVehicleHouseholds: (zeroVehOwner ?? 0) + (zeroVehRenter ?? 0),
      totalHouseholds: totalHH,
      pctMinority: totalPopRace > 0 ? Math.round(((totalPopRace - whiteNonHisp) / totalPopRace) * 1000) / 10 : 0,
      pctBelowPoverty: povertyTotal > 0 ? Math.round((belowPoverty / povertyTotal) * 1000) / 10 : 0,
      popWhiteNonHispanic: whiteNonHisp,
      popBelowPoverty: belowPoverty,
      povertyUniverse: povertyTotal,
      raceUniverse: totalPopRace,
      overlayAvailability: {
        pctMinority: totalPopRace > 0,
        pctBelowPoverty: povertyTotal > 0,
        zeroVehiclePct: totalHH > 0 && zeroVehOwner !== null && zeroVehRenter !== null,
        transitCommutePct: totalCommuters > 0 && transit !== null,
        walkCommutePct: totalCommuters > 0 && walk !== null,
        bikeCommutePct: totalCommuters > 0 && bike !== null,
        wfhCommutePct: totalCommuters > 0 && wfh !== null,
      },
      commutersWithheld: numOrNull("B08301_001E") === null,
      withheldShares: (Object.keys(withheld) as Array<keyof typeof withheld>).filter((share) => withheld[share]),
    } satisfies CensusTractData;
  });
}

/**
 * Fetch ACS data for all tracts in the given counties.
 *
 * Exported so census-tract ingestion reuses the exact same national ACS query
 * (any US county, keyless-optional) rather than standing up a parallel fetcher.
 */
export async function fetchAcsForCounties(
  counties: Array<{ state: string; county: string }>
): Promise<CensusTractData[]> {
  return (await Promise.all(counties.map(fetchAcsForCounty))).flatMap((tracts) => tracts ?? []);
}

const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : 0);

const COMMUTE_SHARES = {
  pctTransit: ["transitCommutePct", (t: CensusTractData) => t.transitCommuters],
  pctWalk: ["walkCommutePct", (t: CensusTractData) => t.walkCommuters],
  pctBike: ["bikeCommutePct", (t: CensusTractData) => t.bikeCommuters],
  pctWfh: ["wfhCommutePct", (t: CensusTractData) => t.wfhCommuters],
} as const;

/** Only tracts reporting every requested mode belong in the same denominator. */
export function commonCommuteTracts(tracts: CensusTractData[], keys: readonly (keyof typeof COMMUTE_SHARES)[]) {
  const complete = (t: CensusTractData) => keys.every((key) => t.overlayAvailability?.[COMMUTE_SHARES[key][0]] !== false);
  const group = tracts.filter((t) => t.totalCommuters > 0 && complete(t));
  return {
    group,
    tractsLeftOut: tracts.filter((t) => t.commutersWithheld || (t.totalCommuters > 0 && !complete(t))).length,
  };
}

/**
 * Commute shares of one group of commuters: the tracts that gave their commuter
 * total and every count asked for. Only shares from one call may be added or
 * subtracted. The shares on `CensusSummary` each stand on their own tracts, so
 * two of them can describe different people and pass 100% together.
 *
 * `shares` is null when no tract gave everything, or nobody commutes. Each is
 * rounded to a tenth like the single shares, so where no count is withheld a
 * sum of them is the sum of the shares on the page.
 */
export function combinedCommuteShares<K extends keyof typeof COMMUTE_SHARES>(
  tracts: CensusTractData[],
  keys: readonly K[]
): { shares: Record<K, number> | null; tractsLeftOut: number } {
  const { group, tractsLeftOut } = commonCommuteTracts(tracts, keys);
  const commuters = group.reduce((s, t) => s + t.totalCommuters, 0);
  const share = (key: K) => pct(group.reduce((s, t) => s + COMMUTE_SHARES[key][1](t), 0), commuters);
  return {
    shares: commuters > 0 ? (Object.fromEntries(keys.map((key) => [key, share(key)])) as Record<K, number>) : null,
    tractsLeftOut,
  };
}

/** The commute shares the accessibility score adds together. */
export const ACCESSIBILITY_COMMUTE_SHARES = ["pctTransit", "pctWalk", "pctBike"] as const;

/**
 * Summarize tract-level data into corridor-level statistics.
 */
export function summarizeCensusTracts(
  tracts: CensusTractData[],
  clip: CensusClipProvenance = EMPTY_CLIP
): CensusSummary {
  if (tracts.length === 0) {
    return {
      tracts: [],
      totalPopulation: 0,
      totalCommuters: 0,
      medianIncomeWeighted: null,
      pctTransit: 0,
      pctWalk: 0,
      pctBike: 0,
      pctWfh: 0,
      pctZeroVehicle: 0,
      pctMinority: 0,
      pctBelowPoverty: 0,
      clip,
      // The zeros above are placeholders, not readings. They are kept as numbers
      // so the scoring engine's arithmetic stays total, and disowned here so no
      // render, narrative, or citation can present them as findings.
      measured: NOTHING_MEASURED,
    };
  }

  const totalPop = tracts.reduce((s, t) => s + t.population, 0);
  const totalCommuters = tracts.reduce((s, t) => s + t.totalCommuters, 0);
  const vehicleTracts = tracts.filter((t) => t.overlayAvailability?.zeroVehiclePct !== false);
  const totalZeroVeh = vehicleTracts.reduce((s, t) => s + t.zeroVehicleHouseholds, 0);
  const totalHH = vehicleTracts.reduce((s, t) => s + t.totalHouseholds, 0);

  // Population-weighted median income
  const incomeTracts = tracts.filter((t) => t.medianIncome !== null && t.population > 0);
  const weightedIncome =
    incomeTracts.length > 0
      ? Math.round(
          incomeTracts.reduce((s, t) => s + (t.medianIncome! * t.population), 0) /
            incomeTracts.reduce((s, t) => s + t.population, 0)
        )
      : null;

  // A share shown by itself skips only the tracts that lack its own count.
  const ownShare = (key: keyof typeof COMMUTE_SHARES) => combinedCommuteShares(tracts, [key]).shares?.[key] ?? null;
  const pctTransit = ownShare("pctTransit");
  const pctWalk = ownShare("pctWalk");
  const pctBike = ownShare("pctBike");
  const pctWfh = ownShare("pctWfh");

  // MINORITY AND POVERTY ARE SUMS OF COUNTS OVER SUMS OF UNIVERSES — never means
  // of per-tract percentages.
  //
  // THE DEFECT THIS REPLACES, because it published a Title VI finding that was
  // not true. The poverty rate was a population-weighted mean of per-tract
  // percentages whose DENOMINATOR excluded every tract reporting 0% poverty:
  //
  //     sum(pctBelowPoverty * pop) / sum(pop WHERE pctBelowPoverty > 0)
  //
  // Numerator over all tracts, denominator over some of them. One poor tract
  // among nine affluent ones reported 30% below poverty where the truth is 3% —
  // a 10x overstatement — and `screenEquity` turns that number into the flag
  // "Corridor poverty rate indicates concentrated economic burden" at >= 20%,
  // rendered under a "Title VI / Environmental Justice Considerations" heading.
  // The exclusion was reaching for the right idea (a tract whose poverty
  // universe was suppressed should not dilute the rate) with the wrong
  // discriminator: `pctBelowPoverty === 0` cannot tell "nobody here is poor"
  // from "ACS published no poverty universe here". `povertyUniverse` can, so the
  // suppressed tract now contributes 0 to BOTH sides and a genuinely
  // zero-poverty tract contributes its people to the denominator, as it must.
  const totalRaceUniverse = tracts.reduce((s, t) => s + t.raceUniverse, 0);
  const totalWhiteNonHispanic = tracts.reduce((s, t) => s + t.popWhiteNonHispanic, 0);
  const weightedMinority = pct(totalRaceUniverse - totalWhiteNonHispanic, totalRaceUniverse);

  const totalPovertyUniverse = tracts.reduce((s, t) => s + t.povertyUniverse, 0);
  const totalBelowPoverty = tracts.reduce((s, t) => s + t.popBelowPoverty, 0);
  const weightedPoverty = pct(totalBelowPoverty, totalPovertyUniverse);

  return {
    tracts,
    totalPopulation: totalPop,
    totalCommuters,
    medianIncomeWeighted: weightedIncome,
    pctTransit: pctTransit ?? 0,
    pctWalk: pctWalk ?? 0,
    pctBike: pctBike ?? 0,
    pctWfh: pctWfh ?? 0,
    pctZeroVehicle: pct(totalZeroVeh, totalHH),
    pctMinority: weightedMinority,
    pctBelowPoverty: weightedPoverty,
    clip,
    // A universe is measured when its DENOMINATOR exists. A zero numerator over a
    // real denominator (nobody walks to work here) is a finding and stays one;
    // a zero over a zero denominator is the absence of a reading.
    measured: {
      tracts: true,
      population: totalPop > 0,
      race: totalRaceUniverse > 0,
      poverty: totalPovertyUniverse > 0,
      commuteMode: totalCommuters > 0,
      transitCommute: pctTransit !== null,
      walkCommute: pctWalk !== null,
      bikeCommute: pctBike !== null,
      wfhCommute: pctWfh !== null,
      vehicleAccess: totalHH > 0,
      income: incomeTracts.length > 0,
    },
  };
}

/**
 * Corridor-clip: the set of tract GEOIDs whose TIGER centroid falls inside the
 * drawn corridor polygon. Mirrors the AequilibraE worker's tract identification
 * so the app-side sketch lane sees the SAME corridor-scale study area, not every
 * tract in the overlapping counties. Returns null on any TIGERweb failure so the
 * caller falls back to the unclipped county set rather than erroring.
 */
async function fetchCorridorTractGeoids(
  corridorGeojson: { type: string; coordinates: number[][][] | number[][][][] },
  bbox: BBox
): Promise<Set<string> | null> {
  const url =
    `${TIGER_TRACT_LAYER}?where=1%3D1` +
    `&geometry=${bbox.minLon},${bbox.minLat},${bbox.maxLon},${bbox.maxLat}` +
    `&geometryType=esriGeometryEnvelope&spatialRel=esriSpatialRelIntersects` +
    `&outFields=GEOID,CENTLAT,CENTLON&returnGeometry=false&inSR=4326&resultRecordCount=5000&f=json`;

  try {
    const payload = await fetchJsonWithRetry<{
      features?: Array<{ attributes?: { GEOID?: string; CENTLAT?: string; CENTLON?: string } }>;
      error?: unknown;
      exceededTransferLimit?: boolean;
    }>(url, undefined, {
      timeoutMs: 20000,
      retries: 1,
      cacheTtlMs: 24 * 60 * 60 * 1000,
      cacheKey: `tiger-block-group-centers:${ACS_YEAR}:${bbox.minLon.toFixed(3)}:${bbox.minLat.toFixed(3)}:${bbox.maxLon.toFixed(3)}:${bbox.maxLat.toFixed(3)}`,
    });

    if (!payload || payload.error || !Array.isArray(payload.features)) return null;
    // A list the service cut short would clip the corridor to part of itself.
    if (payload.exceededTransferLimit) return null;

    const geoids = new Set<string>();
    for (const feat of payload.features) {
      const attrs = feat.attributes ?? {};
      const rawGeoid = String(attrs.GEOID ?? "");
      if (!rawGeoid) continue;
      // The layer serves 12-digit block-group ids; truncate to the 11-digit tract.
      const tractGeoid = rawGeoid.length > 11 ? rawGeoid.slice(0, 11) : rawGeoid;
      const lat = Number.parseFloat(String(attrs.CENTLAT ?? "").replace("+", ""));
      const lon = Number.parseFloat(String(attrs.CENTLON ?? "").replace("+", ""));
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      if (pointInPolygon(lon, lat, corridorGeojson as Parameters<typeof pointInPolygon>[2])) {
        geoids.add(tractGeoid);
      }
    }
    return geoids;
  } catch {
    return null;
  }
}

/**
 * The most corner points the touching-tract lookup will send. A longer outline
 * takes the county fallback and its warning instead of being thinned, because
 * thinning a road-width corridor can move it off the road.
 */
export const TOUCHING_TRACT_MAX_VERTICES = 2000;

/**
 * Esri reads a clockwise ring as an outer boundary and a counterclockwise one
 * as a hole cut out of it. GeoJSON says which ring is which by position and
 * does not promise a direction, so each ring is turned to match its role.
 */
function esriRing(ring: number[][], hole: boolean): number[][] {
  let doubledArea = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    doubledArea += (ring[i + 1][0] - ring[i][0]) * (ring[i + 1][1] + ring[i][1]);
  }
  const clockwise = doubledArea >= 0;
  return clockwise !== hole ? ring : [...ring].reverse();
}

/**
 * The tracts a corridor touches, for a corridor too narrow to hold any block
 * group center point. Asks the same TIGERweb layer which block groups intersect
 * the corridor's outline and keeps each one's 11-digit tract.
 *
 * Holes are sent as holes, so a tract wholly inside an excluded area is not
 * counted as touched.
 *
 * Returns null when the answer cannot be trusted to be whole: the outline is
 * over the vertex cap or has a ring that is not one, the request failed, the
 * service reported an error, or it cut the list short. The caller then keeps
 * the county set and says so.
 */
async function fetchTouchingTractGeoids(
  corridorGeojson: { type: string; coordinates: number[][][] | number[][][][] }
): Promise<Set<string> | null> {
  const polygons =
    corridorGeojson.type === "Polygon"
      ? [corridorGeojson.coordinates as number[][][]]
      : (corridorGeojson.coordinates as number[][][][]);
  const rings = polygons.flatMap((polygon) => polygon.map((ring, index) => ({ ring, hole: index > 0 })));
  const isRing = (ring: number[][]) =>
    Array.isArray(ring) && ring.length >= 4 && ring.every(([lon, lat]) => Number.isFinite(lon) && Number.isFinite(lat));
  if (rings.length === 0 || !rings.every(({ ring }) => isRing(ring))) return null;
  if (rings.reduce((sum, { ring }) => sum + ring.length, 0) > TOUCHING_TRACT_MAX_VERTICES) return null;

  const body = new URLSearchParams({
    where: "1=1",
    geometry: JSON.stringify({
      rings: rings.map(({ ring, hole }) => esriRing(ring, hole).map(([lon, lat]) => [lon, lat])),
      spatialReference: { wkid: 4326 },
    }),
    geometryType: "esriGeometryPolygon",
    inSR: "4326",
    spatialRel: "esriSpatialRelIntersects",
    outFields: "GEOID",
    returnGeometry: "false",
    resultRecordCount: "5000",
    f: "json",
  });

  try {
    // A POST because the outline does not fit in a URL. It only reads, so a
    // retry is safe. Not cached: the key would be the whole outline.
    const payload = await fetchJsonWithRetry<{
      features?: Array<{ attributes?: { GEOID?: string } }>;
      error?: unknown;
      exceededTransferLimit?: boolean;
    }>(
      TIGER_TRACT_LAYER,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString(),
      },
      { timeoutMs: 20000, retries: 1, retryNonIdempotentMethods: true }
    );

    if (!payload || payload.error || !Array.isArray(payload.features)) return null;
    if (payload.exceededTransferLimit) return null;

    const geoids = new Set<string>();
    for (const feat of payload.features) {
      const rawGeoid = String(feat.attributes?.GEOID ?? "");
      // A block group id is 12 digits and a tract id is 11. Anything else is not
      // an id this layer serves, and a list with one in it is not a whole answer.
      if (!/^\d{11,12}$/.test(rawGeoid)) return null;
      geoids.add(rawGeoid.slice(0, 11));
    }
    return geoids;
  } catch {
    return null;
  }
}

/**
 * Main entry: fetch Census/ACS data for tracts inside a corridor.
 *
 * The county ACS fetch returns every tract in the overlapping counties; the
 * result is then CLIPPED to tracts whose centroid falls inside the drawn
 * corridor, so a modest corridor in a populous county resolves to its true
 * study-area scale (fewer false sketch-cap trips) and the population denominator
 * is corridor-honest — not whole counties. When no center point falls inside
 * (a road-width corridor) or that lookup failed, it keeps the tracts the corridor
 * touches instead. Falls back to the unclipped set only when that second lookup
 * also fails or is refused, so a run never errors. When a county the kept set
 * depends on has no figures, it reports none at all: see `censusIncompleteNote`.
 */
export async function fetchCensusForCorridor(
  corridorGeojson: { type: string; coordinates: number[][][] | number[][][][] }
): Promise<CensusSummary> {
  const bbox = bboxFromGeojson(corridorGeojson);
  // No resolvable extent: report nothing rather than substituting a geography.
  if (!bbox) {
    return summarizeCensusTracts([]);
  }
  // An answer naming no county is not trusted alone: the tract lookups below
  // find the counties of their own tracts.
  const { counties, lookupFailed } = await resolveCountiesFromBbox(bbox);

  // Each county's tracts, or null when its read did not come back.
  const acsByCounty = new Map<string, CensusTractData[] | null>();
  const readCounties = async (keys: string[]) => {
    const reads = await Promise.all(
      keys.map((key) => fetchAcsForCounty({ state: key.slice(0, 2), county: key.slice(2, 5) }))
    );
    keys.forEach((key, index) => acsByCounty.set(key, reads[index]));
  };
  const countyTracts = () =>
    Array.from(
      new Map(
        Array.from(acsByCounty.values())
          .flatMap((tracts) => tracts ?? [])
          .map((tract) => [tract.geoid, tract])
      ).values()
    );
  // The tracts among `geoids` that have figures. The corner and center points
  // can miss a county the corridor crosses, so any such county is read first.
  const tractsAmong = async (geoids: Set<string> | null) => {
    if (!geoids || geoids.size === 0) return [];
    await readCounties(
      Array.from(new Set(Array.from(geoids, (geoid) => geoid.slice(0, 5)))).filter((key) => !acsByCounty.has(key))
    );
    return countyTracts().filter((tract) => geoids.has(tract.geoid));
  };

  const [, clipGeoids] = await Promise.all([
    readCounties(counties.map(({ state, county }) => `${state}${county}`)),
    fetchCorridorTractGeoids(corridorGeojson, bbox),
  ]);

  // Tracts whose TIGER centroid falls inside the drawn corridor. Empty when the
  // clip was unavailable (TIGERweb hiccup → clipGeoids null) OR matched nothing
  // (a corridor smaller than any tract centroid, or a GEOID mismatch).
  const corridorTracts = await tractsAmong(clipGeoids);
  const isClipped = corridorTracts.length > 0;

  // No center point inside: keep the tracts the corridor touches. A road-width
  // corridor holds no block group center point, and the county set is the wrong
  // answer for a road study.
  let touchingGeoids: Set<string> | null = null;
  let touchingTracts: CensusTractData[] = [];
  if (!isClipped) {
    touchingGeoids = await fetchTouchingTractGeoids(corridorGeojson);
    const matched = await tractsAmong(touchingGeoids);
    // Every touched tract must have its figures. A partial set would be a
    // total that is short without saying so, so it takes the county fallback.
    if (touchingGeoids && matched.length === touchingGeoids.size) {
      touchingTracts = matched;
    }
  }
  const isTouching = touchingTracts.length > 0;

  // The counties the kept figures depend on: those holding a kept tract, or
  // every county found for the county fallback. One of them without figures
  // leaves the total short, so all figures are withheld and the run says why.
  // A county a corner landed in that holds no kept tract takes nothing away.
  const keptGeoids = isClipped ? clipGeoids : isTouching ? touchingGeoids : null;
  const neededCounties = keptGeoids
    ? Array.from(new Set(Array.from(keptGeoids, (geoid) => geoid.slice(0, 5))))
    : Array.from(acsByCounty.keys());
  const countiesNotRead = neededCounties.filter((key) => acsByCounty.get(key) === null).length;
  const countiesWithoutFigures = neededCounties.filter((key) => acsByCounty.get(key)?.length === 0).length;
  // The fallback finds its counties from the corner points alone, so a failed
  // lookup hides them. The other two find theirs from tract ids.
  const countyLookupFailed = !keptGeoids && lookupFailed;
  if (countiesNotRead > 0 || countiesWithoutFigures > 0 || countyLookupFailed) {
    return summarizeCensusTracts([], {
      status: "empty",
      corridorTracts: 0,
      countyTracts: 0,
      counties: neededCounties.length,
      ...(countiesNotRead > 0 ? { countiesNotRead } : {}),
      ...(countiesNotRead > 0 && !censusApiKey() ? { censusKeyMissing: true } : {}),
      ...(countiesWithoutFigures > 0 ? { countiesWithoutFigures } : {}),
      ...(countyLookupFailed ? { countyLookupFailed } : {}),
    });
  }

  // No lookup named a county: there is nothing to read.
  if (acsByCounty.size === 0) {
    return summarizeCensusTracts([]);
  }
  const allTracts = countyTracts();

  // Keep the county set when both lookups yield nothing so a run never errors —
  // but record that fallback honestly so downstream disclosure can say the
  // figures cover the whole county, not the corridor. Never present a fallback
  // as a clip.
  const resultTracts = isClipped ? corridorTracts : isTouching ? touchingTracts : allTracts;
  const clip: CensusClipProvenance = {
    status: isClipped ? "clipped" : isTouching ? "touching_tracts" : "unclipped_county_fallback",
    corridorTracts: isClipped ? corridorTracts.length : touchingTracts.length,
    countyTracts: allTracts.length,
    counties: Array.from(acsByCounty.values()).filter((tracts) => tracts?.length).length,
  };

  return summarizeCensusTracts(resultTracts, clip);
}
