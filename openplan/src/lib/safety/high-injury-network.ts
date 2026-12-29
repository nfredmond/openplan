/**
 * High-injury network: which stretches of road carry the most severe crashes
 * per mile in the selected years.
 *
 * METHOD, stated once so the screen, the packet and the tests share it:
 *
 *   - Roads come from `road-cells.ts`: named Census roads near each crash.
 *     No road is fetched here. A crash whose surroundings were not looked up
 *     yet is counted and said, and never put on a road, because the nearest
 *     road may be one that is not stored.
 *   - Each road line is cut into pieces of about half a mile. A leftover piece
 *     shorter than a quarter mile joins the piece before it.
 *   - Each crash goes to the nearest piece within 50 meters. A crash farther
 *     than that from any road is counted as not placed, never dropped.
 *   - Crashes per mile divide by the piece length, with a quarter-mile floor so
 *     one crash on a short stub cannot top the list.
 *   - With no named road near any crash, crashes are grouped into half-mile grid
 *     squares instead, ranked by crash count, and no per-mile figure is given.
 *     A square is named by the nearest known road within 150 meters of its
 *     crashes, or says the name is unavailable. It is never called a road.
 *
 * WHAT COUNTS. A source that separates serious injuries gives a KSI network
 * (fatal plus serious-injury crashes). A source that does not gives a network
 * of fatal crashes only, and every label says so at the figure. A source whose
 * severity coverage is not recorded gives no network at all.
 *
 * Pure: no database, no network. The loader and routes decide what to pass.
 */

import { counted } from "@/lib/text/words";
import type { CrashSeverity } from "./sources/types";
import { isCrashSeverityCompleteness, separatesSeriousInjuries } from "./serious-injury-availability";
import {
  matchSafetyRoadIdentity,
  pointToSegmentMeters,
  ROAD_NAMES_NOT_SET_UP,
  roadDisplayName,
  wrapLongitude,
  type RoadLookUpBlock,
  type SafetyRoadContextFeature,
} from "./road-context";

export type HighInjuryNetworkBasis = "ksi" | "fatal_only";
export type HighInjuryNetworkMethod = "road_segments" | "grid_cells";

export type SegmentCrashPattern = "rear_end" | "hit_object" | "overturn" | "pedestrian" | "bicyclist";
export type HighInjuryNetworkCrash = {
  patterns?: SegmentCrashPattern[];
  id: string;
  longitude: number;
  latitude: number;
  severity: CrashSeverity;
};

type LineGeometry = { type: "LineString"; coordinates: [number, number][] };
type PolygonGeometry = { type: "Polygon"; coordinates: [number, number][][] };

export type HighInjuryNetworkSegment = {
  /** Picker only. Never part of ranking, segment identity or saved evidence. */
  patterns?: Partial<Record<SegmentCrashPattern, number>>;
  /** The same for the same road line of one road edition, or the same square: `road:<line key>:<piece>` or `grid:<col>:<row>`. */
  id: string;
  rank: number;
  /** True when another listed segment shares this rank. */
  tied: boolean;
  label: string;
  geometry: LineGeometry | PolygonGeometry;
  /** Measured piece length. Null for a grid square, which has no road length. */
  lengthMiles: number | null;
  crashCount: number;
  fatalCrashCount: number;
  /** Null when the source does not separate serious injuries. Never 0 for unknown. */
  seriousInjuryCrashCount: number | null;
  /** Null for a grid square. */
  crashesPerMile: number | null;
  /** Road source and vintage, or null for a grid square. */
  roadSource: string | null;
};

export type HighInjuryNetworkUnavailableReason =
  | "severity_coverage_unknown"
  | "crash_read_failed"
  | "too_many_crashes"
  | "road_read_failed"
  | "year_scope_unavailable"
  | "custody_unavailable";

export type HighInjuryNetwork =
  | {
      status: "unavailable";
      reason: HighInjuryNetworkUnavailableReason;
      basis: HighInjuryNetworkBasis | null;
    }
  | {
      status: "computed";
      basis: HighInjuryNetworkBasis;
      method: HighInjuryNetworkMethod;
      /** Exact requested-year selection, not evidence of complete observation. */
      years: number[];
      /** Ranked, at most `listLimit` long. */
      segments: HighInjuryNetworkSegment[];
      /** Crashes in scope for the years shown, counted in the database. */
      crashesConsidered: number;
      /** Of those, how many landed on a road piece or grid square. */
      crashesPlaced: number;
      /**
       * Crashes whose surroundings were not looked up for named roads yet.
       * Absent when no road lookup applies to this ranking.
       */
      crashesNotLookedUp?: number;
      /** Why those cannot be looked up, when they cannot. */
      lookUpBlocked?: RoadLookUpBlock;
      /** Pieces or squares holding at least one crash, before the list limit. */
      segmentsWithCrashes: number;
      /** Length of the named roads near the ranked crashes. Null for the grid method. */
      roadMilesReviewed: number | null;
      /** Length of the listed pieces. Null for the grid method. */
      listedMiles: number | null;
      /** Crashes on the listed segments. */
      listedCrashes: number;
      roadSources: string[];
      parameters: HighInjuryNetworkParameters;
    };

