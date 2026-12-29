/**
 * THE SAME AREA AND YEARS GIVE THE SAME ROADS, whatever was looked up before.
 *
 * Runs the real lookup, the real table reader and the real ranking against a
 * stand-in Census service and table (`helpers/road-cells.ts`). Earlier versions
 * kept one pile of road lines per project and marked places as looked up in the
 * same table. Their review found that a ranking could change with the order of
 * earlier pulls, mix two Census editions, lose a crash to a duplicate line key,
 * and stop at 180 degrees. Each of those cases is here.
 *
 * Blind category: the live service's wording and limits, and SQL. The table's
 * grants, policy and key are proved in `rls-isolation.test.ts`.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  computeHighInjuryNetwork,
  describeHighInjuryNetworkCoverage,
  type HighInjuryNetwork,
  type HighInjuryNetworkCrash,
} from "@/lib/safety/high-injury-network";
import { describeRoadNames, loadRoadView } from "@/lib/safety/road-cells";
import { lineTouchesRoadCell, roadCell, roadCellRings, roadCellsMeet } from "@/lib/safety/road-cell-grid";
import { lookUpUsRoadCells } from "@/lib/safety/us-road-context-adapter";
import { describeMissingRoadName, distanceToRoadMeters, type SafetyRoadContextFeature } from "@/lib/safety/road-context";
import { ANSWERS_THAT_ARE_NOT_WHOLE, censusRoadService, roadCellTable, type CensusRoad } from "./helpers/road-cells";

vi.mock("next/cache", async () => (await import("./helpers/road-cells")).serverCache());

const PROJECT = "33333333-3333-4333-8333-333333333333";
type Crash = HighInjuryNetworkCrash;
type Table = ReturnType<typeof roadCellTable>;
type Service = ReturnType<typeof censusRoadService>;

const crash = (id: string, longitude: number, latitude: number): Crash => ({ id, longitude, latitude, severity: "fatal" });

/** Run `work` with this service answering the lookups. */
async function served<T>(service: Service, work: () => Promise<T>): Promise<T> {
  vi.stubGlobal("fetch", service.fetch);
  return work();
}

async function view(table: Table, crashes: readonly Crash[], places: readonly Crash[] = []) {
  const roads = await loadRoadView(table, PROJECT, { crashes, places }, { lookUp: { service: () => table, warn: () => {} } });
  if (!roads) throw new Error("road read failed");
  return roads;
}

/** One Safety view: look up what is missing, then rank. */
async function rank(table: Table, crashes: readonly Crash[]) {
  const { roads, isPending, lookUpBlocked } = await view(table, crashes);
  const network = computeHighInjuryNetwork({ crashes, crashesConsidered: crashes.length, basis: "fatal_only", roads, isPending, lookUpBlocked, years: [2024] });
  if (network.status !== "computed") throw new Error(network.reason);
  return network;
}

/** View again until nothing is left to look up. */
async function finish(table: Table, crashes: readonly Crash[], views = 12) {
  let network = await rank(table, crashes);
  for (let turn = 1; turn < views && network.crashesNotLookedUp; turn += 1) network = await rank(table, crashes);
  return network;
}

/** Small repeatable random numbers. */
function randomFrom(seed: number) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return state / 0x7fffffff;
  };
}

function shuffled<T>(items: readonly T[], random: () => number): T[] {
  return items.map((item) => ({ item, at: random() })).sort((a, b) => a.at - b.at).map(({ item }) => item);
}

/** A town: a street grid with bends, two streets of the same name, and a long highway. */
function town(west: number, south: number): CensusRoad[] {
  const roads: CensusRoad[] = [];
  for (let index = 0; index < 14; index += 1) {
    const at = index * 0.0021;
    roads.push({ oid: 100 + index, name: `${index % 7} Street`, line: [[west, south + at], [west + 0.013, south + at + 0.0003], [west + 0.03, south + at]] });
    roads.push({ oid: 200 + index, name: `${index % 5} Avenue`, line: [[west + at, south], [west + at + 0.0002, south + 0.017], [west + at, south + 0.03]] });
  }
  roads.push({ oid: 300, layer: 0, name: "I- 80", line: [[west - 0.4, south + 0.0111], [west + 0.4, south + 0.0129]] });
  roads.push({ oid: 301, layer: 1, name: "State Rte 7", line: [[west + 0.0111, south - 0.3], [west + 0.0129, south + 0.3]] });
  return roads;
}

function townCrashes(west: number, south: number, count = 60): Crash[] {
  const random = randomFrom(57);
  return Array.from({ length: count }, (_, index) => crash(`c-${String(index).padStart(3, "0")}`, west + random() * 0.03, south + random() * 0.03));
}

/** The fields a planner sees, plus every segment id. */
const shown = (network: Extract<HighInjuryNetwork, { status: "computed" }>) => JSON.stringify(network);

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
/** Make the first group of a lookup as large as it may be: a quarter of the cells, up to 64. */
const fullFirstGroup = () => vi.spyOn(Math, "random").mockReturnValue(0.999);

