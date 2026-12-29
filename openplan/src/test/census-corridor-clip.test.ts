import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchJsonWithRetryMock = vi.fn();

vi.mock("@/lib/data-sources/http", () => ({
  fetchJsonWithRetry: (...args: unknown[]) => fetchJsonWithRetryMock(...args),
}));

import {
  CENSUS_TOUCHING_TRACTS_NOTE,
  TOUCHING_TRACT_MAX_VERTICES,
  censusIncompleteNote,
  censusUniverseUnavailableNote,
  fetchCensusForCorridor,
} from "@/lib/data-sources/census";

// A right triangle: its bbox is the enclosing square, so a point can sit inside
// the bbox but OUTSIDE the polygon — that's what exercises the corridor clip
// (vs a mere bbox filter).
const TRIANGLE = {
  type: "Polygon" as const,
  coordinates: [
    [
      [-121.8, 38.53],
      [-121.68, 38.53],
      [-121.8, 38.58],
      [-121.8, 38.53],
    ],
  ],
};

// TIGERweb layer-8 features (12-digit block-group GEOIDs → truncate to 11).
// A + B centroids are inside the triangle; D is inside the bbox but outside it.
const TIGER_FEATURES = {
  features: [
    { attributes: { GEOID: "061130001001", CENTLAT: "+38.54", CENTLON: "-121.78" } }, // A inside
    { attributes: { GEOID: "061130002001", CENTLAT: "+38.56", CENTLON: "-121.79" } }, // B inside
    { attributes: { GEOID: "061130003001", CENTLAT: "+38.57", CENTLON: "-121.70" } }, // D outside triangle
  ],
};

// ACS county fetch returns all three tracts (A, B, D).
const ACS_ROWS = [
  ["NAME", "B01003_001E", "state", "county", "tract"],
  ["Tract A", "1000", "06", "113", "000100"],
  ["Tract B", "2000", "06", "113", "000200"],
  ["Tract D", "3000", "06", "113", "000300"],
];

// The second lookup is the only POST this module sends: which block groups
// touch the corridor's outline. `touchingResponse` answers it; the first lookup
// (center points in the rectangle) gets `tigerResponse`. `nextCountyAcs` is what
// the neighboring county's figures read returns, and null is a read that failed.
// `northCornersCounty` puts the rectangle's two north corners in another county.
// The county lookup is one request for the corners and the center together.
const COUNTY_LOOKUP = "/MapServer/82/query";
function routeFetch(
  tigerResponse: unknown,
  touchingResponse: unknown = null,
  nextCountyAcs: unknown = NEXT_COUNTY_ACS_ROWS,
  northCornersCounty = "06113"
) {
  fetchJsonWithRetryMock.mockImplementation((url: string, init?: RequestInit) => {
    if (url.includes(COUNTY_LOOKUP)) {
      const geoids = Array.from(new Set(["06113", northCornersCounty])).filter(Boolean);
      return Promise.resolve({ features: geoids.map((GEOID) => ({ attributes: { GEOID } })) });
    }
    if (url.includes("tigerweb.geo.census.gov")) {
      return Promise.resolve(init?.method === "POST" ? touchingResponse : tigerResponse);
    }
    if (url.includes("api.census.gov")) {
      return Promise.resolve(url.includes("county:067") ? nextCountyAcs : ACS_ROWS);
    }
    return Promise.resolve(null);
  });
}

// A server with a Census key, so a failed read is a read to try again. The
// test with no key clears it.
beforeEach(() => {
  vi.stubEnv("CENSUS_API_KEY", "test-key");
});

const TIGER_DOWN = { error: { message: "TIGERweb down" } };
const NEXT_COUNTY_CORNERS = "06067";

// The county lookup comes back with nothing, as a failed request does. Call
// after `routeFetch`.
function failCountyLookup() {
  const route = fetchJsonWithRetryMock.getMockImplementation() as (url: string, init?: RequestInit) => Promise<unknown>;
  fetchJsonWithRetryMock.mockImplementation((url: string, init?: RequestInit) =>
    url.includes(COUNTY_LOOKUP) ? Promise.resolve(null) : route(url, init)
  );
}

function touchingRequests() {
  return fetchJsonWithRetryMock.mock.calls.filter(
    ([url, init]) => String(url).includes("tigerweb.geo.census.gov") && (init as RequestInit | undefined)?.method === "POST"
  );
}

