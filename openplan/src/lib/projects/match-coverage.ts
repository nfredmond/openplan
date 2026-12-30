import { contributionTotals, loadContributions, type ContributionRead } from "@/lib/grants/award-contributions";
import { isOrdinaryUsdAward, type ComparableAward, type ComparableFunding } from "@/lib/grants/award-handoff";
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

function readAwardMatches(value: unknown): AwardMatch[] | undefined {
  const amount = (n: unknown) => n === null || (typeof n === "number" && Number.isFinite(n) && n >= 0);
  const text = (s: unknown) => s === null || typeof s === "string";
  return Array.isArray(value) && value.every(row => row && text(row.id) && text(row.posture)
    && amount(row.required) && amount(row.confirmed)) ? value : undefined;
}

/** Both report formats retain the same amounts. The separate requirement
 * distinguishes a reviewed ledger from older award-only commitments. */
export function readMatchFacts(record: Record<string, unknown>): MatchFacts {
  const number = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : null;
  const date = (value: unknown) => typeof value === "string" && value.trim() ? value : null;
  return {
    localMatchNeedAmount: number(record.localMatchNeedAmount),
    committedMatchAmount: number(record.committedMatchAmount),
    remainingMatchGap: number(record.remainingMatchGap),
    ...(record.matchLeftOut === true ? { matchLeftOut: true } : {}),
    ...("recordedMatchRequirement" in record ? {
      recordedMatchRequirement: number(record.recordedMatchRequirement),
      awardMatches: readAwardMatches(record.awardMatches),
      ...("latestFundingRecordAt" in record ? { latestFundingRecordAt: date(record.latestFundingRecordAt) } : {}),
      repeatedMatchCount: number(record.repeatedMatchCount) ?? undefined,
      latestContributionAt: date(record.latestContributionAt),
    } : {}),
  };
}

export function savedMatchLimitation(facts: (MatchFacts & { comparableFunding?: ComparableFunding }) | null) {
  if (!facts || facts.comparableFunding) return null;
  if (facts.recordedMatchRequirement === undefined) return "Saved match contributions unverified";
  return Number.isFinite(facts.committedMatchAmount) ? null : "Saved match contributions unavailable";
}

/** A legacy combined date can prove an advance, never a retreat when the
 * contribution ledger is missing. Compare separate clocks when retained. */
export function fundingDateChange(before: string | null | undefined, after: string | null | undefined,
  previousLatest: string | null, currentLatest?: string | null) {
  if (before !== undefined && after !== undefined) return before === after ? null : { before, after };
  if (currentLatest !== undefined) {
    return previousLatest === currentLatest ? null : { before: previousLatest, after: currentLatest };
  }
  return previousLatest && after && Date.parse(after) > Date.parse(previousLatest) ? { before: previousLatest, after } : null;
}

/** Older packets collapsed blank into zero. A positive target still proves a change. */
export function matchTargetChanged(before: MatchFacts, after: number | null) {
  const target = before.localMatchNeedAmount;
  if (!before.awardMatches && target === null) return false;
  if (!before.awardMatches && target === 0) return after !== null && after > 0;
  return target !== after;
}

/** Only compare fields the packet retained and both reads can establish. */
export function compareMatchFacts(before: MatchFacts, after: MatchFacts) {
  const contributionsChecked = before.recordedMatchRequirement !== undefined && after.recordedMatchRequirement !== undefined
    && Number.isFinite(before.committedMatchAmount) && Number.isFinite(after.committedMatchAmount);
  // Packets without the award breakdown used zero for both a blank and a typed zero.
  const both = before.awardMatches !== undefined && after.awardMatches !== undefined;
  const target = (facts: MatchFacts) => !both && facts.localMatchNeedAmount === 0 ? null : facts.localMatchNeedAmount;
  const requirements = (facts: MatchFacts) => JSON.stringify([
    facts.recordedMatchRequirement, facts.matchLeftOut ?? false,
    target(facts),
    both && facts.awardMatches?.map(row => [row.id, row.posture, row.required]),
  ]);
  const requirementsChanged = requirements(before) !== requirements(after);
  // Earlier scans sometimes retained the result without the allocation by award.
  const comparableGaps = !both && !requirementsChanged && target(before) !== null &&
    Number.isFinite(before.remainingMatchGap) && Number.isFinite(after.remainingMatchGap);
  const contributions = (facts: MatchFacts) => JSON.stringify([
    comparableGaps && facts.remainingMatchGap,
    facts.committedMatchAmount, facts.repeatedMatchCount ?? 0,
    both && facts.awardMatches?.filter(row => row.confirmed).map(row => [row.id, row.confirmed]),
  ]);
  return {
    requirementsChanged,
    contributionsChecked,
    contributionsChanged: contributionsChecked && contributions(before) !== contributions(after),
    historyChanged: contributionsChecked && (before.latestContributionAt ?? null) !== (after.latestContributionAt ?? null),
  };
}

