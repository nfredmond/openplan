import { censusNotMeasuredReason, resolveCensusScoreInputCoverage } from "@/lib/analysis/census-score-inputs";
import {
  crashEvidenceState,
  ESTIMATED_SOURCE_NOTES,
  isEstimatedSource,
  resolveEstimatedDomains,
} from "@/lib/analysis/estimated-source";
import { crashFiguresMissingReason } from "@/lib/analysis/run-evidence";
import { resolveTransitMethod } from "@/lib/data-sources/transit/method";
import type { StatusTone } from "@/lib/ui/status";

type DataQuality = {
  censusAvailable?: boolean;
  lodesSource?: string;
  equitySource?: string;
  aiInterpretationSource?: string;
};

export type SourceTransparencyItem = {
  key: "census" | "crashes" | "transit" | "lodes" | "equity" | "ai";
  label: string;
  status: string;
  detail: string;
  tone: StatusTone;
};

function normalizeText(value: unknown, fallback: string): string {
  if (typeof value !== "string") {
    return fallback;
  }

  const trimmed = value.trim();
  return trimmed.length ? trimmed : fallback;
}

function formatSourceToken(value: string): string {
  return value
    .replaceAll(/[-_]+/g, " ")
    .replaceAll(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function resolveAiSource(dataQuality: DataQuality, explicitAiSource?: string): string {
  if (typeof explicitAiSource === "string" && explicitAiSource.trim().length > 0) {
    return explicitAiSource;
  }

  return normalizeText(dataQuality.aiInterpretationSource, "fallback");
}

type SourceSnapshots = {
  crashes?: { source?: string };
  transit?: { source?: string };
  lodes?: { source?: string };
};

/**
 * The transit row's status and detail.
 *
 * PREFERS THE RUN'S OWN RECORDED METHOD over the raw source token, because the
 * token is an adapter id and reads as one: a GTFS-backed run would otherwise be
 * titled "Gtfs Feed" in an artifact a grant reviewer sees. `resolveTransitMethod`
 * reports NOT RECORDED for a run that carried no method, and only then does this
 * fall back to formatting the token — so a legacy run keeps describing itself
 * exactly as it always did.
 */
function transitRow(metrics: Record<string, unknown>, transitSource: string, estimated: boolean) {
  const method = resolveTransitMethod(metrics);

  if (transitSource === "unknown") {
    return {
      status: "Unknown",
      detail: "Transit stop source could not be verified in this run metadata.",
      tone: "neutral" as StatusTone,
    };
  }

  if (transitSource === "unavailable") {
    return {
      status: "Unavailable",
      detail:
        "No transit source answered for this area, so stop counts and density were not measured and the " +
        "accessibility score carries no transit term. This is not a finding that the area has no transit.",
      tone: "warning" as StatusTone,
    };
  }

  if (estimated) {
    return {
      status: "Estimated",
      detail: `${ESTIMATED_SOURCE_NOTES.transit} Stop counts and density are approximations.`,
      tone: "warning" as StatusTone,
    };
  }

  if (method.id === "not-recorded") {
    return {
      status: formatSourceToken(transitSource),
      detail: `Transit stop counts were retrieved from ${formatSourceToken(transitSource)}.`,
      tone: "info" as StatusTone,
    };
  }

  return { status: method.label, detail: method.detail, tone: "info" as StatusTone };
}

export function buildSourceTransparency(
  metrics: Record<string, unknown>,
  explicitAiSource?: string
): SourceTransparencyItem[] {
  const dataQuality = (metrics.dataQuality ?? {}) as DataQuality;
  const sourceSnapshots = (metrics.sourceSnapshots ?? {}) as SourceSnapshots;
  const estimatedDomains = resolveEstimatedDomains(metrics);
  const censusMeasured = dataQuality.censusAvailable ?? resolveCensusScoreInputCoverage(metrics).measured ?? false;
  const crashState = crashEvidenceState(metrics);

  const lodesSource = normalizeText(dataQuality.lodesSource ?? sourceSnapshots.lodes?.source, "unknown");
  const transitSource = normalizeText(sourceSnapshots.transit?.source, "unknown");
  const equitySource = normalizeText(
    dataQuality.equitySource ?? metrics.equitySource,
    "proxy-census"
  );
  const aiSource = resolveAiSource(dataQuality, explicitAiSource).toLowerCase();

  return [
    {
      key: "census",
      label: "Census / ACS 5-Year",
      status: censusMeasured ? "Live" : "Unavailable",
      detail: censusMeasured
        ? "Population and demographic indicators are sourced from Census tables."
        : censusNotMeasuredReason(metrics) ?? "This run did not record whether census figures were read.",
      tone: censusMeasured ? "success" : "warning",
    },
    {
      key: "crashes",
      label: "Crash Safety Data",
      ...{
        measured: {
          status: "Live",
          detail: "Fatal crash indicators were retrieved from the configured source for this run.",
          tone: "success" as StatusTone,
        },
        estimated: {
          status: "Estimated",
          detail: `${ESTIMATED_SOURCE_NOTES.crashes} Crash indicators require manual validation before release.`,
          tone: "info" as StatusTone,
        },
        withheld: { status: "Withheld", detail: crashFiguresMissingReason(metrics) ?? "", tone: "warning" as StatusTone },
        unavailable: { status: "Unavailable", detail: crashFiguresMissingReason(metrics) ?? "", tone: "warning" as StatusTone },
        not_recorded: {
          status: "Unknown",
          detail: "Crash source could not be verified in this run metadata.",
          tone: "neutral" as StatusTone,
        },
      }[crashState],
    },
    {
      key: "transit",
      label: "Transit Stop Inventory",
      // Four states, and they are not interchangeable. "Estimated" survives only
      // for runs stored while the area-based fallback existed; new runs report
      // "Unavailable" and carry no stop counts at all, or name the method that
      // produced the ones they do carry.
      ...transitRow(metrics, transitSource, estimatedDomains.transit),
    },
    {
      key: "lodes",
      label: "LODES Employment",
      ...(lodesSource === "unknown"
        ? {
            status: "Unknown",
            detail: "Employment source could not be verified in this run metadata.",
            tone: "neutral" as StatusTone,
          }
        : estimatedDomains.lodes
          ? { status: "Estimated", detail: ESTIMATED_SOURCE_NOTES.lodes, tone: "info" as StatusTone }
          : isEstimatedSource({ source: lodesSource })
            ? {
                status: "Unavailable",
                detail: "Jobs are estimated from census figures, and this run has none, so no job count was estimated.",
                tone: "warning" as StatusTone,
              }
            : {
                status: formatSourceToken(lodesSource),
                detail: `Employment opportunity metrics were derived from ${formatSourceToken(lodesSource)}.`,
                tone: "info" as StatusTone,
              }),
    },
    {
      key: "equity",
      label: "Equity Screening",
      ...(resolveCensusScoreInputCoverage(metrics).measured === false
        ? {
            status: "Unavailable",
            detail: "The equity screen reads census tracts, and none were read for this run, so nothing was screened.",
            tone: "warning" as StatusTone,
          }
        : {
            status: formatSourceToken(equitySource),
            detail: `Equity flags are an ACS income + burden PROXY (${formatSourceToken(equitySource)}, corridor-level tract aggregation), a screening proxy, NOT the federal CEJST/Justice40 or California SB 535 disadvantaged-community designation.`,
            tone: "info" as StatusTone,
          }),
    },
    {
      key: "ai",
      label: "AI Narrative Layer",
      status: aiSource === "ai" ? "AI-assisted" : "Deterministic fallback",
      detail:
        aiSource === "ai"
          ? "Narrative drafting used the AI interpretation layer; human review is required before release."
          : "Narrative fell back to deterministic summary logic because AI output was unavailable.",
      tone: aiSource === "ai" ? "info" : "warning",
    },
  ];
}