describe("the same area and years", () => {
  it.each([["the middle of a continent", -120.51, 39.49], ["across 180 degrees", 179.985, 51.99]])(
    "give the same roads, segment ids and counts after any earlier pulls: %s", async (_place, west, south) => {
      const wrap = (longitude: number) => (longitude > 180 ? longitude - 360 : longitude);
      const roads = town(west, south).flatMap((road): CensusRoad[] => {
        // The source stores roads on either side of 180 degrees, never across it.
        const line = road.line!;
        if (line.every(([longitude]) => longitude <= 180)) return [road];
        if (line.every(([longitude]) => longitude > 180)) return [{ ...road, line: line.map(([longitude, latitude]) => [wrap(longitude), latitude]) }];
        const cutAt = line.findIndex(([longitude]) => longitude > 180);
        const [before, after] = [line[cutAt - 1], line[cutAt]];
        const middle = before[1] + ((180 - before[0]) / (after[0] - before[0])) * (after[1] - before[1]);
        return [
          { ...road, line: [...line.slice(0, cutAt), [180, middle]] },
          { ...road, oid: road.oid + 1000, line: [[-180, middle], ...line.slice(cutAt).map(([longitude, latitude]): [number, number] => [wrap(longitude), latitude])] },
        ];
      });
      const crashes = townCrashes(west, south).map((row) => ({ ...row, longitude: wrap(row.longitude) }));
      const service = censusRoadService({ roads });
      await served(service, async () => {
        const direct = await finish(roadCellTable(), crashes);
        expect(direct).toMatchObject({ method: "road_segments", crashesNotLookedUp: 0 });
        expect(direct.crashesPlaced).toBeGreaterThan(30);
        // Every crash is on its truly nearest road, checked against the whole source.
        const all = roads.map((road) => ({ geometry: { type: "LineString" as const, coordinates: road.line! } }));
        const near = crashes.filter((row) => all.some((road) => distanceToRoadMeters(row.longitude, row.latitude, road) <= 50));
        expect(direct.crashesPlaced).toBe(near.length);

        for (const [seed, size] of [[1, 1], [2, 3], [3, 7], [4, 20], [5, 59]]) {
          const random = randomFrom(seed);
          const table = roadCellTable();
          const order = shuffled(crashes, random);
          for (let start = 0; start < order.length; start += size) await rank(table, order.slice(start, start + size));
          expect(shown(await finish(table, crashes)), `pulls of ${size}`).toBe(shown(direct));
          expect(shown(await finish(table, shuffled(crashes, random)))).toBe(shown(direct));
        }

        // Two views at once, on overlapping parts, then the whole.
        const shared = roadCellTable();
        await Promise.all([rank(shared, crashes.slice(0, 40)), rank(shared, crashes.slice(20)), rank(shared, crashes)]);
        expect(shown(await finish(shared, crashes))).toBe(shown(direct));
      });
    }, 60_000);

  it("keep a finished ranking when another pull adds a road nearby, or the service changes a road", async () => {
    const service = censusRoadService({ roads: [] });
    await served(service, async () => {
      const table = roadCellTable();
      const crashes = [crash("one", -120.498, 39.501)];
      const before = await rank(table, crashes);
      expect(before).toMatchObject({ method: "grid_cells", crashesNotLookedUp: 0, crashesPlaced: 1 });
      service.roads.push(
        { oid: 1, name: "Far", line: [[-120.482, 39.501], [-120.478, 39.501]] },
        { oid: 2, name: "Added later", line: [[-120.499, 39.501], [-120.497, 39.501]] },
      );
      expect(await rank(table, [crash("two", -120.48, 39.501)])).toMatchObject({ method: "road_segments", crashesPlaced: 1 });
      expect(await rank(table, crashes)).toEqual(before);
    });
  });

  it("read only their own cells, however many rows the project holds", async () => {
    const service = censusRoadService({ roads: town(-120.51, 39.49) });
    await served(service, async () => {
      const crashes = townCrashes(-120.51, 39.49);
      const small = roadCellTable();
      const direct = await finish(small, crashes);
      const big = roadCellTable([
        ...Array.from({ length: 99_501 }, (_, index) => ({
          project_id: PROJECT, source_id: "us-census-tiger-line-cache", source_vintage: "2026-01-01", cell: index, roads: [], confirmed_count: 0,
        })),
        ...small.rows(),
      ]);
      expect(await rank(big, crashes)).toEqual(direct);
      expect(big.reads.reduce((sum, read) => sum + read.returned, 0)).toBe(2 * small.rows().length);
      expect(big.reads.every((read) => read.filters.some(([column]) => column === "cell"))).toBe(true);
    });
  });
});

