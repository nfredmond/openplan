import { readEveryPageAsResult } from "@/lib/supabase/paged-read";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { RoadClassAccuracy } from "@/lib/models/charts/accuracy-by-class";
import type { AccuracyPoint } from "@/lib/models/charts/accuracy-scatter";
import type { CountyOnrampManifest } from "@/lib/models/county-onramp";

export const MODELING_EVIDENCE_TRACKS = [
  "assignment",
  "behavioral_demand",
  "multimodal_accessibility",
  "shared",
] as const;

export type ModelingEvidenceTrack = (typeof MODELING_EVIDENCE_TRACKS)[number];

export const MODELING_CLAIM_STATUSES = [
  "claim_grade_passed",
  // Model tuned to observed traffic counts with a held-out validation set — a
  // distinct, disclosed tier above screening. NOT the same as claim_grade_passed
  // (a county-lane validation-threshold pass); a calibrated run's VMT is
  // published under distinct KPI names and does not feed the CEQA screen.
  "calibrated_to_counts",
  "screening_grade",
  "prototype_only",
] as const;

export type ModelingClaimStatus = (typeof MODELING_CLAIM_STATUSES)[number];

/** Claim tiers ranked weakest (0) → strongest (3). Calibrated-to-counts outranks
 * uncalibrated screening; a county-lane claim_grade_passed (full
 * validation-threshold pass) still ranks highest. Single source of truth —
 * reused by the report evidence summaries and the model-run evidence panel. */
export const MODELING_CLAIM_STATUS_RANK: Record<ModelingClaimStatus, number> = {
  prototype_only: 0,
  screening_grade: 1,
  calibrated_to_counts: 2,
  claim_grade_passed: 3,
};

export function isModelingClaimStatus(value: unknown): value is ModelingClaimStatus {
  return typeof value === "string" && (MODELING_CLAIM_STATUSES as readonly string[]).includes(value);
}

/**
 * A run's recorded claim tier AND the reason it was recorded.
 *
 * The two travel together on purpose. Three very different findings — no count
 * source covers this state, the zone system cannot support a link comparison,
 * and the model genuinely disagreed with the counts — all land on the same
 * `prototype_only` badge. Carrying the tier without its reason turns them into
 * one indistinguishable "not good enough", which is precisely the conclusion a
 * planner cannot act on and cannot defend.
 */
export type ModelRunClaimDecision = {
  status: ModelingClaimStatus;
  /** Null when no reason was recorded — never an empty string. */
  reason: string | null;
  /**
   * Per-road-class accuracy, when the run recorded one.
   *
   * Carried beside the tier because a SINGLE median error is true of no road in
   * particular: measured across 24 counties, a screening run's error on
   * freeways and on collectors differ by a factor of three. A planner deciding
   * whether to quote a corridor number needs to know which roads the run can
   * speak for, and that only exists in the validation summary.
   *
   * OPTIONAL, and absent means "this run recorded none" rather than "none was
   * measured" — a run with no counts in its state has no breakdown to carry,
   * and a caller that never loads it must not be forced to fabricate an empty
   * array that would render as a measured nothing.
   */
  roadClassAccuracy?: RoadClassAccuracy[];
  /**
   * Every matched count station, for the modelled-against-observed scatter.
   *
   * Already stored — the worker's validation summary has carried a per-station
   * `results` array all along, and nothing ever read it. No schema change was
   * needed to draw the most informative chart in traffic modelling; the data
   * was sitting in the column the run card now projects.
   */
  stationComparisons?: AccuracyPoint[];
};

/**
 * THE label for a claim tier. There is exactly one, and it lives here beside the
 * vocabulary it renders.
 *
 * WHY THIS IS CENTRALISED, recorded so it is not undone. Three separate maps
 * existed and two of them disagreed. `claim_grade_passed` read "Claim-grade" in
 * the planner-pack and the county-run panel, and "Claim-grade passed" in the
 * report lane, so the same run described itself differently depending on which
 * surface a reviewer opened — in the one part of the product whose entire job is
 * to state how strongly a number may be claimed. "Claim-grade passed" wins
 * because the tier IS a validation-threshold pass: the verb is load-bearing, and
 * dropping it turns a result that cleared a check into a grade the run simply
 * has.
 *
 * WHY AN ABSENT TIER IS NOT "Unknown". A null claim status means no claim
 * decision exists for the run — a fact OpenPlan knows precisely. "Unknown" would
 * blur that into "we cannot tell", which is the shape of every honesty defect in
 * this repo: a known absence presented as an uncertainty. The county-run panel
 * carried an "Unknown" default that was also unreachable, because the tier is a
 * non-null four-value enum there — it read as a safety net while catching
 * nothing.
 *
 * Guarded by `src/test/one-claim-tier-labeler.test.ts`, which fails if a second
 * tier-label map appears anywhere in `src/`.
 */
export function modelingClaimStatusLabel(status: ModelingClaimStatus | null | undefined): string {
  switch (status) {
    case "claim_grade_passed":
      return "Claim-grade passed";
    case "calibrated_to_counts":
      return "Calibrated to counts";
    case "screening_grade":
      return "Screening-grade";
    case "prototype_only":
      return "Prototype-only";
    default:
      return "Claim tier not recorded";
  }
}

/** The strongest tier in a set, or null if empty. */
export function strongestModelingClaimStatus(statuses: ModelingClaimStatus[]): ModelingClaimStatus | null {
  return statuses.reduce<ModelingClaimStatus | null>((strongest, status) => {
    if (!strongest) return status;
    return MODELING_CLAIM_STATUS_RANK[status] > MODELING_CLAIM_STATUS_RANK[strongest] ? status : strongest;
  }, null);
}

export type ModelingValidationStatus = "pass" | "warn" | "fail";

export type ModelingValidationComparator = "lte" | "gte" | "between" | "eq" | "exists" | "manual";

