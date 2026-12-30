import { cents, decimalText } from "@/lib/programs/work-program/reporting";
import { billedSources } from "./closeout-export";
import { currentActuals } from "./reconciliation";
import type { ActualVersion, ContractCommand, ContractState } from "./schema";

export type BillableEntry = { entry: ActualVersion; amount: string | null };
/** The baseline a bill takes its currency from. */
export const billingBaseline = (state: Pick<ContractState, "baselines">) => state.baselines.filter(b => b.state === "approved").at(-1);
export const billTotal = (entries: BillableEntry[]) => decimalText(entries.reduce((sum, e) => sum + cents(e.amount ?? "0"), BigInt(0)));

/** Approved work not yet on an invoice, at what the client pays for it. No amount means it cannot be billed yet. */
export function billableEntries(state: ContractState): BillableEntry[] {
  const billed = new Set(billedSources(state).map(s => s.entry_id));
  return currentActuals(state.actuals)
    .filter(({ entry_id, command: c }) => !billed.has(entry_id) && c.status === "approved" && c.billable && ["labor", "expense"].includes(c.category))
    .map(entry => {
      const { category, staffId, entryDate } = entry.command;
      if (category !== "labor") return { entry, amount: entry.amount };
      const rate = state.rates.find(r => r.basis === "billing" && r.staff_id === staffId && r.starts_on <= entryDate && entryDate <= r.ends_on);
      // Match the invoice writer's round(hours * billing rate, 2), once per entry.
      return { entry, amount: rate && entry.hours !== null ? decimalText((cents(entry.hours) * cents(rate.hourly_rate) + BigInt(50)) / BigInt(100)) : null };
    });
}

/** Why the total someone confirmed is not what would be billed now, or null when it is. The invoice writer always bills the newest version. */
export function billingChanged(state: ContractState, { entryIds, reviewed }: Extract<ContractCommand, { kind: "bill" }>): string | null {
  if (!reviewed) return "This page is out of date. Reload it and check the total.";
  if ((billingBaseline(state)?.id ?? null) !== reviewed.baselineId) return "The baseline changed since you opened this. Check the new total.";
  const now = new Map(billableEntries(state).map(e => [e.entry.entry_id, e])), entries = entryIds.flatMap(id => now.get(id) ?? []);
  const same = entries.length === entryIds.length && entries.length === reviewed.versionIds.length
    && entries.every((e, i) => e.amount !== null && e.entry.id === reviewed.versionIds[i]) && cents(billTotal(entries)) === cents(reviewed.total);
  return same ? null : "An entry changed since you opened this. Check the new total.";
}