describe("a new Census edition", () => {
  const at = (id: string) => crash(id, -120.498, 39.501);
  const old: CensusRoad[] = [{ oid: 5, name: "Old", line: [[-120.5, 39.501], [-120.496, 39.501]] }];
  // The new edition gives the old road's number to another road and splits the street in two.
  const split: CensusRoad[] = [
    { oid: 5, name: "Elsewhere", line: [[-120.5, 39.5025], [-120.496, 39.5025]] },
    { oid: 6, name: "New", line: [[-120.5, 39.501], [-120.4981, 39.501]] },
    { oid: 7, name: "New", line: [[-120.4981, 39.501], [-120.496, 39.501]] },
  ];

  it("is never mixed with an older one, also when both are looked up at once", async () => {
    const table = roadCellTable();
    const [first, second] = [censusRoadService({ edition: "January 1, 2025", roads: old }), censusRoadService({ roads: split })];
    // The first view reads 2025 and waits. The second reads and stores 2026 over
    // the same cell. Then the first one stores 2025.
    let release = () => {};
    const held = new Promise<void>((resolve) => { release = resolve; });
    first.before = async (query) => { if (query) await held; };
    vi.stubGlobal("fetch", first.fetch);
    const started = rank(table, [at("a")]);
    await vi.waitFor(() => expect(first.queries.length).toBeGreaterThan(0));
    const newer = await served(second, () => rank(table, [at("a")]));
    release();
    // The first view is wholly 2025. The next one, whoever opens it, is wholly 2026.
    const older = await started;
    expect(older.roadSources).toEqual(["U.S. Census TIGER/Line roads 2025-01-01"]);
    expect(older.segments.map((segment) => segment.label)).toEqual(["Old"]);
    expect(await served(second, () => rank(table, [at("a")]))).toEqual(newer);
    expect(newer.roadSources).toEqual(["U.S. Census TIGER/Line roads 2026-01-01"]);
    expect(newer.segments.map((segment) => segment.label)).toEqual(["New"]);
    expect(newer.roadMilesReviewed).toBeLessThan(0.45);
    expect(table.rows().map((row) => row.source_vintage).sort()).toEqual(["2025-01-01", "2026-01-01"]);
    // The same as if 2025 had never been looked up.
    expect(newer).toEqual(await served(second, () => rank(roadCellTable(), [at("a")])));
  });

  it("is used only once it covers every place, and the rest is named until then", async () => {
    const places = [at("a"), crash("b", -120.3, 39.501), crash("c", -120.1, 39.501)];
    const more = [...places, crash("d", -120.4, 39.501)];
    const lines = (name: string): CensusRoad[] => more.map((place, index) => ({
      oid: index + 1, name, line: [[place.longitude - 0.002, place.latitude], [place.longitude + 0.002, place.latitude]],
    }));
    const table = roadCellTable();
    await served(censusRoadService({ edition: "January 1, 2025", roads: lines("Old") }), () => rank(table, places));
    const next = censusRoadService({ roads: lines("New") });
    next.fail = ({ rings }) => rings.some((ring) => ring[0][0] > -120.2);
    const partly = await served(next, () => rank(table, places));
    // Two of three places are known in 2026. The complete 2025 list still stands.
    expect(partly).toMatchObject({ crashesPlaced: 3, crashesNotLookedUp: 0, roadSources: ["U.S. Census TIGER/Line roads 2025-01-01"] });
    // A fourth place exists in 2026 only, so 2025 and 2026 cover three each and the newer one wins.
    const four = await served(next, () => rank(table, more));
    expect(four).toMatchObject({ crashesPlaced: 3, crashesNotLookedUp: 1, roadSources: ["U.S. Census TIGER/Line roads 2026-01-01"] });
    expect(describeHighInjuryNetworkCoverage(four)).toContain("1 more crash is not on this list yet because the roads near it are not looked up. Open Safety to look up more.");
    // The Safety page has a button for it, so its own sentence does not send the reader to Safety.
    expect(describeHighInjuryNetworkCoverage(four, "")).not.toContain("Open Safety");
    next.fail = () => false;
    expect(await served(next, () => rank(table, more))).toMatchObject({ crashesPlaced: 4, crashesNotLookedUp: 0 });
  });

  it("that is published during a lookup saves nothing from that lookup", async () => {
    const service = censusRoadService({ edition: "January 1, 2025", roads: old });
    service.before = async (query) => { if (query && !query.countOnly) service.edition = "January 1, 2026"; };
    const table = roadCellTable();
    expect(await served(service, () => rank(table, [at("a")]))).toMatchObject({ method: "grid_cells", crashesNotLookedUp: 1 });
    expect(table.rows()).toEqual([]);
  });
});

