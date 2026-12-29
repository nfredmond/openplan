import type { createClient } from "@/lib/supabase/server";
import { inBatches } from "@/lib/supabase/paged-read";

type SourceScope = {
  workspaceId: string;
  engagementId?: string | null;
  periodStart?: string | null;
  periodEnd?: string | null;
  allDates?: boolean;
};

// A replacement may keep its own hours, whatever their date, because drafts
// saved before the period check can hold hours outside it. The original stamps
// remain in place until the database replaces the lines in one transaction.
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
  const unclearDates = scope.allDates ? scope.periodStart || scope.periodEnd : !scope.periodStart || !scope.periodEnd;
  const lineOf = (id: string) =>
    lines.findIndex((line) => line.sourceTimeEntryIds?.some((source) => source.toLowerCase() === id));

  // Each batch is a bounded lookup by unique primary key. Require every ID.
  const owned = new Set(currentLineIds);
  for (const batch of inBatches(ids)) {
    const { data, error } = await supabase.from("invoicing_time_entries")
      .select("id, workspace_id, engagement_id, billed_line_item_id, entry_date, billable")
      .in("id", batch);
    if (error || !data) {
      return { status: 500, error: "Could not check the time entries. Try again." };
    }
    const available = new Set(data.filter((row) => row.workspace_id === scope.workspaceId).map((row) => row.id));
    const missing = batch.find((id) => !available.has(id));
    if (missing) {
      return {
        status: 400,
        timeLine: lineOf(missing),
        error: "Time is no longer available in this workspace. Remove the affected line and pull time again.",
      };
    }
    const misplaced = data.find((row) => row.engagement_id !== scope.engagementId);
    if (misplaced) {
      return {
        status: 400,
        timeLine: lineOf(misplaced.id),
        error: "Time does not belong to the invoice's engagement. Remove the affected line and pull time again.",
      };
    }
    for (const row of data) {
      if (row.billed_line_item_id !== null && owned.has(row.billed_line_item_id)) continue;
      if (unclearDates) {
        return { status: 400, error: "Enter both period dates or choose all service dates." };
      }
      const taken = row.billed_line_item_id !== null;
      const outside = !row.entry_date || (scope.periodStart && row.entry_date < scope.periodStart) ||
        (scope.periodEnd && row.entry_date > scope.periodEnd);
      if (taken || !row.billable || outside) {
        const reason = taken ? "already billed on another invoice" : "no longer billable or outside this period";
        return {
          status: 409,
          timeLine: lineOf(row.id),
          error: `Time is ${reason}. Remove the affected line and pull time again.`,
        };
      }
    }
  }
  return null;
}
