import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ExploreResultsBoard } from "@/app/(app)/explore/_components/explore-results-board";
import type { AnalysisResult } from "@/app/(app)/explore/_components/_types";
import { buildMetricDeltas } from "@/lib/analysis/compare";
import { crashEvidenceState, resolveEstimatedDomains } from "@/lib/analysis/estimated-source";
import { absentFigureLabel, presentRunMetrics, withMeasuredFigures } from "@/lib/analysis/run-evidence";
import { scoreValueForPresentation, scoreWithheldReason } from "@/lib/analysis/score-presentation";
import { serializeMetricsToCsv } from "@/lib/export/download";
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
    lodes: { source: "acs-estimate", note: "LODES bulk ingestion is not yet active; employment values use ACS-based estimation." },
    equityDesignation: { source: "cejst-national", status: "not_determined", determinedTracts: 0, undeterminedTracts: 0, disadvantagedTracts: 0 },
  },
};

const savedSummary = [
  "**Corridor Analysis Summary** (0 census tracts, population: not measured)",
  "",
  `**Demographics:** Not measured. ${NO_KEY} Do not state or imply a population, income, minority share, or poverty share for this corridor.`,
  "**Safety:** Crash data is not available for this study area (timeout). No crash figures were estimated, and the safety score below is therefore not supported by observed crash data.",
  "**Equity (proxy screening):** 0 of 0 tract(s) flagged by an ACS income + burden proxy (<$50k). Method: proxy-census.",
  "**Federal Justice40 / CEJST determination:** Not determined: No CEJST record matched the study-area tracts (0 of 0 had no record). CEJST keys on 2010-vintage census tracts. A proxy screening was computed instead.",
].join("\n");

