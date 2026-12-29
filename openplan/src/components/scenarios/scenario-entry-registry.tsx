"use client";

import { checkTripGenerationProgram } from "@/lib/models/trip-generation-program";
import { InlineFormError } from "@/components/ui/form";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import { ArrowRight, FileStack, Loader2, Play, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";
import { changedFields } from "@/lib/api/changed-fields";
import { RecordedFields } from "@/components/scenarios/recorded-fields";
import { ScenarioAssumptionFields, useTripFields } from "@/components/scenarios/scenario-assumption-fields";
import { applyAssumptionDraft, assumptionDraft, TripFieldError } from "@/lib/scenarios/assumption-draft";
import { countPlanningFields, planningFields } from "@/lib/scenarios/comparison-source-context";
import { Textarea } from "@/components/ui/textarea";
import {
  MANAGED_RUN_MODE_DEFINITIONS,
  getManagedRunModeDefinition,
  launchAttachesToScenarioEntry,
  scenarioAttachment,
  type ManagedRunModeKey,
} from "@/lib/models/run-modes";
import {
  SCENARIO_ENTRY_STATUSES,
  SCENARIO_ENTRY_TYPES,
  buildScenarioReportDraft,
  buildScenarioStudioHref,
  buildScenarioComparisonSummary,
  getScenarioComparisonReadiness,
  scenarioStatusTone,
  type ScenarioLinkedReport,
  type ScenarioEntryStatus,
  type ScenarioEntryType,
} from "@/lib/scenarios/catalog";
import { formatWorkspaceRecordTime, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { titleize } from "@/lib/ui/value-label";

type RunOption = {
  id: string;
  title: string;
  created_at: string;
};

type ScenarioEntry = {
  id: string;
  entry_type: string;
  label: string;
  summary: string | null;
  assumptions_json: Record<string, unknown>;
  comparisonRefusal?: string | null;
  comparisonReadyReason?: string | null;
  attached_run_id: string | null;
  attached_model_run_id?: string | null;
  status: string;
  sort_order: number;
  updated_at: string;
  attachedRun: {
    id: string;
    title: string;
    summary_text?: string | null;
    created_at?: string | null;
  } | null;
  attachedModelRun?: {
    id: string;
    run_title: string;
    scenario_entry_id?: string | null;
    engine_key: string;
    status: string;
  } | null;
};

/** A worker model run the attach picker can offer as entry evidence. */
type ModelRunOption = {
  id: string;
  title: string;
  engineKey: string;
  status: string;
  scenarioEntryId: string | null;
};

function formatModelRunOptionLabel(option: ModelRunOption): string {
  return `${option.title} (${getManagedRunModeDefinition(option.engineKey).engineLabel} · ${titleize(option.status)})`;
}

type ModelOption = {
  id: string;
  title: string;
  status: string;
  lastRunRecordedAt: string | null;
};

/** Entry launches may pick any launchable managed engine; prototype-only lanes
 * (e.g. behavioral_demand) stay off this scenario-spine control. */
const LAUNCHABLE_RUN_MODES = MANAGED_RUN_MODE_DEFINITIONS.filter(
  (definition) => definition.availability === "launchable"
);

/**
 * WHICH OF THIS PANEL'S INPUTS COULD NOT BE READ.
 *
 * THE DEFECT THIS EXISTS FOR, and it is a seam defect of the kind that is
 * invisible from inside either half. The scenario detail page was taught not to
 * render a failed read as an absence — but it only fixed the copy in its OWN
 * markup. This component renders in the same page's right-hand column off the
 * same `entries` array, and when that read failed it kept saying "No baseline
 * registered yet. Add one…" and "No alternatives yet. Register one…" beside a
 * banner saying those entries could not be read. The page contradicted itself,
 * and the half a planner would act on was the wrong one.
 *
 * It was invisible because the page's test STUBS this component: every
 * assertion that the lie was gone was true of the page and false of the screen.
 *
 * The page owns the reads, so the page is the only place that knows. It says so
 * here rather than this component guessing from an empty array — an empty array
 * is exactly the ambiguity being removed.
 */
export type ScenarioRegistryReadFailures = {
  /** This set's `scenario_entries` read failed: baseline and alternatives are unknown. */
  entries?: boolean;
  /** The entries or their attached runs could not be read: what can be compared is unknown. */
  comparisons?: boolean;
  /** The reports (or their run links) behind entry-level linkage could not be read. */
  linkedReports?: boolean;
  /** The models anchored to this scenario set could not be read. */
  models?: boolean;
};

type ScenarioEntryRegistryProps = {
  /** Null when the workspace calendar could not be read. Times then say UTC. */
  calendar: WorkspaceCalendar | null;
  scenarioSetId: string;
  scenarioSetTitle: string;
  planningQuestion: string | null;
  projectId: string;
  entries: ScenarioEntry[];
  runs: RunOption[];
  models: ModelOption[];
  modelRunOptions?: ModelRunOption[];
  baselineEntryId: string | null;
  linkedReports: ScenarioLinkedReport[];
  unreadable?: ScenarioRegistryReadFailures;
  /** scenarios.write, as the entry, run launch and report routes check. False shows the entries only. */
  canWrite: boolean;
};

function ScenarioReportCreateButton({
  projectId,
  runIds,
  title,
  summary,
}: {
  projectId: string;
  runIds: string[];
  title: string;
  summary: string;
}) {
  const router = useRouter();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleCreateReport() {
    setError(null);
    setIsSubmitting(true);

    try {
      const response = await fetch("/api/reports", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          projectId,
          reportType: "analysis_summary",
          title,
          summary,
          runIds,
        }),
      });

      const payload = (await response.json()) as { error?: string; reportId?: string };
      if (!response.ok || !payload.reportId) {
        throw new Error(payload.error || "Failed to create report");
      }

      router.push(`/reports/${payload.reportId}`);
      router.refresh();
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "Failed to create report");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="space-y-2">
      <Button type="button" variant="outline" size="sm" onClick={() => void handleCreateReport()} disabled={isSubmitting}>
        {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileStack className="h-4 w-4" />}
        Create report
      </Button>
      {error ? <p className="text-xs text-red-600 dark:text-red-300">{error}</p> : null}
    </div>
  );
}

