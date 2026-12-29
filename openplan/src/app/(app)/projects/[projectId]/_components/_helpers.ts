import { formatMoney } from "@/lib/money/format";

/** A recorded time on the workspace's clock with its zone named, or a stored day as that day. */
export { formatRecordStamp as fmtDateTime } from "@/lib/time/workspace-calendar";

export { recordCodeLabel } from "@/lib/projects/project-record-fields";

/** Said on a row its award no longer makes due. */
export function withdrawnLabel(withdrawn: true | "rescinded" | "closed"): string {
  if (withdrawn === "closed") return "Award closed";
  return withdrawn === "rescinded" ? "Award rescinded by the funder" : "No longer in award terms";
}

export type Tone = "info" | "success" | "warning" | "danger" | "neutral";

/** Project money retains exact decimal strings and uses the shared absent-value contract. */
export function fmtCurrency(value: number | string | null | undefined): string {
  return formatMoney(value, { precision: "cents" });
}

export function buildProjectControlHref(targetId: string, targetRowId?: string | null): string {
  return `#${targetRowId ?? targetId}`;
}

/**
 * Link text for a project control target: the section it opens, by name.
 * These links used to read "Open control lane" and "Open deadline lane",
 * which named how the page was built rather than where the link goes.
 */
export function projectControlLinkLabel(targetId: string): string {
  switch (targetId) {
    case "project-reporting":
      return "Open reports";
    case "project-milestones":
      return "Open milestones";
    case "project-submittals":
      return "Open submittals";
    case "project-invoices":
      return "Open invoices";
    default:
      return "Open section";
  }
}

export function toneForStatus(status: string): Tone {
  if (status === "active") return "success";
  if (status === "draft") return "neutral";
  if (status === "on_hold") return "warning";
  if (status === "complete") return "info";
  return "neutral";
}

export function toneForDecision(decision: string): Tone {
  if (decision === "PASS" || decision === "approved") return "success";
  if (decision === "HOLD" || decision === "proposed") return "warning";
  if (decision === "rejected") return "danger";
  return "neutral";
}

export function toneForDeliverableStatus(status: string): Tone {
  if (status === "complete") return "success";
  if (status === "in_progress") return "info";
  if (status === "blocked") return "warning";
  return "neutral";
}

export function toneForMilestoneStatus(status: string): Tone {
  if (status === "complete") return "success";
  if (status === "in_progress") return "info";
  if (status === "blocked") return "warning";
  if (status === "scheduled") return "neutral";
  return "neutral";
}

export function toneForSubmittalStatus(status: string): Tone {
  if (status === "accepted") return "success";
  if (status === "submitted") return "info";
  if (status === "internal_review") return "warning";
  if (status === "revise_and_resubmit") return "danger";
  return "neutral";
}

export function toneForInvoiceStatus(status: string): Tone {
  if (status === "paid") return "success";
  if (status === "submitted" || status === "approved_for_payment") return "info";
  if (status === "internal_review") return "warning";
  if (status === "rejected") return "danger";
  return "neutral";
}

export function toneForRiskSeverity(severity: string): Tone {
  if (severity === "critical") return "danger";
  if (severity === "high") return "warning";
  if (severity === "medium") return "info";
  if (severity === "low") return "success";
  return "neutral";
}

export function toneForDatasetStatus(status: string): Tone {
  if (status === "ready") return "success";
  if (status === "refreshing") return "info";
  if (status === "stale") return "warning";
  if (status === "error") return "danger";
  return "neutral";
}
