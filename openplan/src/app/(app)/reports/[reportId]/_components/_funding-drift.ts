import { compareMatchFacts, fundingDateChange, matchDescription, matchTargetChanged, savedMatchLimitation, type MatchFacts } from "@/lib/projects/match-coverage";
import { comparableFundingChanges } from "@/lib/grants/award-currency";
import { releasedAtCloseoutAside, type ComparableFunding } from "@/lib/grants/award-handoff";
import { GAP_LEAVES_OUT } from "@/lib/projects/funding";
import type { WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { formatCompactDateTime, formatCurrency } from "./_helpers";
import type { DriftItem } from "./_types";

/** A saved packet can lack a dollar figure; say so rather than print $0. */
function formatRecordedAmount(value: number | null): string {
  return value === null ? "Not recorded" : formatCurrency(value);
}

type FundingSnapshotLike = MatchFacts & {
  awardCount: number;
  pursuedOpportunityCount: number;
  reimbursementPacketCount: number;
  committedFundingAmount: number | null;
  unfundedAfterLikelyAmount: number | null;
  gapAtMost?: boolean;
  committedReleasedAmount?: number;
  comparableFunding?: ComparableFunding;
  uninvoicedAwardAmount: number | null;
  status: string;
  label: string;
  pipelineStatus: string;
  pipelineLabel: string;
  reimbursementStatus: string;
  reimbursementLabel: string;
  latestSourceUpdatedAt: string | null;
};

/**
 * The funding-posture drift row: what moved between the funding snapshot frozen
 * into the latest packet and the project's live funding record.
 *
 * Lifted verbatim out of the page body when the page hit its `max-lines`
 * ceiling — behavior is unchanged. It is a pure comparison of two already-loaded
 * snapshots, which is exactly the shape that should not have been inline.
 *
 * `null` when either side is absent, and that absence is load-bearing: a report
 * with no stored funding snapshot has nothing to compare, and the caller must
 * not manufacture an "unchanged" verdict from it. The same reasoning is why the
 * caller withholds this row's siblings when their LIVE side could not be read —
 * a comparison whose live half is unknown is not a finding.
 */
export function buildFundingPostureDriftItem(
  storedFundingSnapshot: FundingSnapshotLike | null,
  liveFundingSnapshot: FundingSnapshotLike | null,
  calendar: WorkspaceCalendar | null
): DriftItem | null {
  if (!storedFundingSnapshot || !liveFundingSnapshot) {
    return null;
  }

  const fundingCountChanges: string[] = [];
  const fundingValueChanges: string[] = [];
  const fundingLabelChanges: string[] = [];

  if (storedFundingSnapshot.awardCount !== liveFundingSnapshot.awardCount) {
    fundingCountChanges.push(
      `Awards: ${storedFundingSnapshot.awardCount} -> ${liveFundingSnapshot.awardCount}.`
    );
  }
  if (
    storedFundingSnapshot.pursuedOpportunityCount !==
    liveFundingSnapshot.pursuedOpportunityCount
  ) {
    fundingCountChanges.push(
      `Pursued opportunities: ${storedFundingSnapshot.pursuedOpportunityCount} -> ${liveFundingSnapshot.pursuedOpportunityCount}.`
    );
  }
  if (
    storedFundingSnapshot.reimbursementPacketCount !==
    liveFundingSnapshot.reimbursementPacketCount
  ) {
    fundingCountChanges.push(
      `Reimbursement packets: ${storedFundingSnapshot.reimbursementPacketCount} -> ${liveFundingSnapshot.reimbursementPacketCount}.`
    );
  }

  const match = compareMatchFacts(storedFundingSnapshot, liveFundingSnapshot);
  const ordinary = !storedFundingSnapshot.comparableFunding && !liveFundingSnapshot.comparableFunding;
  const liveLedger = ordinary && liveFundingSnapshot.recordedMatchRequirement !== undefined;
  const comparableMatch = liveLedger && storedFundingSnapshot.recordedMatchRequirement !== undefined;
  const limitation = liveLedger && !match.contributionsChecked
    ? savedMatchLimitation(storedFundingSnapshot) ?? "Match contributions unavailable" : null;
  if (ordinary && !comparableMatch && matchTargetChanged(storedFundingSnapshot, liveFundingSnapshot.localMatchNeedAmount)) {
    const before = storedFundingSnapshot.localMatchNeedAmount === 0 ? "Not recorded or $0" : formatRecordedAmount(storedFundingSnapshot.localMatchNeedAmount);
    fundingValueChanges.push(`Project match target: ${before} -> ${formatRecordedAmount(liveFundingSnapshot.localMatchNeedAmount)}.`);
  }
  if (comparableMatch) {
    if (match.requirementsChanged || match.contributionsChanged) {
      const before = matchDescription(storedFundingSnapshot, { withContributions: match.contributionsChecked });
      const after = matchDescription(liveFundingSnapshot, { withContributions: Number.isFinite(liveFundingSnapshot.committedMatchAmount) });
      fundingValueChanges.push(`Saved match. ${before} Current match. ${after}`);
    }
    if (match.historyChanged) {
      const before = formatCompactDateTime(storedFundingSnapshot.latestContributionAt ?? null, calendar);
      const after = formatCompactDateTime(liveFundingSnapshot.latestContributionAt ?? null, calendar);
      fundingValueChanges.push(`Contribution history changed. ${before} -> ${after}.`);
    }
  }
  if (storedFundingSnapshot.comparableFunding && liveFundingSnapshot.comparableFunding) {
    fundingValueChanges.push(...comparableFundingChanges(storedFundingSnapshot.comparableFunding, liveFundingSnapshot.comparableFunding));
  }
  if (
    storedFundingSnapshot.committedFundingAmount !==
    liveFundingSnapshot.committedFundingAmount
  ) {
    fundingValueChanges.push(
      `Committed awards: ${formatRecordedAmount(storedFundingSnapshot.committedFundingAmount)} -> ${formatRecordedAmount(liveFundingSnapshot.committedFundingAmount)}${releasedAtCloseoutAside(liveFundingSnapshot)}.`
    );
  }
  if (
    storedFundingSnapshot.unfundedAfterLikelyAmount !==
    liveFundingSnapshot.unfundedAfterLikelyAmount
  ) {
    fundingValueChanges.push(
      `Uncovered after likely dollars, ${GAP_LEAVES_OUT}: ${storedFundingSnapshot.gapAtMost ? "at most " : ""}${formatRecordedAmount(storedFundingSnapshot.unfundedAfterLikelyAmount)} -> ${liveFundingSnapshot.gapAtMost ? "at most " : ""}${formatRecordedAmount(liveFundingSnapshot.unfundedAfterLikelyAmount)}.`
    );
  }
  if (
    storedFundingSnapshot.uninvoicedAwardAmount !==
    liveFundingSnapshot.uninvoicedAwardAmount
  ) {
    fundingValueChanges.push(
      `Uninvoiced awards: ${formatRecordedAmount(storedFundingSnapshot.uninvoicedAwardAmount)} -> ${formatRecordedAmount(liveFundingSnapshot.uninvoicedAwardAmount)}.`
    );
  }

  // The codes decide what changed. A reworded label is not a change to the record.
  if (storedFundingSnapshot.status !== liveFundingSnapshot.status) {
    fundingLabelChanges.push(
      `Funding posture: ${storedFundingSnapshot.label} -> ${liveFundingSnapshot.label}.`
    );
  }
  if (storedFundingSnapshot.pipelineStatus !== liveFundingSnapshot.pipelineStatus) {
    fundingLabelChanges.push(
      `Pipeline posture: ${storedFundingSnapshot.pipelineLabel} -> ${liveFundingSnapshot.pipelineLabel}.`
    );
  }
  if (
    storedFundingSnapshot.reimbursementStatus !==
    liveFundingSnapshot.reimbursementStatus
  ) {
    fundingLabelChanges.push(
      `Reimbursement posture: ${storedFundingSnapshot.reimbursementLabel} -> ${liveFundingSnapshot.reimbursementLabel}.`
    );
  }

  const timing = fundingDateChange(storedFundingSnapshot.latestFundingRecordAt, liveFundingSnapshot.latestFundingRecordAt,
    storedFundingSnapshot.latestSourceUpdatedAt, match.contributionsChecked || (!comparableMatch && !liveFundingSnapshot.latestContributionAt)
      ? liveFundingSnapshot.latestSourceUpdatedAt : undefined);

  const status = fundingCountChanges.length ? "count changed"
    : fundingValueChanges.length || fundingLabelChanges.length || timing ? "updated"
    : limitation ? "unassessed" : "unchanged";
  return {
    key: "funding-posture", status,
    label: status === "unassessed" && limitation ? limitation : "Funding posture",
    detail:
      [
        ...fundingCountChanges,
        ...fundingValueChanges,
        ...fundingLabelChanges,
        timing ? `Funding source timing: ${formatCompactDateTime(timing.before, calendar)} -> ${formatCompactDateTime(timing.after, calendar)}.` : null,
        limitation ? limitation + "." : null,
        limitation && comparableMatch && !match.requirementsChanged && Number.isFinite(liveFundingSnapshot.committedMatchAmount) ? `Current match. ${matchDescription(liveFundingSnapshot)}` : null,
      ].filter((value): value is string => Boolean(value)).join(" ") ||
      "Funding counts, posture labels, and reimbursement state still match the latest artifact snapshot.",
  };
}
