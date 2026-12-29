import { comparableAwardFunding, comparableFundingTotals, type ComparableAward, type ComparableFunding } from "@/lib/grants/award-handoff";
import { formatCurrencyTotals } from "@/lib/grants/award-currency";

export function AwardFundingFacts({ awards, snapshot }: { awards?: ComparableAward[]; snapshot?: ComparableFunding }) {
  const facts = snapshot ?? comparableAwardFunding(awards ?? []);
  return (
    <div className="space-y-1 text-sm">
      <p>{facts.released ? "Committed" : "Recorded award ceilings"}: {formatCurrencyTotals(comparableFundingTotals(facts, "ceiling"))}</p>
      <p>Recorded match: {formatCurrencyTotals(comparableFundingTotals(facts, "match"))}</p>
      {facts.reasons.map((reason) => <p key={reason}>{reason}</p>)}
      <p>These ceilings do not establish spending authorization or available cash. Funding-gap comparisons require a compatible target currency and matching cost years and estimation assumptions.</p>
    </div>
  );
}
