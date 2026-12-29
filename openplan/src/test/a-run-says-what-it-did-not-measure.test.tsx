import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ExploreResultsBoard } from "@/app/(app)/explore/_components/explore-results-board";
import type { AnalysisResult } from "@/app/(app)/explore/_components/_types";
import { buildMetricDeltas } from "@/lib/analysis/compare";
import { crashEvidenceState, resolveEstimatedDomains } from "@/lib/analysis/estimated-source";
import { presentRunMetrics, withMeasuredFigures } from "@/lib/analysis/run-evidence";
import { plainRunText, presentRunResult, presentRunSummary } from "@/lib/analysis/run-summary-presentation";
import { buildSourceTransparency } from "@/lib/analysis/source-transparency";
import { compactModelRunKpiLine } from "@/lib/reports/html";

const downloads = vi.hoisted(() => ({ downloadText: vi.fn() }));
vi.mock("@/lib/export/download", async (original) => {
  const real = await original<typeof import("@/lib/export/download")>();
  return {
    ...real,
    downloadMetricsCsv: (metrics: Record<string, unknown>) => downloads.downloadText(real.serializeMetricsToCsv(metrics)),
    downloadGeojson: (geojson: unknown) => downloads.downloadText(JSON.stringify(geojson)),
  };
});

const NO_KEY =
  "Census figures need a Census API key and none is set. A workspace owner or admin can add a free one under Integration keys.";
const CRASH_DOWN =
  "NHTSA FARS could not be reached (timeout). Crash metrics are not available for this run and were not estimated.";

/** A run saved before the fix: no census key, and a crash source that did not answer. */
const savedMetrics = {
  accessibilityScore: null,
  safetyScore: null,
  equityScore: null,
  overallScore: null,
  rawScores: { accessibilityScore: 5, safetyScore: null, equityScore: 0, overallScore: 3 },
  totalPopulation: null,
  pctTransit: null,
  tractCount: 0,
  censusMeasuredUniverses: { tracts: false, income: false, race: false },
  lowIncomeTracts: 0,
  highPovertyTracts: 0,
  highMinorityTracts: 0,
  disadvantagedTracts: 0,
  pctDisadvantaged: 0,
  proxyDisadvantagedFlag: false,
  totalFatalCrashes: null,
  crashesPerSquareMile: null,
  crashPointCount: 0,
  totalTransitStops: 12,
  stopsPerSquareMile: 4.5,
  totalJobs: null,
  jobsPerResident: null,
  dataQuality: {
    censusAvailable: false,
    crashDataAvailable: false,
    crashDataComplete: false,
    transitDataAvailable: true,
    lodesSource: "acs-estimate",
  },
  sourceSnapshots: {
    census: { dataset: "ACS 5-Year", tractCount: 0, corridorTracts: 0, clipStatus: "empty", note: NO_KEY, retrievalUrl: "https://api.census.gov/x" },
    crashes: { state: "source-unavailable", label: "NHTSA FARS", note: CRASH_DOWN },
    transit: { source: "osm-overpass", observed: true },
    lodes: { source: "acs-estimate" },
  },
};

const savedSummary = [
  "**Corridor Analysis Summary** (0 census tracts, population: not measured)",
  "",
  `**Demographics:** Not measured. ${NO_KEY} Do not state or imply a population, income, minority share, or poverty share for this corridor.`,
  "**Safety:** Crash data is not available for this study area (timeout). No crash figures were estimated, and the safety score below is therefore not supported by observed crash data.",
  "**Equity (proxy screening):** 0 of 0 tract(s) flagged by an ACS income + burden proxy (<$50k). Method: proxy-census.",
].join("\n");

const savedGeojson = {
  type: "FeatureCollection",
  features: [
    { type: "Feature", geometry: null, properties: { kind: "analysis_corridor", runId: "r", overallScore: 3, equityScore: 0 } },
  ],
} as unknown as GeoJSON.FeatureCollection;

