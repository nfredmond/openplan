import type { WorkspaceCommandQueueItem, WorkspaceOperationsSummary } from "@/lib/operations/workspace-summary";
import { resolveWorkspaceCommandHref } from "@/lib/operations/grants-links";

export function queueNotice(summary: WorkspaceOperationsSummary) {
  return summary.readNotice ?? summary.reimbursementNotice;
}

export function queueDepth(summary: WorkspaceOperationsSummary): string {
  const count = summary.counts.queueDepth;
  if (!queueNotice(summary)) return String(count);
  return count > 0 ? `${count} visible` : "Unassessed";
}

// The preview is limited to five items. It cannot establish that a funding action is absent.
export function fundingCommands(summary: WorkspaceOperationsSummary) {
  const find = (key: string) => summary.fullCommandQueue.find((item) => item.key === key);
  return {
    fundingAnchorCommand: find("anchor-project-funding-needs"),
    fundingSourcingCommand: find("source-project-funding-opportunities"),
    fundingDecisionCommand: find("advance-project-funding-decisions"),
    fundingAwardRecordCommand: find("record-awarded-funding"),
    invoiceRelinkCommand: find("relink-project-invoice-awards"),
    reimbursementStartCommand: find("start-project-reimbursement-packets"),
    reimbursementAdvanceCommand: find("advance-project-reimbursement-invoicing"),
    fundingGapCommand: find("close-project-funding-gaps"),
  };
}

export function fundingCommandHref(command?: WorkspaceCommandQueueItem) {
  return command ? resolveWorkspaceCommandHref(command) : "/projects";
}
