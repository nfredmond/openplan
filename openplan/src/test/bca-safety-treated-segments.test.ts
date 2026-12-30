import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BCA_SAFETY_REPORT_PROJECTION,
  BCA_SEGMENT_CRASH_PROJECTION,
  loadBcaSafetyPlanOffers,
  type BcaSafetySupabaseLike,
} from "@/lib/safety/bca-evidence-loader";
import { SAFETY_CRASH_EVIDENCE_INGEST_PROJECTION } from "@/lib/safety/crash-evidence";
import { HIGH_INJURY_NETWORK_PIECE_METERS } from "@/lib/safety/high-injury-network";
import { roadCell } from "@/lib/safety/road-cell-grid";
import { SAFETY_COUNTERMEASURES } from "@/lib/safety/countermeasures";
import { addBcaSafetyStream, reviewBcaSafetySources } from "@/lib/bca/workbench/safety-evidence";
import {
  BCA_SEGMENT_NEW_EDITION_REASON,
  BCA_SEGMENT_NO_ROADS_REASON,
  BCA_SEGMENT_WAITING_REASON,
  BCA_UNRESOLVED_SEGMENT_REASON,
  summarizeBcaTreatedSegments,
  type BcaCountedSegment,
  type BcaSafetyPlanOffer,
  type BcaSegmentCrash,
  type BcaTreatedSegment,
} from "@/lib/safety/bca-evidence";
import { newBcaDocument } from "@/lib/bca/workbench/document";
import { calculateBcaDocument } from "@/lib/bca/workbench/engine";
import { loadRoadView } from "@/lib/safety/road-cells";
import { ANSWERS_THAT_ARE_NOT_WHOLE, censusRoadService, roadCellTable } from "./helpers/road-cells";

const WS = "11111111-1111-4111-8111-111111111111";
const PROJECT = "22222222-2222-4222-8222-222222222222";
const REPORT = "33333333-3333-4333-8333-333333333333";
const INGEST = "44444444-4444-4444-8444-444444444444";
const ROW_CAP = 1000;

// Two short parallel roads about 220 m apart, beyond the 50 m snap distance.
const piece = (id: string, name: string, latitude: number) => ({ id, name, meters: 429, line: [[-120.5, latitude], [-120.495, latitude]] });
const segmentA = "road:aaaaaaaaaaaaaaaa:0";
const segmentB = "road:bbbbbbbbbbbbbbbb:0";
/** The looked-up cells these crashes fall in. The far cell has no road. */
const roadCells = [[39.5, piece(segmentA, "Treated Road", 39.5), piece(segmentB, "Other Road", 39.502)], [39.6]].map(([latitude, ...roads]) => ({
  project_id: PROJECT, source_id: "us-census-tiger-line-cache", source_vintage: "2026-01-01",
  cell: roadCell({ longitude: -120.4975, latitude: latitude as number })!, roads, confirmed_count: roads.length,
}));

type Crash = { id: string; longitude: number; latitude: number; severity: string; collision_year: number | null; killed_count: number | null };
let n = 0;
const crash = (lat: number, severity: string, year: number, killed: number | null = severity === "fatal" ? 1 : 0): Crash =>
  ({ id: `c-${String(n++).padStart(6, "0")}`, longitude: -120.4975, latitude: lat, severity, collision_year: year, killed_count: killed });

/** A CCRS-style acquisition: serious injuries separated. */
function ccrsCrashes(): Crash[] {
  return [
    crash(39.5, "fatal", 2021, 1), crash(39.5, "fatal", 2021, 2), crash(39.5, "severe_injury", 2021),
    crash(39.5, "severe_injury", 2022), crash(39.5, "severe_injury", 2022), crash(39.5, "severe_injury", 2022),
    crash(39.5, "fatal", 2023, 1),
    // On the treated road but outside the plan's severities or years.
    crash(39.5, "injury", 2022), crash(39.5, "pdo", 2022), crash(39.5, "fatal", 2020, 1),
    // On a road that has no countermeasure.
    crash(39.502, "fatal", 2022, 1), crash(39.502, "severe_injury", 2023),
    // Far from every road: more than the row cap, so the read must page.
    ...Array.from({ length: 2500 }, () => crash(39.6, "severe_injury", 2021)),
  ];
}

/** A FARS-style acquisition: fatal crashes only, one with no count of people killed. */
function farsCrashes(): Crash[] {
  return [
    crash(39.5, "fatal", 2021, 1), crash(39.5, "fatal", 2022, null), crash(39.5, "fatal", 2022, 3),
    crash(39.502, "fatal", 2021, 1),
    ...Array.from({ length: 1200 }, () => crash(39.6, "fatal", 2023)),
  ];
}

type Call = { table: string; columns: string; options?: unknown; filters: Array<[string, string, unknown]> };