function ScenarioEntryLaunchButton({
  entry,
  models,
  unreadable,
}: {
  entry: ScenarioEntry;
  models: ModelOption[];
  unreadable: ScenarioRegistryReadFailures;
}) {
  const router = useRouter();
  const [selectedModelId, setSelectedModelId] = useState(models[0]?.id ?? "");
  const [selectedEngineKey, setSelectedEngineKey] = useState<ManagedRunModeKey>("deterministic_corridor_v1");
  const [isLaunching, setIsLaunching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [replacement, setReplacement] = useState<string | null>(null);
  const previous = scenarioAttachment(entry);
  const attachmentKey = previous ? `${entry.id}:${previous.kind}:${previous.id}` : null;
  const canAttach = launchAttachesToScenarioEntry(selectedEngineKey);
  const attach = canAttach && (!previous || replacement === attachmentKey);

  async function handleLaunch() {
    if (!selectedModelId) {
      setError("Select a model before launching.");
      return;
    }
    if (selectedEngineKey === "ite_trip_generation" && !checkTripGenerationProgram(entry.assumptions_json?.tripGenProgram).ok) {
      setError("Add trip generation land uses or correct the saved inputs first.");
      return;
    }

    setError(null);
    setIsLaunching(true);

    try {
      const response = await fetch(`/api/models/${selectedModelId}/runs`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          scenarioEntryId: entry.id,
          title: `${entry.label} managed run`,
          attachToScenarioEntry: attach,
          replaceAttachment: attach && previous ? previous : undefined,
          engineKey: selectedEngineKey,
        }),
      });

      const payload = (await response.json()) as { error?: string; notice?: string };
      if (!response.ok) {
        throw new Error(payload.error || "Failed to launch managed run");
      }

      setReplacement(null);
      if (payload.notice) setError(payload.notice);
      router.refresh();
    } catch (launchError) {
      setError(launchError instanceof Error ? launchError.message : "Failed to launch managed run");
    } finally {
      setIsLaunching(false);
    }
  }

  // "No model is anchored" is a finding, and it comes with an instruction that
  // would waste the planner's time. Only a successful models read can support it.
  if (unreadable.models) {
    return (
      <p className="text-sm text-muted-foreground">
        The models anchored to this scenario set could not be read, so none can be offered here. That is a failed read,
        not a finding that no model is anchored.
      </p>
    );
  }

  if (models.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No model uses this scenario set yet. Choose it as the primary scenario set when editing a model.
      </p>
    );
  }

  return (
    <div className="space-y-2">
      {models.length > 1 ? (
        <select
          aria-label="Model"
          className="flex h-9 w-full rounded-xl border border-input bg-background px-3 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
          value={selectedModelId}
          onChange={(event) => setSelectedModelId(event.target.value)}
          disabled={isLaunching}
        >
          {models.map((model) => (
            <option key={model.id} value={model.id}>
              {model.title}
            </option>
          ))}
        </select>
      ) : null}
      <select
        aria-label="Run engine"
        className="flex h-9 w-full rounded-xl border border-input bg-background px-3 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
        value={selectedEngineKey}
        onChange={(event) => setSelectedEngineKey(event.target.value as ManagedRunModeKey)}
        disabled={isLaunching}
      >
        {LAUNCHABLE_RUN_MODES.map((mode) => (
          <option key={mode.key} value={mode.key}>
            {mode.launchLabel}
          </option>
        ))}
      </select>
      {canAttach && previous ? (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={attach} disabled={isLaunching}
            onChange={(event) => setReplacement(event.target.checked ? attachmentKey : null)} />
          Replace attached evidence with this run
        </label>
      ) : null}
      <p className="text-xs text-muted-foreground">
        {attach
          ? "A completed run is attached to this entry."
          : "The run is saved with the model, not attached to this entry."}
        {selectedEngineKey === "ite_trip_generation" ? " It uses the trip generation land uses saved with this entry." : ""}
      </p>
      <Button type="button" variant="outline" size="sm" onClick={() => void handleLaunch()} disabled={isLaunching || !selectedModelId}>
        {isLaunching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
        Launch managed run
      </Button>
      {error ? <p role="alert" className="text-xs text-red-600 dark:text-red-300">{error}</p> : null}
    </div>
  );
}

