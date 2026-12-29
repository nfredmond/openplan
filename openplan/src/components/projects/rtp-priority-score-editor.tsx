"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronDown, ChevronRight, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { changedFields } from "@/lib/api/changed-fields";
import {
  RTP_PRIORITY_CRITERIA,
  RTP_PRIORITY_LEVELS,
  RTP_PRIORITY_LEVEL_LABEL,
  RTP_PRIORITY_RATING_SCALE,
} from "@/lib/rtp/priority-criteria";
import type { ResolvedRtpPriorityCriterion } from "@/lib/rtp/priority-frameworks";
import {
  buildRtpPriorityRationale,
  parsePriorityScores,
  priorityTierLabel,
  priorityTierTone,
  type RtpPriorityScores,
} from "@/lib/rtp/priority-scoring";
import {
  formatRtpEvidenceRunDisclosureLine,
  formatRtpModelingEvidenceLine,
  rtpEvidenceRunWarnings,
  type RtpEvidenceRunDisclosure,
  type RtpModelingEvidence,
} from "@/lib/rtp/modeling-evidence";
import {
  formatRtpSafetyEvidenceLine,
  RTP_SAFETY_EVIDENCE_INFORMS_ONLY,
  RTP_SAFETY_NO_ACQUISITION_LINE,
  type RtpSafetyEvidence,
} from "@/lib/rtp/safety-evidence";
import type { ModelingClaimStatus } from "@/lib/models/evidence-backbone";
import { describeRequestFailure } from "@/lib/http/request-failure";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";

/** A rating for every criterion, 0 where there is none, so clearing one is a change that can be sent. */
function everyRating(scores: RtpPriorityScores): RtpPriorityScores {
  const rated = parsePriorityScores(scores);
  return Object.fromEntries(RTP_PRIORITY_CRITERIA.map(({ key }) => [key, rated[key] ?? 0]));
}

/**
 * Per-RTP-link priority scoring: rate each criterion 0–3, see the live composite
 * score, tier, per-level rollup, and generated "why" narrative, then save. This is
 * the planner-facing surface of the RTP "why" engine.
 */
