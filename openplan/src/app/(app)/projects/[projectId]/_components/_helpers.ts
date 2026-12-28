import type { StageGateRunOptions } from "@/components/projects/stage-gate-decision-recorder";
import type { RtpEvidenceRunRow } from "@/lib/rtp/modeling-evidence";

import type { RecentRun } from "./_types";
import { formatMoney } from "@/lib/money/format";
import { calendarDayOf, formatShortMoment } from "@/lib/time/workspace-calendar";

export type Tone = "info" | "success" | "warning" | "danger" | "neutral";

export function titleize(value: string | null | undefined): string {
  if (!value) return "Unknown";
  return value
    .replace(/[_-]+/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

/**
 * A recorded time on the workspace's clock, with its zone named. The zone is
 * required: without it the server's own clock printed a 2 p.m. meeting as
 * 10 p.m. A calendar-only value has no time to convert and stays its day.
 */
export function fmtDateTime(value: string | null | undefined, timeZone: string): string {
  if (!value) return "Unknown";
  // A day that does not exist is shown as stored rather than rolled forward.
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime()) || (/^\d{4}-\d{2}-\d{2}$/.test(value) && parsed.toISOString().slice(0, 10) !== value)) return value;
  return formatShortMoment(value, timeZone) ?? value;
}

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

/** The evidence-run read, plus the created_at the citation picker displays. */
export type StageGateEvidenceRunRow = RtpEvidenceRunRow & { created_at?: string | null };

/**
 * Runs the page already loaded, reshaped for the stage-gate decision
 * recorder's citation picker so a planner chooses a run instead of pasting a
 * uuid. Model runs come from the succeeded-runs read the RTP evidence picker
 * shares; Analysis Studio runs from the page's recency list. County validation
 * runs are NOT loaded by this page, so that citation kind is deliberately
 * absent and keeps its manual id field. Each run carries the day it was made on
 * the workspace's calendar.
 */
export function buildStageGateRunOptions(
  modelRuns: StageGateEvidenceRunRow[],
  analysisRuns: RecentRun[],
  timeZone: string
): StageGateRunOptions {
  return {
    modelRunId: modelRuns.map((run) => ({
      id: run.id,
      title: run.run_title,
      status: run.status,
      createdAt: calendarDayOf(run.created_at, timeZone),
    })),
    runId: analysisRuns.map((run) => ({
      id: run.id,
      title: run.title,
      createdAt: calendarDayOf(run.created_at, timeZone),
    })),
  };
}
