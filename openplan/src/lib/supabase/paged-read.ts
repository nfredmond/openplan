/**
 * READ EVERY PAGE OF A CAPPED POSTGREST RESULT, OR SAY THE READ IS INCOMPLETE.
 *
 * PostgREST truncates every response at its own `max_rows` — 1000 on this
 * deployment's `supabase/config.toml`, operator-configurable on a self-host —
 * and it does so with `error = null`. A capped read is therefore
 * indistinguishable from a complete one at the call site: every honest-failure
 * guard passes, nothing looks wrong, and the number is simply low. In this
 * codebase those numbers end up in an RTP safety criterion, a BCA screening
 * input, a drafted grant narrative and a downloadable register — documents that
 * go to funders.
 *
 * MEASURED, NOT INFERRED: on 2026-08-14 a throwaway function returning 1,500
 * rows was called two ways against this deployment — psql returned 1,500, the
 * REST endpoint returned exactly 1,000. **A function result is capped exactly
 * like a table read.**
 *
 * This helper exists because the same loop was written three times and only one
 * of them was right. The safety crash export got it right; `crash-evidence.ts`
 * shipped a version that stops on a SHORT page; the whole engagement lane never
 * paged at all. Two rules separate the correct version from the plausible one,
 * and both are counter-intuitive enough that they were re-derived wrongly:
 *
 * 1. **Advance by what came back, and stop only on an EMPTY page.** The obvious
 *    condition — "stop when the page is shorter than the one I asked for" — is
 *    wrong in the SILENT direction. A server whose `max_rows` is below the
 *    requested page size returns a short FIRST page, so the loop ends
 *    immediately having dropped everything else while reporting success. One
 *    extra empty round-trip at the end buys correctness under any server cap.
 *    The one other proof is the server's own exact total. A caller that selects
 *    with `{ count: "exact" }` and passes `exactCount` is done when it holds
 *    exactly that many rows, a trip sooner. Any other count proves nothing and
 *    the empty page still decides. (PostgREST refuses a counted request that
 *    starts past its total, which reports the read as unfinished, never as
 *    complete.)
 *
 * 2. **The caller must impose a stable TOTAL order.** `LIMIT`/`OFFSET` across
 *    separate HTTP requests has no defined row order without `ORDER BY`, so
 *    rows shift across page boundaries between requests — appearing twice or
 *    not at all. Where a caller sums what it reads, a duplicate silently
 *    inflates a total. Ordering on a non-unique column is not enough: ties need
 *    a unique tiebreak. This helper cannot check that, so
 *    `src/test/paged-reads-order-before-they-range.test.ts` does.
 *
 * The caller composes the query — including its ordering — and this owns only
 * the loop. `complete: false` is never merged with a partial result by this
 * module; it is returned so the caller can refuse to render a total, which is
 * the whole point. A partial count rendered as a total is the defect.
 */

/** What one page request must resolve to — the shape supabase-js already returns. */
export type PagedReadPage<Row, Err = { message: string }> = {
  data: Row[] | null;
  error: Err | null;
  /** The server's exact total for the whole read, when the caller asked for one. */
  count?: number | null;
};

export type PagedReadResult<Row, Err = { message: string }> = {
  /** Every row read. Meaningless as a total unless `complete` is true. */
  rows: Row[];
  /**
   * True only when an empty page, or the server's exact total, proved there
   * was nothing more. False when a page errored or the page ceiling was hit:
   * in both cases `rows` holds a PREFIX of the answer, and presenting it as a
   * total is the defect this module exists to prevent.
   */
  complete: boolean;
  /**
   * The server's own error object when a page failed, else null — passed
   * through rather than reduced to its message, because callers audit fields
   * beside it (PostgREST's `code`, which is what distinguishes a missing column
   * from a permission denial).
   */
  error: Err | null;
};

/** Rows requested per page. A request, never an assumption about what the server honours. */
export const DEFAULT_PAGED_READ_SIZE = 500;

/**
 * A defensive ceiling. Far past any real workspace; it stops a server that
 * ignores range headers from looping forever. Hitting it yields
 * `complete: false` — "I could not finish", never "there was no more".
 */
export const DEFAULT_PAGED_READ_MAX_PAGES = 200;

