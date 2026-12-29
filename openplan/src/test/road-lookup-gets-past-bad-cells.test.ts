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

/** Small repeatable random numbers. */
function randomFrom(seed: number) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return state / 0x7fffffff;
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
      const lookup = await finished(lookUpUsRoadCells(() => cells, service.fetch));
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
      const lookup = await finished(lookUpUsRoadCells(() => cells.filter((cell) => !known.has(cell)), service.fetch));
      for (const cell of lookup?.cells.keys() ?? []) known.add(cell);
      views += 1;
    }
    expect(known.size).toBe(63);
    expect(views).toBeLessThanOrEqual(3);
  });

  it("does not hide the last 64 of 320 cells when the first 256 all fail at once", async () => {
    const cells = cellsInARow(320);
    const bad = new Set(cells.slice(0, 256));
    for (const start of STARTS) {
      vi.spyOn(Math, "random").mockReturnValueOnce(start).mockImplementation(randomFrom(Math.round(start * 1_000)));
      const service = censusRoadService({ roads: [] });
      service.fail = (query) => holds(query, bad);
      const known = new Set<number>();
      const after: number[] = [];
      for (let views = 0; views < 6; views += 1) {
        const lookup = await finished(lookUpUsRoadCells(() => cells.filter((cell) => !known.has(cell)), service.fetch));
        for (const cell of lookup?.cells.keys() ?? []) known.add(cell);
        after.push(known.size);
      }
      // The first view gets there, and most are in after six. Without a record of
      // failures the last few of so many bad cells are found by chance.
      expect(after[0], `start ${start}`).toBeGreaterThan(0);
      expect(after[5], `start ${start}`).toBeGreaterThan(32);
    }
  });

  it("does not hide the rest of 320 cells when each of the first four groups of 64 holds one", async () => {
    const cells = cellsInARow(320);
    const bad = new Set([0, 64, 128, 192].map((index) => cells[index]));
    for (const start of STARTS) {
      vi.spyOn(Math, "random").mockReturnValue(start);
      const service = censusRoadService({ roads: [] });
      service.fail = (query) => holds(query, bad);
      const lookup = await finished(lookUpUsRoadCells(() => cells, service.fetch));
      expect(lookup!.cells.size, `start ${start}`).toBeGreaterThan(80);
    }
  });

  it("does not hold up the most important cells until everything else is done", async () => {
    const cells = cellsInARow(1_500);
    const bad = new Set(cells.slice(0, 1));
    const beside = cells.slice(1, 64);
    const found: number[] = [];
    for (let seed = 1; seed <= 10; seed += 1) {
      vi.spyOn(Math, "random").mockImplementation(randomFrom(seed * 7_919));
      const service = censusRoadService({ roads: [] });
      // Every answer takes a second, so one view reads a few groups only.
      service.before = () => new Promise((resolve) => setTimeout(resolve, 1_000));
      service.fail = (query) => holds(query, bad);
      const known = new Set<number>();
      for (let views = 0; views < 4; views += 1) {
        const lookup = await finished(lookUpUsRoadCells(() => cells.filter((cell) => !known.has(cell)), service.fetch));
        for (const cell of lookup?.cells.keys() ?? []) known.add(cell);
      }
      expect(known.size).toBeLessThan(1_400);
      found.push(beside.filter((cell) => known.has(cell)).length);
    }
    expect(Math.min(...found), found.join(" ")).toBeGreaterThan(20);
  });

  it("is given up on when it alone holds too many roads", async () => {
    const cells = cellsInARow(8);
    const bad = new Set(cells.slice(0, 1));
    const service = censusRoadService({ roads: [] });
    service.fail = (query) => { service.count = (real, layer) => (layer === 2 && holds(query, bad) ? 9_000 : real); return false; };
    const lookup = await finished(lookUpUsRoadCells(() => cells, service.fetch));
    expect([...lookup!.cells.keys()].sort()).toEqual(cells.slice(1).sort());
    // Its roads are never read, only counted.
    expect(service.queries.every(({ countOnly }) => countOnly)).toBe(true);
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
    await finished(lookUpUsRoadCells(() => cellsInARow(1), service.fetch));
    expect(stopped.map((at) => at - began)).toEqual([0, 0]);
  });

  it("stays within 40 requests with the edition reads among them", async () => {
    const service = censusRoadService({ roads: [] });
    const cells = cellsInARow(1_024);
    const lookup = await finished(lookUpUsRoadCells(() => cells, service.fetch));
    expect(service.queries.length + service.editionReads).toBeLessThanOrEqual(40);
    expect(service.editionReads).toBe(3);
    expect(lookup!.cells.size).toBe(12 * 64);
  });
});
