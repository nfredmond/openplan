import { fundingClosing, GRANT_DECISION_LABEL } from "@/lib/operations/funding-decision-status";
import { formatRecordedMoment } from "@/lib/time/workspace-calendar";

/**
 * A saved grant deadline change, in words a planner can read.
 *
 * The database writes the notice itself, inside the edit, with UTC timestamps
 * and the editor's account id. The notice cannot be changed afterwards, so it
 * is put into plain words when it is shown.
 */
export type DeadlineChange = {
  field: "closing" | "decision";
  previousAt: string | null;
  nextAt: string | null;
  /** Null when the notice names no signed-in person. */
  actorUserId: string | null;
};

/** An exact time as the database and the first reminders wrote it. */
export const INSTANT = "\\d{4}-\\d{2}-\\d{2}T[\\d:.]+(?:Z|[+-]\\d{2}:?\\d{2})";
const NOTICE = new RegExp(
  `^(Application closing|Pursue-or-skip decision) deadline recorded in OpenPlan\\. Previous: (${INSTANT}|not recorded)\\. New: (${INSTANT}|not recorded \\(cleared\\))\\.(?:.*?Recorded actor: ([0-9a-f-]{36})\\.)?`
);

/** Read a stored notice. Null when it is not in the form the database writes. */
export function parseDeadlineChange(body: string): DeadlineChange | null {
  const match = NOTICE.exec(body);
  if (!match) return null;
  const at = (value: string) => (value.startsWith("not recorded") ? null : value);
  return {
    field: match[1] === "Application closing" ? "closing" : "decision",
    previousAt: at(match[2]),
    nextAt: at(match[3]),
    actorUserId: match[4] ?? null,
  };
}

/** "Application closes Jan 5, 2027, 2:00 PM CST. Changed by …" */
export function describeDeadlineChange(change: DeadlineChange, timeZone: string, actor: string | null): string {
  const closing = change.field === "closing";
  // A listing's closing day is said as that day; a time somebody entered stays exact.
  const said = (at: string | null) => formatRecordedMoment(closing ? fundingClosing(at) : at, timeZone);
  const previous = said(change.previousAt);
  const next = said(change.nextAt);
  const did = !next ? "Removed" : previous ? "Changed" : "Recorded";
  return [
    closing
      ? next ? `Application closes ${next}.` : "Application closing date removed."
      : next ? `${GRANT_DECISION_LABEL} due ${next}.` : `${GRANT_DECISION_LABEL} date removed.`,
    previous ? `It was ${previous}.` : null,
    actor ? `${did} by ${actor}.` : "Who made the change is not recorded.",
    closing ? "Check the official notice." : null,
  ].filter(Boolean).join(" ");
}

/** Any stored text with its raw timestamps written as dates and times on the workspace's calendar. `closings` when they are a call's closing. */
export function withReadableTimes(text: string, timeZone: string, closings = false): string {
  return text.replace(new RegExp(INSTANT, "g"), (value) => formatRecordedMoment(closings ? fundingClosing(value) : value, timeZone) ?? value);
}
