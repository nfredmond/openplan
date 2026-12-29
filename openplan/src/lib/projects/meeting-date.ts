import { isDateOnly } from "@/lib/time/workspace-calendar";

type Meeting = { id: string; notes: string | null; meeting_at: string | null };

/**
 * project_meetings has a sortable timestamptz and plain text notes, no date
 * or metadata column. Preserve an explicitly supplied day in a versioned first
 * line of the same row. Bind it to the row and instant so copied notes and a
 * changed timestamp cannot turn a real meeting into a day. Escape literal
 * prefixes. Unmarked rows, including all historical midnights, stay timed.
 */
const PREFIX = "[OpenPlan meeting v1 ";

export function meetingNotes(id: string, notes: string | null, dayOrTime: string | null, instant: string | null) {
  if (dayOrTime && isDateOnly(dayOrTime) && instant) {
    return PREFIX + id + " " + dayOrTime + " " + Date.parse(instant) + "]\n" + (notes ?? "");
  }
  return notes?.startsWith(PREFIX) ? PREFIX + id + " text]\n" + notes : notes;
}

export function readMeeting<T extends Meeting>(row: T): T {
  const { notes, meeting_at: instant } = row;
  const prefix = PREFIX + row.id + " ";
  if (!notes?.startsWith(prefix)) return row;
  const end = notes.indexOf("]\n");
  if (end < 0) return row;
  const tag = notes.slice(prefix.length, end);
  const text = notes.slice(end + 2);
  if (tag === "text" && text.startsWith(PREFIX)) return { ...row, notes: text };
  const [day, stamp, extra] = tag.split(" ");
  if (!instant || extra !== undefined || !isDateOnly(day) || String(Date.parse(instant)) !== stamp) return row;
  return { ...row, notes: text || null, meeting_at: day };
}
