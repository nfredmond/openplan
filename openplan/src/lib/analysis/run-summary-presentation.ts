import { federalJustice40NarrativeLine, proxyEquityNarrativeLine } from "@/lib/data-sources/equity-designation/disclosure";
import { notDeterminedJustice40 } from "@/lib/data-sources/equity-designation/types";
import { withoutZeroDensities } from "./density-figure";
import { resolveEstimatedDomains } from "./estimated-source";
import { presentRunGeojson, presentRunMetrics, unmeasuredCensusFigures, withMeasuredFigures } from "./run-evidence";
import { NOT_MEASURED_METHOD, NOT_RECORDED_METHOD } from "@/lib/data-sources/transit/method";
import { NESTED_OVERALL_REASON, scoreValueForPresentation } from "./score-presentation";

/** Jobs an older run "estimated" from a population nobody read. */
const JOBS_FROM_NOBODY = /(Employment:\**) ~0 jobs in the corridor area \(0 jobs per resident\)\. Source: acs-estimate\./g;

/** Lines an older run wrote about tracts it never read, in today's words. */
function withoutUnreadTracts(text: string): string {
  if (!/\b0 census tracts\b|\b\d+ of 0 tract\(s\)/.test(text)) return text;
  return text
    .replace(/\b0 census tracts\b/g, "census tracts not measured")
    .replace(/\**Equity \(proxy screening\):.*$/gm, proxyEquityNarrativeLine({ disadvantagedTracts: 0, totalTracts: 0 }))
    .replace(
      /\**Federal Justice40 \/ CEJST determination:.*$/gm,
      federalJustice40NarrativeLine(notDeterminedJustice40(0, "tracts_not_read"))
    );
}

/** One missing census read leaves several figures unmeasured. Its reason is given once, on the first of them. */
function withoutRepeatedReasons(text: string): string {
  const given = new Set<string>();
  return text.replace(/^([^:\n]+: Not measured\.) (\S[^\n]*)$/gm, (line, figure: string, reason: string) => {
    if (given.has(reason)) return figure;
    given.add(reason);
    return line;
  });
}

/**
 * Run prose as plain sentences. Runs saved earlier hold markdown marks, and
 * instructions that were meant for the AI rather than for a reader.
 */
