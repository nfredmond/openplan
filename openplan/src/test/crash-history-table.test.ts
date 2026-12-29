/**
 * The crash history table: every cell against a hand count, words where a
 * count would be a guess, and no file at all from a short read.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildCrashHistoryCsv, crashHistoryRefusal } from "@/lib/safety/crash-history-table";
import { readCrashStudyAreaCoverage } from "@/lib/safety/crash-study-area";
import type { SafetyCrashFeature } from "@/lib/safety/client-types";

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const INGEST_ID = "22222222-2222-4222-8222-222222222222";

const state = vi.hoisted(() => ({
  size: 12,
  scope: [] as [string, unknown][],
  cutoff: "2023-06-30" as string | null,
  retrieved: "2025-04-01T00:00:00Z",
  severity: "kabco_full",
  matched: 12 as number | null,
  reported: 12,
  truncated: false,
  hasIngest: true,
  rows: [] as Array<Record<string, unknown>>,
  pageReads: 0,
}));

vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: () => ({ warn: vi.fn(), error: vi.fn(), info: vi.fn() }),
}));
vi.mock("@/lib/workspaces/membership", () => ({
  checkWorkspaceMembership: async () => ({ ok: true, role: "viewer" }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "member" } } }) },
    from: (table: string) => ({
      select: (_projection: string, options?: { head?: boolean }) => {
        const filters: string[] = [];
        let range: [number, number] | null = null;
        const result = () => {
          if (table === "safety_crash_ingests") {
            const ingest = {
              id: INGEST_ID, project_id: null, status: "ready", source_id: "odot-or", severity_completeness: state.severity,
              min_lon: -101, max_lon: -99, min_lat: 39, max_lat: 41, created_at: state.retrieved,
              crash_count: state.reported, geocoded_count: state.size, stored_count: state.size, truncated: state.truncated, years_requested: [2018, 2019, 2020, 2021, 2022, 2023],
              dimension_coverage: null, involvement_basis: "crash_flags", published_through: state.cutoff, published_through_provenance: null,
            };
            return { data: state.hasIngest && state.scope.some(([key, value]) => key === "workspace_id" && value === WORKSPACE_ID) ? [ingest] : [], error: null };
          }
          if (options?.head) {
            // Only workspace and acquisition: the custody count. More: the filtered count.
            const custody = filters.every((column) => ["workspace_id", "ingest_id"].includes(column));
            if (!custody && state.matched === null) return { count: null, error: { message: "timeout" } };
            return { count: custody ? state.size : state.matched, error: null };
          }
          state.pageReads += 1;
          return { data: range ? state.rows.slice(range[0], range[1] + 1) : [], error: null };
        };
        const filter = (column: string, value: unknown) => { state.scope.push([column, value]); filters.push(column); return chain; };
        const chain = {
          eq: filter, is: filter, gte: filter, lte: filter, in: filter,
          or: () => chain, order: () => chain, limit: () => chain,
          range: (from: number, to: number) => { range = [from, to]; return chain; },
          then: (resolve: (value: ReturnType<typeof result>) => unknown) => Promise.resolve(result()).then(resolve),
        };
        return chain;
      },
    }),
  }),
}));

import { GET } from "@/app/api/safety/crashes/export/route";

type Properties = SafetyCrashFeature["properties"];

/** [year, severity, killed, involved] */
type Fixture = [number | null, Properties["severity"], number | null, string];

/** Twelve collisions over three years: one with no year, one with no severity. */
const FIXTURES: Fixture[] = [
  [2021, "fatal", 2, "p"],
  [2021, "severe_injury", 0, "b"],
  [2021, "injury", 0, ""],
  [2021, "pdo", 0, ""],
  [2022, "severe_injury", 0, "p"],
  [2022, "severe_injury", 0, "m"],
  [2022, "injury", 0, "pb"],
  [2022, "unknown", null, ""],
  [2023, "fatal", 1, "m"],
  [2023, "pdo", 0, ""],
  [2023, "pdo", 0, ""],
  [null, "injury", 0, "b"],
];

