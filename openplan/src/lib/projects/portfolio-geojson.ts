/**
 * The whole project list as one GeoJSON map layer, built only from the
 * coordinates the workspace recorded.
 *
 * PURE. The route reads the rows; this shapes them. Nothing here draws a place
 * the workspace did not store: no point from a place name, no outline from a
 * bounding box, no centre of an area. A project with no usable site, area or
 * corridor is counted, never invented.
 *
 * Coordinates are WGS84 in longitude, latitude order (RFC 7946). Costs stay the
 * exact decimal text the database holds, so a download cannot change cents.
 */
import { isCorridorLineGeoJson } from "@/lib/cartographic/corridor-line-geojson";

export const PORTFOLIO_GEOJSON_CONTENT_TYPE = "application/geo+json";

/**
 * The largest file this export will build. Hosted function responses are
 * limited to a few megabytes, and one stored area can be hundreds of kilobytes,
 * so a file past this size is refused with a reason rather than cut short.
 */
export const PORTFOLIO_GEOJSON_MAX_BYTES = 4_000_000;

/** The most projects one export covers. Past it the export refuses rather than truncates. */
export const PORTFOLIO_GEOJSON_MAX_PROJECTS = 20_000;

// Latitude and longitude are NUMERIC in Postgres and arrive as a number or a
// string. Anything that is not a finite number in range is no coordinate.
export function coerceLat(value: unknown): number | null {
  const n = typeof value === "string" ? Number.parseFloat(value) : typeof value === "number" ? value : NaN;
  if (!Number.isFinite(n)) return null;
  if (n < -90 || n > 90) return null;
  return n;
}

export function coerceLng(value: unknown): number | null {
  const n = typeof value === "string" ? Number.parseFloat(value) : typeof value === "number" ? value : NaN;
  if (!Number.isFinite(n)) return null;
  if (n < -180 || n > 180) return null;
  return n;
}

export type AreaGeometry = { type: "Polygon" | "MultiPolygon"; coordinates: unknown[] };

/**
 * Accept only the two polygon shapes a stored area can legitimately be. The
 * column is JSONB with no shape constraint, so a malformed value is possible.
 */
export function isAreaGeometry(value: unknown): value is AreaGeometry {
  if (!value || typeof value !== "object") return false;
  const g = value as { type?: unknown; coordinates?: unknown };
  if (g.type !== "Polygon" && g.type !== "MultiPolygon") return false;
  if (!Array.isArray(g.coordinates)) return false;
  return g.coordinates.length > 0;
}

/** Every position in a nested coordinate array is a longitude, latitude pair in range. */
function positionsAreLngLat(coordinates: unknown, depth: number): boolean {
  if (!Array.isArray(coordinates) || coordinates.length === 0) return false;
  if (depth === 0) {
    return coordinates.length >= 2 && coerceLng(coordinates[0]) === coordinates[0] && coerceLat(coordinates[1]) === coordinates[1];
  }
  return coordinates.every((inner) => positionsAreLngLat(inner, depth - 1));
}

/** A stored area that another program can open: rings of in-range positions. */
export function isExportableAreaGeometry(value: unknown): value is AreaGeometry {
  return isAreaGeometry(value) && positionsAreLngLat(value.coordinates, value.type === "Polygon" ? 2 : 3);
}

export type PortfolioGeoJsonProject = {
  id: string;
  name: string | null;
  status: string | null;
  plan_type: string | null;
  delivery_phase: string | null;
  estimated_cost_amount: string | null;
  estimated_cost_currency: string | null;
  estimated_cost_basis_year: number | null;
  latitude: unknown;
  longitude: unknown;
  place_label: string | null;
  place_kind: string | null;
};

export type PortfolioGeoJsonArea = { id: string; place_geometry_geojson: unknown };

export type PortfolioGeoJsonCorridor = {
  id: string;
  project_id: string | null;
  name: string | null;
  corridor_type: string | null;
  geometry_geojson: unknown;
};

type FeatureKind = "site" | "area" | "corridor";

export type PortfolioGeoJsonFeature = {
  type: "Feature";
  id: string;
  geometry: { type: string; coordinates: unknown };
  properties: Record<string, string | number | null>;
};