export type ModelingValidationResultLike = {
  metricKey: string;
  metricLabel: string;
  status: ModelingValidationStatus;
  detail: string;
  observedValue?: number | null;
  thresholdValue?: number | null;
  thresholdMaxValue?: number | null;
  thresholdComparator?: ModelingValidationComparator;
  blocksClaimGrade?: boolean;
  sourceManifestKey?: string | null;
  metadata?: Record<string, unknown>;
};

export type ModelingClaimDecision = {
  track: ModelingEvidenceTrack;
  claimStatus: ModelingClaimStatus;
  statusReason: string;
  reasons: string[];
  validationSummary: {
    passed: number;
    warned: number;
    failed: number;
    missingRequiredMetricKeys: string[];
    requiredMetricKeys: string[];
  };
};

export type ModelingSourceManifestInput = {
  sourceKey: string;
  sourceKind:
    | "census_acs"
    | "census_tiger"
    | "lodes"
    | "gtfs"
    | "osm"
    // Legacy, read-only: a kind named after one jurisdiction's DOT cannot
    // describe any other agency's counts, so nothing emits it any more — new
    // count manifests use the neutral `local_public_counts` kind and name the
    // publishing agency in sourceLabel/citationText/metadata.sourceAgencies.
    // It stays in the union so rows already written (and the source_kind CHECK
    // constraint in 20260424000069_modeling_evidence_backbone.sql) still type.
    // Replacing it with a neutral `state_dot_counts` needs a migration of that
    // constraint, which is deliberately not done here.
    | "caltrans_counts"
    | "mobility_database"
    | "ntd"
    | "local_public_counts"
    | "network_package"
    | "activitysim_config"
    | "manual_public"
    | "other_public";
  sourceLabel: string;
  sourceUrl?: string | null;
  sourceVintage?: string | null;
  geographyId?: string | null;
  geographyLabel?: string | null;
  checksumSha256?: string | null;
  licenseNote?: string | null;
  citationText: string;
  metadata?: Record<string, unknown>;
  ingestedAt?: string | null;
};

export type CountyRunModelingEvidenceBundle = {
  sourceManifests: ModelingSourceManifestInput[];
  validationResults: ModelingValidationResultLike[];
  claimDecision: ModelingClaimDecision;
};

export type ModelingEvidenceSupabaseLike = Pick<SupabaseClient, "from">;

export type ModelingEvidenceSnapshot = {
  claimDecision: (ModelingClaimDecision & { decidedAt: string | null }) | null;
  reportLanguage: string | null;
  sourceManifests: Array<{
    id: string;
    sourceKey: string;
    sourceKind: ModelingSourceManifestInput["sourceKind"];
    sourceLabel: string;
    sourceUrl: string | null;
    sourceVintage: string | null;
    geographyId: string | null;
    geographyLabel: string | null;
    licenseNote: string | null;
    citationText: string;
  }>;
  validationResults: Array<{
    id: string;
    track: ModelingEvidenceTrack;
    metricKey: string;
    metricLabel: string;
    observedValue: number | null;
    thresholdValue: number | null;
    thresholdMaxValue: number | null;
    thresholdComparator: ModelingValidationComparator;
    status: ModelingValidationStatus;
    blocksClaimGrade: boolean;
    detail: string;
    sourceManifestId: string | null;
    evaluatedAt: string | null;
  }>;
};

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function uniqueStrings(values: string[]): string[] {
  return Array.from(new Set(values.map((value) => value.trim()).filter(Boolean)));
}

function statusCount(results: ModelingValidationResultLike[], status: ModelingValidationStatus): number {
  return results.filter((result) => result.status === status).length;
}

export function resolveModelingClaimDecision({
  track,
  validationResults,
  requiredMetricKeys,
  prototypeReasons = [],
  screeningReasons = [],
}: {
  track: ModelingEvidenceTrack;
  validationResults: ModelingValidationResultLike[];
  requiredMetricKeys: string[];
  prototypeReasons?: string[];
  screeningReasons?: string[];
}): ModelingClaimDecision {
  const metricKeys = new Set(validationResults.map((result) => result.metricKey));
  const missingRequiredMetricKeys = requiredMetricKeys.filter((key) => !metricKeys.has(key));
  const blockingResults = validationResults.filter((result) => result.blocksClaimGrade !== false);
  const failures = blockingResults.filter((result) => result.status === "fail");
  const warnings = blockingResults.filter((result) => result.status === "warn");
  const reasons = uniqueStrings([
    ...prototypeReasons,
    ...screeningReasons,
    ...missingRequiredMetricKeys.map((key) => `Missing required validation metric: ${key}`),
    ...failures.map((result) => result.detail),
    ...warnings.map((result) => result.detail),
  ]);

  const validationSummary = {
    passed: statusCount(validationResults, "pass"),
    warned: statusCount(validationResults, "warn"),
    failed: statusCount(validationResults, "fail"),
    missingRequiredMetricKeys,
    requiredMetricKeys,
  };

  if (prototypeReasons.length > 0 || missingRequiredMetricKeys.length > 0 || validationResults.length === 0) {
    return {
      track,
      claimStatus: "prototype_only",
      statusReason:
        prototypeReasons[0] ?? "Required validation evidence is missing, so this output cannot make outward planning claims.",
      reasons: reasons.length > 0 ? reasons : ["Required validation evidence is missing."],
      validationSummary,
    };
  }

  if (failures.length > 0 || warnings.length > 0 || screeningReasons.length > 0) {
    return {
      track,
      claimStatus: "screening_grade",
      statusReason:
        failures[0]?.detail ??
        warnings[0]?.detail ??
        screeningReasons[0] ??
        "Validation evidence exists, but at least one check blocks claim-grade language.",
      reasons,
      validationSummary,
    };
  }

  return {
    track,
    claimStatus: "claim_grade_passed",
    statusReason: "All required public-data validation checks passed.",
    reasons: [],
    validationSummary,
  };
}

