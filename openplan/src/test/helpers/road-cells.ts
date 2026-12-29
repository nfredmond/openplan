/**
 * Two stand-ins for tests of the road lookup: the Census road service and the
 * `safety_road_cells` table.
 *
 * The service answers the real requests: it reads the posted outlines, decides
 * with its own geometry which roads cross them, counts, orders and pages. The
 * table keeps the primary key, ignores a duplicate insert, applies every
 * filter and never returns more than 1,000 rows. Neither runs SQL or ArcGIS.
 */
type Position = [number, number];
export type CensusRoad = { oid: number; name: string | null; line: Position[] | null; layer?: number };

/** Whether a segment crosses an upright box, by cutting it at the box's sides. */
function crosses([ax, ay]: Position, [bx, by]: Position, ring: Position[]): boolean {
  const xs = ring.map(([x]) => x);
  const ys = ring.map(([, y]) => y);
  const [west, east, south, north] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const cuts = [0, 1, ...[west, east].map((x) => (x - ax) / (bx - ax)), ...[south, north].map((y) => (y - ay) / (by - ay))]
    .filter((at) => at >= 0 && at <= 1).sort((a, b) => a - b);
  const inside = (at: number) => {
    const [x, y] = [ax + (bx - ax) * at, ay + (by - ay) * at];
    return x >= west - 1e-12 && x <= east + 1e-12 && y >= south - 1e-12 && y <= north + 1e-12;
  };
  return cuts.some((at, index) => inside(at) || (index > 0 && inside((at + cuts[index - 1]) / 2)));
}

export function censusRoadService(initial: { edition?: string; roads: CensusRoad[] }) {
  const service = {
    edition: initial.edition ?? "January 1, 2026",
    roads: initial.roads,
    /** Every query sent, without the edition reads. */
    queries: [] as Array<{ layer: number; rings: Position[][]; countOnly: boolean }>,
    editionReads: 0,
    /** Return true to fail a query. */
    fail: (() => false) as (query: { layer: number; rings: Position[][]; countOnly: boolean }) => boolean,
    /** Change what a count says. */
    count: ((real: number) => real) as (real: number, layer: number) => number,
    /** Runs before each answer. */
    before: (async () => {}) as (query: { layer: number; rings: Position[][]; countOnly: boolean } | null, signal: AbortSignal | null) => Promise<void>,
    fetch: async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = new URL(String(input instanceof Request ? input.url : input));
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
      if (url.searchParams.get("f") === "pjson") {
        service.editionReads += 1;
        const { edition } = service;
        await service.before(null, init?.signal ?? null);
        return json({ description: `Local roads; ${edition}` });
      }
      const params = new URLSearchParams(String(init?.body));
      const query = {
        layer: Number(/MapServer\/(\d)\/query$/.exec(url.pathname)?.[1]),
        rings: (JSON.parse(params.get("geometry") ?? "{}") as { rings: Position[][] }).rings,
        countOnly: params.get("returnCountOnly") === "true",
      };
      service.queries.push(query);
      await service.before(query, init?.signal ?? null);
      if (service.fail(query)) return json({ error: "busy" }, 503);
      const found = service.roads
        .filter((road) => (road.layer ?? 2) === query.layer && road.name !== null)
        // A road without a line stands for one the service cannot draw; it is always in the answer.
        .filter((road) => road.line === null || road.line.some((position, index) =>
          index > 0 && query.rings.some((ring) => crosses(road.line![index - 1], position, ring))))
        .sort((a, b) => a.oid - b.oid);
      if (query.countOnly) return json({ count: service.count(found.length, query.layer) });
      const offset = Number(params.get("resultOffset"));
      return json({
        type: "FeatureCollection",
        features: found.slice(offset, offset + Number(params.get("resultRecordCount"))).map((road) => ({
          type: "Feature",
          properties: { NAME: road.name, OID: `oid-${road.oid}`, OBJECTID: road.oid },
          geometry: road.line && { type: "LineString", coordinates: road.line },
        })),
      });
    },
  };
  return service;
}

