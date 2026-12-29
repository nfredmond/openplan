import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CCRS_EARLIEST_YEAR,
  CCRS_SOURCE_ID,
  ccrsAdapter,
  collisionYearFromDate,
  deriveCcrsSeverity,
  deriveInvolvement,
  fetchCcrsCrashes,
  fetchCcrsResourceIds,
  overlapsCalifornia,
  toCollisionDate,
} from "@/lib/safety/sources/ccrs";
import {
  CRASH_SOURCE_ADAPTERS,
  OBSERVED_CRASH_SOURCE_IDS,
  getCrashSourceById,
  resolveCrashSource,
} from "@/lib/safety/sources/registry";
import {
  FARS_SOURCE_ID,
  FARS_PUBLISHED_CUTOFF,
  coversFarsGeography,
  farsAdapter,
  parseFarsAnnualCsv,
  toFarsCollisionDate,
  toFarsCoordinate,
} from "@/lib/safety/sources/fars";
import { CrashSourceUnavailableError } from "@/lib/safety/sources/types";
import { __clearFetchJsonResponseCacheForTests } from "@/lib/data-sources/http";

const NEVADA_COUNTY_BBOX = { minLon: -121.3, minLat: 39.1, maxLon: -120.0, maxLat: 39.6 };
const DETROIT_BBOX = { minLon: -83.2, minLat: 42.2, maxLon: -83.0, maxLat: 42.4 };

describe("CCRS severity derivation", () => {
  it("treats any fatality as a fatal crash", () => {
    expect(deriveCcrsSeverity(1, 0)).toBe("fatal");
    expect(deriveCcrsSeverity(2, 5)).toBe("fatal");
  });

  it("treats injuries without fatalities as an injury crash", () => {
    expect(deriveCcrsSeverity(0, 1)).toBe("injury");
  });

  it("treats crashes with neither as property-damage-only", () => {
    expect(deriveCcrsSeverity(0, 0)).toBe("pdo");
  });

  it("never returns severe_injury, because CCRS Crashes_* cannot separate KABCO A", () => {
    // Guards the honesty boundary: if a later slice adds the
    // ExtentOfInjuryCode join it must upgrade rows explicitly, not by
    // quietly changing this function.
    const buckets = new Set(
      [
        [0, 0],
        [0, 1],
        [0, 99],
        [1, 0],
        [3, 12],
      ].map(([killed, injured]) => deriveCcrsSeverity(killed, injured))
    );
    expect(buckets.has("severe_injury")).toBe(false);
  });

  it("advertises fatal_injury_only completeness so the UI cannot imply a KSI total", () => {
    expect(ccrsAdapter.severityCompleteness).toBe("fatal_injury_only");
  });
});

describe("CCRS involvement derivation", () => {
  it("detects pedestrian and bicycle involvement from MotorVehicleInvolvedWithDesc", () => {
    expect(deriveInvolvement("PEDESTRIAN")).toEqual({
      pedestrianInvolved: true,
      bicyclistInvolved: false,
    });
    expect(deriveInvolvement("BICYCLE")).toEqual({
      pedestrianInvolved: false,
      bicyclistInvolved: true,
    });
  });

  it("reports neither for vehicle-only and missing descriptors", () => {
    for (const value of ["OTHER MOTOR VEHICLE", "FIXED OBJECT", null, undefined, 7]) {
      expect(deriveInvolvement(value)).toEqual({
        pedestrianInvolved: false,
        bicyclistInvolved: false,
      });
    }
  });
});

describe("CCRS date parsing", () => {
  it("keeps the calendar date from a CCRS timestamp", () => {
    expect(toCollisionDate("2025-01-14T07:50:00")).toBe("2025-01-14");
    expect(collisionYearFromDate("2025-01-14")).toBe(2025);
  });

  it("returns null for unusable values rather than guessing", () => {
    for (const value of ["", "not-a-date", null, undefined, 20250114]) {
      expect(toCollisionDate(value)).toBeNull();
    }
    expect(collisionYearFromDate(null)).toBeNull();
  });
});

describe("California coverage test", () => {
  it("covers a California study area", () => {
    expect(overlapsCalifornia(NEVADA_COUNTY_BBOX)).toBe(true);
  });

  it("uses OVERLAP, not containment, so border study areas keep their CA crashes", () => {
    // The legacy SWITRS reader used containment and silently dropped
    // Truckee/Tahoe-style corridors that cross into Nevada.
    const straddlesCaNv = { minLon: -120.2, minLat: 39.2, maxLon: -119.6, maxLat: 39.5 };
    expect(overlapsCalifornia(straddlesCaNv)).toBe(true);
  });

  it("rejects a clearly out-of-state study area", () => {
    expect(overlapsCalifornia(DETROIT_BBOX)).toBe(false);
  });
});