/** A PostgREST stand-in that applies filters and never returns more than ROW_CAP rows. */
function fakeClient(tables: Record<string, Array<Record<string, unknown>>>, failCrashRangeFrom: number | null = null) {
  const calls: Call[] = [];
  const client: BcaSafetySupabaseLike & { rpc: ReturnType<typeof roadCellTable>["rpc"] } = {
    rpc: (name, given) => {
      calls.push({ table: name, columns: "", filters: [["eq", "project_id", given.p_project_id]] });
      return roadCellTable((tables.safety_road_cells ?? []) as never).rpc(name, given);
    },
    from(table) {
      return {
        select(columns, options) {
          const call: Call = { table, columns, options, filters: [] };
          calls.push(call);
          let rows = [...(tables[table] ?? [])];
          const orders: Array<[string, boolean]> = [];
          let range: [number, number] | null = null;
          const builder = {
            eq(c: string, v: unknown) { call.filters.push(["eq", c, v]); rows = rows.filter((r) => r[c] === v); return builder; },
            in(c: string, vs: readonly unknown[]) { call.filters.push(["in", c, vs]); rows = rows.filter((r) => vs.map(String).includes(String(r[c]))); return builder; },
            gte(c: string, v: unknown) { call.filters.push(["gte", c, v]); rows = rows.filter((r) => (r[c] as number) >= (v as number)); return builder; },
            lte(c: string, v: unknown) { call.filters.push(["lte", c, v]); rows = rows.filter((r) => (r[c] as number) <= (v as number)); return builder; },
            order(c: string, o: { ascending: boolean }) { call.filters.push(["order", c, o]); orders.push([c, o.ascending]); return builder; },
            range(from: number, to: number) { range = [from, to]; return builder; },
            then(resolve: (value: { data: unknown; error: unknown; count?: number | null }) => unknown) {
              const count = rows.length;
              rows.sort((a, b) => {
                for (const [c, ascending] of orders) {
                  if (String(a[c]) === String(b[c])) continue;
                  return (String(a[c]) < String(b[c]) ? -1 : 1) * (ascending ? 1 : -1);
                }
                return 0;
              });
              let out = range ? rows.slice(range[0], range[1] + 1) : rows;
              out = out.slice(0, ROW_CAP);
              const head = (options as { head?: boolean } | undefined)?.head === true;
              if (table === "safety_crashes" && range && failCrashRangeFrom !== null && range[0] >= failCrashRangeFrom)
                return Promise.resolve({ data: null, error: { message: "page failed" }, count: null }).then(resolve);
              return Promise.resolve({ data: head ? null : out, error: null, count }).then(resolve);
            },
          };
          return builder as never;
        },
      };
    },
  };
  return { client, calls };
}

function tablesFor(crashes: Crash[], severityCompleteness: string, sourceId: string) {
  return {
    reports: [{ id: REPORT, title: "Local Road Safety Plan", workspace_id: WS, project_id: PROJECT, updated_at: "2026-01-01T00:00:00Z",
      metadata_json: { safetyActionPlan: { ingestId: INGEST, attachments: [
        { segmentId: segmentA, segmentLabel: "Treated Road", countermeasureIds: [SAFETY_COUNTERMEASURES[0].id] },
      ] } } }],
    safety_crash_ingests: [{ id: INGEST, workspace_id: WS, project_id: PROJECT, status: "ready", source_id: sourceId,
      source_label: `${sourceId} test extract`, severity_completeness: severityCompleteness,
      min_lon: -121, min_lat: 39, max_lon: -120, max_lat: 40, years_requested: [2021, 2022, 2023],
      crash_count: crashes.length, geocoded_count: crashes.length, stored_count: crashes.length, truncated: false }],
    safety_road_cells: roadCells as Array<Record<string, unknown>>,
    safety_crashes: crashes.map((c) => ({ ...c, workspace_id: WS, ingest_id: INGEST })),
  };
}

async function load(crashes: Crash[], severityCompleteness: string, sourceId: string) {
  const fake = fakeClient(tablesFor(crashes, severityCompleteness, sourceId));
  const read = await loadBcaSafetyPlanOffers(fake.client, { workspaceId: WS, projectId: PROJECT, ingestId: INGEST });
  if (read.status !== "read") throw new Error("read failed");
  const plan = read.plans[0];
  if (plan.status !== "ready") throw new Error(`plan not ready: ${JSON.stringify(plan)}`);
  return { plan, calls: fake.calls };
}

/** The segment's counts, or a failure if no count was offered. */
function counted(segment: BcaTreatedSegment): BcaCountedSegment {
  if (segment.status !== "counted") throw new Error(`segment not counted: ${segment.reason}`);
  return segment;
}

afterEach(() => vi.unstubAllGlobals());

