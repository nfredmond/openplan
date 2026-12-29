/**
 * Time-to-invoice helpers — pure functions between the time-entry ledger
 * (invoicing_time_entries), the rate tables (invoicing_rate_tables /
 * invoicing_rate_entries), and draft client-invoice line items.
 *
 * Honesty rule this module exists to enforce: a rate is only ever LOOKED UP,
 * never invented. Time whose labor category resolves to no single rate is
 * grouped into drafts with a null rate, and the invoice composer must demand a
 * manual amount for those.
 *
 * Conventions shared with invoice-records.ts / receivables.ts: record-like
 * tolerant types (snake_case, number|string|null), exported constants, no I/O.
 */

import { parseCurrencyAmount } from "./invoice-records";

export const TIME_BILLING_UNIT_LABEL = "hour";

export type RateTableLike = {
  name: string;
  /** Null for a workspace default table. */
  engagementId: string | null;
  /** First day the table applies; null applies from the beginning. */
  effectiveDate: string | null;
  entries: Array<{ laborCategory: string; hourlyRate: number }>;
};

export type TimeEntryLike = {
  id?: string | null;
  staff_id?: string | null;
  engagement_id?: string | null;
  deliverable_id?: string | null;
  entry_date?: string | null;
  hours?: number | string | null;
  billable?: boolean | null;
  labor_category?: string | null;
  billed_line_item_id?: string | null;
};

export type ResolvedHourlyRate = {
  rate: number | null;
  /** The table that set the rate, or every table that tied. Empty when none lists the category. */
  tables: RateTableLike[];
};

export type DraftTimeLineItem = {
  description: string;
  /** Total hours in the group. */
  quantity: number;
  unit_label: typeof TIME_BILLING_UNIT_LABEL;
  /** The hourly rate, or null when the composer must demand a manual amount. A rate is NEVER invented. */
  unit_amount: number | null;
  deliverableId: string | null;
  sourceTimeEntryIds: string[];
};

export type UnbilledTimeSummary = {
  hours: number;
  entryCount: number;
  staffCount: number;
  oldestEntryDate: string | null;
};

function roundHours(value: number): number {
  return Math.round(value * 100) / 100;
}

function normalizeCategory(category: string | null | undefined): string | null {
  const trimmed = typeof category === "string" ? category.trim() : "";
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * The hourly rate in force on the day the hours were worked. The engagement's
 * own tables come first, then the workspace defaults. Within each, only the
 * table that started most recently counts, so a category it dropped is not
 * priced from the table it replaced. Two tables that started together and both
 * list the category give no rate.
 */
export function resolveHourlyRate(
  entry: Pick<TimeEntryLike, "engagement_id" | "entry_date" | "labor_category">,
  rateTables: readonly RateTableLike[]
): ResolvedHourlyRate {
  const category = normalizeCategory(entry.labor_category)?.toLowerCase();
  if (!category) return { rate: null, tables: [] };

  for (const engagementId of entry.engagement_id ? [entry.engagement_id, null] : [null]) {
    const started = rateTables.filter(
      (table) =>
        table.engagementId === engagementId &&
        (!table.effectiveDate || (entry.entry_date && table.effectiveDate <= entry.entry_date))
    );
    const latest = started.reduce((date, table) => ((table.effectiveDate ?? "") > date ? table.effectiveDate! : date), "");
    const matches = started
      .filter((table) => (table.effectiveDate ?? "") === latest)
      .flatMap((table) =>
        table.entries
          .filter((rate) => normalizeCategory(rate.laborCategory)?.toLowerCase() === category)
          .map((rate) => ({ table, rate: rate.hourlyRate }))
      );
    if (matches.length > 0) {
      const [{ rate }] = matches;
      return {
        rate: matches.length === 1 && Number.isFinite(rate) && rate >= 0 ? rate : null,
        tables: matches.map((match) => match.table),
      };
    }
  }
  return { rate: null, tables: [] };
}

export function isUnbilledTimeEntry(entry: TimeEntryLike): boolean {
  return entry.billable !== false && !entry.billed_line_item_id;
}

function entryHours(entry: TimeEntryLike): number {
  const hours = parseCurrencyAmount(entry.hours);
  return hours > 0 ? hours : 0;
}

/**
 * Group unbilled time into draft line items, one per staff member, labor
 * category, deliverable and rate. Hours worked before and after a rate change
 * stay on separate lines, and hours with no rate never share a priced line.
 */
export function groupUnbilledTime(
  entries: readonly TimeEntryLike[],
  rateTables: readonly RateTableLike[],
  staffNamesById: Record<string, string> = {}
): DraftTimeLineItem[] {
  const groups = new Map<string, DraftTimeLineItem>();

  for (const entry of entries) {
    const hours = entryHours(entry);
    if (!isUnbilledTimeEntry(entry) || hours <= 0) {
      continue;
    }

    const category = normalizeCategory(entry.labor_category);
    const { rate } = resolveHourlyRate(entry, rateTables);
    const deliverableId = entry.deliverable_id ?? null;
    const key = JSON.stringify([entry.staff_id, category?.toLowerCase(), deliverableId, rate]);
    let group = groups.get(key);
    if (!group) {
      const staffName = entry.staff_id ? staffNamesById[entry.staff_id] : null;
      const categoryLabel = category ?? "Uncategorized time";
      group = {
        description: staffName ? `${categoryLabel}: ${staffName}` : categoryLabel,
        quantity: 0,
        unit_label: TIME_BILLING_UNIT_LABEL,
        unit_amount: rate,
        deliverableId,
        sourceTimeEntryIds: [],
      };
      groups.set(key, group);
    }
    group.quantity = roundHours(group.quantity + hours);
    if (entry.id) {
      group.sourceTimeEntryIds.push(entry.id);
    }
  }

  return Array.from(groups.values());
}

export function summarizeUnbilledTime(entries: TimeEntryLike[] | null | undefined): UnbilledTimeSummary {
  let hours = 0;
  let entryCount = 0;
  const staffIds = new Set<string>();
  let oldestEntryDate: string | null = null;
  let oldestEntryMs = Number.POSITIVE_INFINITY;

  for (const entry of entries ?? []) {
    if (!isUnbilledTimeEntry(entry)) {
      continue;
    }

    const entryHoursValue = entryHours(entry);
    if (entryHoursValue <= 0) {
      continue;
    }

    hours += entryHoursValue;
    entryCount += 1;
    if (entry.staff_id) {
      staffIds.add(entry.staff_id);
    }

    if (entry.entry_date) {
      const ms = new Date(entry.entry_date).getTime();
      if (!Number.isNaN(ms) && ms < oldestEntryMs) {
        oldestEntryMs = ms;
        oldestEntryDate = entry.entry_date;
      }
    }
  }

  return {
    hours: roundHours(hours),
    entryCount,
    staffCount: staffIds.size,
    oldestEntryDate,
  };
}