/** The same run with every source answering, to show real zeros survive. */
const measuredMetrics = {
  ...savedMetrics,
  overallScore: 60,
  accessibilityScore: 55,
  safetyScore: 70,
  equityScore: 0,
  totalPopulation: 4000,
  tractCount: 3,
  censusMeasuredUniverses: { tracts: true, population: true, income: true, poverty: true, race: true, commuteMode: true, vehicleAccess: true },
  totalFatalCrashes: 0,
  crashesPerSquareMile: 0,
  dataQuality: { censusAvailable: true, crashDataAvailable: true, crashDataComplete: true, transitDataAvailable: true, lodesSource: "acs-estimate" },
  sourceSnapshots: {
    ...savedMetrics.sourceSnapshots,
    census: { dataset: "ACS 5-Year", tractCount: 3, clipStatus: "clipped", note: "Clipped." },
    crashes: { source: "fars-national", state: "fars-national", label: "NHTSA FARS", note: "Observed." },
  },
};

function renderBoard() {
  const presented = presentRunResult({ metrics: savedMetrics, geojson: savedGeojson, summary: savedSummary });
  const analysisResult = { runId: "run-1", title: "Saved run", createdAt: "2026-12-01T00:00:00Z", ...presented } as unknown as AnalysisResult;
  return render(
    <ExploreResultsBoard
      analysisResult={analysisResult}
      comparisonRun={null}
      queryText="q"
      currentMapViewState={{} as never}
      onClearComparison={vi.fn()}
      onError={vi.fn()}
    />
  );
}

function csvRow(csv: string): Record<string, string> {
  const parse = (line: string) => [...line.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)].map((m) => m[1].replace(/^"|"$/g, "").replaceAll('""', '"'));
  const [header, values] = csv.split("\n");
  const cells = parse(values);
  return Object.fromEntries(parse(header).map((key, index) => [key, cells[index]]));
}

