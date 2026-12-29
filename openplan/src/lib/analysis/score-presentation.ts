import type { CorridorScores } from "@/lib/data-sources/scoring";
import { unjudgedProxyTracts } from "./census-score-inputs";
import { crashEvidenceState } from "./estimated-source";

export type PresentedScore = {
  value: number | null;
  eligible: boolean;
  withheldReason: string | null;
};

export type ScorePresentation = {
  accessibility: PresentedScore;
  safety: PresentedScore;
  equity: PresentedScore;
  overall: PresentedScore;
  banding: "not_validated";
};

function shown(value: number): PresentedScore {
  return { value, eligible: true, withheldReason: null };
}

function withheld(reason: string): PresentedScore {
  return { value: null, eligible: false, withheldReason: reason };
}

/**
 * One presentation decision for every UI, report, export, comparison, and fact.
 * Numeric formulas remain untouched; this function decides only what may leave
 * storage as planner-facing evidence.
 */
export function resolveScorePresentation(
  scores: CorridorScores,
  inputs?: { unjudgedEquityTracts: number; accessibilityMeasured: boolean }
): ScorePresentation {
  const censusAvailable = scores.dataQuality.censusAvailable;
  const transitAvailable = scores.dataQuality.transitDataAvailable;
  const crashAvailable = scores.dataQuality.crashDataAvailable;
  const crashComplete = scores.dataQuality.crashDataComplete;

  const accessibility = !censusAvailable || inputs?.accessibilityMeasured === false
    ? withheld("Accessibility is withheld because required Census inputs are unavailable.")
    : !transitAvailable
      ? withheld("Accessibility is withheld because transit inputs are unavailable.")
      : shown(scores.accessibilityScore);
  const safety = !crashAvailable
    ? withheld("Safety is withheld because crash evidence is unavailable.")
    : !crashComplete || scores.safetyScore === null
      ? withheld("Safety is withheld because the crash record extract is incomplete.")
      : shown(scores.safetyScore);
  const equity = !censusAvailable
    ? withheld("Equity is withheld because required demographic inputs are unavailable.")
    : inputs && inputs.unjudgedEquityTracts > 0
      ? withheld("Equity is withheld because some tracts lack figures used in the score.")
      : shown(scores.equityScore);
  const missing = [accessibility, safety, equity].filter((score) => !score.eligible);
  const overall = missing.length > 0
    ? withheld(`The composite is withheld because ${missing.map((score) => score.withheldReason).join(" ")}`)
    : shown(scores.overallScore);

  return { accessibility, safety, equity, overall, banding: "not_validated" };
}

export function presentableScoreMetrics(presentation: ScorePresentation) {
  return {
    accessibilityScore: presentation.accessibility.value,
    safetyScore: presentation.safety.value,
    equityScore: presentation.equity.value,
    overallScore: presentation.overall.value,
    scorePresentation: presentation,
  };
}

export type HeadlineScoreKey =
  | "accessibilityScore"
  | "safetyScore"
  | "equityScore"
  | "overallScore";

/**
 * Apply the recorded rule to new runs. Historical rows that predate both the
 * eligibility record and source-availability fields keep their recorded
 * value; silently reclassifying old evidence would be a different claim.
 */
export function scoreValueForPresentation(
  metrics: Record<string, unknown> | null | undefined,
  key: HeadlineScoreKey
): number | null {
  if (!metrics) return null;
  if (key === "equityScore" || key === "overallScore") {
    const unknown = metrics.equityScoreUnjudgedTracts ?? unjudgedProxyTracts(metrics);
    if (typeof unknown === "number" && unknown > 0) return null;
  }
  // The safety score and the composite read the crash counts, so they go where
  // the counts go, whatever an older run stored beside a cut-off or missing read.
  const crashRead = crashEvidenceState(metrics);
  if ((key === "safetyScore" || key === "overallScore") && (crashRead === "withheld" || crashRead === "unavailable")) {
    return null;
  }
  const presentation = metrics.scorePresentation as Partial<Record<string, { value?: unknown; eligible?: unknown }>> | undefined;
  const presentationKey = key.replace("Score", "") as "accessibility" | "safety" | "equity" | "overall";
  const recorded = presentation?.[presentationKey];
  if (recorded) {
    return recorded.eligible === true && typeof recorded.value === "number" ? recorded.value : null;
  }
  const quality = metrics.dataQuality as Record<string, unknown> | undefined;
  if (!quality) return typeof metrics[key] === "number" ? metrics[key] as number : null;
  const census = quality?.censusAvailable === true;
  const transit = quality?.transitDataAvailable === true;
  const crashes = quality?.crashDataAvailable === true;
  const eligible = key === "accessibilityScore"
    ? census && transit
    : key === "safetyScore"
      ? crashes
      : key === "equityScore"
        ? census
        : census && transit && crashes;
  return eligible && typeof metrics[key] === "number" ? metrics[key] as number : null;
}

export function scoreWithheldReason(
  metrics: Record<string, unknown> | null | undefined,
  key: HeadlineScoreKey
): string | null {
  if (scoreValueForPresentation(metrics, key) !== null) return null;
  const presentation = metrics?.scorePresentation as Partial<Record<string, { withheldReason?: unknown }>> | undefined;
  const presentationKey = key.replace("Score", "") as "accessibility" | "safety" | "equity" | "overall";
  const reason = presentation?.[presentationKey]?.withheldReason;
  if (typeof reason === "string") return reason;
  if (!metrics || key !== "overallScore") return null;
  // Older runs recorded no reason, but the composite goes with its parts.
  const parts = (["accessibility", "safety", "equity"] as const).filter(
    (part) => scoreValueForPresentation(metrics, `${part}Score`) === null
  );
  return parts.length > 0 ? `It is built from three scores, and this run has no ${parts.join(" or ")} score to show.` : null;
}
