import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildCrashSourceSnapshot,
  describeCrashSafety,
  fetchCrashesForStudyArea,
  recentCrashYears,
} from "@/lib/data-sources/crashes";
import { resolveEstimatedDomains } from "@/lib/analysis/estimated-source";
import { buildSourceTransparency } from "@/lib/analysis/source-transparency";
import { __clearFetchJsonResponseCacheForTests } from "@/lib/data-sources/http";
import { deriveCcrsSeverity } from "@/lib/safety/sources/ccrs";
import { farsArchiveResponse } from "@/test/support/fars-archive";

const NEVADA_COUNTY_BBOX = { minLon: -121.3, minLat: 39.1, maxLon: -120.0, maxLat: 39.6 };
const DETROIT_BBOX = { minLon: -83.2, minLat: 42.2, maxLon: -83.0, maxLat: 42.4 };
const BERLIN_BBOX = { minLon: 13.2, minLat: 52.4, maxLon: 13.6, maxLat: 52.6 };
// State FIPS a confirmed place would supply. Berlin has none.
const CALIFORNIA = ["06"];
const MICHIGAN = ["26"];

const NOW = new Date("2026-07-23T00:00:00Z");

function jsonResponse(body: unknown) {
  return {
    ok: true,
    status: 200,
    headers: new Headers({ "content-type": "application/json" }),
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

function errorResponse(status: number) {
  return {
    ok: false,
    status,
    headers: new Headers(),
    json: async () => ({}),
    text: async () => "",
  } as unknown as Response;
}

const CCRS_PACKAGE_BODY = {
  result: {
    resources: [
      { id: "res-2025", name: "Crashes_2025" },
      { id: "res-2024", name: "Crashes_2024" },
    ],
  },
};

describe("recentCrashYears", () => {
  it("derives a rolling window instead of pinning a vintage", () => {
    // The retired implementation hardcoded 2022/2021/2020, which quietly became
    // "no crashes found" as the calendar moved on.
    expect(recentCrashYears(new Date("2026-07-23T00:00:00Z"))).toEqual([2025, 2024, 2023, 2022]);
    expect(recentCrashYears(new Date("2031-01-01T00:00:00Z"))).toEqual([2030, 2029, 2028, 2027]);
  });
});

describe("fetchCrashesForStudyArea — the single crash lane", () => {
  beforeEach(() => {
    __clearFetchJsonResponseCacheForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    __clearFetchJsonResponseCacheForTests();
  });

  it("reports out-of-coverage without contacting anything or inventing a figure", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    const result = await fetchCrashesForStudyArea({ bbox: BERLIN_BBOX, stateFips: null }, { now: NOW });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.observed).toBe(false);
    expect(result.source).toBe("out-of-coverage");
    expect(result.checkedSources).toEqual(expect.arrayContaining(["ccrs-ca", "fars-national"]));
    expect(result.points).toEqual([]);
    // The retired fars-estimate tier produced fatalities from bbox area alone.
    expect(result.totalFatalities).toBe(0);
    expect(result.severeInjuryCrashes).toBeNull();
    expect(result.totalInjuryCrashes).toBeNull();
  });

  it("summarizes observed CCRS records for a California study area", async () => {
    const fetchMock = vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes("package_show")) return jsonResponse(CCRS_PACKAGE_BODY);
      if (url.includes("count(*)")) return jsonResponse({ result: { records: [{ n: "3" }] } });
      if (url.includes("res-2025")) {
        return jsonResponse({
          result: {
            records: [
              {
                "Collision Id": 1,
                "Crash Date Time": "2025-04-01T08:00:00",
                Latitude: "39.2",
                Longitude: "-121.0",
                NumberKilled: "1",
                NumberInjured: 0,
                MotorVehicleInvolvedWithDesc: "PEDESTRIAN",
              },
              {
                "Collision Id": 2,
                "Crash Date Time": "2025-04-02T08:00:00",
                Latitude: "39.25",
                Longitude: "-121.05",
                NumberKilled: "0",
                NumberInjured: 2,
                MotorVehicleInvolvedWithDesc: "BICYCLE",
              },
              {
                "Collision Id": 3,
                "Crash Date Time": "2025-04-03T08:00:00",
                Latitude: "39.26",
                Longitude: "-121.06",
                NumberKilled: "0",
                NumberInjured: 0,
              },
            ],
          },
        });
      }
      return jsonResponse({ result: { records: [] } });
    });
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    const result = await fetchCrashesForStudyArea({ bbox: NEVADA_COUNTY_BBOX, stateFips: CALIFORNIA }, { now: NOW });

    expect(result.observed).toBe(true);
    expect(result.source).toBe("ccrs-ca");
    expect(result.publishedCutoff).toBeUndefined();
    expect(result.sourceSnapshot.sourceResourceUpdates).toMatchObject({
      basis: "resource_updates",
      resources: [
        { resourceId: "res-2025", year: 2025, lastModified: null },
        { resourceId: "res-2024", year: 2024, lastModified: null },
      ],
    });
    expect(result.narrativeLine).toContain("not a crash-coverage cutoff");
    expect(result.totalFatalCrashes).toBe(1);
    expect(result.totalFatalities).toBe(1);
    expect(result.pedestrianFatalities).toBe(1);
    expect(result.totalInjuryCrashes).toBe(1);
    // CCRS Crashes_* cannot separate KABCO A, so this must be "unknown", not 0.
    expect(result.severeInjuryCrashes).toBeNull();
    expect(result.crashDensityBasis).toBe("injury_and_fatal");
    // The property-damage-only crash is counted but not plotted.
    expect(result.points.map((point) => point.properties.severityBucket)).toEqual([
      "fatal",
      "injury",
    ]);
    expect(result.points[0]?.properties.source).toBe("ccrs-ca");
  });

  it("reports an unreachable source as unavailable rather than as zero crashes", async () => {
    // The distinction this test protects: a 403/500 from data.ca.gov used to be
    // indistinguishable from "this corridor had no crashes", which reads as a
    // safe corridor and inflates the safety score.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => errorResponse(403)) as unknown as typeof fetch
    );

    const result = await fetchCrashesForStudyArea({ bbox: NEVADA_COUNTY_BBOX, stateFips: CALIFORNIA }, { now: NOW });

    expect(result.observed).toBe(false);
    expect(result.source).toBe("source-unavailable");
    expect(result.unavailableReason).toBeTruthy();
    expect(result.totalFatalCrashes).toBe(0);
    expect(result.crashesPerSquareMile).toBe(0);
  });

  it("falls through to FARS for a US study area outside any state adapter", async () => {
    const fetchMock = vi.fn(async (input: unknown) => {
      const url = String(input);
      if (!url.includes("FARS2024NationalCSV.zip")) return farsArchiveResponse([]);
      return farsArchiveResponse([
        { ST_CASE: 261234, YEAR: 2024, LATITUDE: 42.331, LONGITUD: -83.045, FATALS: 2, PEDS: 1 },
        // Unknown-coordinate sentinels must never be plotted.
        { ST_CASE: 261235, YEAR: 2024, LATITUDE: 77.7777, LONGITUD: 777.7777, FATALS: 1 },
      ]);
    });
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    const result = await fetchCrashesForStudyArea({ bbox: DETROIT_BBOX, stateFips: MICHIGAN }, { now: NOW });

    expect(result.observed).toBe(true);
    expect(result.source).toBe("fars-national");
    expect(result.sourceSnapshot.publishedThrough).toBe("2024-12-31");
    expect(result.narrativeLine).toContain("Source publication cutoff: 2024-12-31");
    expect(result.totalFatalCrashes).toBe(1);
    expect(result.totalFatalities).toBe(2);
    expect(result.pedestrianFatalities).toBe(1);
    // Fatal-only census: injury counts are unavailable, not zero.
    expect(result.totalInjuryCrashes).toBeNull();
    expect(result.crashDensityBasis).toBe("fatal_only");
    expect(result.reportedTotal).toBe(1);
    expect(result.mappedTotal).toBe(1);
    expect(result.points).toHaveLength(1);
    expect(result.points[0]?.properties.severityBucket).toBe("fatal");
    const farsUrls = fetchMock.mock.calls.map((call) => String(call[0]));
    expect(farsUrls).toHaveLength(3);
    expect(farsUrls.some((url) => url.includes("FARS2025NationalCSV.zip"))).toBe(false);
  });

  it("reports FARS unavailable when every requested year fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => errorResponse(403)) as unknown as typeof fetch
    );

    const result = await fetchCrashesForStudyArea({ bbox: DETROIT_BBOX, stateFips: MICHIGAN }, { now: NOW });

    expect(result.observed).toBe(false);
    expect(result.source).toBe("source-unavailable");
    expect(result.sourceLabel).toContain("FARS");
  });
});

