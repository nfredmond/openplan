/**
 * A FAKE `.range()` THAT ACTUALLY SLICES.
 *
 * The engagement and safety reads page, because PostgREST caps a response at
 * `max_rows` and reports no error while doing it. A test fake whose `.range()`
 * ignores its arguments and hands back the whole fixture models a server with
 * NO row cap — the one server on which a truncating read cannot be observed —
 * so a route that read only its first page would satisfy every assertion.
 *
 * This is the sixth fake that needed the same slicing, which is the point at
 * which writing it a seventh time is how the two implementations drift.
 *
 * The fixture is resolved ONCE per request and cached, so a terminal configured
 * with `mockResolvedValueOnce` is not drained by the second page — call
 * `reset()` between tests, the way `vi.clearAllMocks()` is called.
 */

export type FakePage = { data: unknown[] | null; error: unknown; count?: number | null };

export type PagingFake = {
  /** Drop in where the query chain used to terminate. Supports repeated `.order()`. */
  chain: Record<string, unknown>;
  /** The `.range` mock itself, for asserting what was asked for. */
  range: (from: number, toInclusive: number) => Promise<FakePage>;
  /** Forget the cached fixture and the recorded calls. Call from `beforeEach`. */
  reset: () => void;
  /**
   * Every builder call, in order, as `[method, ...args]`, including each
   * `range`. A test asserts the projection, filters and total order from this.
   */
  calls: Array<[string, ...unknown[]]>;
  /** Answer the Nth `.range` call (1-based) with `error`, as a page that fails part way. Cleared by `reset()`. */
  failPage: (page: number, error: unknown) => void;
};

/**
 * Build a chain that pages from a terminal fixture-getter.
 *
 * `readFixture` is whatever the file already used as its terminal — typically a
 * `vi.fn()` configured with `mockResolvedValue({ data, error })`.
 */
export function pagingFake(
  readFixture: () => unknown,
  options: { serverCap?: number; exactCount?: boolean } = {}
): PagingFake {
  let cached: Promise<Partial<FakePage>> | null = null;
  const calls: Array<[string, ...unknown[]]> = [];
  let failure: { page: number; error: unknown } | null = null;

  const range = async (from: number, toInclusive: number): Promise<FakePage> => {
    calls.push(["range", from, toInclusive]);
    if (failure && calls.filter(([method]) => method === "range").length === failure.page) {
      return { data: null, error: failure.error };
    }
    cached ??= Promise.resolve(readFixture() as Partial<FakePage>);
    const result = await cached;
    if (result?.error) return { data: null, error: result.error };
    const rows = (result?.data ?? []) as unknown[];
    const asked = toInclusive - from + 1;
    const allowed = Math.min(asked, options.serverCap ?? Number.POSITIVE_INFINITY);
    const page = { data: rows.slice(from, from + allowed), error: null };
    if (!options.exactCount) return page;
    if (!Array.isArray(result.data)) return { data: null, count: null, error: null };
    return { ...page, count: result.count === undefined ? rows.length : result.count };
  };

  const chain: Record<string, unknown> = { range };
  // Every builder method a caller might chain before `.range` returns the chain,
  // so the fake does not have to know how many `.order()`s a query applies.
  for (const method of ["select", "eq", "in", "order", "limit", "filter", "not", "gte"]) {
    chain[method] = (...args: unknown[]) => {
      calls.push([method, ...args]);
      return chain;
    };
  }
  // THENABLE TOO. One table is often read by both a paged loader and an unpaged
  // one — the campaign detail page awaits the chain while its route pages the
  // same rows — and a chain that only answered `.range` would hang the awaiting
  // caller with an unresolved builder rather than fail loudly.
  //
  // An unranged read is capped like any other: PostgREST applies `max_rows` to
  // a request with no range at all. With `serverCap` set, a caller that awaits
  // the chain instead of paging gets the first `serverCap` rows and no error,
  // which is exactly the silent undercount the paged read exists to prevent.
  chain.then = (
    resolve: (value: { data: unknown[] | null; error: unknown }) => unknown,
    reject?: (reason: unknown) => unknown
  ) =>
    Promise.resolve(readFixture() as { data?: unknown[] | null; error?: unknown })
      .then((result) => ({
        data: ((result?.data ?? []) as unknown[]).slice(0, options.serverCap ?? Number.POSITIVE_INFINITY),
        error: result?.error ?? null,
      }))
      .then(resolve, reject);

  return {
    chain,
    range,
    calls,
    failPage: (page, error) => {
      failure = { page, error };
    },
    reset: () => {
      cached = null;
      calls.length = 0;
      failure = null;
    },
  };
}
