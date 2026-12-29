import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchJson = vi.hoisted(() => vi.fn());
vi.mock("@/lib/data-sources/http", () => ({ fetchJsonWithRetry: fetchJson }));

import { accessibilityLeftOutNote } from "@/lib/analysis/census-score-inputs";
import { presentRunSummary } from "@/lib/analysis/run-summary-presentation";
import { classifyWalkBikeAccess } from "@/lib/accessibility/isochrone";
import { combinedCommuteShares, commonCommuteTracts, fetchAcsForCounties, summarizeCensusTracts } from "@/lib/data-sources/census";
import { computeCorridorScores } from "@/lib/data-sources/scoring";
import { deriveReferenceBenchmarksFromCensus } from "@/lib/models/sketch-abm/benchmark-fit";

const WITHHELD = "-666666666";
const ALL = ["pctTransit", "pctWalk", "pctBike", "pctWfh"] as const;

/** Tracts as the ACS adapter reads them: [commuters, transit, walk, bike, remote]. */
async function readTracts(rows: Array<Array<number | string>>) {
  const columns = ["B08301_001E", "B08301_010E", "B08301_019E", "B08301_018E", "B08301_021E", "B25044_001E", "B25044_003E", "B25044_010E", "state", "county", "tract"];
  fetchJson.mockResolvedValueOnce([columns, ...rows.map((row, index) => [...row.map(String), "1000", "20", "41", "99", "999", `00010${index}`])]);
  return fetchAcsForCounties([{ state: "99", county: "999" }]);
}

function accessibility(tracts: Awaited<ReturnType<typeof readTracts>>) {
  return computeCorridorScores(
    summarizeCensusTracts(tracts),
    { jobsPerResident: 0.31, source: "lodes-wac" } as never,
    { observed: true, stopsPerSqMile: 4, frequentServiceShare: null, measuresFrequency: false } as never,
    { observed: false } as never,
    { equityScore: 0, source: "proxy-census" } as never
  ).accessibilityScore;
}

beforeEach(() => fetchJson.mockReset());

describe("commute shares that are added together come from the same tracts", () => {
  // Each mode is 60% of the only tract that reported it. Together they read 120%.
  const walkersOnly = [100, WITHHELD, 60, 0, 0];
  const ridersOnly = [100, 60, WITHHELD, 0, 0];
  const complete = [200, 6, 10, 2, 20];

  it("keeps each share on its own tracts and adds none across them", async () => {
    const tracts = await readTracts([walkersOnly, ridersOnly]);
    expect(summarizeCensusTracts(tracts)).toMatchObject({ pctTransit: 60, pctWalk: 60, pctBike: 0, pctWfh: 0 });
    expect(combinedCommuteShares(tracts, ["pctTransit", "pctWalk", "pctBike"])).toEqual({ shares: null, tractsLeftOut: 2 });
    expect(combinedCommuteShares(tracts, ["pctWalk", "pctBike"])).toEqual({ shares: { pctWalk: 60, pctBike: 0 }, tractsLeftOut: 1 });
  });

  it("scores accessibility on the tract that reported every share, as if it were alone", async () => {
    const mixed = await readTracts([walkersOnly, ridersOnly, complete]);
    const alone = await readTracts([complete]);
    expect(accessibility(mixed)).toBe(accessibility(alone));
    expect(combinedCommuteShares(mixed, ALL)).toEqual({
      shares: { pctTransit: 3, pctWalk: 5, pctBike: 1, pctWfh: 10 },
      tractsLeftOut: 2,
    });
  });

  it("leaves out a tract with a withheld commuter total, but not one where nobody commutes", async () => {
    const tracts = await readTracts([complete, [WITHHELD, 5, 5, 0, 0], [0, 0, 0, 0, 0]]);
    expect(combinedCommuteShares(tracts, ALL)).toMatchObject({ shares: { pctTransit: 3 }, tractsLeftOut: 1 });
    expect(combinedCommuteShares(tracts.slice(2), ALL)).toEqual({ shares: null, tractsLeftOut: 0 });
  });
});

describe("the note on how many tracts a score leaves out", () => {
  it("is not taken for a withheld score in an area of 100 tracts", () => {
    for (const [accessibilityTractsLeftOut, tractCount] of [[3, 100], [100, 100], [1, 1003]]) {
      const metrics = { accessibilityScore: null, accessibilityTractsLeftOut, tractCount };
      const note = accessibilityLeftOutNote(metrics);
      expect(presentRunSummary(`Accessibility: Withheld.\n${note}`, metrics)).toEqual({ withheld: false, text: `Accessibility: Withheld.\n${note}` });
    }
    // A summary that does print the withheld score is still withheld.
    expect(presentRunSummary("Accessibility score: 39 of 100.", { accessibilityScore: null }).withheld).toBe(true);
  });

  it("counts one tract as one", () => {
    expect(accessibilityLeftOutNote({ accessibilityTractsLeftOut: 1, tractCount: 1 })).toBe(
      "1 of 1 census tract has a withheld commute count and is left out of the accessibility score."
    );
    expect(accessibilityLeftOutNote({ accessibilityTractsLeftOut: 0, tractCount: 12 })).toBe("");
  });
});

describe("an area with no withheld count", () => {
  // Counts chosen so rounding shows: 696 of 9,570 walk or bike, 7.3%, but the shares on the page add to 7.2%.
  const AREA = [
    [1873, 44, 100, 14, 211],
    [2214, 9, 58, 4, 305],
    [957, 88, 143, 31, 102],
    [1420, 17, 76, 22, 166],
    [0, 0, 0, 0, 0],
    [3106, 152, 201, 47, 398],
  ];

  it("gives every combined figure exactly as it was before", async () => {
    const tracts = await readTracts(AREA);
    const census = summarizeCensusTracts(tracts);
    expect(census).toMatchObject({ pctTransit: 3.2, pctWalk: 6, pctBike: 1.2, pctWfh: 12.4, pctZeroVehicle: 6.1 });
    expect(accessibility(tracts)).toBe(40);
    expect(combinedCommuteShares(tracts, ALL)).toEqual({
      shares: { pctTransit: census.pctTransit, pctWalk: census.pctWalk, pctBike: census.pctBike, pctWfh: census.pctWfh },
      tractsLeftOut: 0,
    });
    // 578 of the 8,388 who travel walk: 6.9%. The rounded shares above would give 6.8%.
    expect(deriveReferenceBenchmarksFromCensus(commonCommuteTracts(tracts, ALL).group, 22)?.mode_split_pct).toEqual({
      auto: 88, transit: 3.7, walk: 6.9, bike: 1.4, shared: 0,
    });
    const rating = (shares: { pctWalk: number; pctBike: number }) =>
      classifyWalkBikeAccess({ ...shares, pctZeroVehicle: census.pctZeroVehicle, transitStopsPerSqMile: 4 });
    const today = rating({ pctWalk: census.pctWalk, pctBike: census.pctBike });
    expect(today.rationale).toContain("walk+bike mode share 7.2%");
    expect(rating(combinedCommuteShares(tracts, ["pctWalk", "pctBike"]).shares!)).toEqual(today);
  });
});
