"use client";
import { formatWorkspaceRecordTime, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { GuidedComparisonPicker } from "@/components/reports/guided-comparison-picker";

/**
 * Making a new report packet, as three questions instead of a wall of fields.
 *
 * WHY THIS IS A SHEET AND NOT A FORM ON THE PAGE. `/reports` is a place you go
 * to READ your reports. Until this change the first thing on that page was a
 * ten-control form for making another one — project, title, type, summary, a
 * modelling-evidence select, and a scrolling list of analysis runs — painted
 * open whether or not anybody came to make anything. Creating a report is
 * episodic: you do it, it ends, and it hands you back to the list. That is
 * exactly the shape `GuidedFlow` exists for.
 *
 * WHAT SURVIVED THE MOVE, DELIBERATELY. Every field, every default, and every
 * disclosure the old form carried:
 *   - the stale-packet guidance for the chosen project, including the link to
 *     the report it suggests you read first — the whole point of that panel is
 *     to talk somebody OUT of creating a duplicate, so it has to be beside the
 *     project picker, on the first step, before anything is typed;
 *   - the county-run default (the chosen project's newest run that carries a
 *     claim decision, never another project's) and the claim-status label,
 *     reason and validation tally beside it. A report that cites a
 *     screening-grade run must say so while it is being attached, not afterwards;
 *   - the suggested title, shown live, and the promise that leaving the box
 *     blank sends that exact title rather than an empty one;
 *   - both run lists offer the chosen project's runs, then runs assigned to
 *     no project under their own label. Another project's runs are never
 *     offered, and a chosen run is dropped when the project changes.
 *
 * WHY THE PRUNING MOVED FROM AN EFFECT TO THE onChange. The old component
 * pruned run selections in a `useEffect` on the derived workspace id. The flow
 * owns its answers, so the pruning happens where the project actually changes —
 * one place, no render-loop, and nothing to keep in sync.
 */

import Link from "next/link";
import { useMemo } from "react";
import { useRouter } from "next/navigation";
import { withPlanningContext } from "@/lib/projects/planning-context";
import { AlertTriangle, Check, FilePlus2, ShieldCheck } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  GuidedFlow,
  GuidedFlowRow,
  useGuidedFlow,
  type GuidedFlowController,
} from "@/components/ui/guided-flow";
import {
  REPORT_TYPE_OPTIONS,
  defaultReportTitle,
  type ReportType,
} from "@/lib/reports/catalog";
import { REPORT_SUMMARY_MAX_LENGTH, REPORT_TITLE_MAX_LENGTH } from "@/lib/reports/text-limits";
import { selectInitialPlanningProjectId } from "@/lib/projects/planning-context";
import { countyRunStageLabelFor } from "@/lib/models/county-onramp";
import { modelingClaimStatusLabel } from "@/lib/models/evidence-backbone";
import type { ReportSafetyIngestOption } from "@/lib/reports/safety-evidence-selection";
import type { ModelingClaimStatus } from "@/lib/models/evidence-backbone";

type ProjectOption = {
  id: string;
  workspace_id: string;
  name: string;
};

type RunOption = {
  id: string;
  workspace_id: string;
  /** The project that produced the run, or null for workspace work assigned to none. */
  project_id: string | null;
  title: string;
  created_at: string;
};

export type ModelingCountyRunOption = {
  id: string;
  workspace_id: string;
  project_id: string | null;
  runName: string;
  geographyLabel: string | null;
  stage: string | null;
  updatedAt: string | null;
  claimStatus: ModelingClaimStatus | null;
  statusReason: string | null;
  validationSummary: Record<string, unknown> | null;
  decidedAt: string | null;
};

type CreateResponse = {
  reportId: string;
};

export type ProjectReportGuidance = {
  reportCount: number;
  refreshRecommendedCount: number;
  noPacketCount: number;
  comparisonBackedCount: number;
  currentPacketCount: number;
  unassessedPacketCount: number;
  unavailablePacketCount: number;
  recommendedReportId: string | null;
  recommendedReportTitle: string | null;
};

const SELECT_CLASS =
  "flex h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35";

function formatReportCountLabel(count: number) {
  return `${count} report record${count === 1 ? "" : "s"}`;
}

