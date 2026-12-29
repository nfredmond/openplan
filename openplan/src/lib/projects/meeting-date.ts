import { isDateOnly } from "@/lib/time/workspace-calendar";

type Meeting = { id: string; notes: string | null; meeting_at: string | null };

/**
 * Meetings and decisions have a sortable timestamptz and plain text but no
 * date column. Preserve an explicitly supplied day in a versioned first
 * line of the same row. Bind it to the row and instant so copied notes and a
 * changed timestamp cannot turn a real instant into a day. Escape literal
 * prefixes. Never classify a historical noon as a day.
 */
const MEETING = "[OpenPlan meeting v1 ";
const DECISION = "[OpenPlan decision v1 ";

function withDay(prefix: string, id: string, notes: string | null, dayOrTime: string | null, instant: string | null) {
  if (dayOrTime && isDateOnly(dayOrTime) && instant) {
    return prefix + id + " " + dayOrTime + " " + Date.parse(instant) + "]\n" + (notes ?? "");
  }
  return notes?.startsWith(prefix) ? prefix + id + " text]\n" + notes : notes;
}

function readDay(marker: string, id: string, notes: string | null, instant: string | null) {
  const prefix = marker + id + " ";
  if (!notes?.startsWith(prefix)) return null;
  const end = notes.indexOf("]\n");
  if (end < 0) return null;
  const tag = notes.slice(prefix.length, end);
  const text = notes.slice(end + 2);
  if (tag === "text" && text.startsWith(marker)) return { text, when: instant };
  const [day, stamp, extra] = tag.split(" ");
  if (!instant || extra !== undefined || !isDateOnly(day) || String(Date.parse(instant)) !== stamp) return null;
  return { text: text || null, when: day };
}

export function meetingNotes(id: string, notes: string | null, dayOrTime: string | null, instant: string | null) {
  return withDay(MEETING, id, notes, dayOrTime, instant);
}

export function readMeeting<T extends Meeting>(row: T): T {
  const saved = readDay(MEETING, row.id, row.notes, row.meeting_at);
  return saved ? { ...row, notes: saved.text, meeting_at: saved.when } : row;
}

type Decision = { id: string; impact_summary: string | null; decided_at: string | null };

export function decisionImpact(id: string, impact: string | null, dayOrTime: string | null, instant: string | null) {
  return withDay(DECISION, id, impact, dayOrTime, instant);
}

export function readDecision<T extends Decision>(row: T): T {
  const saved = readDay(DECISION, row.id, row.impact_summary, row.decided_at);
  return saved ? { ...row, impact_summary: saved.text, decided_at: saved.when } : row;
}