/** A repeated identity can hide a missing row even when the count is exact. */
export function hasUniqueKeys(rows: readonly unknown[], key: string): boolean {
  const seen = new Set<string>();
  for (const row of rows) {
    const id = (row as Record<string, unknown> | null)?.[key];
    if (typeof id !== "string" || !id.trim() || seen.has(id)) return false;
    seen.add(id);
  }
  return true;
}

export type PagedReadOptions = {
  /** Require a distinct, nonempty string identity across all pages and filter batches. */
  uniqueBy?: string;
  pageSize?: number;
  maxPages?: number;
  /** With `{ count: "exact" }`, true allows early completion. "required" also rejects missing pages or totals. */
  exactCount?: boolean | "required";
  /**
   * No page ceiling, for a job that must reach every row however few the server
   * returns at a time. Every row must hold a unique value: a page that starts
   * with the same row as the one before is a server that ignores the range, and
   * ends the read unfinished.
   */
  untilEnd?: boolean;
};

/**
 * Page through a read until it is exhausted.
 *
 * `fetchPage` receives an INCLUSIVE range, matching `.range(from, to)`, and must
 * apply a stable total order to the query it builds. Pass the same query builder
 * you would have called once, with `.order(...)` and `.range(from, to)` on the
 * end.
 */
export async function readEveryPage<Row, Err = { message: string }>(
  fetchPage: (from: number, toInclusive: number) => PromiseLike<PagedReadPage<Row, Err>>,
  options: PagedReadOptions = {}
): Promise<PagedReadResult<Row, Err>> {
  const pageSize = options.pageSize ?? DEFAULT_PAGED_READ_SIZE;
  const maxPages = options.untilEnd ? Infinity : options.maxPages ?? DEFAULT_PAGED_READ_MAX_PAGES;

  const rows: Row[] = [];
  let from = 0;
  let total: number | undefined;
  let pageStart: string | undefined;

  for (let page = 0; page < maxPages; page += 1) {
    const { data, error, count } = await fetchPage(from, from + pageSize - 1);

    if (error) {
      // The rows already gathered are deliberately DISCARDED. Returning a
      // prefix alongside an error invites a caller to use it, and a prefix used
      // as a total is exactly the silent undercount being prevented.
      return { rows: [], complete: false, error };
    }

    // A missing HTTP body can arrive as a successful null result, even on the last page.
    if (
      options.exactCount === "required" &&
      (!Array.isArray(data) || typeof count !== "number" || !Number.isSafeInteger(count) || from + data.length > count)
    ) {
      return { rows: [], complete: false, error: null };
    }
    const batch = Array.isArray(data) ? data : [];
    if (options.untilEnd && batch.length) {
      const start = JSON.stringify(batch[0]);
      if (start === pageStart) return { rows: [], complete: false, error: null };
      pageStart = start;
    }
    for (const row of batch) rows.push(row);

    if (options.exactCount && typeof count === "number") {
      if (total !== undefined && total !== count) return { rows: [], complete: false, error: null };
      total = count;
    }
    if (batch.length === 0 && total !== undefined && rows.length < total) {
      return { rows: [], complete: false, error: null };
    }
    // Rule 1. Only an empty page, or holding exactly the server's own total, proves exhaustion.
    if (batch.length === 0 || (options.exactCount && rows.length === count)) {
      if (options.uniqueBy && !hasUniqueKeys(rows, options.uniqueBy)) return { rows: [], complete: false, error: null };
      return { rows, complete: true, error: null };
    }

    from += batch.length;
  }

  // The ceiling was reached with rows still coming.
  return { rows, complete: false, error: null };
}

/** The error an unfinished read reports when no page failed: the page ceiling stopped it. */
export type IncompletePagedRead = { message: string; code?: null };

/**
 * `readEveryPage`, reported in the `{ data, error }` shape a single supabase-js
 * read returns.
 *
 * Most call sites replaced one unpaged read and already handle `{ data, error }`
 * with a read-failure check. This keeps that handling unchanged: a complete read
 * returns every row with `error: null`, and an unfinished one returns
 * `data: null` with the server's error, or with `incompleteMessage` when the
 * page ceiling stopped it. A prefix never comes back as `data`.
 */
