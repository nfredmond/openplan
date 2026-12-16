/**
 * Pure scoring for the RTP "why" engine. Turns per-criterion ratings (0–3) into a
 * composite 0–100 score, a tier, a per-level rollup, and a structured, defensible
 * rationale — the machine-checkable replacement for free-text priority_rationale.
 */
import {
  RTP_PRIORITY_CRITERIA,
  RTP_PRIORITY_LEVELS,
  RTP_PRIORITY_LEVEL_LABEL,
  RTP_PRIORITY_MAX_RATING,
  getRtpPriorityCriterion,
  ratingLabel,
  type RtpPriorityLevel,
} from "./priority-criteria";
import type { ResolvedRtpPriorityCriterion } from "./priority-frameworks";

export type RtpPriorityScores = Record<string, number>;
export type RtpPriorityTier = "high" | "medium" | "low" | "partial" | "unscored";

/**
 * Safe as a module constant BECAUSE the criteria taxonomy is jurisdiction-
 * neutral: every framework scores the same keys at the same weights and varies
 * only the law it cites. If a future framework ever varies weights, this
 * denominator and `computeRtpPriorityScore` must move onto the resolved
 * framework in the same change — otherwise every non-default jurisdiction is
 * divided by another one's total and no test fails, because the tests derive
 * their expectations from this same array.
 */
const TOTAL_WEIGHT = RTP_PRIORITY_CRITERIA.reduce((sum, criterion) => sum + criterion.weight, 0);

/**
 * Validate/normalize a raw stored scores object: keep only known criteria keys with
 * integer ratings in 1..3 (0 / invalid dropped). Safe against arbitrary JSON.
 */
export function parsePriorityScores(raw: unknown): RtpPriorityScores {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: RtpPriorityScores = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!getRtpPriorityCriterion(key)) continue;
    const numeric = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(numeric)) continue;
    const clamped = Math.min(RTP_PRIORITY_MAX_RATING, Math.max(0, Math.round(numeric)));
    if (clamped > 0) out[key] = clamped;
  }
  return out;
}

export interface RtpPriorityScoreSummary {
  composite: number; // 0–100 across the full criteria set (breadth + depth)
  tier: RtpPriorityTier;
  scoredCriteria: number;
  byLevel: Record<RtpPriorityLevel, number>; // 0–100 within each priority level
}

export function tierForComposite(composite: number, scoredCriteria: number): RtpPriorityTier {
  if (scoredCriteria === 0) return "unscored";
  if (scoredCriteria < RTP_PRIORITY_CRITERIA.length) return "partial";
  if (composite >= 60) return "high";
  if (composite >= 30) return "medium";
  return "low";
}

export function computeRtpPriorityScore(raw: unknown): RtpPriorityScoreSummary {
  const scores = parsePriorityScores(raw);

  let weighted = 0;
  const levelWeighted: Record<RtpPriorityLevel, number> = { local: 0, county: 0, state: 0, federal: 0 };
  const levelWeightTotals: Record<RtpPriorityLevel, number> = { local: 0, county: 0, state: 0, federal: 0 };

  for (const criterion of RTP_PRIORITY_CRITERIA) {
    levelWeightTotals[criterion.level] += criterion.weight;
    const rating = scores[criterion.key] ?? 0;
    const contribution = (rating / RTP_PRIORITY_MAX_RATING) * criterion.weight;
    weighted += contribution;
    levelWeighted[criterion.level] += contribution;
  }

  const composite = TOTAL_WEIGHT > 0 ? Math.round((weighted / TOTAL_WEIGHT) * 100) : 0;
  const byLevel = {} as Record<RtpPriorityLevel, number>;
  for (const level of RTP_PRIORITY_LEVELS) {
    byLevel[level] =
      levelWeightTotals[level] > 0 ? Math.round((levelWeighted[level] / levelWeightTotals[level]) * 100) : 0;
  }

  const scoredCriteria = Object.keys(scores).length;
  return { composite, tier: tierForComposite(composite, scoredCriteria), scoredCriteria, byLevel };
}

export interface RtpPriorityDriver {
  key: string;
  label: string;
  level: RtpPriorityLevel;
  rating: number;
  ratingLabel: string;
  /** Null when no framework covers the workspace's jurisdiction. */
  policyBasis: string | null;
  contribution: number; // weighted contribution to the composite
}

export interface RtpPriorityRationale {
  summary: RtpPriorityScoreSummary;
  drivers: RtpPriorityDriver[];
  narrative: string;
}

/**
 * Build a structured, human-readable "why this project" rationale from the scores.
 * `drivers` are the scored criteria ranked by weighted contribution.
 */
