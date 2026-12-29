import { readEveryPageAsResult, readEveryPageByIds } from "@/lib/supabase/paged-read";
import type { createClient } from "@/lib/supabase/server";

type RateEntry = { id: string; rate_table_id: string; labor_category: string; hourly_rate: number | string };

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
  if (!read.data) return { data: null, error: read.error };
  // Embedded entries can be capped independently of their parent tables. The IDs
  // come only from this workspace and entry RLS also checks the parent.
  const entries = await readEveryPageByIds<RateEntry>(
    read.data.map((table) => table.id),
    (ids, from, to) => supabase.from("invoicing_rate_entries")
      .select("id, rate_table_id, labor_category, hourly_rate")
      .in("rate_table_id", ids)
      .order("id", { ascending: true })
      .range(from, to),
    "The hourly rates could not be read in full."
  );
  if (!entries.data) return { data: null, error: entries.error };
  const byTable = new Map<string, RateEntry[]>();
  for (const entry of entries.data) {
    const group = byTable.get(entry.rate_table_id);
    if (group) group.push(entry);
    else byTable.set(entry.rate_table_id, [entry]);
  }
  const data = read.data.map((table) => ({ ...table, invoicing_rate_entries: byTable.get(table.id) ?? [] }));
  data.sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
  return { data, error: null };
}
