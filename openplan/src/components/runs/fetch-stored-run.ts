import type { Run } from "@/components/runs/RunHistory";
import { describeRequestFailure, isNetworkFailure } from "@/lib/http/request-failure";

/** A read saves nothing, so a lost connection needs no warning about saved changes. */
export function describeReadFailure(error: unknown, action: string): string {
  return isNetworkFailure(error)
    ? `Could not ${action}. Check your connection and try again.`
    : describeRequestFailure(error, action);
}

/** One saved run with its map data and written results. Null when this workspace has no such run. */
export async function fetchStoredRun(workspaceId: string, runId: string): Promise<Run | null> {
  const response = await fetch(
    `/api/runs?workspaceId=${encodeURIComponent(workspaceId)}&id=${encodeURIComponent(runId)}`,
    { method: "GET" }
  );

  if (response.status === 404) return null;

  const payload = (await response.json().catch(() => ({}))) as { run?: Run; error?: string };
  if (!response.ok || !payload.run) {
    throw new Error(payload.error ?? "The run could not be loaded.");
  }
  return payload.run;
}
