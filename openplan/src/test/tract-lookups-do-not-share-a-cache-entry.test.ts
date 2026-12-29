import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchCensusForCorridor } from "@/lib/data-sources/census";
import { fetchTractOverlayFeatures } from "@/lib/data-sources/census-geometry";

/**
 * The corridor clip and the map outlines ask TIGERweb about the same rectangle.
 * They shared one cache entry, so the outlines got the clip's answer, which has
 * no shapes, and the map drew no tracts.
 */
describe("tract lookups for one rectangle", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("draws the tracts after the corridor was clipped", async () => {
    vi.stubEnv("CENSUS_API_KEY", "test-key");
    const square = [[-90.2, 38.6], [-90.1, 38.6], [-90.1, 38.7], [-90.2, 38.7], [-90.2, 38.6]];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const url = String(input);
        const body = url.includes("geo.fcc.gov")
          ? { Block: { FIPS: "295100001001000" } }
          : url.includes("returnGeometry=true")
            ? { type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "Polygon", coordinates: [square] }, properties: { GEOID: "29510000100" } }] }
            : url.includes("tigerweb")
              ? { features: [{ attributes: { GEOID: "295100001001", CENTLAT: "+38.65", CENTLON: "-90.15" } }] }
              : [["NAME", "B01003_001E", "state", "county", "tract"], ["Tract", "900", "29", "510", "000100"]];
        return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
      })
    );

    const census = await fetchCensusForCorridor({ type: "Polygon", coordinates: [square] });
    expect(census.tracts).toHaveLength(1);
    const outlines = await fetchTractOverlayFeatures({ minLon: -90.2, minLat: 38.6, maxLon: -90.1, maxLat: 38.7 }, census.tracts);
    expect(outlines).toHaveLength(1);
    // The fixture reports no income, so the proxy flag is unknown, not "not flagged".
    expect(outlines[0].properties).toMatchObject({ geoid: "29510000100", population: 900, isDisadvantaged: null });
  });
});
