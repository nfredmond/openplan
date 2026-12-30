import { describe, expect, it } from "vitest";

import {
  DEFAULT_PAGED_READ_SIZE,
  readEveryPage,
  readEveryPageByIds,
  type PagedReadPage,
} from "@/lib/supabase/paged-read";

/**
 * THE LOOP THAT THREE CALL SITES GOT DIFFERENTLY RIGHT.
 *
 * Each test here is a way a plausible implementation undercounts silently.
 * PostgREST caps responses with `error = null`, so none of these failures
 * announce themselves — the number is simply low, in a document that goes to a
 * funder.
 */

/** A server holding `total` rows that never returns more than `serverCap` at a time. */
function server(total: number, serverCap: number, statedCount?: number | null) {
  const asked: Array<[number, number]> = [];
  const fetchPage = async (from: number, to: number): Promise<PagedReadPage<number>> => {
    asked.push([from, to]);
    // As PostgREST does: a counted request that starts past the total is refused.
    if (typeof statedCount === "number" && from > statedCount) {
      return { data: null, error: { message: "Requested range not satisfiable" } };
    }
    const requested = to - from + 1;
    const allowed = Math.min(requested, serverCap);
    const rows = Array.from({ length: total }, (_, i) => i).slice(from, from + allowed);
    return statedCount === undefined ? { data: rows, error: null } : { data: rows, error: null, count: statedCount };
  };
  return { fetchPage, asked };
}

describe("readEveryPage", () => {
  it("reads every row when the server cap is larger than the page size", async () => {
    const { fetchPage } = server(1200, 1000);
    const result = await readEveryPage(fetchPage);

    expect(result.complete).toBe(true);
    expect(result.rows).toHaveLength(1200);
    expect(result.rows[1199]).toBe(1199);
  });

  /*
    THE ONE THAT WAS SHIPPED WRONG. An operator lowers max-rows below the
    requested page size, so the FIRST page comes back short. An implementation
    that stops on a short page ends here, having read 250 of 1,200 rows and
    reporting success — the silent direction. `crash-evidence.ts` did exactly
    this, while its own docblock claimed correctness when an operator "raises or
    LOWERS max-rows".
  */
  it("keeps reading when the server cap is BELOW the page size", async () => {
    const { fetchPage, asked } = server(1200, 250);
    const result = await readEveryPage(fetchPage);

    expect(result.complete).toBe(true);
    expect(result.rows).toHaveLength(1200);
    // It advanced by what came back (250), not by what it asked for (500).
    expect(asked[1][0]).toBe(250);
  });

  it("has no ceiling for a job that must reach the end, and stops at a server that ignores the range", async () => {
    const small = server(1201, 2);
    expect((await readEveryPage(small.fetchPage)).complete).toBe(false);
    const all = await readEveryPage(small.fetchPage, { untilEnd: true });
    expect([all.complete, all.rows.length]).toEqual([true, 1201]);
    let asked = 0;
    const stuck = await readEveryPage(async () => { asked += 1; return { data: [{ id: "a" }, { id: "b" }], error: null }; }, { untilEnd: true });
    expect(stuck).toEqual({ rows: [], complete: false, error: null });
    expect(asked).toBe(2);
  });

  it("asks one more time after a full page, so a total that lands on the boundary is not truncated", async () => {
    const exactlyOnePage = DEFAULT_PAGED_READ_SIZE;
    const { fetchPage, asked } = server(exactlyOnePage, 1000);
    const result = await readEveryPage(fetchPage);

    expect(result.rows).toHaveLength(exactlyOnePage);
    expect(result.complete).toBe(true);
    // The empty confirming request is the price of never stopping early.
    expect(asked).toHaveLength(2);
  });

  it("reports an errored page as incomplete and returns NO rows", async () => {
    let call = 0;
    const fetchPage = async (): Promise<PagedReadPage<number>> => {
      call += 1;
      if (call === 1) return { data: Array.from({ length: 500 }, (_, i) => i), error: null };
      return { data: null, error: { message: "permission denied" } };
    };

    const result = await readEveryPage(fetchPage);

    expect(result.complete).toBe(false);
    // The server's own error object, passed through rather than reduced to its
    // message — callers audit fields beside it, PostgREST's `code` in
    // particular.
    expect(result.error).toEqual({ message: "permission denied" });
    // Not the 500 it managed to read. A prefix offered beside an error gets used.
    expect(result.rows).toEqual([]);
  });

  it("treats the page ceiling as an unfinished read, never as exhaustion", async () => {
    const neverEnds = async (from: number): Promise<PagedReadPage<number>> => ({
      data: Array.from({ length: 10 }, (_, i) => from + i),
      error: null,
    });

    const result = await readEveryPage(neverEnds, { pageSize: 10, maxPages: 3 });

    expect(result.rows).toHaveLength(30);
    expect(result.complete).toBe(false);
    expect(result.error).toBeNull();
  });

  it("finishes in one request when the rows held equal the server's exact total", async () => {
    const { fetchPage, asked } = server(3, 1000, 3);
    const result = await readEveryPage(fetchPage, { exactCount: true });

    expect(result).toEqual({ rows: [0, 1, 2], complete: true, error: null });
    expect(asked).toHaveLength(1);
  });

  it("waits for the empty page when the caller did not ask to rely on a stated total", async () => {
    const { fetchPage, asked } = server(3, 1000, 3);
    const result = await readEveryPage(fetchPage);

    expect(result.rows).toEqual([0, 1, 2]);
    expect(asked).toHaveLength(2);
  });

  it("still reads everything under a server cap below the page size when the total is stated", async () => {
    const { fetchPage, asked } = server(1200, 250, 1200);
    const result = await readEveryPage(fetchPage, { exactCount: true });

    expect(result.complete).toBe(true);
    expect(result.rows).toHaveLength(1200);
    // Five capped pages and no request past the total, which the server would refuse.
    expect(asked.map(([from]) => from)).toEqual([0, 250, 500, 750, 1000]);
  });

  it("waits for the empty page when the server states no total", async () => {
    const { fetchPage, asked } = server(3, 1000, null);
    const result = await readEveryPage(fetchPage, { exactCount: true });

    expect(result.rows).toEqual([0, 1, 2]);
    expect(result.complete).toBe(true);
    expect(asked).toHaveLength(2);
  });

  it("requires a counted array on every page only when requested", async () => {
    const strict = { exactCount: "required" } as const;
    const missing = async () => ({ data: null, count: 0, error: null });
    expect((await readEveryPage(missing, { exactCount: true })).complete).toBe(true);
    expect((await readEveryPage(missing, strict)).complete).toBe(false);
    const read = await readEveryPage(async from => ({
      data: from ? [2] : [1], count: from ? null : 2, error: null,
    }), strict);
    expect(read).toEqual({ rows: [], complete: false, error: null });
    const { fetchPage } = server(3, 1, 3);
    expect(await readEveryPage(fetchPage, strict)).toEqual({ rows: [0, 1, 2], complete: true, error: null });
  });

  it("never takes a stated total below the rows held as the end", async () => {
    // A stand-in that never refuses a range, so only the comparison is on trial.
    const fetchPage = async (from: number, to: number): Promise<PagedReadPage<number>> => ({
      data: Array.from({ length: 1200 }, (_, i) => i).slice(from, to + 1),
      error: null,
      count: 300,
    });
    const result = await readEveryPage(fetchPage, { exactCount: true });

    expect(result.complete).toBe(true);
    expect(result.rows).toHaveLength(1200);
  });

  it("reports a refused range as an unfinished read when the rows held pass the stated total", async () => {
    const { fetchPage } = server(1200, 1000, 300);
    const result = await readEveryPage(fetchPage, { exactCount: true });

    expect(result).toEqual({ rows: [], complete: false, error: { message: "Requested range not satisfiable" } });
  });

  it("withholds a prefix if a counted page ends early or the total changes", async () => {
    for (const count of [1, 2]) {
      const result = await readEveryPage(async (from) => ({
        data: from ? [] : [1], count: from ? count : 2, error: null,
      }), { exactCount: true });
      expect(result).toEqual({ rows: [], complete: false, error: null });
    }
  });

  it("reports an immediately empty result as complete", async () => {
    const { fetchPage } = server(0, 1000);
    const result = await readEveryPage(fetchPage);

    expect(result.rows).toEqual([]);
    expect(result.complete).toBe(true);
  });
});

