import type { WorkspaceCommandQueueItem } from "@/lib/operations/workspace-summary";

export const GRANTS_COMMAND_MODULE_KEY = "grants" as const;
export const GRANTS_COMMAND_MODULE_LABEL = "Grants";

const GRANTS_QUEUE_KEYS = new Set([
  "funding-windows-closing",
  "resolve-overdue-funding-decisions",
  "anchor-project-funding-needs",
  "source-project-funding-opportunities",
  "advance-project-funding-decisions",
  "record-awarded-funding",
  "start-project-reimbursement-packets",
  "relink-project-invoice-awards",
  "advance-project-reimbursement-invoicing",
  "close-project-funding-gaps",
  "review-comparison-backed-reports",
]);

const GRANTS_REIMBURSEMENT_QUEUE_KEYS = new Set([
  "start-project-reimbursement-packets",
  "relink-project-invoice-awards",
  "advance-project-reimbursement-invoicing",
]);

const GRANTS_AWARD_QUEUE_KEYS = new Set(["record-awarded-funding"]);
const GRANTS_DECISION_QUEUE_KEYS = new Set([
  "funding-windows-closing",
  "resolve-overdue-funding-decisions",
  "advance-project-funding-decisions",
]);
const GRANTS_SOURCING_QUEUE_KEYS = new Set([
  "anchor-project-funding-needs",
  "source-project-funding-opportunities",
  "close-project-funding-gaps",
]);

export type GrantsQueueCalloutKind = "workspace" | "sourcing" | "reimbursement" | "award" | "decision";

const GRANTS_QUEUE_CALLOUT_COPY: Record<GrantsQueueCalloutKind, { title: string; actionLabel: string }> = {
  workspace: {
    title: "Where to start",
    actionLabel: "Open the next step",
  },
  sourcing: {
    title: "Where to start on funding gaps",
    actionLabel: "Open funding gaps",
  },
  reimbursement: {
    title: "Where to start on reimbursements",
    actionLabel: "Open reimbursements",
  },
  award: {
    title: "Where to start on awards",
    actionLabel: "Record the award",
  },
  decision: {
    title: "Where to start on decisions",
    actionLabel: "Open the opportunity",
  },
};

const OVERDUE_DECISION_CALLOUT_COPY = {
  title: "Decision overdue",
  actionLabel: "Record the decision",
} as const;

function buildFocusedProjectHref(projectId: string | null | undefined, anchor: string) {
  if (!projectId) return `/grants${anchor}`;
  const params = new URLSearchParams({ focusProjectId: projectId });
  return `/grants?${params.toString()}${anchor}`;
}

function buildFocusedOpportunityHref(opportunityId: string | null | undefined) {
  if (!opportunityId) return "/grants";
  const params = new URLSearchParams({ focusOpportunityId: opportunityId });
  return `/grants?${params.toString()}#funding-opportunity-${opportunityId}`;
}

export function buildFocusedInvoiceHref(invoiceId: string | null | undefined) {
  if (!invoiceId) return "/grants#grants-reimbursement-triage";
  const params = new URLSearchParams({ focusInvoiceId: invoiceId });
  return `/grants?${params.toString()}#grants-reimbursement-triage`;
}

/**
 * Where a Grants form goes once it has saved. The tab is named: a tab the page
 * picks for itself can change when the saved item leaves the form's list, and
 * the planner lands at the top of a different tab with no word of the save.
 */
export function buildGrantsAwardSavedHref(awardId: string) {
  return `/grants?${new URLSearchParams({ tab: "awards", savedAwardId: awardId }).toString()}#grants-award-saved`;
}

export function buildGrantsFundingNeedSavedHref(projectId: string) {
  return `/grants?${new URLSearchParams({ tab: "gaps", savedNeedProjectId: projectId }).toString()}#grants-need-saved`;
}

export function isGrantsQueueItem(item: Pick<WorkspaceCommandQueueItem, "key"> | null | undefined) {
  return Boolean(item && GRANTS_QUEUE_KEYS.has(item.key));
}

export function isGrantsCommand(
  item: Pick<WorkspaceCommandQueueItem, "key" | "moduleKey"> | null | undefined
) {
  return Boolean(item && (item.moduleKey === GRANTS_COMMAND_MODULE_KEY || isGrantsQueueItem(item)));
}

export function isGrantsReimbursementCommand(
  item: Pick<WorkspaceCommandQueueItem, "key" | "moduleKey"> | null | undefined
) {
  return Boolean(item && isGrantsCommand(item) && GRANTS_REIMBURSEMENT_QUEUE_KEYS.has(item.key));
}

export function isGrantsAwardCommand(
  item: Pick<WorkspaceCommandQueueItem, "key" | "moduleKey"> | null | undefined
) {
  return Boolean(item && isGrantsCommand(item) && GRANTS_AWARD_QUEUE_KEYS.has(item.key));
}

export function isGrantsDecisionCommand(
  item: Pick<WorkspaceCommandQueueItem, "key" | "moduleKey"> | null | undefined
) {
  return Boolean(item && isGrantsCommand(item) && GRANTS_DECISION_QUEUE_KEYS.has(item.key));
}

export function isGrantsSourcingCommand(
  item: Pick<WorkspaceCommandQueueItem, "key" | "moduleKey"> | null | undefined
) {
  return Boolean(item && isGrantsCommand(item) && GRANTS_SOURCING_QUEUE_KEYS.has(item.key));
}

