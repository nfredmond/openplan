import { formatMoney } from "@/lib/money/format";
import type { BoardPacketFilter, PacketAttention, PlanStageFilter } from "./_types";

/**
 * RTP registry figures round to the dollar. Any surface that uses this must
 * carry `ROUNDED_MONEY_NOTE` (or, where the same records also appear in the
 * invoicing register to the cent, `ROUNDED_MONEY_NOTE_RECONCILES_TO_LEDGER`)
 * beside the figures.
 */
export function formatUsdWholeAmount(value: number) {
  return formatMoney(value, { precision: "whole", absent:"Unassessed" });
}

export const PLAN_STAGE_FILTERS: ReadonlyArray<{ value: PlanStageFilter; label: string }> = [
  { value: "draft", label: "Draft" },
  { value: "public_review", label: "Public review" },
  { value: "adopted", label: "Adopted" },
  // Offered only while archived plans are shown.
  { value: "archived", label: "Archived" },
];

export const BOARD_PACKET_FILTERS: ReadonlyArray<{ value: BoardPacketFilter; label: string }> = [
  { value: "none", label: "Not made yet" },
  { value: "outdated", label: "Out of date" },
  { value: "made", label: "Made" },
];

/** An address that names no known filter shows every plan. */
export function readFilter<T extends string>(
  options: ReadonlyArray<{ value: T }>,
  value: string | undefined
): T | null {
  return options.find((option) => option.value === value)?.value ?? null;
}

/** The three answers a planner needs, from the five states the packet buttons act on. */
export function boardPacketState(attention: PacketAttention): BoardPacketFilter {
  if (attention === "missing" || attention === "generate") return "none";
  return attention === "current" ? "made" : "outdated";
}

export function buildRtpListHref(filters: {
  stage: PlanStageFilter | null;
  packet: BoardPacketFilter | null;
  /** Show previous plans kept for the record. Off by default. */
  archived: boolean;
}) {
  const params = new URLSearchParams();
  if (filters.stage) params.set("status", filters.stage);
  if (filters.packet) params.set("packet", filters.packet);
  if (filters.archived) params.set("archived", "1");
  const query = params.toString();
  return query ? `/rtp?${query}` : "/rtp";
}