const features = FIXTURES.map(([year, severity, killedCount, involved], index): SafetyCrashFeature => ({
  type: "Feature",
  geometry: { type: "Point", coordinates: [-100, 40] },
  properties: {
    kind: "safety_crash", id: `crash-${index}`, externalId: `E-${index}`, sourceId: "odot-or",
    collisionDate: null, collisionYear: year, severity, killedCount, injuredCount: null,
    pedestrianInvolved: involved.includes("p"), bicyclistInvolved: involved.includes("b"), motorcyclistInvolved: involved.includes("m"),
    collisionType: null, lighting: null, weather: null,
  },
}));

type Input = Parameters<typeof buildCrashHistoryCsv>[0];

function input(over: Partial<Input> = {}): Input {
  return {
    features,
    selection: {},
    provenance: {
      lane: "stored", sourceLabel: "State crash file", attribution: null, ingestId: INGEST_ID,
      matchedCount: features.length, studyAreaLabel: "=Elm County", boundingBox: null,
    },
    caveats: [],
    generatedAt: "2026-12-24T20:00:00.000Z",
    sourceId: "odot-or",
    severityCompleteness: "kabco_full",
    studyArea: readCrashStudyAreaCoverage(null),
    yearsRequested: [2021, 2022, 2023],
    involvementBasis: "party_rows",
    reportedCount: features.length,
    geocodedCount: features.length,
    publishedThrough: null,
    publishedThroughProvenance: null,
    ...over,
  };
}

/** The table's rows by first cell. No cell in the table itself holds a comma. */
function table(csv: string): Record<string, string[]> {
  const lines = csv.trimEnd().split("\n");
  const start = lines.findIndex((line) => line.startsWith("Year,"));
  return Object.fromEntries(lines.slice(start).map((line) => {
    const [first, ...rest] = line.split(",");
    return [first, rest];
  }));
}

describe("the table", () => {
  it("matches a hand count in every cell", () => {
    expect(table(buildCrashHistoryCsv(input()))).toEqual({
      Year: [
        "Crashes", "Fatal", "Serious injury", "Injury", "Property damage only", "Not classified: no casualty count reported",
        "People killed", "Involving a pedestrian", "Involving a bicyclist", "Involving a motorcyclist",
      ],
      "2021": ["4", "1", "1", "1", "1", "0", "2", "1", "1", "0"],
      "2022": ["4", "0", "2", "1", "0", "1", "Not reported", "2", "1", "1"],
      "2023": ["3", "1", "0", "0", "2", "0", "1", "0", "0", "1"],
      "Year not reported": ["1", "0", "0", "1", "0", "0", "0", "0", "1", "0"],
      Total: ["12", "2", "3", "3", "3", "1", "Not reported", "3", "3", "2"],
    });
  });

  it.each([
    ["the source's person records were not joined", "ccrs-ca", "Not separated (injured-person records not joined)"],
    ["the source is not named", null, "Not available; severity coverage not recorded"],
  ])("names a missing serious-injury split instead of printing 0 when %s", (_case, sourceId, words) => {
    const rows = table(buildCrashHistoryCsv(input({ sourceId, severityCompleteness: "fatal_injury_only" })));
    for (const year of ["2021", "2022", "2023", "Year not reported", "Total"]) expect(rows[year][2]).toBe(words);
    expect(rows.Total[1]).toBe("2");
  });

  it("does not print 0 injury crashes for a fatal-only source", () => {
    const rows = table(buildCrashHistoryCsv(input({
      features: [features[0]], sourceId: "fars-national", severityCompleteness: "fatal_only",
    })));
    expect(rows.Total.slice(1, 6)).toEqual(["1", ...Array(4).fill("Not in this source")]);
  });

  it("says which cells the filters emptied", () => {
    const rows = table(buildCrashHistoryCsv(input({
      features: features.filter((feature) => feature.properties.severity === "injury" && feature.properties.pedestrianInvolved),
      selection: { severity: ["injury"], involvement: ["pedestrian"], yearFrom: 2021 },
    })));
    const out = "Filtered out";
    expect(rows["2022"]).toEqual(["1", out, out, "1", out, out, out, "1", out, out]);
    expect(rows["Year not reported"]).toEqual(Array(10).fill(out));
  });

  it("reports motorcyclists only from person records", () => {
    const rows = table(buildCrashHistoryCsv(input({ involvementBasis: "crash_flags" })));
    expect(rows.Total[9]).toBe("No person records joined");
    expect(rows.Total[7]).toBe("3");
  });

  it("heads the file with the area, its basis, the filters and the silent years", () => {
    const csv = buildCrashHistoryCsv(input({ yearsRequested: [2020, 2021, 2022, 2023], selection: { yearFrom: 2020 } }));
    expect(csv).toContain("Study area,'=Elm County");
    expect(csv).toContain('Area counted,"Bounding rectangle, not the place boundary"');
    expect(csv).toContain("Filter,Collision year: 2020 onward");
    expect(csv).toContain("Years with no matching crashes,2020.");
    expect(csv).not.toContain("An empty people-killed");
  });

  it("says crashes without coordinates are left out of its totals", () => {
    expect(buildCrashHistoryCsv(input({ reportedCount: 1034 }))).toContain(
      'Not in this table,"1,022 of the 1,034 reported crashes in this retrieval have no coordinates and are not counted in this table."'
    );
    expect(buildCrashHistoryCsv(input({ reportedCount: 13 }))).toContain("1 of the 13 reported crashes in this retrieval has no coordinates and is not");
    expect(buildCrashHistoryCsv(input())).not.toContain("coordinates");
  });

  it("says how far the source's data runs", () => {
    expect(buildCrashHistoryCsv(input({ publishedThrough: "2023-06-30" }))).toContain(
      "Published data,The source states that its published data runs through 2023-06-30."
    );
    expect(buildCrashHistoryCsv(input())).toContain("The source supplied no exact publication cutoff");
  });

  it("writes a year range with no dash a spreadsheet can garble", () => {
    const csv = buildCrashHistoryCsv(input({ selection: { yearFrom: 2021, yearTo: 2023 } }));
    expect(csv).toContain("Filter,Collision year: 2021 to 2023");
    expect(csv).not.toMatch(/[^\x00-\x7f]/);
  });
});

