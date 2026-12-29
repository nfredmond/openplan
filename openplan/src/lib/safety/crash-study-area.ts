/**
 * Which crashes belong to a study area: inside its boundary, or only inside the
 * rectangle around it.
 *
 * Every crash source is queried with a bounding rectangle, because that is what
 * their APIs accept. A rectangle is the study area only when the area is a
 * rectangle. Around Alturas, California, 9 of the 11 CCRS crashes in the city's
 * rectangle (2022 to 2025, including the only injury crash) lie outside the city
 * limits; the Navajo Nation rectangle takes in Flagstaff, Gallup and Farmington.
 * So when a boundary polygon is known, crashes are kept only when their point
 * lies inside it (on the line counts as inside), and the number left out is
 * recorded beside the counts.
 *
 * When only a rectangle is known the crashes are kept as they are, and the
 * acquisition says so. Acquisitions stored before this check existed carry no
 * study-area entry and were all counted by rectangle, so an absent entry reads
 * as the rectangle.
 *
 * The geometry test is the engagement geofence's (`src/lib/engagement/geofence.ts`):
 * holes, multipolygons, points on the boundary and the antimeridian are handled
 * there once. No new dependency.
 */

import { createGeofenceTester } from "@/lib/engagement/geofence";
import { stateUspsFromFips } from "@/lib/geographies/state-fips";
import type { StudyAreaBbox } from "@/lib/models/study-area";

/** What the crash counts are bounded by. */
type CrashAreaBasis = "place_boundary" | "bounding_rectangle";

/** Where the boundary came from, when one was applied. */
type CrashBoundarySource = "project_place" | "picked_place" | "drawn_area";

/**
 * What an acquisition records when its study area is a tribal area.
 *
 * `censusStateFips` is every state the Census Bureau lists for the area, read
 * at retrieval from the area's own record (`tribalAreaStateFips` on the
 * resolved boundary). Null means that record could not be read then; empty
 * means it named no state. `stateFileUsed` says whether one state's crash file
 * answered, as opposed to the national file. Both are facts about the read,
 * kept so the screen and every export say the same thing about it later.
 */
export type CrashTribalAreaCoverage = {
  censusStateFips: string[] | null;
  boundaryStateFips?: string[] | null;
  stateFileUsed: boolean;
};

/**
 * The study-area entry recorded on an acquisition.
 *
 * Stored under `CRASH_STUDY_AREA_COVERAGE_KEY` in `safety_crash_ingests.dimension_coverage`,
 * the acquisition's coverage metadata. It is not a crash dimension: no facet,
 * column or filter is named `study_area`, and `facetAvailability` reads only the
 * keys it declares. It lives there because every acquisition projection already
 * selects that column, including the frozen Safety plan snapshot, so the basis
 * travels into reports and SS4A packets without changing any retained bytes.
 */
export type CrashStudyAreaCoverage = {
  basis: CrashAreaBasis;
  /** Null when no boundary was applied. */
  boundarySource: CrashBoundarySource | null;
  /**
   * Crashes inside the query rectangle but outside the boundary, left out of
   * every count. Null when no boundary was applied: nothing was tested, which
   * is not the same as nothing falling outside.
   */
  outsideBoundaryCount: number | null;
  /** A boundary was supplied but could not be read, so the rectangle was used. */
  boundaryUnreadable: boolean;
  /**
   * The source's own totals for the query rectangle, kept beside the boundary
   * counts and never mixed into them. Null when no boundary was applied (the
   * acquisition's counts are then these totals).
   */
  rectangleReportedCount: number | null;
  rectangleMappableCount: number | null;
  /**
   * True when retrieval stopped before every crash in the rectangle came back.
   * The crashes never retrieved were never tested against the boundary, so the
   * boundary counts are the retrieved crashes inside it, a lower bound. Never
   * the rectangle total minus the retrieved crashes outside, which would count
   * every unretrieved crash as inside.
   */
  countsAreLowerBound: boolean;
  /**
   * Present only when the study area is a tribal area. Absent on every other
   * area and on every acquisition stored before tribal areas were recorded,
   * which reads as "not recorded", never as "not a tribal area".
   */
  tribalArea?: CrashTribalAreaCoverage;
};