describe("crash disclosure reaches the existing Explore seam", () => {
  const unobserved = {
    observed: false as const,
    source: "out-of-coverage" as const,
    sourceLabel: "No covering crash source",
    attribution: null,
    severityCompleteness: null,
    totalFatalCrashes: 0,
    totalFatalities: 0,
    pedestrianFatalities: 0,
    bicyclistFatalities: 0,
    severeInjuryCrashes: null,
    totalInjuryCrashes: null,
    yearsQueried: [],
    crashesPerSquareMile: 0,
    crashDensityBasis: "none" as const,
    unclassifiedCrashes: 0,
    unclassifiedPossiblyFatal: 0,
    reportedTotal: 0,
    mappedTotal: 0,
    truncated: false,
    points: [],
    checkedSources: ["ccrs-ca", "fars-national"],
    unavailableReason: null,
  };

  it("omits the snapshot source when nothing was observed, so nothing renders 'Live' or 'Estimated'", () => {
    const snapshot = buildCrashSourceSnapshot(unobserved, "2026-07-23T00:00:00.000Z");

    // A source token here would read as measured, which is how a run with no
    // crash data ends up advertised as live crash coverage.
    expect(snapshot.source).toBeUndefined();
    expect(snapshot.state).toBe("out-of-coverage");
    expect(String(snapshot.note)).toContain("No crash source covers this study area");
    expect(String(snapshot.note)).toContain("were not estimated");

    const metrics = {
      sourceSnapshots: { crashes: snapshot },
      dataQuality: { censusAvailable: true, crashDataAvailable: false },
    };

    expect(resolveEstimatedDomains(metrics).crashes).toBe(false);
    const crashItem = buildSourceTransparency(metrics).find((item) => item.key === "crashes");
    expect(crashItem).toMatchObject({ status: "Unavailable", detail: snapshot.note });
  });

  it("carries the adapter id and its severity limits when a source did answer", () => {
    const snapshot = buildCrashSourceSnapshot(
      {
        ...unobserved,
        observed: true,
        source: "fars-national",
        sourceLabel: "NHTSA Fatality Analysis Reporting System (FARS)",
        severityCompleteness: "fatal_only",
        crashDensityBasis: "fatal_only",
        reportedTotal: 9,
        mappedTotal: 7,
        yearsQueried: [2023],
      },
      "2026-07-23T00:00:00.000Z"
    );

    expect(snapshot.source).toBe("fars-national");
    expect(String(snapshot.note)).toContain("Fatal crashes only");
    // Ungeocoded crashes stay visible instead of quietly shrinking the total.
    expect(String(snapshot.note)).toContain("9 crashes matched, 7 carried coordinates");

    const metrics = {
      sourceSnapshots: { crashes: snapshot },
      dataQuality: { censusAvailable: true, crashDataAvailable: true },
    };
    expect(resolveEstimatedDomains(metrics).crashes).toBe(false);
  });

  it("narrates an unobserved study area without stating a crash count", () => {
    const line = describeCrashSafety(unobserved);
    expect(line).toContain("not available");
    expect(line).not.toMatch(/\b0 fatal crashes\b/);
  });

  it("withholds partial severity totals when the record extract reached its cap", () => {
    const capped = {
      ...unobserved,
      observed: true as const,
      source: "ccrs-ca",
      sourceLabel: "California Crash Reporting System (CCRS)",
      severityCompleteness: "fatal_injury_only" as const,
      yearsQueried: [2022, 2023, 2024, 2025],
      totalFatalCrashes: 71,
      totalFatalities: 77,
      totalInjuryCrashes: 1603,
      unclassifiedCrashes: 122,
      reportedTotal: 5432,
      mappedTotal: 5432,
      truncated: true,
    };

    const line = describeCrashSafety(capped);
    const snapshot = buildCrashSourceSnapshot(capped, "2026-09-04T21:22:40.507Z");

    expect(line).toContain("5,432 crashes matched");
    expect(line).toContain("safety score are withheld");
    expect(line).not.toContain("1,603");
    expect(line).not.toContain("71 fatal");
    expect(String(snapshot.note)).toContain("partial extract are incomplete");
    expect(String(snapshot.note)).not.toContain("122 of the mapped crashes");
  });
});

