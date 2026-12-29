import { cache } from "react";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { loadWorkspaceContext } from "@/lib/workspaces/current";
import { RecordWorkspaceSwitch } from "./record-workspace-gate";

/** Only after a scoped miss. Share the signed-in reader's lookup between layout and page. */
export const linkedRecordWorkspace = cache(async (
  table: "rtp_cycles" | "programs" | "aerial_missions", id: string, userId: string, currentWorkspaceId: string
) => {
  const client = await createClient();
  const { data, error } = await client.from(table).select("id, workspace_id").eq("id", id).maybeSingle();
  if (error || !data || data.workspace_id === currentWorkspaceId) return null;
  const { options } = await loadWorkspaceContext(client, userId);
  return options.find(option => option.id === data.workspace_id) ?? null;
});

/**
 * For pages whose own read is scoped to the current workspace. A page that
 * reads by the reader's access sits inside `RecordWorkspaceGate` instead.
 */
export async function offerRecordWorkspaceSwitch(...args: Parameters<typeof linkedRecordWorkspace>) {
  const workspace = await linkedRecordWorkspace(...args);
  if (!workspace) notFound();
  return <RecordWorkspaceSwitch workspace={workspace} />;
}