export function modelingClaimAllowsOutwardPlanningLanguage(decision: ModelingClaimDecision): boolean {
  return decision.claimStatus === "claim_grade_passed";
}

export function modelingClaimReportLanguage(decision: ModelingClaimDecision): string {
  if (decision.claimStatus === "claim_grade_passed") {
    return "Claim-grade public-data modeling result. Required validation checks passed; cite the source manifest and validation table with any outward planning claim.";
  }

  if (decision.claimStatus === "calibrated_to_counts") {
    return "Calibrated-to-counts modeling result. The selected calibration passed a separate untouched observed-count validation; cite both the candidate-selection record and the independent validation. Calibrated VMT is published under distinct KPI names and is not the CEQA screening input unless explicitly promoted.";
  }

  if (decision.claimStatus === "screening_grade") {
    return "Screening-grade modeling result. Use for planning context only, and include the validation caveats before making any outward claim.";
  }

  return "Prototype-only modeling result. Do not use for outward planning claims until required validation evidence is present.";
}

/**
 * Whether a county run's recorded rules-v4 scientific outcome can support a
 * tier above prototype-only, and the reason either way.
 *
 * Read the way the model worker reads it (`build_model_run_modeling_evidence`
 * in workers/aequilibrae_worker/main.py), so both lanes give one answer for one
 * assessment. The county validator writes `validation_rules_version` and
 * `model_validation_assessment` into the validation summary
 * (scripts/modeling/validate_screening_observed_counts.py).
 *
 * Only an explicit `pass` under a frozen acceptance rule, with its evidence
 * write confirmed, can support screening grade. Anything else, including a
 * manifest stored before rules v4 existed, stays prototype-only. The old
 * median-APE gate with its three-station minimum is a diagnostic and never
 * decides the tier.
 */
export function countyRunScientificClaimBasis(
  validation: Record<string, unknown> | null | undefined
): { passed: boolean; reason: string } {
  const assessment = asRecord(validation?.model_validation_assessment);
  if (validation?.validation_rules_version !== 4 || !assessment) {
    return {
      passed: false,
      reason:
        "Not assessed: this run has no rules-v4 scientific outcome. The count comparison is a diagnostic and cannot support a claim.",
    };
  }
  const outcome = asString(assessment.scientific_outcome) ?? "inconclusive";
  if (outcome !== "pass") {
    const reasons = (Array.isArray(assessment.reasons) ? assessment.reasons : [])
      .filter((reason): reason is string => typeof reason === "string" && reason.trim().length > 0)
      .slice(0, 2);
    return {
      passed: false,
      reason: [`The rules-v4 scientific outcome is ${outcome}.`, ...reasons].join(" "),
    };
  }
  if (assessment.validation_evidence_write !== "recorded") {
    return {
      passed: false,
      reason:
        "Validation evidence storage is not confirmed. The computation remains available, but its exact inputs and output do not have a confirmed custody write, so this run is scientifically unchecked.",
    };
  }
  return {
    passed: true,
    reason:
      "The rules-v4 assessment passed its exact frozen, use-specific acceptance rule. That result applies only to the recorded planning use and partition.",
  };
}

/**
 * The four facts `countyRunScientificClaimBasis` reads, projected straight out
 * of `county_runs.validation_summary_json` as `basis_rules_version`,
 * `basis_outcome`, `basis_evidence_write` and `basis_reasons`. JSON paths keep
 * the read bounded: the assessment also carries every observation row, and none
 * of that is needed to decide a tier. Each reader writes the projection as a
 * literal so the projection guards can check it.
 */
export type CountyRunScientificBasisRow = {
  basis_rules_version?: unknown;
  basis_outcome?: unknown;
  basis_evidence_write?: unknown;
  basis_reasons?: unknown;
};

/** Rebuilds the validation-summary shape `countyRunScientificClaimBasis` reads from the projected row. */
export function countyRunValidationFromBasisRow(
  row: CountyRunScientificBasisRow | null | undefined
): Record<string, unknown> | null {
  if (!row) return null;
  const hasAssessment = row.basis_outcome != null || row.basis_evidence_write != null;
  return {
    validation_rules_version: row.basis_rules_version ?? null,
    ...(hasAssessment
      ? {
          model_validation_assessment: {
            scientific_outcome: row.basis_outcome ?? null,
            validation_evidence_write: row.basis_evidence_write ?? null,
            reasons: Array.isArray(row.basis_reasons) ? row.basis_reasons : [],
          },
        }
      : {}),
  };
}

/**
 * The tier a reader may show for a STORED county-run claim decision.
 *
 * Rows written before KI-2026-10-12-001 was fixed carry tiers the retired
 * 30 percent gate awarded. Stored data is not rewritten, so every reader passes
 * the stored tier through here. A tier above what the run's rules-v4 basis
 * supports (screening grade on a confirmed pass, prototype-only otherwise) is
 * lowered, with the basis reason first. A tier is never raised.
 */
export function countyRunDisplayableClaim(
  stored: { claimStatus: ModelingClaimStatus; statusReason: string | null; reasons: string[] },
  validation: Record<string, unknown> | null | undefined
): { claimStatus: ModelingClaimStatus; statusReason: string | null; reasons: string[] } {
  const basis = countyRunScientificClaimBasis(validation);
  const ceiling: ModelingClaimStatus = basis.passed ? "screening_grade" : "prototype_only";
  if (MODELING_CLAIM_STATUS_RANK[stored.claimStatus] <= MODELING_CLAIM_STATUS_RANK[ceiling]) {
    return stored;
  }
  return {
    claimStatus: ceiling,
    statusReason: basis.reason,
    reasons: uniqueStrings([basis.reason, ...stored.reasons]),
  };
}