export function isGrantsModelingCommand(
  item: Pick<WorkspaceCommandQueueItem, "key" | "moduleKey"> | null | undefined
) {
  return Boolean(item && isGrantsCommand(item) && item.key === "review-comparison-backed-reports");
}

export function resolveGrantsQueueCalloutCopy(
  kind: GrantsQueueCalloutKind,
  item: Pick<WorkspaceCommandQueueItem, "tone" | "key" | "targetOpportunityTitle">
) {
  const base =
    kind === "decision" && item.key === "resolve-overdue-funding-decisions"
      ? OVERDUE_DECISION_CALLOUT_COPY
      : GRANTS_QUEUE_CALLOUT_COPY[kind];
  const shouldAppendOpportunityTitle =
    Boolean(item.targetOpportunityTitle) && (kind === "decision" || kind === "award");
  const title = shouldAppendOpportunityTitle
    ? `${base.title}: ${item.targetOpportunityTitle}`
    : base.title;
  return {
    title,
    actionLabel: base.actionLabel,
    badgeLabel: item.tone === "warning" ? "Next" : "Queue",
  };
}

export function resolveSharedGrantsQueueHref(item: WorkspaceCommandQueueItem): string {
  if (item.key === "anchor-project-funding-needs") {
    return buildFocusedProjectHref(item.targetProjectId, "#grants-funding-need-editor");
  }

  if (item.key === "close-project-funding-gaps") {
    return buildFocusedProjectHref(item.targetProjectId, "#grants-gap-resolution-lane");
  }

  if (item.key === "source-project-funding-opportunities") {
    return buildFocusedProjectHref(item.targetProjectId, "#grants-opportunity-creator");
  }

  if (
    item.key === "funding-windows-closing"
    || item.key === "resolve-overdue-funding-decisions"
    || item.key === "advance-project-funding-decisions"
  ) {
    return buildFocusedOpportunityHref(item.targetOpportunityId);
  }

  if (item.key === "record-awarded-funding") {
    if (!item.targetOpportunityId) return "/grants#grants-award-conversion-lane";
    const params = new URLSearchParams({ focusOpportunityId: item.targetOpportunityId });
    return `/grants?${params.toString()}#grants-award-conversion-composer`;
  }

  if (item.key === "start-project-reimbursement-packets") {
    return buildFocusedProjectHref(item.targetProjectId, "#grants-reimbursement-composer");
  }

  if (item.key === "relink-project-invoice-awards" || item.key === "advance-project-reimbursement-invoicing") {
    return buildFocusedInvoiceHref(item.targetInvoiceId);
  }

  return item.href;
}

export function resolveWorkspaceCommandHref(item: WorkspaceCommandQueueItem): string {
  return isGrantsCommand(item) ? resolveSharedGrantsQueueHref(item) : item.href;
}

/** Amounts are null when a saved packet did not record them; null never counts as a gap. */
type FundingFollowThroughLike = {
  unfundedAfterLikelyAmount: number | null;
  outstandingReimbursementAmount: number | null;
  uninvoicedAwardAmount: number | null;
  likelyCoveredProjectCount?: number | null;
  gapProjectCount?: number | null;
  pipelineStatus?: string | null;
  /** A pursued call has no amount, so the gap could be smaller or closed. */
  gapAtMost?: boolean;
  possibleGapProjectCount?: number;
};

export function resolveRtpFundingFollowThrough(snapshot: FundingFollowThroughLike | null | undefined) {
  if (!snapshot) {
    return null;
  }

  if ([snapshot.unfundedAfterLikelyAmount, snapshot.outstandingReimbursementAmount, snapshot.uninvoicedAwardAmount]
      .some((value) => !Number.isFinite(value))) {
    return {
      href: "/grants#grants-awards-reimbursement",
      title: "Linked RTP award coverage is unassessed. Review currency, award terms, request links and closeout records before relying on totals.",
      actionLabel: "Review award funding",
    };
  }

  if ((snapshot.unfundedAfterLikelyAmount ?? 0) > 0 || (snapshot.gapProjectCount ?? 0) > 0) {
    // One certain gap is enough to say so. A single project's snapshot carries no counts.
    const everyGapPossible =
      snapshot.gapAtMost && (snapshot.possibleGapProjectCount ?? 1) >= (snapshot.gapProjectCount ?? 1);
    return {
      href: "/grants#grants-gap-resolution-lane",
      title: `Linked RTP projects ${everyGapPossible ? "may still" : "still"} have funding gaps.`,
      actionLabel: "Open gap resolution",
    };
  }

  if ((snapshot.outstandingReimbursementAmount ?? 0) > 0) {
    return {
      href: "/grants#grants-reimbursement-triage",
      title: "Linked RTP projects still have reimbursements outstanding.",
      actionLabel: "Open reimbursement triage",
    };
  }

  if ((snapshot.uninvoicedAwardAmount ?? 0) > 0) {
    return {
      href: "/grants#grants-awards-reimbursement",
      title: "Linked RTP projects have award money not yet invoiced.",
      actionLabel: "Open awards and reimbursement",
    };
  }

  if ((snapshot.likelyCoveredProjectCount ?? 0) > 0 || snapshot.pipelineStatus === "likely_covered") {
    return {
      href: "/grants#grants-opportunity-creator",
      title: "This RTP packet counts on grants that are not awarded yet.",
      actionLabel: "Open funding opportunity queue",
    };
  }

  return null;
}
