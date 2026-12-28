/**
 * The projects a planner can still add to one regional plan: every project in
 * the plan's own workspace that the plan does not list yet.
 *
 * Scoped to the plan's workspace, never to every workspace the member belongs
 * to, because the link route refuses a project from another workspace. Paged,
 * because the server caps one read with no error and a short list would hide
 * projects. A read that failed or stopped part way answers `failed`, never an
 * empty list: "nothing left to add" is a statement about the plan.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { readEveryPage } from "@/lib/supabase/paged-read";

export type RtpAddableProject = { id: string; name: string; status: string | null };

export type RtpAddableProjectsRead = {
  projects: RtpAddableProject[];
  /**
   * Every project in the workspace, in the plan or not. Zero means there is
   * nothing to add anywhere, which is not "every project is already in this
   * plan". Meaningless when `error` is set.
   */
  workspaceProjectCount: number;
  /** The read's error, or a stated reason when it stopped part way. Null when the list is complete. */
  error: { message: string } | null;
};

export async function loadRtpAddableProjects(
  supabase: Pick<SupabaseClient, "from">,
  input: { workspaceId: string; linkedProjectIds: readonly string[] }
): Promise<RtpAddableProjectsRead> {
  const read = await readEveryPage<RtpAddableProject>(
    (from, toInclusive) =>
      supabase
        .from("projects")
        .select("id, name, status")
        .eq("workspace_id", input.workspaceId)
        .order("name", { ascending: true })
        .order("id", { ascending: true })
        .range(from, toInclusive) as PromiseLike<{ data: RtpAddableProject[] | null; error: { message: string } | null }>
  );

  if (!read.complete) {
    return {
      projects: [],
      workspaceProjectCount: 0,
      error: read.error ?? { message: "The project list could not be read in full." },
    };
  }

  const linked = new Set(input.linkedProjectIds);
  return {
    projects: read.rows.filter((project) => !linked.has(project.id)),
    workspaceProjectCount: read.rows.length,
    error: null,
  };
}