const CRASH_STUDY_AREA_COVERAGE_KEY = "study_area";

/** A boundary polygon for the study area, with where it came from. */
export type CrashStudyBoundary = {
  geometry: unknown;
  source: CrashBoundarySource;
};

const RECTANGLE_ONLY: CrashStudyAreaCoverage = {
  basis: "bounding_rectangle",
  boundarySource: null,
  outsideBoundaryCount: null,
  boundaryUnreadable: false,
  rectangleReportedCount: null,
  rectangleMappableCount: null,
  countsAreLowerBound: false,
};

/**
 * Keep the records whose point lies inside the boundary.
 *
 * With no boundary, every record is kept and the basis is the rectangle. A
 * boundary the geofence cannot read, in whole or for any record, keeps every
 * record and records the rectangle with `boundaryUnreadable`: a partly applied
 * boundary would be a count on neither basis.
 */
export function clipCrashRecordsToBoundary<T extends { latitude: number; longitude: number }>(
  records: readonly T[],
  bbox: StudyAreaBbox,
  boundary: CrashStudyBoundary | null | undefined
): { records: T[]; studyArea: CrashStudyAreaCoverage } {
  if (!boundary || boundary.geometry === null || boundary.geometry === undefined) {
    return { records: [...records], studyArea: RECTANGLE_ONLY };
  }

  const test = createGeofenceTester({ bbox, geometry: boundary.geometry });
  const unreadable: CrashStudyAreaCoverage = { ...RECTANGLE_ONLY, boundaryUnreadable: true };
  const inside: T[] = [];
  let outside = 0;

  for (const record of records) {
    const verdict = test({ latitude: record.latitude, longitude: record.longitude });
    if (verdict.state === "not_checked") {
      return { records: [...records], studyArea: unreadable };
    }
    if (verdict.boundaryUnreadable) {
      return { records: [...records], studyArea: unreadable };
    }
    if (verdict.state === "inside") {
      // Inside the rectangle but answered from the rectangle alone means the
      // shape was never walked for this point.
      if (verdict.basis !== "boundary") return { records: [...records], studyArea: unreadable };
      inside.push(record);
    } else {
      outside += 1;
    }
  }

  // An empty acquisition still has to prove the boundary is readable.
  if (records.length === 0) {
    const probe = test({ latitude: bbox.minLat, longitude: bbox.minLon });
    if (probe.state === "not_checked" || probe.boundaryUnreadable) {
      return { records: [], studyArea: unreadable };
    }
  }

  return {
    records: inside,
    studyArea: {
      basis: "place_boundary",
      boundarySource: boundary.source,
      outsideBoundaryCount: outside,
      boundaryUnreadable: false,
      rectangleReportedCount: null,
      rectangleMappableCount: null,
      countsAreLowerBound: false,
    },
  };
}

/**
 * Reported and mappable counts for the area, from a clip and the source's
 * rectangle totals.
 *
 * With only a rectangle, the counts are the source's totals. With a boundary
 * and the source's mappable count fully retrieved, the crashes found outside are taken off
 * the totals; crashes with no point stay in the reported total because the
 * source placed them by its own area filter, not by a point. With a boundary
 * and retrieval cut short (the source says so, or fewer records came back than
 * it counts as mappable), the unretrieved crashes were never tested, so both
 * counts are the retrieved crashes inside the boundary and are marked a lower
 * bound. The rectangle totals are kept separately either way.
 */