// A road study: about 400 feet wide (0.0011 degrees of latitude) and five miles
// long. No block group center point falls inside a strip this narrow.
const NARROW_CORRIDOR = {
  type: "Polygon" as const,
  coordinates: [
    [
      [-121.8, 38.55],
      [-121.7, 38.55],
      [-121.7, 38.5511],
      [-121.8, 38.5511],
      [-121.8, 38.55],
    ],
  ],
};

// Center points in the rectangle, none inside the strip.
const NO_CENTER_INSIDE = {
  features: [
    { attributes: { GEOID: "061130001001", CENTLAT: "+38.56", CENTLON: "-121.78" } },
    { attributes: { GEOID: "061130002001", CENTLAT: "+38.54", CENTLON: "-121.74" } },
    { attributes: { GEOID: "061130003001", CENTLAT: "+38.57", CENTLON: "-121.70" } },
  ],
};

// Three block groups touch the strip. Two share tract A, so two tracts are touched.
const TOUCHING_FEATURES = {
  features: [
    { attributes: { GEOID: "061130001001" } },
    { attributes: { GEOID: "061130001002" } },
    { attributes: { GEOID: "061130002001" } },
  ],
};

const NEXT_COUNTY_ACS_ROWS = [
  ["NAME", "B01003_001E", "state", "county", "tract"],
  ["Tract N", "500", "06", "067", "009900"],
  ["Tract O", "700", "06", "067", "009800"],
];

describe("fetchCensusForCorridor — corridor clip", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("keeps only tracts whose centroid falls inside the drawn corridor", async () => {
    routeFetch(TIGER_FEATURES);
    const summary = await fetchCensusForCorridor(TRIANGLE);

    // D (in-bbox but outside the triangle) is dropped; A + B remain.
    const geoids = summary.tracts.map((t) => t.geoid).sort();
    expect(geoids).toEqual(["06113000100", "06113000200"]);
    // Population denominator is corridor-scale (1000 + 2000), not county-scale (6000).
    expect(summary.totalPopulation).toBe(3000);
    // Provenance says the figures are corridor-clipped — the honest happy path.
    expect(summary.clip).toEqual({
      status: "clipped",
      corridorTracts: 2,
      countyTracts: 3,
      counties: 1,
    });
  });

  it("reads a county the corner points missed when a center point inside is in it", async () => {
    routeFetch({
      features: [
        ...TIGER_FEATURES.features,
        { attributes: { GEOID: "060670099001", CENTLAT: "+38.55", CENTLON: "-121.79" } },
      ],
    });
    const summary = await fetchCensusForCorridor(TRIANGLE);

    expect(summary.tracts.map((t) => t.geoid).sort()).toEqual(["06067009900", "06113000100", "06113000200"]);
    expect(summary.totalPopulation).toBe(3500);
    expect(summary.clip).toEqual({ status: "clipped", corridorTracts: 3, countyTracts: 5, counties: 2 });
  });

  it("withholds a clip when the county of a center point inside was not read", async () => {
    routeFetch(
      {
        features: [
          ...TIGER_FEATURES.features,
          { attributes: { GEOID: "060670099001", CENTLAT: "+38.55", CENTLON: "-121.79" } },
        ],
      },
      null,
      null
    );
    const summary = await fetchCensusForCorridor(TRIANGLE);

    expect(summary.tracts).toEqual([]);
    expect(summary.clip).toMatchObject({ status: "empty", counties: 2, countiesNotRead: 1 });
  });

  it("keeps a whole clip when a county that only a corner landed in was not read", async () => {
    // The two north corners sit across the county line. No tract of the
    // corridor is there, so that county's failed read takes nothing away.
    routeFetch(TIGER_FEATURES, null, null, NEXT_COUNTY_CORNERS);
    const summary = await fetchCensusForCorridor(TRIANGLE);

    expect(summary.totalPopulation).toBe(3000);
    expect(summary.clip).toEqual({ status: "clipped", corridorTracts: 2, countyTracts: 3, counties: 1 });
    expect(censusIncompleteNote(summary.clip)).toBeNull();
  });

  it.each([
    ["an answer with no body", []],
    ["a header with no rows", [NEXT_COUNTY_ACS_ROWS[0]]],
  ])("keeps a whole clip when a corner-only county has no figures: %s", async (_name, noRows) => {
    routeFetch(TIGER_FEATURES, null, noRows, NEXT_COUNTY_CORNERS);
    const summary = await fetchCensusForCorridor(TRIANGLE);

    expect(summary.totalPopulation).toBe(3000);
    expect(summary.clip).toEqual({ status: "clipped", corridorTracts: 2, countyTracts: 3, counties: 1 });
  });

  it("keeps a whole clip when the county lookup failed", async () => {
    // The clip finds its counties from the tract ids, not from the corners.
    routeFetch(TIGER_FEATURES);
    failCountyLookup();
    const summary = await fetchCensusForCorridor(TRIANGLE);

    expect(summary.totalPopulation).toBe(3000);
    expect(summary.clip).toEqual({ status: "clipped", corridorTracts: 2, countyTracts: 3, counties: 1 });
  });

  it("falls back to the unclipped county set when TIGERweb fails (never errors a run)", async () => {
    routeFetch({ error: { message: "TIGERweb down" } });
    const summary = await fetchCensusForCorridor(TRIANGLE);

    expect(summary.tracts).toHaveLength(3);
    expect(summary.totalPopulation).toBe(6000);
    // Critical: the county-scale fallback is labeled as such, never as a clip.
    expect(summary.clip.status).toBe("unclipped_county_fallback");
    expect(summary.clip.corridorTracts).toBe(0);
    expect(summary.clip.countyTracts).toBe(3);
  });

  it("falls back to the unclipped set when the clip matches no tract and the second lookup fails", async () => {
    // All centroids far outside the corridor → empty clip. The touching lookup
    // gets no answer, so the county set and its warning stay.
    routeFetch({
      features: [
        { attributes: { GEOID: "061130001001", CENTLAT: "+39.90", CENTLON: "-120.00" } },
        { attributes: { GEOID: "061130002001", CENTLAT: "+39.91", CENTLON: "-120.01" } },
      ],
    });
    const summary = await fetchCensusForCorridor(TRIANGLE);

    expect(touchingRequests()).toHaveLength(1);
    expect(summary.tracts).toHaveLength(3);
    expect(summary.totalPopulation).toBe(6000);
    expect(summary.clip.status).toBe("unclipped_county_fallback");
    expect(summary.clip.corridorTracts).toBe(0);
  });
});

