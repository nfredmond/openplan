import { createRequire } from "node:module";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExpressionSpecification } from "mapbox-gl";

const fetchJson = vi.hoisted(() => vi.fn());
vi.mock("@/lib/data-sources/http", () => ({ fetchJsonWithRetry: fetchJson }));
import { withMeasuredFigures } from "@/lib/analysis/run-evidence";
import { censusReportedFigures, fetchAcsForCounties, summarizeCensusTracts } from "@/lib/data-sources/census";
import { screenEquity } from "@/lib/data-sources/equity";
import { buildRepresentativeness } from "@/lib/engagement/representativeness";
import { fetchTractOverlayFeatures } from "@/lib/data-sources/census-geometry";
import { buildThematicOverlayPaintExpression, NO_DATA_FILL_COLOR } from "@/app/(app)/explore/_components/_helpers";
import { buildTractMetricPaintExpression } from "@/app/(app)/explore/_components/explore-tract-layer-state";

const { expression, latest } = createRequire(import.meta.url)("mapbox-gl/dist/style-spec/index.cjs") as typeof import("mapbox-gl/dist/style-spec");
const bbox = { minLon: 0, minLat: 0, maxLon: 1, maxLat: 1 };
const geography = { state: "99", county: "999", tract: "000100" }; // Synthetic adapter identifiers.
const counts: Record<string, string> = {
  B01003_001E: "100", B19013_001E: "0", B03002_001E: "100", B03002_003E: "100",
  B17001_001E: "100", B17001_002E: "0", B25044_001E: "100", B25044_003E: "0", B25044_010E: "0",
  B08301_001E: "100", B08301_010E: "0",
};
function paint(spec: ExpressionSpecification, properties: Record<string, unknown>): unknown {
  const compiled = expression.createExpression(spec, latest.paint_fill["fill-color"]);
  if (compiled.result !== "success") throw new Error(JSON.stringify(compiled.value));
  return compiled.value.evaluate({ zoom: 0 }, { type: "Polygon", properties });
}
const noData = () => paint(["literal", NO_DATA_FILL_COLOR], {});
async function readOverlay(overrides: Record<string, string | undefined> = {}) {
  const record = { ...counts, ...geography, ...overrides };
  const fields = Object.entries(record).filter(([, value]) => value !== undefined);
  fetchJson.mockResolvedValueOnce([fields.map(([key]) => key), fields.map(([, value]) => value)]);
  const [tract] = await fetchAcsForCounties([geography]);
  fetchJson.mockResolvedValueOnce({ features: [{
    type: "Feature", geometry: { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] },
    properties: { GEOID: tract.geoid },
  }] });
  const [feature] = await fetchTractOverlayFeatures(bbox, [tract]);
  return { tract, properties: feature.properties! };
}
beforeEach(() => fetchJson.mockReset());

