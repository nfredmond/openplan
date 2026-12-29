/**
 * A small in-memory stand-in for the tables behind a plan's, model's or
 * program's linked records.
 *
 * Filters are applied, writes change the rows, the unique key on each links
 * table is kept, and an answer stops at the 1,000-row cap, so a test can check
 * what is stored rather than which calls were made.
 */
type Row = Record<string, unknown>;
type Failure = { message: string; code?: string };

const ROW_CAP = 1000;
/** `plan_links` is unique on plan_id, link_type and linked_id, and so on. */
const linkKeyOf = (table: string) => [`${table.replace(/_links$/, "")}_id`, "link_type", "linked_id"];

export function fakeLinkTables(tables: Record<string, Row[]>, userId: string) {
  const failures = new Map<string, Failure>();
  const hooks = new Map<string, () => void>();
  let nextId = 1;

  function from(table: string) {
    if (!tables[table]) throw new Error(`Unexpected table: ${table}`);
    const filters: Array<(row: Row) => boolean> = [];
    let write: (() => { data: Row[]; error: Failure | null }) | null = null;
    let kind = "select";
    let range: [number, number] | null = null;
    let orderBy: string | null = null;

    const linkKey = linkKeyOf(table);
    const matching = () => tables[table].filter((row) => filters.every((keep) => keep(row)));
    const insert = (rows: Row[], skipDuplicates: boolean) => () => {
      const sameKey = (left: Row, right: Row) => linkKey.every((column) => left[column] === right[column]);
      const fresh = rows.filter((row) => !tables[table].some((stored) => sameKey(stored, row)));
      if (fresh.length < rows.length && !skipDuplicates) {
        return { data: [], error: { message: "duplicate key value", code: "23505" } };
      }
      const stored = fresh.map((row) => ({ id: `new-${String(nextId++).padStart(4, "0")}`, ...row }));
      tables[table].push(...stored);
      return { data: stored, error: null };
    };
    const run = () => {
      const hook = hooks.get(`${table}:${kind}`);
      hooks.delete(`${table}:${kind}`);
      hook?.();
      const failure = failures.get(`${table}:${kind}`);
      if (failure) return { data: null, error: failure };
      if (write) return write();
      let rows = matching();
      const key = orderBy;
      if (key) rows = [...rows].sort((left, right) => String(left[key]).localeCompare(String(right[key])));
      const [start, end] = range ?? [0, ROW_CAP - 1];
      return { data: rows.slice(start, Math.min(end + 1, start + ROW_CAP)), error: null };
    };

    const builder = {
      select: () => builder,
      eq: (column: string, value: unknown) => {
        filters.push((row) => row[column] === value);
        return builder;
      },
      match: (wanted: Row) => {
        filters.push((row) => Object.entries(wanted).every(([column, value]) => row[column] === value));
        return builder;
      },
      in: (column: string, values: unknown[]) => {
        filters.push((row) => values.includes(row[column]));
        return builder;
      },
      order: (column: string) => {
        orderBy ??= column;
        return builder;
      },
      range: (start: number, end: number) => {
        range = [start, end];
        return builder;
      },
      insert: (rows: Row[]) => {
        kind = "insert";
        write = insert(rows, false);
        return builder;
      },
      upsert: (rows: Row[], options: { onConflict: string; ignoreDuplicates: boolean }) => {
        kind = "insert";
        write = insert(rows, options.ignoreDuplicates && options.onConflict === linkKey.join(","));
        return builder;
      },
      update: (values: Row) => {
        kind = "update";
        write = () => {
          // An update that sets nothing matches no row, as PostgREST answers one.
          const rows = Object.keys(values).length > 0 ? matching() : [];
          rows.forEach((row) => Object.assign(row, values));
          return { data: rows, error: null };
        };
        return builder;
      },
      delete: () => {
        kind = "delete";
        write = () => {
          const gone = matching();
          tables[table] = tables[table].filter((row) => !gone.includes(row));
          return { data: gone, error: null };
        };
        return builder;
      },
      maybeSingle: async () => {
        const result = run();
        return { data: result.data?.[0] ?? null, error: result.error };
      },
      single: async () => {
        const result = run();
        const none = { message: "JSON object requested, multiple (or no) rows returned", code: "PGRST116" };
        return { data: result.data?.[0] ?? null, error: result.error ?? (result.data?.length === 1 ? null : none) };
      },
      then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
        Promise.resolve().then(run).then(resolve, reject),
    };
    return builder;
  }

  return {
    tables,
    /** Make every later read or write of one kind on a table fail. */
    fail: (table: string, kind: "select" | "insert" | "update" | "delete", failure: Failure = { message: "statement timeout" }) => {
      failures.set(`${table}:${kind}`, failure);
    },
    /** Run something just before the next read or write of one kind on a table, as another person's request would. */
    before: (table: string, kind: "select" | "insert" | "update" | "delete", hook: () => void) => {
      hooks.set(`${table}:${kind}`, hook);
    },
    client: { from, auth: { getUser: async () => ({ data: { user: { id: userId } } }) } },
  };
}
