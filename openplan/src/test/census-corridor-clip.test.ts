import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchJsonWithRetryMock = vi.fn();

vi.mock("@/lib/data-sources/http", () => ({
  fetchJsonWithRetry: (...args: unknown[]) => fetchJsonWithRetryMock(...args),
}));

import {
  CENSUS_TOUCHING_TRACTS_NOTE,
  TOUCHING_TRACT_MAX_VERTICES,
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
// (center points in the rectangle) gets `tigerResponse`.
function routeFetch(tigerResponse: unknown, touchingResponse: unknown = null) {
  fetchJsonWithRetryMock.mockImplementation((url: string, init?: RequestInit) => {
    if (url.includes("geo.fcc.gov")) return Promise.resolve({ Block: { FIPS: "061130001001000" } });
    if (url.includes("tigerweb.geo.census.gov")) {
      return Promise.resolve(init?.method === "POST" ? touchingResponse : tigerResponse);
    }
    if (url.includes("api.census.gov")) {
      return Promise.resolve(url.includes("county:067") ? NEXT_COUNTY_ACS_ROWS : ACS_ROWS);
    }
    return Promise.resolve(null);
  });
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
    expect(url).toMatch(/tigerWMS_Census2020\/MapServer\/8\/query$/);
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

  it("does not ask the second question when a center point is inside", async () => {
    routeFetch(TIGER_FEATURES, TOUCHING_FEATURES);
    const summary = await fetchCensusForCorridor(TRIANGLE);

    expect(summary.clip.status).toBe("clipped");
    expect(touchingRequests()).toHaveLength(0);
  });
});