/**
 * TWO NUMBERS A SAFETY FINDING RESTS ON.
 *
 * The 2026-08-06 foundation audit ran six mutations against `crashes.ts` and
 * two survived the whole suite: the fatal-crash floor could be removed, and
 * crash density could stop being annualised. The second is the one that
 * reaches a grant application — a four-year crash total presented as an annual
 * rate is a 4x overstatement on a number planners cite to argue for funding.
 */
describe("crash density is annualised, and the year count is the divisor", () => {
  /**
   * `crashesPerSquareMile` divides by `annualBasis`, the number of years the
   * source actually answered for. Mutating that to 1 reports the whole
   * multi-year total as one year's rate, and nothing in the suite noticed.
   */
  function ccrsFetchForYears(years: number[], recordsPerYear: number) {
    return vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes("package_show")) return jsonResponse(CCRS_PACKAGE_BODY);
      if (url.includes("count(*)")) {
        return jsonResponse({ result: { records: [{ n: String(recordsPerYear) }] } });
      }
      const year = years.find((candidate) => url.includes(`res-${candidate}`));
      if (year) {
        return jsonResponse({
          result: {
            records: Array.from({ length: recordsPerYear }, (_, index) => ({
              "Collision Id": year * 100 + index,
              "Crash Date Time": `${year}-04-0${index + 1}T08:00:00`,
              Latitude: "39.2",
              Longitude: "-121.0",
              NumberKilled: "0",
              NumberInjured: 1,
            })),
          },
        });
      }
      return jsonResponse({ result: { records: [] } });
    });
  }

  it("divides the multi-year total by the years queried, not by one", async () => {
    // A SMALL study area on purpose: over a whole county the rate rounds to 0.0
    // at one decimal and the assertion below could not tell the two divisors
    // apart. ~9.2 sq mi with 20 crashes a year gives 2.2/sq mi/year annualised
    // and 8.7 un-annualised — a difference no rounding can hide.
    const SMALL_CA_BBOX = { minLon: -121.05, minLat: 39.2, maxLon: -121.0, maxLat: 39.25 };
    const years = [2025, 2024];
    vi.stubGlobal("fetch", ccrsFetchForYears(years, 20) as unknown as typeof fetch);

    const result = await fetchCrashesForStudyArea({ bbox: SMALL_CA_BBOX, stateFips: CALIFORNIA }, { now: NOW });

    expect(result.observed).toBe(true);
    // CCRS_PACKAGE_BODY publishes two annual resources, so two years answer.
    expect(result.yearsQueried.length).toBe(2);
    expect(result.totalInjuryCrashes).toBe(40);

    // 40 crashes / 2 years / 9.22 sq mi = 2.2. Un-annualised it would be 4.3,
    // and the audit's mutation (annualBasis -> 1) produces exactly that.
    expect(result.crashesPerSquareMile).toBeCloseTo(2.2, 1);
    expect(result.crashesPerSquareMile).toBeLessThan(3);
  });

  it("counts a year with no crashes in the study area as a year", async () => {
    // Found live on 2026-10-11: a downtown study area had mapped crashes in
    // 2022, 2023 and 2025 and none in 2024, and the run divided by 3 years
    // instead of 4. The divisor was the years that RETURNED a crash. Here 2024
    // answers with no rows: 20 crashes over 2 years is 1.1/sq mi/year, and the
    // old divisor reports 2.2.
    const SMALL_CA_BBOX = { minLon: -121.05, minLat: 39.2, maxLon: -121.0, maxLat: 39.25 };
    vi.stubGlobal("fetch", ccrsFetchForYears([2025], 20) as unknown as typeof fetch);

    const result = await fetchCrashesForStudyArea({ bbox: SMALL_CA_BBOX, stateFips: CALIFORNIA }, { now: NOW });

    expect(result.observed).toBe(true);
    expect(result.totalInjuryCrashes).toBe(20);
    expect(result.yearsQueried).toEqual([2024, 2025]);
    expect(result.crashesPerSquareMile).toBeCloseTo(1.1, 1);
  });

});