describe("fetchCensusForCorridor, a corridor too narrow to hold a center point", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("keeps the tracts the corridor touches, not the county set", async () => {
    routeFetch(NO_CENTER_INSIDE, TOUCHING_FEATURES);
    const summary = await fetchCensusForCorridor(NARROW_CORRIDOR);

    // Tracts A and B are touched. D is in the county and is left out.
    expect(summary.tracts.map((t) => t.geoid).sort()).toEqual(["06113000100", "06113000200"]);
    expect(summary.totalPopulation).toBe(3000);
    expect(summary.clip).toEqual({
      status: "touching_tracts",
      corridorTracts: 2,
      countyTracts: 3,
      counties: 1,
    });
    expect(summary.clip.corridorTracts).toBeLessThan(summary.clip.countyTracts);
    expect(CENSUS_TOUCHING_TRACTS_NOTE).toBe(
      "Figures cover every census tract this corridor touches. Tracts are counted whole, so this is more people than live inside the corridor."
    );
  });

  it("asks which block groups intersect the corridor's own outline", async () => {
    routeFetch(NO_CENTER_INSIDE, TOUCHING_FEATURES);
    await fetchCensusForCorridor(NARROW_CORRIDOR);

    const requests = touchingRequests();
    expect(requests).toHaveLength(1);
    const [url, init] = requests[0] as [string, RequestInit];
    expect(url).toMatch(/tigerWMS_ACS2023\/MapServer\/10\/query$/);
    const form = new URLSearchParams(String(init.body));
    expect(form.get("geometryType")).toBe("esriGeometryPolygon");
    expect(form.get("spatialRel")).toBe("esriSpatialRelIntersects");
    expect(form.get("returnGeometry")).toBe("false");
    // The outline itself, turned clockwise as the service expects, not its rectangle.
    expect(JSON.parse(form.get("geometry") ?? "null")).toEqual({
      rings: [[...NARROW_CORRIDOR.coordinates[0]].reverse()],
      spatialReference: { wkid: 4326 },
    });
  });

  it("uses the touching tracts when the center point lookup failed", async () => {
    routeFetch({ error: { message: "TIGERweb down" } }, TOUCHING_FEATURES);
    const summary = await fetchCensusForCorridor(NARROW_CORRIDOR);

    expect(summary.clip.status).toBe("touching_tracts");
    expect(summary.totalPopulation).toBe(3000);
  });

  it("fetches a county the corner points missed before filtering", async () => {
    routeFetch(NO_CENTER_INSIDE, {
      features: [{ attributes: { GEOID: "061130001001" } }, { attributes: { GEOID: "060670099001" } }],
    });
    const summary = await fetchCensusForCorridor(NARROW_CORRIDOR);

    expect(summary.tracts.map((t) => t.geoid).sort()).toEqual(["06067009900", "06113000100"]);
    expect(summary.totalPopulation).toBe(1500);
    expect(summary.clip).toEqual({
      status: "touching_tracts",
      corridorTracts: 2,
      countyTracts: 5,
      counties: 2,
    });
  });

  it("keeps the county fallback when both lookups fail", async () => {
    routeFetch({ error: { message: "TIGERweb down" } }, { error: { message: "TIGERweb down" } });
    const summary = await fetchCensusForCorridor(NARROW_CORRIDOR);

    expect(summary.tracts).toHaveLength(3);
    expect(summary.totalPopulation).toBe(6000);
    expect(summary.clip).toEqual({
      status: "unclipped_county_fallback",
      corridorTracts: 0,
      countyTracts: 3,
      counties: 1,
    });
  });

  it("keeps the county fallback, and sends nothing, for an outline over the vertex cap", async () => {
    // The same strip with its long south edge cut into more points than the cap.
    const south = Array.from({ length: TOUCHING_TRACT_MAX_VERTICES }, (_, i) => [
      -121.8 + (0.1 * i) / (TOUCHING_TRACT_MAX_VERTICES - 1),
      38.55,
    ]);
    const overCap = {
      type: "Polygon" as const,
      coordinates: [[...south, [-121.7, 38.5511], [-121.8, 38.5511], [-121.8, 38.55]]],
    };
    routeFetch(NO_CENTER_INSIDE, TOUCHING_FEATURES);
    const summary = await fetchCensusForCorridor(overCap);

    expect(touchingRequests()).toHaveLength(0);
    expect(summary.clip.status).toBe("unclipped_county_fallback");
    expect(summary.totalPopulation).toBe(6000);
  });

  it("accepts an outline exactly at the vertex cap", async () => {
    const south = Array.from({ length: TOUCHING_TRACT_MAX_VERTICES - 3 }, (_, i) => [
      -121.8 + (0.1 * i) / (TOUCHING_TRACT_MAX_VERTICES - 4),
      38.55,
    ]);
    const atCap = {
      type: "Polygon" as const,
      coordinates: [[...south, [-121.7, 38.5511], [-121.8, 38.5511], [-121.8, 38.55]]],
    };
    expect(atCap.coordinates[0]).toHaveLength(TOUCHING_TRACT_MAX_VERTICES);
    routeFetch(NO_CENTER_INSIDE, TOUCHING_FEATURES);
    const summary = await fetchCensusForCorridor(atCap);

    expect(summary.clip.status).toBe("touching_tracts");
  });

  it("keeps the county fallback when the service cut its list short", async () => {
    routeFetch(NO_CENTER_INSIDE, { ...TOUCHING_FEATURES, exceededTransferLimit: true });
    const summary = await fetchCensusForCorridor(NARROW_CORRIDOR);

    expect(summary.clip.status).toBe("unclipped_county_fallback");
    expect(summary.totalPopulation).toBe(6000);
  });

  it("keeps the county fallback when a touched tract has no figures", async () => {
    // 06113000400 is touched, and the county's ACS rows do not have it. Two of
    // three touched tracts would be a short total presented as the whole one.
    routeFetch(NO_CENTER_INSIDE, {
      features: [...TOUCHING_FEATURES.features, { attributes: { GEOID: "061130004001" } }],
    });
    const summary = await fetchCensusForCorridor(NARROW_CORRIDOR);

    expect(summary.clip.status).toBe("unclipped_county_fallback");
    expect(summary.clip.corridorTracts).toBe(0);
    expect(summary.totalPopulation).toBe(6000);
  });

  it("withholds every figure when a newly found county's read fails", async () => {
    // The strip touches a tract in each of two counties. The second county's
    // figures never arrive, so the first county alone would be a short total.
    routeFetch(
      NO_CENTER_INSIDE,
      { features: [{ attributes: { GEOID: "061130001001" } }, { attributes: { GEOID: "060670099001" } }] },
      null
    );
    const summary = await fetchCensusForCorridor(NARROW_CORRIDOR);

    expect(summary.tracts).toEqual([]);
    expect(summary.totalPopulation).toBe(0);
    expect(summary.measured.tracts).toBe(false);
    expect(summary.clip).toEqual({
      status: "empty",
      corridorTracts: 0,
      countyTracts: 0,
      counties: 2,
      countiesNotRead: 1,
    });
    const note =
      "The census read did not finish for 1 of 2 counties here, so census figures are withheld. Try again.";
    expect(censusIncompleteNote(summary.clip)).toBe(note);
    expect(censusUniverseUnavailableNote(summary, "population")).toBe(note);
  });

  it.each([
    ["an answer with no body", []],
    ["a header with no rows", [NEXT_COUNTY_ACS_ROWS[0]]],
  ])("withholds, and does not ask for another run, when a touched county has no figures: %s", async (_name, noRows) => {
    routeFetch(
      NO_CENTER_INSIDE,
      { features: [{ attributes: { GEOID: "061130001001" } }, { attributes: { GEOID: "060670099001" } }] },
      noRows
    );
    const summary = await fetchCensusForCorridor(NARROW_CORRIDOR);

    expect(summary.tracts).toEqual([]);
    expect(summary.clip).toEqual({
      status: "empty",
      corridorTracts: 0,
      countyTracts: 0,
      counties: 2,
      countiesWithoutFigures: 1,
    });
    expect(censusUniverseUnavailableNote(summary, "population")).toBe(
      "Census returned no figures for 1 of 2 counties here, so census figures are withheld."
    );
  });

  it("names the missing key, not another run, when a read fails on a server with no Census key", async () => {
    vi.stubEnv("CENSUS_API_KEY", "");
    routeFetch(TIGER_DOWN, TIGER_DOWN, null, NEXT_COUNTY_CORNERS);
    const summary = await fetchCensusForCorridor(NARROW_CORRIDOR);

    expect(summary.tracts).toEqual([]);
    expect(summary.clip).toMatchObject({ status: "empty", countiesNotRead: 1, censusKeyMissing: true });
    expect(censusIncompleteNote(summary.clip)).toBe(
      "Census figures need a Census API key and none is set. A workspace owner or admin can add a free one under Integration keys."
    );
  });

  it("keeps the touching tracts when a county that only a corner landed in was not read", async () => {
    routeFetch(NO_CENTER_INSIDE, TOUCHING_FEATURES, null, NEXT_COUNTY_CORNERS);
    const summary = await fetchCensusForCorridor(NARROW_CORRIDOR);

    expect(summary.totalPopulation).toBe(3000);
    expect(summary.clip).toEqual({ status: "touching_tracts", corridorTracts: 2, countyTracts: 3, counties: 1 });
  });

  it("withholds the county fallback when the county lookup failed", async () => {
    // Both tract lookups are down, so the counties come from the corner points
    // alone, and that request got no answer.
    routeFetch(TIGER_DOWN, TIGER_DOWN);
    failCountyLookup();
    const summary = await fetchCensusForCorridor(NARROW_CORRIDOR);

    expect(summary.tracts).toEqual([]);
    expect(summary.totalPopulation).toBe(0);
    expect(summary.clip).toEqual({
      status: "empty",
      corridorTracts: 0,
      countyTracts: 0,
      counties: 0,
      countyLookupFailed: true,
    });
    expect(censusUniverseUnavailableNote(summary, "population")).toBe(
      "The county lookup did not finish for this study area, so census figures are withheld. Try again."
    );
  });

  it("keeps the county fallback when a corner was answered with no county", async () => {
    // Open water is an answer. Only a request that did not come back withholds.
    routeFetch(TIGER_DOWN, TIGER_DOWN, NEXT_COUNTY_ACS_ROWS, "");
    const summary = await fetchCensusForCorridor(NARROW_CORRIDOR);

    expect(summary.clip).toEqual({
      status: "unclipped_county_fallback",
      corridorTracts: 0,
      countyTracts: 3,
      counties: 1,
    });
    expect(summary.totalPopulation).toBe(6000);
  });

  it("keeps only tract rows in the cache, so a county with none is asked again", async () => {
    routeFetch(NO_CENTER_INSIDE, TOUCHING_FEATURES);
    await fetchCensusForCorridor(NARROW_CORRIDOR);

    const [, , options] = fetchJsonWithRetryMock.mock.calls.find(([url]) => String(url).includes("api.census.gov")) as [
      string,
      unknown,
      { emptyBody: unknown; cacheWhen: (payload: unknown) => boolean },
    ];
    expect(options.emptyBody).toEqual([]);
    expect(options.cacheWhen(ACS_ROWS)).toBe(true);
    expect(options.cacheWhen([ACS_ROWS[0]])).toBe(false);
    expect(options.cacheWhen([])).toBe(false);
    expect(options.cacheWhen({ error: "unknown geography" })).toBe(false);
  });

  it("withholds the county fallback when one of its counties was not read", async () => {
    // Two corner points sit in the next county, its read fails, and both
    // lookups fail too. One county's tracts are not the whole county set.
    routeFetch(TIGER_DOWN, TIGER_DOWN, null, NEXT_COUNTY_CORNERS);
    const summary = await fetchCensusForCorridor(NARROW_CORRIDOR);

    expect(summary.tracts).toEqual([]);
    expect(summary.clip).toMatchObject({ status: "empty", counties: 2, countiesNotRead: 1 });
  });

  it("says nothing about unread counties when every county answered", async () => {
    routeFetch(TIGER_DOWN, TIGER_DOWN, NEXT_COUNTY_ACS_ROWS, NEXT_COUNTY_CORNERS);
    const summary = await fetchCensusForCorridor(NARROW_CORRIDOR);

    expect(summary.clip).toEqual({
      status: "unclipped_county_fallback",
      corridorTracts: 0,
      countyTracts: 5,
      counties: 2,
    });
    expect(summary.totalPopulation).toBe(7200);
    expect(censusIncompleteNote(summary.clip)).toBeNull();
  });

  it("does not trust a center point list the service cut short", async () => {
    // Two of the corridor's tracts came back and the service said there were
    // more. Clipping to those two would call part of the corridor the whole.
    routeFetch({ ...TIGER_FEATURES, exceededTransferLimit: true });
    const summary = await fetchCensusForCorridor(TRIANGLE);

    expect(touchingRequests()).toHaveLength(1);
    expect(summary.clip.status).toBe("unclipped_county_fallback");
    expect(summary.totalPopulation).toBe(6000);
  });

  it("does not ask the second question when a center point is inside", async () => {
    routeFetch(TIGER_FEATURES, TOUCHING_FEATURES);
    const summary = await fetchCensusForCorridor(TRIANGLE);

    expect(summary.clip.status).toBe("clipped");
    expect(touchingRequests()).toHaveLength(0);
  });
});