describe("which road a crash is on", () => {
  // Two lines of the same name, ends and number of points, with different middles.
  const loop: CensusRoad[] = [
    { oid: 1, name: "Loop", line: [[-120.499, 39.5], [-120.498, 39.501], [-120.497, 39.5]] },
    { oid: 2, name: "Loop", line: [[-120.499, 39.5], [-120.498, 39.499], [-120.497, 39.5]] },
  ];

  it("does not depend on the order the service lists two lines that share their ends", async () => {
    const crashes = [crash("north", -120.498, 39.501), crash("south", -120.498, 39.499)];
    const one = await served(censusRoadService({ roads: loop }), () => rank(roadCellTable(), crashes));
    const other = await served(censusRoadService({ roads: [{ ...loop[1], oid: 1 }, { ...loop[0], oid: 2 }] }), () => rank(roadCellTable(), crashes));
    expect(one.crashesPlaced).toBe(2);
    expect(new Set(one.segments.map((segment) => segment.id)).size).toBe(2);
    expect(other).toEqual(one);
  });

  it("treats two lines as one road only when every vertex is the same to six decimals", async () => {
    const loop = (oid: number, bend: number): CensusRoad => ({ oid, name: "Loop", line: [[-120.5, 39.501], [-120.4975, 39.5012 + bend], [-120.495, 39.501]] });
    for (const [bend, roads] of [[0.0000004, 1], [0.000001, 2]]) {
      const service = censusRoadService({ roads: [loop(1, 0), loop(2, bend)] });
      expect((await served(service, () => view(roadCellTable(), [crash("one", -120.4975, 39.501)]))).roads).toHaveLength(roads);
    }
  });

  it("is found on the other side of 180 degrees", async () => {
    const service = censusRoadService({ roads: [{ oid: 1, name: "Date Line Rd", line: [[-179.9998, 51.999], [-179.9998, 52.001]] }] });
    const across = await served(service, () => rank(roadCellTable(), [crash("east", 179.9998, 52)]));
    expect(across).toMatchObject({ crashesPlaced: 1, segments: [{ label: "Date Line Rd" }] });
    expect(distanceToRoadMeters(179.9998, 52, { geometry: { type: "LineString", coordinates: [[-179.9998, 51.999], [-179.9998, 52.001]] } })).toBeCloseTo(27.38, 1);
  });

  // A review found the crash on the farther road: no vertex of Across lies in the box around the crash.
  it.each([["east", 1], ["west", -1]])("is one that crosses 180 degrees, read near the crash, whole or for a place: %s", async (_side, side) => {
    const service = censusRoadService({ roads: [
      { oid: 1, name: "Across", line: [[179.993 * side, 52], [-179.999 * side, 52]] },
      { oid: 2, name: "Other", line: [[179.996 * side, 52.0003], [179.998 * side, 52.0003]] },
    ] });
    const crashes = [crash("one", 179.997 * side, 52)];
    await served(service, async () => {
      const table = roadCellTable();
      const near = await rank(table, crashes);
      expect(near).toMatchObject({ crashesPlaced: 1, crashesNotLookedUp: 0, segments: [{ label: "Across", crashCount: 1 }] });
      expect((await view(table, crashes, crashes)).roads.map((road) => road.id)).toEqual((await view(table, crashes)).roads.map((road) => road.id));
      table.functionInstalled = false;
      expect(await rank(table, crashes)).toEqual(near);
    });
  });

  it("is not guessed while its surroundings are not looked up", async () => {
    // Only the farther of two parallel roads is known, from the next cell.
    const service = censusRoadService({ roads: [
      { oid: 1, name: "Main", line: [[-120.503, 39.5007], [-120.493, 39.5007]] },
      { oid: 2, name: "Parallel", line: [[-120.4985, 39.501], [-120.4975, 39.501]] },
    ] });
    const table = roadCellTable();
    const [asked, wanted] = [crash("asked", -120.5021, 39.5007), crash("wanted", -120.498, 39.501)];
    await served(service, async () => {
      await rank(table, [asked]);
      service.fail = () => true;
      const waiting = await rank(table, [asked, wanted]);
      expect(waiting).toMatchObject({ crashesPlaced: 1, crashesNotLookedUp: 1 });
      expect(waiting.segments[0].crashCount).toBe(1);
      service.fail = () => false;
      const done = await rank(table, [asked, wanted]);
      expect(done.segments.map((segment) => segment.label).sort()).toEqual(["Main", "Parallel"]);
    });
  });
});

