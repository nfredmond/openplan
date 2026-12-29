import { resolveCensusScoreInputCoverage } from "./census-score-inputs";
import { resolveEstimatedDomains } from "./estimated-source";
import { presentRunGeojson, presentRunMetrics } from "./run-evidence";
import { scoreValueForPresentation } from "./score-presentation";

const EQUITY_SHARE_OF_NOTHING = /(Equity \(proxy screening\):) \d+ of 0 tract\(s\) flagged.*$/gm;

/**
 * Run prose as plain sentences. Runs saved earlier hold markdown marks, and
 * instructions that were meant for the AI rather than for a reader.
 */
export function plainRunText(text: string): string {
  return text
    .replace(/\*\*/g, "")
    .replace(/^[ \t]*(?:#{1,6}|>)[ \t]*/gm, "")
    .replace(/\u26a0\ufe0f?[ \t]*/g, "")
    .replace(/[ \t]*\bDo not state or imply\b[^.\n]*(?:\.|$)/gm, "")
    .replace(EQUITY_SHARE_OF_NOTHING, "$1 Not measured. No census tracts were read for this run.")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Apply the same saved-prose disclosure in reports and their evidence view. */
export function presentRunSummary(summary: string | null, metrics: Record<string, unknown> | null | undefined) {
  const text = plainRunText(summary ?? "");
  const conflicts: string[] = [];
  for (const [key, label] of [
    ["overallScore", "Overall"],
    ["safetyScore", "Safety"],
    ["accessibilityScore", "Accessibility"],
    ["equityScore", "Equity"],
  ] as const) {
    if (scoreValueForPresentation(metrics ?? {}, key) === null
      && new RegExp(`\\b${label}(?: score)?\\s*:?\\s*\\d+(?:\\.\\d+)?(?:\\s*\\/\\s*100|\\s+of\\s+100)`, "i").test(text)) {
      conflicts.push(`${label.toLowerCase()} score is not eligible for presentation`);
    }
  }
  if (resolveEstimatedDomains(metrics).crashes && /no crash figures were estimated/i.test(text)) {
    conflicts.push("the saved crash narrative contradicts the run's recorded estimated-source metadata");
  }
  if (
    resolveCensusScoreInputCoverage(metrics).measured === false &&
    /\b0(?:\.0)?%\s+(?:minority|below poverty|transit|walk|bike|remote|of households)/i.test(text)
  ) {
    conflicts.push("it states census shares that were not measured");
  }
  return {
    withheld: conflicts.length > 0,
    text: conflicts.length > 0
      ? `Saved run summary withheld. This linked run's saved prose conflicts with current evidence-presentation rules: ${conflicts.join("; ")}. The stored run is unchanged; inspect or regenerate it before citing its narrative.`
      : text || "No run summary is saved yet.",
  };
}

/** A saved run's summary for a list, a prompt or a report. Null when the run has none. */
export function presentedSummaryText(run: { summary_text?: string | null; metrics?: unknown }): string | null {
  return run.summary_text?.trim()
    ? presentRunSummary(run.summary_text, run.metrics as Record<string, unknown> | null | undefined).text
    : null;
}

/** A new or saved run as the result page may show it. The stored run is not changed. */
export function presentRunResult<T extends Record<string, unknown>>(run: {
  metrics: T;
  geojson: GeoJSON.FeatureCollection;
  summary: string | null;
  aiInterpretation?: string | null;
}) {
  const metrics = presentRunMetrics(run.metrics);
  // Saved prose is judged on the stored metrics. The AI text is withheld with
  // the summary when it conflicts; the summary's notice says why.
  const ai = run.aiInterpretation ? presentRunSummary(run.aiInterpretation, run.metrics) : null;
  return {
    metrics,
    geojson: presentRunGeojson(run.geojson, metrics),
    summary: presentRunSummary(run.summary, run.metrics).text,
    aiInterpretation: ai && !ai.withheld ? ai.text : undefined,
  };
}
