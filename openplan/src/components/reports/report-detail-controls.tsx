"use client";

import { formatWorkspaceRecordTime, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { useState } from "react";
import { GuidedComparisonPicker } from "@/components/reports/guided-comparison-picker";
import type { GuidedComparisonSelectionV1 } from "@/lib/reports/guided-comparison";
import { useRouter } from "next/navigation";
import { AlertTriangle, Check, FileCog, Loader2, Save, WandSparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { changedFields } from "@/lib/api/changed-fields";
import { getManagedRunModeDefinition } from "@/lib/models/run-modes";
import type { ReportArtifactFormat } from "@/lib/reports/client";
import { titleize } from "@/lib/reports/catalog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useRefreshedForm } from "@/components/ui/use-refreshed-form";
import { describeRequestFailure } from "@/lib/http/request-failure";
import {
  describeReportSourceReviewPosture,
  formatDriftLabelList,
  type ReportSourceReviewPosture,
} from "@/lib/reports/source-review-posture";
import type { AgreementCorridorSelection, ReportAgreementEvidence } from "@/lib/reports/dual-demand-agreement";
import type { AerialOrthoCatalog } from "@/lib/aerial/ortho-map-layers";
import type { ReportAerialOrthoSelection } from "@/lib/reports/aerial-ortho-evidence";
import type { ReportSafetyIngestSelection } from "@/lib/reports/safety-evidence-selection";
import { reportTextErrors, REPORT_SUMMARY_MAX_LENGTH, REPORT_TITLE_MAX_LENGTH } from "@/lib/reports/text-limits";

/** A succeeded worker model run the report may cite as typed evidence. */
export type ReportModelRunOption = {
  id: string;
  title: string;
  engineKey: string;
  status: string;
};

export type ReportSafetyIngestOption = {
  id: string;
  sourceLabel: string;
  createdAt: string;
  crashCount: number;
  geocodedCount: number;
};

type ReportDraft = {
  guidedSnapshotId: string | null;
  title: string;
  summary: string;
  status: string;
  modelRunIds: string[];
  agreementCorridors: AgreementCorridorSelection[];
  aerialCustodyId: string | null;
  safetyIngestId: string | null;
};

function sameSelections(left: AgreementCorridorSelection[], right: AgreementCorridorSelection[]) {
  if (left.length !== right.length) return false;
  const keys = new Set(right.map((row) => `${row.modelRunId}\u0000${row.corridor}`));
  return left.every((row) => keys.has(`${row.modelRunId}\u0000${row.corridor}`));
}

function formatAgreementNumber(value: number | null, style: "percent" | "number" = "number") {
  if (value === null) return "Not available";
  return style === "percent"
    ? new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 }).format(value)
    : new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value);
}

function sameIdSet(left: string[], right: string[]) {
  if (left.length !== right.length) return false;
  const rightSet = new Set(right);
  return left.every((id) => rightSet.has(id));
}

export { describeReportSourceReviewPosture } from "@/lib/reports/source-review-posture";

function sourceReviewPostureClassName(state: ReportSourceReviewPosture["state"]) {
  if (state === "ready") {
    return "border-emerald-300/70 bg-emerald-50 text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-100";
  }
  if (state === "needs-review" || state === "unassessed") {
    return "border-amber-300/70 bg-amber-50 text-amber-950 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100";
  }
  return "border-slate-300/80 bg-slate-50 text-slate-950 dark:border-slate-800 dark:bg-slate-950/30 dark:text-slate-100";
}

