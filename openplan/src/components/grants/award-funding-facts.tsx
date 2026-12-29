import { comparableAwardFunding, comparableFundingTotals, type ComparableAward } from "@/lib/grants/award-handoff";
import { formatMoney } from "@/lib/money/format";
import { formatCurrencyTotals } from "@/lib/grants/award-currency";

/** Each project award still needs its own amounts in addition to the totals. */
export function AwardFundingFacts({ award }: { award: ComparableAward }) {
  const facts = comparableAwardFunding([award]);
  const committed = formatCurrencyTotals(comparableFundingTotals(facts, "ceiling"));
  const limit = facts.released && facts.currency
    ? formatMoney(award.awarded_amount, { currency: facts.currency, precision: "cents" })
    : committed;
  return <div className="text-sm">
    <p>Award limit {limit}.{facts.released ? ` Committed ${committed}.` : ""} Match {formatCurrencyTotals(comparableFundingTotals(facts, "match"))}.</p>
    {facts.reasons.map((reason) => <p key={reason}>{reason}</p>)}
  </div>;
}

/** Award totals and any omissions appear beside the amounts they qualify. */
export function AwardFundingNote() {
  return <p className="module-section-description">Award limits do not authorize spending or show cash on hand. Compare like currencies, cost years and assumptions.</p>;
}
