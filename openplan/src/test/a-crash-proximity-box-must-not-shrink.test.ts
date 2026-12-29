import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

/**
 * THE BOUNDS AROUND A RESIDENT'S PIN MAY BE TOO WIDE. THEY MAY NEVER BE TOO
 * NARROW.
 *
 * `engagement_items_with_nearby_crashes` narrows candidate crashes with plain
 * latitude and longitude bounds (so a signed-in member's read can use an index)
 * and then decides membership with `ST_DWithin` on the spheroid. That is only
 * correct while the bounds CONTAIN the true circle. If they ever shrink inside
 * it, crashes at the edge of the radius stop being counted, with no error and a
 * quieter number on a screen a planner is about to put in a grant application.
 *
 * THIS DEFECT WAS REAL, NOT HYPOTHETICAL. The function first shipped dividing by
 * 111320 (the MEAN metres per degree). Probed against live PostGIS on
 * 2026-08-21, that box failed to contain a due-north point at the radius at
 * every latitude up to 51.5 degrees. A degree of latitude is SHORTEST at the
 * equator, about 110,574 m on WGS84, so the divisor has to sit below that.
 *
 * The test reads the divisor and the pole limit out of the migration and does
 * the arithmetic. `crash-place-search-rls.test.ts` checks the running function
 * against PostGIS.
 */

const sql = readFileSync(
  path.join(process.cwd(), "supabase/migrations/20261229030000_nearby_crashes_by_place.sql"),
  "utf8"
);
const only = (pattern: RegExp) => {
  const found = [...sql.matchAll(pattern)].map((match) => Number(match[1]));
  expect(found).toHaveLength(1);
  return found[0];
};
const divisor = () => only(/meters FROM radius\) \+ 1\) \/ (\d+(?:\.\d+)?) AS reach/g);
const poleLimit = () => only(/farthest\.latitude < (\d+(?:\.\d+)?)/g);

const RADII = [10, 50, 100, 250, 500, 1000];
const rad = (degrees: number) => (degrees * Math.PI) / 180;

/** WGS84 metres per degree, to the standard series. */
const metresPerDegreeLatitude = (lat: number) =>
  111132.92 - 559.82 * Math.cos(2 * rad(lat)) + 1.175 * Math.cos(4 * rad(lat)) - 0.0023 * Math.cos(6 * rad(lat));
const metresPerDegreeLongitude = (lat: number) =>
  111412.84 * Math.cos(rad(lat)) - 93.5 * Math.cos(3 * rad(lat)) + 0.118 * Math.cos(5 * rad(lat));

describe("the crash-proximity bounds contain the circle they stand in for", () => {
  it("reaches the radius north and south at every latitude", () => {
    for (let lat = -90; lat <= 90; lat += 1) {
      for (const radius of RADII) {
        expect((radius + 1) / divisor(), `${lat} degrees, ${radius} m`).toBeGreaterThan(
          radius / metresPerDegreeLatitude(lat)
        );
      }
    }
  });

  it("reaches the radius east and west at every latitude it bounds", () => {
    for (let lat = 0; lat < poleLimit(); lat += 0.25) {
      for (const radius of RADII) {
        const reach = (radius + 1) / divisor();
        const edge = lat + reach;
        if (edge >= poleLimit()) continue;
        // The circle is widest where a degree is shortest, no nearer the pole than its own top.
        expect(reach / Math.cos(rad(edge)), `${lat} degrees, ${radius} m`).toBeGreaterThan(
          radius / metresPerDegreeLongitude(edge)
        );
      }
    }
  });
});
