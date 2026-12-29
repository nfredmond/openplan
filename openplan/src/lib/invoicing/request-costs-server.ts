import type { createClient } from "@/lib/supabase/server";
import { costRecord, type CostRecord } from "./request-costs";

/** A missing migration, partial response or changed request is never an empty list. */
export async function readRequestCosts(
  client: Awaited<ReturnType<typeof createClient>>,
  invoices: { id: string; updated_at?: string }[],
  picker: boolean,
): Promise<Map<string, CostRecord> | null> {
  if (!invoices.length) return new Map();
  try {
    const { data, error } = await client.rpc("read_request_costs", {
      p_invoices: invoices.map(i => i.id), p_picker: picker,
    });
    const parsed = costRecord.array().safeParse(data);
    if (error || !parsed.success || parsed.data.length !== invoices.length) return null;
    const rows = new Map(parsed.data.map(row => [row.id, row]));
    if (invoices.some(i => !rows.has(i.id) || (!picker && rows.get(i.id)?.seen !== i.updated_at))) return null;
    return rows;
  } catch {
    return null;
  }
}