export type HighInjuryNetworkParameters = {
  segmentLengthMiles: number;
  minimumRateLengthMiles: number;
  snapMeters: number;
  gridSizeMiles: number;
  listLimit: number;
};

export const HIGH_INJURY_NETWORK_PARAMETERS: HighInjuryNetworkParameters = {
  segmentLengthMiles: 0.5,
  minimumRateLengthMiles: 0.25,
  snapMeters: 50,
  gridSizeMiles: 0.5,
  listLimit: 20,
};

const METERS_PER_MILE = 1609.344;
/** Stored road pieces are cut to this length, so changing it needs the stored pieces emptied. */
export const HIGH_INJURY_NETWORK_PIECE_METERS = HIGH_INJURY_NETWORK_PARAMETERS.segmentLengthMiles * METERS_PER_MILE;
const EARTH_RADIUS_METERS = 6_371_008.8;
const METERS_PER_DEGREE_LATITUDE = (EARTH_RADIUS_METERS * Math.PI) / 180;
const TIE_TOLERANCE = 1e-9;

/**
 * What the source lets this network count, from the acquisition's recorded
 * severity coverage. Null means coverage is not recorded, so nothing is ranked.
 */
export function highInjuryNetworkBasis(severityCompleteness: string | null | undefined): HighInjuryNetworkBasis | null {
  // The recorded completeness is `seriousInjuryAvailability(...).effective`,
  // written at acquisition, so the network ranks on serious injuries exactly
  // when every other surface says they are separated.
  if (separatesSeriousInjuries(severityCompleteness)) return "ksi";
  if (isCrashSeverityCompleteness(severityCompleteness)) return "fatal_only";
  return null;
}

/** The severities the loader should read for a basis. */
export function highInjuryNetworkSeverities(basis: HighInjuryNetworkBasis): readonly CrashSeverity[] {
  return basis === "ksi" ? ["fatal", "severe_injury"] : ["fatal"];
}

/** The measure's name, as printed beside the figure. */
export function highInjuryNetworkMeasureLabel(basis: HighInjuryNetworkBasis, method: HighInjuryNetworkMethod): string {
  const crashes = basis === "ksi" ? "Fatal and serious-injury crashes" : "Fatal crashes";
  const scope = method === "road_segments" ? "per mile" : "per half-mile square";
  return basis === "ksi" ? `${crashes} ${scope}` : `${crashes} ${scope} (fatal crashes only)`;
}

/** List sparse selections without implying that the intervening years were selected. */
export function describeHighInjuryNetworkYears(years: readonly number[]): string {
  return years.length === 0
    ? "Requested crash years not recorded"
    : `Requested crash years: ${joinCrashYears(years, "–", ", ")}`;
}

/** Consecutive years as first and last. A gap lists every year, so it never reads as a range. */
export function joinCrashYears(years: readonly number[], range: string, list: string): string {
  const sorted = [...new Set(years)].sort((a, b) => a - b);
  const consecutive = sorted.length > 1 && sorted.every((year, index) => index === 0 || year === sorted[index - 1] + 1);
  return consecutive ? `${sorted[0]}${range}${sorted[sorted.length - 1]}` : sorted.join(list);
}

/** How the ranking was built. Why there are squares and not roads is in the coverage sentence. */
export function describeHighInjuryNetworkMethod(
  method: HighInjuryNetworkMethod,
  parameters: HighInjuryNetworkParameters = HIGH_INJURY_NETWORK_PARAMETERS,
): string {
  if (method === "grid_cells") {
    return `Crashes are grouped into ${parameters.gridSizeMiles}-mile grid squares and ranked by count. This is a grid, not a road network, and gives no per-mile figure.`;
  }
  return `Road lines are cut into pieces of about ${parameters.segmentLengthMiles} mile. Each crash goes to the nearest piece within ${parameters.snapMeters} meters. Pieces shorter than ${parameters.minimumRateLengthMiles} mile are measured as ${parameters.minimumRateLengthMiles} mile.`;
}