describe("crashes offered on a saved safety plan's treated segments", () => {
  it("equal the stored counts by severity and year for a CCRS acquisition read past the row cap", async () => {
    const { plan, calls } = await load(ccrsCrashes(), "kabco_full", "ccrs-ca");
    // The fixture holds two distinct road segments; only the treated one is offered.
    expect(segmentB).not.toBe(segmentA);
    expect(plan.segments.map((s) => s.segmentId)).toEqual([segmentA]);
    expect(plan.seriousInjury).toBe("counted");
    expect(plan.years).toEqual([2021, 2022, 2023]);
    expect(plan.sourceId).toBe("ccrs-ca");
    const a = counted(plan.segments[0]);
    expect(a.years).toEqual([
      { year: 2021, fatalCrashes: 2, seriousInjuryCrashes: 1 },
      { year: 2022, fatalCrashes: 0, seriousInjuryCrashes: 3 },
      { year: 2023, fatalCrashes: 1, seriousInjuryCrashes: 0 },
    ]);
    expect(a).toMatchObject({ fatalCrashes: 3, seriousInjuryCrashes: 4, fatalities: 4, fatalCrashesWithoutPersonCount: 0 });
    // The catalog note names the CMF Clearinghouse entries read for the item (KI-2026-11-14-290).
    expect(a.countermeasures[0].cmfNote).toMatch(/^CMF Clearinghouse, read November 14, 2026: entry \d+/);

    // Projections and scope filters the counts depend on.
    const crashReads = calls.filter((c) => c.table === "safety_crashes" && c.columns === BCA_SEGMENT_CRASH_PROJECTION);
    expect(crashReads.length).toBeGreaterThan(2); // 2,500+ rows under a 1,000-row cap
    for (const read of crashReads) {
      expect(read.filters).toContainEqual(["eq", "workspace_id", WS]);
      expect(read.filters).toContainEqual(["eq", "ingest_id", INGEST]);
      expect(read.filters).toContainEqual(["in", "severity", ["fatal", "severe_injury"]]);
      expect(read.filters).toContainEqual(["in", "collision_year", [2021, 2022, 2023]]);
      expect(read.filters).toContainEqual(["order", "id", { ascending: true }]);
    }
    expect(calls.find((c) => c.table === "reports")?.columns).toBe(BCA_SAFETY_REPORT_PROJECTION);
    expect(calls.find((c) => c.table === "safety_crash_ingests")?.columns).toBe(SAFETY_CRASH_EVIDENCE_INGEST_PROJECTION);
    const cellReads = calls.filter((c) => c.table.startsWith("safety_road_cells"));
    // Which cells are stored, then only the roads near these crashes. No whole cell is read.
    expect([...new Set(cellReads.map((c) => `${c.table} ${c.columns}`))]).toEqual(["safety_road_cells cell, source_vintage", "safety_road_cells_near_points "]);
    for (const read of cellReads) expect(read.filters).toContainEqual(["eq", "project_id", PROJECT]);
  });

  it("keeps injury crashes unavailable, not zero, for a fatal-only FARS acquisition", async () => {
    const { plan } = await load(farsCrashes(), "fatal_only", "fars-national");
    expect(plan.seriousInjury).toBe("not_in_source");
    const a = counted(plan.segments[0]);
    expect(a.years).toEqual([
      { year: 2021, fatalCrashes: 1, seriousInjuryCrashes: null },
      { year: 2022, fatalCrashes: 2, seriousInjuryCrashes: null },
      { year: 2023, fatalCrashes: 0, seriousInjuryCrashes: null },
    ]);
    expect(a).toMatchObject({ fatalCrashes: 3, seriousInjuryCrashes: null, fatalities: null, fatalCrashesWithoutPersonCount: 1 });
    const doc = newBcaDocument(PROJECT);
    expect(() => addBcaSafetyStream(doc, plan, a, { outcome: "serious-injury", persons: 2, cmf: 0.8, cmfId: 123 }))
      .toThrow("Injury crashes are not in it");
  });

  it("says a failed crash read failed instead of offering fewer crashes", async () => {
    // The third page of crash rows errors.
    const fake = fakeClient(tablesFor(ccrsCrashes(), "kabco_full", "ccrs-ca"), 2000);
    const read = await loadBcaSafetyPlanOffers(fake.client, { workspaceId: WS, projectId: PROJECT, ingestId: INGEST });
    expect(read).toMatchObject({ status: "read", plans: [{ status: "unavailable" }] });
  });

  // An acquisition that records injury crashes without separating the serious
  // ones ranks on fatal crashes too. That is not a fatal-only source.
  it("says serious injuries are not separated, not absent, for a fatal-and-injury acquisition", async () => {
    const { plan } = await load(farsCrashes(), "fatal_injury_only", "ccrs-ca");
    expect(plan.seriousInjury).toBe("not_separated");
    const a = counted(plan.segments[0]);
    expect(a.seriousInjuryCrashes).toBeNull();
    expect(() => addBcaSafetyStream(newBcaDocument(PROJECT), plan, a, { outcome: "serious-injury", persons: 2, cmf: 0.8, cmfId: 123 }))
      .toThrow("does not separate the serious ones");
  });

  // A plan saved against grid squares, or against road lines that were stored
  // again, names a segment the current road lines do not produce.
  it("offers no count for a treated segment the stored road lines no longer produce", async () => {
    const tables = tablesFor(ccrsCrashes(), "kabco_full", "ccrs-ca");
    const attachments = (tables.reports[0].metadata_json.safetyActionPlan.attachments as Array<Record<string, unknown>>);
    attachments.push({ segmentId: "grid:-14972:6143", segmentLabel: "Half-mile square near Treated Road", countermeasureIds: [SAFETY_COUNTERMEASURES[0].id] });
    const fake = fakeClient(tables);
    const read = await loadBcaSafetyPlanOffers(fake.client, { workspaceId: WS, projectId: PROJECT, ingestId: INGEST });
    if (read.status !== "read" || read.plans[0].status !== "ready") throw new Error("plan not ready");
    const [resolved, unresolved] = read.plans[0].segments;
    expect(counted(resolved).fatalCrashes).toBe(3);
    expect(unresolved.status).toBe("unresolved");
    expect(unresolved).not.toHaveProperty("fatalCrashes");
    expect(unresolved).not.toHaveProperty("years");
    expect(unresolved).toMatchObject({ reason: expect.stringContaining("not zero crashes") });
    expect(() => addBcaSafetyStream(newBcaDocument(PROJECT), read.plans[0] as never, unresolved as never, { outcome: "fatality", persons: 1, cmf: 0.8, cmfId: 123 }))
      .toThrow("not counted");
  });

  // The L45 review's case: a death beside a road that has not been looked up.
  // An earlier version gave this count to the workbench as documented.
  it("calls a count an assumption while the roads near a crash are not looked up", async () => {
    const crashes = [...ccrsCrashes(), { ...crash(39.501, "fatal", 2022, 1), longitude: -120.4925 }];
    const { plan } = await load(crashes, "kabco_full", "ccrs-ca");
    expect(plan.crashesNotLookedUp).toBe(1);
    expect(plan.caveats).toContainEqual(expect.stringMatching(/^The roads near 1 of 2,510 crashes are not looked up yet, so these counts are not final\./));
    const waiting = addBcaSafetyStream(newBcaDocument(PROJECT), plan, counted(plan.segments[0]), { outcome: "fatality", persons: null, cmf: 0.8, cmfId: 123 });
    expect(waiting.evidence[0].status).toBe("assumption");

    // The same plan with every place looked up.
    const { plan: whole } = await load(ccrsCrashes(), "kabco_full", "ccrs-ca");
    expect(whole.crashesNotLookedUp).toBe(0);
    const done = addBcaSafetyStream(newBcaDocument(PROJECT), whole, counted(whole.segments[0]), { outcome: "fatality", persons: null, cmf: 0.8, cmfId: 123 });
    expect(done.evidence[0].status).toBe("documented");
  });

  it.each(ANSWERS_THAT_ARE_NOT_WHOLE)("does the same when the road service's answer for a place is not whole: %s", async (_case, spoil) => {
    const waitingAt = { ...crash(39.501, "fatal", 2022, 1), longitude: -120.4925 };
    const service = censusRoadService({ roads: [
      { oid: 1, name: "Near", line: [[-120.4945, 39.50101], [-120.4905, 39.50101]] },
      { oid: 2, name: "Far", line: [[-120.4945, 39.5013], [-120.4905, 39.5013]] },
    ] });
    spoil(service);
    vi.stubGlobal("fetch", service.fetch);
    const cells = roadCellTable(structuredClone(roadCells) as never);
    // The Safety page looks up the place and keeps what it can.
    await loadRoadView(cells, PROJECT, { crashes: [waitingAt] }, { lookUp: { service: () => cells, warn: () => {} } });
    const tables = { ...tablesFor([...ccrsCrashes(), waitingAt], "kabco_full", "ccrs-ca"), safety_road_cells: cells.rows() };
    const read = await loadBcaSafetyPlanOffers(fakeClient(tables).client, { workspaceId: WS, projectId: PROJECT, ingestId: INGEST });
    if (read.status !== "read" || read.plans[0].status !== "ready") throw new Error("plan not ready");
    const [plan] = read.plans;
    expect(plan.crashesNotLookedUp).toBe(1);
    const stream = addBcaSafetyStream(newBcaDocument(PROJECT), plan, counted(plan.segments[0]), { outcome: "fatality", persons: null, cmf: 0.8, cmfId: 123 });
    expect(stream.evidence[0].status).toBe("assumption");
  });

  it("does not send the planner to Safety where road names are not set up", async () => {
    const { client } = fakeClient(tablesFor(ccrsCrashes(), "kabco_full", "ccrs-ca"));
    const from = client.from;
    client.from = (table) => {
      if (table !== "safety_road_cells") return from(table);
      const missing = { data: null, error: { code: "PGRST205", message: "Could not find the table 'public.safety_road_cells' in the schema cache" }, count: null };
      const chain: unknown = new Proxy({}, { get: (_target, key) => (key === "then" ? (resolve: (value: unknown) => unknown) => Promise.resolve(missing).then(resolve) : () => chain) });
      return { select: () => chain as never };
    };
    const read = await loadBcaSafetyPlanOffers(client, { workspaceId: WS, projectId: PROJECT, ingestId: INGEST });
    if (read.status !== "read" || read.plans[0].status !== "ready") throw new Error("plan not ready");
    expect(read.plans[0].caveats).toContain("The roads near 2,509 of 2,509 crashes are not looked up yet, so these counts are not final. Road names are not set up on this site yet.");
    expect(read.plans[0].segments[0]).toMatchObject({ status: "unresolved", reason: BCA_SEGMENT_NO_ROADS_REASON });
    expect(JSON.stringify(read)).not.toContain("Open Safety");
  });

  it("says a treated segment is waiting, not gone, when nothing has been looked up", async () => {
    const tables = tablesFor(ccrsCrashes(), "kabco_full", "ccrs-ca");
    tables.safety_road_cells = [];
    const read = await loadBcaSafetyPlanOffers(fakeClient(tables).client, { workspaceId: WS, projectId: PROJECT, ingestId: INGEST });
    if (read.status !== "read" || read.plans[0].status !== "ready") throw new Error("plan not ready");
    expect(read.plans[0].segments[0]).toMatchObject({ status: "unresolved", reason: BCA_SEGMENT_WAITING_REASON });
  });

  // A plan saved from a zoomed Safety view can rank on a newer edition than the
  // whole acquisition does, until that edition covers all of it.
  it("says road names are being updated when a newer edition is stored for part of the area", async () => {
    const tables = tablesFor(ccrsCrashes(), "kabco_full", "ccrs-ca");
    const newer = "road:cccccccccccccccc:0";
    const attachments = tables.reports[0].metadata_json.safetyActionPlan.attachments;
    attachments.push({ ...attachments[0], segmentId: newer }, { ...attachments[0], segmentId: "grid:-14972:6143" });
    const reasons = async () => {
      const read = await loadBcaSafetyPlanOffers(fakeClient(tables).client, { workspaceId: WS, projectId: PROJECT, ingestId: INGEST });
      if (read.status !== "read" || read.plans[0].status !== "ready") throw new Error("plan not ready");
      return read.plans[0].segments.map((segment) => (segment.status === "counted" ? "counted" : segment.reason));
    };
    // One edition: the segment is simply gone.
    expect(await reasons()).toEqual(["counted", BCA_UNRESOLVED_SEGMENT_REASON, BCA_UNRESOLVED_SEGMENT_REASON]);
    tables.safety_road_cells = [...roadCells, { ...roadCells[0], source_vintage: "2027-01-01", roads: [piece(newer, "Treated Road", 39.5)], confirmed_count: 1 }];
    expect(await reasons()).toEqual(["counted", BCA_SEGMENT_NEW_EDITION_REASON, BCA_UNRESOLVED_SEGMENT_REASON]);
  });

  it("dates a count and names its plan revision and road edition, each of which moves only with its own cause", async () => {
    const tables = tablesFor(ccrsCrashes(), "kabco_full", "ccrs-ca");
    const count = async () => {
      const read = await loadBcaSafetyPlanOffers(fakeClient(tables).client, { workspaceId: WS, projectId: PROJECT, ingestId: INGEST });
      if (read.status !== "read" || read.plans[0].status !== "ready") throw new Error("plan not ready");
      return read.plans[0];
    };
    const first = await count();
    expect(first.roadEdition).toBe("2026-01-01");
    expect(Math.abs(Date.parse(first.countedAt) - Date.now())).toBeLessThan(60_000);
    tables.reports[0].title = "Renamed";
    expect((await count()).planRevision).toBe(first.planRevision);
    tables.safety_road_cells = roadCells.map((row) => ({ ...row, source_vintage: "2027-01-01" }));
    expect(await count()).toMatchObject({ planRevision: first.planRevision, roadEdition: "2027-01-01" });
    tables.reports[0].metadata_json.safetyActionPlan.attachments[0].countermeasureIds.push(SAFETY_COUNTERMEASURES[1].id);
    expect((await count()).planRevision).not.toBe(first.planRevision);
  });

  // The square at 180 degrees now holds both sides. A plan saved for one side must not take the other's crashes.
  it("counts nothing for a treated square saved for one side of 180 degrees", async () => {
    const latStep = (HIGH_INJURY_NETWORK_PIECE_METERS / 6_371_008.8) * (180 / Math.PI);
    const both = [179.9998, -179.9998].map((longitude) => ({ ...crash(52, "fatal", 2021, 1), longitude }));
    const row = Math.floor(52 / latStep);
    const lonStep = latStep / Math.cos(((row + 0.5) * latStep * Math.PI) / 180);
    const tables = tablesFor(both, "fatal_only", "ccrs-ca");
    Object.assign(tables.safety_crash_ingests[0], { min_lon: -180, max_lon: 180, max_lat: 53 });
    const attachments = tables.reports[0].metadata_json.safetyActionPlan.attachments;
    const square = (column: number) => ({ ...attachments[0], segmentId: `grid:${column}:${row}` });
    attachments.splice(0, 1, square(Math.floor(179.9998 / lonStep)), square(Math.floor(-179.9998 / lonStep)), square(999_999_999));
    tables.safety_road_cells = [];
    const read = await loadBcaSafetyPlanOffers(fakeClient(tables).client, { workspaceId: WS, projectId: PROJECT, ingestId: INGEST });
    if (read.status !== "read" || read.plans[0].status !== "ready") throw new Error("plan not ready");
    expect(read.plans[0].segments.map((segment) => segment.status === "counted" ? segment.fatalCrashes : segment.status)).toEqual(["unresolved", "unresolved", 2]);
  });

  it("reads the crashes and roads of an acquisition once for all its plans", async () => {
    const tables = tablesFor(ccrsCrashes(), "kabco_full", "ccrs-ca");
    const one = fakeClient(tables);
    await loadBcaSafetyPlanOffers(one.client, { workspaceId: WS, projectId: PROJECT, ingestId: INGEST });
    const other = { ...tables.reports[0], id: "88888888-8888-4888-8888-888888888888", title: "Second plan",
      metadata_json: { safetyActionPlan: { ingestId: INGEST, attachments: [{ segmentId: segmentB, segmentLabel: "Other Road", countermeasureIds: [SAFETY_COUNTERMEASURES[0].id] }] } } };
    tables.reports.push(other);
    const two = fakeClient(tables);
    const read = await loadBcaSafetyPlanOffers(two.client, { workspaceId: WS, projectId: PROJECT, ingestId: INGEST });
    expect(two.calls.length).toBe(one.calls.length);
    // Each plan still gets its own segments.
    if (read.status !== "read") throw new Error("read failed");
    expect(read.plans.map((plan) => plan.status === "ready" && counted(plan.segments[0]).fatalCrashes).sort()).toEqual([1, 3]);
  });

  it("lists every plan and reads the crashes and roads of the chosen acquisition only", async () => {
    const tables = tablesFor(ccrsCrashes(), "kabco_full", "ccrs-ca");
    const OTHER = "77777777-7777-4777-8777-777777777777";
    tables.safety_crash_ingests.push({ ...tables.safety_crash_ingests[0], id: OTHER });
    tables.safety_crashes.push(...tables.safety_crashes.map((row) => ({ ...row, id: `o-${row.id}`, ingest_id: OTHER })));
    tables.reports.push({ ...tables.reports[0], id: "88888888-8888-4888-8888-888888888888", title: "Second plan",
      metadata_json: { safetyActionPlan: { ...tables.reports[0].metadata_json.safetyActionPlan, ingestId: OTHER } } });
    // The page lists the plans and reads no crash and no road.
    const list = fakeClient(tables);
    const listed = await loadBcaSafetyPlanOffers(list.client, { workspaceId: WS, projectId: PROJECT });
    expect(listed).toMatchObject({ status: "read", plans: [{ status: "not_counted", ingestId: INGEST }, { status: "not_counted", ingestId: OTHER }] });
    expect([...new Set(list.calls.map((call) => call.table))]).toEqual(["reports"]);
    const chosen = fakeClient(tables);
    const read = await loadBcaSafetyPlanOffers(chosen.client, { workspaceId: WS, projectId: PROJECT, ingestId: OTHER });
    expect(read).toMatchObject({ plans: [{ status: "not_counted" }, { status: "ready", ingestId: OTHER }] });
    const asked = chosen.calls.flatMap((call) => call.filters).filter(([, column]) => column === "ingest_id").map(([, , value]) => value);
    expect([...new Set(asked)]).toEqual([OTHER]);
  });

  // Twenty-five newer reports carry no safety plan. The plan must still be found.
  it("finds a saved plan behind more than twenty newer reports that have none", async () => {
    const tables = tablesFor(ccrsCrashes(), "kabco_full", "ccrs-ca");
    for (let i = 0; i < 25; i += 1) {
      tables.reports.push({ id: `99999999-9999-4999-8999-${String(i).padStart(12, "0")}`, title: `Status report ${i}`,
        workspace_id: WS, project_id: PROJECT, updated_at: `2026-06-${String(i + 1).padStart(2, "0")}T00:00:00Z`, metadata_json: {} as never });
    }
    const fake = fakeClient(tables);
    const read = await loadBcaSafetyPlanOffers(fake.client, { workspaceId: WS, projectId: PROJECT, ingestId: INGEST });
    expect(read).toMatchObject({ status: "read", plansNotShown: 0, plans: [{ status: "ready", reportId: REPORT }] });
    const reportReads = fake.calls.filter((c) => c.table === "reports");
    for (const call of reportReads) {
      expect(call.filters).toContainEqual(["order", "updated_at", { ascending: false }]);
      expect(call.filters).toContainEqual(["order", "id", { ascending: true }]);
    }
  });

  it("says how many older plans it leaves out", async () => {
    const tables = tablesFor(farsCrashes(), "fatal_only", "fars-national");
    const first = tables.reports[0];
    for (let i = 0; i < 22; i += 1) {
      tables.reports.push({ ...first, id: `88888888-8888-4888-8888-${String(i).padStart(12, "0")}`, title: `Plan ${i}`,
        updated_at: `2026-07-${String(i + 1).padStart(2, "0")}T00:00:00Z` });
    }
    const fake = fakeClient(tables);
    const read = await loadBcaSafetyPlanOffers(fake.client, { workspaceId: WS, projectId: PROJECT, ingestId: INGEST });
    if (read.status !== "read") throw new Error("read failed");
    expect(read.plans).toHaveLength(20);
    expect(read.plansNotShown).toBe(3);
    // Newest first: the original, oldest plan is one of the three left out.
    expect(read.plans.map((plan) => plan.reportId)).not.toContain(REPORT);
    expect(read.plans[0].reportTitle).toBe("Plan 21");
  });
});

