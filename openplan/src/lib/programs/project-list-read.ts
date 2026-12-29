import type { SupabaseClient } from "@supabase/supabase-js";
import { readEveryPageAsResult, readEveryPageByIds, type PagedReadPage } from "@/lib/supabase/paged-read";
import {
  buildProgramProjectRows,
  type ProgramProjectPlanRecord,
  type ProgramProjectRecord,
  type ProgramProjectRow,
} from "@/lib/programs/project-list";

type ReadError = { message: string; code?: string | null };
type ReadResult<Row> = { data: Row[] | null; error: ReadError | null };

/**
 * The projects in one program: its primary project and every linked one. The
 * page and the file both read them here. Any failed read fails the list.
 */
export async function readProgramProjectRows(
  supabase: Pick<SupabaseClient, "from">,
  program: { id: string; workspace_id: string; project_id: string | null }
): Promise<ReadResult<ProgramProjectRow>> {
  const links = await readEveryPageAsResult<{ linked_id: string }, ReadError>(
    (from, to) =>
      supabase
        .from("program_links")
        .select("linked_id")
        .eq("program_id", program.id)
        .eq("link_type", "project_record")
        .order("id", { ascending: true })
        .range(from, to),
    "The program's project links could not be read to the end."
  );
  if (links.error || !links.data) return { data: null, error: links.error };

  const projectIds = [
    ...new Set([...(program.project_id ? [program.project_id] : []), ...links.data.map((link) => link.linked_id)]),
  ];

  const [projects, planLinks] = await Promise.all([
    readEveryPageByIds<ProgramProjectRecord, ReadError>(
      projectIds,
      (batch, from, to) =>
        supabase
          .from("projects")
          .select(
            "id, name, status, delivery_phase, estimated_cost_amount::text, estimated_cost_currency, estimated_cost_basis_year"
          )
          .eq("workspace_id", program.workspace_id)
          .in("id", batch)
          .order("id", { ascending: true })
          .range(from, to) as PromiseLike<PagedReadPage<ProgramProjectRecord, ReadError>>,
      "The program's projects could not be read to the end."
    ),
    readEveryPageByIds<ProgramProjectPlanRecord, ReadError>(
      projectIds,
      (batch, from, to) =>
        supabase
          .from("project_rtp_cycle_links")
          .select("project_id, portfolio_role, rtp_cycles(title)")
          .eq("workspace_id", program.workspace_id)
          .in("project_id", batch)
          .order("id", { ascending: true })
          .range(from, to) as PromiseLike<PagedReadPage<ProgramProjectPlanRecord, ReadError>>,
      "The regional plans these projects are in could not be read to the end."
    ),
  ]);
  if (projects.error || !projects.data) return { data: null, error: projects.error };
  if (planLinks.error || !planLinks.data) return { data: null, error: planLinks.error };

  return {
    data: buildProgramProjectRows({ projectIds, projects: projects.data, planLinks: planLinks.data }),
    error: null,
  };
}
