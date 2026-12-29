import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fetchCountyTractGeometry,
  ingestCensusTractsForCounty,
  toMultiPolygonGeoJson,
} from "@/lib/data-sources/census-tract-ingest";
import { __clearFetchJsonResponseCacheForTests } from "@/lib/data-sources/http";

describe("toMultiPolygonGeoJson", () => {
  it("wraps a Polygon so the MultiPolygon-typed column accepts it", () => {
    // The RPC casts to geometry(MultiPolygon,4326) and rejects a bare Polygon,
    // so a county of single-polygon tracts would otherwise fail to ingest.
    const polygon: GeoJSON.Polygon = {
      type: "Polygon",
      coordinates: [[[-83, 39], [-82, 39], [-82, 40], [-83, 40], [-83, 39]]],
    };
    const result = toMultiPolygonGeoJson(polygon);
    expect(result).toEqual({ type: "MultiPolygon", coordinates: [polygon.coordinates] });
  });

  it("passes a MultiPolygon through unchanged", () => {
    const mp: GeoJSON.MultiPolygon = {
      type: "MultiPolygon",
      coordinates: [[[[-83, 39], [-82, 39], [-82, 40], [-83, 39]]]],
    };
    expect(toMultiPolygonGeoJson(mp)).toBe(mp);
  });

  it("returns null for a geometry that is not an area", () => {
    expect(toMultiPolygonGeoJson({ type: "Point", coordinates: [-83, 39] })).toBeNull();
  });
});

function jsonResponse(body: unknown) {
  return {
    ok: true,
    status: 200,
    headers: new Headers({ "content-type": "application/json" }),
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

function tigerFeature(geoid: string) {
  return {
    properties: { GEOID: geoid, NAME: `Tract ${geoid}`, BASENAME: geoid },
    geometry: { type: "Polygon", coordinates: [[[-83, 39], [-82, 39], [-82, 40], [-83, 40], [-83, 39]]] },
  };
}

/** Census ACS returns a header row + data rows keyed by position. */
function acsRows(geoids: Array<{ state: string; county: string; tract: string }>) {
  const header = [
    "NAME",
    "B01003_001E",
    "B19013_001E",
    "B08301_001E",
    "B08301_010E",
    "B08301_019E",
    "B08301_018E",
    "B08301_021E",
    "B25044_001E",
    "B25044_003E",
    "B25044_010E",
    "B03002_001E",
    "B03002_003E",
    "B17001_001E",
    "B17001_002E",
    "state",
    "county",
    "tract",
  ];
  const rows = geoids.map((g) => [
    "Tract",
    "1000", // pop
    "60000", // income
    "500", // commuters
    "10", // transit
    "5", // walk
    "3", // bike
    "2", // wfh
    "400", // households
    "20", // zero-veh owner
    "10", // zero-veh renter
    "1000", // race total
    "700", // white non-hisp
    "900", // poverty total
    "180", // below poverty
    g.state,
    g.county,
    g.tract,
  ]);
  return [header, ...rows];
}

describe("fetchCountyTractGeometry", () => {
  beforeEach(() => __clearFetchJsonResponseCacheForTests());
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    __clearFetchJsonResponseCacheForTests();
  });

  it("queries TIGERweb by the county's own STATE/COUNTY, not a bbox", async () => {
    const fetchMock = vi.fn(async (_url: unknown) =>
      jsonResponse({ features: [tigerFeature("39049001100")], exceededTransferLimit: false })
    );
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    const tracts = await fetchCountyTractGeometry({ stateFips: "39", countyFips: "049" });
    expect(tracts).toHaveLength(1);
    expect(tracts[0].geoid).toBe("39049001100");

    // URLSearchParams encodes spaces as "+"; normalize before asserting.
    const url = decodeURIComponent(String(fetchMock.mock.calls[0]![0])).replace(/\+/g, " ");
    expect(url).toContain("STATE='39' AND COUNTY='049'");
    expect(url).not.toContain("esriGeometryEnvelope");
    // The ACS year's own tract layer, so every tract id is one the ACS lists.
    expect(url).toContain("/TIGERweb/tigerWMS_ACS2023/MapServer/8/query?");
  });

  it("pages until the transfer limit is not exceeded", async () => {
    const page = Array.from({ length: 1000 }, (_, i) => tigerFeature(`39049${String(i).padStart(6, "0")}`));
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ features: page, exceededTransferLimit: true }))
      .mockResolvedValueOnce(jsonResponse({ features: [tigerFeature("39049999999")], exceededTransferLimit: false }));
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    const tracts = await fetchCountyTractGeometry({ stateFips: "39", countyFips: "049" });
    expect(tracts).toHaveLength(1001);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  // TIGERweb's ACS layer answered the app's own request with HTTP 200 and an
  // empty list in 10 of about 70 tries on 2026-12-28, and once repeated rows.
  const fullPage = () => ({
    features: Array.from({ length: 1000 }, (_, i) => tigerFeature(`06037${String(i).padStart(6, "0")}`)),
    exceededTransferLimit: true,
  });
  const empty = { features: [], exceededTransferLimit: false };
  const unavailable = { ok: false, status: 503, headers: new Headers() } as unknown as Response;
  const county = { stateFips: "06", countyFips: "037" };

  it("asks an empty second page again before reading it as the end of the list", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(fullPage()))
      .mockResolvedValueOnce(jsonResponse(empty))
      .mockResolvedValueOnce(jsonResponse({ features: [tigerFeature("06037999999")] }));
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    expect(await fetchCountyTractGeometry(county)).toHaveLength(1001);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it.each([
    ["stays empty", () => jsonResponse(empty), /stopped part way/],
    ["fails", () => unavailable, /did not answer/],
    ["repeats the first page", () => jsonResponse(fullPage()), /stopped part way/],
  ])("refuses a county whose second page %s", async (_name, secondPage, message) => {
    const fetchMock = vi.fn(async (input: unknown) =>
      String(input).includes("resultOffset=0") ? jsonResponse(fullPage()) : secondPage()
    );
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    await expect(fetchCountyTractGeometry(county)).rejects.toThrow(message);
  });

  it("counts a tract once when a page repeats it", async () => {
    const twice = { features: [tigerFeature("39049001100"), tigerFeature("39049001100")] };
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(twice)) as unknown as typeof fetch);

    expect(await fetchCountyTractGeometry({ stateFips: "39", countyFips: "049" })).toHaveLength(1);
  });
});