/** Why no network was ranked, in plain words. */
export function describeHighInjuryNetworkUnavailable(reason: HighInjuryNetworkUnavailableReason): string {
  switch (reason) {
    case "severity_coverage_unknown":
      return "This acquisition does not record which severities its source separates, so no high-injury network is ranked. That is missing coverage, not a finding.";
    case "crash_read_failed":
      return "OpenPlan could not read the severe crashes for this ranking. That is a failed read, not a finding that no road stands out.";
    case "too_many_crashes":
      return "This area holds more severe crashes than OpenPlan ranks in one pass. Pick a smaller study area. No ranking is shown rather than a partial one.";
    case "road_read_failed":
      return "Stored road names could not be read, so no high-injury network is ranked. That is a failed read, not an absence of roads.";
    case "year_scope_unavailable":
      return "Requested crash years are missing, invalid, or outside the selected range, so no high-injury network is ranked. This does not establish zero crashes or complete observation coverage.";
    case "custody_unavailable":
      return "This acquisition's stored records do not reconcile with its recorded total, so no high-injury network is ranked.";
  }
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/** Great-circle distance, used for road lengths. */
export function haversineMeters(a: [number, number], b: [number, number]): number {
  const dLat = toRadians(b[1] - a[1]);
  const dLon = toRadians(b[0] - a[0]);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(a[1])) * Math.cos(toRadians(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

function interpolate(a: [number, number], b: [number, number], ratio: number): [number, number] {
  return [wrapLongitude(a[0] + wrapLongitude(b[0] - a[0]) * ratio), a[1] + (b[1] - a[1]) * ratio];
}

/** FNV-1a, 32-bit, as 8 hex characters. Enough to tell road lines apart in one project. */
function shortHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * The key of a whole road line, from what it is and not from the row that
 * stores it. Only maps frozen before road pieces were stored are redrawn with
 * it. A stored piece carries its own id.
 */
export function roadLineKey(road: Pick<SafetyRoadContextFeature, "sourceId" | "vintage" | "name" | "geometry">): string {
  const coordinates = road.geometry.coordinates;
  const first = coordinates[0];
  const last = coordinates[coordinates.length - 1];
  const point = (position: [number, number] | undefined) =>
    position ? `${position[0].toFixed(6)},${position[1].toFixed(6)}` : "none";
  return shortHash(
    [road.sourceId, road.vintage, road.name, point(first), point(last), coordinates.length].join("|"),
  );
}

type RoadPiece = {
  id: string;
  roadName: string;
  roadSource: string;
  coordinates: [number, number][];
  lengthMeters: number;
};

/**
 * Cut one line into pieces of `pieceMeters`. The final leftover joins the piece
 * before it when it is shorter than half a piece.
 */
export function cutLineIntoPieces(
  coordinates: readonly [number, number][],
  pieceMeters: number,
): Array<{ coordinates: [number, number][]; lengthMeters: number }> {
  const pieces: Array<{ coordinates: [number, number][]; lengthMeters: number }> = [];
  if (coordinates.length < 2 || !(pieceMeters > 0)) return pieces;

  let current: [number, number][] = [coordinates[0]];
  let currentLength = 0;
  for (let index = 1; index < coordinates.length; index += 1) {
    let start = coordinates[index - 1];
    const end = coordinates[index];
    let remaining = haversineMeters(start, end);
    while (currentLength + remaining >= pieceMeters && remaining > 0) {
      const needed = pieceMeters - currentLength;
      const cut = interpolate(start, end, needed / remaining);
      current.push(cut);
      pieces.push({ coordinates: current, lengthMeters: pieceMeters });
      current = [cut];
      currentLength = 0;
      remaining -= needed;
      start = cut;
    }
    if (remaining > 0) {
      current.push(end);
      currentLength += remaining;
    }
  }

  if (current.length >= 2 && currentLength > 0) {
    const previous = pieces.at(-1);
    if (previous && currentLength < pieceMeters / 2) {
      previous.coordinates.push(...current.slice(1));
      previous.lengthMeters += currentLength;
    } else {
      pieces.push({ coordinates: current, lengthMeters: currentLength });
    }
  }
  return pieces;
}

const INDEX_CELL_DEGREES = 0.01;
const INDEX_COLUMNS = 36_000;

type IndexedSegment = { pieceIndex: number; start: [number, number]; end: [number, number] };

/** Columns run on across 180 degrees. */
function bucketKey(column: number, row: number): string {
  return `${((column % INDEX_COLUMNS) + INDEX_COLUMNS) % INDEX_COLUMNS}:${row}`;
}

/** A coarse bucket index so each crash checks only nearby road pieces. */
function buildSegmentIndex(pieces: readonly RoadPiece[], snapMeters: number): Map<string, IndexedSegment[]> {
  const index = new Map<string, IndexedSegment[]>();
  pieces.forEach((piece, pieceIndex) => {
    for (let vertex = 1; vertex < piece.coordinates.length; vertex += 1) {
      const start = piece.coordinates[vertex - 1];
      const end = piece.coordinates[vertex];
      const maxAbsLatitude = Math.min(89, Math.max(Math.abs(start[1]), Math.abs(end[1])));
      const latMargin = snapMeters / METERS_PER_DEGREE_LATITUDE;
      const lonMargin = latMargin / Math.max(0.01, Math.cos(toRadians(maxAbsLatitude)));
      const across = wrapLongitude(end[0] - start[0]);
      const minColumn = Math.floor((start[0] + Math.min(0, across) - lonMargin) / INDEX_CELL_DEGREES);
      const maxColumn = Math.floor((start[0] + Math.max(0, across) + lonMargin) / INDEX_CELL_DEGREES);
      const minRow = Math.floor((Math.min(start[1], end[1]) - latMargin) / INDEX_CELL_DEGREES);
      const maxRow = Math.floor((Math.max(start[1], end[1]) + latMargin) / INDEX_CELL_DEGREES);
      for (let column = minColumn; column <= maxColumn; column += 1) {
        for (let row = minRow; row <= maxRow; row += 1) {
          const key = bucketKey(column, row);
          const bucket = index.get(key);
          const entry = { pieceIndex, start, end };
          if (bucket) bucket.push(entry);
          else index.set(key, [entry]);
        }
      }
    }
  });
  return index;
}

type Tally = { crashCount: number; fatalCrashCount: number; seriousInjuryCrashCount: number };

function emptyTally(): Tally {
  return { crashCount: 0, fatalCrashCount: 0, seriousInjuryCrashCount: 0 };
}

function addToTally(tally: Tally, severity: CrashSeverity) {
  tally.crashCount += 1;
  if (severity === "fatal") tally.fatalCrashCount += 1;
  if (severity === "severe_injury") tally.seriousInjuryCrashCount += 1;
}

function usableCrash(crash: HighInjuryNetworkCrash, severities: readonly CrashSeverity[]): boolean {
  return (
    Number.isFinite(crash.longitude) &&
    Number.isFinite(crash.latitude) &&
    Math.abs(crash.longitude) <= 180 &&
    Math.abs(crash.latitude) <= 90 &&
    severities.includes(crash.severity)
  );
}

type Candidate = Omit<HighInjuryNetworkSegment, "rank" | "tied"> & { sortMeasure: number };

/** Rates are compared at 0.01 per mile, finer than the 0.1 a planner sees. */
function rankingMeasure(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Rank candidates: higher measure first, then more crashes, then more fatal
 * crashes, then id for a stable order. Rows tie (share a rank) when measure
 * (to 0.01) and crash count are both equal.
 */
export function rankHighInjuryCandidates<T extends { id: string; sortMeasure: number; crashCount: number; fatalCrashCount: number }>(
  candidates: readonly T[],
): Array<T & { rank: number; tied: boolean }> {
  const sorted = [...candidates].sort((a, b) =>
    rankingMeasure(b.sortMeasure) !== rankingMeasure(a.sortMeasure)
      ? rankingMeasure(b.sortMeasure) - rankingMeasure(a.sortMeasure)
      : b.crashCount !== a.crashCount
        ? b.crashCount - a.crashCount
        : b.fatalCrashCount !== a.fatalCrashCount
          ? b.fatalCrashCount - a.fatalCrashCount
          : a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  const sameRank = (a: T, b: T) =>
    rankingMeasure(a.sortMeasure) === rankingMeasure(b.sortMeasure) && a.crashCount === b.crashCount;
  const ranked = sorted.map((candidate, index) => ({ ...candidate, rank: index + 1, tied: false }));
  for (let index = 1; index < ranked.length; index += 1) {
    if (sameRank(ranked[index - 1], ranked[index])) {
      ranked[index].rank = ranked[index - 1].rank;
      ranked[index].tied = true;
      ranked[index - 1].tied = true;
    }
  }
  return ranked;
}

function roadCandidates(
  crashes: readonly HighInjuryNetworkCrash[],
  roads: readonly SafetyRoadContextFeature[],
  basis: HighInjuryNetworkBasis,
  parameters: HighInjuryNetworkParameters,
) {
  const pieces: RoadPiece[] = [];
  const keyed = new Map<string, SafetyRoadContextFeature>();
  for (const road of roads) {
    // The same line or piece given twice counts once.
    const key = road.pieceMeters === undefined ? roadLineKey(road) : road.id;
    if (!keyed.has(key)) keyed.set(key, road);
  }
  for (const [key, road] of [...keyed.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const roadSource = `${road.sourceLabel} ${road.vintage}`;
    if (road.pieceMeters !== undefined) {
      pieces.push({ id: road.id, roadName: road.name, roadSource, coordinates: road.geometry.coordinates, lengthMeters: road.pieceMeters });
      continue;
    }
    cutLineIntoPieces(road.geometry.coordinates, parameters.segmentLengthMiles * METERS_PER_MILE).forEach(
      (piece, pieceNumber) => {
        pieces.push({
          id: `road:${key}:${pieceNumber}`,
          roadName: road.name,
          roadSource,
          coordinates: piece.coordinates,
          lengthMeters: piece.lengthMeters,
        });
      },
    );
  }

  const index = buildSegmentIndex(pieces, parameters.snapMeters);
  const tallies = new Map<number, Tally>();
  const placements = new Map<string, string>();
  let placed = 0;
  for (const crash of crashes) {
    const point: [number, number] = [crash.longitude, crash.latitude];
    const bucket = index.get(
      bucketKey(Math.floor(crash.longitude / INDEX_CELL_DEGREES), Math.floor(crash.latitude / INDEX_CELL_DEGREES)),
    ) ?? [];
    let best: { pieceIndex: number; distance: number } | null = null;
    for (const segment of bucket) {
      const distance = pointToSegmentMeters(point, segment.start, segment.end);
      if (distance > parameters.snapMeters) continue;
      if (
        !best ||
        distance < best.distance - TIE_TOLERANCE ||
        (Math.abs(distance - best.distance) <= TIE_TOLERANCE && pieces[segment.pieceIndex].id < pieces[best.pieceIndex].id)
      ) {
        best = { pieceIndex: segment.pieceIndex, distance };
      }
    }
    if (!best) continue;
    placed += 1;
    placements.set(crash.id, pieces[best.pieceIndex].id);
    const tally = tallies.get(best.pieceIndex) ?? emptyTally();
    addToTally(tally, crash.severity);
    tallies.set(best.pieceIndex, tally);
  }

  const candidates: Candidate[] = [...tallies.entries()].map(([pieceIndex, tally]) => {
    const piece = pieces[pieceIndex];
    const lengthMiles = piece.lengthMeters / METERS_PER_MILE;
    const rateMiles = Math.max(lengthMiles, parameters.minimumRateLengthMiles);
    const crashesPerMile = tally.crashCount / rateMiles;
    return {
      id: piece.id,
      // The display name; the id above keys on the stored name.
      label: roadDisplayName(piece.roadName),
      geometry: { type: "LineString", coordinates: piece.coordinates },
      lengthMiles,
      crashCount: tally.crashCount,
      fatalCrashCount: tally.fatalCrashCount,
      seriousInjuryCrashCount: basis === "ksi" ? tally.seriousInjuryCrashCount : null,
      crashesPerMile,
      roadSource: piece.roadSource,
      sortMeasure: crashesPerMile,
    };
  });

  return {
    candidates,
    placed,
    placements,
    roadMilesReviewed: pieces.reduce((sum, piece) => sum + piece.lengthMeters, 0) / METERS_PER_MILE,
    roadSources: Array.from(new Set(pieces.map((piece) => piece.roadSource))).sort(),
  };
}

/**
 * A grid square's name: the nearest known road within 150 meters of any of its
 * crashes, else an explicit "road name unavailable". The center coordinates
 * follow as a secondary detail so unnamed squares stay distinguishable.
 */
function gridSquareLabel(
  crashes: readonly HighInjuryNetworkCrash[],
  namingRoads: readonly SafetyRoadContextFeature[],
  center: { latitude: number; longitude: number },
): string {
  let nearest: { name: string; distanceMeters: number } | null = null;
  for (const crash of crashes) {
    const identity = matchSafetyRoadIdentity(crash.longitude, crash.latitude, namingRoads);
    if (identity.status !== "matched") continue;
    if (
      !nearest ||
      identity.distanceMeters < nearest.distanceMeters ||
      (identity.distanceMeters === nearest.distanceMeters && identity.name < nearest.name)
    ) {
      nearest = { name: identity.name, distanceMeters: identity.distanceMeters };
    }
  }
  const coordinates = `${center.latitude.toFixed(5)}, ${center.longitude.toFixed(5)}`;
  return nearest
    ? `Half-mile square near ${nearest.name} (${coordinates})`
    : `Half-mile square, road name unavailable (${coordinates})`;
}

/**
 * The column of a square. Squares do not divide 360 degrees evenly, so the last
 * one before 180 degrees reaches past it. Places on the far side continue that
 * count and share the square. No other square's column depends on this.
 */
function gridColumn(longitude: number, lonStep: number): number {
  const wrapped = wrapLongitude(longitude);
  return Math.floor((wrapped < -Math.floor(180 / lonStep) * lonStep ? wrapped + 360 : wrapped) / lonStep);
}

/** The column in the id of a square that touches 180 degrees. No other square has it, so an id saved for only one side never matches. */
const COLUMN_AT_180 = 999_999_999;

function gridCandidates(
  crashes: readonly HighInjuryNetworkCrash[],
  basis: HighInjuryNetworkBasis,
  parameters: HighInjuryNetworkParameters,
  namingRoads: readonly SafetyRoadContextFeature[] = [],
) {
  const latStep = (parameters.gridSizeMiles * METERS_PER_MILE) / METERS_PER_DEGREE_LATITUDE;
  const cells = new Map<
    string,
    { column: number; row: number; lonStep: number; tally: Tally; crashes: HighInjuryNetworkCrash[] }
  >();
  const placements = new Map<string, string>();
  for (const crash of crashes) {
    const row = Math.floor(crash.latitude / latStep);
    const rowCenter = (row + 0.5) * latStep;
    const lonStep = latStep / Math.max(0.01, Math.cos(toRadians(rowCenter)));
    const column = gridColumn(crash.longitude, lonStep);
    const key = `grid:${column === Math.floor(180 / lonStep) ? COLUMN_AT_180 : column}:${row}`;
    const cell = cells.get(key) ?? { column, row, lonStep, tally: emptyTally(), crashes: [] };
    addToTally(cell.tally, crash.severity);
    cell.crashes.push(crash);
    cells.set(key, cell);
    placements.set(crash.id, key);
  }

  const candidates: Candidate[] = [...cells.entries()].map(([id, cell]) => {
    const west = cell.column * cell.lonStep;
    // The squares that meet the count from the other side are cut off there.
    const east = Math.min(west + cell.lonStep, 360 - Math.floor(180 / cell.lonStep) * cell.lonStep);
    const south = cell.row * latStep;
    const north = south + latStep;
    const centerLat = (south + north) / 2;
    const centerLon = wrapLongitude((west + east) / 2);
    return {
      id,
      label: gridSquareLabel(cell.crashes, namingRoads, { latitude: centerLat, longitude: centerLon }),
      geometry: {
        type: "Polygon",
        coordinates: [([[west, south], [east, south], [east, north], [west, north], [west, south]] as [number, number][])
          .map(([lon, lat]) => [Math.abs(lon) > 180 ? wrapLongitude(lon) : lon, lat])],
      },
      lengthMiles: null,
      crashCount: cell.tally.crashCount,
      fatalCrashCount: cell.tally.fatalCrashCount,
      seriousInjuryCrashCount: basis === "ksi" ? cell.tally.seriousInjuryCrashCount : null,
      crashesPerMile: null,
      roadSource: null,
      sortMeasure: cell.tally.crashCount,
    };
  });

  return { candidates, placed: crashes.length, placements };
}

function withoutPending(
  crashes: HighInjuryNetworkCrash[],
  isPending: ((crash: HighInjuryNetworkCrash) => boolean) | undefined,
): HighInjuryNetworkCrash[] {
  return isPending ? crashes.filter((crash) => !isPending(crash)) : crashes;
}

/**
 * Rank the high-injury network.
 *
 * `crashesConsidered` is the database's exact count for the scope. Crashes the
 * caller could not pass (bad coordinates) still count as considered and not
 * placed, so the gap stays visible.
 *
 * `roads` null means the road read failed: no ranking, never a silent switch
 * to the grid. An empty array means no named road is near these crashes: grid
 * method. `isPending` says a crash's surroundings were not looked up yet; such
 * a crash is counted and left off the roads. `namingRoads` only names grid
 * squares; it never ranks.
 */
export function computeHighInjuryNetwork(input: {
  crashes: readonly HighInjuryNetworkCrash[];
  crashesConsidered: number;
  basis: HighInjuryNetworkBasis;
  roads: readonly SafetyRoadContextFeature[] | null;
  years: readonly number[];
  isPending?: (crash: HighInjuryNetworkCrash) => boolean;
  lookUpBlocked?: RoadLookUpBlock;
  parameters?: HighInjuryNetworkParameters;
  namingRoads?: readonly SafetyRoadContextFeature[];
}): HighInjuryNetwork {
  const parameters = input.parameters ?? HIGH_INJURY_NETWORK_PARAMETERS;
  if (input.roads === null) {
    return { status: "unavailable", reason: "road_read_failed", basis: input.basis };
  }
  const severities = highInjuryNetworkSeverities(input.basis);
  const crashes = input.crashes.filter((crash) => usableCrash(crash, severities));
  const pending = input.isPending ? crashes.filter(input.isPending) : null;
  const method: HighInjuryNetworkMethod = input.roads.length > 0 ? "road_segments" : "grid_cells";

  const built = method === "road_segments"
    ? roadCandidates(withoutPending(crashes, input.isPending), input.roads, input.basis, parameters)
    : {
        ...gridCandidates(crashes, input.basis, parameters, input.namingRoads),
        roadMilesReviewed: null,
        roadSources: [] as string[],
      };

  const ranked = rankHighInjuryCandidates(built.candidates);
  const listed = ranked.slice(0, parameters.listLimit);
  const segments: HighInjuryNetworkSegment[] = listed.map((candidate) => ({
    id: candidate.id,
    rank: candidate.rank,
    tied: candidate.tied,
    label: candidate.label,
    geometry: candidate.geometry,
    lengthMiles: candidate.lengthMiles,
    crashCount: candidate.crashCount,
    fatalCrashCount: candidate.fatalCrashCount,
    seriousInjuryCrashCount: candidate.seriousInjuryCrashCount,
    crashesPerMile: candidate.crashesPerMile,
    roadSource: candidate.roadSource,
  }));

  // Reuse the exact placements made above, including tie breaks and grid fallback.
  const byId = new Map(segments.map(segment => [segment.id, segment]));
  for (const crash of crashes) {
    if (!crash.patterns) continue;
    const segment = byId.get(built.placements.get(crash.id) ?? "");
    if (!segment) continue;
    const counts: Partial<Record<SegmentCrashPattern, number>> = segment.patterns ??= {};
    for (const type of crash.patterns) counts[type] = (counts[type] ?? 0) + 1;
  }

  return {
    status: "computed",
    basis: input.basis,
    method,
    years: [...input.years].sort((a, b) => a - b),
    segments,
    crashesConsidered: Math.max(input.crashesConsidered, input.crashes.length),
    crashesPlaced: built.placed,
    ...(pending ? { crashesNotLookedUp: pending.length } : {}),
    ...(pending?.length && input.lookUpBlocked ? { lookUpBlocked: input.lookUpBlocked } : {}),
    segmentsWithCrashes: ranked.length,
    roadMilesReviewed: built.roadMilesReviewed,
    listedMiles: method === "road_segments"
      ? segments.reduce((sum, segment) => sum + (segment.lengthMiles ?? 0), 0)
      : null,
    listedCrashes: segments.reduce((sum, segment) => sum + segment.crashCount, 0),
    roadSources: built.roadSources,
    parameters,
  };
}

/**
 * Which segment each crash lands on, by the same rule the ranking uses: nearest
 * road piece within the snap distance, or the half-mile grid square when no
 * named road is near. A crash missing from the map was not placed. Null
 * when the road read failed, as in `computeHighInjuryNetwork`.
 */
export function placeHighInjuryNetworkCrashes(input: {
  crashes: readonly HighInjuryNetworkCrash[];
  basis: HighInjuryNetworkBasis;
  roads: readonly SafetyRoadContextFeature[] | null;
  isPending?: (crash: HighInjuryNetworkCrash) => boolean;
  parameters?: HighInjuryNetworkParameters;
}): Map<string, string> | null {
  if (input.roads === null) return null;
  const parameters = input.parameters ?? HIGH_INJURY_NETWORK_PARAMETERS;
  const crashes = input.crashes.filter((crash) => usableCrash(crash, highInjuryNetworkSeverities(input.basis)));
  return input.roads.length > 0
    ? roadCandidates(withoutPending(crashes, input.isPending), input.roads, input.basis, parameters).placements
    : gridCandidates(crashes, input.basis, parameters).placements;
}

/** What the network counts, in the words its figures are printed with. */
export function highInjuryNetworkCrashWord(basis: HighInjuryNetworkBasis): string {
  return basis === "ksi" ? "fatal or serious-injury crashes" : "fatal crashes";
}

/** How many crashes still wait for their roads. The caller ends the sentence. */
export function describeRoadsNotLookedUp(pending: number, crashes: number): string {
  return `The roads near ${pending.toLocaleString("en-US")} of ${counted(crashes, "crash", "crashes")} are not looked up yet`;
}

/**
 * Plain coverage sentence: what was placed, what was listed, what was left out.
 * `howToLookUpMore` closes it while roads are missing. The Safety page has a
 * button for that and passes nothing.
 */
export function describeHighInjuryNetworkCoverage(
  network: Extract<HighInjuryNetwork, { status: "computed" }>,
  howToLookUpMore = " Open Safety to look up more.",
): string {
  const crashWord = highInjuryNetworkCrashWord(network.basis);
  const periodCaveat = " Requested years filter stored crashes; they do not establish complete observation coverage or an annual denominator. Unavailable years are not zero-crash observations.";
  if (network.crashesConsidered === 0) {
    return `No ${crashWord} are recorded here for these years. That is not a finding that the roads are safe.${periodCaveat}`;
  }
  const pending = network.crashesNotLookedUp ?? 0;
  const notPlaced = network.crashesConsidered - network.crashesPlaced - (network.method === "road_segments" ? pending : 0);
  // The verb agrees with the leading count: "1 is", "2 are".
  const be = (n: number) => (n === 1 ? "is" : "are");
  const placedSentence = network.method === "road_segments"
    ? `${network.crashesPlaced.toLocaleString("en-US")} of ${network.crashesConsidered.toLocaleString("en-US")} ${crashWord} ${be(network.crashesPlaced)} within ${network.parameters.snapMeters} m of a named road (${(network.roadMilesReviewed ?? 0).toFixed(1)} road miles checked).`
    : `${network.crashesPlaced.toLocaleString("en-US")} of ${network.crashesConsidered.toLocaleString("en-US")} ${crashWord} ${be(network.crashesPlaced)} placed in a grid square.`;
  const notPlacedSentence = notPlaced <= 0
    ? ""
    : network.method === "road_segments"
      ? ` ${notPlaced.toLocaleString("en-US")} ${be(notPlaced)} not on this list because no named road is within ${network.parameters.snapMeters} m of ${notPlaced === 1 ? "it" : "them"}.`
      : ` ${notPlaced.toLocaleString("en-US")} ${be(notPlaced)} not on this list because ${notPlaced === 1 ? "its coordinates" : "their coordinates"} could not be used.`;
  const pendingSentence = pending > 0
    ? network.lookUpBlocked
      ? ` ${describeRoadsNotLookedUp(pending, network.crashesConsidered)}. ${network.lookUpBlocked === "not_installed" ? ROAD_NAMES_NOT_SET_UP : "Choose a project to rank named roads."}`
      : (network.method === "road_segments"
        ? ` ${pending.toLocaleString("en-US")} more ${pending === 1 ? "crash is" : "crashes are"} not on this list yet because the roads near ${pending === 1 ? "it" : "them"} are not looked up.`
        : ` Road names are not available yet for ${pending.toLocaleString("en-US")} of these crashes, so this list can change.`) + howToLookUpMore
    : network.method === "road_segments" ? ""
      : network.crashesNotLookedUp === 0
        ? " Census road files show no named road near these crashes."
        : " There are no road lines to rank here.";
  const listed = network.segments.length;
  const listedNoun = network.method === "road_segments"
    ? (listed === 1 ? "piece holds" : "pieces hold")
    : (listed === 1 ? "square holds" : "squares hold");
  const listedSentence = listed > 0
    ? ` The ${listed} listed ${listedNoun} ${network.listedCrashes.toLocaleString("en-US")} of them${network.listedMiles === null ? "" : ` on ${network.listedMiles.toFixed(1)} miles`}.`
    : "";
  return placedSentence + notPlacedSentence + listedSentence + pendingSentence + periodCaveat;
}

/**
 * One line when every listed row shares one rank, so the list is not read as
 * a ranking. Null when the list has an order. No tie-breaker is invented: the
 * rows keep their shared rank, and a map numbers each of them with it.
 */
export function describeHighInjuryNetworkTie(
  rows: ReadonlyArray<{ rank: number; tied: boolean; lengthMiles: number | null }>,
): string | null {
  if (rows.length < 2 || !rows.every((row) => row.tied && row.rank === rows[0].rank)) return null;
  const items = rows.every((row) => row.lengthMiles === null) ? "squares" : "segments";
  return `All ${rows.length.toLocaleString("en-US")} listed ${items} are tied at rank ${rows[0].rank}, so this list is not a ranking.`;
}

/**
 * Where a listed segment sits, as one point: halfway along a road piece, or the
 * center of a grid square. The map's numbered mark and the printed location
 * both use it, so the number a reader sees and the coordinates beside the row
 * name the same place. Null when the geometry holds no usable position.
 */
export function highInjuryNetworkSegmentAnchor(geometry: LineGeometry | PolygonGeometry): [number, number] | null {
  if (geometry.type === "Polygon") {
    const ring = unbrokenLine(geometry.coordinates[0] ?? []);
    if (ring.length === 0) return null;
    const lons = ring.map(([lon]) => lon);
    const lats = ring.map(([, lat]) => lat);
    return [wrapLongitude((Math.min(...lons) + Math.max(...lons)) / 2), (Math.min(...lats) + Math.max(...lats)) / 2];
  }
  const coordinates = geometry.coordinates;
  if (coordinates.length === 0) return null;
  if (coordinates.length === 1) return coordinates[0];
  const lengths = coordinates.slice(1).map((position, index) => haversineMeters(coordinates[index], position));
  const half = lengths.reduce((sum, length) => sum + length, 0) / 2;
  let walked = 0;
  for (let index = 0; index < lengths.length; index += 1) {
    if (walked + lengths[index] >= half && lengths[index] > 0) {
      return interpolate(coordinates[index], coordinates[index + 1], (half - walked) / lengths[index]);
    }
    walked += lengths[index];
  }
  return coordinates[coordinates.length - 1];
}

/**
 * The printed location of a listed segment: "near 39.4989, -121.0184"
 * (latitude, longitude of its anchor, to about 10 meters). Tied rows on the
 * same road carry the same name; this is what tells them apart. Null when the
 * geometry holds no usable position.
 */
export function describeHighInjuryNetworkLocation(geometry: LineGeometry | PolygonGeometry): string | null {
  const anchor = highInjuryNetworkSegmentAnchor(geometry);
  if (!anchor || !Number.isFinite(anchor[0]) || !Number.isFinite(anchor[1])) return null;
  return `near ${anchor[1].toFixed(4)}, ${anchor[0].toFixed(4)}`;
}

export type HighInjuryNetworkFeatureCollection = {
  type: "FeatureCollection";
  features: Array<{
    type: "Feature";
    id: number;
    geometry: LineGeometry | PolygonGeometry;
    properties: { segmentId: string; rank: number; label: string; crashCount: number };
  }>;
};

function unbrokenLine(line: readonly [number, number][]): [number, number][] {
  const first = line[0]?.[0] ?? 0;
  return line.map(([lon, lat]) => [lon - first > 180 ? lon - 360 : lon - first < -180 ? lon + 360 : lon, lat]);
}

/** A segment as one unbroken shape for a map, so one across 180 degrees is not drawn around the world. */
export function unbrokenGeometry(geometry: LineGeometry | PolygonGeometry): LineGeometry | PolygonGeometry {
  return geometry.type === "LineString"
    ? { type: "LineString", coordinates: unbrokenLine(geometry.coordinates) }
    : { type: "Polygon", coordinates: geometry.coordinates.map(unbrokenLine) };
}

/** The map layer's data: the listed segments only, or nothing. */
export function highInjuryNetworkFeatureCollection(
  network: HighInjuryNetwork | null | undefined,
): HighInjuryNetworkFeatureCollection {
  if (!network || network.status !== "computed") return { type: "FeatureCollection", features: [] };
  return {
    type: "FeatureCollection",
    features: network.segments.map((segment, index) => ({
      type: "Feature",
      id: index + 1,
      geometry: unbrokenGeometry(segment.geometry),
      properties: {
        segmentId: segment.id,
        rank: segment.rank,
        label: segment.label,
        crashCount: segment.crashCount,
      },
    })),
  };
}

/** The map color: one hue outside the severity palette, so the layer never reads as a severity. */
export const HIGH_INJURY_NETWORK_COLOR = "#6d28d9";

export type HighInjuryNetworkMarkerCollection = {
  type: "FeatureCollection";
  features: Array<{
    type: "Feature";
    id: number;
    geometry: { type: "Point"; coordinates: [number, number] };
    properties: { segmentId: string; rank: number };
  }>;
};

/**
 * One point per listed segment, so a half-mile piece that is a pixel long at
 * county zoom still shows: halfway along a road piece, or the center of a grid
 * square, the same point the printed location names.
 */
export function highInjuryNetworkMarkerCollection(
  collection: HighInjuryNetworkFeatureCollection | null | undefined,
): HighInjuryNetworkMarkerCollection {
  if (!collection) return { type: "FeatureCollection", features: [] };
  return {
    type: "FeatureCollection",
    features: collection.features.flatMap((feature) => {
      const point = highInjuryNetworkSegmentAnchor(feature.geometry);
      if (!point) return [];
      return [{
        type: "Feature" as const,
        id: feature.id,
        geometry: { type: "Point" as const, coordinates: point },
        properties: { segmentId: feature.properties.segmentId, rank: feature.properties.rank },
      }];
    }),
  };
}
