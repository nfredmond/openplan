import { cache } from "react";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { loadWorkspaceContext } from "@/lib/workspaces/current";
import { WorkspaceSwitchButton } from "./workspace-switcher";

/** Only after a scoped miss. Share the signed-in reader's lookup between layout and page. */
export const linkedRecordWorkspace = cache(async (
  table: "rtp_cycles" | "programs", id: string, userId: string, currentWorkspaceId: string
) => {
  const client = await createClient();
  const records = table === "programs" ? client.from("programs") : client.from("rtp_cycles");
  const { data, error } = await records.select("id, workspace_id").eq("id", id).maybeSingle();
  if (error || !data || data.workspace_id === currentWorkspaceId) return null;
  const { options } = await loadWorkspaceContext(client, userId);
  return options.find(option => option.id === data.workspace_id) ?? null;
});

/** Refresh the same link after a deliberate switch, preserving the section and query. */
export async function offerRecordWorkspaceSwitch(...args: Parameters<typeof linkedRecordWorkspace>) {
  const workspace = await linkedRecordWorkspace(...args);
  if (!workspace) notFound();
  return (
    <section className="space-y-3 p-6">
      <h1 className="text-xl font-semibold">Switch to open this link</h1>
      <WorkspaceSwitchButton workspaceId={workspace.id} workspaceName={workspace.name} className="max-w-full [overflow-wrap:anywhere]" />
    </section>
  );
}