type Row = Record<string, unknown> & { project_id: string; source_id: string; source_vintage: string; cell: number; roads: unknown };

const matches = (row: Row, filters: ReadonlyArray<[string, unknown]>) => filters.every(([column, value]) =>
  Array.isArray(value) ? value.map(String).includes(String(row[column])) : row[column] === value);

export function roadCellTable(rows: Row[] = []) {
  const keyOf = (row: Row) => [row.project_id, row.source_id, row.cell, row.source_vintage].join("|");
  const held = new Map(rows.map((row) => [keyOf(row), row]));
  const table = {
    reads: [] as Array<{ columns: string; filters: Array<[string, unknown]>; returned: number }>,
    /** Set to make every read, or every write, fail. */
    readError: null as { message: string; code?: string } | null,
    writeError: null as { message: string } | null,
    rows: () => [...held.values()],
    from: (name: string) => {
      if (name !== "safety_road_cells") throw new Error(`Unexpected table ${name}`);
      return {
        select: (columns: string) => {
          const filters: Array<[string, unknown]> = [];
          let range: [number, number] = [0, 999];
          const orders: string[] = [];
          const answer = () => {
            if (table.readError) return { data: null, error: table.readError };
            const matching = [...held.values()].filter((row) => matches(row, filters));
            for (const column of [...orders].reverse()) {
              matching.sort((a, b) => (a[column] as number) < (b[column] as number) ? -1 : (a[column] as number) > (b[column] as number) ? 1 : 0);
            }
            const data = matching.slice(range[0], Math.min(range[1] + 1, range[0] + 1000)).map((row) =>
              Object.fromEntries(columns.split(", ").map((column) => [column, structuredClone(row[column])])));
            table.reads.push({ columns, filters, returned: data.length });
            return { data, error: null };
          };
          const chain = {
            eq: (column: string, value: unknown) => { filters.push([column, value]); return chain; },
            in: (column: string, values: unknown[]) => { filters.push([column, values]); return chain; },
            order: (column: string) => { orders.push(column); return chain; },
            range: (from: number, to: number) => { range = [from, to]; return chain; },
            then: (resolve: (value: ReturnType<typeof answer>) => unknown, reject?: (error: unknown) => unknown) =>
              Promise.resolve().then(answer).then(resolve, reject),
          };
          return chain;
        },
        upsert: async (incoming: Row[], options: { onConflict: string; ignoreDuplicates?: boolean }) => {
          if (options.onConflict !== "project_id,source_id,cell,source_vintage") throw new Error("Unexpected conflict target");
          if (table.writeError) return { error: table.writeError };
          for (const row of structuredClone(incoming)) {
            if (!options.ignoreDuplicates || !held.has(keyOf(row))) held.set(keyOf(row), row);
          }
          return { error: null };
        },
        delete: () => {
          const filters: Array<[string, unknown]> = [];
          const chain = {
            eq: (column: string, value: unknown) => { filters.push([column, value]); return chain; },
            in: (column: string, values: unknown[]) => { filters.push([column, values]); return chain; },
            then: (resolve: (value: { error: { message: string } | null }) => unknown) => {
              if (!table.writeError) for (const [key, row] of held) if (matches(row, filters)) held.delete(key);
              return Promise.resolve({ error: table.writeError }).then(resolve);
            },
          };
          return chain;
        },
      };
    },
  };
  return table;
}

/**
 * Next's server cache for tests: an answer is kept as text under its key, and a
 * throw is not kept. The real one also compares the function's own source.
 */
export function serverCache() {
  const kept = new Map<string, string>();
  return {
    unstable_cache: <T>(work: () => Promise<T>, key: string[]) => async (): Promise<T> => {
      const at = key.join(",");
      if (!kept.has(at)) kept.set(at, JSON.stringify(await work()));
      return JSON.parse(kept.get(at)!) as T;
    },
  };
}
