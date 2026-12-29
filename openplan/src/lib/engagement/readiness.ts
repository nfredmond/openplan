type EngagementModerationQueue = {
  actionableCount: number;
  readyForHandoffCount: number;
};

type EngagementCountsLike = {
  totalItems: number;
  /** Uncategorized items that are not withheld; withheld items need no category. */
  uncategorizedItemsNeedingCategory: number;
  moderationQueue: EngagementModerationQueue;
  appendixReadiness?: {
    appendixReadyCount: number;
    publicApprovedCategorizedCount: number;
    nonPublicApprovedCategorizedCount: number;
    duplicateReviewCount: number;
    duplicateGroupCount: number;
    duplicateExcludedCount: number;
  };
};

type EngagementHandoffReadinessInput = {
  campaignStatus: string;
  projectLinked: boolean;
  categoryCount: number;
  counts: EngagementCountsLike;
};

export type EngagementHandoffReadinessCheck = {
  id:
    | "project"
    | "categories"
    | "categorization"
    | "review_queue"
    | "duplicate_review"
    | "approved_items"
    | "source_posture"
    | "report_appendix"
    | "campaign_status";
  label: string;
  passed: boolean;
  detail: string;
};

export type EngagementHandoffReadiness = {
  label: "Ready for handoff" | "Nearly ready" | "Needs attention";
  tone: "success" | "warning" | "neutral";
  completeCount: number;
  totalChecks: number;
  checks: EngagementHandoffReadinessCheck[];
  nextAction: string;
};

type EngagementPublicReviewCopyGuardInput = {
  campaignStatus: string;
  allowPublicSubmissions: boolean;
  shareToken: string | null;
  submissionsClosedAt: string | null;
  appendixReadyCount: number;
  actionableCount: number;
};

export type EngagementPublicReviewCopyGuard = {
  label: "Staff use only" | "Draft" | "Final staff review";
  tone: "info" | "warning" | "neutral";
  summary: string;
  guardrails: string[];
  nextCopyAction: string;
};

export function getEngagementPublicReviewCopyGuard(
  input: EngagementPublicReviewCopyGuardInput
): EngagementPublicReviewCopyGuard {
  const publicPortalOpen = Boolean(input.shareToken && input.allowPublicSubmissions && !input.submissionsClosedAt);
  const closed = input.campaignStatus === "closed" || Boolean(input.submissionsClosedAt);
  const hasAppendixCandidates = input.appendixReadyCount > 0;

  const guardrails = [
    "This is a review aid for staff. It does not certify an official record.",
    "Do not say or imply that OpenPlan handles public records, legal notice or noticing requirements.",
    "Keep public comments, staff notes, meeting and email items, and possible duplicates separate.",
    "A planner or authorized agency reviewer must approve anything before it is published.",
  ];

  if (publicPortalOpen) {
    return {
      label: "Draft",
      tone: "warning",
      summary:
        "Public submissions are still open. Treat any appendix, comment table or report section as a working draft for staff review.",
      guardrails,
      nextCopyAction:
        input.actionableCount > 0
          ? `Review ${input.actionableCount} pending or flagged item${input.actionableCount === 1 ? "" : "s"} before sharing anything outside the agency.`
          : "Mark anything you share as a draft until submissions close and a planner approves it.",
    };
  }

  if (closed && hasAppendixCandidates) {
    return {
      label: "Final staff review",
      tone: "info",
      summary:
        "Submissions are closed and some comments can go in an appendix. Staff still decide what to publish, what goes in the record and what notice is required.",
      guardrails,
      nextCopyAction:
        "Check the appendix comments, possible duplicates and comment sources before sharing anything with a board or the public.",
    };
  }

  return {
    label: "Staff use only",
    tone: "neutral",
    summary:
      "Keep reports on this campaign inside the agency until staff approve them for the public.",
    guardrails,
    nextCopyAction: hasAppendixCandidates
      ? "Close the campaign and check the approved comments before sharing them for public review."
      : "Approve and categorize public comments before drafting an appendix or comment table.",
  };
}

