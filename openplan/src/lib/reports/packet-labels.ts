export const PACKET_FRESHNESS_LABELS = {
  NO_PACKET: "No packet",
  REFRESH_RECOMMENDED: "Refresh recommended",
  CURRENT: "Packet current",
} as const;

export type PacketFreshnessLabel =
  (typeof PACKET_FRESHNESS_LABELS)[keyof typeof PACKET_FRESHNESS_LABELS];

export const PACKET_FRESHNESS_DETAIL = {
  NO_PACKET: "No generated packet is attached to this report yet.",
  REFRESH_RECOMMENDED:
    "The report or one of its tracked source records changed after the latest packet was generated.",
  CURRENT:
    "The latest packet is current with the saved report record and tracked source timestamps.",
} as const;

export function isPacketFreshnessLabel(value: string | null | undefined): value is PacketFreshnessLabel {
  return (
    value === PACKET_FRESHNESS_LABELS.NO_PACKET
    || value === PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED
    || value === PACKET_FRESHNESS_LABELS.CURRENT
  );
}
