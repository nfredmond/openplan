/**
 * Two stand-ins for tests of the road lookup: the Census road service and the
 * `safety_road_cells` table.
 *
 * The service answers the real requests: it reads the posted outlines, decides
 * with its own geometry which roads cross them, counts, orders and pages. The
 * table keeps the primary key, ignores a duplicate insert, applies every
 * filter and never returns more than 1,000 rows. It answers the function
 * `safety_road_cells_near_points` the way the SQL does. Neither runs SQL or
 * ArcGIS; `rls-isolation.test.ts` runs the real function.
 */
type Position = [number, number];
export type CensusRoad = { oid: number; name: string | null; line: Position[] | null; layer?: number; };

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

type ReplyFeature = { type: string; id?: unknown; properties: Record<string, unknown>; geometry: unknown };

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
    /** Change what a page of roads says. */
    page: ((features) => features) as (features: ReplyFeature[]) => ReplyFeature[],
    /** Add to a count reply, such as an error beside the count. */
    countExtras: {} as Record<string, unknown>,
    /** Add to a page of roads that holds the last one, or to an earlier page. */
    pageExtras: (() => ({})) as (last: boolean) => Record<string, unknown>,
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
      if (query.countOnly) return json({ count: service.count(found.length, query.layer), ...service.countExtras });
      const offset = Number(params.get("resultOffset"));
      return json({
        type: "FeatureCollection",
        ...service.pageExtras(offset + Number(params.get("resultRecordCount")) >= found.length),
        features: service.page(found.slice(offset, offset + Number(params.get("resultRecordCount"))).map((road) => ({
          type: "Feature",
          id: road.oid,
          properties: { NAME: road.name, OBJECTID: road.oid },
          geometry: road.line && { type: "LineString", coordinates: road.line },
        }))),
      });
    },
  };
  return service;
}

type CensusRoadService = ReturnType<typeof censusRoadService>;

/** Change the roads named Near in every page. */
const changeNear = (change: (road: ReplyFeature) => ReplyFeature[]) => (service: CensusRoadService) => {
  service.page = (features) => features.flatMap((road) => (road.properties.NAME === "Near" ? change(structuredClone(road)) : [road]));
};

/** Answers that look usable but do not say every road, its name and its line. None may finish a cell. */
export const ANSWERS_THAT_ARE_NOT_WHOLE: Array<[string, (service: CensusRoadService) => void]> = [
  ["a road comes without its name field", changeNear((road) => { delete road.properties.NAME; return [road]; })],
  ["a road's name is null", changeNear((road) => { road.properties.NAME = null; return [road]; })],
  ["a road's name is not text", changeNear((road) => { road.properties.NAME = 7; return [road]; })],
  ["a named road's line has no length", changeNear((road) => {
    const [start] = (road.geometry as { coordinates: Position[] }).coordinates;
    road.geometry = { type: "LineString", coordinates: [start, start] };
    return [road];
  })],
  ["one part of a named road has no length", changeNear((road) => {
    const { coordinates } = road.geometry as { coordinates: Position[] };
    road.geometry = { type: "MultiLineString", coordinates: [coordinates, [coordinates[0], coordinates[0]]] };
    return [road];
  })],
  ["a road comes without its number", changeNear((road) => { delete road.properties.OBJECTID; return [road]; })],
  ["a road's number is text", changeNear((road) => { road.properties.OBJECTID = "1"; return [{ ...road, id: "1" }]; })],
  ["a road carries two numbers", changeNear((road) => [{ ...road, id: 999 }])],
  ["one road comes twice in place of another", (service) => {
    service.page = (features) => features.map(() => structuredClone(features.find((road) => road.properties.NAME === "Far")!));
  }],
  ["every road comes and one comes twice", (service) => {
    service.page = (features) => [...features, ...features.filter((road) => road.properties.NAME === "Far")];
  }],
  ["the count says it is not the whole count", (service) => { service.countExtras = { exceededTransferLimit: true }; }],
  ["the last page says more roads remain", (service) => { service.pageExtras = () => ({ exceededTransferLimit: true }); }],
  ["the last page says so among its properties", (service) => { service.pageExtras = () => ({ properties: { exceededTransferLimit: true } }); }],
  ["the count comes with an error", (service) => { service.countExtras = { error: { code: 500, message: "Unable to complete operation." } }; }],
];

type Row = Record<string, unknown> & { project_id: string; source_id: string; source_vintage: string; cell: number; roads: unknown };

const matches = (row: Row, filters: ReadonlyArray<[string, unknown]>) => filters.every(([column, value]) =>
  Array.isArray(value) ? value.map(String).includes(String(row[column])) : row[column] === value);

type NearArguments = {
  p_project_id: string; p_source_id: string; p_source_vintage: string;
  p_cells: number[]; p_point_cells: number[]; p_point_longitudes: number[]; p_point_latitudes: number[];
};