export function crashCountsForStudyArea(
  clipped: { records: readonly unknown[]; studyArea: CrashStudyAreaCoverage },
  fetched: { matchedTotal: number; geocodedTotal: number; truncated: boolean; retrievedCount: number }
): { reported: number; mappable: number; studyArea: CrashStudyAreaCoverage } {
  if (clipped.studyArea.basis !== "place_boundary") {
    return { reported: fetched.matchedTotal, mappable: fetched.geocodedTotal, studyArea: clipped.studyArea };
  }
  const inside = clipped.records.length;
  const outside = clipped.studyArea.outsideBoundaryCount ?? 0;
  const cutShort = fetched.truncated || fetched.retrievedCount < fetched.geocodedTotal;
  const studyArea: CrashStudyAreaCoverage = {
    ...clipped.studyArea,
    rectangleReportedCount: fetched.matchedTotal,
    rectangleMappableCount: fetched.geocodedTotal,
    countsAreLowerBound: cutShort,
  };
  if (cutShort) return { reported: inside, mappable: inside, studyArea };
  return {
    reported: Math.max(inside, fetched.matchedTotal - outside),
    mappable: Math.max(inside, fetched.geocodedTotal - outside),
    studyArea,
  };
}

const BOUNDARY_SOURCES: readonly CrashBoundarySource[] = ["project_place", "picked_place", "drawn_area"];

/**
 * Read the study-area entry from an acquisition's `dimension_coverage`.
 *
 * Absent or unreadable means the rectangle, because every acquisition stored
 * before this entry existed was counted by rectangle. Never the boundary on a
 * guess.
 */
export function readCrashStudyAreaCoverage(dimensionCoverage: unknown): CrashStudyAreaCoverage {
  if (!dimensionCoverage || typeof dimensionCoverage !== "object") return RECTANGLE_ONLY;
  const entry = (dimensionCoverage as Record<string, unknown>)[CRASH_STUDY_AREA_COVERAGE_KEY];
  if (!entry || typeof entry !== "object") return RECTANGLE_ONLY;
  const raw = entry as Record<string, unknown>;
  // The tribal-area facts do not depend on how the crashes were bounded, so
  // they are read the same way on every basis below.
  const tribalArea = readTribalAreaCoverage(raw.tribalArea);
  const withTribalArea = (coverage: CrashStudyAreaCoverage) => withCrashTribalArea(coverage, tribalArea);
  const unreadable = raw.boundaryUnreadable === true;
  if (raw.basis !== "place_boundary") return withTribalArea({ ...RECTANGLE_ONLY, boundaryUnreadable: unreadable });
  const outside = raw.outsideBoundaryCount;
  if (typeof outside !== "number" || !Number.isSafeInteger(outside) || outside < 0) return withTribalArea(RECTANGLE_ONLY);
  const source = BOUNDARY_SOURCES.find((candidate) => candidate === raw.boundarySource) ?? null;
  if (!source) return withTribalArea(RECTANGLE_ONLY);
  const count = (value: unknown) =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
  return withTribalArea({
    basis: "place_boundary",
    boundarySource: source,
    outsideBoundaryCount: outside,
    boundaryUnreadable: false,
    rectangleReportedCount: count(raw.rectangleReportedCount),
    rectangleMappableCount: count(raw.rectangleMappableCount),
    // Anything but an explicit false is a lower bound: a count that cannot be
    // shown complete is not presented as complete.
    countsAreLowerBound: raw.countsAreLowerBound !== false,
  });
}

/**
 * Read a stored tribal-area entry, or null when there is none.
 *
 * A malformed state list reads as "could not be read" (null), and only an
 * explicit true counts as a state file: a stored value that cannot be shown to
 * say a state's file answered must not print the state-file sentence.
 */
function readTribalAreaCoverage(value: unknown): CrashTribalAreaCoverage | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const states = raw.censusStateFips;
  const censusStateFips =
    Array.isArray(states) && states.every((code): code is string => typeof code === "string" && /^\d{2}$/.test(code))
      ? [...states]
      : null;
  const boundary = raw.boundaryStateFips;
  const boundaryStateFips = Array.isArray(boundary) && boundary.every((code) => typeof code === "string" && /^\d{2}$/.test(code))
    ? [...boundary] : null;
  return { censusStateFips, stateFileUsed: raw.stateFileUsed === true,
    ...(boundary === undefined ? {} : { boundaryStateFips }) };
}

/** The study-area entry with the tribal-area facts of this read added. */
export function withCrashTribalArea(
  studyArea: CrashStudyAreaCoverage,
  tribalArea: CrashTribalAreaCoverage | null | undefined
): CrashStudyAreaCoverage {
  return tribalArea ? { ...studyArea, tribalArea } : studyArea;
}