describe("crash source registry", () => {
  // Nevada County, California (state 06) and Michigan (state 26). A Reno-area
  // bbox in Nevada (state 32) sits inside the CCRS rectangle; that is the case
  // the state rule exists for.
  const RENO_BBOX = { minLon: -120.0, minLat: 39.4, maxLon: -119.6, maxLat: 39.7 };

  it("resolves CCRS for a study area whose place is in California", () => {
    const resolution = resolveCrashSource({ bbox: NEVADA_COUNTY_BBOX, stateFips: ["06"] });
    expect(resolution.kind).toBe("resolved");
    if (resolution.kind === "resolved") {
      expect(resolution.adapter.id).toBe(CCRS_SOURCE_ID);
    }
  });

  it("resolves FARS for a Nevada study area even though its bbox overlaps the CCRS rectangle", () => {
    expect(ccrsAdapter.covers(RENO_BBOX)).toBe(true);
    const resolution = resolveCrashSource({ bbox: RENO_BBOX, stateFips: ["32"] });
    expect(resolution.kind).toBe("resolved");
    if (resolution.kind === "resolved") {
      expect(resolution.adapter.id).toBe(FARS_SOURCE_ID);
      expect(resolution.adapter.severityCompleteness).toBe("fatal_only");
    }
  });

  it("never picks a state source when the study area's state is unknown", () => {
    // A California bbox with no place identity: the rectangle is not evidence
    // of the state, so only the national source may answer.
    for (const stateFips of [undefined, null, [] as string[], ["6"]]) {
      const resolution = resolveCrashSource({ bbox: NEVADA_COUNTY_BBOX, stateFips });
      expect(resolution.kind).toBe("resolved");
      if (resolution.kind === "resolved") expect(resolution.adapter.id).toBe(FARS_SOURCE_ID);
    }
  });

  it("gives a study area spanning two states only a source that reads both", () => {
    const resolution = resolveCrashSource({ bbox: NEVADA_COUNTY_BBOX, stateFips: ["06", "32"] });
    expect(resolution.kind).toBe("resolved");
    if (resolution.kind === "resolved") expect(resolution.adapter.id).toBe(FARS_SOURCE_ID);
  });

  it("reports out_of_coverage for a state no adapter reads, naming what it checked", () => {
    const stCroix = { minLon: -64.9, minLat: 17.67, maxLon: -64.56, maxLat: 17.8 };
    const resolution = resolveCrashSource({ bbox: stCroix, stateFips: ["78"] });
    expect(resolution.kind).toBe("out_of_coverage");
    if (resolution.kind === "out_of_coverage") {
      expect(resolution.checked.map((entry) => entry.id).sort()).toEqual(
        CRASH_SOURCE_ADAPTERS.filter((adapter) => adapter.persistable).map((adapter) => adapter.id).sort()
      );
    }
  });

  it("resolves the national observed source through the ordinary ingest lane", () => {
    const resolution = resolveCrashSource({ bbox: DETROIT_BBOX, stateFips: ["26"] });
    expect(resolution.kind).toBe("resolved");
    if (resolution.kind === "resolved") {
      expect(resolution.adapter.id).toBe(FARS_SOURCE_ID);
      expect(resolution.adapter.persistable).toBe(true);
    }
  });

  it("resolves FARS for the same study area on the read-only lane", () => {
    const resolution = resolveCrashSource({ bbox: DETROIT_BBOX, stateFips: ["26"] }, "read_only");
    expect(resolution.kind).toBe("resolved");
    if (resolution.kind === "resolved") {
      expect(resolution.adapter.id).toBe(FARS_SOURCE_ID);
    }
  });

  it("still reports out_of_coverage outside every registered geography", () => {
    const berlin = { minLon: 13.2, minLat: 52.4, maxLon: 13.6, maxLat: 52.6 };
    expect(resolveCrashSource({ bbox: berlin }, "read_only").kind).toBe("out_of_coverage");
  });

  it("prefers the richer state source over the fatal-only national backstop", () => {
    const resolution = resolveCrashSource({ bbox: NEVADA_COUNTY_BBOX, stateFips: ["06"] }, "read_only");
    expect(resolution.kind).toBe("resolved");
    if (resolution.kind === "resolved") {
      expect(resolution.adapter.id).toBe(CCRS_SOURCE_ID);
    }
  });

  it("stores every registered source, which is why Safety offers a viewer no retrieval", () => {
    // A source that is only read live would be open to a viewer. Registering
    // one means giving a viewer the retrieval button where that source answers.
    expect(CRASH_SOURCE_ADAPTERS.filter((adapter) => !adapter.persistable)).toEqual([]);
  });

  it("only registers observed sources — no estimate tier is reachable", () => {
    for (const adapter of CRASH_SOURCE_ADAPTERS) {
      expect(adapter.id).not.toMatch(/estimate/i);
      expect(adapter.coverageState).not.toBe("out_of_coverage");
    }
  });

  it("derives the persisted-source allowlist from the persistable adapters", () => {
    // The DB allowlist is the narrow one; drift in either direction means an
    // ingest either crashes on a CHECK or silently stores an unvetted source.
    expect([...OBSERVED_CRASH_SOURCE_IDS].sort()).toEqual(
      CRASH_SOURCE_ADAPTERS.filter((adapter) => adapter.persistable)
        .map((adapter) => adapter.id)
        .sort()
    );
    expect(OBSERVED_CRASH_SOURCE_IDS).toContain(FARS_SOURCE_ID);
  });

  it("requires every registered adapter to carry attribution and a license", () => {
    for (const adapter of CRASH_SOURCE_ADAPTERS) {
      expect(adapter.attribution.length).toBeGreaterThan(0);
      expect(adapter.license.length).toBeGreaterThan(0);
    }
  });

  it("looks adapters up by id", () => {
    expect(getCrashSourceById(CCRS_SOURCE_ID)?.id).toBe(CCRS_SOURCE_ID);
    expect(getCrashSourceById("nope")).toBeNull();
  });
});

