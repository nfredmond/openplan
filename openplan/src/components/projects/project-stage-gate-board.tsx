import { ShieldCheck } from "lucide-react";

import { CitedRunLine } from "@/components/projects/cited-run-line";
import { StatusBadge } from "@/components/ui/status-badge";
import { StateBlock } from "@/components/ui/state-block";
import { StageGateDecisionRecorder, type StageGateRunOptions } from "@/components/projects/stage-gate-decision-recorder";
import type { CitedRuns } from "@/lib/stage-gates/project-runs";
import { projectReviewLabels } from "@/lib/stage-gates/template-registry";
import { formatRecordStamp } from "@/lib/time/workspace-calendar";
import type { ProjectStageGateSummary, StageGateWorkflowState } from "@/lib/stage-gates/summary";

/** Counts require a readable decision log. An unavailable count is not zero. */
function countOrUnknown(summary: ProjectStageGateSummary, value: number): string {
  return summary.decisionsRead.readable ? String(value) : "—";
}

function badgeTone(state: StageGateWorkflowState): "success" | "warning" | "neutral" {
  if (state === "pass") return "success";
  if (state === "hold") return "warning";
  return "neutral";
}

/** Keep internal gate keys out of review copy while retaining stable link targets. */
function gateAnchor(gateId: string): string {
  return `project-review-gate-${encodeURIComponent(gateId)}`;
}