// A study area shaped like a ring: a band 0.01 degrees wide around a center
// that is not part of the study. GeoJSON's own winding: outer ring
// counterclockwise, hole clockwise.
const RING_OUTER = [
  [-121.8, 38.5],
  [-121.7, 38.5],
  [-121.7, 38.6],
  [-121.8, 38.6],
  [-121.8, 38.5],
];
const RING_HOLE = [
  [-121.79, 38.51],
  [-121.79, 38.59],
  [-121.71, 38.59],
  [-121.71, 38.51],
  [-121.79, 38.51],
];
const RING_STUDY_AREA = { type: "Polygon" as const, coordinates: [RING_OUTER, RING_HOLE] };

// Where each block group sits, for the stand-in service below. Tract A is in
// the band. Tract D is wholly inside the excluded center.
const BLOCK_GROUP_POINTS: Array<{ geoid: string; at: [number, number] }> = [
  { geoid: "061130001001", at: [-121.795, 38.55] },
  { geoid: "061130003001", at: [-121.75, 38.55] },
];

function turnsClockwise(ring: number[][]) {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i += 1) sum += (ring[i + 1][0] - ring[i][0]) * (ring[i + 1][1] + ring[i][1]);
  return sum > 0;
}

function ringHolds(ring: number[][], [x, y]: [number, number]) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// Answers the way the real service reads a polygon: clockwise rings are area,
// counterclockwise rings are cut out of it.
function standInIntersects(body: unknown) {
  const { rings } = JSON.parse(new URLSearchParams(String(body)).get("geometry") ?? "{}") as { rings: number[][][] };
  return {
    features: BLOCK_GROUP_POINTS.filter(
      ({ at }) =>
        rings.some((ring) => turnsClockwise(ring) && ringHolds(ring, at)) &&
        !rings.some((ring) => !turnsClockwise(ring) && ringHolds(ring, at))
    ).map(({ geoid }) => ({ attributes: { GEOID: geoid } })),
  };
}