function formatGuidanceCounts({
  refreshRecommendedCount,
  noPacketCount,
  comparisonBackedCount,
  currentPacketCount,
  unassessedPacketCount,
  unavailablePacketCount,
}: ProjectReportGuidance) {
  const parts: string[] = [];

  if (refreshRecommendedCount > 0) {
    parts.push(`${refreshRecommendedCount} ${refreshRecommendedCount === 1 ? "packet needs" : "packets need"} a refresh.`);
  }

  if (noPacketCount > 0) {
    parts.push(`${noPacketCount} ${noPacketCount === 1 ? "report has" : "reports have"} no packet.`);
  }

  if (comparisonBackedCount > 0) {
    parts.push(`${comparisonBackedCount} ${comparisonBackedCount === 1 ? "report includes" : "reports include"} a comparison.`);
  }

  if (unavailablePacketCount > 0) {
    parts.push(`Evidence is unavailable for ${unavailablePacketCount} ${unavailablePacketCount === 1 ? "report" : "reports"}.`);
  }
  if (unassessedPacketCount > 0) {
    parts.push(`Evidence remains unassessed for ${unassessedPacketCount} ${unassessedPacketCount === 1 ? "report" : "reports"}.`);
  }
  if (currentPacketCount > 0) {
    parts.push(`${currentPacketCount} ${currentPacketCount === 1 ? "packet is" : "packets are"} current.`);
  }

  return parts.join(" ");
}

type ProjectScoped = { workspace_id: string; project_id: string | null };

/** The project's own runs, and the workspace's runs that are assigned to no project. */
function runsFor<Run extends ProjectScoped>(project: ProjectOption | null, runs: Run[]) {
  const inWorkspace = project ? runs.filter((run) => run.workspace_id === project.workspace_id) : [];
  return {
    own: inWorkspace.filter((run) => run.project_id === project?.id),
    unassigned: inWorkspace.filter((run) => !run.project_id),
  };
}

const UNASSIGNED_LABEL = "Not assigned to a project";

/** Only the project's own run is ever chosen for it. Anything else is the planner's call. */
function pickDefaultModelingCountyRunId(
  project: ProjectOption | null,
  modelingCountyRuns: ModelingCountyRunOption[]
) {
  return runsFor(project, modelingCountyRuns).own.find((run) => run.claimStatus)?.id ?? "";
}

function formatModelingRunOptionText(option: ModelingCountyRunOption) {
  const posture = option.claimStatus
    ? modelingClaimStatusLabel(option.claimStatus)
    : "No claim decision";
  const geography = option.geographyLabel ? `, ${option.geographyLabel}` : "";
  return `${option.runName}: ${posture}${geography}`;
}

function formatValidationSummary(value: Record<string, unknown> | null) {
  if (!value) {
    return null;
  }

  const passed = typeof value.passed === "number" ? value.passed : null;
  const warned = typeof value.warned === "number" ? value.warned : null;
  const failed = typeof value.failed === "number" ? value.failed : null;
  const parts: string[] = [];

  if (passed !== null) parts.push(`${passed} pass`);
  if (warned !== null) parts.push(`${warned} warn`);
  if (failed !== null) parts.push(`${failed} fail`);

  return parts.length > 0 ? parts.join(" / ") : null;
}

type ReportFlowValues = {
  guidedSnapshotId: string | null;
  projectId: string;
  reportType: ReportType;
  title: string;
  summary: string;
  modelingCountyRunId: string;
  runIds: string[];
  /** A ready crash acquisition of the chosen project, or "" for none. */
  safetyIngestId: string;
};

