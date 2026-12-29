import type { WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { titleize } from "@/lib/reports/catalog";
import { asEngagementCampaignSnapshot, asNullableNumber, formatCompactDateTime } from "./_helpers";
import type {
  DriftItem,
  DriftStatus,
  EngagementCampaignLinkRow,
  EngagementCampaignSnapshot,
} from "./_types";

export function buildEngagementDriftItem(input: {
  calendar: WorkspaceCalendar | null;
  campaign: EngagementCampaignLinkRow | null;
  snapshot: EngagementCampaignSnapshot | null;
  snapshotCapturedAt: string | null;
  snapshotTotalItems: number | null;
  snapshotReadyForHandoff: number | null;
  liveCounts: { totalItems: number; moderationQueue: { readyForHandoffCount: number } } | null;
  /** The packet's own source record for this campaign. Read only when no handoff snapshot was saved. */
  packetRecord?: Record<string, unknown> | null;
}): DriftItem | null {
  const { campaign, liveCounts } = input;
  const handoffRecorded = Boolean(input.snapshot || input.snapshotCapturedAt) ||
    input.snapshotTotalItems !== null || input.snapshotReadyForHandoff !== null;
  // The report builder saves the campaign revision and comment counts a packet was made from.
  const packet = handoffRecorded ? null : input.packetRecord ?? null;
  const snapshot = input.snapshot ?? asEngagementCampaignSnapshot(packet && {
    id: packet.engagementCampaignId, title: packet.engagementCampaignTitle,
    status: packet.engagementCampaignStatus, updatedAt: packet.engagementCampaignUpdatedAt,
  });
  const snapshotTotalItems = input.snapshotTotalItems ?? asNullableNumber(packet?.engagementItemCount);
  const snapshotReadyForHandoff = input.snapshotReadyForHandoff ?? asNullableNumber(packet?.engagementReadyForHandoffCount);
  if (
    !campaign ||
    !liveCounts ||
    (!snapshot &&
      !input.snapshotCapturedAt &&
      snapshotTotalItems === null &&
      snapshotReadyForHandoff === null)
  ) return null;

  const snapshotStatus = snapshot?.status ?? null;
  const snapshotUpdatedAt = snapshot?.updatedAt ?? input.snapshotCapturedAt;
  const liveReadyForHandoff = liveCounts.moderationQueue.readyForHandoffCount;
  const status: DriftStatus =
    snapshotTotalItems !== null &&
    snapshotReadyForHandoff !== null &&
    (snapshotTotalItems !== liveCounts.totalItems ||
      snapshotReadyForHandoff !== liveReadyForHandoff)
      ? "count changed"
      : snapshotStatus !== null && snapshotStatus !== campaign.status
        ? "updated"
        : snapshotUpdatedAt !== null && snapshotUpdatedAt !== campaign.updated_at
          ? "updated"
          : "unchanged";

  return {
    key: "engagement",
    label: "Engagement handoff",
    status,
    detail:
      `Snapshot ${snapshotStatus ? `${titleize(snapshotStatus)} · ` : ""}${snapshotReadyForHandoff ?? 0} ready / ${snapshotTotalItems ?? 0} items · ${formatCompactDateTime(snapshotUpdatedAt, input.calendar)}. ` +
      `Live ${titleize(campaign.status)} · ${liveReadyForHandoff} ready / ${liveCounts.totalItems} items · ${formatCompactDateTime(campaign.updated_at, input.calendar)}.`,
  };
}