export function buildRtpPriorityRationale(
  raw: unknown,
  criteria: readonly ResolvedRtpPriorityCriterion[]
): RtpPriorityRationale {
  const scores = parsePriorityScores(raw);
  const summary = computeRtpPriorityScore(scores);
  const basisByKey = new Map(criteria.map((criterion) => [criterion.key, criterion.policyBasis]));

  const drivers: RtpPriorityDriver[] = Object.entries(scores)
    .map(([key, rating]) => {
      const criterion = getRtpPriorityCriterion(key)!;
      return {
        key,
        label: criterion.label,
        level: criterion.level,
        rating,
        ratingLabel: ratingLabel(rating),
        policyBasis: basisByKey.get(key) ?? null,
        contribution: (rating / RTP_PRIORITY_MAX_RATING) * criterion.weight,
      };
    })
    .sort((a, b) => b.contribution - a.contribution || a.label.localeCompare(b.label));

  return { summary, drivers, narrative: buildNarrative(summary, drivers) };
}

const TIER_PHRASE: Record<RtpPriorityTier, string> = {
  high: "a high-priority project",
  medium: "a moderate-priority project",
  low: "a lower-priority project",
  partial: "a partial assessment with no priority tier",
  unscored: "not yet scored against the RTP priority criteria",
};

function buildNarrative(summary: RtpPriorityScoreSummary, drivers: RtpPriorityDriver[]): string {
  const coverage = `Recorded ratings cover ${summary.scoredCriteria} of ${RTP_PRIORITY_CRITERIA.length} criteria. The score includes the weight of every criterion.`;
  const unrated = summary.scoredCriteria < RTP_PRIORITY_CRITERIA.length
    ? " Unrated criteria remain unassessed and contribute no points."
    : "";
  if (summary.scoredCriteria === 0) {
    return `This project has not yet been scored against the RTP priority criteria (VMT, GHG, safety, equity, and local/state/federal alignment). ${coverage}${unrated}`;
  }

  const top = drivers.slice(0, 3);
  const topPhrase = new Intl.ListFormat("en-US").format(
    top.map((driver) => `"${driver.label}" (${driver.ratingLabel.toLowerCase()})`)
  );
  const ratingPhrase = top.length === 1 ? "The largest contribution comes from" : "The largest contributions come from";

  const levels = Array.from(new Set(top.map((driver) => RTP_PRIORITY_LEVEL_LABEL[driver.level].toLowerCase())));
  const levelNames = new Intl.ListFormat("en-US").format(levels);
  const levelPhrase = top.length === 1
    ? ` This criterion addresses ${levelNames} priorities`
    : ` These criteria address ${levelNames} priorities`;
  // Cite only the supplied framework's bases for the leading rated criteria.
  // With no basis, keep the sentence ending at the priority levels.
  const bases = Array.from(
    new Set(top.map((driver) => driver.policyBasis).filter((basis): basis is string => Boolean(basis)))
  );
  const basisPhrase = bases.length > 0 ? ` (${bases.join(", ")})` : "";

  const description = unrated ? "partial score, no priority tier" : TIER_PHRASE[summary.tier];
  return `Scores ${summary.composite}/100 (${description}). ${coverage}${unrated} ${ratingPhrase} ${topPhrase}.${levelPhrase}${basisPhrase}.`;
}

export interface RtpPortfolioPrioritySummary {
  projectCount: number;
  scoredCount: number; // projects with at least one recorded rating, including partial assessments
  completeCount: number;
  partialCount: number;
  tierCounts: Record<RtpPriorityTier, number>;
  averageComposite: number | null; // complete assessments only; null when none are complete
  topCriteria: Array<{ key: string; label: string; policyBasis: string | null; totalContribution: number }>;
  narrative: string;
}

/**
 * Describe assessment coverage, complete-only tiers and average, and weighted
 * contributions across all recorded ratings without ranking incomplete projects.
 */
export function buildPortfolioPriorityNarrative(
  scoresList: unknown[],
  criteria: readonly ResolvedRtpPriorityCriterion[]
): RtpPortfolioPrioritySummary {
  const basisByKey = new Map(criteria.map((criterion) => [criterion.key, criterion.policyBasis]));
  const summaries = scoresList.map((scores) => computeRtpPriorityScore(scores));
  const tierCounts: Record<RtpPriorityTier, number> = { high: 0, medium: 0, low: 0, partial: 0, unscored: 0 };
  for (const summary of summaries) tierCounts[summary.tier] += 1;

  const scored = summaries.filter((summary) => summary.scoredCriteria > 0);
  const complete = summaries.filter((summary) => summary.scoredCriteria === RTP_PRIORITY_CRITERIA.length);
  const averageComposite = complete.length
    ? Math.round(complete.reduce((sum, summary) => sum + summary.composite, 0) / complete.length)
    : null;

  const contributionByKey = new Map<string, number>();
  for (const raw of scoresList) {
    const parsed = parsePriorityScores(raw);
    for (const [key, rating] of Object.entries(parsed)) {
      const criterion = getRtpPriorityCriterion(key);
      if (!criterion) continue;
      const contribution = (rating / RTP_PRIORITY_MAX_RATING) * criterion.weight;
      contributionByKey.set(key, (contributionByKey.get(key) ?? 0) + contribution);
    }
  }

  const topCriteria = Array.from(contributionByKey.entries())
    .map(([key, totalContribution]) => {
      const criterion = getRtpPriorityCriterion(key)!;
      return { key, label: criterion.label, policyBasis: basisByKey.get(key) ?? null, totalContribution };
    })
    .sort((a, b) => b.totalContribution - a.totalContribution || a.label.localeCompare(b.label))
    .slice(0, 3);

  return {
    projectCount: scoresList.length,
    scoredCount: scored.length,
    completeCount: complete.length,
    partialCount: tierCounts.partial,
    tierCounts,
    averageComposite,
    topCriteria,
    narrative: buildPortfolioNarrative(scoresList.length, scored.length, tierCounts, averageComposite, topCriteria),
  };
}

