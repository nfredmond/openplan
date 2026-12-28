"use client";

import { useEffect, useRef, useState } from "react";
import { validTimeZone } from "@/lib/work/deadlines";
import { formatDeadline } from "@/lib/grants/page-helpers";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { canAccessWorkspaceAction, normalizeWorkspaceRole } from "@/lib/auth/role-matrix";
import {
  DECISION_AFTER_CLOSING_NOTE,
  GRANT_DEADLINE_FIELDS,
  browserDeadlineTimeZone,
  decisionFallsAfterClosing,
  grantDeadlineDraft,
  grantDeadlinePatch,
  type RecordedGrantDeadlines,
} from "@/lib/grants/deadline-edit";

type Props = RecordedGrantDeadlines & {
  opportunityId: string;
  workspaceId: string;
  /** The saved decision. Once an application is in, the decision date is the funder's and may follow closing. */
  decisionState?: string | null;
};

/** One record at one saved pair of dates. */
function sessionOf(record: Pick<Props, "opportunityId" | "workspaceId">, dates: RecordedGrantDeadlines) {
  return JSON.stringify([record.opportunityId, record.workspaceId, dates.closesAt, dates.decisionDueAt]);
}

export function FundingOpportunityDeadlineEditor(props: Props) {
  const session = sessionOf(props, props);
  const [current, setCurrent] = useState(session);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [recorded, setRecorded] = useState<RecordedGrantDeadlines | null>(null);
  // The page refresh that follows a save brings the saved dates back as a new
  // session. The confirmation belongs to both, so it does not vanish with the old one.
  const [saved, setSaved] = useState<{ sessions: string[]; message: string } | null>(null);
  // A changed record or refreshed date snapshot starts a separate editing session.
  if (current !== session) {
    setCurrent(session);
    setOpen(false);
    setBusy(false);
    setRecorded(null);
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
        {open ? <DeadlineForm key={session} {...props} {...recorded} onBusy={setBusy} onCancel={close} onSaved={(values) => {
          setRecorded(values); setBusy(false); close();
          setSaved({
            sessions: [session, sessionOf(props, values)],
            message: decisionFallsAfterClosing(values, props.decisionState)
              ? `Recorded dates saved. ${DECISION_AFTER_CLOSING_NOTE}`
              : "Recorded dates saved.",
          });
        }} /> : null}
      </details>
      {saved?.sessions.includes(session) ? <p role="status" className="mt-3 text-sm text-emerald-700 dark:text-emerald-300">{saved.message}</p> : null}
    </>
  );
}

