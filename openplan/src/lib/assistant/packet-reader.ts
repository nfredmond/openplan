import type { ReportPacketFreshnessLoad } from "@/lib/reports/packet-freshness-loader";

/** One per assistant request. A chat may open other surfaces after the first response starts. */
export function createPacketReader(supabase: unknown) {
  const reads = new Map<string, Promise<ReportPacketFreshnessLoad>>();
  return (workspaceId: string) => {
    let pending = reads.get(workspaceId);
    if (!pending) {
      pending = import("@/lib/reports/packet-freshness-loader")
        .then(({ loadReportPacketFreshness }) => loadReportPacketFreshness(supabase, { workspaceId }));
      reads.set(workspaceId, pending);
    }
    return pending;
  };
}

export type PacketReader = ReturnType<typeof createPacketReader>;
