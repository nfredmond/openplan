/**
 * The Census road lookup, one cell at a time: a cell comes back only when every
 * road the service counted was read, and nothing comes back when the edition is
 * unreadable or changed on the way. What a ranking does with the cells is in
 * `road-cells-same-area-same-roads.test.ts`.
 *
 * Blind category: the live service's own record limit and response wording.
 */
import { describe, expect, it } from "vitest";
import { roadCell } from "@/lib/safety/road-cell-grid";
import { lookUpUsRoadCells } from "@/lib/safety/us-road-context-adapter";
import { censusRoadService, type CensusRoad } from "./helpers/road-cells";

const HERE = roadCell({ longitude: -121.4975, latitude: 38.5025 })!;
const FAR = roadCell({ longitude: -121.3975, latitude: 38.5025 })!;
const broadway: CensusRoad = { oid: 1, name: "Broadway", line: [[-121.5, 38.5025], [-121.495, 38.5025]] };
const lookUp = (service: ReturnType<typeof censusRoadService>, cells: number[] = [HERE]) => lookUpUsRoadCells(() => cells, { fetcher: service.fetch });

describe("US Census road lookup", () => {
  it("keeps the edition, name, line and length of every road in a cell", async () => {
    const service = censusRoadService({ edition: "January 1, 2025", roads: [broadway] });
    const found = await lookUp(service);
    expect(found?.vintage).toBe("2025-01-01");
    expect(found?.cells.get(HERE)).toEqual({ confirmedCount: 1, roads: [
      { id: expect.stringMatching(/^road:[0-9a-f]{16}:0$/), name: "Broadway", meters: expect.closeTo(435, 0), line: broadway.line },
    ] });
    // Three counts and one page; the edition is read three times.
    expect(service.queries.map(({ countOnly }) => countOnly)).toEqual([true, true, true, false]);
    expect(service.editionReads).toBe(3);
  });

  it("asks nothing more when no cell is wanted for the published edition", async () => {
    const service = censusRoadService({ roads: [broadway] });
    expect(await lookUp(service, [])).toBeNull();
    expect([service.editionReads, service.queries.length]).toEqual([1, 0]);
  });

  it("returns nothing when the service gives no readable edition", async () => {
    const service = censusRoadService({ edition: "current roads", roads: [broadway] });
    expect(await lookUp(service)).toBeNull();
    expect(service.queries).toEqual([]);
  });

  it("returns nothing when the edition changes while the roads are read", async () => {
    const service = censusRoadService({ roads: [broadway] });
    service.before = async (query) => { if (query) service.edition = "January 1, 2027"; };
    expect(await lookUp(service)).toBeNull();
  });

  it.each([
    ["one more road is counted than read", (real: number) => real + 1],
    ["fewer roads are counted than read", (real: number) => Math.max(0, real - 1)],
  ])("leaves a cell out when %s", async (_label, count) => {
    const service = censusRoadService({ roads: [broadway, { ...broadway, oid: 2, name: "Second Street" }] });
    service.count = (real) => (real === 0 ? 0 : count(real));
    expect(await lookUp(service)).toBeNull();
  });

  it("leaves out only the cell whose roads could not be read", async () => {
    const service = censusRoadService({ roads: [broadway, { oid: 2, name: "Elm Street", line: [[-121.4, 38.5025], [-121.395, 38.5025]] }] });
    service.fail = ({ rings }) => rings.some((ring) => ring[0][0] > -121.45);
    const found = await lookUp(service, [HERE, FAR]);
    expect([...found!.cells.keys()]).toEqual([HERE]);
  });
});
