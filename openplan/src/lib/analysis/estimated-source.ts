import { resolveCensusScoreInputCoverage } from "./census-score-inputs";

/**
 * Whether a run's crash, transit and employment figures were measured,
 * estimated or missing.
 *
 * Runs saved before August 2026 could hold area-based estimates for crashes
 * and transit ("fars-estimate", "estimate"). Later runs estimate employment
 * only ("acs-estimate"). A source that did not answer estimated nothing.
 */

/** "withheld" is a source that answered with more records than one run reads. */
export type EvidenceState = "measured" | "estimated" | "withheld" | "unavailable" | "not_recorded";

export const ESTIMATED_BADGE_LABEL = "Estimated";

export type SourceSnapshotLike = { source?: string | null; state?: string | null; truncated?: unknown } | null | undefined;

/** True when a source snapshot records an estimated / fallback provider. */
export function isEstimatedSource(snapshot: SourceSnapshotLike): boolean {
  const source = snapshot?.source;
  if (typeof source !== "string") {
    return false;
  }

  const normalized = source.trim().toLowerCase();
  return normalized === "estimate" || normalized.endsWith("-estimate");
}

export const ESTIMATED_SOURCE_NOTES = {
  crashes: "Crash source API unavailable, area-based estimate.",
  transit: "Transit stop inventory unavailable, area-based estimate.",
  lodes: "LODES employment not yet ingested, ACS-based estimate.",
} as const;

/** Why a run whose jobs would have been an estimate has none. */
export const JOBS_NOT_ESTIMATED_NOTE =
  "Jobs are estimated from census figures, and this run has none, so no job count was estimated.";

export type EstimatedDomain = keyof typeof ESTIMATED_SOURCE_NOTES;

export function estimatedSourceNote(domain: EstimatedDomain): string {
  return ESTIMATED_SOURCE_NOTES[domain];
}

export type EstimatedDomainFlags = Record<EstimatedDomain, boolean>;

type MetricsLike = {
  sourceSnapshots?: {
    crashes?: SourceSnapshotLike;
    transit?: SourceSnapshotLike;
    lodes?: SourceSnapshotLike;
  } | null;
  dataQuality?: {
    crashDataAvailable?: boolean;
    crashDataComplete?: boolean;
    transitDataAvailable?: boolean;
    lodesSource?: string;
  } | null;
  censusMeasuredUniverses?: { tracts?: boolean; population?: boolean } | null;
  totalJobs?: unknown;
  totalFatalCrashes?: unknown;
} | null;

/** Older runs sometimes stored a status where a source name belongs. */
export function sourceName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim();
  return !name || /^(?:unavailable|source[-_ ]unavailable|out[-_ ]of[-_ ]coverage|not[-_ ](?:measured|recorded)|unknown)$/i.test(name)
    ? null : name;
}

/**
 * A crash record names its `source` only when one answered. A record without
 * one is an outage or an area no source covers. A run with no crash record at
 * all predates them, when a missing source was replaced by an estimate.
 *
 * A read the source cut off is withheld on either record of it: the run's own
 * completeness flag, or the `truncated` mark runs saved before that flag carry.
 */
export function crashEvidenceState(metrics: MetricsLike | undefined): EvidenceState {
  const snapshot = metrics?.sourceSnapshots?.crashes;
  const quality = metrics?.dataQuality;
  const answered = quality?.crashDataComplete === false || snapshot?.truncated === true ? "withheld" : "measured";
  if (typeof snapshot?.source === "string") {
    if (!sourceName(snapshot.source)) {
      return /^(?:unknown|not[-_ ]recorded|)$/i.test(snapshot.source.trim()) ? "not_recorded" : "unavailable";
    }
    return isEstimatedSource(snapshot) ? "estimated" : answered;
  }
  if (quality?.crashDataAvailable === true) return answered;
  if (typeof snapshot?.state === "string") return "unavailable";
  if (quality?.crashDataAvailable !== false) return "not_recorded";
  return snapshot || metrics?.totalFatalCrashes === null ? "unavailable" : "estimated";
}

export function transitEvidenceState(metrics: MetricsLike | undefined): EvidenceState {
  const source = metrics?.sourceSnapshots?.transit?.source;
  if (source === "unavailable") return "unavailable";
  if (typeof source === "string") return isEstimatedSource({ source }) ? "estimated" : "measured";
  return metrics?.dataQuality?.transitDataAvailable === false ? "unavailable" : "not_recorded";
}

/** Estimated jobs are a share of the census population, so without one there is no estimate. */
export function jobsEvidenceState(metrics: MetricsLike | undefined): EvidenceState {
  const source = metrics?.sourceSnapshots?.lodes?.source ?? metrics?.dataQuality?.lodesSource;
  if (typeof source !== "string" || !source.trim()) return "not_recorded";
  if (!isEstimatedSource({ source })) return "measured";
  return metrics?.totalJobs === null ||
    metrics?.censusMeasuredUniverses?.population === false ||
    resolveCensusScoreInputCoverage(metrics).measured === false
    ? "unavailable"
    : "estimated";
}

/**
 * Resolve which metric domains are backed by estimated sources for a run.
 * Prefers metrics.sourceSnapshots; falls back to metrics.dataQuality for
 * historical runs persisted before source snapshots were recorded.
 */
export function resolveEstimatedDomains(metrics: MetricsLike | undefined): EstimatedDomainFlags {
  return {
    crashes: crashEvidenceState(metrics) === "estimated",
    transit: transitEvidenceState(metrics) === "estimated",
    lodes: jobsEvidenceState(metrics) === "estimated",
  };
}

/**
 * One-line note for composite metrics (e.g. the accessibility score) whose
 * inputs include estimated transit and/or employment values.
 */
export function describeEstimatedAccessibilityInputs(
  flags: Pick<EstimatedDomainFlags, "transit" | "lodes">
): string | null {
  const parts: string[] = [];
  if (flags.transit) parts.push("transit stops");
  if (flags.lodes) parts.push("employment");

  if (parts.length === 0) {
    return null;
  }

  return `Includes estimated inputs (${parts.join(", ")}): source data unavailable or not yet ingested.`;
}