/**
 * Whether a stored piece's box meets a point's, 180 meters each way. A point's
 * box that reaches 180 degrees takes every longitude, and so does a piece that
 * crosses it. An unreadable piece is always near.
 */
function pieceIsNear(piece: unknown, longitude: number, latitude: number): boolean {
  const line = (piece as { line?: unknown } | null)?.line;
  if (!Array.isArray(line) || line.length === 0) return true;
  const xs = (line as Position[]).map(([x]) => x - longitude);
  const ys = (line as Position[]).map(([, y]) => y - latitude);
  const [height, width] = [180 / 111_195, 180 / 111_195 / Math.max(0.01, Math.cos((latitude * Math.PI) / 180))];
  const across = Math.abs(longitude) + width >= 180
    || ((line as Position[]).some(([x]) => x > 170) && (line as Position[]).some(([x]) => x < -170));
  return (across || (Math.min(...xs) <= width && Math.max(...xs) >= -width)) && Math.min(...ys) <= height && Math.max(...ys) >= -height;
}

export function roadCellTable(rows: Row[] = []) {
  const keyOf = (row: Row) => [row.project_id, row.source_id, row.cell, row.source_vintage].join("|");
  const held = new Map(rows.map((row) => [keyOf(row), row]));
  const table = {
    reads: [] as Array<{ columns: string; filters: Array<[string, unknown]>; returned: number }>,
    /** Set to make every read, or every write, fail. */
    readError: null as { message: string; code?: string } | null,
    writeError: null as { message: string } | null,
    /** False before the function is installed. */
    functionInstalled: true,
    /** The most rows one reply holds. */
    rowLimit: 1_000,
    /** Requests waiting for an answer now, and the most at once. */
    open: 0,
    mostOpen: 0,
    answered: async <T>(work: () => T): Promise<T> => {
      table.open += 1;
      table.mostOpen = Math.max(table.mostOpen, table.open);
      await new Promise((resolve) => setTimeout(resolve, 0));
      table.open -= 1;
      return work();
    },
    rpc: (name: string, given: NearArguments) => table.answered(() => {
      if (name !== "safety_road_cells_near_points") throw new Error(`Unexpected function ${name}`);
      if (!table.functionInstalled) {
        return { data: null, error: { code: "PGRST202", message: `Could not find the function public.${name} in the schema cache` } };
      }
      if (table.readError) return { data: null, error: table.readError };
      if (given.p_cells.length > 100 || given.p_point_cells.length > 20_000) return { data: null, error: { code: "22023", message: "Too many" } };
      const data = [...new Set(given.p_cells)].sort((a, b) => a - b).map((cell) => {
        const row = held.get([given.p_project_id, given.p_source_id, cell, given.p_source_vintage].join("|"));
        const near = given.p_point_cells.flatMap((at, index) => (at === cell ? [index] : []));
        const pieces = Array.isArray(row?.roads) ? row.roads as unknown[] : [];
        return { cell, complete: row !== undefined, roads: structuredClone(pieces.filter((piece) =>
          near.some((index) => pieceIsNear(piece, given.p_point_longitudes[index], given.p_point_latitudes[index])))) };
      }).slice(0, table.rowLimit);
      table.reads.push({ columns: name, filters: [["cell", given.p_cells]], returned: data.length });
      return { data, error: null };
    }),
    rows: () => [...held.values()],
    from: (name: string) => {
      if (name !== "safety_road_cells") throw new Error(`Unexpected table ${name}`);
      return {
        select: (columns: string, options?: { count?: "exact" }) => {
          const filters: Array<[string, unknown]> = [];
          let range: [number, number] = [0, 999];
          const orders: string[] = [];
          const answer = () => {
            if (table.readError) return { data: null, error: table.readError, count: null };
            const matching = [...held.values()].filter((row) => matches(row, filters));
            for (const column of [...orders].reverse()) {
              matching.sort((a, b) => (a[column] as number) < (b[column] as number) ? -1 : (a[column] as number) > (b[column] as number) ? 1 : 0);
            }
            const data = matching.slice(range[0], Math.min(range[1] + 1, range[0] + table.rowLimit)).map((row) =>
              Object.fromEntries(columns.split(", ").map((column) => [column, structuredClone(row[column])])));
            table.reads.push({ columns, filters, returned: data.length });
            return { data, error: null, count: options?.count === "exact" ? matching.length : null };
          };
          const chain = {
            eq: (column: string, value: unknown) => { filters.push([column, value]); return chain; },
            in: (column: string, values: unknown[]) => { filters.push([column, values]); return chain; },
            order: (column: string) => { orders.push(column); return chain; },
            range: (from: number, to: number) => { range = [from, to]; return chain; },
            then: (resolve: (value: ReturnType<typeof answer>) => unknown, reject?: (error: unknown) => unknown) =>
              table.answered(answer).then(resolve, reject),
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