describe("treated-segment counting", () => {
  it("counts only fatal and serious-injury crashes placed on the treated segment in requested years", () => {
    const row = (id: string, severity: BcaSegmentCrash["severity"], year: number | null): BcaSegmentCrash =>
      ({ id, longitude: 0, latitude: 0, severity, collisionYear: year, killedCount: severity === "fatal" ? 1 : 0 });
    const crashes = [row("f1", "fatal", 2021), row("s1", "severe_injury", 2021), row("i1", "injury", 2021),
      row("p1", "pdo", 2021), row("u1", "unknown", 2021), row("f2", "fatal", 2019), row("f3", "fatal", null), row("fb", "fatal", 2021)];
    const placements = new Map(crashes.map((c) => [c.id, c.id === "fb" ? "road:other:0" : "road:treated:0"]));
    const [first] = summarizeBcaTreatedSegments({
      attachments: [{ segmentId: "road:treated:0", segmentLabel: "Treated", countermeasureIds: [] }],
      crashes, placements, seriousInjuryCounted: true, years: [2021], crashesNotLookedUp: 0,
    });
    const segment = counted(first);
    expect(segment.years).toEqual([{ year: 2021, fatalCrashes: 1, seriousInjuryCrashes: 1 }]);
    expect(segment.fatalities).toBe(1);
  });
});