/** Null only when nothing is attached. An attached run that did not load is not missing. */
function attachedRunTitle(entry: ScenarioEntry): string | null {
  return entry.attachedRun?.title ?? entry.attachedModelRun?.run_title ??
    (entry.attached_run_id || entry.attached_model_run_id ? "Attached run unavailable" : null);
}

function ScenarioEntryCard({
  calendar,
  scenarioSetId,
  scenarioSetTitle,
  planningQuestion,
  projectId,
  entry,
  runs,
  models,
  modelRunOptions,
  baselineEntryId,
  baselineRunId,
  baselineModelRunId,
  baselineLabel,
  linkedReports,
  unreadable,
  canWrite,
}: {
  calendar: WorkspaceCalendar | null;
  scenarioSetId: string;
  scenarioSetTitle: string;
  planningQuestion: string | null;
  projectId: string;
  entry: ScenarioEntry;
  runs: RunOption[];
  models: ModelOption[];
  modelRunOptions: ModelRunOption[];
  baselineEntryId: string | null;
  baselineRunId: string | null;
  baselineModelRunId: string | null;
  baselineLabel: string | null;
  linkedReports: ScenarioLinkedReport[];
  unreadable: ScenarioRegistryReadFailures;
  canWrite: boolean;
}) {
  const router = useRouter();
  const [entryType, setEntryType] = useState<ScenarioEntryType>(entry.entry_type as ScenarioEntryType);
  const [label, setLabel] = useState(entry.label);
  const [summary, setSummary] = useState(entry.summary ?? "");
  const [status, setStatus] = useState<ScenarioEntryStatus>(entry.status as ScenarioEntryStatus);
  // One evidence attachment per entry: either a Corridor Analysis run
  // ("run:<id>") or a worker model run ("model:<id>") — mirrored server-side by
  // the scenario_entries_one_attachment CHECK.
  const [attachedEvidence, setAttachedEvidence] = useState(
    entry.attached_model_run_id
      ? `model:${entry.attached_model_run_id}`
      : entry.attached_run_id
        ? `run:${entry.attached_run_id}`
        : ""
  );
  const [sortOrder, setSortOrder] = useState(String(entry.sort_order));
  const [savedAssumptions, setSavedAssumptions] = useState(entry.assumptions_json ?? {});
  const fields = useTripFields();
  const assumptionId = `entry-assumptions-${entry.id}`;
  const [assumptions, setAssumptions] = useState(() => assumptionDraft(savedAssumptions));
  const details = { entryType, label, summary: summary || null, status, attachedEvidence, sortOrder, assumptions };
  const [savedDetails, setSavedDetails] = useState(details);
  // Only what was changed here, so an older page does not undo a colleague's edit.
  const { assumptions: edited, ...changed } = changedFields(savedDetails, details, { sortOrder: "number" });
  const unsaved = Boolean(edited) || Object.keys(changed).length > 0;
  useLeaveWarning(unsaved);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const recorded = planningFields(entry.assumptions_json);
  const recordedCount = countPlanningFields(recorded);
  const hasAttachedEvidence = Boolean(entry.attached_run_id || entry.attached_model_run_id);
  const attachedModelRunAsOption: ModelRunOption | null = entry.attachedModelRun
    ? {
        id: entry.attachedModelRun.id,
        title: entry.attachedModelRun.run_title,
        engineKey: entry.attachedModelRun.engine_key,
        status: entry.attachedModelRun.status,
        scenarioEntryId: entry.attachedModelRun.scenario_entry_id ?? null,
      }
    : null;
  const attachedEvidenceTitle = attachedModelRunAsOption
    ? formatModelRunOptionLabel(attachedModelRunAsOption)
    : attachedRunTitle(entry);
  // Runs launched from this entry first, then the rest of the workspace's
  // recent succeeded runs; the currently attached run always stays listed.
  const entryModelRunOptions = [
    ...modelRunOptions.filter((option) => option.scenarioEntryId === entry.id),
    ...modelRunOptions.filter((option) => option.scenarioEntryId !== entry.id),
  ];
  if (attachedModelRunAsOption && !entryModelRunOptions.some((option) => option.id === attachedModelRunAsOption.id)) {
    entryModelRunOptions.unshift(attachedModelRunAsOption);
  }
  const comparisonReadiness =
    entry.entry_type === "alternative"
      ? getScenarioComparisonReadiness({
          baselineEntryId,
          baselineRunId: baselineRunId ?? baselineModelRunId,
          refusal: entry.comparisonRefusal,
          readyReason: entry.comparisonReadyReason,
          unreadable: unreadable.comparisons,
          candidateRunId: entry.attached_run_id ?? entry.attached_model_run_id,
        })
      : null;
  const analysisHref = buildScenarioStudioHref({
    runId: entry.attached_run_id,
    baselineRunId: entry.entry_type === "alternative" ? baselineRunId : undefined,
    scenarioSetId,
    entryId: entry.id,
  });
  const entryLinkedReports = linkedReports.filter((report) => report.matchedEntryIds.includes(entry.id));
  const latestLinkedReport = entryLinkedReports[0] ?? null;
  const reportDraft =
    comparisonReadiness && baselineRunId && entry.attached_run_id
      ? buildScenarioReportDraft({
          scenarioSetTitle,
          planningQuestion,
          baselineLabel: baselineLabel ?? "Baseline",
          candidateLabel: entry.label,
        })
      : null;

  const entryTypeOptions =
    baselineEntryId && baselineEntryId !== entry.id ? (["alternative"] as ScenarioEntryType[]) : [...SCENARIO_ENTRY_TYPES];

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    setIsSaving(true);

    try {
      const nextAssumptions = edited ? applyAssumptionDraft(savedAssumptions, assumptions) : savedAssumptions;
      const assumptionsChanged = JSON.stringify(nextAssumptions) !== JSON.stringify(savedAssumptions);
      const nextSortOrder = Number.parseInt(sortOrder, 10);

      if (Number.isNaN(nextSortOrder) || nextSortOrder < 0) {
        throw new Error("Sort order must be a non-negative integer");
      }
      if (!assumptionsChanged && Object.keys(changed).length === 0) {
        setAssumptions(savedDetails.assumptions);
        setMessage("No changes to save.");
        return;
      }

      const { attachedEvidence: evidence, sortOrder: order, ...changes } = changed;
      const attachedRunId = attachedEvidence.startsWith("run:") ? attachedEvidence.slice(4) : null;
      const attachedModelRunId = attachedEvidence.startsWith("model:") ? attachedEvidence.slice(6) : null;

      // Keep the original selection even if a refresh brought in a newer launch during editing.
      const seen = savedDetails.attachedEvidence;
      const replaceAttachment = seen.startsWith("run:")
        ? { kind: "analysis", id: seen.slice(4) }
        : seen.startsWith("model:") ? { kind: "model", id: seen.slice(6) } : undefined;

      const response = await fetch(`/api/scenarios/${scenarioSetId}/entries/${entry.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...changes,
          // The two attachments travel together: an entry holds one at most.
          ...(evidence !== undefined ? { attachedRunId, attachedModelRunId, replaceAttachment } : {}),
          ...(order !== undefined ? { sortOrder: nextSortOrder } : {}),
          ...(assumptionsChanged ? { assumptions: nextAssumptions } : {}),
        }),
      });

      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(payload.error || "Failed to update scenario entry");
      }

      const nextDraft = assumptionDraft(nextAssumptions);
      setSavedAssumptions(nextAssumptions);
      setAssumptions(nextDraft);
      setSavedDetails({ ...details, assumptions: nextDraft });
      setMessage("Saved.");
      router.refresh();
    } catch (submitError) {
      if (submitError instanceof TripFieldError) {
        fields.refuse(`${assumptionId}-trips-${submitError.field}`, submitError.message);
        return;
      }
      setError(submitError instanceof Error ? submitError.message : "Failed to update scenario entry");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div className="module-record-row">
      <div className="module-record-head">
        <div className="module-record-main">
          <div className="module-record-kicker">
            <StatusBadge tone={entry.entry_type === "baseline" ? "success" : "info"}>
              {titleize(entry.entry_type)}
            </StatusBadge>
            <StatusBadge tone={scenarioStatusTone(entry.status)}>{titleize(entry.status)}</StatusBadge>
            {comparisonReadiness ? (
              <StatusBadge tone={comparisonReadiness.tone}>{comparisonReadiness.label}</StatusBadge>
            ) : (
              <StatusBadge tone={hasAttachedEvidence ? "success" : "warning"}>
                {hasAttachedEvidence ? "Run attached" : "Run missing"}
              </StatusBadge>
            )}
            {entry.attached_model_run_id ? (
              <StatusBadge tone="warning">Model run evidence (screening)</StatusBadge>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <h3 className="module-record-title text-[1.05rem]">{entry.label}</h3>
              <p className="module-record-stamp">Updated {formatWorkspaceRecordTime(entry.updated_at, calendar)}</p>
            </div>
            <p className={`module-record-summary ${canWrite ? "line-clamp-3" : "whitespace-pre-wrap"}`}>
              {entry.summary || "No summary yet."}
            </p>
          </div>
        </div>
      </div>

      <div className="module-record-meta">
        <span className="module-record-chip">Run {attachedEvidenceTitle ?? "Not attached"}</span>
        <span className="module-record-chip">Assumptions {recordedCount}</span>
        <span className="module-record-chip">Reports {entryLinkedReports.length}</span>
      </div>

      <div className="mt-4 grid gap-3 rounded-[0.5rem] border border-border/70 bg-background/75 p-4 lg:grid-cols-3">
        <div>
          <p className="text-xs font-semibold text-muted-foreground">Evidence</p>
          <p className="mt-2 text-sm font-medium">{attachedEvidenceTitle ?? "No run attached"}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {attachedModelRunAsOption
              ? getManagedRunModeDefinition(attachedModelRunAsOption.engineKey).caveatSummary
              : entry.attachedRun?.created_at
                ? `Run saved ${formatWorkspaceRecordTime(entry.attachedRun.created_at, calendar)}`
                : null}
          </p>
        </div>
        <div>
          <p className="text-xs font-semibold text-muted-foreground">Assumptions</p>
          <div className="mt-2 text-sm [overflow-wrap:anywhere]">
            {recordedCount || recorded.blank.size ? (
              <RecordedFields title="Recorded" fields={recorded} />
            ) : (
              <p className="font-medium">None recorded</p>
            )}
          </div>
        </div>
        <div>
          <p className="text-xs font-semibold text-muted-foreground">Comparison</p>
          <p className="mt-2 text-sm font-medium">
            {comparisonReadiness ? comparisonReadiness.label : hasAttachedEvidence ? "Evidence attached" : "Evidence incomplete"}
          </p>
          {comparisonReadiness || !hasAttachedEvidence ? (
            <p className="mt-1 text-sm text-muted-foreground">
              {comparisonReadiness?.reason ?? "Attach a run so alternatives can be compared with this baseline."}
            </p>
          ) : null}
        </div>
      </div>

      <div className="mt-4 grid gap-3 rounded-[0.5rem] border border-border/70 bg-background/60 p-4 lg:grid-cols-3">
        <div className="space-y-3">
          <p className="text-xs font-semibold text-muted-foreground">{canWrite ? "Actions" : "Attached evidence"}</p>
          <div className="flex flex-wrap gap-2">
            <Link href={analysisHref} className="inline-flex">
              <Button type="button" size="sm" disabled={!entry.attached_run_id}>
                Open Corridor analysis
                <ArrowRight className="h-4 w-4" />
              </Button>
            </Link>
            {latestLinkedReport ? (
              <Link href={`/reports/${latestLinkedReport.id}`} className="inline-flex">
                <Button type="button" variant="outline" size="sm">
                  Open report
                </Button>
              </Link>
            ) : null}
            {canWrite && entry.entry_type === "alternative" && comparisonReadiness?.ready && reportDraft ? (
              <ScenarioReportCreateButton
                projectId={projectId}
                runIds={[baselineRunId ?? "", entry.attached_run_id ?? ""].filter(Boolean)}
                title={reportDraft.title}
                summary={reportDraft.summary}
              />
            ) : null}
          </div>
        </div>

        {canWrite ? (
        <div className="space-y-3">
          <p className="text-xs font-semibold text-muted-foreground">New model run</p>
          <ScenarioEntryLaunchButton entry={entry} models={models} unreadable={unreadable} />
        </div>
        ) : null}

        <div className="space-y-2">
          <p className="text-xs font-semibold text-muted-foreground">Report linkage</p>
          {latestLinkedReport ? (
            <>
              <p className="text-sm font-medium">{latestLinkedReport.title ?? "Untitled report"}</p>
              <p className="text-sm text-muted-foreground">
                {latestLinkedReport.sharedSpineBasisLabel}. {latestLinkedReport.generated_at ? "Generated from linked evidence." : "Draft report linked to this entry evidence."}
              </p>
            </>
          ) : unreadable.linkedReports ? (
            // "No linked reports yet" is a claim about this project's reports.
            // A read that failed cannot make it.
            <>
              <p className="text-sm font-medium">Report linkage could not be read</p>
              <p className="text-sm text-muted-foreground">
                This project&apos;s reports or their run links could not be loaded for this render, so nothing is listed
                here. That is not a statement that no report references this entry.
              </p>
            </>
          ) : (
            <>
              <p className="text-sm font-medium">No linked reports yet</p>
              <p className="text-sm text-muted-foreground">
                {canWrite && comparisonReadiness?.ready && reportDraft
                  ? "Create an analysis summary report from this ready comparison."
                  : "Reports will appear here after they reference this entry's attached run."}
              </p>
            </>
          )}
        </div>
      </div>

      {canWrite ? (
      <details className="mt-4 rounded-[0.5rem] border border-border/70 bg-background/60 p-4">
        <summary className="cursor-pointer text-sm font-semibold tracking-tight text-foreground">
          Manage entry
        </summary>

        <form className="mt-4" onSubmit={handleSubmit}><fieldset disabled={isSaving} className="min-w-0 space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor={`entry-type-${entry.id}`} className="text-sm font-medium">
                Entry type
              </label>
              <select
                id={`entry-type-${entry.id}`}
                className="flex h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
                value={entryType}
                onChange={(event) => setEntryType(event.target.value as ScenarioEntryType)}
              >
                {entryTypeOptions.map((option) => (
                  <option key={option} value={option}>
                    {titleize(option)}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor={`entry-status-${entry.id}`} className="text-sm font-medium">
                Entry status
              </label>
              <select
                id={`entry-status-${entry.id}`}
                className="flex h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
                value={status}
                onChange={(event) => setStatus(event.target.value as ScenarioEntryStatus)}
              >
                {SCENARIO_ENTRY_STATUSES.map((option) => (
                  <option key={option} value={option}>
                    {titleize(option)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-[1fr_160px]">
            <div className="space-y-1.5">
              <label htmlFor={`entry-label-${entry.id}`} className="text-sm font-medium">
                Label
              </label>
              <Input id={`entry-label-${entry.id}`} value={label} onChange={(event) => setLabel(event.target.value)} required />
            </div>

            <div className="space-y-1.5">
              <label htmlFor={`entry-sort-${entry.id}`} className="text-sm font-medium">
                Sort order
              </label>
              <Input
                id={`entry-sort-${entry.id}`}
                type="number"
                min={0}
                value={sortOrder}
                onChange={(event) => setSortOrder(event.target.value)}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor={`entry-run-${entry.id}`} className="text-sm font-medium">
              Attached run
            </label>
            <select
              id={`entry-run-${entry.id}`}
              className="flex h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
              value={attachedEvidence}
              onChange={(event) => setAttachedEvidence(event.target.value)}
            >
              <option value="">No run attached yet</option>
              {entry.attached_run_id && !runs.some(run => run.id === entry.attached_run_id) ? (
                <option value={`run:${entry.attached_run_id}`}>{attachedEvidenceTitle}</option>
              ) : null}
              {entry.attached_model_run_id && !entryModelRunOptions.some(run => run.id === entry.attached_model_run_id) ? (
                <option value={`model:${entry.attached_model_run_id}`}>{attachedEvidenceTitle}</option>
              ) : null}
              {runs.length > 0 ? (
                <optgroup label="Corridor analysis runs">
                  {runs.map((run) => (
                    <option key={run.id} value={`run:${run.id}`}>
                      {run.title}
                    </option>
                  ))}
                </optgroup>
              ) : null}
              {entryModelRunOptions.length > 0 ? (
                <optgroup label="Worker model runs (screening-grade)">
                  {entryModelRunOptions.map((option) => (
                    <option key={option.id} value={`model:${option.id}`}>
                      {formatModelRunOptionLabel(option)}
                      {option.scenarioEntryId === entry.id ? " · launched from this entry" : ""}
                    </option>
                  ))}
                </optgroup>
              ) : null}
            </select>
            <p className="text-xs text-muted-foreground">
              Attach one Corridor analysis or model run.
              Clear it here if the evidence is stale or the wrong run was linked.
            </p>
          </div>

          <div className="space-y-1.5">
            <label htmlFor={`entry-summary-${entry.id}`} className="text-sm font-medium">
              Summary
            </label>
            <Textarea
              id={`entry-summary-${entry.id}`}
              rows={3}
              value={summary}
              onChange={(event) => setSummary(event.target.value)}
            />
          </div>

          <ScenarioAssumptionFields
            fields={fields} idPrefix={assumptionId}
            draft={assumptions}
            onChange={(draft) => { setError(null); setAssumptions(draft); }}
          />

          <InlineFormError role="alert" error={error} />

          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" size="lg" disabled={isSaving}>
              {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Save entry
            </Button>
            {message && !unsaved ? <p role="status" className="text-sm text-muted-foreground">{message}</p> : null}
          </div>
        </fieldset></form>
      </details>
      ) : null}
    </div>
  );
}

export function ScenarioEntryRegistry({
  calendar,
  scenarioSetId,
  scenarioSetTitle,
  planningQuestion,
  projectId,
  entries,
  runs,
  models,
  modelRunOptions = [],
  baselineEntryId,
  linkedReports,
  unreadable = {},
  canWrite,
}: ScenarioEntryRegistryProps) {
  const baselineEntry =
    entries.find((entry) => entry.id === baselineEntryId) ?? entries.find((entry) => entry.entry_type === "baseline") ?? null;
  const alternativeEntries = entries.filter((entry) => entry.entry_type === "alternative");
  const comparisonSummary = buildScenarioComparisonSummary({
    baselineEntryId: baselineEntry?.id,
    baselineRunId: baselineEntry?.attached_run_id ?? baselineEntry?.attached_model_run_id ?? null,
    refusals: alternativeEntries.map(entry => entry.comparisonRefusal),
    candidateRunIds: alternativeEntries.map((entry) => entry.attached_run_id ?? entry.attached_model_run_id ?? null),
  });

  return (
    <div className="space-y-6">
      <article className="module-section-surface">
        <div className="module-section-header">
          <div className="module-section-heading">
            <h2 className="module-section-title">Baseline scenario</h2>
          </div>
        </div>

        {unreadable.entries ? (
          // "No baseline registered yet. Add one…" is a finding plus an
          // instruction. An unread entries list supports neither.
          <div className="module-empty-state mt-5 text-sm">
            This scenario set&apos;s entries could not be read, so whether a baseline is registered is unknown. Nothing
            shown here means one is missing.
          </div>
        ) : !baselineEntry ? (
          <div className="module-empty-state mt-5 text-sm">
            No baseline registered yet.{canWrite ? " Add one to compare alternatives with it." : ""}
          </div>
        ) : (
          <div className="mt-5">
            <ScenarioEntryCard
              scenarioSetId={scenarioSetId}
              calendar={calendar}
              scenarioSetTitle={scenarioSetTitle}
              planningQuestion={planningQuestion}
              projectId={projectId}
              entry={baselineEntry}
              runs={runs}
              models={models}
              modelRunOptions={modelRunOptions}
              baselineEntryId={baselineEntry.id}
              baselineRunId={baselineEntry.attached_run_id}
              baselineModelRunId={baselineEntry.attached_model_run_id ?? null}
              baselineLabel={baselineEntry.label}
              linkedReports={linkedReports}
              unreadable={unreadable}
              canWrite={canWrite}
            />
          </div>
        )}
      </article>

      <article className="module-section-surface">
        <div className="module-section-header">
          <div className="module-section-heading">
            <h2 className="module-section-title">Alternatives</h2>
          </div>
        </div>

        {unreadable.entries ? (
          <div className="module-empty-state mt-5 text-sm">
            Alternatives could not be listed: this scenario set&apos;s entries could not be read. An empty registry here
            is a failed read, not an absence of alternatives.
          </div>
        ) : alternativeEntries.length === 0 ? (
          <div className="module-empty-state mt-5 text-sm">No alternatives yet.{canWrite ? " Register one to start comparison tracking." : ""}</div>
        ) : (
          <div className="mt-5 module-record-list">
            {alternativeEntries.map((entry) => (
              <ScenarioEntryCard
                key={entry.id}
                scenarioSetId={scenarioSetId}
                calendar={calendar}
                scenarioSetTitle={scenarioSetTitle}
                planningQuestion={planningQuestion}
                projectId={projectId}
                entry={entry}
                runs={runs}
                models={models}
                modelRunOptions={modelRunOptions}
                baselineEntryId={baselineEntry?.id ?? null}
                baselineRunId={baselineEntry?.attached_run_id ?? null}
                baselineModelRunId={baselineEntry?.attached_model_run_id ?? null}
                baselineLabel={baselineEntry?.label ?? null}
                linkedReports={linkedReports}
                unreadable={unreadable}
                canWrite={canWrite}
              />
            ))}
          </div>
        )}
      </article>

      <article className="module-section-surface">
        <div className="module-section-header">
          <div className="module-section-heading">
            <h2 className="module-section-title">Readiness and blockers</h2>
          </div>
        </div>

        <div className="mt-5 grid gap-4 lg:grid-cols-3">
          <div className="rounded-[0.5rem] border border-border/70 bg-background/80 p-4">
            <p className="text-sm font-semibold tracking-tight">Ready alternatives</p>
            {/* A readiness count of 0 built from entries that were never read is
                a finding about the planner's work, invented by a broken query. */}
            <p className="mt-2 text-3xl font-semibold tracking-tight">
              {unreadable.entries || unreadable.comparisons ? "—" : comparisonSummary.readyAlternatives}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {unreadable.entries
                ? "This set's entries could not be read, so readiness cannot be counted. This is not a count of zero."
                : unreadable.comparisons
                  ? "Some attached runs could not be read, so readiness is unknown."
                : comparisonSummary.totalAlternatives > 0
                  ? `${comparisonSummary.readyAlternatives} of ${comparisonSummary.totalAlternatives} alternative${comparisonSummary.totalAlternatives === 1 ? "" : "s"} can be compared.`
                  : "No alternatives are registered yet."}
            </p>
          </div>
          <div className="rounded-[0.5rem] border border-border/70 bg-background/80 p-4">
            <p className="text-sm font-semibold tracking-tight">Baseline status</p>
            <p className="mt-2 text-lg font-semibold tracking-tight">
              {unreadable.entries
                ? "Unreadable"
                : !comparisonSummary.baselineEntryPresent
                  ? "Missing baseline"
                  : comparisonSummary.baselineRunPresent
                    ? "Baseline run attached"
                    : "Baseline run missing"}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {unreadable.entries
                ? "This set's entries could not be read, so this screen cannot say whether it has a baseline."
                : !comparisonSummary.baselineEntryPresent
                  ? "Register a baseline entry before alternatives can compare."
                  : comparisonSummary.baselineRunPresent
                    ? "A run is attached to the baseline."
                    : "Attach a run to the baseline so alternatives can become comparison-ready."}
            </p>
          </div>
          <div className="rounded-[0.5rem] border border-border/70 bg-background/80 p-4">
            <p className="text-sm font-semibold tracking-tight">Blocked alternatives</p>
            <p className="mt-2 text-3xl font-semibold tracking-tight">
              {unreadable.entries || unreadable.comparisons ? "—" : comparisonSummary.blockedAlternatives}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {unreadable.entries
                ? "Blockers cannot be detected for this render: this set's entries could not be read."
                : unreadable.comparisons
                  ? "Some attached runs could not be read, so blockers are unknown."
                : comparisonSummary.primaryBlocker
                  ? `${comparisonSummary.primaryBlocker.label}: ${comparisonSummary.primaryBlocker.reason}`
                  : !alternativeEntries.length
                    ? baselineEntry ? "Add an alternative." : "Add a baseline and an alternative."
                    : "All alternatives have comparable results."}
            </p>
          </div>
        </div>

        {alternativeEntries.length > 0 ? (
          <div className="mt-5 space-y-3">
            {alternativeEntries.map((entry) => {
              const readiness = getScenarioComparisonReadiness({
                baselineEntryId: baselineEntry?.id ?? null,
                baselineRunId: baselineEntry?.attached_run_id ?? baselineEntry?.attached_model_run_id ?? null,
                refusal: entry.comparisonRefusal,
                readyReason: entry.comparisonReadyReason,
                unreadable: unreadable.comparisons,
                candidateRunId: entry.attached_run_id ?? entry.attached_model_run_id ?? null,
              });

              return (
                <div key={entry.id} className="rounded-[0.5rem] border border-border/70 bg-background/80 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <p className="text-sm font-semibold tracking-tight">{entry.label}</p>
                      <p className="text-sm text-muted-foreground">
                        Baseline run: {(baselineEntry && attachedRunTitle(baselineEntry)) ?? "Missing"} · Alternative run: {attachedRunTitle(entry) ?? "Missing"}
                      </p>
                      <p className="text-sm text-muted-foreground">{readiness.reason}</p>
                    </div>
                    <StatusBadge tone={readiness.tone}>{readiness.label}</StatusBadge>
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}
      </article>
    </div>
  );
}