export function ReportDetailControls({
  calendar = null,
  report,
  metadataOnly = false,
  driftSummary,
  evidenceSummary,
  evidenceChainApplies = true,
  fundingSummary,
  reviewSummary,
  modelRunOptions = [],
  citedModelRunIds = [],
  agreementEvidence = [],
  agreementCorridorSelections = [],
  aerialOrthoCatalog,
  aerialOrthoSelections = [],
  safetyIngestOptions = [],
  safetyIngestSelections = [],
  initialSafetyIngestId = null,
  guidedComparison,
}: {
  calendar?: WorkspaceCalendar | null;
  report: {
    id: string;
    title: string;
    summary: string | null;
    status: string;
    hasGeneratedArtifact: boolean;
  };
  metadataOnly?: boolean;
  driftSummary?: {
    changedCount: number;
    totalCount: number;
    labels: string[];
    unassessedLabels?: string[];
  };
  evidenceSummary?: {
    headline: string;
    detail: string;
    blockedGateDetail?: string | null;
    hasEvidence?: boolean;
  } | null;
  /** False for a regional plan packet, which records its own sources and shows them on its page. */
  evidenceChainApplies?: boolean;
  fundingSummary?: {
    headline: string;
    detail: string;
    timingDetail?: string | null;
  } | null;
  reviewSummary?: {
    headline: string;
    detail: string;
    nextActionLabel?: string | null;
  } | null;
  modelRunOptions?: ReportModelRunOption[];
  citedModelRunIds?: string[];
  agreementEvidence?: ReportAgreementEvidence[];
  agreementCorridorSelections?: AgreementCorridorSelection[];
  aerialOrthoCatalog?: AerialOrthoCatalog;
  aerialOrthoSelections?: ReportAerialOrthoSelection[];
  safetyIngestOptions?: ReportSafetyIngestOption[];
  safetyIngestSelections?: ReportSafetyIngestSelection[];
  initialSafetyIngestId?: string | null;
  guidedComparison?: { projectId: string; snapshotId: string | null; bindingSha256: string | null; problem: string | null; includedRunIds: string[]; liveEvidenceStatus?: "unassessed" };
}) {
  const router = useRouter();
  const [guidedSnapshotId, setGuidedSnapshotId] = useState(guidedComparison?.snapshotId ?? null);
  const [resealGuided, setResealGuided] = useState(false);
  const [title, setTitle] = useState(report.title);
  const [summary, setSummary] = useState(report.summary ?? "");
  const [status, setStatus] = useState(report.status);
  const [selectedModelRunIds, setSelectedModelRunIds] = useState<string[]>(citedModelRunIds);
  const [selectedAgreementCorridors, setSelectedAgreementCorridors] =
    useState<AgreementCorridorSelection[]>(agreementCorridorSelections);
  const [selectedAerialCustodyId, setSelectedAerialCustodyId] = useState<string | null>(
    aerialOrthoSelections[0]?.custodyId ?? null,
  );
  const requestedSafetyIngestId = safetyIngestOptions.some(
    (option) => option.id === initialSafetyIngestId,
  ) ? initialSafetyIngestId : null;
  const [selectedSafetyIngestId, setSelectedSafetyIngestId] = useState<string | null>(
    requestedSafetyIngestId ?? safetyIngestSelections[0]?.ingestId ?? null,
  );
  // A carried selection is a draft, not saved evidence. Only a successful save
  // advances this baseline; later edits stay pending even if a save is in flight.
  const storedDraft: ReportDraft = {
    guidedSnapshotId: guidedComparison?.snapshotId ?? null,
    title: report.title.trim(),
    summary: (report.summary ?? "").trim(),
    status: report.status,
    modelRunIds: citedModelRunIds,
    agreementCorridors: agreementCorridorSelections,
    aerialCustodyId: aerialOrthoSelections[0]?.custodyId ?? null,
    safetyIngestId: safetyIngestSelections[0]?.ingestId ?? null,
  };
  const [savedDraft, setSavedDraft] = useState(storedDraft);
  useRefreshedForm({
    stored: storedDraft,
    form: {
      guidedSnapshotId, title, summary, status,
      modelRunIds: selectedModelRunIds, agreementCorridors: selectedAgreementCorridors,
      aerialCustodyId: selectedAerialCustodyId, safetyIngestId: selectedSafetyIngestId,
    },
    opened: savedDraft,
    apply: (form, opened) => {
      setGuidedSnapshotId(form.guidedSnapshotId);
      setTitle(form.title);
      setSummary(form.summary);
      setStatus(form.status);
      setSelectedModelRunIds(form.modelRunIds);
      setSelectedAgreementCorridors(form.agreementCorridors);
      setSelectedAerialCustodyId(form.aerialCustodyId);
      setSelectedSafetyIngestId(form.safetyIngestId);
      setSavedDraft(opened);
    },
  });
  const draft = {
    guidedSnapshotId,
    title: title.trim(),
    summary: summary.trim(),
    status,
    modelRunIds: selectedModelRunIds,
    agreementCorridors: selectedAgreementCorridors.filter((selection) =>
      selectedModelRunIds.includes(selection.modelRunId)),
    aerialCustodyId: selectedAerialCustodyId,
    safetyIngestId: selectedSafetyIngestId,
  };
  const hasUnsavedChanges = draft.title !== savedDraft.title
    || draft.guidedSnapshotId !== savedDraft.guidedSnapshotId
    || resealGuided
    || draft.summary !== savedDraft.summary
    || draft.status !== savedDraft.status
    || !sameIdSet(draft.modelRunIds, savedDraft.modelRunIds)
    || !sameSelections(draft.agreementCorridors, savedDraft.agreementCorridors)
    || draft.aerialCustodyId !== savedDraft.aerialCustodyId
    || draft.safetyIngestId !== savedDraft.safetyIngestId;
  const textErrors = reportTextErrors(title, summary);
  const hasTextError = Boolean(textErrors.title || textErrors.summary);
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  // The generate route has accepted "pdf" since the module shipped; the UI
  // hardcoded "html", so the PDF path was unreachable from the app.
  const [artifactFormat, setArtifactFormat] = useState<ReportArtifactFormat>("pdf");
  const [error, setError] = useState<string | null>(null);
  const [warningCount, setWarningCount] = useState(0);
  const driftedSources = driftSummary?.labels ?? [];
  const hasDrift = (driftSummary?.changedCount ?? 0) > 0;
  const sourceReviewPosture = describeReportSourceReviewPosture({
    hasGeneratedArtifact: report.hasGeneratedArtifact,
    evidenceSummary,
    evidenceChainApplies,
    driftSummary,
    guidedComparison,
  });
  // A packet with no evidence chain and no comparison passed in has nothing to state here.
  const showSourceReview = evidenceChainApplies || Boolean(driftSummary);

  async function handleSave(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSaving || isGenerating) return;
    if (hasTextError) {
      setError(textErrors.title || textErrors.summary);
      return;
    }
    setError(null);
    setMessage(hasUnsavedChanges ? null : "No changes to save.");
    if (!hasUnsavedChanges) return;
    setIsSaving(true);

    try {
      // Only send modelRunIds when the citation set actually changed, so a
      // deployment without the typed-evidence migration keeps saving metadata
      // exactly as before.
      const modelRunSelectionChanged = !sameIdSet(draft.modelRunIds, savedDraft.modelRunIds);
      const finalAgreementSelections = draft.agreementCorridors;
      const agreementSelectionChanged = !sameSelections(
        finalAgreementSelections,
        savedDraft.agreementCorridors,
      );
      const aerialOrthoSelectionChanged =
        draft.aerialCustodyId !== savedDraft.aerialCustodyId;
      const safetySelectionChanged =
        draft.safetyIngestId !== savedDraft.safetyIngestId;

      const response = await fetch(`/api/reports/${report.id}`, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({
          // So an older page does not undo a colleague's edit.
          ...changedFields(
            { title: savedDraft.title, summary: savedDraft.summary || null, status: savedDraft.status },
            { title: draft.title, summary: draft.summary || null, status: draft.status }
          ),
          ...(resealGuided || draft.guidedSnapshotId !== savedDraft.guidedSnapshotId
            ? { guidedComparisonSelectionV1: draft.guidedSnapshotId ? { snapshotId: draft.guidedSnapshotId } : null } : {}),
          ...(modelRunSelectionChanged ? { modelRunIds: selectedModelRunIds } : {}),
          ...(agreementSelectionChanged || modelRunSelectionChanged
            ? { agreementCorridorSelections: finalAgreementSelections }
            : {}),
          ...(aerialOrthoSelectionChanged
            ? { aerialOrthoSelections: selectedAerialCustodyId ? [{ custodyId: selectedAerialCustodyId }] : [] }
            : {}),
          ...(safetySelectionChanged
            ? { safetyIngestSelections: selectedSafetyIngestId ? [{ ingestId: selectedSafetyIngestId }] : [] }
            : {}),
        }),
      });

      const payload = (await response.json().catch(() => ({}))) as { error?: string; guidedComparisonSelectionV1?: GuidedComparisonSelectionV1 | null };
      if (!response.ok) {
        throw new Error(payload.error || "The report was not saved. Try again.");
      }

      setSavedDraft((saved) => ({
        ...saved,
        ...changedFields(savedDraft, draft),
        ...(payload.guidedComparisonSelectionV1 === undefined
          ? {} : { guidedSnapshotId: payload.guidedComparisonSelectionV1?.snapshotId ?? null }),
      }));
      setResealGuided(false);
      setMessage("Saved.");
      router.refresh();
    } catch (submitError) {
      setError(describeRequestFailure(submitError, "save the report"));
    } finally {
      setIsSaving(false);
    }
  }

  async function handleGenerate() {
    if (isSaving || isGenerating || hasUnsavedChanges || hasTextError) return;
    setError(null);
    setMessage(null);
    setIsGenerating(true);

    try {
      const response = await fetch(
        `/api/reports/${report.id}/generate`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
          },
          body: JSON.stringify({ format: artifactFormat }),
        }
      );

      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        warnings?: Array<unknown>;
      };

      if (!response.ok) {
        throw new Error(payload.error || "The packet was not generated. Try again.");
      }

      setWarningCount(payload.warnings?.length ?? 0);
      setStatus("generated");
      setSavedDraft((saved) => ({ ...saved, status: "generated" }));
      router.refresh();
    } catch (submitError) {
      setError(describeRequestFailure(submitError, "generate the packet"));
    } finally {
      setIsGenerating(false);
    }
  }

  return (
    <article className="print:hidden rounded-[0.75rem] border border-border/70 bg-card/90 p-6 shadow-[0_24px_60px_rgba(4,12,20,0.08)]">
      <div className="flex items-center gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[0.5rem] bg-sky-500/10 text-sky-700 dark:text-sky-300">
          <FileCog className="h-5 w-5" />
        </span>
        <div>
          <p className="text-label font-semibold text-muted-foreground">
            Controls
          </p>
          <h2 className="text-xl font-semibold tracking-tight">
            {metadataOnly ? "Report details" : "Report settings and generation"}
          </h2>
        </div>
      </div>

      {metadataOnly ? <p className="mt-3 text-sm text-muted-foreground">Changes here update the title, summary and filing status. Saved file contents stay unchanged.</p> : null}
      <form className="mt-5 space-y-4" onSubmit={handleSave}>
        <fieldset disabled={isGenerating} className="space-y-4">
        {!metadataOnly && guidedComparison ? <div className="space-y-2">
          <GuidedComparisonPicker projectId={guidedComparison.projectId} value={guidedSnapshotId} onChange={setGuidedSnapshotId} />
          {guidedComparison.includedRunIds.length ? <p className="text-sm">The saved comparison also cites {guidedComparison.includedRunIds.length} model run{guidedComparison.includedRunIds.length === 1 ? "" : "s"}.</p> : null}
          {guidedComparison.problem ? <p role="alert">{guidedComparison.problem} Older downloads do not change. Review or clear the comparison before generating again.</p> : null}
          {guidedComparison.problem && guidedSnapshotId ? <Button type="button" variant="outline" onClick={() => setResealGuided(true)}>Review and save this comparison again</Button> : null}
          {guidedComparison.problem ? <Button type="button" variant="outline" onClick={() => { setGuidedSnapshotId(null); setResealGuided(true); }}>Clear the comparison</Button> : null}
        </div> : null}
        {/* Title */}
        <div className="space-y-1.5">
          <label
            htmlFor="detail-title"
            className="text-compact font-semibold"
          >
            Title
          </label>
          <Input
            id="detail-title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            aria-invalid={Boolean(textErrors.title)}
            aria-describedby="detail-title-limit"
            required
          />
          <p id="detail-title-limit" className="text-xs text-muted-foreground">
            {textErrors.title || `Title limit: ${REPORT_TITLE_MAX_LENGTH} characters.`}
          </p>
        </div>

        {/* Summary */}
        <div className="space-y-1.5">
          <label
            htmlFor="detail-summary"
            className="text-compact font-semibold"
          >
            Summary
          </label>
          <Textarea
            id="detail-summary"
            className="field-sizing-fixed"
            rows={3}
            placeholder="Describe the purpose and scope of this report."
            value={summary}
            onChange={(event) => setSummary(event.target.value)}
            aria-invalid={Boolean(textErrors.summary)}
            aria-describedby="detail-summary-limit"
          />
          <p id="detail-summary-limit" className="text-xs text-muted-foreground">
            {textErrors.summary || `Summary limit: ${REPORT_SUMMARY_MAX_LENGTH.toLocaleString("en-US")} characters.`}
            {" "}{summary.trim().length.toLocaleString("en-US")} / {REPORT_SUMMARY_MAX_LENGTH.toLocaleString("en-US")} characters after trimming surrounding spaces.
          </p>
        </div>

        {/* Status */}
        <div className="space-y-1.5">
          <label
            htmlFor="detail-status"
            className="text-compact font-semibold"
          >
            Status
          </label>
          <select
            id="detail-status"
            className="flex h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            {status === "generated" ? (
              metadataOnly ? <option value="generated">Files saved</option> : <option value="generated">Generated</option>
            ) : null}
            <option value="draft">Draft</option>
            <option value="archived">Archived</option>
          </select>
          {metadataOnly ? <p className="text-xs leading-relaxed text-muted-foreground">Filing status helps organize this report. Changing it keeps the saved files and their history.</p> : <p className="text-xs leading-relaxed text-muted-foreground">
            Generating a file marks the report generated.
            {report.hasGeneratedArtifact ? " Saved files stay when the status changes." : ""}
          </p>}
        </div>

        {!metadataOnly ? <>
        {/* Cited model runs */}
        {safetyIngestOptions.length > 0 ? (
          <div className="space-y-2" data-testid="report-safety-evidence-selection">
            <label htmlFor="report-safety-ingest" className="text-compact font-semibold">
              Crash evidence
            </label>
            <select
              id="report-safety-ingest"
              value={selectedSafetyIngestId ?? ""}
              onChange={(event) => setSelectedSafetyIngestId(event.target.value || null)}
              className="flex h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm"
            >
              <option value="">Do not include crash evidence</option>
              {safetyIngestOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.sourceLabel} · {option.crashCount.toLocaleString("en-US")} reported · {formatWorkspaceRecordTime(option.createdAt, calendar)}
                </option>
              ))}
            </select>
            <p className="text-xs leading-relaxed text-muted-foreground">
              This is an explicit evidence choice. Save it before generating; the report
              freezes only this acquisition and discloses its mappable count and limits.
            </p>
          </div>
        ) : null}

        {/* Cited model runs */}
        {modelRunOptions.length > 0 ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <label className="text-compact font-semibold">
                Cited model runs
              </label>
              <span className="text-label font-semibold text-muted-foreground">
                {selectedModelRunIds.length} cited
              </span>
            </div>
            <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-xl border border-border/70 bg-background/70 p-2.5">
              {modelRunOptions.map((option) => {
                const isSelected = selectedModelRunIds.includes(option.id);
                return (
                  <label
                    key={option.id}
                    className={`flex cursor-pointer items-start gap-3 rounded-xl border px-3 py-2.5 transition-colors ${
                      isSelected
                        ? "border-primary/30 bg-primary/5"
                        : "border-border/70 bg-card/70 hover:border-border hover:bg-card"
                    }`}
                  >
                    <span
                      className={`mt-0.5 flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded border transition-colors ${
                        isSelected
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-input bg-background"
                      }`}
                    >
                      {isSelected && <Check className="h-3 w-3" />}
                    </span>
                    <input
                      type="checkbox"
                      className="sr-only"
                      checked={isSelected}
                      onChange={() =>
                        setSelectedModelRunIds((current) =>
                          current.includes(option.id)
                            ? current.filter((id) => id !== option.id)
                            : [...current, option.id]
                        )
                      }
                    />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-foreground">
                        {option.title}
                      </span>
                      <span className="block text-label text-muted-foreground">
                        {getManagedRunModeDefinition(option.engineKey).engineLabel} · {titleize(option.status)}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Cited worker runs appear in the generated packet with their engine,
              status, and screening-grade caveats. Save details to apply the
              citation change.
            </p>
          </div>
        ) : null}

        {agreementEvidence.length > 0 ? (
          <div
            className="space-y-3 rounded-xl border border-border/70 bg-background/70 p-4"
            data-testid="dual-demand-agreement-panel"
          >
            <div>
              <p className="text-label font-semibold text-muted-foreground">
                Dual-model agreement evidence
              </p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                Aggregate evidence is included whenever the cited run is verified. Choose named corridors only when they belong in this report; none are chosen automatically.
              </p>
            </div>
            {agreementEvidence.map(({ modelRunId, state }) => {
              const option = modelRunOptions.find((candidate) => candidate.id === modelRunId);
              if (state.status !== "verified") {
                return (
                  <div key={modelRunId} className="rounded-lg border border-amber-300/70 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
                    <span className="font-semibold">{option?.title ?? "Cited model run"}: </span>
                    {state.status === "absent" ? "No agreement results are attached." : state.reason}
                  </div>
                );
              }
              const agreement = state.agreement;
              return (
                <section key={modelRunId} className="space-y-2 rounded-lg border border-border/70 bg-card/80 p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold">{option?.title ?? "Cited model run"}</p>
                      <p className="text-xs text-muted-foreground">
                        {agreement.methods.first} vs. {agreement.methods.second} · {agreement.permittedAttributionScale}-level attribution
                      </p>
                    </div>
                    <span className="text-xs font-medium text-muted-foreground">
                      {formatAgreementNumber(agreement.aggregate.agreeShareMeaningfulLinks, "percent")} agree on meaningful links
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    Agreement measures methodological sensitivity, not accuracy. The two model volumes are never averaged.
                  </p>
                  {agreement.namedCorridors.length > 0 ? (
                    <div className="max-h-80 space-y-1.5 overflow-y-auto pr-1">
                      {agreement.namedCorridors.map((corridor) => {
                        const checked = selectedAgreementCorridors.some(
                          (selection) => selection.modelRunId === modelRunId && selection.corridor === corridor.corridor,
                        );
                        return (
                          <label key={corridor.corridor} className="flex cursor-pointer gap-3 rounded-lg border border-border/60 px-3 py-2">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setSelectedAgreementCorridors((current) =>
                                  checked
                                    ? current.filter((selection) => !(selection.modelRunId === modelRunId && selection.corridor === corridor.corridor))
                                    : [...current, { modelRunId, corridor: corridor.corridor }]
                                )
                              }
                            />
                            <span className="min-w-0 text-xs">
                              <span className="block font-semibold text-foreground">{corridor.corridor}</span>
                              <span className="text-muted-foreground">
                                {agreement.methods.first} {formatAgreementNumber(corridor.firstVolume)} · {agreement.methods.second} {formatAgreementNumber(corridor.secondVolume)} · GEH {formatAgreementNumber(corridor.geh)} · {titleize(corridor.classification)}
                              </span>
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">No named corridors are present in these verified results.</p>
                  )}
                </section>
              );
            })}
          </div>
        ) : null}

        {aerialOrthoCatalog ? (
          <div className="space-y-3 rounded-xl border border-border/70 bg-background/70 p-4" data-testid="report-aerial-ortho-panel">
            <div>
              <p className="text-label font-semibold text-muted-foreground">Aerial image</p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                Choose an image to print in this report. This does not make it public.
              </p>
            </div>
            <label className="flex cursor-pointer gap-3 rounded-lg border border-border/60 px-3 py-2">
              <input type="radio" name="aerial-ortho" checked={selectedAerialCustodyId === null} onChange={() => setSelectedAerialCustodyId(null)} />
              <span className="text-xs"><span className="block font-semibold text-foreground">Do not include aerial imagery</span><span className="text-muted-foreground">The report will have no aerial image.</span></span>
            </label>
            {aerialOrthoCatalog.layers.map((layer) => (
              <label key={layer.custodyId} className="flex cursor-pointer gap-3 rounded-lg border border-border/60 px-3 py-2">
                <input type="radio" name="aerial-ortho" checked={selectedAerialCustodyId === layer.custodyId} onChange={() => setSelectedAerialCustodyId(layer.custodyId)} />
                <span className="min-w-0 text-xs">
                  <span className="block font-semibold text-foreground">{layer.missionTitle}</span>
                  <span className="block text-muted-foreground">
                    {layer.collectedAt ? `Captured ${formatWorkspaceRecordTime(layer.collectedAt, calendar)} · ` : "Capture date not recorded · "}
                    {layer.pixelSizeM ? `${layer.pixelSizeM.toLocaleString("en-US")} m/pixel` : "Resolution not recorded"}
                  </span>
                </span>
              </label>
            ))}
            {aerialOrthoCatalog.state !== "verified" ? (
              <p className="rounded-lg border border-amber-300/70 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
                {aerialOrthoCatalog.notes[0] ?? "This project has no checked aerial image."}
              </p>
            ) : null}
            <p className="text-xs leading-relaxed text-muted-foreground">Orientation only; not survey-grade and not evidence of property boundaries or legal location.</p>
          </div>
        ) : null}

        {showSourceReview ? <div
          className={`rounded-xl border px-4 py-3 text-sm ${sourceReviewPostureClassName(
            sourceReviewPosture.state
          )}`}
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="text-label font-semibold opacity-75">
                Packet update status
              </p>
              <p className="mt-1 font-semibold">{sourceReviewPosture.headline}</p>
            </div>
            <span className="rounded-full border border-current/20 px-2.5 py-1 text-label font-semibold opacity-90">
              {sourceReviewPosture.label}
            </span>
          </div>
          <p className="mt-2 text-xs leading-relaxed opacity-85">
            {sourceReviewPosture.detail}
          </p>
          {sourceReviewPosture.changedSourceText ? (
            <p className="mt-2 text-xs leading-relaxed opacity-85">
              Changed sources: {sourceReviewPosture.changedSourceText}.
            </p>
          ) : null}
        </div> : null}

        {evidenceSummary ? (
          <div className="rounded-xl border border-border/70 bg-background/80 px-4 py-3 text-sm text-foreground">
            <p className="text-label font-semibold text-muted-foreground">
              Report sources
            </p>
            <p className="mt-1 font-semibold">{evidenceSummary.headline}</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              {evidenceSummary.detail}
            </p>
            {evidenceSummary.blockedGateDetail ? (
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                {evidenceSummary.blockedGateDetail}
              </p>
            ) : null}
          </div>
        ) : null}

        {fundingSummary ? (
          <div className="rounded-xl border border-border/70 bg-background/80 px-4 py-3 text-sm text-foreground">
            <p className="text-label font-semibold text-muted-foreground">
              Funding
            </p>
            <p className="mt-1 font-semibold">{fundingSummary.headline}</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              {fundingSummary.detail}
            </p>
            {fundingSummary.timingDetail ? (
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                {fundingSummary.timingDetail}
              </p>
            ) : null}
          </div>
        ) : null}

        {reviewSummary ? (
          <div className="rounded-xl border border-border/70 bg-background/80 px-4 py-3 text-sm text-foreground">
            <p className="text-label font-semibold text-muted-foreground">
              Release readiness
            </p>
            <p className="mt-1 font-semibold">{reviewSummary.headline}</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              {reviewSummary.detail}
            </p>
            {reviewSummary.nextActionLabel ? (
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                Next step: {reviewSummary.nextActionLabel}.
              </p>
            ) : null}
          </div>
        ) : null}

        {hasDrift ? (
          <div className="rounded-xl border border-amber-300/70 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-4.5 w-4.5 shrink-0" />
              <div>
                <p className="font-semibold">
                  {driftSummary?.changedCount} live source change{driftSummary?.changedCount === 1 ? "" : "s"} detected since the current packet was generated.
                </p>
                <p className="mt-1 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
                  Regeneration is recommended so the packet reflects the latest evidence chain.
                  {driftedSources.length > 0
                    ? ` Changed sources: ${formatDriftLabelList(driftedSources)}.`
                    : ""}
                </p>
              </div>
            </div>
          </div>
        ) : null}

        </> : null}
        {/* Error banner */}
        {error ? (
          <p role="alert" className="rounded-xl border border-red-300/80 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
            {error}
          </p>
        ) : null}

        {/* Warning banner */}
        {warningCount > 0 ? (
          <p className="rounded-xl border border-amber-300/70 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
            Latest generation completed with {warningCount} audit warning
            {warningCount === 1 ? "" : "s"} on linked runs.
          </p>
        ) : null}

        {/* Actions */}
        {hasUnsavedChanges ? (
          <p role="status" className="text-sm text-amber-800 dark:text-amber-200">
            {metadataOnly ? <span>Unsaved report details. Save them to keep these edits. Saved file contents stay unchanged.</span> : <span>Unsaved report edits or evidence choices. Save details before generating. Existing downloads still contain the previously saved version.</span>}
          </p>
        ) : null}
        {message && !hasUnsavedChanges ? <p role="status" className="text-sm text-foreground">{message}</p> : null}
        <div className="flex flex-wrap gap-3 border-t border-border/50 pt-4">
          <Button type="submit" disabled={isSaving || isGenerating}>
            {isSaving ? (
              <span className="inline-flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                Saving…
              </span>
            ) : (
              <span className="inline-flex items-center gap-2">
                <Save className="h-4 w-4" />
                Save details
              </span>
            )}
          </Button>

          {!metadataOnly ? <>
          <label className="inline-flex items-center gap-2 text-xs text-muted-foreground">
            <span>Format</span>
            <select
              className="module-select h-9 rounded-md border border-border bg-background px-2 text-sm text-foreground"
              value={artifactFormat}
              onChange={(event) => setArtifactFormat(event.target.value as ReportArtifactFormat)}
              disabled={isGenerating}
              aria-label="Packet format"
            >
              <option value="pdf">PDF (downloadable)</option>
              <option value="html">HTML</option>
            </select>
          </label>

          <Button
            type="button"
            variant="secondary"
            disabled={isGenerating || isSaving || hasUnsavedChanges || hasTextError}
            onClick={handleGenerate}
          >
            {isGenerating ? (
              <span className="inline-flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                Generating…
              </span>
            ) : (
              <span className="inline-flex items-center gap-2">
                <WandSparkles className="h-4 w-4" />
                {/* Whole labels, not assembled words: the browser smoke scripts
                    press this button by name, and the guard that checks those
                    names against the source can only see a literal. */}
                {artifactFormat === "pdf"
                  ? hasDrift && report.hasGeneratedArtifact
                    ? "Regenerate PDF packet"
                    : "Generate PDF packet"
                  : hasDrift && report.hasGeneratedArtifact
                    ? "Regenerate HTML packet"
                    : "Generate HTML packet"}
              </span>
            )}
          </Button>
          </> : null}
        </div>
        </fieldset>
      </form>
    </article>
  );
}
