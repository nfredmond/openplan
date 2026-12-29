"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { canAccessWorkspaceAction, normalizeWorkspaceRole } from "@/lib/auth/role-matrix";
import {
  DECISION_AFTER_CLOSING_NOTE,
  GRANT_DEADLINE_FIELDS,
  GrantDeadlineEntryError,
  decisionFallsAfterClosing,
  formatDeadline,
  fundingOpening,
  grantDeadlineDraft,
  grantDeadlinePatch,
  type GrantDeadlineDraft,
  type RecordedGrantDeadlines,
} from "@/lib/grants/deadline-edit";
import { UTC_TIME_ZONE, workspaceZoneLabel, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";

type Props = RecordedGrantDeadlines & {
  opportunityId: string;
  workspaceId: string;
  /**
   * The workspace's calendar. The dates are shown and entered on its clock,
   * or on UTC without one, as the card prints them. They were read on the
   * browser's, so a 5 p.m. close corrected from two zones west saved as 7 p.m.
   */
  calendar: WorkspaceCalendar | null;
  /** The saved decision. Once an application is in, the decision date is the funder's and may follow closing. */
  decisionState?: string | null;
};

/** One record at one set of saved dates, on one clock. */
function snapshotOf(record: Pick<Props, "opportunityId" | "workspaceId" | "calendar">, dates: RecordedGrantDeadlines) {
  return JSON.stringify([record.opportunityId, record.workspaceId, dates.opensAt, dates.closesAt, dates.decisionDueAt, record.calendar?.timeZone]);
}

export function FundingOpportunityDeadlineEditor(props: Props) {
  const record = `${props.workspaceId}/${props.opportunityId}`;
  const snapshot = snapshotOf(props, props);
  const [current, setCurrent] = useState({ record, snapshot });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [recorded, setRecorded] = useState<RecordedGrantDeadlines | null>(null);
  // The page refresh that follows a save brings the saved dates back as a new
  // snapshot. The confirmation belongs to both, so it does not vanish with the old one.
  const [saved, setSaved] = useState<{ snapshots: string[]; message: string } | null>(null);
  // Another record starts over. The same one refreshed keeps an open form: its
  // dates take over from the last save, and the form keeps what was typed.
  if (current.snapshot !== snapshot) {
    setCurrent({ record, snapshot });
    setRecorded(null);
    if (current.record !== record) {
      setOpen(false);
      setBusy(false);
    }
  }
  // Closing the form removes the button that had focus, so hand it to the summary.
  const summary = useRef<HTMLElement>(null);
  const close = () => {
    setOpen(false);
    summary.current?.focus();
  };
  return (
    <>
      <details className="mt-4" open={open}>
        <summary ref={summary} className="cursor-pointer text-sm font-semibold text-foreground" onClick={(event) => {
          event.preventDefault();
          if (!busy) { setSaved(null); setOpen(!open); }
        }}>Edit recorded dates</summary>
        {open ? <DeadlineForm key={record} {...props} {...recorded} onBusy={setBusy} onCancel={close} onSaved={(values) => {
          setRecorded(values); setBusy(false); close();
          setSaved({
            snapshots: [snapshot, snapshotOf(props, values)],
            message: decisionFallsAfterClosing(grantDeadlineDraft(values, props.calendar?.timeZone ?? UTC_TIME_ZONE), props.decisionState)
              ? `Recorded dates saved. ${DECISION_AFTER_CLOSING_NOTE}`
              : "Recorded dates saved.",
          });
        }} /> : null}
      </details>
      {saved?.snapshots.includes(snapshot) ? <p role="status" className="mt-3 text-sm text-emerald-700 dark:text-emerald-300">{saved.message}</p> : null}
    </>
  );
}

/** A box the planner changed: what it holds, and the saved date it started from. */
type DeadlineEdit = { text: string; was: string | null; incomplete: boolean };
type DeadlineEdits = Partial<Record<keyof RecordedGrantDeadlines, DeadlineEdit>>;

/**
 * The dates the form stands on. A changed box keeps the saved date it started
 * from, so a refresh cannot pass off a colleague's save as the one replaced.
 * The rest follow the page.
 */
function formDates(page: RecordedGrantDeadlines, edits: DeadlineEdits, timeZone: string) {
  const recorded: RecordedGrantDeadlines = { opensAt: page.opensAt, closesAt: page.closesAt, decisionDueAt: page.decisionDueAt };
  for (const { name } of GRANT_DEADLINE_FIELDS) if (edits[name]) recorded[name] = edits[name].was;
  let shown: GrantDeadlineDraft = { opensAt: "", closesAt: "", decisionDueAt: "" };
  let unreadable: string | null = null;
  try {
    shown = grantDeadlineDraft(recorded, timeZone);
  } catch (error) {
    unreadable = error instanceof Error ? error.message : "Recorded dates could not be read.";
  }
  const draft = { ...shown };
  for (const { name } of GRANT_DEADLINE_FIELDS) draft[name] = edits[name]?.text ?? shown[name];
  return { recorded, shown, draft, unreadable };
}

function DeadlineForm({ opportunityId, workspaceId, calendar: pageCalendar, opensAt, closesAt, decisionDueAt, decisionState, onBusy, onCancel, onSaved }: Props & {
  onBusy: (busy: boolean) => void;
  onCancel: () => void;
  onSaved: (recorded: RecordedGrantDeadlines) => void;
}) {
  const router = useRouter();
  const alive = useRef(true);
  // Typed times are read on the clock they were typed on, whatever the page brings next.
  const [typed, setTyped] = useState<{ calendar: WorkspaceCalendar | null; edits: DeadlineEdits } | null>(null);
  const calendar = typed ? typed.calendar : pageCalendar;
  const edits = typed?.edits ?? {};
  const changed = typed !== null;
  const timeZone = calendar?.timeZone ?? UTC_TIME_ZONE;
  const zoneLabel = workspaceZoneLabel(calendar);
  const { recorded, shown, draft, unreadable } = formDates({ opensAt, closesAt, decisionDueAt }, edits, timeZone);
  useLeaveWarning(changed);
  const [saveError, setError] = useState<string | null>(null);
  const error = unreadable ?? saveError;
  // The box the message is about, when it is about one.
  const [errorField, setErrorField] = useState<keyof RecordedGrantDeadlines | null>(null);
  const fieldId = (name: string) => `grant-deadline-${opportunityId}-${name}`;
  const [permission, setAccess] = useState<"checking" | "write" | "readOnly" | "unavailable">("checking");
  const access = unreadable ? "unavailable" : permission;
  const [saving, setSaving] = useState(false);

  function enter(name: keyof RecordedGrantDeadlines, text: string, incomplete: boolean) {
    const next = { ...edits };
    if (text === shown[name] && !incomplete) delete next[name];
    else next[name] = { text, was: recorded[name], incomplete };
    setTyped(Object.keys(next).length > 0 ? { calendar, edits: next } : null);
    setError(null); setErrorField(null);
  }

  useEffect(() => {
    alive.current = true;
    let cancelled = false;
    if (!unreadable) void (async () => {
      try {
        const response = await fetch("/api/workspaces/current", { cache: "no-store" });
        const body = await response.json().catch(() => null) as { workspaceId?: unknown; role?: unknown; error?: unknown } | null;
        if (!response.ok) throw new Error(typeof body?.error === "string" ? body.error : "Workspace permissions could not be read. Reopen the editor to try again.");
        if (body?.workspaceId !== workspaceId) throw new Error("This opportunity belongs to a different workspace. Reload its Grants page before editing.");
        const role = typeof body.role === "string" ? normalizeWorkspaceRole(body.role) : null;
        if (!role) throw new Error("Workspace permissions could not be read. Reopen the editor to try again.");
        if (!cancelled && alive.current) setAccess(canAccessWorkspaceAction("programs.write", role) ? "write" : "readOnly");
      } catch (cause) {
        if (!cancelled && alive.current) { setAccess("unavailable"); setError(cause instanceof Error ? cause.message : "Workspace permissions could not be read."); }
      }
    })();
    return () => { cancelled = true; alive.current = false; };
  }, [unreadable, workspaceId]);

  async function save() {
    if (access !== "write" || saving) return;
    setError(null); setErrorField(null);
    try {
      const incomplete = GRANT_DEADLINE_FIELDS.find(({ name }) => edits[name]?.incomplete);
      if (incomplete) throw new GrantDeadlineEntryError(incomplete.name, "Complete the date and time, or clear the whole field.");
      const patch = grantDeadlinePatch(recorded, draft, timeZone);
      if (Object.keys(patch).length === 0) return;
      setSaving(true); onBusy(true);
      const response = await fetch(`/api/funding-opportunities/${encodeURIComponent(opportunityId)}`, {
        method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...patch, replaces: recorded }),
      });
      const body = await response.json().catch(() => null) as { error?: unknown; opportunity?: { id?: unknown; workspace_id?: unknown; cadence_label?: string | null; summary?: string | null; opens_at?: unknown; closes_at?: unknown; decision_due_at?: unknown } } | null;
      if (!alive.current) return;
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) setAccess("readOnly");
        throw new Error(typeof body?.error === "string" ? body.error : "Recorded dates could not be saved. Your entries remain here.");
      }
      const row = body?.opportunity;
      if (row?.id !== opportunityId || row.workspace_id !== workspaceId ||
        !(row.opens_at === null || typeof row.opens_at === "string") ||
        !(row.closes_at === null || typeof row.closes_at === "string") ||
        !(row.decision_due_at === null || typeof row.decision_due_at === "string")) {
        throw new Error("Saved dates could not be confirmed for this opportunity. Your entries remain here.");
      }
      const saved = { opensAt: fundingOpening({ ...row, opens_at: row.opens_at }), closesAt: row.closes_at, decisionDueAt: row.decision_due_at };
      grantDeadlineDraft(saved, timeZone);
      router.refresh(); onSaved(saved);
    } catch (cause) {
      if (!alive.current) return;
      setError(cause instanceof Error ? cause.message : "The save could not be confirmed. Your entries remain here.");
      if (cause instanceof GrantDeadlineEntryError) {
        setErrorField(cause.field);
        document.getElementById(fieldId(cause.field))?.focus();
      }
    } finally {
      if (alive.current) { setSaving(false); onBusy(false); }
    }
  }

  return (
    <div className="mt-3 space-y-3 rounded-[0.5rem] border border-border p-4">
      <p className="text-sm text-muted-foreground">Check the funder’s notice for official deadlines. A repeated hour uses its first occurrence.</p>
      <dl className="space-y-1 text-sm">
        <div><dt className="font-semibold">Saved application opening</dt><dd className="break-words">{opensAt ? formatDeadline(opensAt, "opens", timeZone) : "Not set"}</dd></div>
        <div><dt className="font-semibold">Saved application closing</dt><dd className="break-words">{closesAt ? formatDeadline(closesAt, "closes", timeZone) : "Not set"}</dd></div>
        <div><dt className="font-semibold">Saved grant decision</dt><dd className="break-words">{decisionDueAt ? formatDeadline(decisionDueAt, "decision", timeZone) : "Not set"}</dd></div>
      </dl>
      {access === "checking" ? <p role="status">Checking your permission to edit dates.</p> : null}
      {access === "readOnly" ? <p role="status">Your current access does not allow date changes.</p> : null}
      <div className="grid gap-3 md:grid-cols-2">
        {GRANT_DEADLINE_FIELDS.map(({ name, label }) => (
          <div key={name} className="min-w-0 space-y-1.5">
            <label htmlFor={fieldId(name)} className="text-sm font-semibold">{label} ({zoneLabel})</label>
            <Input id={fieldId(name)} type="datetime-local" step="60" value={draft[name]}
              aria-invalid={errorField === name || undefined} aria-describedby={errorField === name ? `${fieldId(name)}-error` : undefined}
              disabled={access !== "write" || saving} onChange={(event) => enter(name, event.target.value, event.target.validity.badInput)} />
            {error && errorField === name ? <p id={`${fieldId(name)}-error`} role="alert" className="break-words text-sm text-destructive">{error}</p> : null}
          </div>
        ))}
      </div>
      {decisionFallsAfterClosing(draft, decisionState) ? <p role="status" className="text-sm font-semibold text-amber-800 dark:text-amber-200">{DECISION_AFTER_CLOSING_NOTE}</p> : null}
      {error && !errorField ? <p role="alert" className="break-words text-sm text-destructive">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={access !== "write" || saving || !changed} onClick={() => void save()}>{saving ? "Saving dates…" : "Save dates"}</Button>
        <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}
