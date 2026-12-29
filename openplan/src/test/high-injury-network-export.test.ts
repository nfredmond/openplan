/**
 * The high-injury network files: the listed pieces exactly as ranked, with
 * unknowns kept unknown and the limits of the list stated in the file.
 */
import { describe, expect, it } from "vitest";
import {
  HIGH_INJURY_NETWORK_PARAMETERS,
  describeHighInjuryNetworkCoverage,
  type HighInjuryNetwork,
  type HighInjuryNetworkSegment,
} from "@/lib/safety/high-injury-network";
import {
  buildHighInjuryNetworkCsv,
  buildHighInjuryNetworkGeoJson,
  highInjuryNetworkFilename,
} from "@/lib/safety/high-injury-network-export";

type Computed = Extract<HighInjuryNetwork, { status: "computed" }>;

const piece = (over: Partial<HighInjuryNetworkSegment>): HighInjuryNetworkSegment => ({
  id: "road:0000abcd:0", rank: 1, tied: true, label: "Main Street",
  geometry: { type: "LineString", coordinates: [[-100, 40], [-99.99, 40]] },
  lengthMiles: 0.5, crashCount: 3, fatalCrashCount: 3, seriousInjuryCrashCount: null, crashesPerMile: 6,
  roadSource: "Road lines 2025", ...over,
});

/** A fatal-only network whose two listed pieces tie. */
const roads: Computed = {
  status: "computed", basis: "fatal_only", method: "road_segments", years: [2022, 2024],
  segments: [
    piece({}),
    piece({ id: "road:0000beef:1", label: '=HYPERLINK("x")', geometry: { type: "LineString", coordinates: [[-100, 40.1], [-99.99, 40.1]] } }),
  ],
  crashesConsidered: 10, crashesPlaced: 8, segmentsWithCrashes: 5, roadMilesReviewed: 7.25, listedMiles: 1, listedCrashes: 6,
  roadSources: ["Road lines 2025"], parameters: HIGH_INJURY_NETWORK_PARAMETERS,
};

const grid: Computed = {
  ...roads, basis: "ksi", method: "grid_cells", roadMilesReviewed: null, listedMiles: null, roadSources: [], segmentsWithCrashes: 1,
  segments: [piece({
    id: "grid:1:2", tied: false, label: "Near Oak Avenue", lengthMiles: null, crashesPerMile: null, roadSource: null, seriousInjuryCrashCount: 0,
    geometry: { type: "Polygon", coordinates: [[[-100, 40], [-99.99, 40], [-99.99, 40.01], [-100, 40.01], [-100, 40]]] },
  })],
};

const input = (network: Computed, retrievalTruncated = false) => ({
  network, retrievalTruncated, sourceLabel: "State crash file", areaScope: "place boundary", generatedAt: "2026-12-24T20:00:00.000Z",
});

describe("the map layer", () => {
  it("holds one feature per listed piece, unchanged", () => {
    const layer = buildHighInjuryNetworkGeoJson(input(roads));
    expect(layer.features).toHaveLength(2);
    layer.features.forEach((feature, index) => {
      const segment = roads.segments[index];
      expect(feature.geometry).toEqual(segment.geometry);
      expect(feature.properties).toEqual({
        rank: 1, tied: true, label: segment.label, lengthMiles: 0.5, crashCount: 3, fatalCrashCount: 3,
        seriousInjuryCrashCount: null, crashesPerMile: 6, roadSource: "Road lines 2025",
      });
    });
  });

  it("carries the method, years and limits", () => {
    expect(buildHighInjuryNetworkGeoJson(input(roads)).openplan).toMatchObject({
      listed: "Top 2 of 5 road pieces with crashes",
      note: "Screening list. Adoption is the agency's decision.",
      crashesCounted: "10 fatal crashes. Only the year filter applies.",
      tie: "All 2 listed segments are tied at rank 1, so this list is not a ranking.",
      basis: "fatal_only", method: "road_segments", years: [2022, 2024], parameters: HIGH_INJURY_NETWORK_PARAMETERS,
      coverage: describeHighInjuryNetworkCoverage(roads), incomplete: null,
    });
  });
});