function validationResult({
  metricKey,
  metricLabel,
  observedValue,
  thresholdValue,
  thresholdMaxValue,
  thresholdComparator,
  status,
  detail,
  sourceManifestKey,
  metadata,
}: ModelingValidationResultLike): ModelingValidationResultLike {
  return {
    metricKey,
    metricLabel,
    observedValue: observedValue ?? null,
    thresholdValue: thresholdValue ?? null,
    thresholdMaxValue: thresholdMaxValue ?? null,
    thresholdComparator: thresholdComparator ?? "manual",
    status,
    detail,
    sourceManifestKey: sourceManifestKey ?? null,
    metadata: metadata ?? {},
    blocksClaimGrade: true,
  };
}

export function buildCountyRunModelingEvidenceBundle({
  workspaceId,
  countyRunId,
  manifest,
  geographyLabel,
}: {
  workspaceId: string;
  countyRunId: string;
  manifest: CountyOnrampManifest;
  geographyLabel?: string | null;
}): CountyRunModelingEvidenceBundle {
  const validation = manifest.summary.validation;
  const screeningGate = asRecord(validation?.screening_gate);
  const validationMetrics = asRecord(validation?.metrics);
  const requiredMatches = asNumber(screeningGate?.required_matches) ?? 3;
  const medianApeThreshold = asNumber(screeningGate?.ready_median_ape_threshold) ?? 30;
  const criticalApeThreshold = asNumber(screeningGate?.ready_critical_ape_threshold) ?? 50;
  const countyLabel = geographyLabel ?? manifest.county_fips ?? manifest.county_prefix;
  const generatedYear = asString(manifest.generated_at)?.slice(0, 4) ?? null;

  const sourceManifests: ModelingSourceManifestInput[] = [
    {
      sourceKey: "census_tiger_boundary",
      sourceKind: "census_tiger",
      sourceLabel: "County boundary and tract geography",
      sourceUrl: "https://tigerweb.geo.census.gov/tigerwebmain/TIGERweb_restmapservice.html",
      sourceVintage: generatedYear,
      geographyId: manifest.county_fips,
      geographyLabel: countyLabel,
      licenseNote: "U.S. Census public data.",
      citationText: `U.S. Census TIGER/Line geography for ${countyLabel}.`,
      metadata: { countyRunId, workspaceId, countyPrefix: manifest.county_prefix },
      ingestedAt: manifest.generated_at,
    },
    {
      sourceKey: "census_acs_zone_attributes",
      sourceKind: "census_acs",
      sourceLabel: "Population, household, and worker-resident zone attributes",
      sourceUrl: "https://api.census.gov/data/2024/acs/acs5.html",
      sourceVintage: generatedYear,
      geographyId: manifest.county_fips,
      geographyLabel: countyLabel,
      licenseNote: "U.S. Census public ACS estimates.",
      citationText: `U.S. Census ACS 5-year estimates used to populate public-data zone attributes for ${countyLabel}.`,
      metadata: {
        zoneCount: manifest.summary.run.zone_count,
        populationTotal: manifest.summary.run.population_total,
        jobsTotal: manifest.summary.run.jobs_total,
      },
      ingestedAt: manifest.generated_at,
    },
    {
      sourceKey: "osm_road_network",
      sourceKind: "osm",
      sourceLabel: "OpenStreetMap roadway network",
      sourceUrl: "https://www.openstreetmap.org",
      sourceVintage: generatedYear,
      geographyId: manifest.county_fips,
      geographyLabel: countyLabel,
      licenseNote: "OpenStreetMap data is available under the Open Database License.",
      citationText: `OpenStreetMap roadway network extracted for ${countyLabel}.`,
      metadata: {
        loadedLinks: manifest.summary.run.loaded_links,
        finalGap: manifest.summary.run.final_gap,
      },
      ingestedAt: manifest.generated_at,
    },
  ];

  const countsSource = asString(validation?.counts_source_csv);
  if (countsSource) {
    // The publishing agency is read from the counts themselves (the count
    // builder stamps each station's source_agency, and the validation summary
    // carries the distinct set forward) — never inferred from the CSV's file
    // path. A path substring cannot tell one state DOT's counts from another's,
    // and an attribution guessed wrong is a falsified citation.
    const countAgencies = (
      Array.isArray(validation?.count_source_agencies) ? validation.count_source_agencies : []
    ).filter((agency): agency is string => typeof agency === "string" && agency.trim().length > 0);
    const agencyLabel = countAgencies.join(", ");
    sourceManifests.push({
      sourceKey: "observed_count_validation",
      // Neutral counts kind; the agency lives in the label, citation, and metadata.
      sourceKind: "local_public_counts",
      sourceLabel: agencyLabel
        ? `Observed traffic count validation set: ${agencyLabel}`
        : "Observed traffic count validation set",
      sourceUrl: countsSource,
      sourceVintage: generatedYear,
      geographyId: manifest.county_fips,
      geographyLabel: countyLabel,
      licenseNote: "Public observed-count source; verify agency terms before publication.",
      citationText: agencyLabel
        ? `Observed traffic counts published by ${agencyLabel}, used to compare modeled assignment volumes for ${countyLabel}.`
        : `Observed traffic count validation set used to compare modeled assignment volumes for ${countyLabel}. Publishing agency not recorded in the count set.`,
      metadata: {
        stationsTotal: validation?.stations_total ?? null,
        stationsMatched: validation?.stations_matched ?? null,
        sourceAgencies: countAgencies,
      },
      ingestedAt: manifest.generated_at,
    });
  }

  const validationResults: ModelingValidationResultLike[] = [];
  const finalGap = manifest.summary.run.final_gap;
  if (typeof finalGap === "number") {
    validationResults.push(
      validationResult({
        metricKey: "assignment_final_gap",
        metricLabel: "Assignment final gap",
        observedValue: finalGap,
        thresholdValue: 0.01,
        thresholdMaxValue: 0.05,
        thresholdComparator: "lte",
        status: finalGap <= 0.01 ? "pass" : finalGap <= 0.05 ? "warn" : "fail",
        detail:
          finalGap <= 0.01
            ? "Assignment converged within the claim-grade final-gap threshold."
            : `Assignment final gap ${finalGap} exceeds the claim-grade threshold of 0.01.`,
        sourceManifestKey: "osm_road_network",
      })
    );
  }

  const stationsMatched = asNumber(validation?.stations_matched);
  if (stationsMatched !== null) {
    validationResults.push(
      validationResult({
        metricKey: "count_station_matches",
        metricLabel: "Observed count stations matched",
        observedValue: stationsMatched,
        thresholdValue: requiredMatches,
        thresholdComparator: "gte",
        status: stationsMatched >= requiredMatches ? "pass" : "fail",
        detail:
          stationsMatched >= requiredMatches
            ? `${stationsMatched} observed count stations matched, meeting the diagnostic minimum of ${requiredMatches}.`
            : `${stationsMatched} observed count stations matched, below the diagnostic minimum of ${requiredMatches}.`,
        sourceManifestKey: "observed_count_validation",
      })
    );
  }

  const medianApe = asNumber(validationMetrics?.median_absolute_percent_error);
  if (medianApe !== null) {
    validationResults.push(
      validationResult({
        metricKey: "median_absolute_percent_error",
        metricLabel: "Median absolute percent error",
        observedValue: medianApe,
        thresholdValue: medianApeThreshold,
        thresholdMaxValue: medianApeThreshold * 1.5,
        thresholdComparator: "lte",
        status: medianApe <= medianApeThreshold ? "pass" : medianApe <= medianApeThreshold * 1.5 ? "warn" : "fail",
        detail:
          medianApe <= medianApeThreshold
            ? `Median APE ${medianApe}% meets the ${medianApeThreshold}% diagnostic threshold.`
            : `Median APE ${medianApe}% exceeds the ${medianApeThreshold}% diagnostic threshold.`,
        sourceManifestKey: "observed_count_validation",
      })
    );
  }

  const criticalApe = asNumber(validationMetrics?.max_absolute_percent_error);
  if (criticalApe !== null) {
    validationResults.push(
      validationResult({
        metricKey: "critical_absolute_percent_error",
        metricLabel: "Critical facility absolute percent error",
        observedValue: criticalApe,
        thresholdValue: criticalApeThreshold,
        thresholdComparator: "lte",
        status: criticalApe <= criticalApeThreshold ? "pass" : "fail",
        detail:
          criticalApe <= criticalApeThreshold
            ? `Worst matched facility APE ${criticalApe}% stays within the ${criticalApeThreshold}% diagnostic threshold.`
            : `Worst matched facility APE ${criticalApe}% exceeds the ${criticalApeThreshold}% diagnostic threshold.`,
        sourceManifestKey: "observed_count_validation",
      })
    );
  }

  const spearman = asNumber(validationMetrics?.spearman_rho_facility_ranking);
  if (spearman !== null) {
    validationResults.push(
      validationResult({
        metricKey: "facility_ranking_spearman_rho",
        metricLabel: "Facility ranking Spearman rho",
        observedValue: spearman,
        thresholdValue: 0.7,
        thresholdMaxValue: 0.4,
        thresholdComparator: "gte",
        status: spearman >= 0.7 ? "pass" : spearman >= 0.4 ? "warn" : "fail",
        detail:
          spearman >= 0.7
            ? `Facility ranking correlation ${spearman} meets the claim-grade threshold.`
            : `Facility ranking correlation ${spearman} is below the 0.7 claim-grade threshold.`,
        sourceManifestKey: "observed_count_validation",
      })
    );
  }

  // The tier answers to the rules-v4 scientific outcome, never to the rows
  // above: they can only hold a passing outcome down, not lift a run past it.
  const scientificBasis = countyRunScientificClaimBasis(validation);
  const claimDecision = resolveModelingClaimDecision({
    track: "assignment",
    validationResults,
    requiredMetricKeys: [
      "assignment_final_gap",
      "count_station_matches",
      "median_absolute_percent_error",
      "critical_absolute_percent_error",
    ],
    prototypeReasons: scientificBasis.passed ? [] : [scientificBasis.reason],
    screeningReasons: scientificBasis.passed ? [scientificBasis.reason] : [],
  });

  return { sourceManifests, validationResults, claimDecision };
}

