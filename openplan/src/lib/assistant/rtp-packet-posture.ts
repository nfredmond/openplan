import {
  PACKET_FRESHNESS_LABELS,
  type PacketFreshnessLabel,
} from "@/lib/reports/packet-labels";

export const unknownPacket = {
  label: "Source evidence unassessed", tone: "warning",
  detail: "The file and its sources could not be checked. Open the report to review the evidence.",
} as const;

export type RtpPacketWorkPosture = "generate" | "refresh" | "release" | "check";

export type RtpPacketFreshnessLabel = PacketFreshnessLabel;

export function resolveRtpPacketWorkPostureFromFreshnessLabel(
  label: string | null | undefined
): RtpPacketWorkPosture {
  if (label === PACKET_FRESHNESS_LABELS.NO_PACKET) return "generate";
  if (label === PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED) return "refresh";
  return label === PACKET_FRESHNESS_LABELS.CURRENT ? "release" : "check";
}

export function resolveRtpPacketWorkPostureFromCounts(args: {
  linkedReportCount?: number;
  unassessedCount?: number;
  noPacketCount: number;
  refreshRecommendedCount: number;
}): RtpPacketWorkPosture {
  if (args.noPacketCount > 0) return "generate";
  if (args.refreshRecommendedCount > 0) return "refresh";
  if (args.unassessedCount) return "check";
  if (args.linkedReportCount === 0) return "generate";
  return "release";
}

export function compareRtpPacketPostureForCycle(
  leftLabel: string | null | undefined,
  rightLabel: string | null | undefined
): number {
  const postureRank = (label: string | null | undefined): number => {
    const posture = resolveRtpPacketWorkPostureFromFreshnessLabel(label);
    if (posture === "generate") return 0;
    if (posture === "refresh") return 1;
    return posture === "check" ? 2 : 3;
  };

  return postureRank(leftLabel) - postureRank(rightLabel);
}