describe("a fatal crash killed at least one person", () => {
  /**
   * `totalFatalities += Math.max(1, record.killedCount)` is a FLOOR, and the
   * audit removed it with the suite green. It is unreachable with the adapters
   * that ship today — CCRS only calls a crash fatal when killedCount > 0, and
   * the FARS parser floors killedCount at 1 at the source — so no test driving
   * a real adapter can kill that mutation.
   *
   * What is asserted instead is the PROPERTY that makes it unreachable, so a
   * future adapter that breaks it fails here and the floor's behaviour gets
   * decided deliberately rather than quietly becoming live and untested. This
   * is the same shape as the CEJST crosswalk guard in equity-designation.
   */
  it("CCRS calls a crash fatal only when it recorded a death", () => {
    expect(deriveCcrsSeverity(1, 0)).toBe("fatal");
    expect(deriveCcrsSeverity(2, 5)).toBe("fatal");
    expect(deriveCcrsSeverity(0, 3)).not.toBe("fatal");
    expect(deriveCcrsSeverity(0, 0)).not.toBe("fatal");
  });

  it("counts one death per fatal crash when the source reports a killed count", async () => {
    const fetchMock = vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes("package_show")) return jsonResponse(CCRS_PACKAGE_BODY);
      if (url.includes("count(*)")) return jsonResponse({ result: { records: [{ n: "1" }] } });
      if (url.includes("res-2025")) {
        return jsonResponse({
          result: {
            records: [
              {
                "Collision Id": 9,
                "Crash Date Time": "2025-04-01T08:00:00",
                Latitude: "39.2",
                Longitude: "-121.0",
                NumberKilled: "3",
                NumberInjured: 0,
              },
            ],
          },
        });
      }
      return jsonResponse({ result: { records: [] } });
    });
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    const result = await fetchCrashesForStudyArea({ bbox: NEVADA_COUNTY_BBOX, stateFips: CALIFORNIA }, { now: NOW });
    // Three deaths in ONE crash: fatalities and fatal crashes are different
    // counts and must not collapse into each other.
    expect(result.totalFatalCrashes).toBe(1);
    expect(result.totalFatalities).toBe(3);
  });
});
