"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import { Loader2, Route as RouteIcon, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  formatRtpCycleStatusLabel,
  formatRtpPortfolioRoleLabel,
  RTP_PORTFOLIO_ROLE_OPTIONS,
  rtpCycleStatusTone,
  rtpPortfolioRoleTone,
} from "@/lib/rtp/catalog";
import { RtpPriorityScoreEditor } from "@/components/projects/rtp-priority-score-editor";
import type { ResolvedRtpPriorityCriterion } from "@/lib/rtp/priority-frameworks";
import { RtpLinkCostEditor, type RtpLinkCostBandOption } from "@/components/projects/rtp-link-cost-editor";
import type { RtpPriorityScores } from "@/lib/rtp/priority-scoring";
import type { RtpEvidenceRunDisclosure, RtpModelingEvidence } from "@/lib/rtp/modeling-evidence";
import type { RtpSafetyEvidence } from "@/lib/rtp/safety-evidence";
import type { ModelingClaimStatus } from "@/lib/models/evidence-backbone";
import { describeRequestFailure } from "@/lib/http/request-failure";

type AvailableCycle = {
  id: string;
  title: string;
  status: string;
  geographyLabel: string | null;
  horizonStartYear: number | null;
  horizonEndYear: number | null;
};

type ExistingLink = {
  id: string;
  rtpCycleId: string;
  title: string;
  status: string;
  geographyLabel: string | null;
  horizonStartYear: number | null;
  horizonEndYear: number | null;
  portfolioRole: string;
  priorityRationale: string | null;
  priorityScores: RtpPriorityScores;
  evidenceModelRunId: string | null;
  modelingEvidence: RtpModelingEvidence | null;
  /** Engine + status + claim tier of the cited run — rendered beside the citation, never used to refuse it. */
  evidenceRunDisclosure: RtpEvidenceRunDisclosure | null;
  /** What this project costs in THIS plan. Null means unpriced, never zero. */
  estimatedCost: number | string | null;
  costBasisYear: number | null;
  horizonBandId: string | null;
  /** The periods this link's own cycle declares. */
  horizonBands: ReadonlyArray<RtpLinkCostBandOption>;
};

type AvailableRun = {
  id: string;
  title: string;
  engineKey: string;
  status: string | null;
  claimStatus: ModelingClaimStatus | null;
  claimReadFailed: boolean;
};