export function ProjectStageGateBoard({
  stageGateSummary,
  workspaceId,
  projectId,
  canRecordDecision,
  runOptions,
  citedRuns,
  timeZone,
}: {
  stageGateSummary: ProjectStageGateSummary;
  workspaceId: string;
  projectId: string;
  /** False for the read-only viewer tier. */
  canRecordDecision: boolean;
  /** Runs loaded by the page, available as decision citations. */
  runOptions?: StageGateRunOptions;
  /** The runs recorded decisions cite, for the ones this person may open. */
  citedRuns?: CitedRuns;
  /** The workspace's time zone. Every time here is printed on its clock. */
  timeZone: string;
}) {
  const labels = projectReviewLabels(stageGateSummary);
  const decisionsUnreadable = !stageGateSummary.decisionsRead.readable;

  return (
    <article
      id="project-governance"
      tabIndex={-1}
      aria-labelledby="project-review-heading"
      className="module-section-surface min-w-0 scroll-mt-24 break-words [overflow-wrap:anywhere]"
    >
      <div className="module-section-header">
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[0.5rem] bg-cyan-500/10 text-cyan-700 dark:text-cyan-300">
            <ShieldCheck className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="module-section-heading min-w-0">
            <h2 id="project-review-heading" className="module-section-title">Project review</h2>
            <p className="module-section-description">
              {labels.templateName} · {labels.jurisdictionLabel}
            </p>
          </div>
        </div>
      </div>

      {decisionsUnreadable ? (
        <StateBlock
          tone="danger"
          compact
          className="mt-4"
          title="Gate decisions unavailable"
          description="Current decisions and holds are unknown. Reload to check the decision log. Authorized reviewers can still record a decision."
        />
      ) : null}

      <dl className="mt-4 grid grid-cols-3 gap-3 text-sm">
        <div className="min-w-0">
          <dt className="text-muted-foreground">Pass gates</dt>
          <dd className="text-lg font-semibold">{countOrUnknown(stageGateSummary, stageGateSummary.passCount)}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-muted-foreground">Hold gates</dt>
          <dd className="text-lg font-semibold">{countOrUnknown(stageGateSummary, stageGateSummary.holdCount)}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-muted-foreground">{decisionsUnreadable ? "State unknown" : "No decision recorded"}</dt>
          <dd className="text-lg font-semibold">
            {decisionsUnreadable ? stageGateSummary.unknownCount : stageGateSummary.notStartedCount}
          </dd>
        </div>
      </dl>

      <p className="mt-3 text-sm text-muted-foreground">
        {decisionsUnreadable ? (
          "Next gate unknown."
        ) : stageGateSummary.nextGate ? (
          <>
            Next gate: <a
              href={`#${gateAnchor(stageGateSummary.nextGate.gateId)}`}
              className="text-foreground underline underline-offset-2 focus-visible:outline focus-visible:outline-2"
            >
              {stageGateSummary.nextGate.sequence}. {stageGateSummary.nextGate.name}
            </a>
          </>
        ) : (
          "All gates currently pass."
        )}
      </p>

      <div className="mt-4 module-record-list">
        {stageGateSummary.gates.map((gate) => (
          <section
            key={gate.gateId}
            id={gateAnchor(gate.gateId)}
            tabIndex={-1}
            aria-labelledby={`${gateAnchor(gate.gateId)}-heading`}
            className="module-record-row min-w-0 scroll-mt-24"
          >
            <div className="module-record-main">
              <div className="flex flex-wrap items-start gap-2">
                <h3 id={`${gateAnchor(gate.gateId)}-heading`} className="module-record-title min-w-0 flex-1">
                  {gate.sequence}. {gate.name}
                </h3>
                <StatusBadge tone={badgeTone(gate.workflowState)} className="max-w-full whitespace-normal">
                  {gate.decisionLabel}
                </StatusBadge>
              </div>

              {gate.workflowState === "pass" || gate.workflowState === "hold" ? (
                <>
                  <p className="text-xs text-muted-foreground">
                    Latest decision · {gate.decidedAt ? formatRecordStamp(gate.decidedAt, timeZone) : "Date unavailable"}
                  </p>
                  <p className="module-record-summary">{gate.rationale}</p>
                  <CitedRunLine citation={gate.citedRun} runs={citedRuns} />
                </>
              ) : null}

              {gate.missingArtifacts.length > 0 ? (
                <ul aria-label={`Outstanding evidence for gate ${gate.sequence}`} className="space-y-1 text-sm text-status-warn">
                  {gate.missingArtifacts.map((artifact) => (
                    <li key={`${gate.gateId}-${artifact}`}>Missing {artifact}</li>
                  ))}
                </ul>
              ) : null}

              <details className="min-w-0 text-sm text-muted-foreground">
                <summary className="cursor-pointer py-1 font-medium text-foreground focus-visible:outline focus-visible:outline-2">
                  Gate {gate.sequence} evidence · {gate.requiredEvidenceCount} required
                </summary>
                <div className="mt-2 space-y-3">
                  <CitedRunLine citation={gate.citedRun} runs={citedRuns} />
                  <p>Template requirements. This preview does not establish that evidence has been submitted or accepted.</p>
                  <p>
                    {[
                      ...gate.lapmMappings.slice(0, 2).map((item) => `LAPM ${item}`),
                      ...gate.ceqaVmtMappings.slice(0, 2).map((item) => `CEQA/VMT ${item}`),
                      ...gate.outreachMappings.slice(0, 1).map((item) => `Outreach ${item}`),
                      ...gate.stipRtipMappings.slice(0, 1).map((item) => `Programming ${item}`),
                    ].join(" · ") || "No related requirements listed"}
                  </p>
                  {gate.operatorControlEvidenceCount > 0 ? (
                    <p>Project management and invoicing checks ({gate.operatorControlEvidenceCount})</p>
                  ) : null}
                  {gate.evidencePreview.length > 0 ? (
                    <>
                      <p>Showing {gate.evidencePreview.length} of {gate.requiredEvidenceCount} required evidence items.</p>
                      <ul className="list-disc space-y-2 pl-5">
                        {gate.evidencePreview.map((evidence) => (
                          <li key={evidence.evidence_id}>
                            <div>
                              {evidence.title}
                              {evidence.conditional_required_when ? ` (${evidence.conditional_required_when})` : ""}
                            </div>
                            {evidence.operatorControlTitle ? (
                              <div className="mt-1 space-y-1 text-xs">
                                <p>
                                  Project management and invoicing · {evidence.operatorControlTitle} · {evidence.operatorControlFieldCount} field{evidence.operatorControlFieldCount === 1 ? "" : "s"}
                                </p>
                                {evidence.operatorControlGoal ? <p>{evidence.operatorControlGoal}</p> : null}
                                {evidence.operatorControlAcceptancePreview.length > 0 ? (
                                  <ul className="list-disc space-y-1 pl-5">
                                    {evidence.operatorControlAcceptancePreview.map((criterion) => (
                                      <li key={`${evidence.evidence_id}-${criterion}`}>{criterion}</li>
                                    ))}
                                  </ul>
                                ) : null}
                              </div>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    </>
                  ) : null}
                </div>
              </details>

              {/* A failed read must not remove an authorized recording action. */}
              <StageGateDecisionRecorder
                workspaceId={workspaceId}
                projectId={projectId}
                canWrite={canRecordDecision}
                gate={{ gateId: gate.gateId, gateName: gate.name, sequence: gate.sequence }}
                evidenceIdExample={gate.evidencePreview[0]?.evidence_id ?? null}
                runOptions={runOptions}
              />
            </div>
          </section>
        ))}
      </div>

      <p className="mt-4 text-sm text-muted-foreground">
        Exact exhibit and form packets are not generated automatically.
      </p>
    </article>
  );
}
