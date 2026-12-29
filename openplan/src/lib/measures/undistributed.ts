import { joinList } from "@/lib/text/words";
import {
  allocateMeasureReceipt,
  isNarrativeRule,
  measureReturnToSourceFactors,
  parseMeasureAllocationRule,
  type MeasureAllocationDescriptor,
  type MeasureAllocationResult,
  type MeasureBasisValueLike,
  type MeasureUndistributedReason,
} from "./allocation";
import type {
  MeasureAllocationRecord,
  MeasureAllocationRuleRecord,
  MeasureRecipientBasisValueRecord,
  MeasureRecipientRecord,
} from "./fund";

type Recipient = Pick<MeasureRecipientRecord, "id" | "name" | "is_active" | "created_at" | "updated_at">;
type SavedFigure = MeasureBasisValueLike & Pick<MeasureRecipientBasisValueRecord, "created_at">;
type Category = MeasureAllocationDescriptor["categories"][number];

/** Money a purpose holds that the ordinance says recipients share, and that none of them was given. */
export type UndistributedMoney = {
  periodId: string;
  categoryId: string;
  categoryLabel: string;
  amount: number;
  /** One plain sentence, or null when the records cannot say why. */
  reason: string | null;
};

const OTHER_REASONS: Record<Exclude<MeasureUndistributedReason, "missing_basis_values">, string> = {
  no_active_recipients: "The measure has no active recipients.",
  basis_total_is_zero: "Every figure recorded for that edition is zero.",
  recipient_floors_exceed_pool: "The guaranteed minimums come to more than this amount.",
};

function missingFigures(
  rule: MeasureAllocationDescriptor,
  category: Category,
  missing: ReadonlySet<string>,
  active: readonly Recipient[],
  edition?: string
): string | null {
  if (missing.size === 0 || category.distribution.kind !== "return_to_source") return null;
  const figures = measureReturnToSourceFactors(category.distribution)
    .map(({ basisId }) => rule.basisDefinitions.find((basis) => basis.id === basisId)?.label ?? basisId);
  const names = active.filter((recipient) => missing.has(recipient.id)).map((recipient) => recipient.name);
  const who = names.length > 1 && names.length === active.length ? "every recipient" : joinList(names);
  return `Missing ${figures.join(" or ")} figure${edition ? ` (${edition})` : " in every edition"}: ${who}.`;
}

/** What the allocation just made could not distribute. The edition it used is known here. */
export function undistributedInAllocation(
  rule: MeasureAllocationDescriptor,
  allocation: MeasureAllocationResult,
  periodId: string,
  recipients: readonly Recipient[]
): UndistributedMoney[] {
  const active = recipients.filter((recipient) => recipient.is_active !== false);
  return allocation.categories.flatMap((line) => {
    const { distribution } = line;
    if (distribution.kind !== "undistributed" || !(line.programmableAmount > 0)) return [];
    const category = rule.categories.find((item) => item.id === line.id)!;
    return [{
      periodId, categoryId: line.id, categoryLabel: line.label, amount: line.programmableAmount,
      reason: distribution.reason === "missing_basis_values"
        ? missingFigures(rule, category, new Set(distribution.missingRecipientIds), active, distribution.vintageLabel)
        : OTHER_REASONS[distribution.reason],
    }];
  });
}

/**
 * The same fact read back from saved allocations, for periods applied earlier.
 *
 * A computed row with no recipient, under a purpose its own saved rule shares
 * among recipients, is money that was not distributed. The saved rule cannot be
 * edited or removed while the row uses it, so the purpose and amount are certain.
 *
 * The edition used was never saved, so none is stated as the one used. A recipient is named
 * only when it had no figure under any edition on record when the row was saved.
 * Nothing is named when an edition on record would have divided the money, or
 * when a recipient or a figure has changed since: a figure is corrected by
 * removing it and stating it again, so a later one may replace one that was used.
 * `figures` is left out when the recipients or their figures were not read.
 */
export function undistributedMoney(
  allocations: readonly MeasureAllocationRecord[],
  rules: readonly MeasureAllocationRuleRecord[],
  figures?: { recipients: readonly Recipient[]; basisValues: readonly SavedFigure[] }
): UndistributedMoney[] {
  const parsed = new Map<string, MeasureAllocationDescriptor>();
  for (const version of rules) {
    try {
      const rule = parseMeasureAllocationRule(version.rule);
      if (!isNarrativeRule(rule)) parsed.set(version.id, rule);
    } catch {
      // A rule that cannot be read establishes nothing. Its own notice is shown elsewhere.
    }
  }

  return allocations.flatMap((row) => {
    const rule = parsed.get(row.allocation_rule_id ?? "");
    const category = rule?.categories.find((item) => item.id === row.category_id);
    const amount = Number(row.amount);
    if (!rule || !category || category.distribution.kind !== "return_to_source" ||
        row.recipient_id !== null || row.computation_basis !== "descriptor" || !(amount > 0)) return [];

    const held = { periodId: row.period_id, categoryId: category.id, categoryLabel: category.label, amount, reason: null };
    if (!figures) return [held];

    const savedAt = Date.parse(row.created_at ?? "");
    const unchanged = (at: string | undefined) => Date.parse(at ?? "") <= savedAt;
    const present = figures.recipients.filter((recipient) => !(Date.parse(recipient.created_at ?? "") > savedAt));
    if (!present.every((recipient) => unchanged(recipient.updated_at))) return [held];
    const active = present.filter((recipient) => recipient.is_active !== false);

    const activeIds = new Set(active.map((recipient) => recipient.id));
    const basisIds = new Set(measureReturnToSourceFactors(category.distribution).map((factor) => factor.basisId));
    const basisValues = figures.basisValues.filter((value) => basisIds.has(value.basis_id) && activeIds.has(value.recipient_id));
    if (!basisValues.every((value) => unchanged(value.created_at))) return [held];

    // Divide the held amount again under each recorded edition, by the allocator's own rules.
    const alone = { ...rule, offTheTop: [], reserves: [], residualCategoryId: undefined,
      categories: [{ ...category, percentOfAllocable: 100 }] };
    let missing = [...activeIds];
    for (const edition of new Set(basisValues.map((value) => value.vintage_label))) {
      const outcome = allocateMeasureReceipt({
        rule: alone, receiptAmount: row.amount, recipients: active, basisValues, basisVintageLabel: edition,
      });
      const distribution = outcome.ok ? outcome.allocation.categories[0].distribution : null;
      if (distribution?.kind !== "undistributed") return [held];
      missing = missing.filter((id) => distribution.missingRecipientIds.includes(id));
    }
    return [{ ...held, reason: missingFigures(rule, category, new Set(missing), active) }];
  });
}
