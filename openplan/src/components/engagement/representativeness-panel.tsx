"use client";

import { useState } from "react";
import { ChartShareBar } from "@/components/ui/chart-share-bar";
import { useRouter } from "next/navigation";
import { Loader2, ScatterChart } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatWorkspaceRecordTime, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import type {
  CampaignRepresentativeness,
  RepresentativenessMetric,
} from "@/lib/engagement/representativeness";

const STATUS_LABEL: Record<RepresentativenessMetric["status"], string> = {
  under: "Under-represented",
  over: "Over-represented",
  balanced: "Balanced",
  insufficient: "Not enough data",
};

const STATUS_TONE: Record<RepresentativenessMetric["status"], string> = {
  under: "text-amber-700 dark:text-amber-300",
  over: "text-sky-700 dark:text-sky-300",
  balanced: "text-emerald-700 dark:text-emerald-300",
  insufficient: "text-muted-foreground",
};

const ERROR_MESSAGE: Record<string, string> = {
  no_located_respondents: "No approved, geolocated comments yet. Representativeness needs mapped input.",
};

function MetricRow({ metric }: { metric: RepresentativenessMetric }) {
  const max = Math.max(metric.baselinePct ?? 0, metric.respondentPct ?? 0, 1);
  return (
    <div className="border-l-2 border-border/60 pl-3">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm font-medium text-foreground">{metric.label}</p>
        <p className="text-xs text-muted-foreground">
          <span className={STATUS_TONE[metric.status]}>{STATUS_LABEL[metric.status]}</span>
          {metric.representationRatio !== null ? ` · ${metric.representationRatio.toFixed(2)}×` : ""}
        </p>
      </div>
      <div className="mt-1.5 space-y-1">
        {/* An unknown share draws no bar and says "—"; an empty track alone would read as zero. */}
        <ChartShareBar
          layout="inline"
          tone="reference"
          label="Weighted tract average"
          valueText={metric.baselinePct === null ? "—" : `${metric.baselinePct}%`}
          fraction={metric.baselinePct === null ? null : metric.baselinePct / max}
        />
        <ChartShareBar
          layout="inline"
          label="Respondents"
          valueText={metric.respondentPct === null ? "—" : `${metric.respondentPct}%`}
          fraction={metric.respondentPct === null ? null : metric.respondentPct / max}
        />
      </div>
    </div>
  );
}

export function RepresentativenessPanel({
  campaignId,
  initialResult,
  canWrite,
  calendar,
}: {
  campaignId: string;
  initialResult: CampaignRepresentativeness | null;
  /** engagement.write, as the compute route checks. False shows a saved screening without the button. */
  canWrite: boolean;
  calendar: WorkspaceCalendar | null;
}) {
  const router = useRouter();
  const [result, setResult] = useState<CampaignRepresentativeness | null>(initialResult);
  const [isRunning, setIsRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleCompute() {
    setError(null);
    setIsRunning(true);
    try {
      const response = await fetch(`/api/engagement/campaigns/${campaignId}/representativeness`, {
        method: "POST",
        headers: { "content-type": "application/json" },
      });
      const payload = (await response.json()) as {
        error?: string;
        message?: string;
        representativeness?: CampaignRepresentativeness;
      };
      if (!response.ok || !payload.representativeness) {
        throw new Error(ERROR_MESSAGE[payload.error ?? ""] ?? payload.message ?? payload.error ?? "Failed to compute");
      }
      setResult(payload.representativeness);
      router.refresh();
    } catch (computeError) {
      setError(computeError instanceof Error ? computeError.message : "Failed to compute representativeness");
    } finally {
      setIsRunning(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <p className="text-sm font-semibold text-foreground">Spatial representativeness</p>
          <p className="text-xs text-muted-foreground">
            Compares respondents&apos; tracts with the average of all study-area tract rates, weighted by population
            (households for vehicles, commuters for transit). It can differ from the area&apos;s census rate.
          </p>
        </div>
        {canWrite ? (
          <Button type="button" variant="outline" onClick={() => void handleCompute()} disabled={isRunning}>
            {isRunning ? <Loader2 className="h-4 w-4 animate-spin" /> : <ScatterChart className="h-4 w-4" />}
            {result ? "Recompute" : "Compute"}
          </Button>
        ) : null}
      </div>

      {error ? <p role="alert" className="text-xs text-amber-700 dark:text-amber-300">{error}</p> : null}

      {!result ? (
        <p className="text-xs text-muted-foreground">
          {canWrite
            ? "No screening yet. Compute to see whether comments came disproportionately from higher- or lower-need tracts than the area as a whole."
            : "No screening yet."}
        </p>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span>
              {result.respondentCount} of {result.locatedRespondentCount} located respondent
              {result.locatedRespondentCount === 1 ? "" : "s"} mapped across {result.tractCount} tract
              {result.tractCount === 1 ? "" : "s"}
            </span>
            {result.underRepresented.length > 0 ? (
              <span className="text-amber-700 dark:text-amber-300">
                {result.underRepresented.length} group{result.underRepresented.length === 1 ? "" : "s"}{" "}
                under-represented
              </span>
            ) : null}
            <span>
              Study area:{" "}
              {result.studyAreaSource === "project_place"
                ? "the project's stated study area"
                : result.studyAreaSource === "project_corridor"
                ? "buffered project corridor"
                : "buffered respondent footprint"}
            </span>
            <span>Computed {formatWorkspaceRecordTime(result.computedAt, calendar)}</span>
          </div>

          <div className="space-y-3">
            {result.metrics.map((metric) => (
              <MetricRow key={metric.key} metric={metric} />
            ))}
          </div>

          <p className="text-label leading-relaxed text-muted-foreground">{result.caveat}</p>
        </div>
      )}
    </div>
  );
}