describe("a run says what it did not measure", () => {
  beforeEach(() => downloads.downloadText.mockReset());

  it("exports blanks and the reason, never the zeros or the withheld scores", () => {
    renderBoard();
    fireEvent.click(screen.getByRole("button", { name: /export metrics csv/i }));
    const csv = downloads.downloadText.mock.calls[0][0] as string;
    const row = csvRow(csv);
    for (const key of [
      "highMinorityTracts", "highPovertyTracts", "lowIncomeTracts", "disadvantagedTracts", "pctDisadvantaged",
      "tractCount", "crashPointCount", "proxyDisadvantagedFlag", "accessibilityScore", "overallScore",
    ]) {
      expect(row, key).toHaveProperty(key, "");
    }
    expect(csv).not.toContain("rawScores");
    expect(row["source.census"]).toBe(`Unavailable: ${NO_KEY}`);
    expect(row["source.crashes"]).toBe(`Unavailable: ${CRASH_DOWN}`);
    // What was measured is still there.
    expect(row.totalTransitStops).toBe("12");
  });

  it("exports map data without the scores an older run saved on the corridor", () => {
    renderBoard();
    fireEvent.click(screen.getByRole("button", { name: /geojson/i }));
    const exported = JSON.parse(downloads.downloadText.mock.calls[0][0] as string);
    expect(exported.features[0].properties).toMatchObject({ runId: "r", overallScore: null, equityScore: null });
    expect(exported.metadata.dataSources).toContainEqual(expect.objectContaining({ status: "Unavailable", detail: NO_KEY }));
    // The saved run itself is untouched.
    expect(savedGeojson.features[0].properties?.overallScore).toBe(3);
  });

  it("shows the saved census reason and the crash outage, with no estimate and no tract count of zero", () => {
    const { container } = renderBoard();
    const text = container.textContent ?? "";
    expect(text).toContain(NO_KEY);
    expect(text).toContain(CRASH_DOWN);
    expect(text).not.toMatch(/provisional|area-based estimate|fallback estimator|\b0 tracts\b/);
    expect(screen.queryByText("Estimated")).toBeNull();
    // The summary is shown, because nothing in it contradicts the run.
    expect(text).toContain("No crash figures were estimated");
    expect(text).not.toContain("Saved run summary withheld");
  });

  it("keeps a measured zero", () => {
    const presented = presentRunMetrics(measuredMetrics);
    expect(presented).toMatchObject({ equityScore: 0, highMinorityTracts: 0, pctDisadvantaged: 0, totalFatalCrashes: 0, tractCount: 3 });
    expect(presented).not.toHaveProperty("rawScores");
    expect(withMeasuredFigures(measuredMetrics)).toEqual(measuredMetrics);
  });

  it("blanks only the counts whose own census table is missing", () => {
    const presented = withMeasuredFigures({
      ...measuredMetrics,
      censusMeasuredUniverses: { ...measuredMetrics.censusMeasuredUniverses, race: false },
    });
    expect(presented).toMatchObject({ highMinorityTracts: null, disadvantagedTracts: null, highPovertyTracts: 0, lowIncomeTracts: 0 });
  });

  it("tells an outage, a capped list, an old estimate and a silent run apart", () => {
    expect(crashEvidenceState(savedMetrics)).toBe("unavailable");
    expect(resolveEstimatedDomains(savedMetrics).crashes).toBe(false);
    expect(crashEvidenceState({ dataQuality: { crashDataAvailable: true, crashDataComplete: false }, sourceSnapshots: { crashes: { source: "ccrs-ca" } } })).toBe("withheld");
    expect(crashEvidenceState({ sourceSnapshots: { crashes: { source: "fars-estimate" } } })).toBe("estimated");
    expect(crashEvidenceState({ dataQuality: { crashDataAvailable: false } })).toBe("estimated");
    expect(crashEvidenceState({ sourceSnapshots: { crashes: { state: "source-unavailable" } } })).toBe("unavailable");
    expect(crashEvidenceState({})).toBe("not_recorded");
    expect(crashEvidenceState(measuredMetrics)).toBe("measured");
  });

  it("does not call jobs estimated when there was nothing to estimate them from", () => {
    const jobs = buildSourceTransparency(savedMetrics).find((item) => item.key === "lodes");
    expect(jobs?.status).toBe("Unavailable");
    expect(buildSourceTransparency({ ...measuredMetrics, totalJobs: 900 }).find((item) => item.key === "lodes")?.status).toBe("Estimated");
  });

  it("compares only what both runs measured", () => {
    const deltas = Object.fromEntries(buildMetricDeltas(savedMetrics, measuredMetrics).map((delta) => [delta.key, delta]));
    expect(deltas.pctDisadvantaged).toMatchObject({ current: null, currentLabel: "Not measured", delta: null });
    expect(deltas.totalFatalCrashes).toMatchObject({ currentLabel: "Not measured", baselineLabel: "0", delta: null });
    expect(deltas.overallScore).toMatchObject({ currentLabel: "Withheld", baselineLabel: "60" });

    const estimated = { ...measuredMetrics, totalFatalCrashes: 4, sourceSnapshots: { ...measuredMetrics.sourceSnapshots, crashes: { source: "fars-estimate" } } };
    const fatal = buildMetricDeltas(measuredMetrics, estimated).find((delta) => delta.key === "totalFatalCrashes");
    expect(fatal).toMatchObject({ delta: null, incomparable: true });
    expect(fatal?.incomparableReason).toContain("the baseline estimated its crash figures");
  });

  it("does not print a withheld score in a model run's line", () => {
    const line = compactModelRunKpiLine({
      overallScore: 3,
      accessibilityScore: 5,
      scorePresentation: { overall: { eligible: false, value: null }, accessibility: { eligible: true, value: 5 } },
    });
    expect(line).toBe("Overall score Withheld • Accessibility 5/100");
  });
});

describe("a run summary is plain sentences", () => {
  it("drops markdown and the instructions written for the AI", () => {
    const text = plainRunText(`## Corridor analysis\n> \u26a0\ufe0f ${savedSummary}\n**Transit Access:** Not measured. Do not state or imply a transit stop count, density, or access tier for this corridor.`);
    expect(text).not.toMatch(/\*\*|^#|^>|\u26a0|Do not state or imply/m);
    expect(text).toContain(NO_KEY);
    expect(text).toContain("Equity (proxy screening): Not measured.");
    expect(text).not.toContain("0 of 0");
    expect(text).toContain("Transit Access: Not measured.");
  });

  it("leaves ordinary prose as it was", () => {
    const prose = "Safety: 3 fatal crashes. Do not read them as study-area totals.\n\nTract #4 is > 2 miles away.";
    expect(plainRunText(prose)).toBe(prose);
  });

  it("withholds prose that states a census share nobody measured", () => {
    expect(presentRunSummary("Median household income: $0. 0% minority, 0% below poverty.", savedMetrics).withheld).toBe(true);
    expect(presentRunSummary("0% minority, 0% below poverty.", measuredMetrics).withheld).toBe(false);
  });
});