function DeadlineForm({ opportunityId, workspaceId, closesAt, decisionDueAt, decisionState, onBusy, onCancel, onSaved }: Props & {
  onBusy: (busy: boolean) => void;
  onCancel: () => void;
  onSaved: (recorded: RecordedGrantDeadlines) => void;
}) {
  const router = useRouter();
  const alive = useRef(true);
  const [initial] = useState(() => {
    try {
      const zone = browserDeadlineTimeZone();
      if (!zone) throw new Error("The browser time zone could not be read. Reopen the editor to try again.");
      return { zone, draft: grantDeadlineDraft({ closesAt, decisionDueAt }, zone), error: null };
    } catch (error) {
      return { zone: null, draft: { closesAt: "", decisionDueAt: "" }, error: error instanceof Error ? error.message : "Recorded dates could not be read." };
    }
  });
  const [draft, setDraft] = useState(initial.draft);
  const [error, setError] = useState<string | null>(initial.error);
  const [access, setAccess] = useState<"checking" | "write" | "readOnly" | "unavailable">(initial.error ? "unavailable" : "checking");
  const [saving, setSaving] = useState(false);
  const [badInput, setBadInput] = useState({ closesAt: false, decisionDueAt: false });

  useEffect(() => {
    alive.current = true;
    let cancelled = false;
    if (initial.zone) void (async () => {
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
  }, [initial.zone, workspaceId]);

  async function save() {
    if (access !== "write" || saving || !initial.zone) return;
    setError(null);
    try {
      if (browserDeadlineTimeZone() !== initial.zone) throw new Error("The browser time zone changed. Cancel and reopen before saving dates.");
      if (Object.values(badInput).some(Boolean)) throw new Error("Complete the local date and time, or clear the whole field.");
      const patch = grantDeadlinePatch({ closesAt, decisionDueAt }, draft, initial.zone);
      if (Object.keys(patch).length === 0) return;
      setSaving(true); onBusy(true);
      const response = await fetch(`/api/funding-opportunities/${encodeURIComponent(opportunityId)}`, {
        method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(patch),
      });
      const body = await response.json().catch(() => null) as { error?: unknown; opportunity?: { id?: unknown; workspace_id?: unknown; closes_at?: unknown; decision_due_at?: unknown } } | null;
      if (!alive.current) return;
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) setAccess("readOnly");
        throw new Error(typeof body?.error === "string" ? body.error : "Recorded dates could not be saved. Your entries remain here.");
      }
      const row = body?.opportunity;
      if (row?.id !== opportunityId || row.workspace_id !== workspaceId ||
        !(row.closes_at === null || typeof row.closes_at === "string") ||
        !(row.decision_due_at === null || typeof row.decision_due_at === "string")) {
        throw new Error("Saved dates could not be confirmed for this opportunity. Your entries remain here.");
      }
      const recorded = { closesAt: row.closes_at, decisionDueAt: row.decision_due_at };
      grantDeadlineDraft(recorded, initial.zone);
      router.refresh(); onSaved(recorded);
    } catch (cause) {
      if (alive.current) setError(cause instanceof Error ? cause.message : "The save could not be confirmed. Your entries remain here.");
    } finally {
      if (alive.current) { setSaving(false); onBusy(false); }
    }
  }

  const changed = GRANT_DEADLINE_FIELDS.some(({ name }) => draft[name] !== initial.draft[name]);
  return (
    <div className="mt-3 space-y-3 rounded-[0.5rem] border border-border p-4">
      <p className="text-sm text-muted-foreground">Check the funder’s notice for official deadlines.</p>
      <p className="text-sm">Browser time zone: {validTimeZone(initial.zone) ?? "unavailable"}. Enter local times. A repeated hour uses its first occurrence.</p>
      <dl className="space-y-1 text-sm">
        <div><dt className="font-semibold">Saved application closing</dt><dd className="break-words">{closesAt ? formatDeadline(closesAt, "closes", initial.zone ?? "UTC") : "Not recorded"}</dd></div>
        <div><dt className="font-semibold">Saved grant decision</dt><dd className="break-words">{decisionDueAt ? formatDeadline(decisionDueAt, "decision", initial.zone ?? "UTC") : "Not recorded"}</dd></div>
      </dl>
      {access === "checking" ? <p role="status">Checking your permission to edit dates.</p> : null}
      {access === "readOnly" ? <p role="status">Your current access does not allow date changes.</p> : null}
      <div className="grid gap-3 md:grid-cols-2">
        {GRANT_DEADLINE_FIELDS.map(({ name, label }) => (
          <div key={name} className="min-w-0 space-y-1.5">
            <label htmlFor={`grant-deadline-${opportunityId}-${name}`} className="text-sm font-semibold">{label}</label>
            <Input id={`grant-deadline-${opportunityId}-${name}`} type="datetime-local" step="60" value={draft[name]}
              disabled={access !== "write" || saving} onChange={(event) => {
                setDraft({ ...draft, [name]: event.target.value });
                setBadInput({ ...badInput, [name]: event.target.validity.badInput }); setError(null);
              }} />
          </div>
        ))}
      </div>
      {decisionFallsAfterClosing(draft, decisionState) ? <p role="status" className="text-sm font-semibold text-amber-800 dark:text-amber-200">{DECISION_AFTER_CLOSING_NOTE}</p> : null}
      {error ? <p role="alert" className="break-words text-sm text-destructive">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={access !== "write" || saving || !changed} onClick={() => void save()}>{saving ? "Saving dates…" : "Save dates"}</Button>
        <Button type="button" variant="outline" disabled={saving} onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}
