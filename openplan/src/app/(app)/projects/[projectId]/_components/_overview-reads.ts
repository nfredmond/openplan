import type { createClient } from "@/lib/supabase/server";
import { SAFETY_CRASH_EVIDENCE_INGEST_PROJECTION, type SafetyCrashEvidenceSupabaseLike } from "@/lib/safety/crash-evidence";
import { loadProjectRtpSafetyEvidence, type RtpSafetyEvidence } from "@/lib/rtp/safety-evidence";
import { looksLikePendingSchema } from "@/lib/supabase/pending-schema";
import type { ProjectRtpLinkRow, ProjectSafetyIngestRow, RtpCycleRow } from "./_types";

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

// Prefer runs attributed to THIS project (run-provenance migration). A
// deployment without the project_id column falls back to the workspace-wide
// recency view this page always had — attribution is additive, not required.
// Both results go back unclassified: the page checks each where it lists them.
export async function readProjectRuns(client: Client, project: ProjectScope) {
  const projectRunsResult = await client
    .from("runs")
    .select("id, title, created_at, summary_text")
    .eq("project_id", project.id)
    .order("created_at", { ascending: false })
    .limit(5);
  const attributed = projectRunsResult.error ? [] : (projectRunsResult.data ?? []);
  const recentRunsResult =
    attributed.length > 0
      ? projectRunsResult
      : await client
          .from("runs")
          .select("id, title, created_at, summary_text")
          .eq("workspace_id", project.workspace_id)
          .order("created_at", { ascending: false })
          .limit(5);
  return { projectRunsResult, recentRunsResult };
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

type CrashRequest = ProjectSafetyIngestRow & { workspace_id: string; project_id: string };
type SafetyRead = {
  count: number | null;
  latest: CrashRequest | null;
  latestIssue: string | null;
  evidence: RtpSafetyEvidence | null;
  notice: string | null;
  state: "unavailable" | "pending" | "readable";
};

const REQUEST_ISSUES: Record<string, string> = {
  pending: "The latest crash data request is waiting to start.",
  fetching: "The latest crash data request is still running.",
  failed: "The latest crash data request failed.",
  no_coverage: "The latest crash data request found no source coverage for this area.",
};

// Postgres can return distinct requests within the same millisecond.
function requestTime(value: string) {
  const match = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,6}))?(Z|[+-]\d\d:\d\d)$/.exec(value);
  if (!match) return null;
  const ms = Date.parse(match[1] + match[3]);
  return Number.isFinite(ms) ? BigInt(ms) * BigInt(1000) + BigInt((match[2] ?? "").padEnd(6, "0")) : null;
}

function failedSafetyRead(error?: unknown): SafetyRead {
  const message = error && typeof error === "object" && "message" in error ? error.message : null;
  const pending = looksLikePendingSchema(typeof message === "string" ? message : undefined);
  return {
    count: null, latest: null, latestIssue: null, evidence: null,
    state: pending ? "pending" : "unavailable",
    notice: pending
      ? "Crash records are unavailable while setup is pending."
      : "Crash records could not be verified. Check Safety before using this rating.",
  };
}

// Keep the newest request distinct from the newest completed dataset. Requests
// can fail or remain in progress long after a planner has cited earlier records.
export async function readProjectSafety(client: Client, project: ProjectScope): Promise<SafetyRead> {
  async function latestRequest(readyOnly: boolean) {
    const scoped = client
      .from("safety_crash_ingests")
      .select(`workspace_id, ${SAFETY_CRASH_EVIDENCE_INGEST_PROJECTION}, coverage_state`, { count: "exact" })
      .eq("workspace_id", project.workspace_id)
      .eq("project_id", project.id);
    const result = await (readyOnly ? scoped.eq("status", "ready") : scoped)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1);
    if (result.error) throw result.error;
    const { count, data } = result;
    if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0 ||
        !Array.isArray(data) || data.length !== Math.min(1, count)) return null;
    if (count === 0) return { count, row: null };
    const row = data[0] as CrashRequest;
    if (row?.workspace_id !== project.workspace_id || row.project_id !== project.id ||
        typeof row.id !== "string" || !row.id.trim() ||
        typeof row.created_at !== "string" || requestTime(row.created_at) === null ||
        typeof row.source_label !== "string" || !row.source_label.trim() ||
        typeof row.coverage_state !== "string" || !row.coverage_state.trim() ||
        typeof row.status !== "string" || (row.status !== "ready" && (readyOnly || !Object.hasOwn(REQUEST_ISSUES, row.status))) ||
        typeof row.crash_count !== "number" || !Number.isSafeInteger(row.crash_count) || row.crash_count < 0 ||
        typeof row.geocoded_count !== "number" || !Number.isSafeInteger(row.geocoded_count) ||
        row.geocoded_count < 0 || row.geocoded_count > row.crash_count) return null;
    return { count, row };
  }

  try {
    const current = await latestRequest(false);
    if (!current) return failedSafetyRead();
    const { count, row: latest } = current;
    const latestIssue = latest && latest.status !== "ready" ? REQUEST_ISSUES[latest.status] : null;
    let completed = latest?.status === "ready" ? latest : null;
    if (!completed && count > 1 && latest) {
      const prior = await latestRequest(true);
      if (!prior || prior.count >= count) return failedSafetyRead();
      if (prior.row) {
        const first = requestTime(latest.created_at);
        const second = requestTime(prior.row.created_at);
        if (first === null || second === null || prior.row.id === latest.id || second > first ||
            (second === first && prior.row.id >= latest.id)) return failedSafetyRead();
      }
      completed = prior.row;
    }
    const evidence = completed
      ? await loadProjectRtpSafetyEvidence(client as unknown as SafetyCrashEvidenceSupabaseLike, {
          workspaceId: project.workspace_id, projectId: project.id, ingestRows: [completed],
        })
      : null;
    if (completed && !evidence) return failedSafetyRead();
    const notice = latestIssue && (evidence
      ? `${latestIssue} These records come from the last completed request.`
      : `${latestIssue} No completed crash data is available. Crash totals are unknown.`);
    return { count, latest, latestIssue, evidence, notice, state: "readable" };
  } catch (error) {
    return failedSafetyRead(error);
  }
}
