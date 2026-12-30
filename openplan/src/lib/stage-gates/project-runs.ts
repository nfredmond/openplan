import type { SupabaseClient } from "@supabase/supabase-js";

import { analysisRunHref } from "@/lib/analysis/run-link";
import type { RunCitation } from "@/lib/stage-gates/summary";
import { readEveryPageAsResult, type PagedReadPage } from "@/lib/supabase/paged-read";

type Client = Pick<SupabaseClient, "from">;
type ReadError = { message: string; code?: string | null };

/** The three run tables a gate decision may cite, and where each one lives. */
export const RUN_CITATION_TABLES = {
  runId: { table: "runs", column: "run_id", label: "analysis run" },
  modelRunId: { table: "model_runs", column: "model_run_id", label: "model run" },
  countyRunId: { table: "county_runs", column: "county_run_id", label: "county run" },
} as const;

export type RunCitationKey = keyof typeof RUN_CITATION_TABLES;

export type CitableProjectRun = { id: string; title: string; status?: string | null; created_at?: string | null; model_id?: string | null };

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

const CITABLE_RUN_COLUMNS: Record<RunCitationKey, string> = {
  runId: "id, title, created_at",
  modelRunId: "id, title:run_title, status, created_at, model_id",
  countyRunId: "id, title:run_name, status:stage, created_at",
};

/** Every run this project may cite, newest first. Only a finished model run is evidence. */
export async function readCitableProjectRuns(
  supabase: Client,
  project: { id: string; workspace_id: string },
  kind: RunCitationKey
): Promise<{ data: CitableProjectRun[] | null; error: ReadError | null }> {
  const { filter, error: linkError } = await projectRunFilter(supabase, project.id, kind);
  if (linkError) return { data: null, error: linkError };
  return readEveryPageAsResult<CitableProjectRun, ReadError>((from, to) => {
    const runs = supabase.from(RUN_CITATION_TABLES[kind].table).select(CITABLE_RUN_COLUMNS[kind], { count: "exact" })
      .eq("workspace_id", project.workspace_id);
    const page: unknown = (kind === "modelRunId" ? runs.eq("status", "succeeded") : runs)
      .or(filter)
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, to);
    // The columns are chosen by kind, so the client cannot type the rows.
    return page as PromiseLike<PagedReadPage<CitableProjectRun, ReadError>>;
  }, "This project has more runs than could be read.", { exactCount: true });
}

const RUN_HREFS: Record<RunCitationKey, (run: CitableProjectRun) => string> = {
  runId: (run) => analysisRunHref(run.id),
  modelRunId: (run) => `/models/${run.model_id}?citedRunId=${run.id}#model-run-${run.id}`,
  countyRunId: (run) => `/county-runs/${run.id}`,
};

/** The name and page of each cited run, by kind and id. The three tables have independent keys. */
export type CitedRuns = Record<string, { title: string; href: string }>;

/**
 * The runs these decisions cite, read as the signed-in person. One they may not
 * open is left out, and so is one from another workspace.
 */
export async function readCitedRuns(
  supabase: Client,
  workspaceId: string,
  citations: Array<RunCitation | null>
): Promise<{ data: CitedRuns; error: ReadError | null }> {
  const kinds = Object.keys(RUN_CITATION_TABLES) as RunCitationKey[];
  const reads = await Promise.all(
    kinds.map(async (kind) => {
      const ids = [...new Set(citations.flatMap((cited) => (cited?.kind === kind ? [cited.id] : [])))];
      if (ids.length === 0) return { runs: [], error: null };
      const { data, error } = await supabase
        .from(RUN_CITATION_TABLES[kind].table)
        .select(CITABLE_RUN_COLUMNS[kind])
        .eq("workspace_id", workspaceId)
        .in("id", ids);
      const rows = (error ? [] : data ?? []) as unknown as CitableProjectRun[];
      return { runs: rows.map((run) => [`${kind}:${run.id}`, { title: run.title, href: RUN_HREFS[kind](run) }] as const), error };
    })
  );
  return {
    data: Object.fromEntries(reads.flatMap((read) => read.runs)),
    error: reads.find((read) => read.error)?.error ?? null,
  };
}
