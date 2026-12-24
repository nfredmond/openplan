/** The mission area: a GeoJSON Polygon with at least four positions in each ring. */
export type AoiPolygonGeoJson = {
  type: "Polygon";
  coordinates: [number, number][][];
};

export function isAoiPolygonGeoJson(value: unknown): value is AoiPolygonGeoJson {
  if (!value || typeof value !== "object") return false;
  const candidate = value as { type?: unknown; coordinates?: unknown };
  if (candidate.type !== "Polygon") return false;
  if (!Array.isArray(candidate.coordinates) || candidate.coordinates.length === 0) return false;
  for (const ring of candidate.coordinates) {
    if (!Array.isArray(ring) || ring.length < 4) return false;
    for (const position of ring) {
      if (!Array.isArray(position) || position.length < 2) return false;
      const [lng, lat] = position;
      if (typeof lng !== "number" || typeof lat !== "number") return false;
    }
  }
  return true;
}
