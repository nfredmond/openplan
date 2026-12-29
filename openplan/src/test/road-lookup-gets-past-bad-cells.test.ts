/**
 * ONE PLACE THAT NEVER ANSWERS MUST NOT HIDE THE REST, visit after visit.
 *
 * Nothing is remembered about a cell that failed, so a pass has to get past it
 * by itself. These run the real lookup with its own time limits. Only the clock
 * is simulated, so many starting points can be tried.
 *
 * Blind category: how often the live service fails, and how slow it is.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { roadCell } from "@/lib/safety/road-cell-grid";
import { lookUpUsRoadCells } from "@/lib/safety/us-road-context-adapter";
import { censusRoadService } from "./helpers/road-cells";

type Service = ReturnType<typeof censusRoadService>;
type Query = Service["queries"][number];

/** Cells far enough apart to share a request. */
const cellsInARow = (count: number) =>
  Array.from({ length: count }, (_, index) => roadCell({ longitude: -120 + (index % 100) * 0.02, latitude: 39.5 + Math.floor(index / 100) * 0.02 })!);
const holds = (query: Query, cells: ReadonlySet<number>) => query.rings.some((ring) => {
  const [xs, ys] = [ring.map(([x]) => x), ring.map(([, y]) => y)];
  return cells.has(roadCell({ longitude: (Math.min(...xs) + Math.max(...xs)) / 2, latitude: (Math.min(...ys) + Math.max(...ys)) / 2 })!);
});
/** Wait until the caller gives up. */
const hang = (signal: AbortSignal | null) => new Promise<void>((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason)));

/** Take this long to answer, unless the caller gives up first. */
const takes = (milliseconds: number, signal: AbortSignal | null) => Promise.race([new Promise<void>((resolve) => setTimeout(resolve, milliseconds)), hang(signal)]);