export function isModelingEvidenceSchemaMissing(message: string | null | undefined): boolean {
  return /relation .* does not exist|could not find the table|schema cache|PGRST205/i.test(message ?? "");
}

function toDbSourceManifestRow(params: {
  workspaceId: string;
  countyRunId: string;
  manifest: ModelingSourceManifestInput;
}) {
  return {
    workspace_id: params.workspaceId,
    county_run_id: params.countyRunId,
    model_run_id: null,
    source_key: params.manifest.sourceKey,
    source_kind: params.manifest.sourceKind,
    source_label: params.manifest.sourceLabel,
    source_url: params.manifest.sourceUrl ?? null,
    source_vintage: params.manifest.sourceVintage ?? null,
    geography_id: params.manifest.geographyId ?? null,
    geography_label: params.manifest.geographyLabel ?? null,
    checksum_sha256: params.manifest.checksumSha256 ?? null,
    license_note: params.manifest.licenseNote ?? null,
    citation_text: params.manifest.citationText,
    metadata_json: params.manifest.metadata ?? {},
    ingested_at: params.manifest.ingestedAt ?? null,
  };
}

export async function refreshCountyRunModelingEvidence({
  supabase,
  workspaceId,
  countyRunId,
  manifest,
  geographyLabel,
}: {
  supabase: ModelingEvidenceSupabaseLike;
  workspaceId: string;
  countyRunId: string;
  manifest: CountyOnrampManifest;
  geographyLabel?: string | null;
}): Promise<{
  bundle: CountyRunModelingEvidenceBundle;
  insertedSourceManifestCount: number;
  insertedValidationResultCount: number;
  error: { message: string; code?: string | null; missingSchema?: boolean } | null;
}> {
  const bundle = buildCountyRunModelingEvidenceBundle({ workspaceId, countyRunId, manifest, geographyLabel });
  const track = bundle.claimDecision.track;

  for (const table of ["modeling_validation_results", "modeling_claim_decisions"]) {
    const deleteResult = await supabase.from(table).delete().eq("county_run_id", countyRunId).eq("track", track);
    if (deleteResult.error) {
      return {
        bundle,
        insertedSourceManifestCount: 0,
        insertedValidationResultCount: 0,
        error: {
          message: deleteResult.error.message,
          code: deleteResult.error.code ?? null,
          missingSchema: isModelingEvidenceSchemaMissing(deleteResult.error.message),
        },
      };
    }
  }

  const sourceInsertResult = await supabase
    .from("modeling_source_manifests")
    .upsert(
      bundle.sourceManifests.map((sourceManifest) => toDbSourceManifestRow({ workspaceId, countyRunId, manifest: sourceManifest })),
      { onConflict: "county_run_id,source_key" }
    )
    .select("id, source_key");

  if (sourceInsertResult.error) {
    return {
      bundle,
      insertedSourceManifestCount: 0,
      insertedValidationResultCount: 0,
      error: {
        message: sourceInsertResult.error.message,
        code: sourceInsertResult.error.code ?? null,
        missingSchema: isModelingEvidenceSchemaMissing(sourceInsertResult.error.message),
      },
    };
  }

  const sourceIdsByKey = new Map(
    ((sourceInsertResult.data ?? []) as Array<{ id: string; source_key: string }>).map((row) => [row.source_key, row.id])
  );

  const validationRows = bundle.validationResults.map((result) => ({
    workspace_id: workspaceId,
    county_run_id: countyRunId,
    model_run_id: null,
    source_manifest_id: result.sourceManifestKey ? sourceIdsByKey.get(result.sourceManifestKey) ?? null : null,
    track: "assignment",
    metric_key: result.metricKey,
    metric_label: result.metricLabel,
    observed_value: result.observedValue ?? null,
    threshold_value: result.thresholdValue ?? null,
    threshold_max_value: result.thresholdMaxValue ?? null,
    threshold_comparator: result.thresholdComparator ?? "manual",
    status: result.status,
    blocks_claim_grade: result.blocksClaimGrade ?? true,
    detail: result.detail,
    metadata_json: result.metadata ?? {},
    evaluated_at: manifest.generated_at,
  }));

  if (validationRows.length > 0) {
    const validationInsertResult = await supabase.from("modeling_validation_results").insert(validationRows);
    if (validationInsertResult.error) {
      return {
        bundle,
        insertedSourceManifestCount: sourceIdsByKey.size,
        insertedValidationResultCount: 0,
        error: {
          message: validationInsertResult.error.message,
          code: validationInsertResult.error.code ?? null,
          missingSchema: isModelingEvidenceSchemaMissing(validationInsertResult.error.message),
        },
      };
    }
  }

  const claimInsertResult = await supabase.from("modeling_claim_decisions").insert({
    workspace_id: workspaceId,
    county_run_id: countyRunId,
    model_run_id: null,
    track: bundle.claimDecision.track,
    claim_status: bundle.claimDecision.claimStatus,
    status_reason: bundle.claimDecision.statusReason,
    reasons_json: bundle.claimDecision.reasons,
    validation_summary_json: bundle.claimDecision.validationSummary,
    decided_at: manifest.generated_at,
  });

  if (claimInsertResult.error) {
    return {
      bundle,
      insertedSourceManifestCount: sourceIdsByKey.size,
      insertedValidationResultCount: validationRows.length,
      error: {
        message: claimInsertResult.error.message,
        code: claimInsertResult.error.code ?? null,
        missingSchema: isModelingEvidenceSchemaMissing(claimInsertResult.error.message),
      },
    };
  }

  return {
    bundle,
    insertedSourceManifestCount: sourceIdsByKey.size,
    insertedValidationResultCount: validationRows.length,
    error: null,
  };
}