/** The acquisition coverage with the study-area entry added. */
export function withCrashStudyAreaCoverage<T extends Record<string, unknown>>(
  dimensionCoverage: T,
  studyArea: CrashStudyAreaCoverage
): T & { [CRASH_STUDY_AREA_COVERAGE_KEY]: CrashStudyAreaCoverage } {
  return { ...dimensionCoverage, [CRASH_STUDY_AREA_COVERAGE_KEY]: studyArea };
}

/** Short label for a fact table. */
export function crashAreaBasisLabel(studyArea: CrashStudyAreaCoverage): string {
  if (studyArea.basis === "bounding_rectangle") return "Bounding rectangle, not the place boundary";
  return studyArea.boundarySource === "drawn_area" ? "Drawn study area boundary" : "Place boundary";
}

function crashes(count: number): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? "crash" : "crashes"}`;
}

/** Short label for whether the boundary counts are complete. Null without a boundary. */
export function crashBoundaryCountLabel(studyArea: CrashStudyAreaCoverage): string | null {
  if (studyArea.basis !== "place_boundary") return null;
  return studyArea.countsAreLowerBound
    ? "Lower bound, retrieved crashes inside the boundary only"
    : "Complete for the boundary";
}

/**
 * Said wherever a state's crash file is read inside a tribal area.
 *
 * It is worded as what OpenPlan does not know, and it does not presuppose
 * that anything is shared (review 72). The sourced part is that crash
 * reports reach a state from a tribal agency through data-sharing agreements
 * the tribal government controls, so a state's file cannot be assumed to hold
 * them: NHTSA, "Tribal Crash Reporting Toolkit: Crash Reporting Facts and
 * Fictions Tool", DOT HS 813 058, June 2022, printed pages 6 and 30
 * (https://crashstats.nhtsa.dot.gov/Api/Public/ViewPublication/813058, read
 * November 15, 2026). It says nothing about who has authority over a road,
 * and it does not say any tribe reported, agreed to or withheld anything.
 */
export const TRIBAL_AREA_STATE_FILE_SENTENCE =
  "Crash reports on tribal land may be missing from the state's crash file, because a tribal agency may not share its crash reports with the state, and OpenPlan does not know whether any are shared for this tribal area.";

function listed(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/**
 * What to say about the crash file read for a tribal area, or null.
 *
 * A state's file was read: the missing-reports sentence, and only then. The
 * national file was read because the Census Bureau lists several states, no
 * state, or its record could not be read: the reason, in a planner's words.
 * One listed state with no state crash file registered says nothing extra,
 * the same as a county in that state.
 */
export function describeCrashTribalArea(studyArea: CrashStudyAreaCoverage): string | null {
  const tribalArea = studyArea.tribalArea;
  if (!tribalArea) return null;
  const states = tribalArea.censusStateFips;
  const boundary = tribalArea.boundaryStateFips;
  if (states && states.length > 1 && boundary?.length === 1 && states.includes(boundary[0])) {
    const name = stateUspsFromFips(boundary[0]) ?? boundary[0];
    const source = tribalArea.stateFileUsed ? TRIBAL_AREA_STATE_FILE_SENTENCE : "Only the national fatal-crash file was read.";
    return `The study boundary lies in ${name}. The Census list covers the wider tribal area, including trust land. ${source}`;
  }
  if (tribalArea.stateFileUsed) return TRIBAL_AREA_STATE_FILE_SENTENCE;
  if (states === null) {
    return "The Census Bureau's record of the states this tribal area lies in could not be read when the crashes were retrieved, so only the national fatal-crash file was read. Retrieving again may reach a state's crash file.";
  }
  if (states.length === 0) {
    return "The Census Bureau's record for this tribal area names no state, so only the national fatal-crash file was read.";
  }
  if (states.length > 1) {
    const names = states.map((fips) => stateUspsFromFips(fips) ?? fips);
    // The Bureau's list covers the whole named area, reservation and trust land
    // together, so a reservation that lies in one state can list two (the
    // Umatilla Reservation lists OR and WA). The sentence says what the list
    // is and does not say no state's file covers the land (review 72).
    return `The Census Bureau lists this tribal area, with its trust land, in more than one state (${listed(names)}), so only the national fatal-crash file was read.`;
  }
  return null;
}

/**
 * The sentence shown wherever the counts are shown. For a tribal area it ends
 * with what `describeCrashTribalArea` says, so no surface prints the counts
 * without it.
 */
export function describeCrashStudyArea(studyArea: CrashStudyAreaCoverage): string {
  const tribalArea = describeCrashTribalArea(studyArea);
  return tribalArea ? `${describeCrashAreaBasis(studyArea)} ${tribalArea}` : describeCrashAreaBasis(studyArea);
}

function describeCrashAreaBasis(studyArea: CrashStudyAreaCoverage): string {
  if (studyArea.basis === "place_boundary") {
    const outside = studyArea.outsideBoundaryCount ?? 0;
    const counted = studyArea.boundarySource === "drawn_area"
      ? "Crashes are counted inside the drawn study area boundary."
      : "Crashes are counted inside the place boundary.";
    if (studyArea.countsAreLowerBound) {
      const rectangle = studyArea.rectangleReportedCount;
      return (
        `${counted} Retrieval stopped before every crash in its bounding rectangle came back, so these counts are a lower bound made only of retrieved crashes inside the boundary.` +
        (outside > 0 ? ` ${crashes(outside)} retrieved outside the boundary ${outside === 1 ? "is" : "are"} left out.` : "") +
        " Crashes not retrieved were not checked against the boundary." +
        (rectangle !== null ? ` The source reports ${crashes(rectangle)} in the bounding rectangle.` : "")
      );
    }
    const leftOut = outside > 0
      ? ` ${crashes(outside)} inside its bounding rectangle but outside the boundary ${outside === 1 ? "is" : "are"} left out.`
      : "";
    return `${counted}${leftOut}`;
  }
  const lead = studyArea.boundaryUnreadable
    ? "The place boundary could not be read, so crashes are counted inside its bounding rectangle"
    : "Crashes are counted inside the study area's bounding rectangle, not the place boundary";
  return `${lead}, so these counts can include crashes outside the place.`;
}

/**
 * Approximate ground area of a polygon or multipolygon, in square miles.
 *
 * Each ring is projected at its own mean latitude (equirectangular), holes
 * subtract, and the result is good to a few percent for a city, county or
 * reservation. That is the precision a crashes-per-square-mile screen needs and
 * the precision the bounding-rectangle area it replaces never had. Null for a
 * shape that is not a polygon.
 */
export function boundaryAreaSquareMiles(geometry: unknown): number | null {
  const shape = geometry as { type?: unknown; coordinates?: unknown } | null;
  if (!shape || typeof shape !== "object") return null;
  const polygons = shape.type === "Polygon"
    ? [shape.coordinates]
    : shape.type === "MultiPolygon" && Array.isArray(shape.coordinates)
      ? shape.coordinates
      : null;
  if (!polygons) return null;

  const MILES_PER_DEGREE = 69.0;
  let total = 0;
  for (const polygon of polygons) {
    if (!Array.isArray(polygon)) return null;
    polygon.forEach((ring: unknown, index: number) => {
      if (!Array.isArray(ring) || ring.length < 3) return;
      const points = ring.filter(
        (vertex): vertex is [number, number] =>
          Array.isArray(vertex) && Number.isFinite(vertex[0]) && Number.isFinite(vertex[1])
      );
      const meanLat = points.reduce((sum, [, lat]) => sum + lat, 0) / Math.max(1, points.length);
      const lonScale = MILES_PER_DEGREE * Math.cos((meanLat * Math.PI) / 180);
      let twice = 0;
      for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        twice += points[j][0] * lonScale * points[i][1] * MILES_PER_DEGREE
          - points[i][0] * lonScale * points[j][1] * MILES_PER_DEGREE;
      }
      const ringArea = Math.abs(twice) / 2;
      total += index === 0 ? ringArea : -ringArea;
    });
  }
  return total > 0 ? total : null;
}
