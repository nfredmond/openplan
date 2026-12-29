import { GAP_LEAVES_OUT, fundingWords, type ProjectFundingStackSummary } from "@/lib/projects/funding";
import { planAwardAmounts } from "@/lib/grants/award-currency";
import { releasedAtCloseoutAside } from "@/lib/grants/award-handoff";
import { Compass, Plane } from "lucide-react";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  aerialVerificationReadinessTone,
  describeAerialProjectPosture,
  formatAerialVerificationReadinessLabel,
  type AerialProjectPosture,
} from "@/lib/aerial/public";
import type { ProjectRtpPosture } from "@/lib/projects/rtp-posture-writeback";
import { fmtCurrency, fmtDateTime, type Tone } from "./_helpers";

type ProjectPostureUnifiedProps = {
  rtpPosture: ProjectRtpPosture | null;
  currentFunding?: ProjectFundingStackSummary;
  rtpPostureUpdatedAt: string | null;
  aerialPosture: AerialProjectPosture | null;
  aerialPostureUpdatedAt: string | null;
  /** The workspace's time zone. Every time here is printed on its clock. */
  timeZone: string;
};

function toneForReimbursementStatus(status: string): Tone {
  if (status === "paid") return "success";
  if (status === "partial") return "info";
  if (status === "outstanding") return "warning";
  if (status === "none") return "neutral";
  return "neutral";
}

function toneForFundingStackStatus(status: string): Tone {
  if (status === "fully_funded") return "success";
  if (status === "partially_funded") return "info";
  if (status === "gap") return "warning";
  if (status === "unfunded") return "danger";
  return "neutral";
}

export function ProjectPostureUnified({
  rtpPosture: saved,
  currentFunding,
  rtpPostureUpdatedAt,
  aerialPosture,
  aerialPostureUpdatedAt,
  timeZone,
}: ProjectPostureUnifiedProps) {
  // Older saved totals include money given back. Keep the record intact and show the live calculation here.
  const live = saved && currentFunding && (currentFunding.committedReleasedAmount || currentFunding.comparableFunding?.released?.length);
  const rtpPosture = live ? currentFunding : saved;
  const hasRtp = rtpPosture !== null;
  const hasAerial = aerialPosture !== null;

  if (!hasRtp && !hasAerial) {
    return null;
  }

  const rtpGap = rtpPosture?.remainingFundingGap;
  const rtpWarm = !!rtpPosture?.comparableFunding || (rtpGap !== null && rtpGap !== undefined && rtpGap > 0);
  const rtpRowClass = rtpWarm
    ? "rounded-[0.75rem] border border-amber-300/50 bg-gradient-to-br from-amber-50/90 to-amber-100/40 px-5 py-4 dark:border-amber-900/70 dark:from-amber-950/30 dark:to-amber-950/10"
    : "rounded-[0.75rem] border border-border/70 bg-background/80 px-5 py-4";

  const aerialDetail = aerialPosture ? describeAerialProjectPosture(aerialPosture) : null;

  return (
    <article className="module-section-surface">
      <div className="module-section-header">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-[color:var(--pine)]/10 text-[color:var(--pine)]">
            <Compass className="h-5 w-5" />
          </span>
          <div className="module-section-heading">
            <h2 className="module-section-title">Recorded funding and aerial evidence</h2>
            <p className="module-section-description">
              {live ? "Funding reflects current awards. Aerial evidence is shown as saved."
                : "Saved by the last closeout, invoice update or evidence package. Not recalculated when you open this page."}
            </p>
          </div>
        </div>
      </div>

      <div className="mt-5 space-y-3">
        {hasRtp && rtpPosture ? (
          <div className={rtpRowClass}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                <p className="text-label font-semibold text-muted-foreground">Funding</p>
                <StatusBadge className="max-w-full whitespace-normal" tone={toneForFundingStackStatus(rtpPosture.status)}>{fundingWords(rtpPosture.label)}</StatusBadge>
                <StatusBadge className="max-w-full whitespace-normal" tone={toneForReimbursementStatus(rtpPosture.reimbursementStatus)}>
                  {fundingWords(rtpPosture.reimbursementLabel)}
                </StatusBadge>
              </div>
              <p className="text-label text-muted-foreground">
                {live ? "Current funding" : `Last updated ${fmtDateTime(rtpPostureUpdatedAt, timeZone)}`}
              </p>
            </div>
            <p className="mt-2 text-sm font-medium leading-relaxed text-foreground">
              {rtpPosture.comparableFunding ? planAwardAmounts(rtpPosture.comparableFunding) : <>Committed {fmtCurrency(rtpPosture.committedFundingAmount)}{releasedAtCloseoutAside(rtpPosture)} ·{" "}
              {rtpPosture.fundingNeedAmount ? (
                <>
                  remaining gap{" "}
                  <span className={rtpWarm ? "text-amber-900 dark:text-amber-100" : undefined}>
                    {fmtCurrency(rtpPosture.remainingFundingGap)}
                  </span>
                  {rtpWarm ? `, ${GAP_LEAVES_OUT}` : null}
                </>
              ) : (
                "funding need not set"
              )}{" "}
              · {rtpPosture.awardCount} award{rtpPosture.awardCount === 1 ? "" : "s"} on record</>}
            </p>
            <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{fundingWords(rtpPosture.reason)}</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{fundingWords(rtpPosture.reimbursementReason)}</p>
          </div>
        ) : (
          <div className="rounded-[0.75rem] border border-dashed border-border/60 bg-background/60 px-5 py-4 text-sm text-muted-foreground">
            <p className="text-label font-semibold">Funding</p>
            <p className="mt-1">Nothing recorded yet. This fills in once you add a funding award, update an invoice, close out a task, or generate a report.</p>
          </div>
        )}

        {hasAerial && aerialPosture ? (
          <div className="rounded-[0.75rem] border border-border/70 bg-background/80 px-5 py-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                <span className="flex h-7 w-7 items-center justify-center rounded-[0.4rem] bg-sky-500/10 text-sky-700 dark:text-sky-300">
                  <Plane className="h-3.5 w-3.5" />
                </span>
                <p className="text-label font-semibold text-muted-foreground">Aerial evidence</p>
                <StatusBadge className="max-w-full whitespace-normal" tone={aerialVerificationReadinessTone(aerialPosture.verificationReadiness)}>
                  {formatAerialVerificationReadinessLabel(aerialPosture.verificationReadiness)}
                </StatusBadge>
              </div>
              <p className="text-label text-muted-foreground">
                Last updated {fmtDateTime(aerialPostureUpdatedAt, timeZone)}
              </p>
            </div>
            <p className="mt-2 text-sm font-medium leading-relaxed text-foreground">
              {aerialPosture.missionCount} mission{aerialPosture.missionCount === 1 ? "" : "s"} · {aerialPosture.activeMissionCount}{" "}
              active · {aerialPosture.completeMissionCount} complete · {aerialPosture.readyPackageCount} evidence package
              {aerialPosture.readyPackageCount === 1 ? "" : "s"} ready
            </p>
            {aerialDetail ? (
              <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{aerialDetail}</p>
            ) : null}
          </div>
        ) : (
          <div className="rounded-[0.75rem] border border-dashed border-border/60 bg-background/60 px-5 py-4 text-sm text-muted-foreground">
            <p className="text-label font-semibold">Aerial evidence</p>
            <p className="mt-1">Nothing recorded yet. This fills in once you log an aerial mission or add an evidence package.</p>
          </div>
        )}
      </div>
    </article>
  );
}