export function ReportCreator({
  calendar = null,
  projects,
  runs,
  modelingCountyRuns = [],
  runListLimit,
  countyRunListLimit,
  reportGuidanceByProject = {},
  initialProjectId,
  projectsUnreadable = false,
  safetyIngestOptionsByProject = {},
}: {
  calendar?: WorkspaceCalendar | null;
  projects: ProjectOption[];
  runs: RunOption[];
  modelingCountyRuns?: ModelingCountyRunOption[];
  /** How many rows each list was read up to. A full list says older runs are left out. */
  runListLimit?: number;
  countyRunListLimit?: number;
  reportGuidanceByProject?: Record<string, ProjectReportGuidance>;
  initialProjectId?: string | null;
  /** The project list failed to load. An empty `projects` then means "unknown", not "none". */
  projectsUnreadable?: boolean;
  /** Each project's ready crash acquisitions, newest first. */
  safetyIngestOptionsByProject?: Record<string, ReportSafetyIngestOption[]>;
}) {
  const router = useRouter();
  const selectedInitialProjectId = selectInitialPlanningProjectId(projects, initialProjectId, "first");
  const initialProject = projects.find((project) => project.id === selectedInitialProjectId) ?? null;

  const initialValues = useMemo<ReportFlowValues>(
    () => ({
      projectId: initialProject?.id ?? "",
      reportType: "project_status",
      title: "",
      summary: "",
      modelingCountyRunId: pickDefaultModelingCountyRunId(initialProject, modelingCountyRuns),
      runIds: [],
      guidedSnapshotId: null,
      safetyIngestId: "",
    }),
    [initialProject, modelingCountyRuns]
  );

  function projectFor(values: ReportFlowValues) {
    return projects.find((project) => project.id === values.projectId) ?? null;
  }

  function suggestedTitleFor(values: ReportFlowValues) {
    const project = projectFor(values);
    return project ? defaultReportTitle(project.name, values.reportType) : "Select a project first";
  }

  /**
   * A run chosen for the old project is dropped, in the same workspace or
   * another, so the server is never sent one project's run as another's. Only
   * a run assigned to no project in the new project's workspace stays. The
   * county-run default is re-picked for the new project.
   */
  function chooseProject(flow: GuidedFlowController<ReportFlowValues>, nextProjectId: string) {
    const nextProject = projects.find((project) => project.id === nextProjectId) ?? null;
    const { unassigned } = runsFor(nextProject, runs);
    flow.setValues({
      projectId: nextProjectId,
      guidedSnapshotId: null,
      // An acquisition belongs to one project, so it never follows a move.
      safetyIngestId: "",
      runIds: flow.values.runIds.filter((runId) => unassigned.some((run) => run.id === runId)),
      modelingCountyRunId: pickDefaultModelingCountyRunId(nextProject, modelingCountyRuns),
    });
  }

  const flow = useGuidedFlow<ReportFlowValues>({
    id: "report-creator",
    title: "New report",
    description: "A report packet gathers what you have decided and what backs it up, in one place.",
    submitLabel: "Create report",
    initialValues,
    steps: [
      {
        id: "project",
        title: "Source project",
        fields: [
          {
            name: "projectId",
            label: "Project",
            required: true,
            requiredMessage: "Pick the project this report is about.",
          },
        ],
        render: (flowState) => {
          const selected = projectFor(flowState.values);
          const field = flowState.fieldProps("projectId");
          const descriptionId = "report-creator-selected-project";
          const guidance = flowState.values.projectId
            ? reportGuidanceByProject[flowState.values.projectId] ?? null
            : null;

          return (
            <>
              <GuidedFlowRow flow={flowState} name="projectId" label="Project">
                <select
                  {...field}
                  aria-describedby={
                    [field["aria-describedby"], selected && descriptionId].filter(Boolean).join(" ") || undefined
                  }
                  className={SELECT_CLASS}
                  value={flowState.values.projectId}
                  onChange={(event) => chooseProject(flowState, event.target.value)}
                >
                  {projects.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.name}
                    </option>
                  ))}
                </select>
                {selected ? (
                  <p id={descriptionId} className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                    This report and its history stay with <strong>{selected.name}</strong>.
                  </p>
                ) : null}
              </GuidedFlowRow>

              {guidance ? (
                <div
                  className={`rounded-[0.5rem] border px-4 py-3 text-sm ${
                    guidance.refreshRecommendedCount > 0 || guidance.noPacketCount > 0 ||
                    guidance.unavailablePacketCount > 0 || guidance.unassessedPacketCount > 0
                      ? "border-amber-300/70 bg-amber-50 text-amber-950 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100"
                      : guidance.comparisonBackedCount > 0
                        ? "border-sky-300/70 bg-sky-50 text-sky-950 dark:border-sky-900 dark:bg-sky-950/30 dark:text-sky-100"
                        : "border-border/70 bg-muted/35 text-foreground"
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <AlertTriangle className="mt-0.5 h-4.5 w-4.5 shrink-0" />
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="font-semibold">
                        This project already has {formatReportCountLabel(guidance.reportCount)}.
                      </p>
                      <p className="text-xs leading-relaxed text-current/80 [overflow-wrap:anywhere]">
                        {formatGuidanceCounts(guidance)}
                        {guidance.recommendedReportTitle
                          ? ` Review ${guidance.recommendedReportTitle} before creating another packet unless you need a separate report record.`
                          : " Review the latest report before creating another packet unless you need a separate record."}
                      </p>
                      {guidance.recommendedReportId ? (
                        <Link
                          href={`/reports/${guidance.recommendedReportId}`}
                          className="inline-flex items-center gap-1 rounded-full border border-current/20 bg-background/70 px-3 py-1 text-label font-medium text-current transition-colors hover:border-current/35"
                        >
                          Open existing report
                        </Link>
                      ) : null}
                    </div>
                  </div>
                </div>
              ) : null}
            </>
          );
        },
      },
      {
        id: "about",
        title: "Report type and title",
        hint: "The type decides which sections the packet starts with. You can leave the name to us.",
        fields: [
          { name: "reportType", label: "Report type", required: true },
          { name: "title", label: "Title", maxLength: REPORT_TITLE_MAX_LENGTH },
          { name: "summary", label: "Summary", maxLength: REPORT_SUMMARY_MAX_LENGTH },
        ],
        render: (flowState) => {
          const suggested = suggestedTitleFor(flowState.values);
          return (
            <>
              <GuidedFlowRow
                flow={flowState}
                name="reportType"
                label="Report type"
                hint="Pick the closest one. You can add or remove sections later."
              >
                <select {...flowState.text("reportType")} className={SELECT_CLASS}>
                  {REPORT_TYPE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </GuidedFlowRow>

              <GuidedFlowRow
                flow={flowState}
                name="title"
                label="Title (optional)"
                hint={`Leave it blank and the report is called “${suggested}”.`}
              >
                <Input {...flowState.text("title")} placeholder={suggested} />
              </GuidedFlowRow>

              <GuidedFlowRow
                flow={flowState}
                name="summary"
                label="Summary (optional)"
                hint="One or two sentences for whoever opens this next: what it covers, what to look at."
              >
                <Textarea {...flowState.text("summary")} rows={3} />
              </GuidedFlowRow>
            </>
          );
        },
      },
      {
        id: "evidence",
        title: "Analysis citations",
        hint: "Optional. You can attach analysis later, and a report with nothing attached simply makes no modeling claims.",
        fields: [
          { name: "modelingCountyRunId", label: "Modeling evidence" },
          { name: "runIds", label: "Linked analysis runs" },
          // `safetyIngestId` and `guidedSnapshotId` are not declared: each
          // control renders only when it can be used, and neither is required.
        ],
        render: (flowState) => {
          const project = projectFor(flowState.values);
          const projectRuns = runsFor(project, runs);
          const countyRuns = runsFor(project, modelingCountyRuns);
          const availableModelingCountyRuns = [...countyRuns.own, ...countyRuns.unassigned];
          const selectedModelingCountyRun =
            availableModelingCountyRuns.find(
              (run) => run.id === flowState.values.modelingCountyRunId
            ) ?? null;
          // A full read may have left this project's older runs out.
          const runListFull = runListLimit !== undefined && runs.length >= runListLimit;
          const countyRunListFull =
            countyRunListLimit !== undefined && modelingCountyRuns.length >= countyRunListLimit;
          const selectedValidationSummary = formatValidationSummary(
            selectedModelingCountyRun?.validationSummary ?? null
          );

          function toggleRun(runId: string) {
            flowState.setValue(
              "runIds",
              flowState.values.runIds.includes(runId)
                ? flowState.values.runIds.filter((id) => id !== runId)
                : [...flowState.values.runIds, runId]
            );
          }

          function runRow(run: RunOption) {
            const isSelected = flowState.values.runIds.includes(run.id);
            return (
              <label
                key={run.id}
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
                  onChange={() => toggleRun(run.id)}
                />
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-foreground">
                    {run.title}
                  </span>
                  <span className="block text-label text-muted-foreground">
                    {formatWorkspaceRecordTime(run.created_at, calendar)}
                  </span>
                </span>
              </label>
            );
          }

          const safetyOptions = project ? safetyIngestOptionsByProject[project.id] ?? [] : [];

          return (
            <>
              {/* SAFETY EVIDENCE (KI-2026-08-31-015). Only acquisitions made
                  for this project are offered, the same ones the report's own
                  evidence control lists. */}
              {project ? (
                <div className="space-y-2" data-testid="report-creator-safety-evidence">
                  {safetyOptions.length > 0 ? (
                    <>
                      <label
                        htmlFor={flowState.fieldProps("safetyIngestId").id}
                        className="text-compact font-semibold"
                      >
                        Crash evidence
                      </label>
                      <select {...flowState.text("safetyIngestId")} className={SELECT_CLASS}>
                        <option value="">Do not include crash evidence</option>
                        {safetyOptions.map((option) => (
                          <option key={option.id} value={option.id}>
                            {option.sourceLabel} · {option.crashCount.toLocaleString("en-US")} reported ·{" "}
                            {formatWorkspaceRecordTime(option.createdAt, calendar)}
                          </option>
                        ))}
                      </select>
                    </>
                  ) : (
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      No crash data is attached to this project.{" "}
                      <Link
                        href={`/safety?projectId=${encodeURIComponent(project.id)}`}
                        className="underline underline-offset-2"
                      >
                        Retrieve it in Safety
                      </Link>
                    </p>
                  )}
                </div>
              ) : null}
              {project && flowState.values.reportType === "analysis_summary" ? (
                <GuidedComparisonPicker
                  fieldProps={flowState.fieldProps("guidedSnapshotId")}
                  projectId={project.id}
                  value={flowState.values.guidedSnapshotId}
                  onChange={(snapshotId) => flowState.setValue("guidedSnapshotId", snapshotId)} />
              ) : null}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <label
                    htmlFor={flowState.fieldProps("modelingCountyRunId").id}
                    className="text-compact font-semibold"
                  >
                    Modeling evidence
                  </label>
                  {selectedModelingCountyRun?.claimStatus ? (
                    <span className="inline-flex items-center gap-1 text-label font-semibold text-muted-foreground">
                      <ShieldCheck className="h-3.5 w-3.5" />
                      {modelingClaimStatusLabel(selectedModelingCountyRun.claimStatus)}
                    </span>
                  ) : (
                    <span className="text-label font-semibold text-muted-foreground">
                      Optional
                    </span>
                  )}
                </div>
                <select {...flowState.text("modelingCountyRunId")} className={SELECT_CLASS}>
                  <option value="">Do not attach modeling evidence</option>
                  {(
                    [
                      ["This project", countyRuns.own],
                      [UNASSIGNED_LABEL, countyRuns.unassigned],
                    ] as const
                  ).map(([groupLabel, group]) =>
                    group.length > 0 ? (
                      <optgroup key={groupLabel} label={groupLabel}>
                        {group.map((run) => (
                          <option key={run.id} value={run.id}>
                            {formatModelingRunOptionText(run)}
                          </option>
                        ))}
                      </optgroup>
                    ) : null
                  )}
                </select>
                {selectedModelingCountyRun ? (
                  <div className="rounded-[0.5rem] border border-border/70 bg-muted/25 px-4 py-3 text-sm">
                    <p className="font-medium text-foreground">
                      {selectedModelingCountyRun.geographyLabel ?? "County run"} ·{" "}
                      {countyRunStageLabelFor(selectedModelingCountyRun.stage) ?? "Stage not recorded"}
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      {selectedModelingCountyRun.statusReason ??
                        "No structured assignment claim decision is recorded for this run yet."}
                      {selectedValidationSummary ? ` Validation: ${selectedValidationSummary}.` : ""}
                    </p>
                  </div>
                ) : (
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {availableModelingCountyRuns.length > 0
                      ? "Choose the county-run evidence this packet should cite, or leave it unattached when the report should not make assignment-model claims."
                      : "No county-run modeling evidence is available for this project yet."}
                  </p>
                )}
                {countyRunListFull ? (
                  <p className="text-xs text-muted-foreground">
                    Only the workspace&apos;s newest {countyRunListLimit} county runs are offered.
                  </p>
                ) : null}
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-compact font-semibold">Linked analysis runs</p>
                  <span className="text-label font-semibold text-muted-foreground">
                    {flowState.values.runIds.length} selected
                  </span>
                </div>
                <div
                  {...flowState.fieldProps("runIds")}
                  tabIndex={-1}
                  className="max-h-56 space-y-1.5 overflow-y-auto rounded-xl border border-border/70 bg-background/70 p-2.5 outline-none"
                >
                  {projectRuns.own.length === 0 ? (
                    <p className="px-2 py-3 text-center text-sm text-muted-foreground">
                      {runListFull
                        ? `This project has none of the workspace's newest ${runListLimit} runs.`
                        : "This project has no analysis runs."}
                    </p>
                  ) : (
                    projectRuns.own.map(runRow)
                  )}
                  {projectRuns.unassigned.length > 0 ? (
                    <div role="group" aria-labelledby="report-creator-unassigned-runs" className="space-y-1.5">
                      <p
                        id="report-creator-unassigned-runs"
                        className="px-2 pt-2 text-label font-semibold text-muted-foreground"
                      >
                        {UNASSIGNED_LABEL}
                      </p>
                      {projectRuns.unassigned.map(runRow)}
                    </div>
                  ) : null}
                </div>
                {runListFull && projectRuns.own.length > 0 ? (
                  <p className="text-xs text-muted-foreground">
                    Only the workspace&apos;s newest {runListLimit} runs are offered.
                  </p>
                ) : null}
              </div>
            </>
          );
        },
      },
    ],
    onSubmit: async (values) => {
      const project = projects.find((entry) => entry.id === values.projectId) ?? null;
      // Only an acquisition offered for this project is sent; the route
      // checks the project again and saves it with the new report.
      const safetyIngestId = (safetyIngestOptionsByProject[values.projectId] ?? []).some(
        (option) => option.id === values.safetyIngestId
      )
        ? values.safetyIngestId
        : "";
      const response = await fetch("/api/reports", {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({
          projectId: values.projectId,
          // A blank title sends the suggested one, never an empty string the
          // API would refuse — this is the promise the hint above makes.
          title:
            values.title.trim() ||
            (project ? defaultReportTitle(project.name, values.reportType) : values.title),
          summary: values.summary,
          reportType: values.reportType,
          ...(values.reportType === "analysis_summary" && values.guidedSnapshotId
            ? { guidedComparisonSelectionV1: { snapshotId: values.guidedSnapshotId } } : {}),
          runIds: values.runIds,
          ...(values.modelingCountyRunId
            ? { modelingCountyRunId: values.modelingCountyRunId }
            : {}),
          ...(safetyIngestId ? { safetyIngestSelections: [{ ingestId: safetyIngestId }] } : {}),
        }),
      });

      const payload = (await response.json()) as CreateResponse & { error?: string };

      if (!response.ok) {
        throw new Error(payload.error || "Failed to create report");
      }

      // After the await, so the sheet closes before the page moves under it.
      router.refresh();
      router.push(withPlanningContext(`/reports/${payload.reportId}`, values.projectId));
    },
  });

  // Only the trigger and the flow. The reports page mounts this in its page
  // header, so "New report" opens the questions directly. A report needs a
  // project, so when there is none to offer the reason stands where the button
  // would.
  if (projectsUnreadable && projects.length === 0) {
    return (
      <div className="max-w-sm text-sm leading-6" role="status">
        <p className="font-semibold text-foreground">Projects could not be read</p>
        <p className="text-muted-foreground">
          This workspace&apos;s project list could not be loaded, so a report cannot be started here. That is a failed
          read, not a workspace without projects.
        </p>
      </div>
    );
  }

  if (projects.length === 0) {
    return (
      <div className="max-w-sm text-sm leading-6" role="status">
        <p className="font-semibold text-foreground">No projects available</p>
        <p className="text-muted-foreground">
          Create a project before opening a report packet. Reports stay tied to project records and workspace audit
          history.
        </p>
      </div>
    );
  }

  return (
    <>
      <button type="button" className="module-intro-action" onClick={flow.open} data-testid="report-creator-open">
        <FilePlus2 className="h-4 w-4" aria-hidden="true" />
        New report
      </button>

      <GuidedFlow flow={flow} />
    </>
  );
}
