/**
 * The map cells road names are looked up and stored by: a 0.005 degree grid
 * (about 550 m north to south) that runs unbroken across 180 degrees.
 *
 * A cell's roads are the named pieces that touch the cell or the 160 meters
 * around it, so every road within 150 meters of a point is in that point's own
 * cell. Whether a piece belongs to a cell depends on the two shapes only, never
 * on which other cells were asked about in the same request.
 */
import { wrapLongitude } from "./road-context";

type Position = [number, number];
type Point = { longitude: number; latitude: number };

const CELL_DEGREES = 0.005;
const CELLS_PER_DEGREE = 200;
const COLUMNS = 360 * CELLS_PER_DEGREE;
/** Roads this close to a cell belong to it. */
const CELL_MARGIN_METERS = 160;
/** The service is asked a little wider, so the test below always decides. */
const ASK_MARGIN_METERS = 170;
const METERS_PER_DEGREE = (6_371_008.8 * Math.PI) / 180;

/** The cell a point falls in, or null when its coordinates cannot be used. */
export function roadCell({ longitude, latitude }: Point): number | null {
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) return null;
  if (Math.abs(longitude) > 180 || Math.abs(latitude) > 90) return null;
  const column = Math.floor((longitude + 180) * CELLS_PER_DEGREE) % COLUMNS;
  return Math.floor((latitude + 90) * CELLS_PER_DEGREE) * COLUMNS + column;
}

/** The cell's middle and its half width and height with a margin, in degrees. */
function cellBox(cell: number, marginMeters: number) {
  const longitude = (cell % COLUMNS + 0.5) * CELL_DEGREES - 180;
  const latitude = (Math.floor(cell / COLUMNS) + 0.5) * CELL_DEGREES - 90;
  const widest = Math.min(90, Math.abs(latitude) + CELL_DEGREES);
  const margin = marginMeters / METERS_PER_DEGREE;
  return {
    longitude,
    latitude,
    halfWidth: CELL_DEGREES / 2 + margin / Math.max(0.01, Math.cos((widest * Math.PI) / 180)),
    halfHeight: CELL_DEGREES / 2 + margin,
  };
}

/** The outlines to ask the service about. A cell at 180 degrees gives two. */
export function roadCellRings(cell: number): Position[][] {
  const box = cellBox(cell, ASK_MARGIN_METERS);
  const south = Math.max(-90, box.latitude - box.halfHeight);
  const north = Math.min(90, box.latitude + box.halfHeight);
  const west = box.longitude - box.halfWidth;
  const east = box.longitude + box.halfWidth;
  const spans = west < -180 ? [[west + 360, 180], [-180, east]] : east > 180 ? [[west, 180], [-180, east - 360]] : [[west, east]];
  return spans.map(([from, to]) => [[from, south], [from, north], [to, north], [to, south], [from, south]]);
}

/** True when the outlines of two cells meet. The service cannot take those in one shape. */
export function roadCellsMeet(a: number, b: number): boolean {
  const one = cellBox(a, ASK_MARGIN_METERS);
  const two = cellBox(b, ASK_MARGIN_METERS);
  return Math.abs(one.latitude - two.latitude) <= one.halfHeight + two.halfHeight
    && Math.abs(wrapLongitude(one.longitude - two.longitude)) <= one.halfWidth + two.halfWidth;
}

/** True when any part of the line is in the cell or its margin. */
export function lineTouchesRoadCell(line: readonly Position[], cell: number): boolean {
  const box = cellBox(cell, CELL_MARGIN_METERS);
  for (let index = 1; index < line.length; index += 1) {
    const x = wrapLongitude(line[index - 1][0] - box.longitude);
    const y = line[index - 1][1] - box.latitude;
    const dx = wrapLongitude(line[index][0] - line[index - 1][0]);
    const dy = line[index][1] - line[index - 1][1];
    // Clip the segment to the box; what is left, if anything, is inside it.
    let enter = 0;
    let leave = 1;
    for (const [at, step, half] of [[x, dx, box.halfWidth], [y, dy, box.halfHeight]]) {
      if (step === 0) {
        if (Math.abs(at) > half) leave = -1;
        continue;
      }
      const first = (-half - at) / step;
      const second = (half - at) / step;
      enter = Math.max(enter, Math.min(first, second));
      leave = Math.min(leave, Math.max(first, second));
    }
    if (enter <= leave) return true;
  }
  return false;
}