describe("ACS source availability survives into map paint", () => {
  it("retains measured zero for every numeric overlay and distinguishes zero income from missing income", async () => {
    const { properties } = await readOverlay();
    for (const key of ["pctMinority", "pctBelowPoverty", "zeroVehiclePct", "transitCommutePct", "medianIncome"]) {
      expect(properties[key], key).toBe(0);
      expect(paint(buildThematicOverlayPaintExpression(key), properties), key).not.toEqual(noData());
    }
    for (const metric of ["minority", "poverty", "income"] as const) expect(paint(buildTractMetricPaintExpression(metric), properties)).not.toEqual(noData());
    const missing = await readOverlay({ B19013_001E: "-666666666" });
    expect(missing.properties.medianIncome).toBeNull();
    expect(paint(buildThematicOverlayPaintExpression("medianIncome"), missing.properties)).toEqual(noData());
    expect(paint(buildTractMetricPaintExpression("income"), missing.properties)).toEqual(noData());
  });

  it.each([
    ["pctMinority", "B03002_003E", "B03002_001E"],
    ["pctBelowPoverty", "B17001_002E", "B17001_001E"],
    ["zeroVehiclePct", "B25044_003E", "B25044_001E"],
    ["zeroVehiclePct", "B25044_010E", "B25044_001E"],
    ["transitCommutePct", "B08301_010E", "B08301_001E"],
  ])("withholds %s when %s or %s is unavailable", async (metric, numerator, denominator) => {
    for (const column of [numerator, denominator]) {
      for (const value of ["-666666666", "", undefined]) {
        const { properties } = await readOverlay({ [column]: value });
        expect(properties[metric], `${metric}/${column}/${value}`).toBeNull();
        expect(paint(buildThematicOverlayPaintExpression(metric), properties)).toEqual(noData());
      }
    }
    const zeroUniverse = await readOverlay({ [denominator]: "0" });
    expect(zeroUniverse.properties[metric]).toBeNull();
    expect(paint(buildThematicOverlayPaintExpression(metric), zeroUniverse.properties)).toEqual(noData());
  });

  it("withholds only the unavailable field and keeps legacy raw-count interfaces", async () => {
    const { tract, properties } = await readOverlay({ B17001_002E: "-666666666" });
    expect(tract.popBelowPoverty).toBe(0);
    expect(tract.pctBelowPoverty).toBe(0);
    expect(properties.pctBelowPoverty).toBeNull();
    expect(properties.pctMinority).toBe(0);
    expect(properties.zeroVehiclePct).toBe(0);
    expect(properties.transitCommutePct).toBe(0);
    const { overlayAvailability: _availability, ...legacy } = tract;
    fetchJson.mockResolvedValueOnce({ features: [{ type: "Feature", geometry: { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] }, properties: { GEOID: tract.geoid } }] });
    const [feature] = await fetchTractOverlayFeatures(bbox, [legacy]);
    expect(feature.properties?.pctBelowPoverty).toBe(0);
  });

  // The fixture's median income is 0, so every tract here is below the income line.
  it.each([
    ["B03002_003E", "pctMinority", "raceUniverse"],
    ["B17001_002E", "pctBelowPoverty", "povertyUniverse"],
  ] as const)("reads a withheld %s as unknown, never as a share or a flag", async (column, share, universe) => {
    const { tract, properties } = await readOverlay({ [column]: "-666666666" });
    // No count, so no rate: the tract adds to neither side of the corridor share.
    expect(tract[universe]).toBe(0);
    expect(tract[share]).toBe(0);
    expect(properties[share]).toBeNull();
    // Nothing that was read flags the tract, and the one share that could is missing.
    expect(properties.isDisadvantaged).toBeNull();

    const whole = (await readOverlay({ B03002_003E: "40", B17001_002E: "10" })).tract;
    const summary = summarizeCensusTracts([tract, whole]);
    // The other share still counts both tracts: (0 + 60) of 200 people, (0 + 10) of 200.
    expect(summary).toMatchObject(share === "pctMinority" ? { pctMinority: 60, pctBelowPoverty: 5 } : { pctMinority: 30, pctBelowPoverty: 10 });
    const alone = summarizeCensusTracts([tract]);
    expect(alone.measured).toMatchObject({ race: share !== "pctMinority", poverty: share !== "pctBelowPoverty" });

    const screening = screenEquity(alone);
    expect(screening).toMatchObject({ highMinorityTracts: 0, highPovertyTracts: 0, disadvantagedTracts: 0, proxyDisadvantagedFlag: null });
    const metric = buildRepresentativeness([tract], new Map([[tract.geoid, 3]])).metrics.find(({ key }) => key === (share === "pctMinority" ? "minority" : "belowPoverty"));
    expect(metric).toMatchObject({ baselinePct: null, respondentPct: null });
  });

  it.each([
    ["B08301_010E", "pctTransit"],
    ["B08301_019E", "pctWalk"],
    ["B08301_018E", "pctBike"],
    ["B08301_021E", "pctWfh"],
  ] as const)("requires a count and a universe in the same tract for %s (%s)", async (column, share) => {
    const withheld = (await readOverlay({ [column]: "-666666666" })).tract;
    const noUniverse = (await readOverlay({ B08301_001E: "0", [column]: "20" })).tract;
    const zero = (await readOverlay({ [column]: "0" })).tract;
    const reported = (await readOverlay({ [column]: "20" })).tract;
    const missing = summarizeCensusTracts([withheld, noUniverse]);
    expect(censusReportedFigures(missing)[share]).toBeNull();
    const saved = withMeasuredFigures({ censusMeasuredUniverses: missing.measured, [share]: 0, highTransitDependencyTracts: 0 });
    expect(saved[share]).toBeNull();
    expect(saved.highTransitDependencyTracts).toBe(share === "pctTransit" ? null : 0);
    expect(censusReportedFigures(summarizeCensusTracts([zero]))[share]).toBe(0);
    expect(censusReportedFigures(summarizeCensusTracts([withheld, reported, noUniverse]))[share]).toBe(20);
  });

  it("counts unknown flags separately from known positives and missing score inputs", async () => {
    const missing = (await readOverlay({ B17001_002E: "-666666666" })).tract;
    const flagged = (await readOverlay({ B17001_002E: "-666666666", B08301_010E: "22" })).tract;
    const clear = (await readOverlay()).tract;
    expect(screenEquity(summarizeCensusTracts([missing, flagged, clear]))).toMatchObject({
      disadvantagedTracts: 1, unjudgedTracts: 1, scoreUnjudgedTracts: 2, proxyDisadvantagedFlag: true,
    });
    expect(screenEquity(summarizeCensusTracts([clear]))).toMatchObject({
      disadvantagedTracts: 0, unjudgedTracts: 0, scoreUnjudgedTracts: 0, equityScore: 0,
    });
  });

  it("scores a study area with an empty tract or a missing median as it did before", async () => {
    const read = async (rows: Array<Record<string, string>>) =>
      screenEquity(summarizeCensusTracts(await Promise.all(rows.map(async (row) => (await readOverlay(row)).tract))));
    // Five tracts above the income line and one flagged for poverty and vehicles.
    const ordinary = [
      ...Array.from({ length: 5 }, () => ({ B19013_001E: "90000" })),
      { B19013_001E: "30000", B17001_002E: "40", B25044_003E: "20" },
    ];
    // Water, a park or an airport: every count is a real zero and there is no median.
    const empty = { ...Object.fromEntries(Object.keys(counts).map((key) => [key, "0"])), B19013_001E: "-666666666" };
    const noMedian = { B19013_001E: "-666666666", B25044_001E: "-666666666", B03002_003E: "40" };

    // (1/6 flagged x 0.4) + (1/6 poor x 0.2) + (1/6 without vehicles x 0.2) = 13.
    expect(await read(ordinary)).toMatchObject({ pctDisadvantaged: 16.7, equityScore: 13, unjudgedTracts: 0, scoreUnjudgedTracts: 0 });
    // The same share of seven tracts, 14.3 x 0.8 = 11.
    expect(await read([...ordinary, empty])).toMatchObject({ pctDisadvantaged: 14.3, equityScore: 11, unjudgedTracts: 0, scoreUnjudgedTracts: 0, proxyDisadvantagedFlag: true });
    expect(await read([...ordinary, noMedian])).toMatchObject({ pctDisadvantaged: 14.3, equityScore: 11, unjudgedTracts: 1, scoreUnjudgedTracts: 0 });
    // People below the income line with no commuters carry no transit burden.
    expect(await read([{ B08301_001E: "0" }])).toMatchObject({ pctDisadvantaged: 0, equityScore: 0, unjudgedTracts: 0, scoreUnjudgedTracts: 0 });

    // A count withheld from people who are there still withholds what it could change.
    expect(await read([...ordinary, { B17001_002E: "-666666666" }])).toMatchObject({ pctDisadvantaged: null, unjudgedTracts: 1, scoreUnjudgedTracts: 1 });
    expect(await read([...ordinary, { B19013_001E: "90000", B17001_002E: "-666666666" }])).toMatchObject({ pctDisadvantaged: 14.3, unjudgedTracts: 0, scoreUnjudgedTracts: 1 });
    // The minority share is no line of the score, and cannot flag a tract above the income line.
    expect(await read([...ordinary, { B19013_001E: "90000", B03002_003E: "-666666666" }])).toMatchObject({ pctDisadvantaged: 14.3, scoreUnjudgedTracts: 0 });
  });

  it("keeps a reported zero, and a burden that was read still flags the tract", async () => {
    const zero = await readOverlay();
    expect(zero.properties).toMatchObject({ pctMinority: 0, pctBelowPoverty: 0, isDisadvantaged: 0 });
    expect(screenEquity(summarizeCensusTracts([zero.tract])).proxyDisadvantagedFlag).toBe(false);

    const poor = await readOverlay({ B03002_003E: "-666666666", B17001_002E: "30" });
    expect(poor.properties).toMatchObject({ pctMinority: null, pctBelowPoverty: 30, isDisadvantaged: 1 });
    expect(screenEquity(summarizeCensusTracts([poor.tract]))).toMatchObject({ highPovertyTracts: 1, highMinorityTracts: 0, proxyDisadvantagedFlag: true });
  });

  it.each([
    ["B25044_003E", "pctZeroVehicle"],
    ["B08301_010E", "pctTransit"],
  ] as const)("keeps a tract with a withheld %s out of both sides of the corridor share", async (column, share) => {
    const withheld = (await readOverlay({ [column]: "-666666666" })).tract;
    const read = (await readOverlay({ B25044_003E: "20", B08301_010E: "20" })).tract;
    expect(summarizeCensusTracts([withheld, read])[share]).toBe(20);
  });
});
