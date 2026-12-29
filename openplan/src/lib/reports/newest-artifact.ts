import type { SupabaseClient } from "@supabase/supabase-js";
import { readEveryPageByIds } from "@/lib/supabase/paged-read";

/** A report's newest file: when it was generated and the source context it stored. */
export type NewestReportArtifact = {
  report_id: string;
  generated_at: string;
  metadata_json: { sourceContext: unknown } | null;
};

/**
 * The newest file of each report, one row per report however often it was
 * generated. Only the stored source context is read: the same column holds the
 * whole report document, which a list never shows. The context is cast to text
 * and parsed here, as the packet freshness loader reads it.
 */
export async function loadNewestReportArtifacts(
  supabase: Pick<SupabaseClient, "from">,
  reportIds: readonly string[]
): Promise<{ data: NewestReportArtifact[] | null; error: { message: string } | null }> {
  const read = await readEveryPageByIds<{ id: string; report_artifacts: unknown }>(
    reportIds,
    (batch, from, to) =>
      supabase
        .from("reports")
        .select("id, report_artifacts!report_id(generated_at, sourceContext:metadata_json->sourceContext::text)")
        .in("id", batch)
        .order("generated_at", { ascending: false, referencedTable: "report_artifacts" })
        .order("id", { ascending: false, referencedTable: "report_artifacts" })
        .limit(1, { referencedTable: "report_artifacts" })
        .order("id", { ascending: true })
        .range(from, to),
    "The report file read stopped before its last page."
  );
  if (read.error) return { data: null, error: read.error };

  const data = (read.data ?? []).flatMap((row): NewestReportArtifact[] => {
    const newest = [row.report_artifacts].flat()[0] as { generated_at?: unknown; sourceContext?: unknown } | null | undefined;
    if (!newest || typeof newest.generated_at !== "string") return [];
    return [{
      report_id: row.id,
      generated_at: newest.generated_at,
      metadata_json: typeof newest.sourceContext === "string" ? { sourceContext: JSON.parse(newest.sourceContext) as unknown } : null,
    }];
  });
  return { data, error: null };
}