// The only center point in the rectangle is tract D's, inside the excluded center.
const CENTER_IN_THE_HOLE = {
  features: [{ attributes: { GEOID: "061130003001", CENTLAT: "+38.55", CENTLON: "-121.75" } }],
};

function routeRingFetch(tigerResponse: unknown = CENTER_IN_THE_HOLE) {
  routeFetch(tigerResponse);
  const route = fetchJsonWithRetryMock.getMockImplementation() as (url: string, init?: RequestInit) => Promise<unknown>;
  fetchJsonWithRetryMock.mockImplementation((url: string, init?: RequestInit) =>
    url.includes("tigerweb.geo.census.gov") && init?.method === "POST"
      ? Promise.resolve(standInIntersects(init.body))
      : route(url, init)
  );
}

describe("fetchCensusForCorridor, a study area with an excluded center", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("does not count a tract wholly inside the excluded center", async () => {
    routeRingFetch();
    const summary = await fetchCensusForCorridor(RING_STUDY_AREA);

    expect(summary.tracts.map((t) => t.geoid)).toEqual(["06113000100"]);
    expect(summary.totalPopulation).toBe(1000);
    expect(summary.clip).toEqual({ status: "touching_tracts", corridorTracts: 1, countyTracts: 3, counties: 1 });
  });

  it("turns each ring to match its role, whichever way it was drawn", async () => {
    const sent = async (coordinates: number[][][]) => {
      vi.clearAllMocks();
      routeRingFetch();
      await fetchCensusForCorridor({ type: "Polygon", coordinates });
      const [, init] = touchingRequests()[0] as [string, RequestInit];
      return JSON.parse(new URLSearchParams(String(init.body)).get("geometry") ?? "null").rings as number[][][];
    };
    const asEsri = [[...RING_OUTER].reverse(), [...RING_HOLE].reverse()];

    expect(turnsClockwise(asEsri[0])).toBe(true);
    expect(turnsClockwise(asEsri[1])).toBe(false);
    expect(await sent([RING_OUTER, RING_HOLE])).toEqual(asEsri);
    expect(await sent([[...RING_OUTER].reverse(), [...RING_HOLE].reverse()])).toEqual(asEsri);
  });

  it("counts a hole's points against the vertex cap", async () => {
    const south = Array.from({ length: TOUCHING_TRACT_MAX_VERTICES - 3 }, (_, i) => [
      -121.8 + (0.1 * i) / (TOUCHING_TRACT_MAX_VERTICES - 4),
      38.5,
    ]);
    const outer = [...south, [-121.7, 38.6], [-121.8, 38.6], [-121.8, 38.5]];
    expect(outer).toHaveLength(TOUCHING_TRACT_MAX_VERTICES);
    routeRingFetch();
    const summary = await fetchCensusForCorridor({ type: "Polygon", coordinates: [outer, RING_HOLE] });

    expect(touchingRequests()).toHaveLength(0);
    expect(summary.clip.status).toBe("unclipped_county_fallback");
  });

  it("keeps the county fallback for a hole that is not a ring", async () => {
    routeRingFetch({ features: [] });
    const summary = await fetchCensusForCorridor({
      type: "Polygon",
      coordinates: [RING_OUTER, RING_HOLE.slice(0, 3)],
    });

    expect(touchingRequests()).toHaveLength(0);
    expect(summary.clip.status).toBe("unclipped_county_fallback");
  });
});