describe("an answer that is not whole", () => {
  const wanted = [crash("one", -120.498, 39.501)];
  const main: CensusRoad = { oid: 1, name: "Main", line: [[-120.5, 39.501], [-120.496, 39.501]] };

  it.each([
    ["the count says two and one road comes back", (service: Service) => { service.count = (real, layer) => (layer === 2 ? real + 1 : real); }],
    ["a named road has no line", (service: Service) => { service.roads.push({ oid: 3, name: "No line", line: null }); }],
    ["a layer does not answer", (service: Service) => { service.fail = ({ layer }) => layer === 1; }],
    ["the count is not a number", (service: Service) => { service.count = () => Number.NaN; }],
  ])("is not stored: %s", async (_case, spoil) => {
    const service = censusRoadService({ roads: [main] });
    spoil(service);
    const table = roadCellTable();
    const network = await served(service, () => rank(table, wanted));
    expect(table.rows()).toEqual([]);
    expect(network).toMatchObject({ method: "grid_cells", crashesNotLookedUp: 1 });
    expect(describeHighInjuryNetworkCoverage(network)).toContain("Road names are not available yet for 1 of these crashes, so this list can change. Open Safety to look up more.");
  });

  // The nearer road is the one the answer spoils. Storing the rest would put the crash on the farther road.
  const nearAndFar: CensusRoad[] = [
    { oid: 1, name: "Near", line: [[-120.5, 39.50101], [-120.496, 39.50101]] },
    { oid: 2, name: "Far", line: [[-120.5, 39.5013], [-120.496, 39.5013]] },
  ];

  it.each(ANSWERS_THAT_ARE_NOT_WHOLE)("leaves the crash waiting, never on the farther road: %s", async (_case, spoil) => {
    const service = censusRoadService({ roads: nearAndFar });
    spoil(service);
    const table = roadCellTable();
    expect(await served(service, () => rank(table, wanted))).toMatchObject({ method: "grid_cells", crashesNotLookedUp: 1 });
    expect(table.rows()).toEqual([]);
    // The next whole answer puts it on the nearer one.
    const whole = await served(censusRoadService({ roads: nearAndFar }), () => rank(table, wanted));
    expect(whole).toMatchObject({ crashesNotLookedUp: 0, segments: [{ label: "Near", crashCount: 1 }] });
  });

  it("is told apart from a road that has no name", async () => {
    const service = censusRoadService({ roads: [{ ...nearAndFar[0], name: " " }, nearAndFar[1]] });
    expect(await served(service, () => rank(roadCellTable(), wanted))).toMatchObject({ crashesNotLookedUp: 0, segments: [{ label: "Far" }] });
  });

  it("reads differently from a finished search that found no road", async () => {
    const empty = await served(censusRoadService({ roads: [] }), () => rank(roadCellTable(), wanted));
    expect(describeHighInjuryNetworkCoverage(empty)).toContain("Census road files show no named road near these crashes.");
    const table = roadCellTable();
    table.writeError = { message: "write failed" };
    const unsaved = await served(censusRoadService({ roads: [main] }), () => rank(table, wanted));
    expect(unsaved).toMatchObject({ method: "grid_cells", crashesNotLookedUp: 1 });
    expect(describeHighInjuryNetworkCoverage(unsaved)).toContain("not available yet for 1");
  });

  it("does not stop the other places, and is asked again by the next view", async () => {
    const crashes = Array.from({ length: 40 }, (_, index) => crash(`c${index}`, -120.498 + index * 0.02, 39.501));
    const service = censusRoadService({ roads: crashes.map((row, index) => ({
      oid: index + 1, name: `Road ${index}`, line: [[row.longitude - 0.002, 39.501], [row.longitude + 0.002, 39.501]],
    })) });
    const bad = crashes[7];
    service.fail = ({ rings }) => rings.some((ring) => ring[0][0] < bad.longitude && ring[2][0] > bad.longitude);
    await served(service, async () => {
      const table = roadCellTable();
      expect(await finish(table, crashes, 6)).toMatchObject({ crashesPlaced: 39, crashesNotLookedUp: 1 });
      service.fail = () => false;
      expect(await rank(table, crashes)).toMatchObject({ crashesPlaced: 40, crashesNotLookedUp: 0 });
    });
  });
});

describe("how much one view asks", () => {
  it("moves forward each time when the places hold more roads than one request reads", async () => {
    fullFirstGroup();
    const crashes = Array.from({ length: 64 }, (_, index) => crash(`c${index}`, -120.498 + 0.012 * index, 39.501));
    const roads: CensusRoad[] = Array.from({ length: 16_384 }, (_, index) => {
      const { longitude } = crashes[index % 64];
      const latitude = 39.5005 + (index / 16_384) * 0.001;
      return { oid: index + 1, name: `Road ${index}`, line: [[longitude - 0.0005, latitude], [longitude + 0.0005, latitude]] };
    });
    const service = censusRoadService({ roads });
    await served(service, async () => {
      const table = roadCellTable();
      let left = 64;
      for (let turn = 0; turn < 10 && left > 0; turn += 1) {
        const sent = service.queries.length;
        const network = await rank(table, crashes);
        expect(service.queries.length - sent).toBeLessThanOrEqual(40);
        expect(network.crashesNotLookedUp!).toBeLessThan(left);
        left = network.crashesNotLookedUp!;
      }
      expect(left).toBe(0);
      // Sixteen cells hold 4,096 roads, so they are only counted together and read in smaller groups.
      // A denser place then cannot use up a whole view on one request group.
      expect(service.queries.some(({ rings, countOnly }) => countOnly && rings.length === 16)).toBe(true);
      expect(service.queries.every(({ rings, countOnly }) => countOnly || rings.length * 256 <= 4_000)).toBe(true);
    });
  }, 60_000);

  it("asks nothing once the current edition is stored, and stops early when the service is down", async () => {
    const service = censusRoadService({ roads: town(-120.51, 39.49) });
    const crashes = townCrashes(-120.51, 39.49, 20);
    await served(service, async () => {
      const table = roadCellTable();
      await finish(table, crashes);
      const [sent, editions] = [service.queries.length, service.editionReads];
      await rank(table, crashes);
      expect(service.queries.length).toBe(sent);
      expect(service.editionReads).toBe(editions + 1);
    });
    const down = censusRoadService({ roads: [] });
    down.fail = () => true;
    await served(down, () => rank(roadCellTable(), Array.from({ length: 300 }, (_, index) => crash(`d${index}`, -120 + index * 0.02, 39.5))));
    // Eight groups, three counts each.
    expect(down.queries.length).toBe(24);
  });

  it("keeps what was answered when time runs out", async () => {
    fullFirstGroup();
    const service = censusRoadService({ roads: [] });
    const cells = Array.from({ length: 200 }, (_, index) => roadCell({ longitude: -120 + index * 0.02, latitude: 39.5 })!);
    // The first group, a quarter of the cells, answers; after it every query hangs until it is stopped.
    service.before = (query, signal) => !query || service.queries.length <= 3 ? Promise.resolve()
      : new Promise((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason)));
    const started = Date.now();
    const lookup = await lookUpUsRoadCells(() => cells, { fetcher: service.fetch, passMilliseconds: 1_000 });
    expect(Date.now() - started).toBeLessThan(1_500);
    expect(lookup?.cells.size).toBe(50);
  });
});

