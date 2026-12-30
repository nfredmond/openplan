import { compareMatchFacts, matchDescription, type MatchFacts } from "@/lib/projects/match-coverage";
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
  if (!storedFundingSnapshot.comparableFunding && !liveFundingSnapshot.comparableFunding
    && storedFundingSnapshot.recordedMatchRequirement !== undefined && liveFundingSnapshot.recordedMatchRequirement !== undefined) {
    if (match.requirementsChanged || match.contributionsChanged) {
      const options = { withContributions: match.contributionsChecked };
      const before = matchDescription(storedFundingSnapshot, options);
      const after = matchDescription(liveFundingSnapshot, options);
      fundingValueChanges.push(`Saved match. ${before} Current match. ${after}`);
    } else if (match.historyChanged) fundingValueChanges.push("Contribution history changed.");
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

  // An older packet may have saved just the later of the ledger and funding dates.
  // An unavailable ledger alone cannot prove a backwards change to that date.
  const beforeTime = match.timingChanged ? storedFundingSnapshot.latestFundingRecordAt : storedFundingSnapshot.latestSourceUpdatedAt;
  const afterTime = match.timingChanged ? liveFundingSnapshot.latestFundingRecordAt : liveFundingSnapshot.latestSourceUpdatedAt;
  const fundingTimingChanged = beforeTime !== afterTime && (match.timingChanged || match.contributionsChecked
    || (!storedFundingSnapshot.latestContributionAt && !liveFundingSnapshot.latestContributionAt)
    || (afterTime && beforeTime && Date.parse(afterTime) > Date.parse(beforeTime) && !liveFundingSnapshot.latestContributionAt));

  return {
    key: "funding-posture",
    label: "Funding posture",
    status:
      fundingCountChanges.length > 0
        ? "count changed"
        : fundingValueChanges.length > 0 || fundingLabelChanges.length > 0 || fundingTimingChanged
          ? "updated"
          : "unchanged",
    detail:
      [
        ...fundingCountChanges,
        ...fundingValueChanges,
        ...fundingLabelChanges,
        fundingTimingChanged
          ? `Funding source timing: ${formatCompactDateTime(beforeTime ?? null, calendar)} -> ${formatCompactDateTime(afterTime ?? null, calendar)}.`
          : null,
      ].filter((value): value is string => Boolean(value)).join(" ") ||
      "Funding counts, posture labels, and reimbursement state still match the latest artifact snapshot.",
  };
}