describe("a safety stream enters the analysis only when the planner adds it", () => {
  it("adds recorded fatalities with the planner's CMF and refuses a blank factor or ID", async () => {
    const { plan } = await load(ccrsCrashes(), "kabco_full", "ccrs-ca");
    const a = counted(plan.segments[0]);
    const doc = newBcaDocument(PROJECT);
    expect(() => addBcaSafetyStream(doc, plan, a, { outcome: "fatality", persons: null, cmf: null, cmfId: 123 })).toThrow("blank is not zero");
    expect(() => addBcaSafetyStream(doc, plan, a, { outcome: "fatality", persons: null, cmf: 0.75, cmfId: null })).toThrow("CMF Clearinghouse ID");
    expect(() => addBcaSafetyStream(doc, plan, a, { outcome: "serious-injury", persons: null, cmf: 0.75, cmfId: 123 })).toThrow("persons");
    const next = addBcaSafetyStream(doc, plan, a, { outcome: "fatality", persons: 99, cmf: 0.75, cmfId: 123 });
    // Recorded fatalities win over a typed number; 4 people over 3 requested years.
    expect(next.flows).toHaveLength(1);
    expect(next.flows[0]).toMatchObject({ category: "safety", unit: "fatality", noBuild: 4 / 3, build: (4 / 3) * 0.75, unitValue: null });
    expect(next.evidence.map((e) => e.reference)).toEqual([`/reports/${REPORT}`, "https://cmfclearinghouse.fhwa.dot.gov/detail.php?facid=123"]);
    expect(doc.flows).toHaveLength(0);
    expect(() => addBcaSafetyStream(next, plan, a, { outcome: "fatality", persons: null, cmf: 0.75, cmfId: 123 })).toThrow("already in the analysis");
  });

  it.each(["fatality", "serious-injury"] as const)("keeps imported %s counts in persons on reload and replacement", async (outcome) => {
    const { plan } = await load(ccrsCrashes(), "kabco_full", "ccrs-ca");
    const segment = counted(plan.segments[0]);
    const input = { outcome, persons: 2, cmf: 0.75, cmfId: 123 };
    const doc = addBcaSafetyStream(newBcaDocument(PROJECT), plan, segment, input);
    const flow = doc.flows[0];
    expect(flow.unit).toBe(outcome);
    expect(calculateBcaDocument(doc).issues.some((i) => i.code === "safety-count-unit")).toBe(false);
    flow.unit = "crash";
    flow.unitValue = 9700;
    flow.parameterSourceId = "usdot-2026-pdo-crash";
    for (const id of [flow.id, "revised-stream-id"]) {
      const copy = JSON.parse(JSON.stringify(doc));
      copy.flows[0].id = id;
      const reopened = calculateBcaDocument(copy);
      expect(reopened.issues).toContainEqual(expect.objectContaining({ code: "safety-count-unit", severity: "error", flowId: id }));
      expect(reopened.rows.some((r) => r.flowId === id)).toBe(false);
      expect(reopened.benefitCostRatio).toBeNull();
      expect(() => addBcaSafetyStream(copy, plan, segment, input)).toThrow("already in the analysis");
    }
    expect(() => addBcaSafetyStream(doc, plan, segment, { ...input, replace: true })).toThrow("quantity unit");
  });

  it("replaces a stream's count and factor only when asked, and keeps the planner's other entries", async () => {
    const { plan } = await load(ccrsCrashes(), "kabco_full", "ccrs-ca");
    const a = counted(plan.segments[0]);
    const added = addBcaSafetyStream(newBcaDocument(PROJECT), plan, a, { outcome: "fatality", persons: null, cmf: 0.75, cmfId: 123 });
    const doc = { ...added, flows: added.flows.map((flow) => ({ ...flow, unitValue: 13_200_000 })), evidence: added.evidence.map((source) => ({ ...source, owner: "Analyst" })) };
    const why = (...plans: BcaSafetyPlanOffer[]) => reviewBcaSafetySources(doc, { status: "read", plans, plansNotShown: 0 }).map((entry) => entry.changed);
    // A second count that says the same is no change, whenever it was made.
    expect(why({ ...plan, countedAt: "2030-01-01T00:00:00.000Z" })).toEqual([null]);
    expect(why({ ...plan, roadEdition: "2027-01-01" })).toEqual(["The new count is different."]);
    expect(why({ ...plan, segments: [{ ...a, fatalities: 9 }] })).toEqual(["The new count is different."]);
    // The last digit of 11 killed is not a count of 1.
    const eleven = addBcaSafetyStream(newBcaDocument(PROJECT), plan, { ...a, fatalities: 11 }, { outcome: "fatality", persons: null, cmf: 0.75, cmfId: 123 });
    const whyNow = (fatalities: number) => reviewBcaSafetySources(eleven, { status: "read", plans: [{ ...plan, segments: [{ ...a, fatalities }] }], plansNotShown: 0 })[0].changed;
    expect([whyNow(11), whyNow(1)]).toEqual([null, "The new count is different."]);
    expect(why({ ...plan, planRevision: "000000000000" })).toEqual(["Its safety plan changed after this count."]);
    expect(why({ ...plan, segments: [] })).toEqual(["Its segment can no longer be counted."]);
    expect(why()).toEqual(["Its safety plan is no longer on this project."]);

    const newer = { ...plan, roadEdition: "2027-01-01" };
    const input = { outcome: "fatality" as const, persons: null, cmf: 0.5, cmfId: 456 };
    // A stream whose crash source was removed is still the planner's stream.
    for (const held of [doc, { ...doc, evidence: [] }]) expect(() => addBcaSafetyStream(held, newer, a, input)).toThrow("already in the analysis");
    const next = addBcaSafetyStream(doc, newer, { ...a, fatalities: 9 }, { ...input, replace: true });
    expect(next.flows).toHaveLength(1);
    expect(next.flows[0]).toMatchObject({ noBuild: 3, build: 1.5, unitValue: 13_200_000 });
    expect(next.evidence).toHaveLength(2);
    expect(next.evidence[0]).toMatchObject({ owner: "Analyst", locator: expect.stringContaining("road edition 2027-01-01") });
    expect(next.evidence[1].title).toBe("CMF Clearinghouse ID 456");
    const renamed = { ...doc, flows: [{ ...doc.flows[0], id: "renamed" }] };
    const replaced = addBcaSafetyStream(renamed, newer, a, { ...input, replace: true });
    expect(replaced.flows).toHaveLength(1);
    expect(replaced.flows[0]).toMatchObject({ id: "renamed", unit: "fatality", unitValue: 13_200_000 });
    renamed.flows[0].sourceIds = [...renamed.flows[0].sourceIds, "safety-another-serious-injury"];
    expect(() => addBcaSafetyStream(renamed, newer, a, { ...input, replace: true })).toThrow("quantity evidence");
    expect(calculateBcaDocument(renamed).issues.some((i) => i.code === "safety-count-unit")).toBe(true);
    // A value for one year would hide the new count.
    const overridden = { ...doc, flows: doc.flows.map((flow) => ({ ...flow, annualOverrides: [{ year: 2030 } as never] })) };
    expect(() => addBcaSafetyStream(overridden, newer, a, { ...input, replace: true })).toThrow("values for single years");
  });
});