export function getEngagementHandoffReadiness(
  input: EngagementHandoffReadinessInput
): EngagementHandoffReadiness {
  const { campaignStatus, projectLinked, categoryCount, counts } = input;
  const appendixReadiness =
    counts.appendixReadiness ??
    {
      appendixReadyCount: counts.moderationQueue.readyForHandoffCount,
      publicApprovedCategorizedCount: counts.moderationQueue.readyForHandoffCount,
      nonPublicApprovedCategorizedCount: 0,
      duplicateReviewCount: 0,
      duplicateGroupCount: 0,
      duplicateExcludedCount: 0,
    };

  const checks: EngagementHandoffReadinessCheck[] = [
    {
      id: "project",
      label: "Linked project",
      passed: projectLinked,
      detail: projectLinked
        ? "This campaign is linked to a project."
        : "Link the project this campaign supports.",
    },
    {
      id: "categories",
      label: "Categories defined",
      passed: categoryCount > 0,
      detail:
        categoryCount > 0
          ? `${categoryCount} categor${categoryCount === 1 ? "y" : "ies"} to sort items into.`
          : "Add at least one category to sort items into.",
    },
    {
      id: "categorization",
      label: "Items categorized",
      passed: counts.totalItems === 0 || counts.uncategorizedItemsNeedingCategory === 0,
      detail:
        counts.totalItems === 0
          ? "Nothing has been submitted yet."
          : counts.uncategorizedItemsNeedingCategory === 0
            ? "Every item a report can include has a category. Withheld items need none."
            : `${counts.uncategorizedItemsNeedingCategory} item${counts.uncategorizedItemsNeedingCategory === 1 ? " still needs" : "s still need"} a category.`,
    },
    {
      id: "review_queue",
      label: "Items reviewed",
      passed: counts.moderationQueue.actionableCount === 0,
      detail:
        counts.moderationQueue.actionableCount === 0
          ? "No pending or flagged items are left."
          : `${counts.moderationQueue.actionableCount} pending or flagged item${counts.moderationQueue.actionableCount === 1 ? " still needs" : "s still need"} staff review.`,
    },
    {
      id: "duplicate_review",
      label: "Identical comments reviewed",
      passed: appendixReadiness.duplicateReviewCount === 0,
      detail:
        appendixReadiness.duplicateReviewCount === 0
          // This check matches the exact title and text. The Responses tab also groups similar wording.
          ? "No comments with the same title and text are waiting for review. Look under Responses for similar wording."
          : `${appendixReadiness.duplicateReviewCount} comment${appendixReadiness.duplicateReviewCount === 1 ? " has" : "s have"} the same title and text as another. Review them under Responses.`,
    },
    {
      id: "approved_items",
      label: "Approved items with a category",
      passed: counts.moderationQueue.readyForHandoffCount > 0,
      detail:
        counts.moderationQueue.readyForHandoffCount > 0
          ? `${counts.moderationQueue.readyForHandoffCount} approved item${counts.moderationQueue.readyForHandoffCount === 1 ? "" : "s"} with a category can go in a report.`
          : "Approve and categorize at least one item.",
    },
    {
      id: "source_posture",
      label: "Public comments and staff notes kept separate",
      passed:
        counts.moderationQueue.readyForHandoffCount > 0 &&
        appendixReadiness.publicApprovedCategorizedCount + appendixReadiness.nonPublicApprovedCategorizedCount ===
          counts.moderationQueue.readyForHandoffCount,
      detail:
        counts.moderationQueue.readyForHandoffCount > 0
          ? `${appendixReadiness.publicApprovedCategorizedCount} public comment${appendixReadiness.publicApprovedCategorizedCount === 1 ? "" : "s"} and ${appendixReadiness.nonPublicApprovedCategorizedCount} staff, meeting or email item${appendixReadiness.nonPublicApprovedCategorizedCount === 1 ? "" : "s"}, counted separately.`
          : "Approve items with a category to count public comments and staff notes separately.",
    },
    {
      id: "report_appendix",
      label: "Comments for the report appendix",
      passed: appendixReadiness.appendixReadyCount > 0,
      detail:
        appendixReadiness.appendixReadyCount > 0
          ? `${appendixReadiness.appendixReadyCount} approved public comment${appendixReadiness.appendixReadyCount === 1 ? "" : "s"} can go in the appendix.`
          : appendixReadiness.nonPublicApprovedCategorizedCount > 0
            ? "Staff notes are approved, but no public comment is ready for the appendix yet."
            : "Approve and categorize at least one public comment.",
    },
    {
      id: "campaign_status",
      label: "Campaign active or closed",
      passed: campaignStatus === "active" || campaignStatus === "closed",
      detail:
        campaignStatus === "closed"
          ? "The campaign is closed."
          : campaignStatus === "active"
            ? "The campaign is active. Close it when you stop taking comments."
            : `Current status is ${campaignStatus}. Change it to Active or Closed.`,
    },
  ];

  const completeCount = checks.filter((check) => check.passed).length;
  const totalChecks = checks.length;

  const label =
    completeCount === totalChecks && campaignStatus === "closed"
      ? "Ready for handoff"
      : completeCount >= totalChecks - 1
        ? "Nearly ready"
        : "Needs attention";

  const tone =
    label === "Ready for handoff"
      ? "success"
      : label === "Nearly ready"
        ? "warning"
        : "neutral";

  let nextAction = "This campaign is ready for a handoff report.";

  if (!projectLinked) {
    nextAction = "Link the campaign to the project it supports.";
  } else if (categoryCount === 0) {
    nextAction = "Add at least one category to sort items into.";
  } else if (counts.uncategorizedItemsNeedingCategory > 0) {
    nextAction = `Categorize the ${counts.uncategorizedItemsNeedingCategory} uncategorized item${counts.uncategorizedItemsNeedingCategory === 1 ? "" : "s"}.`;
  } else if (counts.moderationQueue.actionableCount > 0) {
    nextAction = `Review the ${counts.moderationQueue.actionableCount} pending or flagged item${counts.moderationQueue.actionableCount === 1 ? "" : "s"}.`;
  } else if (appendixReadiness.duplicateReviewCount > 0) {
    nextAction = `Review the ${appendixReadiness.duplicateReviewCount} comment${appendixReadiness.duplicateReviewCount === 1 ? "" : "s"} with the same title and text as another before using comments in a report.`;
  } else if (counts.moderationQueue.readyForHandoffCount === 0) {
    nextAction = "Approve and categorize at least one item so the report has something to include.";
  } else if (appendixReadiness.appendixReadyCount === 0) {
    nextAction = "Approve and categorize at least one public comment so the appendix has something to include.";
  } else if (!(campaignStatus === "active" || campaignStatus === "closed")) {
    nextAction = "Change the campaign status to Active or Closed.";
  } else if (campaignStatus === "active") {
    nextAction = "You can create a report now. Close the campaign when you stop taking comments.";
  }

  return {
    label,
    tone,
    completeCount,
    totalChecks,
    checks,
    nextAction,
  };
}