export function plainRunText(text: string): string {
  const plain = withoutZeroDensities(withoutUnreadTracts(text))
    .replace(JOBS_FROM_NOBODY, "$1 Not measured. The ACS estimate requires population data that is unavailable.")
    .replace(/\*\*/g, "")
    .replace(/^[ \t]*(?:#{1,6}|>)[ \t]*/gm, "")
    .replace(/\u26a0\ufe0f?[ \t]*/g, "")
    .replace(/[ \t]*\bDo not state or imply\b[^.\n]*(?:\.|$)/gm, "")
    .replace(NESTED_OVERALL_REASON, "withheld. ")
    .replace(
      /Not (measured|recorded) cannot say how often service calls at a stop, so the accessibility score's transit term is stop density alone\./g,
      (_, state) => (state === "measured" ? NOT_MEASURED_METHOD : NOT_RECORDED_METHOD).detail
    )
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return withoutRepeatedReasons(plain);
}

// Match readings in either order ("0% walk", "Walk: 0%"). Thresholds
// such as "transit commute ≥15%" and matched record totals are not readings.
const quantity = String.raw`\b(?:\d[\d,]*(?:\.\d+)?|no|zero|one|two|three|four|five|six|seven|eight|nine|ten)\b`;
function reading(label: string, unit = "") {
  const value = quantity + unit;
  return new RegExp(String.raw`${value}\s+(?:${label})\b|\b(?:${label})(?:\s+share)?\s*(?::|is|was|were|of|at)\s*${value}`, "i");
}
const percent = String.raw`\s*(?:%|percent)`;
const crashReadings = {
  totalFatalCrashes: reading("fatal crash(?:es)?"),
  totalFatalities: reading("(?<!pedestrian |bicyclist |cyclist |bike )(?:traffic )?(?:fatalit(?:y|ies)|deaths?)"),
  pedestrianFatalities: reading("pedestrian (?:fatalit(?:y|ies)|deaths?)|involving a pedestrian"),
  bicyclistFatalities: reading("(?:bicyclist|cyclist|bike) (?:fatalit(?:y|ies)|deaths?)|involving a bicyclist"),
  totalInjuryCrashes: reading("(?<!severe |serious )(?:non-?fatal )?injury crash(?:es)?"),
  severeInjuryCrashes: reading("(?:severe|serious) injury crash(?:es)?|with a suspected serious injury"),
  crashesPerSquareMile: /\bcrash density\s*:\s*(?:less than )?\d|\d+\s+crashes per square mile/i,
};
function commuteReading(mode: string) {
  return reading(`(?:of (?:workers|commuters) )?(?:${mode})`, percent);
}
const censusReadings = {
  pctTransit: commuteReading("(?:take |took |use |used )?(?:public )?transit"),
  pctWalk: commuteReading("walk(?:ing|ed)?"),
  pctBike: commuteReading("bike[ds]?|biking|bicycl(?:e|ed|ing)|cycling"),
  pctWfh: commuteReading("remote|work(?:ed|ing)? from home|work-from-home"),
  pctMinority: reading("minority", percent),
  pctBelowPoverty: reading("(?:below )?poverty(?: rate)?", percent),
  pctZeroVehicle: reading("zero-vehicle|of households (?:have|with) (?:no|zero) vehicles?", percent),
  medianIncome: /\bmedian (?:household )?income\s*(?::|is|was|of)\s*\$?\d/i,
  totalPopulation: /\bpopulation\s*(?::|is|was|of)\s*\d|\b\d[\d,]* residents\b/i,
  pctDisadvantaged: reading("(?:of )?(?:disadvantaged tracts|tracts flagged)", percent),
};

// "No injury crash data" says a figure is missing. "No injury crashes" says it is zero.
const absentData = /\bno (?:(?:fatal|non-?fatal|injury|severe|serious|pedestrian|bicyclist|cyclist|fatality|traffic|crash|severity|and|or)[ -])*(?:data|figures?|counts?|information|statistics)\b/gi;
// Said of a file that lists only fatal crashes, "no injury crashes" is what it leaves out.
const fatalOnlySource = /\b(?:source|file|data|dataset|database|census|system|feed|FARS)\b[^.;\n]{0,40}?\b(?:records|carries|reports|has|holds|contains|includes|covers|lists|tracks|publishes) no (?:(?:non-?fatal|injury|severe|serious|and|or)[ -])*injury crash(?:es| records)\b(?! (?:in|on|at|near|along|within|here)\b)/gi;

function statesUnjudgedCount(text: string, count: number): boolean {
  const word = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"][count];
  const number = [String(count), count.toLocaleString("en-US"), ...(word ? [word] : [])].join("|");
  // "1 of 11 tracts could not be judged" gives 1, not 11.
  return new RegExp(
    String.raw`(?<!\bof (?:the )?|[\d,.])(?:${number})\b(?: (?:of|the|these|[\d,]+|more|others?|additional|census|tracts?|that|which))* could not be judged\b`,
    "i"
  ).test(text);
}

/** Apply the same saved-prose disclosure in reports and their evidence view. */
export function presentRunSummary(
  summary: string | null,
  metrics: Record<string, unknown> | null | undefined
) {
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
  const shown = withMeasuredFigures(metrics ?? {});
  // A warning against inferring zero is not itself a claim of zero.
  const crashSource = (metrics?.sourceSnapshots as { crashes?: { severityCompleteness?: unknown } } | null | undefined)?.crashes;
  const claims = text
    .replace(/\b(?:does not|cannot) (?:mean|show|prove|establish) (?:that )?(?:there (?:were|are) )?no\b/gi, "")
    .replace(absentData, "not given")
    .replace(fatalOnlySource, (said) => (crashSource?.severityCompleteness === "fatal_only" ? "not given" : said));
  if (Object.entries(crashReadings).some(([key, pattern]) => shown[key] == null && pattern.test(claims))) {
    conflicts.push("it states crash counts this run does not support");
  }
  const flagged = /\b(?:\d[\d,]*(?: of \d[\d,]*)? tract(?:s|\(s\))? (?:were |was )?flagged|flagged \d[\d,]*(?: of \d[\d,]*)? tracts?)\b/i.test(text);
  // The count needs its limit beside it when a withheld figure could change it.
  // A missing median could not: the proxy's rule leaves that tract out.
  const unjudged = shown.pctDisadvantaged === null ? Number(shown.proxyUnjudgedTracts ?? 0) : 0;
  const missing = unmeasuredCensusFigures(shown);
  const unavailable = (key: string) => shown[key] === null || missing.includes(key);
  if (
    Object.entries(censusReadings).some(([key, pattern]) => unavailable(key) && pattern.test(text)) ||
    (flagged && (unavailable("disadvantagedTracts") || (unjudged > 0 && !statesUnjudgedCount(text, unjudged))))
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

/**
 * Each form a summary line uses for a missing figure: "Vehicle Access: Not
 * measured", "Median household income: not measured", "5% walk, bike not
 * measured", "Jobs per resident not measured", "Crash data is not available".
 * The opening line's tract and population counts repeat the Demographics line.
 */
const UNMEASURED_FIGURE =
  /(?<=^|[.:,] )([a-z][^:.,(\n]*?)(?<!\b(?:was|were))(?: \([^\n]*?\))?(?::? not (?:measured|determined)|: N\/A| is not available for this study area)\b/gi;

/**
 * A presented summary for a list: the scores, and what was not measured as a
 * line of its own, so a list that shortens the text never cuts it. Text of any
 * other shape is returned whole, without its blank lines.
 */
export function shortRunSummary(text: string): { text: string; notMeasured: string | null } {
  const scores = /^OpenPlan (screening scores: [^.\n]*\.)(?: (Overall: \d+\/100))?/m.exec(text);
  if (!scores) return { text: text.replace(/\n{2,}/g, "\n"), notMeasured: null };
  const lines = text.split("\n").filter((line) => !line.startsWith("Corridor Analysis Summary"));
  const missing = lines.flatMap((line) =>
    [...line.matchAll(UNMEASURED_FIGURE)].map(([, label]) =>
      // "transit" alone would read as transit access.
      line.startsWith("Commute Mode Share: ") && label !== "Commute Mode Share" ? `${label} commute share` : label
    )
  );
  return {
    text: `${scores[1][0].toUpperCase()}${scores[1].slice(1)}${scores[2] ? ` ${scores[2]}.` : ""}`,
    notMeasured: missing.length > 0 ? `Not measured: ${[...new Set(missing)].join(", ")}.` : null,
  };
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
