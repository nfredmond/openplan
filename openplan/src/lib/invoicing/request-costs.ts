import { z } from "zod";
import { moneyCents } from "@/lib/money/optional-amount";
import { contractMoney } from "./contracts/money";

const money = z.string().regex(/^\d+(\.\d{1,2})?$/);
const snapshot = z.object({
  id: z.string().uuid(), day: z.string(), description: z.string(), vendor: z.string().nullable(),
});
const change = snapshot.extend({
  kind: z.literal("link"), cost: money, amount: z.string().regex(/^-?\d+(\.\d{1,2})?$/), at: z.string(),
});
export const costRecord = z.object({
  id: z.string().uuid(), seen: z.string(), status: z.string(), gross: money,
  canEdit: z.boolean(), canRelease: z.boolean(),
  /** Why an owner or admin cannot list costs on a request that is still open. */
  readOnly: z.enum(["terms", "currency", "project"]).nullable(),
  history: z.array(z.discriminatedUnion("kind", [
    change,
    z.object({ id: z.string().uuid(), kind: z.literal("release"), reason: z.string(), at: z.string() }),
  ])),
  costs: z.array(snapshot.extend({ amount: money, held: money, contract: z.boolean(),
    unavailable: z.enum(["zero", "claimed", "work_program"]).nullable() })),
});
export type CostRecord = z.infer<typeof costRecord>;
type Cost = CostRecord["costs"][number];

export function dollars(cents: bigint) {
  const absolute = cents < BigInt(0) ? -cents : cents;
  return `${cents < BigInt(0) ? "-" : ""}${absolute / BigInt(100)}.${String(absolute % BigInt(100)).padStart(2, "0")}`;
}

export const costMoney = (cents: bigint) => contractMoney(dollars(cents), "USD");

/** Includes holds on rejected requests until a person explicitly releases them. */
export function leftToClaim(cost: Cost, saved = BigInt(0), proposed = saved) {
  const balance = moneyCents(cost.amount) - moneyCents(cost.held) + saved - proposed;
  return balance > BigInt(0) ? balance : BigInt(0);
}

/** Reconstruct the request as listed, independently of subsequent releases. */
export function listedCosts(record: CostRecord) {
  const current = new Map(record.costs.map(cost => [cost.id, cost]));
  const listed = new Map<string, z.infer<typeof change> & { claimed: bigint; warning: string | null }>();
  let unlisted = moneyCents(record.gross);
  let released: string | null = null;
  for (const row of record.history) {
    if (row.kind === "release") {
      released = row.reason;
      continue;
    }
    const amount = moneyCents(row.amount);
    unlisted -= amount;
    const claimed = (listed.get(row.id)?.claimed ?? BigInt(0)) + amount;
    if (!claimed) {
      listed.delete(row.id);
      continue;
    }
    const cost = current.get(row.id);
    const warning = !cost ? "Original cost no longer available"
      : moneyCents(cost.held) > moneyCents(cost.amount) || claimed > moneyCents(cost.amount)
        ? "Claimed more than the recorded cost"
        : cost.description !== row.description || cost.vendor !== row.vendor || cost.day !== row.day ||
          moneyCents(cost.amount) !== moneyCents(row.cost) ? "Cost changed after it was linked" : null;
    listed.set(row.id, { ...row, claimed, warning });
  }
  return { listed, released, unlisted };
}