describe("the refusal", () => {
  const whole = { truncated: false, matchedCount: 12, readCount: 12, unusableCount: 0, limit: 20 };
  it("passes a whole read, with or without a limit", () => {
    expect(crashHistoryRefusal(whole)).toBeNull();
    expect(crashHistoryRefusal({ ...whole, limit: null })).toBeNull();
    expect(crashHistoryRefusal({ ...whole, limit: 12 })).toBeNull();
  });
  it.each([
    [{ truncated: true }, /record cap/],
    [{ matchedCount: null }, /could not be counted/],
    [{ matchedCount: 0, readCount: 0 }, /No crashes match/],
    [{ matchedCount: 21, readCount: null }, /21 crashes match and this table can count 20/],
    [{ readCount: 11 }, /Only 11 of 12 .* Try again/],
    [{ readCount: 11, unusableCount: 1 }, /1 of 12 matching crashes cannot be used, so there is no table\. Retrieve the crashes again\.$/],
  ])("withholds the table for %o", (over, reason) => {
    expect(crashHistoryRefusal({ ...whole, ...over })).toMatch(reason);
  });
});

describe("the route", () => {
  const get = () => GET(new NextRequest(
    `http://localhost/api/safety/crashes/export?workspaceId=${WORKSPACE_ID}&ingestId=${INGEST_ID}&minLon=-101&minLat=39&maxLon=-99&maxLat=41&format=history`
  ));

  beforeEach(() => {
    state.scope = [];
    state.severity = "kabco_full";
    state.cutoff = "2023-06-30";
    state.retrieved = "2025-04-01T00:00:00Z";
    state.size = 12;
    state.matched = 12;
    state.reported = 12;
    state.truncated = false;
    state.hasIngest = true;
    state.pageReads = 0;
    state.rows = features.map(({ properties }) => ({
      id: properties.id, external_id: properties.externalId, source_id: properties.sourceId, collision_date: null,
      collision_year: properties.collisionYear, severity: properties.severity, killed_count: properties.killedCount, injured_count: null,
      pedestrian_involved: properties.pedestrianInvolved, bicyclist_involved: properties.bicyclistInvolved, motorcyclist_involved: false,
      longitude: -100, latitude: 40,
    }));
  });

  const periods = (changes: Record<string, string> = {}) => GET(new NextRequest(
    "http://localhost/api/safety/crashes/export?" + new URLSearchParams({
      workspaceId: WORKSPACE_ID, ingestId: INGEST_ID, minLon: "-101", minLat: "39", maxLon: "-99", maxLat: "41",
      format: "periods", beforeStart: "2018-01-01", beforeEnd: "2019-12-31", afterStart: "2021-01-01",
      afterEnd: "2022-12-31", involvement: "pedestrian", severity: "fatal", ...changes,
    })
  ));

  function completePeriods() {
    state.rows = Array.from({ length: 1003 }, (_, i) => ({
      ...state.rows[0], id: String(i), collision_year: [2018, 2019, 2020, 2021, 2022][i % 5],
      pedestrian_involved: i === 0 || i === 1 || i === 3 || i === 1002,
      severity: i === 1 ? "injury" : "fatal",
    }));
    state.matched = state.size = state.reported = state.rows.length;
  }

  it("lets a viewer compare two windows on the same full read and download the same counts", async () => {
    completePeriods();
    state.rows[1001].pedestrian_involved = true;
    const response = await periods();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({ before: 2, after: 1, difference: -1, annual: false });
    expect(body.csv).toContain("2020-01-01 to 2020-12-31");
    expect(body.csv).toContain("Before,2018-01-01 to 2019-12-31,2");
    expect(body.csv).toContain("After,2021-01-01 to 2022-12-31,1");
    expect(body.csv).toContain("Who was involved: Pedestrian");
    expect(body.csv).toContain("Severity: Fatal");
    expect(body.csv).toContain("Counts alone cannot show");
    expect(state.scope).toContainEqual(["ingest_id", [INGEST_ID]]);
    expect(state.pageReads).toBeGreaterThan(1);
    expect(await (await periods({ involvement: "bicyclist" })).json()).toMatchObject({ before: 0, after: 0, difference: 0 });
  });

  it("refuses overlap, a different workspace or extent, a short page and an uncounted read", async () => {
    completePeriods();
    expect((await periods({ beforeEnd: "2021-01-01" })).status).toBe(400);
    expect((await periods({ workspaceId: "33333333-3333-4333-8333-333333333333" })).status).toBe(409);
    expect((await periods({ minLon: "-100" })).status).toBe(409);
    state.rows.pop();
    expect((await periods()).status).toBe(409);
    state.matched = null;
    expect((await periods()).status).toBe(409);
  });

  it("does not combine repeated rows, mixed sources or a truncated read", async () => {
    completePeriods();
    state.rows[1002].id = state.rows[0].id;
    expect((await periods()).status).toBe(409);
    completePeriods();
    state.rows[1002].source_id = "another";
    expect((await periods()).status).toBe(409);
    completePeriods();
    state.truncated = true;
    expect((await periods()).status).toBe(409);
  });

  it("includes the end dates, excludes construction and refuses an unequal partial period", async () => {
    completePeriods();
    state.rows.forEach(row => { row.collision_date = row.collision_year + "-01-31"; });
    const dates = { beforeEnd: "2018-01-31", afterEnd: "2021-01-31" };
    expect(await (await periods(dates)).json()).toMatchObject({
      before: 1, after: 1, difference: 0, omitted: "2018-02-01 to 2020-12-31",
    });
    expect(await (await periods({ ...dates, afterEnd: "2021-01-30" })).json()).toMatchObject({
      before: 1, after: 0, difference: null, annual: false,
    });
  });

  it("withholds gaps, partial years, unsupported severity and fatal-only differences", async () => {
    completePeriods();
    const annual = await (await periods({ beforeEnd: "2018-12-31" })).json();
    expect(annual).toMatchObject({ before: 1, after: 1, difference: -0.5, annual: true });
    expect(annual.csv).toContain("per year");
    expect(annual).toMatchObject({ beforeRate: 1, afterRate: 0.5 });
    state.cutoff = null;
    expect(await (await periods({ beforeEnd: "2018-12-31" })).json()).toMatchObject({ difference: null });
    state.cutoff = "2023-06-30";
    expect(await (await periods({ afterEnd: "2022-10-01" })).json()).toMatchObject({ difference: null });
    expect(await (await periods({ afterEnd: "2023-12-31" })).json()).toMatchObject({ difference: null, after: null });
    state.severity = "fatal_only";
    expect(await (await periods()).json()).toMatchObject({ difference: null, before: 1, after: 1 });
    state.severity = "fatal_injury_only";
    expect(await (await periods({ severity: "severe_injury" })).json()).toMatchObject({ difference: null, before: null });
    state.severity = "kabco_full";
    state.rows.forEach(row => { if (row.collision_year === 2019) row.collision_year = 2018; });
    expect(await (await periods()).json()).toMatchObject({ difference: null, before: null, after: 1 });
  });

  it("withholds a recent drop the source may not have finished publishing", async () => {
    completePeriods();
    state.rows[1001].pedestrian_involved = true;
    state.cutoff = null;
    state.retrieved = "2023-01-01T09:00:00Z";
    const recent = await (await periods()).json();
    expect(recent).toMatchObject({ before: 2, after: 1, difference: null, reason: expect.stringMatching(/less than six months/) });
    expect(recent.csv).toMatch(/Difference,After minus before,Withheld,.*recent months may be incomplete/);
    state.retrieved = "2023-07-04T00:00:00Z";
    const older = await (await periods()).json();
    expect(older).toMatchObject({ difference: -1, reason: null, cutoffNote: expect.stringMatching(/recent months may be incomplete/) });
    expect(older.csv).toMatch(/Difference,After minus before,-1,.*recent months may be incomplete/);
    state.cutoff = "2022-12-31";
    state.retrieved = "2023-01-01T09:00:00Z";
    expect(await (await periods()).json()).toMatchObject({ difference: -1, cutoffNote: null });
  });

  it("prints the same short yearly rates on screen and in the file, under the shared file header", async () => {
    completePeriods();
    const body = await (await periods({ beforeEnd: "2020-12-31" })).json();
    expect(body).toMatchObject({ before: 2, after: 1, beforeRate: 0.67, afterRate: 0.5, difference: -0.17, annual: true });
    expect(body.csv).toContain("Before per year,0.67\nAfter per year,0.5\nDifference per year,After minus before,-0.17");
    expect(body.csv).toMatch(/^OpenPlan crash export,.*\nGenerated,20/);
    expect(body.csv).toContain("Caveat,");
    expect(body.csv).toContain("Years checked");
    expect(body.csv).not.toMatch(/Collisions in this file|Collision year:|empty people-killed/);
  });

  it("returns the table as a named CSV", async () => {
    const response = await get();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/csv");
    expect(response.headers.get("content-disposition")).toMatch(/openplan-crash-history-\d{4}-\d{2}-\d{2}\.csv/);
    const rows = table(await response.text());
    expect(rows.Total.slice(0, 6)).toEqual(["12", "2", "3", "3", "3", "1"]);
    expect(rows.Total[9]).toBe("No person records joined");
  });

  it("does not claim the crashes without coordinates, and says how far the data runs", async () => {
    const whole = await (await get()).text();
    expect(whole).not.toMatch(/counted in the totals|coordinates/);
    expect(whole).toContain("runs through 2023-06-30.");
    state.reported = 15;
    const short = await (await get()).text();
    expect(short).not.toContain("counted in the totals");
    expect(short).toContain("3 of the 15 reported crashes in this retrieval have no coordinates and are not counted in this table.");
    expect(table(short).Total[0]).toBe("12");
  });

  async function expectRefusal(reason: RegExp) {
    const response = await get();
    expect(response.status).toBe(409);
    expect(response.headers.get("content-disposition")).toBeNull();
    const body = await response.json();
    expect(Object.keys(body)).toEqual(["error"]);
    expect(body.error).toMatch(reason);
  }

  it("refuses above the read ceiling without reading a page", async () => {
    state.matched = 20_001;
    await expectRefusal(/20,001 crashes match and this table can count 20,000/);
    expect(state.pageReads).toBe(0);
  });

  it("refuses when rows are missing, unusable or uncounted", async () => {
    const row = state.rows.pop()!;
    await expectRefusal(/Only 11 of 12/);
    state.rows.push({ ...row, severity: "not a band" });
    await expectRefusal(/1 of 12 matching crashes cannot be used/);
    state.matched = null;
    await expectRefusal(/could not be counted/);
  });

  it("refuses a cut-off or missing retrieval", async () => {
    state.truncated = true;
    await expectRefusal(/record cap/);
    state.hasIngest = false;
    await expectRefusal(/No crashes have been retrieved/);
  });
});