describe("CCRS fetch", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    __clearFetchJsonResponseCacheForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    globalThis.fetch = originalFetch;
    __clearFetchJsonResponseCacheForTests();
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

  const PACKAGE_BODY = {
    result: {
      resources: [
        { id: "res-2025", name: "Crashes_2025", last_modified: "2026-08-26T02:05:52.118229" },
        { id: "res-2024", name: "Crashes_2024", last_modified: "2026-08-25T02:10:36.031508" },
        { id: "ivp-2025", name: "InjuredWitnessPassengers_2025" },
      ],
    },
  };

  it("resolves per-year resource ids from the live package manifest", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(PACKAGE_BODY)) as unknown as typeof fetch
    );

    const ids = await fetchCcrsResourceIds();
    expect(ids.get(2025)).toBe("res-2025");
    expect(ids.get(2024)).toBe("res-2024");
    // Only Crashes_* resources are crash tables.
    expect(ids.size).toBe(2);
  });

  it("maps CCRS rows into crash records, coercing the TEXT NumberKilled column", async () => {
    const fetchMock = vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes("package_show")) return jsonResponse(PACKAGE_BODY);
      if (url.includes("count(*)")) return jsonResponse({ result: { records: [{ n: "1" }] } });
      return jsonResponse({
        result: {
          records: [
            {
              "Collision Id": 4540442,
              "Crash Date Time": "2025-01-12T16:00:00",
              Latitude: "39.215961",
              Longitude: "-121.061591",
              // TEXT in the DataStore — must not become NaN.
              NumberKilled: "1",
              NumberInjured: 2,
              MotorVehicleInvolvedWithDesc: "PEDESTRIAN",
            },
          ],
        },
      });
    });
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    const result = await fetchCcrsCrashes({ bbox: NEVADA_COUNTY_BBOX, years: [2025] });

    expect(result.records).toHaveLength(1);
    expect(result.records[0]).toMatchObject({
      externalId: "4540442",
      collisionDate: "2025-01-12",
      collisionYear: 2025,
      severity: "fatal",
      killedCount: 1,
      injuredCount: 2,
      pedestrianInvolved: true,
      bicyclistInvolved: false,
      latitude: 39.215961,
      longitude: -121.061591,
    });
    expect(result.yearsCovered).toEqual([2025]);
    expect(result.publishedCutoff).toBeUndefined();
    expect(result.resourceUpdates).toMatchObject({
      basis: "resource_updates",
      sourceUrl: "https://lab.data.ca.gov/dataset/ccrs",
      resources: [{ resourceId: "res-2025", year: 2025, lastModified: "2026-08-26T02:05:52.118229" }],
    });
  });

  it("retains each resource update without inventing a combined coverage cutoff", async () => {
    const fetchMock = vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes("package_show")) return jsonResponse(PACKAGE_BODY);
      if (url.includes("count(*)")) return jsonResponse({ result: { records: [{ n: "0" }] } });
      return jsonResponse({ result: { records: [] } });
    });
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    const result = await fetchCcrsCrashes({ bbox: NEVADA_COUNTY_BBOX, years: [2024, 2025] });
    expect(result.publishedCutoff).toBeUndefined();
    expect(result.resourceUpdates?.resources).toEqual([
      { resourceId: "res-2025", year: 2025, lastModified: "2026-08-26T02:05:52.118229" },
      { resourceId: "res-2024", year: 2024, lastModified: "2026-08-25T02:10:36.031508" },
    ]);
  });

  it("leaves the cutoff unavailable when any requested yearly table lacks source metadata", async () => {
    const fetchMock = vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes("package_show")) {
        return jsonResponse({
          result: {
            resources: [
              { id: "res-2025", name: "Crashes_2025", last_modified: "2026-08-26T02:05:52.118229" },
              { id: "res-2024", name: "Crashes_2024" },
            ],
          },
        });
      }
      if (url.includes("count(*)")) return jsonResponse({ result: { records: [{ n: "0" }] } });
      return jsonResponse({ result: { records: [] } });
    });
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    const result = await fetchCcrsCrashes({ bbox: NEVADA_COUNTY_BBOX, years: [2024, 2025] });
    expect(result.publishedCutoff).toBeUndefined();
    expect(result.resourceUpdates?.resources).toEqual([
      { resourceId: "res-2025", year: 2025, lastModified: "2026-08-26T02:05:52.118229" },
      { resourceId: "res-2024", year: 2024, lastModified: null },
    ]);
  });

  it("drops rows without usable coordinates rather than storing them half-formed", async () => {
    const fetchMock = vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes("package_show")) return jsonResponse(PACKAGE_BODY);
      if (url.includes("count(*)")) return jsonResponse({ result: { records: [{ n: "2" }] } });
      return jsonResponse({
        result: {
          records: [
            {
              "Collision Id": 1,
              "Crash Date Time": "2025-03-01T00:00:00",
              Latitude: null,
              Longitude: null,
              NumberKilled: "0",
              NumberInjured: 0,
            },
            {
              "Collision Id": 2,
              "Crash Date Time": "2025-03-02T00:00:00",
              Latitude: "39.3",
              Longitude: "-121.0",
              NumberKilled: "0",
              NumberInjured: 1,
            },
          ],
        },
      });
    });
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    const result = await fetchCcrsCrashes({ bbox: NEVADA_COUNTY_BBOX, years: [2025] });
    expect(result.records.map((r) => r.externalId)).toEqual(["2"]);
  });

  it("keeps matchedTotal equal to geocodedTotal without a county filter, since an ungeocoded crash cannot be placed in a bbox", async () => {
    const fetchMock = vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes("package_show")) return jsonResponse(PACKAGE_BODY);
      if (url.includes("count(*)")) return jsonResponse({ result: { records: [{ n: "5" }] } });
      return jsonResponse({ result: { records: [] } });
    });
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    const result = await fetchCcrsCrashes({ bbox: NEVADA_COUNTY_BBOX, years: [2025] });
    expect(result.matchedTotal).toBe(5);
    expect(result.geocodedTotal).toBe(5);
  });

  it("reports matchedTotal above geocodedTotal on the lossless county path", async () => {
    // The county filter is what makes the ungeocoded share visible: the
    // coordinate-free count is larger than the mappable count.
    const fetchMock = vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes("package_show")) return jsonResponse(PACKAGE_BODY);
      if (url.includes("count(*)")) {
        const geocoded = url.includes("Latitude");
        return jsonResponse({ result: { records: [{ n: geocoded ? "78" : "100" }] } });
      }
      return jsonResponse({ result: { records: [] } });
    });
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    const result = await fetchCcrsCrashes({
      bbox: NEVADA_COUNTY_BBOX,
      years: [2025],
      countyCode: 29,
    });
    expect(result.geocodedTotal).toBe(78);
    expect(result.matchedTotal).toBe(100);
  });

  it("clamps requested years to those CCRS actually holds", async () => {
    const fetchMock = vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes("package_show")) return jsonResponse(PACKAGE_BODY);
      if (url.includes("count(*)")) return jsonResponse({ result: { records: [{ n: "0" }] } });
      return jsonResponse({ result: { records: [] } });
    });
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    // 1999 predates CCRS entirely; 2023 has no resource in this manifest.
    await fetchCcrsCrashes({ bbox: NEVADA_COUNTY_BBOX, years: [1999, 2023, 2024, 2025] });

    const queried = fetchMock.mock.calls.map((call) => String(call[0]));
    expect(queried.some((u) => u.includes("res-2025"))).toBe(true);
    expect(queried.some((u) => u.includes("res-2024"))).toBe(true);
    expect(queried.some((u) => u.includes("1999"))).toBe(false);
    expect(CCRS_EARLIEST_YEAR).toBe(2016);
  });

  it("marks the result truncated when the caller's cap stops paging", async () => {
    const fetchMock = vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes("package_show")) return jsonResponse(PACKAGE_BODY);
      if (url.includes("count(*)")) return jsonResponse({ result: { records: [{ n: "9999" }] } });
      return jsonResponse({
        result: {
          records: [
            {
              "Collision Id": 11,
              "Crash Date Time": "2025-02-02T00:00:00",
              Latitude: "39.3",
              Longitude: "-121.0",
              NumberKilled: "0",
              NumberInjured: 0,
            },
          ],
        },
      });
    });
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    const result = await fetchCcrsCrashes({
      bbox: NEVADA_COUNTY_BBOX,
      years: [2025],
      maxRecords: 1,
    });
    expect(result.records).toHaveLength(1);
    expect(result.truncated).toBe(true);
  });

  it("throws instead of reporting zero crashes when data.ca.gov cannot be reached", async () => {
    // An outage that summarizes as "0 crashes" reads as a safe corridor. The
    // throw is what lets callers record `source_unavailable` instead.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 403,
        headers: new Headers(),
        json: async () => ({}),
        text: async () => "",
      })) as unknown as typeof fetch
    );

    await expect(fetchCcrsCrashes({ bbox: NEVADA_COUNTY_BBOX, years: [2025] })).rejects.toBeInstanceOf(
      CrashSourceUnavailableError
    );
  });

  it("throws when the package manifest no longer lists any Crashes_<year> resource", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ result: { resources: [{ id: "x", name: "Something_Else" }] } })) as unknown as typeof fetch
    );

    await expect(fetchCcrsCrashes({ bbox: NEVADA_COUNTY_BBOX, years: [2025] })).rejects.toBeInstanceOf(
      CrashSourceUnavailableError
    );
  });

  it("always excludes retracted (IsDeleted) reports", async () => {
    const fetchMock = vi.fn(async (input: unknown) => {
      const url = String(input);
      if (url.includes("package_show")) return jsonResponse(PACKAGE_BODY);
      if (url.includes("count(*)")) return jsonResponse({ result: { records: [{ n: "0" }] } });
      return jsonResponse({ result: { records: [] } });
    });
    vi.stubGlobal("fetch", fetchMock as unknown as typeof fetch);

    await fetchCcrsCrashes({ bbox: NEVADA_COUNTY_BBOX, years: [2025] });

    const dataQueries = fetchMock.mock.calls
      .map((call) => decodeURIComponent(String(call[0])))
      .filter((u) => u.includes("datastore_search_sql"));
    expect(dataQueries.length).toBeGreaterThan(0);
    for (const query of dataQueries) {
      expect(query).toContain(`"IsDeleted" = 'False'`);
    }
  });
});

