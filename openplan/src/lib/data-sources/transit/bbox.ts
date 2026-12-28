/**
 * The rectangle arithmetic the transit registry needs, in one place.
 *
 * `bboxAreaSquareMiles` is the same degrees-to-miles approximation
 * `crashes.ts` uses, kept identical on purpose: stop density and crash density
 * appear side by side on the same scorecard, and two different approximations of
 * the same rectangle would make the two densities describe two different areas.
 */

import type { StudyAreaBbox } from "@/lib/models/study-area";
import { boundaryAreaSquareMiles, clipCrashRecordsToBoundary } from "@/lib/safety/crash-study-area";
import type { TransitAreaBasis } from "./method";

/** Statute miles per degree of latitude. The same constant `crashes.ts` uses. */
const MILES_PER_DEGREE = 69.0;

export function bboxAreaSquareMiles(bbox: StudyAreaBbox): number {
  const latMid = (bbox.minLat + bbox.maxLat) / 2;
  const latDist = Math.abs(bbox.maxLat - bbox.minLat) * MILES_PER_DEGREE;
  const lonDist =
    Math.abs(bbox.maxLon - bbox.minLon) * MILES_PER_DEGREE * Math.cos((latMid * Math.PI) / 180);
  // Floored so a degenerate rectangle cannot divide a density by zero. A study
  // area this small is smaller than a single city block.
  return Math.max(0.01, latDist * lonDist);
}

/**
 * The stops inside a corridor's outline, and the area a density divides by.
 *
 * The same clip and the same polygon area the crash lane uses, for the reason
 * above: the two densities sit side by side and must describe one area. It is
 * all or nothing. An outline that cannot be read, or one stop that cannot be
 * placed against it, keeps every stop and the rectangle's area, with
 * `areaBasis: "rectangle"` so the method can say so. A count that is part
 * outline and part rectangle would be a count of neither.
 *
 * `areaBasis` is null when no outline was given, which is the old behaviour.
 */
export function clipStopsToStudyArea<T extends { latitude: number; longitude: number }>(
  stops: readonly T[],
  bbox: StudyAreaBbox,
  boundary: unknown
): { stops: T[]; areaSquareMiles: number; areaBasis: TransitAreaBasis | null } {
  const rectangle = bboxAreaSquareMiles(bbox);
  if (boundary === null || boundary === undefined) {
    return { stops: [...stops], areaSquareMiles: rectangle, areaBasis: null };
  }

  const polygonArea = boundaryAreaSquareMiles(boundary);
  const clipped = clipCrashRecordsToBoundary(stops, bbox, { geometry: boundary, source: "drawn_area" });
  if (polygonArea === null || clipped.studyArea.basis !== "place_boundary") {
    return { stops: [...stops], areaSquareMiles: rectangle, areaBasis: "rectangle" };
  }

  return { stops: clipped.records, areaSquareMiles: Math.max(0.01, polygonArea), areaBasis: "corridor" };
}

/** True when the two rectangles share any area at all (edges touching counts). */
export function bboxesIntersect(a: StudyAreaBbox, b: StudyAreaBbox): boolean {
  return a.minLon <= b.maxLon && a.maxLon >= b.minLon && a.minLat <= b.maxLat && a.maxLat >= b.minLat;
}

/** True when `outer` fully contains `inner`. */
export function bboxContains(outer: StudyAreaBbox, inner: StudyAreaBbox): boolean {
  return (
    outer.minLon <= inner.minLon &&
    outer.maxLon >= inner.maxLon &&
    outer.minLat <= inner.minLat &&
    outer.maxLat >= inner.maxLat
  );
}