export async function readEveryPageAsResult<Row, Err extends { message: string } = { message: string }>(
  fetchPage: (from: number, toInclusive: number) => PromiseLike<PagedReadPage<Row, Err>>,
  incompleteMessage: string,
  options: PagedReadOptions = {}
): Promise<{ data: Row[] | null; error: Err | IncompletePagedRead | null }> {
  const read = await readEveryPage<Row, Err>(fetchPage, options);
  if (read.complete) return { data: read.rows, error: null };
  return { data: null, error: read.error ?? { message: incompleteMessage } };
}

/**
 * The first `limit` rows that `listed` accepts, reading on past the ones it
 * leaves out. A limit put on the query itself would give those rows places on
 * the list. The query needs a stable total order, as in `readEveryPage`.
 *
 * An exact count lets short lists finish in one request even when a server
 * caps each page below the requested limit.
 */
export async function readFirstListed<Row, Err extends { message?: string | null } = { message: string }>(
  fetchPage: (from: number, toInclusive: number) => PromiseLike<PagedReadPage<Row, Err>>,
  listed: (row: Row) => boolean,
  limit: number,
  incompleteMessage: string
): Promise<{ data: Row[] | null; error: Err | IncompletePagedRead | null }> {
  const kept: Row[] = [];
  let from = 0;
  for (let page = 0; page < DEFAULT_PAGED_READ_MAX_PAGES; page += 1) {
    const size = page === 0 ? limit : DEFAULT_PAGED_READ_SIZE;
    const { data, error, count } = await fetchPage(from, from + size - 1);
    if (error) return { data: null, error };
    const batch = data ?? [];
    for (const row of batch) {
      if (listed(row)) kept.push(row);
      if (kept.length === limit) break;
    }
    if (kept.length >= limit || batch.length === 0 || from + batch.length === count) {
      return { data: kept.slice(0, limit), error: null };
    }
    from += batch.length;
  }
  return { data: null, error: { message: incompleteMessage } };
}

/**
 * Ids in one `.in(...)` filter. A request has a length limit as well as a row
 * limit: a uuid costs about 37 characters of URL, so a few hundred ids in one
 * filter can be refused by a gateway before the database sees the read.
 */
export const ID_FILTER_BATCH_SIZE = 100;

/** Split a list of ids so each `.in(...)` read stays within `ID_FILTER_BATCH_SIZE`. */
export function inBatches<Value>(
  values: readonly Value[],
  size: number = ID_FILTER_BATCH_SIZE
): Value[][] {
  const batches: Value[][] = [];
  for (let index = 0; index < values.length; index += size) {
    batches.push(values.slice(index, index + size));
  }
  return batches;
}

/**
 * Every page of every id batch, or a failure. `read` must filter on the batch
 * it is given and order by a unique key. One unfinished batch fails the whole
 * read, so a caller never gets part of it. Repeated ids are asked for once, so
 * a sum over the rows never counts one twice.
 */
export async function readEveryPageByIds<Row, Err extends { message: string } = { message: string; code?: string | null }>(
  ids: readonly string[],
  read: (batch: string[], from: number, toInclusive: number) => PromiseLike<unknown>,
  incompleteMessage: string,
  options: PagedReadOptions & { inBatch?: (row: Row, ids: ReadonlySet<string>) => boolean } = {}
): Promise<{ data: Row[] | null; error: Err | IncompletePagedRead | null }> {
  const { uniqueBy, inBatch, ...paging } = options;
  const batches = inBatches([...new Set(ids)]);
  const results = await Promise.all(
    batches.map((batch) =>
      readEveryPageAsResult<Row, Err>(
        (from, to) => read(batch, from, to) as PromiseLike<PagedReadPage<Row, Err>>,
        incompleteMessage,
        paging
      )
    )
  );
  const failed = results.find((result) => result.error);
  if (failed) return { data: null, error: failed.error };
  // After flattening, a row returned for the wrong filter could look in scope.
  if (inBatch) {
    for (const [index, result] of results.entries()) {
      const requested = new Set(batches[index]);
      if (result.data?.some(row => !row || !inBatch(row, requested))) {
        return { data: null, error: { message: incompleteMessage } };
      }
    }
  }
  const data = results.flatMap((result) => result.data ?? []);
  if (uniqueBy && !hasUniqueKeys(data, uniqueBy)) return { data: null, error: { message: incompleteMessage } };
  return { data, error: null };
}
