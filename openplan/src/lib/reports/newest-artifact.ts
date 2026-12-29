import type { SupabaseClient } from "@supabase/supabase-js";
import { readEveryPageByIds } from "@/lib/supabase/paged-read";

/** A report's newest file: when it was generated and the comparison links it stored. */
export type NewestReportArtifact = {
  report_id: string;
  generated_at: string;
  metadata_json: { sourceContext: unknown } | null;
};

export type ReportWithFile = {
  id: string;
  report_artifacts?: { generated_at: string; scenarioSetLinks: unknown }[];
};

/** Both plan pages use only comparison links. Order and limit the child, never the reports. */
export function reportsWithNewestComparison(
  supabase: Pick<SupabaseClient, "from">,
  columns: string,
  filter: "id" | "project_id",
  ids: string[]
) {
  return supabase.from("reports")
    .select(`${columns}, report_artifacts!report_id(generated_at, scenarioSetLinks:metadata_json->sourceContext->scenarioSetLinks)`)
    .in(filter, ids)
    .order("generated_at", { ascending: false, referencedTable: "report_artifacts" })
    .order("id", { ascending: false, referencedTable: "report_artifacts" })
    .limit(1, { referencedTable: "report_artifacts" });
}

export function newestComparisonArtifacts(reports: ReportWithFile[]): NewestReportArtifact[] {
  return reports.flatMap((row) => {
    const file = row.report_artifacts?.[0];
    if (!file || typeof file.generated_at !== "string") return [];
    const { scenarioSetLinks } = file;
    return [{
      report_id: row.id,
      generated_at: file.generated_at,
      metadata_json: Array.isArray(scenarioSetLinks) ? { sourceContext: { scenarioSetLinks } } : null,
    }];
  });
}

export async function loadNewestReportArtifacts(
  supabase: Pick<SupabaseClient, "from">,
  reportIds: readonly string[]
): Promise<{ data: NewestReportArtifact[] | null; error: { message: string } | null }> {
  const read = await readEveryPageByIds<ReportWithFile>(
    reportIds,
    (batch, from, to) =>
      reportsWithNewestComparison(supabase, "id", "id", batch)
        .order("id", { ascending: true })
        .range(from, to),
    "The report file read stopped before its last page."
  );
  if (read.error) return { data: null, error: read.error };
  return { data: newestComparisonArtifacts(read.data ?? []), error: null };
}