describe("ingestCensusTractsForCounty", () => {
  beforeEach(() => __clearFetchJsonResponseCacheForTests());
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    __clearFetchJsonResponseCacheForTests();
  });

  function fakeService(
    rpc: ReturnType<typeof vi.fn> = vi.fn(
      async (_name: string, _params: Record<string, unknown>) => ({ error: null })
    )
  ) {
    return { rpc } as unknown as Parameters<typeof ingestCensusTractsForCounty>[0] & { rpc: typeof rpc };
  }

  function stubFetch(tiger: unknown, acs: unknown) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: unknown) => {
        const url = String(input);
        return url.includes("tigerweb") ? jsonResponse(tiger) : jsonResponse(acs);
      }) as unknown as typeof fetch
    );
  }

  it("rejects a malformed county reference without any fetch", async () => {
    const service = fakeService();
    const result = await ingestCensusTractsForCounty(service, { stateFips: "6", countyFips: "57" });
    expect(result.status).toBe("failed");
    expect(result.error).toMatch(/Invalid county/i);
    expect(service.rpc).not.toHaveBeenCalled();
  });

  it("rejects an OVER-LONG county reference, not just a short one", async () => {
    // The existing case above passes codes that are too SHORT, which an
    // unanchored regex still rejects. Mutating `/^\d{2}$/` to `/^\d{2}/` on
    // 2026-08-06 therefore survived the whole suite. Without the end anchor a
    // ref like 06113 / 0570 is accepted and interpolated straight into the
    // TIGERweb `where` clause and the ACS `in=` parameter, which then query a
    // county that does not exist — a load that returns nothing and reads as
    // "this county has no tracts".
    for (const ref of [
      { stateFips: "060", countyFips: "057" },
      { stateFips: "06", countyFips: "0570" },
      { stateFips: "06x", countyFips: "057" },
    ]) {
      const service = fakeService();
      const result = await ingestCensusTractsForCounty(service, ref);
      expect(result.status, JSON.stringify(ref)).toBe("failed");
      expect(result.error, JSON.stringify(ref)).toMatch(/Invalid county/i);
      expect(service.rpc, JSON.stringify(ref)).not.toHaveBeenCalled();
    }
  });

  it("joins geometry to ACS and upserts each tract with raw counts", async () => {
    stubFetch(
      { features: [tigerFeature("39049001100")], exceededTransferLimit: false },
      acsRows([{ state: "39", county: "049", tract: "001100" }])
    );
    const service = fakeService();

    const result = await ingestCensusTractsForCounty(service, { stateFips: "39", countyFips: "049" });

    expect(result.status).toBe("ingested");
    expect(result.tractsUpserted).toBe(1);
    const args = service.rpc.mock.calls[0]![1] as Record<string, unknown>;
    expect(args.p_geoid).toBe("39049001100");
    // Raw counts, not percentages — the table stores counts.
    expect(args.p_pop_white).toBe(700);
    expect(args.p_pop_below_poverty).toBe(180);
    // AND THE UNIVERSE EACH COUNT BELONGS TO. The fixture's poverty universe
    // (900) is deliberately smaller than its population (1,000), which is what
    // ACS reports for a tract with group quarters — so passing `p_pop_total`
    // here by mistake would be visible rather than indistinguishable. A tract
    // written without these has no poverty rate at all: it is dropped from the
    // Title VI comparison rather than divided by the wrong population.
    expect(args.p_poverty_universe).toBe(900);
    expect(args.p_poverty_universe).not.toBe(args.p_pop_total);
    expect(args.p_race_universe).toBe(1000);
    expect((args.p_geometry_geojson as { type: string }).type).toBe("MultiPolygon");
  });

  it("stores no zero-vehicle count when the ACS withheld the owner or renter part", async () => {
    const store = async (owner: string, renter: string) => {
      __clearFetchJsonResponseCacheForTests();
      const acs = acsRows([{ state: "39", county: "049", tract: "001100" }]);
      acs[1]![acs[0]!.indexOf("B25044_003E")] = owner;
      acs[1]![acs[0]!.indexOf("B25044_010E")] = renter;
      stubFetch({ features: [tigerFeature("39049001100")], exceededTransferLimit: false }, acs);
      const service = fakeService();
      await ingestCensusTractsForCounty(service, { stateFips: "39", countyFips: "049" });
      return (service.rpc.mock.calls[0]![1] as Record<string, unknown>).p_households_zero_vehicle;
    };
    // The 30 renter households alone would be stored as 7.5 percent of 400.
    expect(await store("-666666666", "30")).toBeNull();
    expect(await store("-666666666", "-666666666")).toBeNull();
    // A count the ACS did give stays a count, and a reported zero stays zero.
    expect(await store("20", "10")).toBe(30);
    expect(await store("0", "0")).toBe(0);
  });

  it.each([
    ["a Connecticut planning region", "09110502100"],
    ["a Puerto Rico municipio", "72127000600"],
  ])("loads %s by the county code the ACS uses", async (_name, geoid) => {
    // Tract ids as TIGERweb's ACS 2023 tract layer returned them on 2026-12-28.
    const [state, county, tract] = [geoid.slice(0, 2), geoid.slice(2, 5), geoid.slice(5)];
    stubFetch({ features: [tigerFeature(geoid)], exceededTransferLimit: false }, acsRows([{ state, county, tract }]));
    const service = fakeService();

    const result = await ingestCensusTractsForCounty(service, { stateFips: state, countyFips: county });

    expect(result).toMatchObject({ status: "ingested", tractsUpserted: 1, unmatched: 0 });
    expect((service.rpc.mock.calls[0]![1] as Record<string, unknown>).p_geoid).toBe(geoid);
    const urls = vi.mocked(fetch).mock.calls.map(([input]) => decodeURIComponent(String(input)).replace(/\+/g, " "));
    expect(urls.some((url) => url.includes(`STATE='${state}' AND COUNTY='${county}'`))).toBe(true);
    expect(urls.some((url) => url.includes(`in=state:${state} county:${county}`))).toBe(true);
  });

  it("reports no_tracts distinctly from no_demographics", async () => {
    stubFetch({ features: [], exceededTransferLimit: false }, acsRows([]));
    expect((await ingestCensusTractsForCounty(fakeService(), { stateFips: "39", countyFips: "049" })).status).toBe(
      "no_tracts"
    );

    // Clear the shared response cache so the second phase's geometry/ACS are
    // fetched fresh rather than returning the first phase's cached responses.
    __clearFetchJsonResponseCacheForTests();
    stubFetch({ features: [tigerFeature("39049001100")], exceededTransferLimit: false }, [["NAME", "state", "county", "tract"]]);
    expect((await ingestCensusTractsForCounty(fakeService(), { stateFips: "39", countyFips: "049" })).status).toBe(
      "no_demographics"
    );
  });

  it("stores nothing when a tract the ACS lists has no boundary", async () => {
    stubFetch(
      { features: [tigerFeature("39049001100")] },
      acsRows([
        { state: "39", county: "049", tract: "001100" },
        { state: "39", county: "049", tract: "001200" },
      ])
    );
    const service = fakeService();

    const result = await ingestCensusTractsForCounty(service, { stateFips: "39", countyFips: "049" });

    expect(result).toMatchObject({ status: "failed", tractsUpserted: 0, unmatched: 1 });
    expect(result.error).toBe("The Census boundary service returned no boundary for 1 of 2 tracts, so this load stored nothing");
    expect(service.rpc).not.toHaveBeenCalled();
  });

  it("reads the boundaries again on the next load after an empty answer", async () => {
    const ref = { stateFips: "39", countyFips: "049" };
    const acs = acsRows([{ state: "39", county: "049", tract: "001100" }]);
    stubFetch({ features: [] }, acs);
    expect(await ingestCensusTractsForCounty(fakeService(), ref)).toMatchObject({ status: "failed", unmatched: 1 });

    stubFetch({ features: [tigerFeature("39049001100")] }, acs);
    const result = await ingestCensusTractsForCounty(fakeService(), ref);

    expect(result).toMatchObject({ status: "ingested", tractsUpserted: 1 });
    expect(vi.mocked(fetch).mock.calls.filter(([input]) => String(input).includes("tigerweb"))).toHaveLength(1);
  });

  it("counts unmatched tracts instead of writing them half-formed", async () => {
    // Geometry for a tract with no ACS row must not be stored with null demographics.
    stubFetch(
      { features: [tigerFeature("39049001100"), tigerFeature("39049999999")], exceededTransferLimit: false },
      acsRows([{ state: "39", county: "049", tract: "001100" }])
    );
    const service = fakeService();
    const result = await ingestCensusTractsForCounty(service, { stateFips: "39", countyFips: "049" });
    expect(result.tractsUpserted).toBe(1);
    expect(result.unmatched).toBe(1);
    expect(service.rpc).toHaveBeenCalledTimes(1);
  });

  it("surfaces an upsert failure rather than reporting success", async () => {
    stubFetch(
      { features: [tigerFeature("39049001100")], exceededTransferLimit: false },
      acsRows([{ state: "39", county: "049", tract: "001100" }])
    );
    const service = fakeService(vi.fn(async () => ({ error: { message: "geom invalid" } })));
    const result = await ingestCensusTractsForCounty(service, { stateFips: "39", countyFips: "049" });
    expect(result.status).toBe("failed");
    expect(result.error).toMatch(/geom invalid/);
  });
});
