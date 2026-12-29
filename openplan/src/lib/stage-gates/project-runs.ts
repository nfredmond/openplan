import type { SupabaseClient } from "@supabase/supabase-js";

type Client = Pick<SupabaseClient, "from">;
type ReadError = { message: string; code?: string };

/** The three run tables a gate decision may cite, and where each one lives. */
export const RUN_CITATION_TABLES = {
  runId: { table: "runs", column: "run_id", label: "analysis run", titleColumn: "title" },
  modelRunId: { table: "model_runs", column: "model_run_id", label: "model run", titleColumn: "run_title" },
  countyRunId: { table: "county_runs", column: "county_run_id", label: "county run", titleColumn: "run_name" },
} as const;

export type RunCitationKey = keyof typeof RUN_CITATION_TABLES;

export type CitableProjectRun = { id: string; title: string; status?: string | null; created_at?: string | null };

/**
 * The PostgREST `or` filter that keeps only the runs one project may cite: runs
 * made for it, runs attached to its scenarios, and runs of its models and
 * scenario sets.
 *
 * Nothing in the product files a county validation run under a project, so one
 * with no project covers its whole county and stays citable. One filed under
 * another project does not.
 */
async function projectRunFilter(
  supabase: Client,
  projectId: string,
  kind: RunCitationKey
): Promise<{ filter: string; error: null } | { filter: null; error: ReadError }> {
  const own = `project_id.eq.${projectId}`;
  if (kind === "countyRunId") return { filter: `${own},project_id.is.null`, error: null };

  const [sets, models, linkedModels] = await Promise.all([
    // Entries and sets reference each other twice, so the join names its key.
    supabase
      .from("scenario_sets")
      .select("id, scenario_entries!scenario_entries_scenario_set_id_fkey(attached_run_id, attached_model_run_id)")
      .eq("project_id", projectId),
    kind === "modelRunId" ? supabase.from("models").select("id").eq("project_id", projectId) : null,
    kind === "modelRunId"
      ? supabase.from("model_links").select("model_id").eq("link_type", "project_record").eq("linked_id", projectId)
      : null,
  ]);
  const error = sets.error ?? models?.error ?? linkedModels?.error;
  if (error) return { filter: null, error };

  const setRows = (sets.data ?? []) as Array<{
    id: string;
    scenario_entries: Array<{ attached_run_id: string | null; attached_model_run_id: string | null }> | null;
  }>;
  const attached = setRows
    .flatMap((set) => set.scenario_entries ?? [])
    .map((entry) => (kind === "runId" ? entry.attached_run_id : entry.attached_model_run_id));
  const within = (column: string, ids: Array<string | null>) => {
    const present = [...new Set(ids.filter((id): id is string => Boolean(id)))];
    return present.length > 0 ? [`${column}.in.(${present.join(",")})`] : [];
  };

  return {
    filter: [
      own,
      ...within("id", attached),
      ...(kind === "modelRunId"
        ? [
            ...within("scenario_set_id", setRows.map((set) => set.id)),
            ...within("model_id", [
              ...((models?.data ?? []) as Array<{ id: string }>).map((model) => model.id),
              ...((linkedModels?.data ?? []) as Array<{ model_id: string }>).map((link) => link.model_id),
            ]),
          ]
        : []),
    ].join(","),
    error: null,
  };
}

/** Whether this project may cite this run. A failed read is an error, never a yes. */
export async function projectMayCiteRun(
  supabase: Client,
  project: { id: string; workspace_id: string },
  kind: RunCitationKey,
  runId: string
): Promise<{ allowed: boolean; error: ReadError | null }> {
  const { filter, error: linkError } = await projectRunFilter(supabase, project.id, kind);
  if (linkError) return { allowed: false, error: linkError };
  const { data, error } = await supabase
    .from(RUN_CITATION_TABLES[kind].table)
    .select("id")
    .eq("id", runId)
    .eq("workspace_id", project.workspace_id)
    .or(filter)
    .maybeSingle();
  return { allowed: Boolean(data) && !error, error };
}

/** The newest runs this project may cite. Only a finished model run is evidence. */
export async function readCitableProjectRuns(
  supabase: Client,
  project: { id: string; workspace_id: string },
  kind: "runId" | "modelRunId"
): Promise<{ data: CitableProjectRun[] | null; error: ReadError | null }> {
  const { filter, error: linkError } = await projectRunFilter(supabase, project.id, kind);
  if (linkError) return { data: null, error: linkError };
  const { table, titleColumn } = RUN_CITATION_TABLES[kind];
  const runs = supabase
    .from(table)
    .select(`id, title:${titleColumn}, ${kind === "modelRunId" ? "status, " : ""}created_at`)
    .eq("workspace_id", project.workspace_id)
    .or(filter);
  const { data, error } = await (kind === "modelRunId" ? runs.eq("status", "succeeded") : runs)
    .order("created_at", { ascending: false })
    .limit(50);
  return { data: data as CitableProjectRun[] | null, error };
}
