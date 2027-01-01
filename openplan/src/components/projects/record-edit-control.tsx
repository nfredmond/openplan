"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import { sameAnswer } from "@/lib/api/changed-fields";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useFieldRefusal } from "@/components/projects/use-field-refusal";
import { useInlineFormFocus } from "@/components/projects/use-inline-form-focus";
import { UTC_TIME_ZONE, browserToday, isDateOnly, typedInstant, workspaceZoneLabel, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { describeRequestFailure } from "@/lib/http/request-failure";
import { formatWorkDeadlineDate } from "@/lib/work/deadlines";

/**
 * Edit the wording and dates of a saved project record.
 *
 * A record could be created, moved through its statuses and reassigned, and
 * nothing else: a slipped date or a typo in a title stayed until someone added
 * a second record beside it. This opens inline on the row, prefilled, and sends
 * ONLY the fields that differ from what the form showed WHEN IT OPENED, so two
 * people editing different fields of one record do not undo each other. The
 * starting values are kept in state for that reason: the page refreshes under
 * an open form after any save on it, and comparing the draft with the fresh
 * props would send the other person's field back as it used to be.
 *
 * Every field is a literal key inside the `JSON.stringify` below on purpose:
 * `every-record-patch-field-is-sent-by-a-caller.test.ts` reads the payload
 * there to prove each field the route accepts has a sender.
 */

export type EditableRecordType = "milestone" | "submittal" | "deliverable" | "risk" | "issue" | "meeting";

type FieldKey =
  | "title"
  | "summary"
  | "description"
  | "mitigation"
  | "severity"
  | "ownerLabel"
  | "agencyLabel"
  | "referenceNumber"
  | "fundingAwardId"
  | "targetDate"
  | "dueDate"
  | "actualDate"
  | "submittedOn"
  | "meetingAt"
  | "attendeesSummary"
  | "notes";

type Field = {
  key: FieldKey;
  label: string;
  kind: "text" | "area" | "date" | "datetime" | "severity" | "award";
  maxLength?: number;
  /**
   * The day it was completed or sent. Offered only when the row passes a value
   * for it (null for "none recorded"), which it does once the record has got
   * that far. The award's terms do not own it, so an award-made row offers it.
   */
  outcome?: true;
};

const TITLE: Field = { key: "title", label: "Title", kind: "text", maxLength: 160 };
const OWNER: Field = { key: "ownerLabel", label: "Owner", kind: "text", maxLength: 120 };
const SEVERITY: Field = { key: "severity", label: "Severity", kind: "severity" };

const FIELDS: Record<EditableRecordType, Field[]> = {
  milestone: [
    TITLE,
    { key: "targetDate", label: "Target date", kind: "date" },
    { key: "actualDate", label: "Date completed", kind: "date", outcome: true },
    OWNER,
    { key: "summary", label: "Summary", kind: "area", maxLength: 2000 },
  ],
  submittal: [
    TITLE,
    { key: "dueDate", label: "Due date", kind: "date" },
    { key: "submittedOn", label: "Date sent", kind: "date", outcome: true },
    { key: "agencyLabel", label: "Agency", kind: "text", maxLength: 160 },
    { key: "referenceNumber", label: "Reference number", kind: "text", maxLength: 160 },
    { key: "fundingAwardId", label: "Award", kind: "award" },
  ],
  deliverable: [
    TITLE,
    { key: "dueDate", label: "Due date", kind: "date" },
    OWNER,
    { key: "summary", label: "Summary", kind: "area", maxLength: 2000 },
  ],
  risk: [
    TITLE,
    SEVERITY,
    { key: "description", label: "Description", kind: "area", maxLength: 2000 },
    { key: "mitigation", label: "Mitigation", kind: "area", maxLength: 2000 },
  ],
  issue: [TITLE, SEVERITY, OWNER, { key: "description", label: "Description", kind: "area", maxLength: 2000 }],
  meeting: [
    TITLE,
    { key: "meetingAt", label: "Date and time", kind: "datetime" },
    { key: "attendeesSummary", label: "Attendees", kind: "text", maxLength: 500 },
    { key: "notes", label: "Notes", kind: "area", maxLength: 4000 },
  ],
};

const SEVERITIES = ["low", "medium", "high", "critical"] as const;

/** An award on the project, as a submittal names it. */
export type AwardChoice = { id: string; title: string };

export type RecordEditValues = Partial<Record<FieldKey, string | null>>;

/**
 * A stored date arrives as `YYYY-MM-DD` or a longer stamp; the input wants the
 * day. A meeting time arrives already on the workspace's clock (`dateTimeInputOf`).
 */
function initialValue(field: Field, value: string | null | undefined): string {
  if (!value) return "";
  return field.kind === "date" ? value.slice(0, 10) : value;
}

type Draft = Partial<Record<FieldKey, string>>;

/** The form's starting text: what the page rendered, one entry per field of this record type. */
function draftFrom(fields: Field[], values: RecordEditValues): Draft {
  const draft: Draft = {};
  for (const field of fields) draft[field.key] = initialValue(field, values[field.key]);
  return draft;
}

export function RecordEditControl({
  projectId,
  recordId,
  recordType,
  values,
  seen,
  canWrite,
  awardManaged = false,
  returned = false,
  awards = [],
  today,
  calendar: pageCalendar,
}: {
  projectId: string;
  recordId: string;
  recordType: EditableRecordType;
  /** What the page rendered, keyed the way the route names each field. */
  values: RecordEditValues;
  seen?: string;
  /** False for the read-only viewer tier. The route refuses them as well. */
  canWrite: boolean;
  /** A milestone or submittal made from an award's terms: the award owns its title and dates. */
  awardManaged?: boolean;
  /**
   * A submittal the reviewer sent back. Its due date field asks for the day to
   * resubmit by. One column holds that day and the first due date, and nothing
   * records which it is. So the field opens empty and names the saved date.
   */
  returned?: boolean;
  /** The awards a submittal can name. With none there is no choice to make, so the field is left out. */
  awards?: AwardChoice[];
  /** Today on the workspace's own calendar. Left out when it has none, and the browser's day stands in. */
  today?: string;
  /** The workspace's calendar, which a meeting's time is read and typed on. Null when it could not be verified; UTC stands in. */
  calendar?: WorkspaceCalendar | null;
}) {
  const router = useRouter();
  const fields = FIELDS[recordType].filter((field) =>
    field.outcome ? values[field.key] !== undefined : !awardManaged && (field.kind !== "award" || awards.length > 0)
  );
  const start = () => draftFrom(fields, returned ? { ...values, dueDate: null } : values);
  const [open, setOpen] = useState(false);
  /** The clock the form opened on, which is the one a typed time is read on. */
  const [calendar, setCalendar] = useState(pageCalendar);
  /** What the form showed when it opened. Never the live props: see the header. */
  const [initial, setInitial] = useState(start);
  const [originalVersion, setOriginalVersion] = useState(seen);
  const [draft, setDraft] = useState(initial);
  const [dateOnly, setDateOnly] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idOf = (key: FieldKey) => `record-edit-${recordId}-${key}`;
  const refusal = useFieldRefusal(idOf);
  const [isSaving, setIsSaving] = useState(false);

  // Escape closes the form only while there is no typed long text to lose.
  const focus = useInlineFormFocus<HTMLButtonElement>(open, () => {
    const typed = fields.some((field) => field.kind === "area" && draft[field.key] !== initial[field.key]);
    if (!isSaving && !typed) setOpen(false);
  });

  useLeaveWarning(open && fields.some((field) => !sameAnswer(draft[field.key], initial[field.key])));

  if (!canWrite) return null;
  const awardNote = awardManaged ? (
    <p className="mt-3 text-xs text-muted-foreground">Title and dates come from the award terms.</p>
  ) : null;
  if (fields.length === 0) return awardNote;
  /** On an award-made row the only field is the day it was sent or completed, so the button names it. */
  const editLabel = awardManaged ? `Edit ${fields[0].label.toLowerCase()}` : "Edit";

  if (!open) {
    return (
      <>
        {awardNote}
        <div className="mt-3">
          <Button
            ref={focus.triggerRef}
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`${editLabel} ${values.title ?? recordType}`}
            onClick={() => {
              const opened = start();
              setCalendar(pageCalendar);
              setInitial(opened);
              setOriginalVersion(seen);
              setDraft(opened);
              setDateOnly(isDateOnly(opened.meetingAt));
              setError(null);
              refusal.clear();
              setOpen(true);
            }}
          >
            {editLabel}
          </Button>
        </div>
      </>
    );
  }

  const offers = (key: FieldKey) => fields.some((field) => field.key === key);
  const text = (key: FieldKey) => (draft[key] ?? "").trim();
  const changed = (key: FieldKey) => offers(key) && text(key) !== (initial[key] ?? "").trim();

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    refusal.clear();
    if (offers("title") && !text("title")) return refusal.refuse("title", "Enter a title.");
    if (!dateOnly && offers("meetingAt") && isDateOnly(text("meetingAt"))) {
      return refusal.refuse("meetingAt", "Enter a meeting time or choose Date only.");
    }
    if (!fields.some((field) => changed(field.key))) return setOpen(false);
    // A cleared time is sent as null. A typed one that is not a real time is not.
    let meetingAt: string | null = null;
    try {
      if (changed("meetingAt")) {
        meetingAt = dateOnly ? text("meetingAt") || null : typedInstant(text("meetingAt"), calendar?.timeZone ?? UTC_TIME_ZONE, "the meeting");
      }
    } catch (cause) {
      return refusal.refuse("meetingAt", cause instanceof Error ? cause.message : "Enter a date and time for the meeting.");
    }

    setIsSaving(true);
    try {
      const response = await fetch(`/api/projects/${projectId}/records/${recordId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          recordType,
          ...(changed("title") ? { title: text("title") } : {}),
          ...(changed("summary") ? { summary: text("summary") } : {}),
          ...(changed("description") ? { description: text("description") } : {}),
          ...(changed("mitigation") ? { mitigation: text("mitigation") } : {}),
          ...(changed("severity") ? { severity: text("severity") } : {}),
          ...(changed("ownerLabel") ? { ownerLabel: text("ownerLabel") } : {}),
          ...(changed("agencyLabel") ? { agencyLabel: text("agencyLabel") } : {}),
          ...(changed("referenceNumber") ? { referenceNumber: text("referenceNumber") } : {}),
          // A cleared award or date is an instruction, so it is sent as null.
          ...(changed("fundingAwardId") ? { fundingAwardId: text("fundingAwardId") || null } : {}),
          ...(changed("targetDate") ? { targetDate: text("targetDate") || null } : {}),
          ...(changed("dueDate") ? { dueDate: text("dueDate") || null } : {}),
          ...(changed("actualDate") ? { actualDate: text("actualDate") || null } : {}),
          ...(changed("meetingAt") ? { meetingAt } : {}),
          ...(changed("attendeesSummary") ? { attendeesSummary: text("attendeesSummary") } : {}),
          ...(changed("notes") ? { notes: text("notes") } : {}),
          // The route takes a sent day as `submittedOn` and clears one through `submittedAt`.
          ...(changed("submittedOn") ? {
            seen: originalVersion,
            ...(text("submittedOn") ? { submittedOn: text("submittedOn") } : { submittedAt: null }),
          } : {}),
        }),
      });

      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        throw new Error(payload.error || "The changes were not saved. Try again.");
      }

      setOpen(false);
      router.refresh();
    } catch (submitError) {
      setError(describeRequestFailure(submitError, "save the changes"));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <>
      {awardNote}
      <form ref={focus.formRef} onKeyDown={focus.onKeyDown} onSubmit={save} className="mt-3 grid gap-3 rounded-[0.5rem] border border-border/70 bg-background/80 p-3 sm:grid-cols-2">
        {fields.map((field) => {
          const id = idOf(field.key);
          const meetingDay = field.key === "meetingAt" && dateOnly;
          const resubmitBy = returned && field.key === "dueDate";
          const savedDate = resubmitBy ? formatWorkDeadlineDate(values.dueDate) : null;
          const set = (value: string) => setDraft((current) => ({ ...current, [field.key]: value }));
          return (
            <div key={field.key} className={field.kind === "area" || field.key === "title" ? "space-y-1 sm:col-span-2" : "space-y-1"}>
              <label htmlFor={id} className="text-label font-medium text-muted-foreground">
                {meetingDay ? "Meeting date" : resubmitBy ? "Resubmit by" : field.label}
                {field.kind === "datetime" && !meetingDay ? ` (${workspaceZoneLabel(calendar)})` : null}
              </label>
              {field.kind === "area" ? (
                <Textarea id={id} rows={field.key === "notes" ? 6 : 3} maxLength={field.maxLength} value={draft[field.key] ?? ""} disabled={isSaving} onChange={(event) => set(event.target.value)} />
              ) : field.kind === "severity" ? (
                <select id={id} className="module-select" value={draft[field.key] ?? ""} disabled={isSaving} onChange={(event) => set(event.target.value)}>
                  {SEVERITIES.map((severity) => (
                    <option key={severity} value={severity}>
                      {severity[0].toUpperCase() + severity.slice(1)}
                    </option>
                  ))}
                </select>
              ) : field.kind === "award" ? (
                <select id={id} className="module-select" value={draft[field.key] ?? ""} disabled={isSaving} onChange={(event) => set(event.target.value)}>
                  <option value="">No award</option>
                  {awards.map((award) => (
                    <option key={award.id} value={award.id}>
                      {award.title}
                    </option>
                  ))}
                </select>
              ) : (
                <Input
                  id={id}
                  type={field.kind === "date" || meetingDay ? "date" : field.kind === "datetime" ? "datetime-local" : "text"}
                  maxLength={field.maxLength}
                  // A later day already on record does not hold up a change to another field.
                  max={field.outcome && changed(field.key) ? today ?? browserToday() : undefined}
                  value={field.key === "meetingAt" && !dateOnly && isDateOnly(draft.meetingAt) ? "" : draft[field.key] ?? ""}
                  disabled={isSaving}
                  aria-describedby={resubmitBy ? `${id}-note` : undefined}
                  onChange={(event) => set(event.target.value)}
                  {...refusal.propsFor(field.key)}
                />
              )}
              {field.key === "meetingAt" ? (
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={dateOnly} disabled={isSaving} onChange={({ target }) => {
                    setDateOnly(target.checked);
                    const current = text("meetingAt");
                    if (target.checked) set(current.split("T")[0]);
                  }} />
                  Date only
                </label>
              ) : null}
              {refusal.noteFor(field.key)}
              {/* submittalDeadline tracks no date on a returned packet, so the form says nothing will follow it up. */}
              {resubmitBy ? (
                <p id={`${id}-note`} className="text-xs text-muted-foreground">
                  {savedDate ? `Saved date: ${savedDate}. Leave blank to keep it. ` : null}No reminder is sent for this date.
                </p>
              ) : null}
            </div>
          );
        })}
        <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
          <Button type="submit" size="sm" disabled={isSaving}>
            {isSaving ? (
              <span className="inline-flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                Saving…
              </span>
            ) : (
              "Save changes"
            )}
          </Button>
          <Button type="button" variant="ghost" size="sm" disabled={isSaving} onClick={() => setOpen(false)}>
            Cancel
          </Button>
        </div>
        {error ? (
          <p role="alert" className="text-xs text-destructive sm:col-span-2">
            {error}
          </p>
        ) : null}
      </form>
    </>
  );
}