export type PortfolioGeoJson = {
  type: "FeatureCollection";
  generated_at: string;
  workspace: string;
  source: string;
  note: string;
  project_count: number;
  /** Projects with no site, area or corridor that could be drawn. */
  projects_without_location: number;
  feature_counts: Record<FeatureKind, number>;
  /** Stored shapes left out because another program could not open them. */
  features_dropped: number;
  /** Corridors in the workspace that belong to no project in this list. */
  corridors_without_project: number;
  features: PortfolioGeoJsonFeature[];
};

function projectProperties(project: PortfolioGeoJsonProject, kind: FeatureKind) {
  return {
    feature_kind: kind,
    project_id: project.id,
    name: project.name ?? "",
    status: project.status,
    phase: project.delivery_phase,
    plan_type: project.plan_type,
    place_label: project.place_label,
    place_kind: project.place_kind,
    estimated_cost: project.estimated_cost_amount,
    estimated_cost_currency: project.estimated_cost_currency,
    estimated_cost_price_year: project.estimated_cost_basis_year,
  };
}

export function buildPortfolioGeoJson(input: {
  workspaceName: string;
  generatedAt: Date;
  projects: readonly PortfolioGeoJsonProject[];
  areas: readonly PortfolioGeoJsonArea[];
  corridors: readonly PortfolioGeoJsonCorridor[];
}): PortfolioGeoJson {
  const features: PortfolioGeoJsonFeature[] = [];
  const located = new Set<string>();
  const counts: Record<FeatureKind, number> = { site: 0, area: 0, corridor: 0 };
  let dropped = 0;
  let corridorsWithoutProject = 0;

  const areaByProjectId = new Map(input.areas.map((area) => [area.id, area.place_geometry_geojson]));
  const corridorsByProjectId = new Map<string, PortfolioGeoJsonCorridor[]>();
  const projectIds = new Set(input.projects.map((project) => project.id));
  for (const corridor of input.corridors) {
    if (!corridor.project_id || !projectIds.has(corridor.project_id)) {
      corridorsWithoutProject += 1;
      continue;
    }
    const current = corridorsByProjectId.get(corridor.project_id) ?? [];
    current.push(corridor);
    corridorsByProjectId.set(corridor.project_id, current);
  }

  const add = (kind: FeatureKind, id: string, projectId: string, feature: Omit<PortfolioGeoJsonFeature, "type" | "id">) => {
    features.push({ type: "Feature", id, ...feature });
    located.add(projectId);
    counts[kind] += 1;
  };

  for (const project of input.projects) {
    const hasSite = project.latitude != null || project.longitude != null;
    const lat = coerceLat(project.latitude);
    const lng = coerceLng(project.longitude);
    if (lat !== null && lng !== null) {
      add("site", `${project.id}:site`, project.id, {
        geometry: { type: "Point", coordinates: [lng, lat] },
        properties: projectProperties(project, "site"),
      });
    } else if (hasSite) {
      dropped += 1;
    }

    const area = areaByProjectId.get(project.id);
    if (isExportableAreaGeometry(area)) {
      add("area", `${project.id}:area`, project.id, {
        geometry: { type: area.type, coordinates: area.coordinates },
        properties: projectProperties(project, "area"),
      });
    } else if (area != null) {
      dropped += 1;
    }

    for (const corridor of corridorsByProjectId.get(project.id) ?? []) {
      if (!isCorridorLineGeoJson(corridor.geometry_geojson)) {
        dropped += 1;
        continue;
      }
      add("corridor", `${corridor.id}:corridor`, project.id, {
        geometry: { type: "LineString", coordinates: corridor.geometry_geojson.coordinates },
        properties: {
          ...projectProperties(project, "corridor"),
          corridor_name: corridor.name,
          corridor_type: corridor.corridor_type,
        },
      });
    }
  }

  return {
    type: "FeatureCollection",
    generated_at: input.generatedAt.toISOString(),
    workspace: input.workspaceName,
    source: "OpenPlan project records",
    note: "Sites are points, areas are polygons and corridors are lines, told apart by feature_kind. Some GIS programs load each geometry type as its own layer.",
    project_count: input.projects.length,
    projects_without_location: input.projects.length - located.size,
    feature_counts: counts,
    features_dropped: dropped,
    corridors_without_project: corridorsWithoutProject,
    features,
  };
}