describe("a slow road service", () => {
  it("keeps the answered cells when reading the edition takes a tenth of the time each", async () => {
    fullFirstGroup();
    const service = censusRoadService({ roads: [] });
    const cells = Array.from({ length: 200 }, (_, index) => roadCell({ longitude: -120 + index * 0.02, latitude: 39.5 })!);
    service.before = (query, signal) => !query ? new Promise((resolve, reject) => {
      const answer = setTimeout(resolve, 200);
      signal!.addEventListener("abort", () => { clearTimeout(answer); reject(signal!.reason); });
    }) : service.queries.length <= 3 ? Promise.resolve()
      : new Promise((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason)));
    const started = Date.now();
    const lookup = await lookUpUsRoadCells(() => cells, { fetcher: service.fetch, passMilliseconds: 2_000 });
    expect(lookup?.cells.size).toBe(50);
    // The whole pass, closing read included, stays inside its limit.
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});

describe("a view without a project", () => {
  const place = crash("one", -120.498, 39.501);
  const roads: CensusRoad[] = [{ oid: 1, name: "Main", line: [[-120.5, 39.501], [-120.496, 39.501]] }];
  const name = async (places: Crash[]) => {
    const roadView = await loadRoadView(roadCellTable(), null, { crashes: [], places }, { lookUp: { service: () => { throw new Error("nothing is saved"); }, warn: () => {} } });
    return roadView!.nameNear(place);
  };

  it("names its places and asks the service once for the same places", async () => {
    const service = censusRoadService({ roads });
    await served(service, async () => {
      expect(await name([place])).toMatchObject({ status: "matched", name: "Main", vintage: "2026-01-01" });
      const sent = service.queries.length + service.editionReads;
      expect(await name([place])).toMatchObject({ status: "matched", name: "Main", vintage: "2026-01-01" });
      expect(service.queries.length + service.editionReads).toBe(sent);
    });
  });

  it("shows a partial answer and asks again for it", async () => {
    const service = censusRoadService({ roads });
    service.fail = ({ rings }) => rings.some((ring) => ring[0][0] > -120.4);
    const places = [place, crash("two", -120.3, 39.501)];
    await served(service, async () => {
      expect(await name(places)).toMatchObject({ name: "Main" });
      const sent = service.queries.length;
      expect(await name(places)).toMatchObject({ name: "Main" });
      expect(service.queries.length).toBeGreaterThan(sent);
    });
  });
});

describe("a stored row whose roads cannot be read", () => {
  it("is removed, counted as not looked up, and asked for again by the next view", async () => {
    const service = censusRoadService({ roads: [{ oid: 1, name: "Main", line: [[-120.5, 39.501], [-120.496, 39.501]] }] });
    const crashes = [crash("one", -120.498, 39.501), crash("two", -120.48, 39.501)];
    const table = roadCellTable();
    await served(service, async () => {
      const whole = await rank(table, crashes);
      const broken = roadCellTable(table.rows().map((row, index) => (index === 0 ? { ...row, roads: [{ label: "old shape" }] } : row)));
      expect(await rank(broken, crashes)).toMatchObject({ crashesNotLookedUp: 1 });
      expect(broken.rows()).toHaveLength(1);
      expect(await rank(broken, crashes)).toEqual(whole);
    });
  });
});

describe("the map cells", () => {
  it("hold every road within 150 meters of their points, wherever the point is", () => {
    const random = randomFrom(9);
    for (let turn = 0; turn < 4_000; turn += 1) {
      const longitude = turn % 4 === 0 ? 180 - random() * 0.004 : random() * 360 - 180;
      const latitude = random() * 140 - 70;
      const [bearing, meters] = [random() * 2 * Math.PI, random() * 150];
      const x = longitude + (meters * Math.sin(bearing)) / (111_195 * Math.cos((latitude * Math.PI) / 180));
      const near: [number, number] = [x > 180 ? x - 360 : x < -180 ? x + 360 : x, latitude + (meters * Math.cos(bearing)) / 111_195];
      const line: [number, number][] = [near, [near[0], near[1] + 0.02]];
      expect(lineTouchesRoadCell(line, roadCell({ longitude, latitude })!), `${longitude}, ${latitude}`).toBe(true);
    }
    const cell = roadCell({ longitude: -120.4975, latitude: 39.5025 })!;
    expect(lineTouchesRoadCell([[-120.49, 39.4], [-120.49, 39.6]], cell)).toBe(false);
    // A long line that only passes through has no point inside.
    expect(lineTouchesRoadCell([[-121, 39.5025], [-120, 39.5025]], cell)).toBe(true);
  });

  it("are asked for with outlines inside 180 degrees that do not meet each other", () => {
    const east = roadCell({ longitude: 179.9999, latitude: 52 })!;
    const west = roadCell({ longitude: -179.9999, latitude: 52 })!;
    expect(roadCellsMeet(east, west)).toBe(true);
    expect(roadCellRings(east)).toHaveLength(2);
    for (const [x] of [...roadCellRings(east), ...roadCellRings(west)].flat()) expect(Math.abs(x)).toBeLessThanOrEqual(180);
    expect(roadCell({ longitude: 180, latitude: 52 })).toBe(roadCell({ longitude: -180, latitude: 52 }));
    expect(roadCell({ longitude: Number.NaN, latitude: 52 })).toBeNull();
  });
});

describe("the name of a place", () => {
  // A road the planner's model knows, 33 meters away. A nearer Census road may still turn up.
  const place = crash("one", -120.498, 39.501);
  const model: SafetyRoadContextFeature = {
    id: "model:1", name: "Model road", sourceId: "osm-network-cache", sourceLabel: "Model network", vintage: "2024-01-01",
    geometry: { type: "LineString", coordinates: [[-120.5, 39.5013], [-120.496, 39.5013]] },
  };
  const roads: CensusRoad[] = [{ oid: 1, name: "Main", line: [[-120.5, 39.50101], [-120.496, 39.50101]] }];

  it("is not the nearest known road until its own surroundings are looked up", async () => {
    const service = censusRoadService({ roads });
    service.fail = () => true;
    const table = roadCellTable();
    const waiting = await served(service, () => view(table, [], [place]));
    expect(waiting.nameNear(place, [model])).toEqual({ status: "unavailable", reason: "not_looked_up" });
    expect(describeMissingRoadName(waiting.nameNear(place, [model]))).toBe("Road name not looked up yet. The coordinates are the source location.");
    expect(describeRoadNames(waiting, 1)).toBe(
      "Road names are not looked up yet for 1 place. A place takes the name of the nearest named road within 150 meters. A place without one keeps its coordinates.",
    );
    service.fail = () => false;
    const done = await served(service, () => view(table, [], [place]));
    expect(done.nameNear(place, [model])).toMatchObject({ status: "matched", name: "Main" });
    expect(describeRoadNames(done, 1)).not.toContain("not looked up");
    // Looked up, and Census has none: the model's road is the nearest one.
    const none = await served(censusRoadService({ roads: [] }), () => view(roadCellTable(), [], [place]));
    expect(none.nameNear(place, [model])).toMatchObject({ status: "matched", name: "Model road" });
  });
});

describe("reading the stored cells", () => {
  /** Crashes in cells of their own, each beside its own road, with a second road far off in the same cell. */
  const spread = (count: number) => Array.from({ length: count }, (_, index) =>
    crash(`c${String(index).padStart(4, "0")}`, -120.4975 + (index % 100) * 0.005, 39.5025 + Math.floor(index / 100) * 0.005));
  const storedFor = (crashes: readonly Crash[]) => crashes.map((row, index) => ({
    project_id: PROJECT, source_id: "us-census-tiger-line-cache", source_vintage: "2026-01-01", cell: roadCell(row)!, confirmed_count: 2,
    roads: [["a", 0], ["b", 0.0024]].map(([mark, up]) => ({
      id: `road:${String(index).padStart(15, "0")}${mark}:0`, name: `Road ${index}${mark}`, meters: 86,
      line: [[row.longitude - 0.0005, row.latitude + (up as number)], [row.longitude + 0.0005, row.latitude + (up as number)]],
    })),
  }));
  const names = (roads: Awaited<ReturnType<typeof view>>) => roads.roads.map((road) => road.name).sort();

  it("opens at most six requests at once and gets the roads beside the crashes only", async () => {
    const crashes = spread(1_500);
    const table = roadCellTable(storedFor(crashes));
    const found = (await loadRoadView(table, PROJECT, { crashes }))!;
    expect(names(found)).toEqual(crashes.map((_, index) => `Road ${index}a`).sort());
    expect(crashes.some(found.isPending)).toBe(false);
    expect(table.mostOpen).toBe(6);
    expect(table.reads.filter((read) => read.columns === "safety_road_cells_near_points")).toHaveLength(15);
    expect(table.reads.some((read) => read.columns === "cell, roads")).toBe(false);
  });

  it("finds every stored cell of two editions from a server that sends one row at a time", async () => {
    const cells = Array.from({ length: 250 }, (_, index) => crash(`c-${index}`, -120.4975 + index * 0.02, 39.501));
    const table = roadCellTable(["2025-01-01", "2026-01-01"].flatMap((source_vintage) => cells.map((place) => ({
      project_id: PROJECT, source_id: "us-census-tiger-line-cache", source_vintage, cell: roadCell(place)!, roads: [], confirmed_count: 0,
    }))));
    table.rowLimit = 1;
    const read = await loadRoadView(table, PROJECT, { crashes: cells });
    expect(read).toMatchObject({ edition: "2026-01-01" });
    expect(cells.some(read!.isPending)).toBe(false);
  });

  it("saves nothing for a view that was cancelled after its lookup finished", async () => {
    const service = censusRoadService({ roads: [{ oid: 1, name: "Main", line: [[-120.5, 39.501], [-120.496, 39.501]] }] });
    const table = roadCellTable();
    const caller = new AbortController();
    // The third edition read is the last request of a lookup.
    service.before = async (query) => { if (!query && service.editionReads === 3) caller.abort(); };
    const crashes = [crash("one", -120.498, 39.501)];
    await served(service, () => loadRoadView(table, PROJECT, { crashes }, { lookUp: { service: () => table, warn: () => {}, signal: caller.signal } }));
    expect(service.editionReads).toBe(3);
    expect(table.rows()).toEqual([]);
  });

  it("asks for the rest when a reply is cut short, with or without the function", async () => {
    const crashes = spread(120);
    for (const functionInstalled of [true, false]) {
      const table = roadCellTable(storedFor(crashes));
      Object.assign(table, { functionInstalled, rowLimit: 30 });
      const found = (await loadRoadView(table, PROJECT, { crashes }))!;
      expect(found.roads).toHaveLength(120);
      expect(crashes.some(found.isPending)).toBe(false);
    }
  });

  it("gives the same ranking before the function is installed", async () => {
    const service = censusRoadService({ roads: town(-120.51, 39.49) });
    const crashes = townCrashes(-120.51, 39.49);
    await served(service, async () => {
      const table = roadCellTable();
      const network = await finish(table, crashes);
      table.functionInstalled = false;
      expect(shown(await rank(table, crashes))).toBe(shown(network));
      // Any other error from the function is a failed read.
      table.functionInstalled = true;
      const rpc = table.rpc;
      table.rpc = async () => ({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } });
      expect(await loadRoadView(table, PROJECT, { crashes })).toBeNull();
      // So is an answer that leaves a cell out: it waits, it is not a cell without roads.
      table.rpc = async (name, given) => {
        const answer = await rpc(name, given);
        return { data: answer.data!.slice(1), error: null };
      };
      const short = await loadRoadView(table, PROJECT, { crashes });
      expect(crashes.some(short!.isPending)).toBe(true);
      // And one that says a cell is no longer stored.
      table.rpc = async (name, given) => {
        const answer = await rpc(name, given);
        return { data: answer.data!.map((row, index) => (index === 0 ? { ...row, complete: false, roads: [] } : row)), error: null };
      };
      const gone = await loadRoadView(table, PROJECT, { crashes });
      expect(crashes.some(gone!.isPending)).toBe(true);
    });
  });
});