/** Finish a lookup, moving the clock only when nothing else is left to do. */
async function finished<T>(work: Promise<T>): Promise<T> {
  let done = false;
  void work.finally(() => { done = true; });
  while (!done) await vi.advanceTimersByTimeAsync(50);
  return work;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(AbortSignal, "timeout").mockImplementation((milliseconds) => {
    // The real one refuses part of a millisecond.
    if (!Number.isInteger(milliseconds)) throw new RangeError("milliseconds must be a whole number");
    const clock = new AbortController();
    setTimeout(() => clock.abort(new DOMException("Timed out", "TimeoutError")), milliseconds);
    return clock.signal;
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Repeatable random numbers, spread evenly also from one to the next. */
function randomFrom(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const STARTS = Array.from({ length: 25 }, (_, index) => (index + 0.5) / 25);

describe("a place the road service cannot answer for", () => {
  it("costs one view its own group, not the other 63 cells, when it never answers", async () => {
    const cells = cellsInARow(64);
    const bad = new Set(cells.slice(0, 1));
    const found: number[] = [];
    for (const start of STARTS) {
      vi.spyOn(Math, "random").mockReturnValue(start);
      const service = censusRoadService({ roads: [] });
      service.before = async (query, signal) => { if (query && holds(query, bad)) await hang(signal); };
      const began = Date.now();
      const lookup = await finished(lookUpUsRoadCells(() => cells, { fetcher: service.fetch }));
      expect(Date.now() - began).toBeLessThanOrEqual(12_000);
      expect(lookup!.cells.has(cells[0])).toBe(false);
      found.push(lookup!.cells.size);
    }
    expect(Math.min(...found)).toBeGreaterThanOrEqual(48);
  });

  it("leaves nothing but itself waiting after a few views", async () => {
    const cells = cellsInARow(64);
    const bad = new Set(cells.slice(0, 1));
    const service = censusRoadService({ roads: [] });
    service.before = async (query, signal) => { if (query && holds(query, bad)) await hang(signal); };
    const known = new Set<number>();
    let views = 0;
    while (known.size < 63 && views < 10) {
      const lookup = await finished(lookUpUsRoadCells(() => cells.filter((cell) => !known.has(cell)), { fetcher: service.fetch }));
      for (const cell of lookup?.cells.keys() ?? []) known.add(cell);
      views += 1;
    }
    expect(known.size).toBe(63);
    expect(views).toBeLessThanOrEqual(3);
  });

  /** The cells known after each of some views, each view starting from a place of its own. */
  async function visits(service: Service, cells: readonly number[], count: number, seed: number) {
    vi.spyOn(Math, "random").mockImplementation(randomFrom(seed * 7_919));
    const known = new Set<number>();
    const after: number[] = [];
    for (let view = 0; view < count; view += 1) {
      const sent = service.queries.length + service.editionReads;
      const lookup = await finished(lookUpUsRoadCells(() => cells.filter((cell) => !known.has(cell)), { fetcher: service.fetch }));
      expect(service.queries.length + service.editionReads - sent).toBeLessThanOrEqual(40);
      for (const cell of lookup?.cells.keys() ?? []) known.add(cell);
      after.push(known.size);
    }
    return { known, after };
  }

  // One view gives up after eight failures, so it walks past 512 cells at most. Only another starting place gets past 768.
  it.each([[320, 256, 25], [1_024, 768, 8]])("does not hide the last of %i cells when the first %i all fail at once", async (count, failing, seeds) => {
    const cells = cellsInARow(count);
    const bad = new Set(cells.slice(0, failing));
    for (let seed = 1; seed <= seeds; seed += 1) {
      const service = censusRoadService({ roads: [] });
      service.fail = (query) => holds(query, bad);
      const { after } = await visits(service, cells, 14, seed);
      expect(after[13], `seed ${seed}: ${after.join(" ")}`).toBeGreaterThan(16);
    }
  });

  // Every group that touches one of the first 128 cells is counted as too large, also a group of one.
  // Chance alone holds about one run in 100 back for six views, and none of 400 for ten.
  it("does not spend every view on places that hold too many roads", async () => {
    const cells = cellsInARow(320);
    const crowded = new Set(cells.slice(0, 128));
    for (let seed = 1; seed <= 25; seed += 1) {
      const service = censusRoadService({ roads: [] });
      service.fail = (query) => { service.count = (real, layer) => (layer === 2 && holds(query, crowded) ? 4_001 : real); return false; };
      const { after } = await visits(service, cells, 10, seed);
      expect(after[9], `seed ${seed}: ${after.join(" ")}`).toBeGreaterThan(150);
    }
  });

  it("gets through a dense city, where 64 cells always hold too many roads", async () => {
    const cells = cellsInARow(640);
    const service = censusRoadService({ roads: [] });
    // One hundred roads a cell, made up as they are asked for.
    let left = 0;
    service.fail = (query) => {
      if (query.countOnly && query.layer === 2) left = query.rings.length * 100;
      service.count = (_real, layer) => (layer === 2 ? left : 0);
      return false;
    };
    service.page = () => Array.from({ length: Math.min(1_000, left) }, () => {
      left -= 1;
      return { type: "Feature", id: left, properties: { NAME: "Main", OBJECTID: left }, geometry: { type: "LineString", coordinates: [[-120, 39], [-119.999, 39]] } };
    });
    const { after } = await visits(service, cells, 4, 1);
    // Six requests read a group of about 30 cells, so one view can finish six or so.
    expect(after[0], after.join(" ")).toBeGreaterThan(120);
    expect(after[3], after.join(" ")).toBeGreaterThan(560);
  });

  it("does not hide the rest of 320 cells when each of the first four groups of 64 holds one", async () => {
    const cells = cellsInARow(320);
    const bad = new Set([0, 64, 128, 192].map((index) => cells[index]));
    for (const start of STARTS) {
      vi.spyOn(Math, "random").mockReturnValue(start);
      const service = censusRoadService({ roads: [] });
      service.fail = (query) => holds(query, bad);
      const lookup = await finished(lookUpUsRoadCells(() => cells, { fetcher: service.fetch }));
      expect(lookup!.cells.size, `start ${start}`).toBeGreaterThan(80);
    }
  });

  it("finishes one place alone when a count and a page take most of the reading time together", async () => {
    const service = censusRoadService({ roads: [{ oid: 1, name: "Main", line: [[-120.001, 39.501], [-119.999, 39.501]] }] });
    service.before = (query, signal) => takes(query ? 3_500 : 0, signal);
    const lookup = await finished(lookUpUsRoadCells(() => cellsInARow(1), { fetcher: service.fetch }));
    expect([...lookup!.cells.values()].map(({ roads }) => roads.map((road) => road.name))).toEqual([["Main"]]);
  });

  // A count and a page take seven of the nine seconds, so a group needs more than two thirds of them.
  it.each([2, 5, 20, 64, 320])("moves on within a few views of %i places when each request takes 3.5 seconds", async (count) => {
    const cells = cellsInARow(count);
    const roads = cells.map((_, index) => {
      const [x, y] = [-120 + (index % 100) * 0.02, 39.5 + Math.floor(index / 100) * 0.02];
      return { oid: index + 1, name: "Main", line: [[x - 0.001, y], [x + 0.001, y]] as [number, number][] };
    });
    for (let seed = 1; seed <= 10; seed += 1) {
      const service = censusRoadService({ roads });
      service.before = (query, signal) => takes(query ? 3_500 : 0, signal);
      const { after } = await visits(service, cells, 6, seed);
      expect(after[5], `seed ${seed}: ${after.join(" ")}`).toBeGreaterThan(0);
    }
  });

  it("finishes some places in every few views when the service is too slow for a large group", async () => {
    const cells = cellsInARow(320);
    const service = censusRoadService({ roads: [] });
    // Seven seconds for more than 16 places, one second for fewer.
    service.before = (query, signal) => takes(query && query.rings.length > 16 ? 7_000 : query ? 1_000 : 0, signal);
    for (let seed = 1; seed <= 10; seed += 1) {
      const { after } = await visits(service, cells, 14, seed);
      expect(after[13], `seed ${seed}: ${after.join(" ")}`).toBeGreaterThan(16);
    }
  });

  it("is given up on when it alone holds too many roads", async () => {
    const cells = cellsInARow(8);
    const bad = new Set(cells.slice(0, 1));
    const service = censusRoadService({ roads: [] });
    service.fail = (query) => { service.count = (real, layer) => (layer === 2 && holds(query, bad) ? 9_000 : real); return false; };
    const lookup = await finished(lookUpUsRoadCells(() => cells, { fetcher: service.fetch }));
    expect([...lookup!.cells.keys()].sort()).toEqual(cells.slice(1).sort());
    // Its roads are never read, only counted.
    expect(service.queries.every(({ countOnly }) => countOnly)).toBe(true);
  });
});

describe("a cancelled view", () => {
  const main = { oid: 1, name: "Main", line: [[-120.001, 39.501], [-119.999, 39.501]] as [number, number][] };
  it.each([
    ["an edition read", (query: Query | null) => query === null],
    ["a count", (query: Query | null) => query?.countOnly === true],
    ["a page of roads", (query: Query | null) => query?.countOnly === false],
  ])("stops during %s, asks nothing more and returns nothing", async (_when, during) => {
    const service = censusRoadService({ roads: [main] });
    const caller = new AbortController();
    let sent = -1;
    let stopped = 0;
    service.before = async (query, signal) => {
      if (!during(query)) return;
      setTimeout(() => { sent = service.queries.length + service.editionReads; caller.abort(); }, 100);
      await hang(signal).catch((reason) => { stopped = Date.now(); throw reason; });
    };
    const began = Date.now();
    const lookup = await finished(lookUpUsRoadCells(() => cellsInARow(200), { fetcher: service.fetch, signal: caller.signal }));
    expect(lookup).toBeNull();
    expect(stopped - began).toBe(100);
    expect(service.queries.length + service.editionReads).toBe(sent);
  });
});

describe("what one view sends", () => {
  it("stops the other requests of a group as soon as one fails", async () => {
    const service = censusRoadService({ roads: [] });
    const stopped: number[] = [];
    service.before = async (query, signal) => {
      if (!query || query.layer === 1) return;
      await hang(signal).catch((reason) => { stopped.push(Date.now()); throw reason; });
    };
    service.fail = ({ layer }) => layer === 1;
    const began = Date.now();
    await finished(lookUpUsRoadCells(() => cellsInARow(1), { fetcher: service.fetch }));
    expect(stopped.map((at) => at - began)).toEqual([0, 0]);
  });

  it("stays within 40 requests with the edition reads among them", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.999);
    const service = censusRoadService({ roads: [] });
    const cells = cellsInARow(1_024);
    const lookup = await finished(lookUpUsRoadCells(() => cells, { fetcher: service.fetch }));
    expect(service.queries.length + service.editionReads).toBeLessThanOrEqual(40);
    expect(service.editionReads).toBe(3);
    expect(lookup!.cells.size).toBe(12 * 64);
  });
});
