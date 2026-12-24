import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { isAoiPolygonGeoJson, type AoiPolygonGeoJson } from "@/lib/aerial/aoi-polygon";
import { GET as supersededExportRoute } from "@/app/api/aerial/missions/[missionId]/export/route";

describe("superseded DJI export route", () => {
  it("answers 410 Gone and points at the flight-plan exports", async () => {
    const response = await supersededExportRoute(
      new NextRequest(
        "http://localhost/api/aerial/missions/00000000-0000-4000-8000-000000000009/export?format=dji-json"
      )
    );
    expect(response.status).toBe(410);
    const body = await response.json();
    expect(body.error).toContain("no longer exists");
    expect(body.error).toContain("/flight-plan/export");
  });
});

const nevadaCountySquare: AoiPolygonGeoJson = {
  type: "Polygon",
  coordinates: [
    [
      [-121.05, 39.22],
      [-121.0, 39.22],
      [-121.0, 39.27],
      [-121.05, 39.27],
      [-121.05, 39.22],
    ],
  ],
};

describe("isAoiPolygonGeoJson", () => {
  it("accepts a valid closed polygon", () => {
    expect(isAoiPolygonGeoJson(nevadaCountySquare)).toBe(true);
  });

  it("rejects non-Polygon types", () => {
    expect(isAoiPolygonGeoJson({ type: "Point", coordinates: [0, 0] })).toBe(false);
    expect(isAoiPolygonGeoJson(null)).toBe(false);
    expect(isAoiPolygonGeoJson(undefined)).toBe(false);
  });

  it("rejects rings with fewer than 4 positions", () => {
    expect(
      isAoiPolygonGeoJson({
        type: "Polygon",
        coordinates: [[[0, 0], [1, 0], [0, 0]]],
      })
    ).toBe(false);
  });

  it("rejects rings with non-numeric positions", () => {
    expect(
      isAoiPolygonGeoJson({
        type: "Polygon",
        coordinates: [[["a", 0], [1, 1], [1, 0], ["a", 0]]],
      })
    ).toBe(false);
  });
});
