import { contributionTotals, loadContributions, type ContributionRead } from "@/lib/grants/award-contributions";
import { isOrdinaryUsdAward, type ComparableAward } from "@/lib/grants/award-handoff";
import { moneyCents, moneyFromCents } from "@/lib/money/optional-amount";
import { formatMoney } from "@/lib/money/format";
import { FUNDING_AWARD_MATCH_POSTURE_OPTIONS } from "@/lib/programs/catalog";

type AwardMatch = { id: string | null; posture: string | null; required: number | null; confirmed: number | null };

export type MatchFacts = {
  awardMatches?: AwardMatch[];
  /** Latest funding source other than contributions. A failed ledger read cannot move this clock. */
  latestFundingRecordAt?: string | null;
  // Older snapshots counted requirements as commitments. Never infer a ledger from them.
  recordedMatchRequirement?: number | null;
  committedMatchAmount: number | null;
  remainingMatchGap: number | null;
  localMatchNeedAmount: number | null;
  matchLeftOut?: boolean;
  repeatedMatchCount?: number;
  latestContributionAt?: string | null;
};

export function readAwardMatches(value: unknown): AwardMatch[] | undefined {
  const amount = (n: unknown) => n === null || (typeof n === "number" && Number.isFinite(n) && n >= 0);
  const text = (s: unknown) => s === null || typeof s === "string";
  return Array.isArray(value) && value.every(row => row && text(row.id) && text(row.posture)
    && amount(row.required) && amount(row.confirmed)) ? value : undefined;
}

/** Only compare fields the packet retained and both reads can establish. */
export function compareMatchFacts(before: MatchFacts, after: MatchFacts) {
  const contributionsChecked = Number.isFinite(before.committedMatchAmount) && Number.isFinite(after.committedMatchAmount);
  // Packets without the award breakdown used zero for both a blank and a typed zero.
  const both = before.awardMatches !== undefined && after.awardMatches !== undefined;
  const target = (facts: MatchFacts) => !both && facts.localMatchNeedAmount === 0 ? null : facts.localMatchNeedAmount;
  const requirements = (facts: MatchFacts) => JSON.stringify([
    facts.recordedMatchRequirement, facts.matchLeftOut ?? false,
    target(facts),
    both && facts.awardMatches?.map(row => [row.id, row.posture, row.required]),
  ]);
  const contributions = (facts: MatchFacts) => JSON.stringify([
    facts.committedMatchAmount, !both && target(facts) === null ? null : facts.remainingMatchGap,
    facts.repeatedMatchCount ?? 0,
    both && facts.awardMatches?.map(row => row.confirmed),
  ]);
  return {
    requirementsChanged: requirements(before) !== requirements(after),
    contributionsChecked,
    contributionsChanged: contributionsChecked && contributions(before) !== contributions(after),
    historyChanged: contributionsChecked && (before.latestContributionAt ?? null) !== (after.latestContributionAt ?? null),
    timingChanged: before.latestFundingRecordAt !== undefined && after.latestFundingRecordAt !== undefined
      && before.latestFundingRecordAt !== after.latestFundingRecordAt,
  };
}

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
  const awardMatches: AwardMatch[] = [];
  let complete = true;
  for (const award of awards) {
    const history = award.id ? read?.histories?.get(award.id) : undefined;
    if (!history) complete = false;
    const totals = contributionTotals(award, history?.current ?? [], history?.repeated);
    awardMatches.push({
      id: award.id ?? null, posture: award.match_posture ?? null,
      required: totals.required === null ? null : amount(totals.required),
      confirmed: history ? amount(totals.confirmed) : null,
    });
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
  const projectGap = Number.isFinite(need) ? moneyCents(need) - confirmed : null;
  const matchLeftOut = stated < awards.length;
  return {
    awardMatches: awardMatches.sort((a, b) => (a.id ?? "").localeCompare(b.id ?? "")),
    recordedMatchRequirement: stated || !awards.length ? amount(required) : Number.NaN,
    committedMatchAmount: complete ? amount(confirmed) : Number.NaN,
    remainingMatchGap: complete && !matchLeftOut && (projectGap !== null || awardGap > 0)
      ? amount(projectGap !== null && projectGap > awardGap ? projectGap : awardGap) : Number.NaN,
    matchLeftOut,
    repeatedMatchCount,
    latestContributionAt,
  };
}

function conflicts({ posture, required, confirmed }: AwardMatch) {
  if (posture === "not_required") return required !== null && required > 0;
  if (confirmed === null) return false;
  if (posture === "unfunded") return confirmed > 0;
  if (required === null) return false;
  if (posture === "partial") return confirmed === 0 || confirmed >= required;
  return posture === "secured" && confirmed < required;
}

export function hasMatchConflict(facts: MatchFacts) {
  return facts.awardMatches?.some(conflicts) ?? false;
}

function money(value: number | null) {
  return formatMoney(value, { precision: "auto", absent: "not recorded" });
}

/** No contributor identities or private evidence leave the register. */
function awardStatus(row: AwardMatch, withContributions: boolean) {
  const label = FUNDING_AWARD_MATCH_POSTURE_OPTIONS.find(option => option.value === row.posture)?.label;
  if (!label) return null;
  const amounts = withContributions && row.confirmed !== null
    ? `required ${money(row.required)}, confirmed ${money(row.confirmed)}` : `required ${money(row.required)}`;
  return `Award match status ${label} (${amounts}).` +
    (withContributions && conflicts(row) ? " Review the difference with the funder." : "");
}

export function matchDescription(facts: MatchFacts, options: { withContributions?: boolean; targetUnread?: boolean } = {}): string | null {
  const { withContributions = true, targetUnread = false } = options;
  if (facts.recordedMatchRequirement === undefined) return null;
  const need = facts.localMatchNeedAmount;
  return [
    targetUnread ? "Project match target unavailable." :
      facts.awardMatches || (need && need > 0) ? "Project match target " + money(need) + "." : null,
    "Required by awards " + money(facts.recordedMatchRequirement) + ".",
    facts.matchLeftOut ? "Some awards lack a stated requirement." : null,
    ...(withContributions ? [
      Number.isFinite(facts.committedMatchAmount) ? "Confirmed contributions " + money(facts.committedMatchAmount) + "." : "Contributions unverified.",
      facts.repeatedMatchCount ? "Repeated references excluded. Check for duplicates." : null,
      Number.isFinite(facts.remainingMatchGap) && (facts.awardMatches || (need && need > 0))
        ? (Number.isFinite(need) ? "Still needed " : "Award shortfall ") + money(facts.remainingMatchGap) + "."
        : "Match coverage unknown.",
    ] : []),
    ...(facts.awardMatches ?? []).map(row => awardStatus(row, withContributions)),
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
  const { awardMatches, latestFundingRecordAt, recordedMatchRequirement, committedMatchAmount, remainingMatchGap, localMatchNeedAmount,
    latestContributionAt, repeatedMatchCount, matchLeftOut } = snapshot;
  return { awardMatches, latestFundingRecordAt, recordedMatchRequirement, committedMatchAmount, remainingMatchGap, localMatchNeedAmount,
    latestContributionAt, repeatedMatchCount, matchLeftOut };
}
