import { addDays, calendarDayOf, monthsAfter } from "@/lib/time/workspace-calendar";

type CheckDate = { state: "unscheduled" | "unknown"; day: null } | { state: "due" | "upcoming"; day: string };

/**
 * The next check counts from the newest day the team is known to have updated
 * the source: the refresh recorded on the dataset, or a log entry they marked
 * completed. `completed` holds those entries' times, or null when the log could
 * not be read, which leaves the date unknown.
 */
export function datasetCheck(
  dataset: { status: string; refresh_cadence: string; last_refreshed_at: string | null },
  completed: string[] | null,
  today: string,
  timeZone: string | null
): CheckDate {
  const cadence = dataset.refresh_cadence;
  if (dataset.status === "archived" || cadence === "manual" || cadence === "ad_hoc") {
    return { state: "unscheduled", day: null };
  }
  if (!timeZone || !completed) return { state: "unknown", day: null };
  const last = [dataset.last_refreshed_at, ...completed]
    .flatMap((moment) => calendarDayOf(moment, timeZone) ?? [])
    .filter((day) => day <= today && addDays(day, 0) === day)
    .sort()
    .at(-1);
  if (!last) return { state: "unknown", day: null };
  let day: string;
  switch (cadence) {
    case "daily": day = addDays(last, 1); break;
    case "weekly": day = addDays(last, 7); break;
    case "monthly": day = monthsAfter(last, 1); break;
    case "quarterly": day = monthsAfter(last, 3); break;
    case "annual": day = monthsAfter(last, 12); break;
    default: return { state: "unknown", day: null };
  }
  return { state: day <= today ? "due" : "upcoming", day };
}

/**
 * Honest display for `data_refresh_jobs` rows.
 *
 * Nothing in OpenPlan executes these jobs — there is no worker, no cron, no
 * scheduler. Rows are inserted by operators (via /api/data-hub/records) to
 * document refreshes they performed or plan to perform. A raw "Queued" badge
 * would promise a runner that does not exist, so every status renders as a
 * record of operator-reported state, never as orchestrated work.
 *
 * Status values mirror the `data_refresh_jobs` CHECK constraint
 * (20260313000014_data_hub_module.sql): queued | running | succeeded |
 * failed | cancelled. Refresh modes mirror the `refresh_mode` CHECK:
 * manual | scheduled | pipeline | analysis_runtime.
 */

export type RefreshJobStatusTone = "info" | "success" | "warning" | "danger" | "neutral";

export type RefreshJobStatusDescriptor = {
  label: string;
  tone: RefreshJobStatusTone;
  caveat: string;
};

const REFRESH_MODE_NOTES: Record<string, string> = {
  manual: "Logged as a refresh someone ran by hand.",
  scheduled: "Logged as scheduled, but OpenPlan runs no schedule. Someone still has to do the refresh.",
  pipeline: "Logged as work done outside OpenPlan.",
  analysis_runtime: "Logged as a refresh an analysis run needed.",
};

export function describeRefreshJobStatus(
  status: string | null | undefined,
  refreshMode?: string | null
): RefreshJobStatusDescriptor {
  const normalizedStatus = typeof status === "string" ? status.trim().toLowerCase() : "";
  const normalizedMode = typeof refreshMode === "string" ? refreshMode.trim().toLowerCase() : "";
  const modeNote = REFRESH_MODE_NOTES[normalizedMode] ?? null;

  let base: RefreshJobStatusDescriptor;
  switch (normalizedStatus) {
    case "queued":
      base = {
        label: "Recorded as planned",
        tone: "neutral",
        caveat: "OpenPlan does not run refreshes. This records one your team plans to do.",
      };
      break;
    case "running":
      base = {
        label: "Recorded as in progress",
        tone: "info",
        caveat: "Your team reported this progress. OpenPlan does not run or watch the refresh.",
      };
      break;
    case "succeeded":
      base = {
        label: "Recorded as completed",
        tone: "success",
        caveat: "Whoever did the refresh reported it complete. OpenPlan did not run it.",
      };
      break;
    case "failed":
      base = {
        label: "Recorded as failed",
        tone: "danger",
        caveat: "Whoever tried the refresh reported the failure. Check the source before relying on this data.",
      };
      break;
    case "cancelled":
      base = {
        label: "Recorded as cancelled",
        tone: "warning",
        caveat: "Whoever managed the refresh reported it cancelled. This run did not update the source.",
      };
      break;
    default:
      base = {
        label: "Recorded: status unknown",
        tone: "neutral",
        caveat: "This record has a status OpenPlan does not recognize. OpenPlan did not run it.",
      };
      break;
  }

  return modeNote ? { ...base, caveat: `${base.caveat} ${modeNote}` } : base;
}