export function RtpPriorityScoreEditor({
  projectId,
  linkId,
  initialScores,
  availableRuns,
  initialEvidenceRunId,
  modelingEvidence,
  evidenceRunDisclosure,
  safetyEvidence,
  safetyNotice,
  criteria,
  canWrite,
}: {
  projectId: string;
  linkId: string;
  initialScores: RtpPriorityScores;
  availableRuns: Array<{
    id: string;
    title: string;
    engineKey: string;
    status: string | null;
    claimStatus: ModelingClaimStatus | null;
    claimReadFailed: boolean;
  }>;
  initialEvidenceRunId: string | null;
  modelingEvidence: RtpModelingEvidence | null;
  /** Engine + status + claim tier of the currently linked run. Disclosure only — a warning never blocks or unlinks a citation. */
  evidenceRunDisclosure: RtpEvidenceRunDisclosure | null;
  /**
   * Observed collisions from the project's newest ready crash acquisition, or
   * null when none is linked. Rendered beside the safety criterion; it informs
   * the rating and never sets it (`src/lib/rtp/safety-evidence.ts`).
   *
   * Per PROJECT, not per RTP link: a project's crash record does not change
   * because it appears in a second plan cycle.
   */
  safetyEvidence: RtpSafetyEvidence | null;
  safetyNotice?: string | null;
  /**
   * The criteria with the policy bases this workspace's jurisdiction may cite.
   * Passed in rather than imported: importing the taxonomy directly is what let
   * this editor show California statutes to every agency in the country.
   */
  criteria: readonly ResolvedRtpPriorityCriterion[];
  /** Whether this member has plans.write. Saved scores and evidence remain readable. */
  canWrite: boolean;
}) {
  const router = useRouter();
  const [scores, setScores] = useState<RtpPriorityScores>(initialScores ?? {});
  // The ratings this page opened with or last saved. A save names only the ones changed.
  const [savedScores, setSavedScores] = useState<RtpPriorityScores>(initialScores ?? {});
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [evidenceRunId, setEvidenceRunId] = useState(initialEvidenceRunId ?? "");
  const [savingEvidence, setSavingEvidence] = useState(false);

  async function saveEvidenceRun(runId: string | null) {
    if (!canWrite) return;
    setSavingEvidence(true);
    setError(null);
    try {
      const response = await fetch(`/api/projects/${projectId}/rtp-links`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ linkId, evidenceModelRunId: runId }),
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "Failed to link the model run");
      router.refresh();
    } catch (runError) {
      setError(describeRequestFailure(runError, "link the model run"));
      // Revert the select to the server-saved citation. Without this, a
      // failed PATCH left the select naming the never-saved run while the
      // prop-driven "Cited run" disclosure and warnings underneath still
      // described the saved one — two different runs on one control
      // (2026-08-03 review, CONFIRMED).
      setEvidenceRunId(initialEvidenceRunId ?? "");
    } finally {
      setSavingEvidence(false);
    }
  }

  const visibleScores = canWrite ? scores : initialScores;
  const rationale = useMemo(() => buildRtpPriorityRationale(visibleScores, criteria), [visibleScores, criteria]);
  const partial = rationale.summary.scoredCriteria > 0 && rationale.summary.scoredCriteria < RTP_PRIORITY_CRITERIA.length;
  const changedScores = changedFields(everyRating(savedScores), everyRating(scores));
  const dirty = Object.keys(changedScores).length > 0;
  useLeaveWarning(dirty);

  function setRating(key: string, value: number) {
    if (!canWrite) return;
    setScores((prev) => {
      const next = { ...prev };
      if (value <= 0) delete next[key];
      else next[key] = value;
      return next;
    });
  }

  async function save() {
    if (!canWrite) return;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch(`/api/projects/${projectId}/rtp-links`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ linkId, priorityScores: changedScores }),
      });
      const payload = (await response.json()) as { error?: string; link?: { priority_scores?: unknown } };
      if (!response.ok) throw new Error(payload.error || "Failed to save priority scores");
      // What is stored now, a colleague's ratings included.
      const stored = payload.link ? parsePriorityScores(payload.link.priority_scores) : scores;
      setSavedScores(stored);
      setScores(stored);
      router.refresh();
    } catch (saveError) {
      setError(describeRequestFailure(saveError, "save the priority scores"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="rounded-md border border-border/70 bg-background/60 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          className="inline-flex items-center gap-1.5 text-left text-xs font-semibold text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          Priority scoring and evidence
        </button>
        <StatusBadge tone={partial ? "neutral" : priorityTierTone(rationale.summary.tier)}>
          {rationale.summary.scoredCriteria > 0 ? `${rationale.summary.composite}/100 · ` : null}
          {partial ? "Partial score" : priorityTierLabel(rationale.summary.tier)}
        </StatusBadge>
      </div>

      <p className="mt-2 text-xs text-muted-foreground">{rationale.narrative}</p>

      {open ? (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {RTP_PRIORITY_LEVELS.map((level) => (
              <span
                key={level}
                className="inline-flex items-center gap-1 rounded border border-border/60 bg-muted/30 px-2 py-0.5 text-label text-muted-foreground"
              >
                {RTP_PRIORITY_LEVEL_LABEL[level]}
                <strong className="text-foreground">
                  {rationale.drivers.some((driver) => driver.level === level)
                    ? `${rationale.summary.byLevel[level]}/100`
                    : "Unrated"}
                </strong>
              </span>
            ))}
          </div>

          <div className="rounded-md border border-border/60 bg-muted/20 p-2.5">
            {canWrite ? (
              <>
                <label
                  htmlFor={`evidence-run-${linkId}`}
                  className="text-label font-semibold text-muted-foreground"
                >
                  Representative model run (VMT/GHG evidence)
                </label>
                <select
                  data-nothing-to-save
                  id={`evidence-run-${linkId}`}
                  value={evidenceRunId}
                  onChange={(event) => {
                    if (!canWrite) return;
                    const next = event.target.value;
                    setEvidenceRunId(next);
                    void saveEvidenceRun(next || null);
                  }}
                  disabled={savingEvidence}
                  className="mt-1 h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <option value="">No run linked: VMT/GHG scored by planner judgment</option>
                  {evidenceRunId && !availableRuns.some((run) => run.id === evidenceRunId) && evidenceRunDisclosure ? (
                    // The cited run is not in the picker window (older, or no longer
                    // succeeded). Without this option the select would silently show
                    // "No run linked" while a citation exists. Disclosure, not a block.
                    <option value={evidenceRunId}>
                      {modelingEvidence?.runTitle ?? "Currently cited run"}: {formatRtpEvidenceRunDisclosureLine(evidenceRunDisclosure)}
                    </option>
                  ) : null}
                  {availableRuns.map((run) => (
                    <option key={run.id} value={run.id}>
                      {run.title}:{" "}
                      {formatRtpEvidenceRunDisclosureLine({
                        engineKey: run.engineKey || null,
                        status: run.status,
                        claimStatus: run.claimStatus,
                        claimReadFailed: run.claimReadFailed,
                        runReadFailed: false,
                      })}
                    </option>
                  ))}
                </select>
              </>
            ) : (
              <p className="text-label font-semibold text-muted-foreground">
                Representative model run (VMT/GHG evidence) · {initialEvidenceRunId
                  ? modelingEvidence?.runTitle ?? availableRuns.find((run) => run.id === initialEvidenceRunId)?.title ?? "Cited run title unavailable"
                  : "No run cited"}
              </p>
            )}
            {modelingEvidence ? (
              <p className="mt-1.5 text-xs text-muted-foreground">
                <span className="font-medium text-foreground">{modelingEvidence.runTitle ?? "Linked run"}:</span>{" "}
                {formatRtpModelingEvidenceLine(modelingEvidence)}
              </p>
            ) : (
              <p className="mt-1.5 text-label text-muted-foreground">
                A cited run shows its screening-grade VMT/GHG here. It informs the score. The planner assigns the rating.
              </p>
            )}
            {evidenceRunDisclosure ? (
              <p className="mt-1 text-xs text-muted-foreground">
                <span className="font-medium text-foreground">Cited run</span>:{" "}
                {formatRtpEvidenceRunDisclosureLine(evidenceRunDisclosure)}
              </p>
            ) : null}
            {evidenceRunDisclosure
              ? rtpEvidenceRunWarnings(evidenceRunDisclosure).map((warning) => (
                  <p
                    key={warning}
                    className="mt-1 rounded border border-amber-300/60 bg-amber-50/60 px-2 py-1 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200"
                  >
                    {warning} {canWrite ? "You can keep this citation. The warning is disclosure, not a block." : null}
                  </p>
                ))
              : null}
          </div>

          <ul className="space-y-2">
            {criteria.map((criterion) => (
              <li
                key={criterion.key}
                className="grid gap-1.5 border-t border-border/50 pt-2 sm:grid-cols-[minmax(0,1fr)_11rem] sm:items-center"
              >
                <div className="min-w-0">
                  <p className="text-xs font-medium text-foreground">
                    {criterion.label}
                    <span className="ml-1.5 font-normal text-muted-foreground">· {RTP_PRIORITY_LEVEL_LABEL[criterion.level]}</span>
                  </p>
                  <p className="text-label text-muted-foreground">
                    {criterion.description}
                    {criterion.policyBasis ? <span className="italic"> ({criterion.policyBasis})</span> : null}
                  </p>
                  {/*
                    `criterion.evidence` decides what appears here. Until this
                    block existed the field was declared on every criterion and
                    read by nothing — the modeling evidence was rendered above by
                    a hard-coded block, so adding an evidence kind changed no
                    screen. Driving the render off the marker is what makes the
                    safety seam live and the next one cheap.
                  */}
                  {criterion.evidence === "safety_crashes" ? (
                    <div className="mt-1.5 rounded border border-border/60 bg-muted/20 px-2 py-1.5">
                      {safetyNotice && safetyEvidence ? <p className="mb-1 text-label text-foreground">{safetyNotice}</p> : null}
                      {safetyEvidence ? (
                        <>
                          <p className="text-label text-foreground">
                            {formatRtpSafetyEvidenceLine(safetyEvidence)}
                          </p>
                          <p className="mt-1 text-label text-muted-foreground">
                            {safetyEvidence.citationText}
                          </p>
                          {safetyEvidence.warnings.map((warning) => (
                            <p key={warning} className="mt-1 text-label text-muted-foreground">
                              {warning}
                            </p>
                          ))}
                        </>
                      ) : (
                        <p className="text-label text-muted-foreground">
                          {safetyNotice ?? RTP_SAFETY_NO_ACQUISITION_LINE}{" "}
                          <Link href={`/safety?projectId=${encodeURIComponent(projectId)}`} className="underline underline-offset-2">
                            Open Safety
                          </Link> with this project’s workspace selected.
                        </p>
                      )}
                      <p className="mt-1 text-label italic text-muted-foreground">
                        {RTP_SAFETY_EVIDENCE_INFORMS_ONLY}
                      </p>
                    </div>
                  ) : null}
                </div>
                {canWrite ? (
                  <select
                    aria-label={`Rate: ${criterion.label}`}
                    value={scores[criterion.key] ?? 0}
                    onChange={(event) => setRating(criterion.key, Number(event.target.value))}
                    disabled={saving}
                    className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {RTP_PRIORITY_RATING_SCALE.map((step) => (
                      <option key={step.value} value={step.value}>
                        {step.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    {initialScores[criterion.key]
                      ? <>Saved rating · {RTP_PRIORITY_RATING_SCALE.find((step) => step.value === initialScores[criterion.key])?.label ?? "Unavailable"}</>
                      : "No saved rating"}
                  </p>
                )}
              </li>
            ))}
          </ul>

          {error ? <p role="alert" className="text-xs text-red-600 dark:text-red-300">{error}</p> : null}

          {canWrite ? (
            <Button type="button" size="sm" onClick={() => void save()} disabled={saving || !dirty}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Save priority scores
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
