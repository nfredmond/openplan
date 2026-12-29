import {
  isCorridorLineGeoJson,
  type CorridorLineGeoJson,
} from "@/lib/cartographic/corridor-line-geojson";

export type SafetyRoadSourceId = "us-census-tiger-line-cache" | "osm-network-cache";

export type SafetyRoadContextFeature = {
  id: string;
  name: string;
  geometry: CorridorLineGeoJson;
  sourceId: SafetyRoadSourceId;
  sourceLabel: string;
  vintage: string;
  /** When a stored row was frozen. Live adapter results omit this until cached. */
  cachedAt?: string;
  /**
   * Set when the line is already one ranked piece of a longer road. The piece's
   * `id` is then its segment id, and it is never cut again.
   */
  pieceMeters?: number;
};

export type SafetyRoadIdentity =
  | {
      status: "matched";
      name: string;
      sourceId: SafetyRoadSourceId;
      sourceLabel: string;
      vintage: string;
      matchQuality: "high" | "moderate" | "low";
      distanceMeters: number;
    }
  | {
      status: "unavailable";
      reason: "no_registered_road_evidence" | "no_named_road_within_150m" | "not_looked_up";
    };

/** Why roads cannot be looked up: the database part is missing, or no project is chosen to keep them in. */
export type RoadLookUpBlock = "not_installed" | "no_project";
export const ROAD_NAMES_NOT_SET_UP = "Road names are not set up on this site yet.";

/** What stands where a place's road name would be. */
export function describeMissingRoadName(identity: SafetyRoadIdentity | undefined): string {
  return identity?.status === "unavailable" && identity.reason === "not_looked_up"
    ? "Road name not looked up yet. The coordinates are the source location."
    : "Road name unavailable. The coordinates are the source location.";
}

export type CachedRoadRow = {
  id: string;
  name: string | null;
  geometry_geojson: unknown;
  source: string | null;
  vintage: string | null;
  cached_at?: string | null;
};

/**
 * A stored road name as a reader writes it. TIGER/Line full names put a space
 * after the interstate prefix ("I- 80", "I- 80 Bus"); this closes it ("I-80").
 * Nothing else is renamed and no abbreviation is expanded: "State Rte 7" and
 * "US Hwy 395" print as the source names them.
 *
 * Labels only. The stored name keys each road line (`roadLineKey`), and so
 * every saved segment id, so it is never rewritten where it is stored or keyed.
 */
export function roadDisplayName(name: string): string {
  return name.replace(/\b([A-Za-z]{1,3})-\s+(?=\d)/g, "$1-").replace(/\s{2,}/g, " ").trim();
}

const SOURCE_REGISTRY: ReadonlyArray<{
  id: SafetyRoadSourceId;
  label: string;
  matches: (source: string) => boolean;
}> = [
  {
    id: "us-census-tiger-line-cache",
    label: "U.S. Census TIGER/Line roads",
    matches: (source) => /tiger(?:\/line)?|u\.?s\.? census/i.test(source),
  },
  {
    id: "osm-network-cache",
    label: "OpenStreetMap roadway network",
    matches: (source) => /openstreetmap|\bosm\b/i.test(source),
  },
];

/**
 * Resolve only frozen road rows whose provider is in the road-source registry.
 * This deliberately performs no live geocoding and accepts no unlabeled line.
 */
export function readCachedUsRoadContext(rows: unknown): SafetyRoadContextFeature[] {
  if (!Array.isArray(rows)) return [];

  return rows.flatMap((candidate) => {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return [];
    const row = candidate as CachedRoadRow;
    const name = typeof row.name === "string" ? row.name.trim() : "";
    const source = typeof row.source === "string" ? row.source.trim() : "";
    const vintage = typeof row.vintage === "string" ? row.vintage.trim() : "";
    const registered = SOURCE_REGISTRY.find((entry) => entry.matches(source));
    if (
      typeof row.id !== "string" ||
      !row.id ||
      !name ||
      !vintage ||
      !registered ||
      !isCorridorLineGeoJson(row.geometry_geojson)
    ) {
      return [];
    }

    return [{
      id: row.id,
      name,
      geometry: row.geometry_geojson,
      sourceId: registered.id,
      sourceLabel: registered.label,
      vintage,
      ...(typeof row.cached_at === "string" && row.cached_at.trim()
        ? { cachedAt: row.cached_at }
        : {}),
    }];
  });
}

const EARTH_RADIUS_METERS = 6_371_008.8;

/** A longitude, or a difference of two, as the equal angle from -180 up to 180. */
export function wrapLongitude(degrees: number): number {
  return degrees >= -180 && degrees < 180 ? degrees : (((degrees + 180) % 360) + 360) % 360 - 180;
}

/** Shortest distance from a point to a line segment, also across 180 degrees. */
export function pointToSegmentMeters(
  point: readonly [number, number],
  start: readonly [number, number],
  end: readonly [number, number],
): number {
  const metersPerDegree = (EARTH_RADIUS_METERS * Math.PI) / 180;
  const shrink = Math.cos((point[1] * Math.PI) / 180);
  // The point is the origin, so nothing here depends on where 180 degrees falls.
  const ax = wrapLongitude(start[0] - point[0]) * metersPerDegree * shrink;
  const ay = (start[1] - point[1]) * metersPerDegree;
  const dx = wrapLongitude(end[0] - start[0]) * metersPerDegree * shrink;
  const dy = (end[1] - start[1]) * metersPerDegree;
  const denominator = dx * dx + dy * dy;
  const ratio = denominator === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / denominator));
  return Math.hypot(ax + ratio * dx, ay + ratio * dy);
}

/** Shortest distance from a point to a road line. */
export function distanceToRoadMeters(
  longitude: number,
  latitude: number,
  road: Pick<SafetyRoadContextFeature, "geometry">,
): number {
  let nearest = Number.POSITIVE_INFINITY;
  const { coordinates } = road.geometry;
  for (let index = 1; index < coordinates.length; index += 1) {
    nearest = Math.min(nearest, pointToSegmentMeters([longitude, latitude], coordinates[index - 1], coordinates[index]));
  }
  return nearest;
}

/** A place takes a road's name only when the road is this close. */
export const ROAD_NAME_METERS = 150;

/** Match a concentration to the nearest named, registered road without guessing. */
export function matchSafetyRoadIdentity(
  longitude: number,
  latitude: number,
  roads: readonly SafetyRoadContextFeature[]
): SafetyRoadIdentity {
  if (roads.length === 0) {
    return { status: "unavailable", reason: "no_registered_road_evidence" };
  }

  const nearest = roads
    .map((road) => ({ road, distanceMeters: distanceToRoadMeters(longitude, latitude, road) }))
    .sort((a, b) => a.distanceMeters - b.distanceMeters)[0];
  if (!nearest || nearest.distanceMeters > ROAD_NAME_METERS) {
    return { status: "unavailable", reason: "no_named_road_within_150m" };
  }

  return {
    status: "matched",
    name: roadDisplayName(nearest.road.name),
    sourceId: nearest.road.sourceId,
    sourceLabel: nearest.road.sourceLabel,
    vintage: nearest.road.vintage,
    matchQuality: nearest.distanceMeters <= 35
      ? "high"
      : nearest.distanceMeters <= 75
        ? "moderate"
        : "low",
    distanceMeters: Math.round(nearest.distanceMeters),
  };
}