function buildPortfolioNarrative(
  projectCount: number,
  scoredCount: number,
  tierCounts: Record<RtpPriorityTier, number>,
  averageComposite: number | null,
  topCriteria: RtpPortfolioPrioritySummary["topCriteria"],
): string {
  if (projectCount === 0) return "No projects are linked to this cycle yet.";
  const completeCount = tierCounts.high + tierCounts.medium + tierCounts.low;
  const projects = projectCount === 1 ? "1 linked project" : `${projectCount} linked projects`;
  const coverage = `${projects} (${completeCount} complete, ${tierCounts.partial} partial and ${tierCounts.unscored} unrated).`;
  const rule = `Priority tiers and averages require ratings on all ${RTP_PRIORITY_CRITERIA.length} criteria.`;
  if (scoredCount === 0) {
    return `${coverage} ${rule} No priority tiers or average are available.`;
  }

  const mix = completeCount > 0
    ? ` Complete assessments include ${tierCounts.high} high, ${tierCounts.medium} moderate and ${tierCounts.low} lower priority.`
    : " No complete assessments are available.";
  const average = averageComposite === null
    ? ""
    : ` The average score for complete assessments (${completeCount} of ${projectCount}) is ${averageComposite}/100.`;
  const focus = new Intl.ListFormat("en-US").format(topCriteria.map((criterion) => `"${criterion.label}"`));
  const bases = Array.from(
    new Set(
      topCriteria.map((criterion) => criterion.policyBasis).filter((basis): basis is string => Boolean(basis))
    )
  );
  const basisPhrase = bases.length > 0 ? ` (${bases.join(", ")})` : "";
  const scope = projectCount === 1 ? "For this project" : `Across all recorded ratings (${scoredCount} of ${projectCount} projects)`;
  const limits = tierCounts.partial > 0 ? " Partial scores carry no rank." : "";
  return `${coverage} ${rule}${mix}${average}${limits} ${scope}, ${focus} contributed the most weighted points${basisPhrase}.`;
}

/** Rank complete assessments by score; leave incomplete assessments in their source order. */
export function compareRtpPriorityAssessments(
  a: Pick<RtpPriorityScoreSummary, "composite" | "scoredCriteria">,
  b: Pick<RtpPriorityScoreSummary, "composite" | "scoredCriteria">,
): number {
  const aComplete = a.scoredCriteria === RTP_PRIORITY_CRITERIA.length;
  const bComplete = b.scoredCriteria === RTP_PRIORITY_CRITERIA.length;
  if (aComplete && bComplete) return b.composite - a.composite;
  return Number(bComplete) - Number(aComplete);
}

/** Keep score coverage beside the label on each reading surface. */
export function priorityAssessmentLabel(
  summary: Pick<RtpPriorityScoreSummary, "composite" | "scoredCriteria" | "tier">,
): string {
  const coverage = `${summary.scoredCriteria} of ${RTP_PRIORITY_CRITERIA.length} criteria rated`;
  if (summary.scoredCriteria === 0) return `Unscored · ${coverage}`;
  const label = summary.scoredCriteria < RTP_PRIORITY_CRITERIA.length
    ? `Partial score ${summary.composite}/100`
    : `Priority ${summary.composite}/100 (${priorityTierLabel(summary.tier)})`;
  return `${label} · ${coverage}`;
}

export function priorityTierTone(tier: RtpPriorityTier): "success" | "info" | "warning" | "neutral" {
  if (tier === "high") return "success";
  if (tier === "medium") return "info";
  if (tier === "low") return "warning";
  return "neutral";
}

export function priorityTierLabel(tier: RtpPriorityTier): string {
  if (tier === "high") return "High priority";
  if (tier === "medium") return "Moderate priority";
  if (tier === "low") return "Lower priority";
  if (tier === "partial") return "Partial score";
  return "Unscored";
}