const savedGeojson = {
  type: "FeatureCollection",
  features: [
    { type: "Feature", geometry: null, properties: { kind: "analysis_corridor", runId: "r", overallScore: 3, equityScore: 0 } },
    { type: "Feature", geometry: null, properties: { kind: "census_tract", geoid: "1", medianIncome: null, pctMinority: 10, isDisadvantaged: 0 } },
    { type: "Feature", geometry: null, properties: { kind: "census_tract", geoid: "2", medianIncome: 90000, pctMinority: 10, isDisadvantaged: 0 } },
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
  totalJobs: 0,
  jobsPerResident: 0,
  totalFatalCrashes: 0,
  crashesPerSquareMile: 0,
  dataQuality: { censusAvailable: true, crashDataAvailable: true, crashDataComplete: true, transitDataAvailable: true, lodesSource: "acs-estimate" },
  sourceSnapshots: {
    ...savedMetrics.sourceSnapshots,
    census: { dataset: "ACS 5-Year", tractCount: 3, clipStatus: "clipped", note: "Clipped." },
    lodes: { source: "acs-estimate", note: "Estimated." },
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
    // The records kept inside one cell hold no zeros either.
    expect(JSON.parse(row.sourceSnapshots).equityDesignation).toMatchObject({ determinedTracts: null, undeterminedTracts: null, disadvantagedTracts: null });
    expect(csv).not.toContain("employment values use ACS-based estimation");
    // What was measured is still there.
    expect(row.totalTransitStops).toBe("12");
  });

  it("exports map data without the scores an older run saved on the corridor", () => {
    renderBoard();
    fireEvent.click(screen.getByRole("button", { name: /geojson/i }));
    const exported = JSON.parse(downloads.downloadText.mock.calls[0][0] as string);
    expect(exported.features[0].properties).toMatchObject({ runId: "r", overallScore: null, equityScore: null });
    expect(exported.metadata.dataSources).toContainEqual(expect.objectContaining({ status: "Unavailable", detail: NO_KEY }));
    // A flag nobody could know is blank in the file, as it is on the map.
    expect(exported.features.slice(1).map((tract: GeoJSON.Feature) => tract.properties?.isDisadvantaged)).toEqual([null, 0]);
    // The saved run itself is untouched.
    expect(savedGeojson.features[0].properties?.overallScore).toBe(3);
  });

  it("shows the saved census reason and the crash outage, with no estimate and no tract count of zero", () => {
    const { container } = renderBoard();
    const text = container.textContent ?? "";
    expect(text).toContain(NO_KEY);
    expect(text).toContain(CRASH_DOWN);
    expect(text).not.toMatch(/provisional|area-based estimate|fallback estimator|\b0 (?:census )?tracts\b/);
    // The employment card says what the source row says.
    expect(text).not.toMatch(/Acs Estimate|employment values use/);
    expect(screen.getAllByText(/no job count was estimated/).length).toBeGreaterThan(1);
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

  it("withholds a cut-off crash read an older run saved without a completeness flag", () => {
    const cut = {
      totalFatalCrashes: 3, crashReportedTotal: 5200, safetyScore: 70, overallScore: 60, equityScore: 40,
      sourceSnapshots: { crashes: { source: "state", label: "State records", truncated: true } },
    };
    expect(crashEvidenceState(cut)).toBe("withheld");
    // The partial count and the two scores that read it go. What the source reported stays.
    expect(presentRunMetrics(cut)).toMatchObject({
      totalFatalCrashes: null, safetyScore: null, overallScore: null, equityScore: 40, crashReportedTotal: 5200,
    });
    expect(absentFigureLabel(cut, "totalFatalCrashes")).toBe("Withheld");
    expect(buildSourceTransparency(cut).find((item) => item.key === "crashes")?.status).toBe("Withheld");
    expect(csvRow(serializeMetricsToCsv(presentRunMetrics(cut)))).toMatchObject({ totalFatalCrashes: "", safetyScore: "" });
    // A score the run itself marked as shown does not outrank the cut-off read.
    const marked = { ...cut, scorePresentation: { safety: { eligible: true, value: 70 }, overall: { eligible: true, value: 60 } } };
    expect(scoreValueForPresentation(marked, "safetyScore")).toBeNull();
    expect(scoreValueForPresentation(marked, "overallScore")).toBeNull();
    expect(scoreValueForPresentation(marked, "equityScore")).toBe(40);

    const whole = { ...cut, sourceSnapshots: { crashes: { ...cut.sourceSnapshots.crashes, truncated: false } } };
    expect(presentRunMetrics(whole)).toMatchObject({ totalFatalCrashes: 3, safetyScore: 70, overallScore: 60 });
  });

  it("never shows a zero crash count from a run that kept no crash record", () => {
    const legacy = { totalFatalCrashes: 0, totalFatalities: 0, totalInjuryCrashes: 4 };
    const presented = presentRunMetrics(legacy);
    expect(presented).toEqual({
      totalFatalCrashes: null, totalFatalities: null, totalInjuryCrashes: 4,
      overallScore: null, accessibilityScore: null, safetyScore: null, equityScore: null,
    });
    expect(absentFigureLabel(legacy, "totalFatalCrashes")).toBe("Not recorded");
    expect(absentFigureLabel(presented, "totalFatalCrashes")).toBe("Not recorded");
    expect(csvRow(serializeMetricsToCsv(presented)).totalFatalCrashes).toBe("");
    // A zero beside a record of a whole read is a count.
    const counted = { ...legacy, sourceSnapshots: { crashes: { source: "state", truncated: false } } };
    expect(presentRunMetrics(counted)).toMatchObject({ totalFatalCrashes: 0, totalFatalities: 0 });
  });

  it("keeps a zero crash count when the run's own flags say a whole read came back", () => {
    // No crash record, but the run recorded that a source answered in full: its
    // source row says Live, so its zero is a count and the two rules agree.
    const flagged = { totalFatalCrashes: 0, totalInjuryCrashes: null, dataQuality: { crashDataAvailable: true, crashDataComplete: true } };
    expect(crashEvidenceState(flagged)).toBe("measured");
    expect(buildSourceTransparency(flagged).find((item) => item.key === "crashes")?.status).toBe("Live");
    expect(withMeasuredFigures(flagged).totalFatalCrashes).toBe(0);
    expect(absentFigureLabel(flagged, "totalInjuryCrashes")).toBe("Not measured");
    // Without the flags nothing says a source answered.
    expect(withMeasuredFigures({ totalFatalCrashes: 0 }).totalFatalCrashes).toBeNull();
    expect(withMeasuredFigures({ totalFatalCrashes: 0, dataQuality: { crashDataAvailable: false } }).totalFatalCrashes).toBeNull();
  });

  it("withholds saved text that states a crash count the run may not show", () => {
    const cut = {
      totalFatalCrashes: 3, totalFatalities: 3, crashReportedTotal: 5200,
      sourceSnapshots: { crashes: { source: "state", label: "State records", truncated: true } },
    };
    const stated = presentRunSummary("The corridor recorded 3 fatal crashes.", cut);
    expect(stated.withheld).toBe(true);
    expect(stated.text).toContain("it states crash counts this run does not support");
    expect(stated.text).not.toContain("3 fatal crashes");
    // The result page drops the AI text with it.
    const page = presentRunResult({ metrics: cut, geojson: savedGeojson, summary: null, aiInterpretation: "Zero pedestrian fatalities were recorded." });
    expect(page.aiInterpretation).toBeUndefined();
    // Today's sentence for a cut-off read gives only how many records matched.
    const matched = "**Safety (2022, State records):** 5,200 crashes matched the study area, but the record extract reached OpenPlan's analysis cap. Severity totals, crash density, and the safety score are withheld because the extract is incomplete.";
    expect(presentRunSummary(matched, cut)).toMatchObject({ withheld: false, text: expect.stringContaining("5,200 crashes matched") });

    // A run with no crash record: its stored zeros print as Not recorded.
    const silent = { totalFatalCrashes: 0, totalFatalities: 0, totalInjuryCrashes: 4 };
    expect(presentRunSummary("Safety: 0 fatal crashes, 0 fatalities.", silent).withheld).toBe(true);
    // Its injury count is still shown, so a sentence giving only that stays.
    expect(presentRunSummary("Safety: 4 injury crashes.", silent).withheld).toBe(false);
    // A missing read described without a count stays too.
    expect(presentRunSummary("This does not show that there were no fatal crashes.", silent).withheld).toBe(false);

    expect(presentRunSummary("Fatal crashes: Not recorded.", silent).withheld).toBe(false);

    // A whole read: the same sentences are what the figures say.
    const whole = { ...cut, sourceSnapshots: { crashes: { source: "state", truncated: false } } };
    expect(presentRunSummary("The corridor recorded 3 fatal crashes, 3 fatalities.", whole)).toEqual({
      withheld: false, text: "The corridor recorded 3 fatal crashes, 3 fatalities.",
    });
  });

  it.each([
    ["transitCommute", "pctTransit", "5% transit", 5],
    ["walkCommute", "pctWalk", "0% walk", 0],
    ["bikeCommute", "pctBike", "Bicycle share: 1.5%", 1.5],
    ["wfhCommute", "pctWfh", "0% remote", 0],
    ["race", "pctMinority", "Minority share: 100%", 100],
    ["poverty", "pctBelowPoverty", "Below poverty: 0%", 0],
    ["vehicleAccess", "pctZeroVehicle", "0% of households have zero vehicles", 0],
    ["income", "medianIncome", "Median household income: $0", 0],
  ] as const)("checks saved summary and interpretation against the individual %s input", (table, key, sentence, value) => {
    const metrics = { ...measuredMetrics, [key]: value, censusMeasuredUniverses: { tracts: true, [table]: false } };
    const page = presentRunResult({ metrics, geojson: savedGeojson, summary: sentence, aiInterpretation: sentence });
    expect(page.summary).toContain("Saved run summary withheld");
    expect(page.aiInterpretation).toBeUndefined();
    expect(presentRunSummary(sentence, { ...measuredMetrics, [key]: value })).toEqual({ withheld: false, text: sentence });
  });

  it("keeps measured shares, screening thresholds and complete counts beside missing figures", () => {
    const metrics = { ...measuredMetrics, pctWalk: 0, pctTransit: null, totalFatalities: 4, pedestrianFatalities: null };
    const sentence = "0% walk, transit not measured. The threshold is transit commute ≥15%. Safety: 4 fatalities.";
    expect(presentRunSummary(sentence, metrics)).toEqual({ withheld: false, text: sentence });
    expect(presentRunSummary("0 pedestrian fatalities.", metrics).withheld).toBe(true);
    expect(presentRunSummary("Fatal crashes: 3.", { sourceSnapshots: { crashes: { source: "state", truncated: true } } }).withheld).toBe(true);
    expect(presentRunSummary("0 of 3 tracts flagged.", { ...metrics, disadvantagedTracts: null }).withheld).toBe(true);
  });

  it("wants the number of unjudged tracts beside a flagged count, in any plain wording", () => {
    const metrics = { ...measuredMetrics, tractCount: 11, disadvantagedTracts: 2, pctDisadvantaged: null, proxyUnjudgedTracts: 1 };
    for (const sentence of [
      "2 of 11 tracts flagged, 1 could not be judged.",
      "2 of 11 tracts were flagged by the proxy. 1 could not be judged.",
      "The screening proxy flagged 2 of 11 tracts, with 1 tract that could not be judged.",
      "2 of 11 tracts were flagged. One of the tracts could not be judged.",
      "2 of 11 tracts were flagged and 1 of 11 tracts could not be judged.",
    ]) {
      expect(presentRunSummary(sentence, metrics), sentence).toEqual({ withheld: false, text: sentence });
    }
    for (const sentence of [
      "2 of 11 tracts were flagged.",
      "2 of 11 tracts were flagged and some could not be judged.",
      "2 of 11 tracts were flagged. 3 could not be judged.",
    ]) {
      expect(presentRunSummary(sentence, metrics).withheld, sentence).toBe(true);
    }
    expect(presentRunSummary("2 of 11 tracts were flagged and 1 of 11 tracts could not be judged.", { ...metrics, proxyUnjudgedTracts: 11 }).withheld).toBe(true);
  });

  it("keeps true sentences about what a fatal-only source leaves out", () => {
    const fatalOnly = {
      ...measuredMetrics, totalFatalCrashes: 2, totalFatalities: 3, totalInjuryCrashes: null, severeInjuryCrashes: null,
      sourceSnapshots: { crashes: { source: "fars-national", severityCompleteness: "fatal_only", truncated: false } },
    };
    for (const sentence of [
      "The area recorded 2 fatal crashes and 3 fatalities. The source carries no injury crash data.",
      "The federal file records no injury crashes, so injury figures are unavailable rather than zero.",
      "There were 2 fatal crashes and no severe injury crash data is available.",
      "Injury crashes: no data.",
    ]) {
      expect(presentRunSummary(sentence, fatalOnly), sentence).toEqual({ withheld: false, text: sentence });
    }
    for (const sentence of [
      "There were no injury crashes.",
      "The corridor recorded no injury crashes.",
      "The source reports 0 injury crashes.",
      "The data reports no injury crashes in this corridor.",
      "The source carries no injury crash data. There were no severe injury crashes.",
    ]) {
      expect(presentRunSummary(sentence, fatalOnly).withheld, sentence).toBe(true);
    }
    // A source that does list injuries leaves nothing out by saying so.
    const allSeverities = { ...fatalOnly, sourceSnapshots: { crashes: { source: "state", severityCompleteness: "kabco_full", truncated: true } } };
    expect(presentRunSummary("The state file records no injury crashes.", allSeverities).withheld).toBe(true);
  });

  it.each([
    "There were no fatal crashes.",
    "Three fatal crashes were recorded.",
    "0% of commuters walked.",
    "0% of workers worked from home.",
    "The proxy flagged 0 of 3 tracts.",
    "0 of 3 tract(s) flagged by an ACS income + burden proxy.",
  ])("withholds an unsupported reading in saved prose: %s", (sentence) => {
    expect(presentRunSummary(sentence, { totalFatalCrashes: null, pctWalk: null, pctWfh: null, disadvantagedTracts: null }).withheld).toBe(true);
  });

  it("keeps the percentage, the scores and the prose of a run with a missing median", () => {
    const metrics = { ...measuredMetrics, disadvantagedTracts: 0, pctDisadvantaged: 0, tractsWithoutReportedMedian: 1, proxyUnjudgedTracts: 1 };
    expect(presentRunMetrics(metrics)).toMatchObject({ pctDisadvantaged: 0, equityScore: 0, overallScore: 60, proxyUnjudgedTracts: 1 });
    expect(presentRunSummary("0 of 3 tracts flagged.", metrics).withheld).toBe(false);
  });

  it("does not call jobs estimated when there was nothing to estimate them from", () => {
    // Runs saved before October 17, 2026 hold 0 jobs, not a blank.
    for (const totalJobs of [null, 0]) {
      const run = { ...savedMetrics, totalJobs };
      expect(resolveEstimatedDomains(run).lodes).toBe(false);
      expect(buildSourceTransparency(run).find((item) => item.key === "lodes")?.status).toBe("Unavailable");
      expect(withMeasuredFigures(run).totalJobs).toBeNull();
    }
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
    expect(fatal?.incomparableReason).toContain("The baseline estimated its crash figures");
    // A run that never said is not said to have counted them.
    const silent = buildMetricDeltas(estimated, { totalFatalCrashes: 2 }).find((delta) => delta.key === "totalFatalCrashes");
    expect(silent?.incomparableReason).toContain("Baseline: no crash source recorded.");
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
    expect(text).not.toMatch(/0 census tracts|0 of 0|A proxy screening was computed instead/);
    expect(text).toContain("CEJST determination: Not determined: no census tracts were read");
    expect(text).toContain("Transit Access: Not measured.");
  });

  it("drops jobs an older run estimated from a population nobody read", () => {
    const line = (jobs: string) => plainRunText(`**Employment:** ~${jobs} jobs per resident). Source: acs-estimate.`);
    expect(line("0 jobs in the corridor area (0")).toMatch(/^Employment: Not measured\./);
    expect(line("410 jobs in the corridor area (0.4")).toContain("~410 jobs");
  });

  it("keeps a designation line about tracts that were read", () => {
    const measured = "Corridor Analysis Summary (10 census tracts, population: 4,000)\nFederal Justice40 / CEJST determination: Not determined: No CEJST record matched the study-area tracts (10 of 10 had no record). A proxy screening was computed instead.";
    expect(plainRunText(measured)).toBe(measured);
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

describe("a run with one missing census read", () => {
  const reason = "Census figures need a Census API key and none is set.";

  it("gives the reason once in its summary, on the first figure it left out", () => {
    const saved = ["**Demographics:**", "**Commute Mode Share:**", "**Vehicle Access:**"].map((figure) => `${figure} Not measured. ${reason}`);
    expect(plainRunText([...saved, "**Transit Access:** Not measured. No source answered."].join("\n"))).toBe(
      `Demographics: Not measured. ${reason}\nCommute Mode Share: Not measured.\nVehicle Access: Not measured.\nTransit Access: Not measured. No source answered.`
    );
  });

  it("names each withheld score once, in runs saved before too", () => {
    const parts = "Accessibility is withheld because required Census inputs are unavailable. Equity is withheld because required demographic inputs are unavailable.";
    const saved = `The composite is withheld because ${parts}`;
    expect(plainRunText(`Overall: ${saved} No low, medium, or high bands have been validated.`)).toBe(
      `Overall: withheld. ${parts} No low, medium, or high bands have been validated.`
    );
    expect(scoreWithheldReason({ scorePresentation: { overall: { value: null, eligible: false, withheldReason: saved } } }, "overallScore")).toBe(parts);
  });
});
