type StageGateDecision = "PASS" | "HOLD";

export type ReportArtifactGateResult = {
  decision: StageGateDecision;
  missingArtifacts: string[];
};

type RunRecord = {
  summary_text?: unknown;
  metrics?: unknown;
};

/** What a report needs from a run, and what to call it on screen. */
const REQUIRED_ARTIFACTS: Record<string, string> = {
  summary_text: "the written summary",
  "metrics.overallScore": "the overall score, or the reason it was withheld",
  "metrics.confidence": "the confidence level",
  "metrics.sourceSnapshots.census.fetchedAt": "the date census data was read",
  "metrics.sourceSnapshots.transit.fetchedAt": "the date transit data was read",
  "metrics.sourceSnapshots.crashes.fetchedAt": "the date crash data was read",
};

/** Missing items in plain words. Saved reports hold the keys, so an unknown one is shown as it is. */
export function describeMissingArtifacts(keys: readonly string[]): string {
  return keys.map((key) => REQUIRED_ARTIFACTS[key] ?? key).join("; ");
}

function getByPath(value: unknown, path: string): unknown {
  const parts = path.split(".");
  let current: unknown = value;

  for (const part of parts) {
    if (!current || typeof current !== "object" || !(part in current)) {
      return undefined;
    }

    current = (current as Record<string, unknown>)[part];
  }

  return current;
}

function hasArtifactValue(value: unknown): boolean {
  if (typeof value === "number") {
    return Number.isFinite(value);
  }

  if (typeof value === "string") {
    return value.trim().length > 0;
  }

  return value !== null && value !== undefined;
}

export function evaluateReportArtifactGate(run: RunRecord): ReportArtifactGateResult {
  const missingArtifacts = Object.keys(REQUIRED_ARTIFACTS).filter((artifactKey) => {
    const value = getByPath(run, artifactKey);
    // A withheld composite still has a calculation. Require that record and
    // the explicit decision, while keeping the raw value out of the report.
    if (artifactKey === "metrics.overallScore" && value === null) {
      const raw = getByPath(run, "metrics.rawScores.overallScore");
      const reason = getByPath(run, "metrics.scorePresentation.overall.withheldReason");
      return !(typeof raw === "number" && Number.isFinite(raw) &&
        getByPath(run, "metrics.scorePresentation.overall.eligible") === false &&
        getByPath(run, "metrics.scorePresentation.overall.value") === null &&
        typeof reason === "string" && reason.trim());
    }
    return !hasArtifactValue(value);
  });

  return {
    decision: missingArtifacts.length > 0 ? "HOLD" : "PASS",
    missingArtifacts,
  };
}