function amount(cents: bigint) {
  const exact = moneyFromCents(cents);
  return typeof exact === "number" ? exact : Number.NaN;
}

function overlappingGap(need: number | null, confirmed: bigint | null, awardGap: bigint) {
  const projectGap = need != null && Number.isFinite(need) && confirmed !== null ? moneyCents(need) - confirmed : null;
  if (projectGap === null && awardGap === BigInt(0)) return Number.NaN;
  return amount(projectGap !== null && projectGap > awardGap ? projectGap : awardGap);
}

/** Keep the exact field empty on partial evidence. A retained scan can still
 * establish a floor from individually checked awards or the project target. */
export function matchShortfall(facts: MatchFacts) {
  if (facts.recordedMatchRequirement === undefined) return { gap: Number.NaN, minimum: false };
  if (!facts.matchLeftOut && Number.isFinite(facts.committedMatchAmount)) {
    return { gap: facts.remainingMatchGap ?? Number.NaN, minimum: false };
  }
  const confirmed = Number.isFinite(facts.committedMatchAmount) ? moneyCents(facts.committedMatchAmount) : null;
  let awards = BigInt(0);
  for (const row of facts.awardMatches ?? []) {
    if (row.required !== null && row.confirmed !== null && row.required > row.confirmed) {
      awards += moneyCents(row.required) - moneyCents(row.confirmed);
    }
  }
  // Older scans retained totals without an award breakdown.
  if (!facts.awardMatches && confirmed !== null && Number.isFinite(facts.recordedMatchRequirement)) {
    const difference = moneyCents(facts.recordedMatchRequirement) - confirmed;
    if (difference > 0) awards = difference;
  }
  const gap = overlappingGap(facts.localMatchNeedAmount, confirmed, awards);
  return { gap: gap > 0 ? gap : Number.NaN, minimum: true };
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
  const matchLeftOut = stated < awards.length;
  return {
    awardMatches: awardMatches.sort((a, b) => (a.id ?? "").localeCompare(b.id ?? "")),
    recordedMatchRequirement: stated || !awards.length ? amount(required) : Number.NaN,
    committedMatchAmount: complete ? amount(confirmed) : Number.NaN,
    remainingMatchGap: complete && !matchLeftOut ? overlappingGap(need, confirmed, awardGap) : Number.NaN,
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
  const { gap, minimum } = matchShortfall(facts);
  const targetKnown = Number.isFinite(need) && (facts.awardMatches !== undefined || need !== 0);
  const partial = facts.matchLeftOut && Number.isFinite(facts.recordedMatchRequirement);
  return [
    targetUnread ? "Project match target unavailable." :
      facts.awardMatches || (need && need > 0) ? "Project match target " + money(need) + "." : null,
    "Required by awards " + (partial ? "at least " : "") + money(facts.recordedMatchRequirement) + ".",
    facts.matchLeftOut ? "Some awards lack a stated requirement." : null,
    ...(withContributions ? [
      Number.isFinite(facts.committedMatchAmount) ? "Confirmed contributions " + money(facts.committedMatchAmount) + "." : "Contributions unverified.",
      facts.repeatedMatchCount ? "Repeated references excluded. Check for duplicates." : null,
      Number.isFinite(gap) && (gap > 0 || targetKnown)
        ? (targetKnown && Number.isFinite(facts.committedMatchAmount) ? "Still needed " : "Award shortfall ")
          + (minimum ? "at least " : "") + money(gap) + "."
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