export function ProjectRtpLinker({
  projectId,
  availableCycles,
  existingLinks,
  availableRuns,
  safetyEvidence,
  safetyNotice,
  criteria,
  canWrite,
}: {
  projectId: string;
  availableCycles: AvailableCycle[];
  existingLinks: ExistingLink[];
  availableRuns: AvailableRun[];
  /**
   * Observed collisions from this PROJECT's newest ready crash acquisition.
   * One value for the whole component rather than one per link: a project's
   * crash record does not change because it appears in a second plan cycle.
   */
  safetyEvidence: RtpSafetyEvidence | null;
  safetyNotice?: string | null;
  /**
   * Criteria with the policy bases this workspace's jurisdiction may cite,
   * resolved on the server. Threaded rather than imported so the editor cannot
   * quietly fall back to one jurisdiction's statutes.
   */
  criteria: readonly ResolvedRtpPriorityCriterion[];
  /** Whether this member may change the plan. A viewer sees costs and no controls. */
  canWrite: boolean;
}) {
  const router = useRouter();
  const [selectedCycleId, setSelectedCycleId] = useState("");
  const [portfolioRole, setPortfolioRole] = useState<(typeof RTP_PORTFOLIO_ROLE_OPTIONS)[number]["value"]>("candidate");
  const [priorityRationale, setPriorityRationale] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useLeaveWarning(Boolean(selectedCycleId || priorityRationale.trim()));

  const linkedCycleIds = useMemo(() => new Set(existingLinks.map((link) => link.rtpCycleId)), [existingLinks]);
  const attachableCycles = availableCycles.filter((cycle) => !linkedCycleIds.has(cycle.id));

  async function handleAttach(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canWrite || !selectedCycleId) return;
    setError(null);
    setIsSubmitting(true);

    try {
      const response = await fetch(`/api/projects/${projectId}/rtp-links`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          rtpCycleId: selectedCycleId,
          portfolioRole,
          priorityRationale: priorityRationale || undefined,
        }),
      });

      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(payload.error || "Failed to link RTP cycle");
      }

      setSelectedCycleId("");
      setPortfolioRole("candidate");
      setPriorityRationale("");
      router.refresh();
    } catch (submitError) {
      setError(describeRequestFailure(submitError, "link the plan"));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleRemove(linkId: string) {
    if (!canWrite) return;
    setError(null);
    setRemovingId(linkId);

    try {
      const response = await fetch(`/api/projects/${projectId}/rtp-links`, {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ linkId }),
      });

      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(payload.error || "Failed to remove RTP link");
      }

      router.refresh();
    } catch (removeError) {
      setError(describeRequestFailure(removeError, "remove the plan link"));
    } finally {
      setRemovingId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="module-section-header">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-emerald-500/12 text-emerald-700 dark:text-emerald-300">
            <RouteIcon className="h-5 w-5" />
          </span>
          <div className="module-section-heading">
            <h2 className="module-section-title">RTP cycle assignments</h2>
            <p className="module-section-description">
              Each regional plan lists this project as constrained, illustrative or a candidate.
            </p>
          </div>
        </div>
      </div>

      <div className="space-y-4">
        {existingLinks.length === 0 ? (
          <div className="module-empty-state text-sm">
            No RTP cycles linked yet.
          </div>
        ) : (
          <div className="module-record-list">
            {existingLinks.map((link) => (
              <div key={link.id} className="module-record-row">
                <div className="module-record-head">
                  <div className="module-record-main">
                    <div className="module-record-kicker">
                      <StatusBadge tone={rtpPortfolioRoleTone(link.portfolioRole)}>{formatRtpPortfolioRoleLabel(link.portfolioRole)}</StatusBadge>
                      <StatusBadge tone={rtpCycleStatusTone(link.status)}>{formatRtpCycleStatusLabel(link.status)}</StatusBadge>
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <h3 className="module-record-title text-[1.02rem]">{link.title}</h3>
                        {canWrite ? (
                          <button
                            type="button"
                            onClick={() => handleRemove(link.id)}
                            disabled={removingId === link.id}
                            className="openplan-text-action openplan-text-action-muted"
                          >
                            {removingId === link.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                            Remove
                          </button>
                        ) : null}
                      </div>
                      <p className="module-record-summary [overflow-wrap:anywhere]">
                        {link.priorityRationale?.trim() || "No reason is given for this priority."}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="module-record-meta">
                  {link.geographyLabel ? (
                    <span className="module-record-chip"><span>Geography</span><strong>{link.geographyLabel}</strong></span>
                  ) : null}
                  {typeof link.horizonStartYear === "number" && typeof link.horizonEndYear === "number" ? (
                    <span className="module-record-chip"><span>Horizon</span><strong>{link.horizonStartYear}–{link.horizonEndYear}</strong></span>
                  ) : null}
                </div>

                <div className="mt-3">
                  <RtpPriorityScoreEditor
                    projectId={projectId}
                    linkId={link.id}
                    initialScores={link.priorityScores}
                    availableRuns={availableRuns}
                    initialEvidenceRunId={link.evidenceModelRunId}
                    modelingEvidence={link.modelingEvidence}
                    evidenceRunDisclosure={link.evidenceRunDisclosure}
                    safetyEvidence={safetyEvidence}
                    safetyNotice={safetyNotice}
                    criteria={criteria}
                    canWrite={canWrite}
                  />
                  <div id={`project-rtp-cost-${link.id}`} className="mt-3 scroll-mt-24">
                    {/* Close the cost form when plan editing access changes. */}
                    <RtpLinkCostEditor
                      key={canWrite ? "write" : "read"}
                      projectId={projectId}
                      linkId={link.id}
                      bands={link.horizonBands}
                      initialEstimatedCost={link.estimatedCost}
                      initialCostBasisYear={link.costBasisYear}
                      initialHorizonBandId={link.horizonBandId}
                      canWrite={canWrite}
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {canWrite ? (
          <form className="space-y-4 rounded-[0.5rem] border border-border/70 bg-muted/20 p-4" onSubmit={handleAttach}>
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(12rem,0.75fr)]">
              <div className="space-y-1.5">
                <label htmlFor="project-rtp-cycle" className="text-compact font-semibold">
                  RTP cycle
                </label>
                <select
                  id="project-rtp-cycle"
                  className="flex h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
                  value={selectedCycleId}
                  onChange={(event) => setSelectedCycleId(event.target.value)}
                  disabled={attachableCycles.length === 0 || isSubmitting}
                  required
                >
                  <option value="">Select an RTP cycle</option>
                  {attachableCycles.map((cycle) => (
                    <option key={cycle.id} value={cycle.id}>
                      {cycle.title}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="project-rtp-role" className="text-compact font-semibold">
                  Portfolio role
                </label>
                <select
                  id="project-rtp-role"
                  className="flex h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
                  value={portfolioRole}
                  onChange={(event) => setPortfolioRole(event.target.value as (typeof RTP_PORTFOLIO_ROLE_OPTIONS)[number]["value"])}
                  disabled={isSubmitting}
                >
                  {RTP_PORTFOLIO_ROLE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="project-rtp-rationale" className="text-compact font-semibold">
                Prioritization rationale
                <span className="ml-1.5 text-label font-normal text-muted-foreground">optional</span>
              </label>
              <Textarea
                id="project-rtp-rationale"
                rows={3}
                placeholder="Why is this project constrained, illustrative, or still a candidate in this cycle?"
                value={priorityRationale}
                onChange={(event) => setPriorityRationale(event.target.value)}
                disabled={isSubmitting}
              />
            </div>

            {error ? (
              <p role="alert" className="rounded-[0.5rem] border border-red-300/80 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
                {error}
              </p>
            ) : null}

            <Button type="submit" disabled={isSubmitting || attachableCycles.length === 0 || !selectedCycleId}>
              {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Attach RTP cycle
            </Button>

            {/*
              "None exist" and "all are already linked" both empty this list, and
              they are opposite situations for the planner reading it.

              A new workspace has no cycles at all, and the vacuous reading of an
              empty set told them "Every available RTP cycle is already linked to
              this project" — directly under "No RTP cycles linked yet". Two
              sentences contradicting each other, with the one that sounds like
              completion arriving last, and no mention of the only action that
              actually unblocks the form: creating a cycle.
            */}
            {availableCycles.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                This workspace has no RTP cycles yet, so there is nothing to attach this project to. Create one in{" "}
                <Link href="/rtp" className="font-semibold underline underline-offset-4">
                  RTP cycles
                </Link>{" "}
                first.
              </p>
            ) : attachableCycles.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                Every RTP cycle is already linked to this project.
              </p>
            ) : null}
          </form>
        ) : (
          <p className="text-xs text-muted-foreground">
            {availableCycles.length === 0 ? "This workspace has no RTP cycles yet. " : null}
            Browse{" "}
            <Link href="/rtp" className="font-semibold underline underline-offset-4">RTP cycles</Link>.
          </p>
        )}
      </div>
    </div>
  );
}
