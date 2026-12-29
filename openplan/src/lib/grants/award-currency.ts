import { formatMoney } from "@/lib/money/format";

/**
 * A grant or award amount to the cent, or "Unassessed" when none is recorded.
 *
 * Kept apart from `page-helpers.ts` so a browser component that prints an
 * amount does not also download the Grants page's queue and evidence helpers.
 */
export function formatCurrency(value: number | string | null | undefined) {
  if (value === null || value === undefined || value === "" || !Number.isFinite(Number(value))) return "Unassessed";
  return formatMoney(value, { precision: "cents", absent: "Unassessed" });
}
