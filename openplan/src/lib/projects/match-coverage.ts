import { contributionTotals, loadContributions, type ContributionRead } from "@/lib/grants/award-contributions";
import { isOrdinaryUsdAward, type ComparableAward } from "@/lib/grants/award-handoff";
import { moneyCents, moneyFromCents } from "@/lib/money/optional-amount";
import { formatMoney } from "@/lib/money/format";

export type MatchFacts = {
  // Older snapshots counted requirements as commitments. Never infer a ledger from them.
  recordedMatchRequirement?: number | null;
  committedMatchAmount: number | null;
  remainingMatchGap: number | null;
  localMatchNeedAmount: number | null;
  matchLeftOut?: boolean;
  repeatedMatchCount?: number;
  latestContributionAt?: string | null;
};

function amount(cents: bigint) {
  const exact = moneyFromCents(cents);
  return typeof exact === "number" ? exact : Number.NaN;
}

/** Ordinary register dollars only. A surplus cannot pay another award's shortfall.
 * The project target and award requirements can overlap, so never add the two gaps. */
export function projectMatch(awards: ComparableAward[], need: number, read?: ContributionRead) {
  let required = BigInt(0), confirmed = BigInt(0), awardGap = BigInt(0);
  let stated = 0, repeatedMatchCount = 0;
  let latestContributionAt: string | null = null;
  let complete = true;
  for (const award of awards) {
    const history = award.id ? read?.histories?.get(award.id) : undefined;
    if (!history) complete = false;
    const totals = contributionTotals(award, history?.current ?? [], history?.repeated);
    if (totals.required !== null) {
      required += totals.required;
      stated++;
    }
    confirmed += totals.confirmed;
    if (totals.difference !== null && totals.difference > 0) awardGap += totals.difference;
    if (history) {
      repeatedMatchCount += history.repeated.length;
      for (const rows of [history.current, history.past]) {
        for (const row of rows) {
          if (!latestContributionAt || Date.parse(row.recorded_at) > Date.parse(latestContributionAt)) latestContributionAt = row.recorded_at;
        }
      }
    }
  }
  const projectGap = moneyCents(need) - confirmed;
  const matchLeftOut = stated < awards.length;
  return {
    recordedMatchRequirement: stated || !awards.length ? amount(required) : Number.NaN,
    committedMatchAmount: complete ? amount(confirmed) : Number.NaN,
    remainingMatchGap: complete && !matchLeftOut ? amount(projectGap > awardGap ? projectGap : awardGap) : Number.NaN,
    matchLeftOut,
    repeatedMatchCount,
    latestContributionAt,
  };
}

export function matchDescription(facts: MatchFacts): string | null {
  if (facts.recordedMatchRequirement === undefined) return null;
  const money = (value: number | null) => formatMoney(value, { precision: "auto", absent: "not recorded" });
  const need = facts.localMatchNeedAmount;
  return [
    need && need > 0 ? "Project match target " + money(need) + "." : null,
    "Required by awards " + money(facts.recordedMatchRequirement) + ".",
    facts.matchLeftOut ? "Some awards lack a stated requirement." : null,
    Number.isFinite(facts.committedMatchAmount) ? "Confirmed contributions " + money(facts.committedMatchAmount) + "." : "Contributions unverified.",
    facts.repeatedMatchCount ? "Repeated references excluded. Check for duplicates." : null,
    need && need > 0 && Number.isFinite(facts.remainingMatchGap)
      ? "Still needed " + money(facts.remainingMatchGap) + "." : "Match coverage unknown.",
  ].filter(Boolean).join(" ");
}

/** The ledger is only needed for projects that can compare register dollars.
 * Other projects can still flag a repeated reference in the workspace check. */
export function loadMatchEvidence(client: Parameters<typeof loadContributions>[0], workspaceId: string,
  projects: Map<string, ComparableAward[]>) {
  const ids: string[] = [], awards: string[] = [];
  for (const [id, rows] of projects) {
    if (!rows.length || !rows.every(isOrdinaryUsdAward)) continue;
    ids.push(id);
    for (const row of rows) awards.push(row.id ?? "");
  }
  return loadContributions(client, workspaceId, ids, awards);
}

export function matchFacts(snapshot: MatchFacts): MatchFacts {
  const { recordedMatchRequirement, committedMatchAmount, remainingMatchGap, localMatchNeedAmount,
    latestContributionAt, repeatedMatchCount, matchLeftOut } = snapshot;
  return { recordedMatchRequirement, committedMatchAmount, remainingMatchGap, localMatchNeedAmount,
    latestContributionAt, repeatedMatchCount, matchLeftOut };
}
