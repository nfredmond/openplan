import type { createClient } from "@/lib/supabase/server";
import { inBatches } from "@/lib/supabase/paged-read";

type SourceScope = {
  workspaceId: string;
  engagementId?: string | null;
  periodStart?: string | null;
  periodEnd?: string | null;
  allDates?: boolean;
};

// A replacement may keep its own hours. The original stamps remain in place
// until the database replaces the lines in one transaction.
export async function checkInvoiceTimeSources(
  supabase: Awaited<ReturnType<typeof createClient>>,
  lines: readonly { sourceTimeEntryIds?: string[] }[],
  scope: SourceScope,
  currentLineIds: readonly string[] = []
) {
  const ids = lines.flatMap((line) => line.sourceTimeEntryIds ?? []).map((id) => id.toLowerCase());
  if (!ids.length) return null;
  if (new Set(ids).size !== ids.length) {
    return { status: 400, error: "A time entry may back only one line item" };
  }
  if (!scope.engagementId) {
    return { status: 400, error: "Time-entry-backed line items require the invoice to reference an engagement" };
  }
  if (scope.allDates ? scope.periodStart || scope.periodEnd : !scope.periodStart || !scope.periodEnd) {
    return { status: 400, error: "Enter both period dates or choose all service dates." };
  }

  // Each batch is a bounded lookup by unique primary key. Require every ID.
  const owned = new Set(currentLineIds);
  for (const batch of inBatches(ids)) {
    const { data, error } = await supabase.from("invoicing_time_entries")
      .select("id, workspace_id, engagement_id, billed_line_item_id, entry_date, billable")
      .in("id", batch);
    if (error || !data) {
      return { status: 500, error: "Could not check the time entries. Try again." };
    }
    const returned = new Set(data.map((row) => row.id));
    if (batch.some((id) => !returned.has(id)) || data.some((row) => row.workspace_id !== scope.workspaceId)) {
      return { status: 400, error: "Time entry is not available in the requested workspace" };
    }
    if (data.some((row) => row.engagement_id !== scope.engagementId)) {
      return { status: 400, error: "Time entry does not belong to the invoice's engagement" };
    }
    for (const row of data) {
      const taken = row.billed_line_item_id !== null && !owned.has(row.billed_line_item_id);
      const outside = !row.entry_date || (scope.periodStart && row.entry_date < scope.periodStart) ||
        (scope.periodEnd && row.entry_date > scope.periodEnd);
      if (taken || !row.billable || outside) {
        const reason = taken ? "already billed on another invoice" : "no longer billable or outside this period";
        return {
          status: 409,
          timeLine: lines.findIndex((line) => line.sourceTimeEntryIds?.some((id) => id.toLowerCase() === row.id)),
          error: `Time is ${reason}. Remove the affected line and pull time again.`,
        };
      }
    }
  }
  return null;
}
