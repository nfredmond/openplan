import type { createClient } from "@/lib/supabase/server";
import type { ProjectRtpLinkRow, RtpCycleRow } from "./_types";

type Client = Awaited<ReturnType<typeof createClient>>;
type ProjectScope = { id: string; workspace_id: string };

// The project shows up to four reports. Only a complete, scoped response can
// establish that the list is empty or that every packet in that sample is current.
export async function recentProjectReports(client: Client, project: ProjectScope) {
  const unavailable = { data: [], count: null, error: { message: "The recent report list could not be verified." } };
  try {
    const result = await client
      .from("reports")
      .select(
        "id, workspace_id, project_id, title, summary, report_type, status, updated_at, generated_at, latest_artifact_kind",
        { count: "exact" }
      )
      .eq("workspace_id", project.workspace_id)
      .eq("project_id", project.id)
      .order("updated_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(4);
    if (result.error) return { ...unavailable, error: result.error };
    const { data, count } = result;
    if (count === null || !Number.isSafeInteger(count) || count < 0 || !Array.isArray(data) ||
        data.length !== Math.min(4, count)) return unavailable;
    const ids = new Set<string>();
    for (const row of data) {
      if (row?.workspace_id !== project.workspace_id || row.project_id !== project.id ||
          typeof row.id !== "string" || !row.id.trim() || ids.has(row.id)) return unavailable;
      ids.add(row.id);
    }
    return result;
  } catch {
    return unavailable;
  }
}

// Use the same workspace list for the summary and the editor. A missing
// cycle must not turn a saved link into an invitation to create it again.
export async function readProjectRtpCycles(client: Client, project: ProjectScope) {
  const unavailable = {
    data: [], cycles: [], error: { message: "The regional plan links could not be verified." },
  };
  try {
    const links = await client
      .from("project_rtp_cycle_links")
      .select(
        "id, workspace_id, project_id, rtp_cycle_id, portfolio_role, priority_rationale, priority_scores, evidence_model_run_id, horizon_band_id, estimated_cost, cost_basis_year, created_at",
        { count: "exact" }
      )
      .eq("workspace_id", project.workspace_id)
      .eq("project_id", project.id)
      .order("created_at", { ascending: false });
    if (links.error) return { ...unavailable, error: links.error };
    if (!Array.isArray(links.data) || links.count !== links.data.length) return unavailable;

    const cycles = await client
      .from("rtp_cycles")
      .select("id, workspace_id, title, status, geography_label, horizon_start_year, horizon_end_year", { count: "exact" })
      .eq("workspace_id", project.workspace_id)
      .order("updated_at", { ascending: false });
    if (cycles.error) return { ...unavailable, error: cycles.error };
    if (!Array.isArray(cycles.data) || cycles.count !== cycles.data.length) return unavailable;
    const available = new Set<string>();
    for (const cycle of cycles.data) {
      if (cycle?.workspace_id !== project.workspace_id || typeof cycle.id !== "string" ||
          !cycle.id.trim() || available.has(cycle.id)) return unavailable;
      available.add(cycle.id);
    }
    const linked = new Set<string>();
    const ids = new Set<string>();
    for (const link of links.data) {
      if (link?.workspace_id !== project.workspace_id || link.project_id !== project.id ||
          typeof link.id !== "string" || !link.id.trim() || ids.has(link.id) ||
          !available.has(link.rtp_cycle_id) || linked.has(link.rtp_cycle_id) ||
          !["constrained", "illustrative", "candidate"].includes(link.portfolio_role)) return unavailable;
      linked.add(link.rtp_cycle_id);
      ids.add(link.id);
    }
    return { data: links.data as ProjectRtpLinkRow[], cycles: cycles.data as RtpCycleRow[], error: null };
  } catch {
    return unavailable;
  }
}
