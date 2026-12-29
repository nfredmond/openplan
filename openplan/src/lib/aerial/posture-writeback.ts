import { readEveryPageAsResult, readEveryPageByIds } from "@/lib/supabase/paged-read";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  buildAerialProjectPosture,
  type AerialProjectPosture,
} from "@/lib/aerial/catalog";

export type AerialPostureWritebackSupabaseLike = Pick<SupabaseClient, "from">;

export type AerialPostureWritebackResult = {
  posture: AerialProjectPosture | null;
  updatedAt: string | null;
  error: { message: string; code?: string | null } | null;
};

export type RebuildAerialProjectPostureInput = {
  supabase: AerialPostureWritebackSupabaseLike;
  projectId: string;
  workspaceId: string;
  now?: () => Date;
};

export async function rebuildAerialProjectPosture({
  supabase,
  projectId,
  workspaceId,
  now = () => new Date(),
}: RebuildAerialProjectPostureInput): Promise<AerialPostureWritebackResult> {
  const missions = await readEveryPageAsResult(
    (from, to) => supabase
      .from("aerial_missions")
      .select("id, status")
      .eq("workspace_id", workspaceId)
      .eq("project_id", projectId)
      .order("id")
      .range(from, to),
    "Could not count all aerial missions."
  );
  if (missions.error) return { posture: null, updatedAt: null, error: missions.error };

  const packages = await readEveryPageByIds<{ status: string; verification_readiness: string }>(
    (missions.data ?? []).map((mission) => mission.id),
    (batch, from, to) => supabase
      .from("aerial_evidence_packages")
      .select("status, verification_readiness")
      .eq("workspace_id", workspaceId)
      .in("mission_id", batch)
      .order("id")
      .range(from, to),
    "Could not count all aerial evidence packages."
  );
  if (packages.error) return { posture: null, updatedAt: null, error: packages.error };

  const posture = buildAerialProjectPosture(missions.data ?? [], packages.data ?? []);
  const updatedAt = now().toISOString();

  // Aerial posture lives in its own aerial-owned table (aerial_project_posture),
  // not as a column on the shared `projects` table. Upsert keyed on project_id so
  // repeated rebuilds refresh in place.
  const updateResult = await supabase
    .from("aerial_project_posture")
    .upsert(
      {
        project_id: projectId,
        workspace_id: workspaceId,
        posture,
        updated_at: updatedAt,
      },
      { onConflict: "project_id" }
    );

  if (updateResult.error) {
    return {
      posture,
      updatedAt: null,
      error: {
        message: updateResult.error.message,
        code: updateResult.error.code ?? null,
      },
    };
  }

  return { posture, updatedAt, error: null };
}
