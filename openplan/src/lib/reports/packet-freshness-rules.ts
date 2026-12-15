import type { ReportPacketFreshness } from "./catalog";
import { PACKET_FRESHNESS_LABELS } from "./packet-labels";

export type PacketArtifact = {
  id?: string;
  generated_at: string;
  metadata_json: Record<string, unknown> | null;
};

/** Newest-first crash acquisition rows, reduced to the latest acquisition time per project. */
export function latestSafetyAtByProject(
  rows: ReadonlyArray<{ project_id: string | null; created_at: string }>
): Map<string, string> {
  const latest = new Map<string, string>();
  for (const row of rows) {
    if (row.project_id && !latest.has(row.project_id)) latest.set(row.project_id, row.created_at);
  }
  return latest;
}

/** What a packet's freshness means for work: one of four answers, never a blank. */
export type PacketFreshnessStanding =
  | { state: "no_packet" }
  | { state: "current" }
  | { state: "stale"; reasons: string[] }
  | { state: "unassessed"; reasons: string[] };

/** The flag a successful upstream model run sets on a packet (20260416000049). */
export type RtpBasisStaleFlag = { reason: string | null; markedAt: string | null };

/** The sentence the RTP report page shows when the flag carries no reason. */
export const RTP_BASIS_STALE_FALLBACK_REASON =
  "An upstream model run succeeded after this packet was last generated.";

/** Classify the shared label, retaining an optional upstream-run reason for other callers. */
export function classifyPacketFreshness(
  freshness: ReportPacketFreshness,
  basisStale: RtpBasisStaleFlag | null
): PacketFreshnessStanding {
  if (freshness.label === PACKET_FRESHNESS_LABELS.NO_PACKET) return { state: "no_packet" };
  const basisReason = basisStale ? basisStale.reason?.trim() || RTP_BASIS_STALE_FALLBACK_REASON : null;
  if (freshness.label === PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED) {
    return { state: "stale", reasons: [freshness.detail, ...(basisReason ? [basisReason] : [])] };
  }
  if (basisReason) return { state: "stale", reasons: [basisReason] };
  if (freshness.label === PACKET_FRESHNESS_LABELS.CURRENT) return { state: "current" };
  return { state: "unassessed", reasons: [freshness.detail] };
}