describe("before the table is installed", () => {
  it("ranks on squares and says road names are not set up, without asking the service or offering another try", async () => {
    const service = censusRoadService({ roads: town(-120.51, 39.49) });
    const table = roadCellTable();
    table.readError = { message: "Could not find the table 'public.safety_road_cells' in the schema cache", code: "PGRST205" };
    const network = await served(service, () => rank(table, [crash("one", -120.498, 39.501)]));
    expect(network).toMatchObject({ method: "grid_cells", crashesPlaced: 1, crashesNotLookedUp: 1 });
    expect(network.lookUpBlocked).toBe("not_installed");
    expect(describeHighInjuryNetworkCoverage(network)).toContain("The roads near 1 of 1 crash are not looked up yet. Road names are not set up on this site yet.");
    expect(describeHighInjuryNetworkCoverage(network)).not.toMatch(/Open Safety|look up more|can change/i);
    expect(service.queries.length + service.editionReads).toBe(0);
    expect(describeRoadNames(await served(service, () => view(table, [], [crash("one", -120.498, 39.501)])), 0))
      .toBe("Road names are not looked up yet for 1 place. Road names are not set up on this site yet.");
    // Any other error is a failed read, not an absence.
    table.readError = { message: "permission denied" };
    expect(await served(service, () => loadRoadView(table, PROJECT, { crashes: [crash("one", -120.498, 39.501)] }))).toBeNull();
  });
});