describe("FARS national adapter", () => {
  it("covers the FARS reporting geography including the non-contiguous states", () => {
    expect(coversFarsGeography(DETROIT_BBOX)).toBe(true);
    // Anchorage and Honolulu. A CONUS-only envelope would drop both.
    expect(coversFarsGeography({ minLon: -150.0, minLat: 61.0, maxLon: -149.7, maxLat: 61.3 })).toBe(true);
    expect(coversFarsGeography({ minLon: -157.9, minLat: 21.2, maxLon: -157.8, maxLat: 21.4 })).toBe(true);
  });

  it("claims Puerto Rico, whose separate file it reads, and no other territory", () => {
    // NHTSA publishes Puerto Rico in its own annual file, which the adapter
    // reads beside the National file. No other territory is in FARS.
    expect(coversFarsGeography({ minLon: -66.2, minLat: 18.3, maxLon: -66.0, maxLat: 18.5 })).toBe(true);
    expect(farsAdapter.servesStateFips).toContain("72");
    expect(farsAdapter.servesStateFips).toHaveLength(52);
    expect(farsAdapter.servesStateFips).toContain("11");
    for (const territory of ["60", "66", "69", "78"]) {
      expect(farsAdapter.servesStateFips).not.toContain(territory);
    }
    // St. Thomas, U.S. Virgin Islands, just east of Culebra.
    expect(coversFarsGeography({ minLon: -65.09, minLat: 18.3, maxLon: -64.83, maxLat: 18.42 })).toBe(false);
  });

  it("does not claim coverage outside the reporting geography", () => {
    // Berlin and Mexico City. Note the deliberate limit of a rectangular
    // envelope: southern Ontario sits inside any box that also contains
    // northern Maine, so a Toronto study area still costs one request and gets
    // an empty US answer attributed to NHTSA. Excluding it would require a real
    // national boundary, which is not what a rejection filter is for.
    expect(coversFarsGeography({ minLon: 13.2, minLat: 52.4, maxLon: 13.6, maxLat: 52.6 })).toBe(false);
    expect(coversFarsGeography({ minLon: -99.2, minLat: 19.3, maxLon: -99.0, maxLat: 19.5 })).toBe(false);
  });

  it("advertises fatal_only completeness and is admitted to the persisted allowlist", () => {
    expect(farsAdapter.severityCompleteness).toBe("fatal_only");
    expect(farsAdapter.coverageState).toBe("fars_fatal_only");
    expect(farsAdapter.persistable).toBe(true);
  });

  it("uses NHTSA's final annual FARS release as the exact publication cutoff", () => {
    expect(FARS_PUBLISHED_CUTOFF.publishedThrough).toBe("2024-12-31");
    expect(FARS_PUBLISHED_CUTOFF.provenance).toMatchObject({
      basis: "source_metadata",
      finalAnnualFile: true,
    });
    expect(FARS_PUBLISHED_CUTOFF.provenance.sourceUrl).toContain("FARS2024%20Release%20Notes.txt");
  });

  it("filters the official annual accident table to the exact requested bbox", () => {
    const csv = [
      "STATE,ST_CASE,PEDS,YEAR,LATITUDE,LONGITUD,FATALS",
      "26,261234,1,2024,42.331,-83.045,2",
      "26,261235,0,2024,43.100,-83.045,1",
      "26,261236,0,2024,77.7777,777.7777,1",
    ].join("\n");
    const parsed = parseFarsAnnualCsv(csv, 2024, DETROIT_BBOX);

    expect(parsed.matchedTotal).toBe(1);
    expect(parsed.records).toHaveLength(1);
    expect(parsed.records[0]?.externalId).toBe("2024-261234");
  });

  it("rejects the FARS unknown-coordinate sentinels rather than plotting the Arctic", () => {
    expect(toFarsCoordinate("42.331", "lat")).toBeCloseTo(42.331);
    expect(toFarsCoordinate(-83.045, "lon")).toBeCloseTo(-83.045);
    for (const sentinel of [77.7777, 88.8888, 99.9999]) {
      expect(toFarsCoordinate(sentinel, "lat")).toBeNull();
    }
    for (const sentinel of [777.7777, 888.8888, 999.9999]) {
      expect(toFarsCoordinate(sentinel, "lon")).toBeNull();
    }
    expect(toFarsCoordinate(0, "lat")).toBeNull();
    expect(toFarsCoordinate("not-a-number", "lon")).toBeNull();
  });

  it("parses both date encodings and refuses to guess otherwise", () => {
    expect(toFarsCollisionDate("2023-06-04T00:00:00")).toBe("2023-06-04");
    expect(toFarsCollisionDate("/Date(1685836800000-0000)/")).toBe("2023-06-04");
    for (const value of ["", "sometime", null, undefined, 20230604]) {
      expect(toFarsCollisionDate(value)).toBeNull();
    }
  });

  it("builds the annual-file collision date from validated year, month, and day columns", () => {
    const parsed = parseFarsAnnualCsv(
      "ST_CASE,YEAR,MONTH,DAY,LATITUDE,LONGITUD,FATALS\n261234,2024,6,4,42.331,-83.045,1",
      2024,
      DETROIT_BBOX
    );
    expect(parsed.records[0]?.collisionDate).toBe("2024-06-04");
  });
});