function evidenceLoadError(error: { message: string; code?: string | null }) {
  return {
    message: error.message,
    code: error.code ?? null,
    missingSchema: isModelingEvidenceSchemaMissing(error.message),
  };
}

export async function loadCountyRunModelingEvidence({
  supabase,
  countyRunId,
  track = "assignment",
  forPacket = false,
}: {
  supabase: ModelingEvidenceSupabaseLike;
  countyRunId: string;
  track?: ModelingEvidenceTrack;
  forPacket?: boolean;
}): Promise<{
  evidence: ModelingEvidenceSnapshot | null;
  error: { message: string; code?: string | null; missingSchema?: boolean } | null;
}> {
  const claimResult = await supabase
    .from("modeling_claim_decisions")
    .select("track, claim_status, status_reason, reasons_json, validation_summary_json, decided_at")
    .eq("county_run_id", countyRunId)
    .eq("track", track)
    .maybeSingle();

  if (claimResult.error) {
    return { evidence: null, error: evidenceLoadError(claimResult.error) };
  }

  // Keep each projection visible to the schema guard. Packets print every row.
  const counts = forPacket ? { count: "exact" as const } : {};
  const sources = () => supabase.from("modeling_source_manifests")
    .select("id, source_key, source_kind, source_label, source_url, source_vintage, geography_id, geography_label, license_note, citation_text", counts)
    .eq("county_run_id", countyRunId)
    .order("created_at", { ascending: true });
  const sourcesResult = forPacket
    ? await readEveryPageAsResult<unknown, { message: string; code?: string | null }>(
        (from, to) => sources().order("id", { ascending: true }).range(from, to),
        "The modeling sources could not be read in full.", { exactCount: true })
    : await sources();
  if (sourcesResult.error) {
    return { evidence: null, error: evidenceLoadError(sourcesResult.error) };
  }

  const validations = () => supabase.from("modeling_validation_results")
    .select("id, track, metric_key, metric_label, observed_value, threshold_value, threshold_max_value, threshold_comparator, status, blocks_claim_grade, detail, source_manifest_id, evaluated_at", counts)
    .eq("county_run_id", countyRunId)
    .eq("track", track)
    .order("created_at", { ascending: true });
  const validationsResult = forPacket
    ? await readEveryPageAsResult<unknown, { message: string; code?: string | null }>(
        (from, to) => validations().order("id", { ascending: true }).range(from, to),
        "The model validation results could not be read in full.", { exactCount: true })
    : await validations();

  if (validationsResult.error) {
    return { evidence: null, error: evidenceLoadError(validationsResult.error) };
  }

  const claimRow = claimResult.data as
    | {
        track: ModelingEvidenceTrack;
        claim_status: ModelingClaimStatus;
        status_reason: string;
        reasons_json: unknown;
        validation_summary_json: ModelingClaimDecision["validationSummary"];
        decided_at: string | null;
      }
    | null;
  // A stored tier above prototype-only is shown only as far as the run's
  // rules-v4 basis supports it (countyRunDisplayableClaim). One bounded read,
  // made only when there is a tier to check.
  let basisValidation: Record<string, unknown> | null = null;
  if (claimRow && claimRow.claim_status !== "prototype_only") {
    const basisResult = await supabase
      .from("county_runs")
      .select(
        "basis_rules_version:validation_summary_json->validation_rules_version, basis_outcome:validation_summary_json->model_validation_assessment->>scientific_outcome, basis_evidence_write:validation_summary_json->model_validation_assessment->>validation_evidence_write, basis_reasons:validation_summary_json->model_validation_assessment->reasons"
      )
      .eq("id", countyRunId)
      .maybeSingle();
    if (basisResult.error) {
      return { evidence: null, error: evidenceLoadError(basisResult.error) };
    }
    basisValidation = countyRunValidationFromBasisRow(basisResult.data as CountyRunScientificBasisRow | null);
  }

  const storedReasons = Array.isArray(claimRow?.reasons_json)
    ? claimRow.reasons_json.filter((reason): reason is string => typeof reason === "string")
    : [];
  const displayable = claimRow
    ? countyRunDisplayableClaim(
        { claimStatus: claimRow.claim_status, statusReason: claimRow.status_reason, reasons: storedReasons },
        basisValidation
      )
    : null;
  const claimDecision: ModelingEvidenceSnapshot["claimDecision"] =
    claimRow && displayable
      ? {
          track: claimRow.track,
          claimStatus: displayable.claimStatus,
          statusReason: displayable.statusReason ?? claimRow.status_reason,
          reasons: displayable.reasons,
          validationSummary: claimRow.validation_summary_json,
          decidedAt: claimRow.decided_at,
        }
      : null;

  const sourceManifests = ((sourcesResult.data ?? []) as Array<{
    id: string;
    source_key: string;
    source_kind: ModelingSourceManifestInput["sourceKind"];
    source_label: string;
    source_url: string | null;
    source_vintage: string | null;
    geography_id: string | null;
    geography_label: string | null;
    license_note: string | null;
    citation_text: string;
  }>).map((source) => ({
    id: source.id,
    sourceKey: source.source_key,
    sourceKind: source.source_kind,
    sourceLabel: source.source_label,
    sourceUrl: source.source_url,
    sourceVintage: source.source_vintage,
    geographyId: source.geography_id,
    geographyLabel: source.geography_label,
    licenseNote: source.license_note,
    citationText: source.citation_text,
  }));

  const validationResults = ((validationsResult.data ?? []) as Array<{
    id: string;
    track: ModelingEvidenceTrack;
    metric_key: string;
    metric_label: string;
    observed_value: number | null;
    threshold_value: number | null;
    threshold_max_value: number | null;
    threshold_comparator: ModelingValidationComparator;
    status: ModelingValidationStatus;
    blocks_claim_grade: boolean;
    detail: string;
    source_manifest_id: string | null;
    evaluated_at: string | null;
  }>).map((result) => ({
    id: result.id,
    track: result.track,
    metricKey: result.metric_key,
    metricLabel: result.metric_label,
    observedValue: result.observed_value,
    thresholdValue: result.threshold_value,
    thresholdMaxValue: result.threshold_max_value,
    thresholdComparator: result.threshold_comparator,
    status: result.status,
    blocksClaimGrade: result.blocks_claim_grade,
    detail: result.detail,
    sourceManifestId: result.source_manifest_id,
    evaluatedAt: result.evaluated_at,
  }));

  return {
    evidence: {
      claimDecision,
      reportLanguage: claimDecision ? modelingClaimReportLanguage(claimDecision) : null,
      sourceManifests,
      validationResults,
    },
    error: null,
  };
}