describe("readEveryPageByIds", () => {
  it("refuses a repeated identity across filter batches only when requested", async () => {
    const ids = Array.from({ length: 101 }, (_, i) => String(i));
    const fetch = async () => ({ data: [{ id: "a" }], count: 1, error: null });
    const read = (uniqueBy?: string) => readEveryPageByIds(ids, fetch, "incomplete", { exactCount: "required", uniqueBy });
    expect((await read()).data).toHaveLength(2);
    expect(await read("id")).toEqual({ data: null, error: { message: "incomplete" } });
  });

  const ids = Array.from({ length: 150 }, (_, index) => `id-${index}`);
  /** Twelve rows for every id asked for, capped at 1,000 a response like the server. */
  const rowsFor = (batch: string[]) => batch.flatMap((id) => Array.from({ length: 12 }, (_, row) => `${id}/${row}`));

  it("reads every page of every batch, and asks for a repeated id once", async () => {
    const asked = new Set<string>();
    const result = await readEveryPageByIds<string>(
      [...ids, ...ids],
      async (batch, from, to) => {
        asked.add(batch.join());
        return { data: rowsFor(batch).slice(from, Math.min(to + 1, from + 1000)), error: null };
      },
      "too many rows"
    );
    expect(result.error).toBeNull();
    expect(new Set(result.data)).toEqual(new Set(rowsFor(ids)));
    expect(result.data).toHaveLength(150 * 12);
    expect([...asked].map((batch) => batch.split(",").length)).toEqual([100, 50]);
  });

  it("returns the error and no rows when one batch fails", async () => {
    const result = await readEveryPageByIds<string>(
      ids,
      async (batch, from, to) =>
        batch.includes("id-149")
          ? { data: null, error: { message: "permission denied" } }
          : { data: rowsFor(batch).slice(from, to + 1), error: null },
      "too many rows"
    );
    expect(result).toEqual({ data: null, error: { message: "permission denied" } });
  });

  it("reads nothing for no ids", async () => {
    const result = await readEveryPageByIds<string>([], async () => { throw new Error("must not read"); }, "too many rows");
    expect(result).toEqual({ data: [], error: null });
  });
});
