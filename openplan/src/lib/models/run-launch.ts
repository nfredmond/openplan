import { z } from "zod";
import type { ManagedRunModeKey } from "@/lib/models/run-modes";
import { scoreValueForPresentation, type HeadlineScoreKey } from "@/lib/analysis/score-presentation";

const positionSchema = z.tuple([z.number(), z.number()]);
const ringSchema = z.array(positionSchema).min(4);

export const corridorPolygonSchema = z.object({
  type: z.literal("Polygon"),
  coordinates: z.array(ringSchema).min(1),
});

export const corridorMultiPolygonSchema = z.object({
  type: z.literal("MultiPolygon"),
  coordinates: z.array(z.array(ringSchema).min(1)).min(1),
});

export const corridorGeojsonSchema = z.union([corridorPolygonSchema, corridorMultiPolygonSchema]);

export type CorridorGeojson = z.infer<typeof corridorGeojsonSchema>;

export type LaunchTemplate = {
  queryText: string | null;
  corridorGeojson: CorridorGeojson | null;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export function extractModelLaunchTemplate(configJson: Record<string, unknown> | null | undefined): LaunchTemplate {
  const root = asRecord(configJson);
  const runTemplate = asRecord(root.runTemplate);
  const analysisRequest = asRecord(root.analysisRequest);
  const scenarioDefaults = asRecord(root.scenarioDefaults);

  const queryTextCandidates = [
    runTemplate.queryText,
    runTemplate.analysisQueryText,
    analysisRequest.queryText,
    root.queryText,
    root.analysisQueryText,
    scenarioDefaults.queryText,
  ];

  const corridorCandidates = [
    runTemplate.corridorGeojson,
    analysisRequest.corridorGeojson,
    root.corridorGeojson,
    scenarioDefaults.corridorGeojson,
  ];

  const queryText =
    queryTextCandidates.find((value): value is string => typeof value === "string" && value.trim().length > 0)?.trim() ?? null;

  let corridorGeojson: CorridorGeojson | null = null;
  for (const candidate of corridorCandidates) {
    const parsed = corridorGeojsonSchema.safeParse(candidate);
    if (parsed.success) {
      corridorGeojson = parsed.data;
      break;
    }
  }

  return { queryText, corridorGeojson };
}

export function mergeScenarioLaunchPayload({
  modelTemplate,
  scenarioAssumptions,
  overrideQueryText,
  overrideCorridorGeojson,
}: {
  modelTemplate: LaunchTemplate;
  scenarioAssumptions?: Record<string, unknown> | null | undefined;
  overrideQueryText?: string | null | undefined;
  overrideCorridorGeojson?: CorridorGeojson | null | undefined;
}) {
  const assumptions = asRecord(scenarioAssumptions);
  const assumptionQuery =
    [assumptions.analysisQueryText, assumptions.queryText]
      .find((value): value is string => typeof value === "string" && value.trim().length > 0)
      ?.trim() ?? null;
  const assumptionSuffix =
    typeof assumptions.analysisQuerySuffix === "string" && assumptions.analysisQuerySuffix.trim().length > 0
      ? assumptions.analysisQuerySuffix.trim()
      : null;
  const assumptionCorridor = corridorGeojsonSchema.safeParse(assumptions.corridorGeojson).success
    ? (assumptions.corridorGeojson as CorridorGeojson)
    : null;

  const queryBase = overrideQueryText?.trim() || assumptionQuery || modelTemplate.queryText || null;
  const queryText = queryBase ? [queryBase, assumptionSuffix].filter(Boolean).join(", ") : null;
  const corridorGeojson = overrideCorridorGeojson || assumptionCorridor || modelTemplate.corridorGeojson || null;

  return {
    queryText,
    corridorGeojson,
    assumptionSnapshot: assumptions,
    engineKey: "deterministic_corridor_v1" as ManagedRunModeKey,
  };
}

/** Carry the measurement evidence used by the scenario comparison board. */
function comparisonProvenance(metrics: Record<string, unknown>) {
  const snapshots = metrics.sourceSnapshots as Record<string, unknown> | undefined;
  const transit = snapshots?.transit as Record<string, unknown> | undefined;
  const crashes = snapshots?.crashes as Record<string, unknown> | undefined;
  const census = snapshots?.census as Record<string, unknown> | undefined;
  const quality = metrics.dataQuality as Record<string, unknown> | undefined;
  const result = {
    ...(transit && (transit.source !== undefined || transit.method !== undefined)
      ? { transit: { source: transit.source ?? null, method: transit.method ?? null } } : {}),
    // Which area the census figures cover, so a county fallback is never compared with a corridor.
    ...(typeof census?.clipStatus === "string" ? { census: { clipStatus: census.clipStatus } } : {}),
    ...(crashes ? { crashes: {
      source: crashes.source, label: crashes.label, yearsQueried: crashes.yearsQueried,
      severityCompleteness: crashes.severityCompleteness, publishedThrough: crashes.publishedThrough,
      unclassifiedCrashes: crashes.unclassifiedCrashes,
      unclassifiedPossiblyFatal: crashes.unclassifiedPossiblyFatal,
      truncated: quality?.crashDataComplete === false || quality?.crashDataAvailable === false ? true : crashes.truncated,
    } } : {}),
  };
  return Object.keys(result).length ? result : null;
}

function summaryScorePresentation(metrics: Record<string, unknown>) {
  const entry = (key: HeadlineScoreKey) => {
    const value = scoreValueForPresentation(metrics, key);
    return { value, eligible: value !== null };
  };
  return {
    overall: entry("overallScore"),
    accessibility: entry("accessibilityScore"),
    safety: entry("safetyScore"),
    equity: entry("equityScore"),
  };
}

export function buildModelRunResultSummary(payload: {
  runId: string;
  metrics?: Record<string, unknown> | null | undefined;
  summary?: string | null | undefined;
}) {
  const metrics = payload.metrics && typeof payload.metrics === "object" ? payload.metrics : {};
  const sourceSnapshots = comparisonProvenance(metrics);

  return {
    runId: payload.runId,
    overallScore: typeof metrics.overallScore === "number" ? metrics.overallScore : null,
    accessibilityScore: typeof metrics.accessibilityScore === "number" ? metrics.accessibilityScore : null,
    ...(typeof metrics.accessibilityTractsLeftOut === "number" && metrics.accessibilityTractsLeftOut > 0
      ? { accessibilityTractsLeftOut: metrics.accessibilityTractsLeftOut, tractCount: metrics.tractCount ?? null } : {}),
    safetyScore: typeof metrics.safetyScore === "number" ? metrics.safetyScore : null,
    equityScore: typeof metrics.equityScore === "number" ? metrics.equityScore : null,
    confidence: typeof metrics.confidence === "string" ? metrics.confidence : null,
    // Whether each score may be shown, judged from the full run metrics while
    // they are at hand. The summary drops the evidence flags the rule needs, so
    // without this a reader of the summary alone could not withhold a
    // composite whose inputs were missing. The raw numbers above are kept.
    scorePresentation: summaryScorePresentation(metrics),
    summary: payload.summary ?? null,
    ...(sourceSnapshots ? { sourceSnapshots } : {}),
  };
}

/**
 * Compatibility re-export. This module never owned the question — it happened to
 * be where the models lane first needed it, and four unrelated callers now import
 * it from here. Point them at `@/lib/supabase/pending-schema` and delete this line.
 */
export { looksLikePendingSchema } from "@/lib/supabase/pending-schema";
