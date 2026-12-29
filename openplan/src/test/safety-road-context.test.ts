import { describe, expect, it } from "vitest";
import {
  matchSafetyRoadIdentity,
  readCachedUsRoadContext,
  roadsNear,
} from "@/lib/safety/road-context";
import { renderSafetyStreetContextSvg } from "@/lib/safety/street-context-svg";

const TIGER_ROW = {
  id: "road-1",
  name: "State Route 49",
  geometry_geojson: {
    type: "LineString",
    coordinates: [[-121.061, 39.218], [-121.061, 39.222]],
  },
  source: "U.S. Census TIGER/Line",
  vintage: "2025",
};

describe("cached US road context", () => {
  it("accepts named TIGER and OSM lines with source and vintage", () => {
    const roads = readCachedUsRoadContext([
      TIGER_ROW,
      { ...TIGER_ROW, id: "road-2", name: "Empire Street", source: "OpenStreetMap" },
    ]);
    expect(roads.map((road) => road.sourceId)).toEqual([
      "us-census-tiger-line-cache",
      "osm-network-cache",
    ]);
  });

  it("rejects unlabeled, undated, malformed, and unregistered road evidence", () => {
    expect(readCachedUsRoadContext([
      { ...TIGER_ROW, name: "" },
      { ...TIGER_ROW, vintage: null },
      { ...TIGER_ROW, geometry_geojson: { type: "Point", coordinates: [-121, 39] } },
      { ...TIGER_ROW, source: "A road somebody drew" },
    ])).toEqual([]);
  });

  it("records the road, provider, vintage, distance, and match quality", () => {
    const [road] = readCachedUsRoadContext([TIGER_ROW]);
    expect(matchSafetyRoadIdentity(-121.0611, 39.219, [road])).toEqual({
      status: "matched",
      name: "State Route 49",
      sourceId: "us-census-tiger-line-cache",
      sourceLabel: "U.S. Census TIGER/Line roads",
      vintage: "2025",
      matchQuality: "high",
      distanceMeters: 9,
    });
  });

  it("discloses unavailable identity when the evidence is missing or too far away", () => {
    const [road] = readCachedUsRoadContext([TIGER_ROW]);
    expect(matchSafetyRoadIdentity(-121, 39, [])).toEqual({
      status: "unavailable",
      reason: "no_registered_road_evidence",
    });
    expect(matchSafetyRoadIdentity(-120, 38, [road])).toEqual({
      status: "unavailable",
      reason: "no_named_road_within_150m",
    });
  });

  it("renders project, road, crash, scale, and north context without tiles", () => {
    const [road] = readCachedUsRoadContext([TIGER_ROW]);
    const svg = renderSafetyStreetContextSvg({
      roads: [road],
      crashLocations: [[-121.0611, 39.219]],
      projectGeometry: {
        type: "Polygon",
        coordinates: [[
          [-121.07, 39.21], [-121.05, 39.21], [-121.05, 39.23],
          [-121.07, 39.23], [-121.07, 39.21],
        ]],
      },
    });
    expect(svg).toContain("<polyline");
    expect(svg).toContain("<polygon");
    expect(svg).toContain("<circle");
    expect(svg).toContain(">N</text>");
    expect(svg).toMatch(/(?:m|km)<\/text>/);
    expect(svg).not.toMatch(/mapbox|tile|<image|href=/i);
  });
});

describe("the road lines a drawing carries", () => {
  const road = (id: string, coordinates: [number, number][]) =>
    readCachedUsRoadContext([{ ...TIGER_ROW, id, geometry_geojson: { type: "LineString", coordinates } }])[0];
  const near = road("near", [[-121.061, 39.218], [-121.061, 39.222]]);
  // A long straight road with no vertex near the place still passes it.
  const through = road("through", [[-121.2, 39.22], [-120.9, 39.22]]);
  const far = road("far", [[-120.5, 39.218], [-120.5, 39.222]]);

  it("keeps lines passing near a place and leaves the rest out", () => {
    expect(roadsNear([far, near, through], [[[-121.061, 39.22]]]).map((line) => line.id)).toEqual(["near", "through"]);
    expect(roadsNear([far, near, through], [])).toEqual([]);
    // A record of where roads were looked up has no name and no line, so it is never a road.
    expect(readCachedUsRoadContext([{ ...TIGER_ROW, name: "", geometry_geojson: { type: "MultiPoint", coordinates: [[-121.061, 39.22]] } }])).toEqual([]);
  });

  it("stops at its position limit however many lines are near", () => {
    const many = Array.from({ length: 10_000 }, (_, index) => road(`road-${index}`, [[-121.061, 39.218], [-121.061, 39.222]]));
    expect(roadsNear(many, [[[-121.061, 39.22]]], 100)).toHaveLength(50);
  });
});