/**
 * Load the strongest recorded claim tier for each model run, keyed by
 * model_run_id. The AequilibraE/behavioral worker upserts a
 * modeling_claim_decisions row per (model_run_id, track) — most importantly
 * `calibrated_to_counts` when count calibration ran and improved a held-out set.
 * The model-run evidence panel reads this so a genuinely calibrated run stops
 * mis-rendering as "screening_grade". Best-effort: a missing table, RLS gap, or
 * query error returns an empty map and callers fall back to the
 * engine-availability posture. Reads modeling_claim_decisions (NOT
 * model_run_kpis), so it stays outside the model_run_kpis reader-inventory guard.
 */
/**
 * Per-road-class accuracy out of a stored validation summary.
 *
 * Defensive on purpose: a class missing its station count or its error is
 * DROPPED rather than defaulted, because a zero drawn on a chart reads as a
 * perfect match rather than as an absence.
 */
export function readRoadClassAccuracyFromSummary(value: unknown): RoadClassAccuracy[] {
  const summary = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  const metrics = summary?.metrics && typeof summary.metrics === "object"
    ? (summary.metrics as Record<string, unknown>)
    : null;
  // TWO LANES PRODUCE A VALIDATION SUMMARY AND THEY NEST THIS DIFFERENTLY.
  // `scripts/modeling/validate_screening_observed_counts.py` puts it under
  // `metrics`; `workers/aequilibrae_worker/count_validation.py` — the one whose
  // output actually reaches this column — puts it at the top level, when it
  // records it at all. Reading only the first spelling meant the chart rendered
  // for nobody, which no test caught and looking at real worker output did.
  const list = metrics?.by_road_class ?? summary?.by_road_class;
  if (!Array.isArray(list)) return [];
  const rows: RoadClassAccuracy[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const roadClass = typeof record.road_class === "string" ? record.road_class : null;
    const stations = typeof record.stations === "number" ? record.stations : null;
    const error =
      typeof record.median_absolute_percent_error === "number"
        ? record.median_absolute_percent_error
        : null;
    if (!roadClass || stations === null || error === null) continue;
    rows.push({
      roadClass,
      stations,
      medianAbsolutePercentError: error,
      medianModelOverObserved:
        typeof record.median_model_over_observed === "number" ? record.median_model_over_observed : null,
    });
  }
  return rows;
}