// County answers for each square, and one block group inside it with its center
// point, as TIGERweb's ACS 2023 layers gave them on 2026-12-28. The ACS rows are
// written here, because api.census.gov answers only with a key. Their tract ids
// are the ones TIGERweb's ACS 2023 tract layer returned.
const RECORDED_PLACES = [
  {
    name: "Hartford, Connecticut, which the ACS files under a planning region",
    square: [-72.673, 41.76, -72.663, 41.77],
    county: "09110",
    blockGroup: { GEOID: "091105021001", CENTLAT: "+41.7651435", CENTLON: "-072.6683037" },
    tract: "09110502100",
  },
  {
    name: "Columbus, Ohio, whose tracts did not change",
    square: [-83.006, 39.952, -82.996, 39.962],
    county: "39049",
    blockGroup: { GEOID: "390490040022", CENTLAT: "+39.9571318", CENTLON: "-083.0008946" },
    tract: "39049004002",
  },
  {
    name: "San Juan, Puerto Rico",
    square: [-66.116, 18.456, -66.106, 18.466],
    county: "72127",
    blockGroup: { GEOID: "721270006002", CENTLAT: "+18.4614649", CENTLON: "-066.1111850" },
    tract: "72127000600",
  },
];

describe("census figures by the ids of the ACS year's own layers", () => {
  it.each(RECORDED_PLACES)("$name", async ({ square: [west, south, east, north], county, blockGroup, tract }) => {
    fetchJsonWithRetryMock.mockImplementation((url: string) => {
      if (url.includes("tigerWMS_ACS2023/MapServer/82/query")) {
        return Promise.resolve({ features: [{ attributes: { GEOID: county } }] });
      }
      if (url.includes("tigerWMS_ACS2023/MapServer/10/query")) return Promise.resolve({ features: [{ attributes: blockGroup }] });
      if (url.includes(`state:${county.slice(0, 2)}%20county:${county.slice(2)}`)) {
        return Promise.resolve([
          ["NAME", "B01003_001E", "state", "county", "tract"],
          ["Tract", "3100", tract.slice(0, 2), tract.slice(2, 5), tract.slice(5)],
        ]);
      }
      // Any other service or county code has nothing for this place.
      return Promise.resolve(null);
    });

    const summary = await fetchCensusForCorridor({
      type: "Polygon",
      coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
    });

    expect(summary.clip).toEqual({ status: "clipped", corridorTracts: 1, countyTracts: 1, counties: 1 });
    expect(summary.tracts.map((row) => row.geoid)).toEqual([tract]);
    expect(summary.totalPopulation).toBe(3100);
    // One county read, and no lookup that still answers with 2020 counties.
    const urls = fetchJsonWithRetryMock.mock.calls.map(([url]) => String(url));
    expect(urls.filter((url) => url.includes("api.census.gov"))).toHaveLength(1);
    expect(urls.some((url) => url.includes("geo.fcc.gov") || url.includes("Census2020"))).toBe(false);
  });

  it("sends the corners and the center to the county layer in one request", async () => {
    routeFetch(TIGER_FEATURES);
    await fetchCensusForCorridor(TRIANGLE);

    const lookups = fetchJsonWithRetryMock.mock.calls.map(([url]) => new URL(String(url))).filter((url) => url.pathname.endsWith(COUNTY_LOOKUP));
    expect(lookups).toHaveLength(1);
    expect(lookups[0].pathname).toContain("/tigerWMS_ACS2023/");
    expect(lookups[0].searchParams.get("geometryType")).toBe("esriGeometryMultipoint");
    expect(JSON.parse(lookups[0].searchParams.get("geometry") ?? "null").points).toEqual([
      [-121.8, 38.53],
      [-121.68, 38.53],
      [-121.8, 38.58],
      [-121.68, 38.58],
      [expect.closeTo(-121.74, 6), expect.closeTo(38.555, 6)],
    ]);
  });

  it("still reads the tracts, and keeps nothing in the cache, when the county layer names no county", async () => {
    // One empty answer from TIGERweb must not leave this rectangle without figures.
    routeFetch(TIGER_FEATURES);
    const route = fetchJsonWithRetryMock.getMockImplementation() as (url: string, init?: RequestInit) => Promise<unknown>;
    fetchJsonWithRetryMock.mockImplementation((url: string, init?: RequestInit) =>
      url.includes(COUNTY_LOOKUP) ? Promise.resolve({ features: [] }) : route(url, init)
    );

    const summary = await fetchCensusForCorridor(TRIANGLE);

    expect(summary.clip).toEqual({ status: "clipped", corridorTracts: 2, countyTracts: 3, counties: 1 });
    expect(summary.totalPopulation).toBe(3000);
    const lookup = fetchJsonWithRetryMock.mock.calls.find(([url]) => String(url).includes(COUNTY_LOOKUP));
    const { cacheWhen } = lookup![2] as { cacheWhen: (answer: unknown) => boolean };
    expect(cacheWhen({ features: [] })).toBe(false);
    expect(cacheWhen({ features: [{ attributes: { GEOID: "06113" } }] })).toBe(true);
  });

  it("reports nothing when no lookup names a county", async () => {
    fetchJsonWithRetryMock.mockImplementation((url: string) =>
      Promise.resolve(url.includes("tigerweb.geo.census.gov") ? { features: [] } : null)
    );

    const summary = await fetchCensusForCorridor(TRIANGLE);

    expect(summary.tracts).toEqual([]);
    expect(summary.clip).toEqual({ status: "empty", corridorTracts: 0, countyTracts: 0, counties: 0 });
    expect(censusIncompleteNote(summary.clip)).toBeNull();
  });

  it("gives the county fallback its figures in Connecticut too", async () => {
    // Both tract lookups are down, so the figures are the planning region's.
    fetchJsonWithRetryMock.mockImplementation((url: string, init?: RequestInit) => {
      if (url.includes(COUNTY_LOOKUP)) return Promise.resolve({ features: [{ attributes: { GEOID: "09110" } }] });
      if (url.includes("tigerweb.geo.census.gov") || init?.method === "POST") return Promise.resolve(TIGER_DOWN);
      return Promise.resolve(
        url.includes("state:09%20county:110")
          ? [["NAME", "B01003_001E", "state", "county", "tract"], ["Tract", "3100", "09", "110", "502100"]]
          : []
      );
    });

    const summary = await fetchCensusForCorridor(TRIANGLE);
    expect(summary.clip).toEqual({ status: "unclipped_county_fallback", corridorTracts: 0, countyTracts: 1, counties: 1 });
    expect(summary.totalPopulation).toBe(3100);
  });
});
