import { readEveryPageAsResult } from "@/lib/supabase/paged-read";
import type { createClient } from "@/lib/supabase/server";

/**
 * Every rate table of a workspace, most recently edited first.
 *
 * A single read stops at the server's row limit without an error. A table past
 * that limit would then be missing when hours are priced, and the hours would
 * take a workspace default or an older table's rate instead. This pages in id
 * order, which an edit cannot reshuffle between pages, and an unfinished read
 * is an error, never a shorter list. `columns` must include `id` and `updated_at`.
 */
export async function readEveryRateTable<Row extends { id: string; updated_at: string }>(
  supabase: Awaited<ReturnType<typeof createClient>>,
  workspaceId: string,
  columns: string
) {
  const read = await readEveryPageAsResult<Row, { message: string; code?: string | null }>(
    (from, to) =>
      supabase
        .from("invoicing_rate_tables")
        .select(columns)
        .eq("workspace_id", workspaceId)
        .order("id", { ascending: true })
        .range(from, to) as unknown as PromiseLike<{ data: Row[] | null; error: { message: string; code?: string } | null }>,
    "The rate tables could not be read in full."
  );
  read.data?.sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
  return read;
}