describe("a shape that crosses 180 degrees", () => {
  const exported = (geometry: HighInjuryNetworkSegment["geometry"]) => {
    const { features } = buildHighInjuryNetworkGeoJson(input({ ...roads, segments: [piece({ geometry })] }));
    expect(features).toHaveLength(1);
    expect(features[0]).toMatchObject({ id: "road:0000abcd:0", properties: { crashCount: 3 } });
    return features[0].geometry;
  };

  it("is a road cut there, once for each crossing, from either side", () => {
    expect(exported({ type: "LineString", coordinates: [[179.998, 52], [-179.998, 52.002], [179.998, 52.004]] })).toEqual({
      type: "MultiLineString", coordinates: [
        [[179.998, 52], [180, expect.closeTo(52.001, 9)]], [[180, expect.closeTo(52.003, 9)], [179.998, 52.004]],
        [[-180, expect.closeTo(52.001, 9)], [-179.998, 52.002], [-180, expect.closeTo(52.003, 9)]],
      ],
    });
    expect(exported({ type: "LineString", coordinates: [[-179.998, 52], [179.998, 52]] })).toEqual({
      type: "MultiLineString", coordinates: [[[180, 52], [179.998, 52]], [[-179.998, 52], [-180, 52]]].map((part) => expect.arrayContaining(part)),
    });
  });

  it("is a grid square written as two closed squares", () => {
    const geometry = exported({ type: "Polygon", coordinates: [[[179.99, 52], [-179.995, 52], [-179.995, 52.01], [179.99, 52.01], [179.99, 52]]] });
    if (geometry.type !== "MultiPolygon") throw new Error(geometry.type);
    const rings = geometry.coordinates.map(([ring]) => ring);
    expect(rings).toHaveLength(2);
    for (const ring of rings) expect(ring.at(-1)).toEqual(ring[0]);
    expect(rings.map((ring) => [Math.min(...ring.map(([lon]) => lon)), Math.max(...ring.map(([lon]) => lon))])).toEqual([[179.99, 180], [-180, -179.995]]);
  });
});

describe("the table", () => {
  const lines = (csv: string) => csv.trimEnd().split("\n");

  it("lists the pieces and defuses a road name that starts a formula", () => {
    const csv = buildHighInjuryNetworkCsv(input(roads));
    expect(lines(csv).slice(-2)).toEqual([
      '1,Yes,Main Street,"near 40.0000, -99.9950",0.5,3,3,Not available,6,Road lines 2025',
      `1,Yes,"'=HYPERLINK(""x"")","near 40.1000, -99.9950",0.5,3,3,Not available,6,Road lines 2025`,
    ]);
    expect(csv).toContain("Listed,Top 2 of 5 road pieces with crashes");
    expect(csv).toContain("Screening list. Adoption is the agency's decision.");
    expect(csv).toContain("10 fatal crashes. Only the year filter applies.");
    expect(csv).toContain('Crash years requested,"2022, 2024"');
  });

  it("gives a grid square no length or per-mile figure, and keeps a real zero", () => {
    const csv = buildHighInjuryNetworkCsv(input(grid));
    expect(csv).toContain("Listed,Top 1 of 1 grid square with crashes");
    expect(csv).toContain("fatal or serious-injury crashes");
    expect(lines(csv).at(-1)).toBe(
      '1,No,Near Oak Avenue,"near 40.0050, -99.9950",Not available,3,3,0,Not available,Not available'
    );
  });

  it("rounds the table as the list on screen does and leaves the map layer whole", () => {
    const long = { ...roads, segments: [piece({ lengthMiles: 0.5283912, crashesPerMile: 5.677611587778147 })] };
    expect(lines(buildHighInjuryNetworkCsv(input(long))).at(-1)).toContain(",0.53,3,3,Not available,5.7,");
    expect(buildHighInjuryNetworkGeoJson(input(long)).features[0].properties).toMatchObject({
      lengthMiles: 0.5283912, crashesPerMile: 5.677611587778147,
    });
  });

  it("writes a run of years in words, with no dash a spreadsheet can garble", () => {
    const csv = buildHighInjuryNetworkCsv(input({ ...roads, years: [2022, 2023, 2024] }));
    expect(csv).toContain("Crash years requested,2022 to 2024");
    expect(csv).not.toMatch(/[^\x00-\x7f]/);
  });

  it("says when the crash retrieval was cut off", () => {
    expect(buildHighInjuryNetworkCsv(input(roads))).not.toContain("INCOMPLETE");
    expect(buildHighInjuryNetworkCsv(input(roads, true))).toContain("INCOMPLETE,\"Retrieval stopped at the record cap");
    expect(buildHighInjuryNetworkGeoJson(input(roads, true)).openplan.incomplete).toContain("record cap");
  });
});

it("names the files for their crash years, and a gap does not read as a range", () => {
  expect(highInjuryNetworkFilename(roads.years, "geojson")).toBe("openplan-high-injury-network-2022_2024.geojson");
  expect(highInjuryNetworkFilename([2024, 2022, 2023], "csv")).toBe("openplan-high-injury-network-2022-2024.csv");
  expect(highInjuryNetworkFilename([2024], "csv")).toBe("openplan-high-injury-network-2024.csv");
});