/**
 * The matched count stations out of a stored validation summary.
 *
 * Unmatched stations are LEFT OUT rather than plotted at zero: a station the
 * model could not be compared against is not a comparison, and drawing it at
 * the origin would read as the model producing no traffic where a road exists.
 */
export function readStationComparisonsFromSummary(value: unknown): AccuracyPoint[] {
  const summary = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  const results = summary?.results;
  if (!Array.isArray(results)) return [];
  const points: AccuracyPoint[] = [];
  for (const entry of results) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    if (record.match_status !== "matched") continue;
    const observed = typeof record.observed_volume === "number" ? record.observed_volume : null;
    const modelled =
      typeof record.modeled_daily_pce === "number" ? record.modeled_daily_pce : null;
    if (observed === null || modelled === null || observed <= 0) continue;
    points.push({
      stationId: typeof record.station_id === "string" ? record.station_id : "",
      label:
        typeof record.label === "string" && record.label.trim().length > 0
          ? record.label
          : typeof record.matched_name === "string" && record.matched_name.trim().length > 0
            ? record.matched_name
            : typeof record.station_id === "string"
              ? record.station_id
              : "",
      observed,
      modelled,
      // `matched_link_type` is what the WORKER writes (count_validation.py);
      // `link_type` is the scripts lane's spelling. Both are read because both
      // shapes exist and only one of them ever reaches this column.
      roadClass:
        typeof record.matched_link_type === "string"
          ? record.matched_link_type
          : typeof record.link_type === "string"
            ? record.link_type
            : null,
    });
  }
  return points;
}

export async function loadModelRunClaimStatuses({
  supabase,
  modelRunIds,
}: {
  supabase: ModelingEvidenceSupabaseLike;
  modelRunIds: string[];
}): Promise<Map<string, ModelRunClaimDecision>> {
  const strongestByRun = new Map<string, ModelRunClaimDecision>();
  const uniqueIds = Array.from(new Set(modelRunIds.filter((id): id is string => Boolean(id))));
  if (uniqueIds.length === 0) {
    return strongestByRun;
  }

  const { data, error } = await supabase
    .from("modeling_claim_decisions")
    // `status_reason` is projected because the panel RENDERS it. The tier alone
    // says a run is prototype-grade; the reason is the only thing that says
    // WHY — a coverage gap in this state, a zone system that cannot support a
    // link comparison, or a genuine disagreement with the counts. Those are
    // three completely different findings behind one identical badge, and a
    // planner defending a run needs to know which they have. Dropping this
    // column from the projection is what a mocked Supabase client cannot catch,
    // so `model-run-claim-status-loader.test.ts` asserts the projection string.
    // `validation_summary_json` is projected because the run card DRAWS its
    // per-road-class accuracy. Same reasoning as `status_reason` above, and the
    // same trap: a mocked client returns whatever the fake was told to return,
    // so the projection string itself is asserted in the loader test.
    .select("model_run_id, claim_status, status_reason, validation_summary_json")
    .in("model_run_id", uniqueIds);

  if (error || !data) {
    return strongestByRun; // best-effort; the panel falls back to the availability posture
  }

  for (const row of data as Array<{
    model_run_id: string | null;
    claim_status: string | null;
    status_reason: string | null;
    validation_summary_json: unknown;
  }>) {
    const runId = row.model_run_id;
    if (!runId || !isModelingClaimStatus(row.claim_status)) {
      continue;
    }
    const existing = strongestByRun.get(runId);
    // STRICTLY greater, so a TIE never swaps the reason.
    //
    // A run can carry one decision per track (assignment, behavioral_demand,
    // ...), and two tracks can land on the same tier for entirely different
    // reasons. Replacing on a tie would make the displayed justification depend
    // on PostgREST's row order — the badge would stay put while the sentence
    // under it changed between page loads, which is worse than either sentence
    // alone. First-seen wins, and it stays won.
    if (
      !existing ||
      MODELING_CLAIM_STATUS_RANK[row.claim_status] > MODELING_CLAIM_STATUS_RANK[existing.status]
    ) {
      strongestByRun.set(runId, {
        status: row.claim_status,
        roadClassAccuracy: readRoadClassAccuracyFromSummary(row.validation_summary_json),
        stationComparisons: readStationComparisonsFromSummary(row.validation_summary_json),
        // A blank reason is recorded as null rather than "", so the panel can
        // tell "no reason was recorded" from "the reason is empty" and render
        // nothing instead of an empty line under the badge.
        reason:
          typeof row.status_reason === "string" && row.status_reason.trim().length > 0
            ? row.status_reason.trim()
            : null,
      });
    }
  }

  return strongestByRun;
}
