"use client";
import { createContext, useCallback, useContext, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { z } from "zod";
import { useKeptDraft } from "@/lib/ui/use-kept-draft";
import { actualCommandSchema, allocationSchema, managementCommandSchema, newReportingPeriod, type ActualCommand, type ManagementCommand, type ReportingPeriod } from "@/lib/programs/work-program/reporting";
import { reimbursementCommandSchema, type ReimbursementClaim, type ReimbursementCommand } from "@/lib/programs/work-program/reimbursement";
import { closeoutAssessmentSchema, closeoutCommandSchema, type CloseoutAssessment, type CloseoutCommand } from "@/lib/programs/work-program/closeout";
import type { ReportingData } from "./actual-entry";

export type PendingSave<T> = { submitted?: T; staffAuthor?: string; other?: T } | null;
const blankRate = { staffId: "", startsOn: "", endsOn: "", hourlyCost: "", sourceReference: "" };
const actionNote = z.strictObject({
  text: z.string(),
  editedAfter: z.string().uuid().optional(), // Read older backups without inferring a fresh edit.
  needsEdit: z.boolean().optional(),
  submission: z.strictObject({ requestId: z.string().uuid(), action: z.string(), version: z.union([z.string(), z.number()]) }).optional(),
});
const reconciliation = z.strictObject({
  reportId: z.string().uuid(), sourceHash: z.string().regex(/^[a-f0-9]{64}$/), version: z.number().int().nonnegative(),
  requestId: z.string().uuid().optional(),
  reviewOnly: z.boolean().optional(),
  assessment: z.custom<CloseoutAssessment>(raw => {
    // An unfinished amount, empty payment picker or long note is still editable.
    const result = closeoutAssessmentSchema.safeParse(raw);
    return result.success || result.error.issues.every(issue =>
      issue.code === "custom" || issue.code === "invalid_format" || issue.code === "too_big");
  }),
});
// A refused command can fail validation. Keep it as text for copying only,
// never as an editable record or a command to retry.
const financialCopy = z.strictObject({
  requestId: z.string(), packet: z.boolean(), label: z.string(), text: z.string(), staffAuthor: z.string().optional(),
});
type Drafts = {
  refused: z.infer<typeof financialCopy>[];
  pendingReporting: PendingSave<ActualCommand | ManagementCommand>;
  pendingPacket: PendingSave<ReimbursementCommand>;
  pendingCloseout: PendingSave<CloseoutCommand>;
  staffEntry: ActualCommand;
  managerEntry: ActualCommand;
  periodEditor: { period: ReportingPeriod; saved: ReportingPeriod | null; cutoff: string | null; copiedFrom: string | null };
  rate: { fields: typeof blankRate; requestId?: string };
  packet: ReimbursementClaim;
  actionNotes: Record<string, z.infer<typeof actionNote>>;
  closeoutReport: string;
  reconciliations: z.infer<typeof reconciliation>[];
};
type ByOwner = Record<string, Partial<Drafts>>;
const DraftContext = createContext<{ owner: string; draft?: Partial<Drafts>; update: Dispatch<SetStateAction<ByOwner>> } | null>(null);

// A draft may be incomplete or refused. Preserve its raw fields independently
// of the immutable command, even if another tab takes the shared storage slot.
const rateFields = z.strictObject({
  staffId: z.string(), startsOn: z.string(), endsOn: z.string(), hourlyCost: z.string(), sourceReference: z.string(),
});
const rateCopy = z.strictObject({
  fields: rateFields, requestId: z.string().uuid().optional(),
  submitted: rateFields.extend({ kind: z.literal("rate"), requestId: z.string().uuid(), rateId: z.string().uuid() }).optional(),
});
type BackupProps = {
  owner: string; draft?: Partial<Drafts>; update: Dispatch<SetStateAction<ByOwner>>; visible: boolean;
};
function RateBackup({ owner, draft, update, visible }: BackupProps) {
  const rate = draft?.rate;
  const command = draft?.pendingReporting?.submitted;
  const submitted = command?.kind === "rate" ? command : undefined;
  const copy = rate && (submitted || Object.values(rate.fields).some(Boolean)) ? { ...rate, submitted } : null;
  const kept = useKeptDraft(`owp-rate:${owner}`, copy, raw => {
    if (!rateCopy.safeParse(raw).success) return;
    // Keep the original request field order for exact replay.
    const { submitted, ...rate } = raw as z.infer<typeof rateCopy>;
    update(all => all[owner]?.rate ? all : {
      ...all, [owner]: { ...all[owner], rate, ...(submitted && { pendingReporting: { submitted } }) },
    });
  }, { exclusive: true });
  return visible && copy && !kept ? <p role="alert">This browser could not update the rate draft. Keep this tab open and copy your edits before reloading.</p> : null;
}

// Validate commands separately from editable fields. Parsing the command
// itself would normalize amounts, trim evidence and change field order.
function rawCommand<T>(validator: z.ZodType<T>) {
  return z.custom<T>(raw => validator.safeParse(raw).success).optional().catch(undefined);
}
// A refused staff entry can have unfinished fields. Check its shape and
// exclude all management fields without requiring it to pass save validation.
const staffTime = actualCommandSchema.extend({
  kind: z.literal("labor"), status: z.literal("draft"), basis: z.literal("unvalued"),
  entryDate: z.string(), sourceKey: z.string(), sourceReference: z.string(), description: z.string(),
  hours: z.string().nullable(), correctionNote: z.string(),
  allocations: z.array(allocationSchema.extend({ elementId: z.string(), share: z.number() })),
  amount: z.null(), rateId: z.null(), timeEntryId: z.null(), spendEntryId: z.null(),
  openingStart: z.null(), openingEnd: z.null(), openingBasis: z.literal(""),
  reconciliationNote: z.literal(""), linkedRecordReference: z.literal(""),
});
const decisionCopy = z.strictObject({
  actionNotes: z.record(z.string(), actionNote).optional(),
  // Tabs opened before the upgrade kept one draft.
  reconciliation: z.union([z.array(reconciliation), reconciliation.transform(value => [value])]).nullish(),
  refused: z.array(financialCopy).optional(),
  staffAuthor: z.string().optional(),
  reporting: rawCommand(z.union([managementCommandSchema, actualCommandSchema, staffTime])),
  packet: rawCommand(reimbursementCommandSchema),
  closeout: rawCommand(closeoutCommandSchema),
});
function DecisionBackup({ owner, draft, update, visible }: BackupProps) {
  // Never adopt another tab's pending command as this editor's submission.
  const reporting = draft?.pendingReporting?.submitted;
  const packet = draft?.pendingPacket?.submitted;
  const copy = {
    actionNotes: draft?.actionNotes, reconciliation: draft?.reconciliations,
    refused: draft?.refused,
    staffAuthor: draft?.pendingReporting?.staffAuthor,
    reporting: reporting?.kind === "rate" ? undefined : reporting,
    packet,
    closeout: draft?.pendingCloseout?.submitted,
  };
  const dirty = copy.refused?.length || copy.reporting || copy.packet || copy.closeout || copy.reconciliation?.length ||
    Object.values(copy.actionNotes ?? {}).some(note => note.text);
  const kept = useKeptDraft(`owp-decisions:${owner}`, dirty ? copy : null, raw => {
    const result = decisionCopy.safeParse(raw);
    if (!result.success) return;
    const { actionNotes, reconciliation, reporting, staffAuthor, packet, closeout, refused } = result.data;
    // A full tab can retain a keystroke but miss both submission and
    // settlement. Unbound text alone cannot authorize a decision on reload.
    for (const note of Object.values(actionNotes ?? {})) {
      if (!note.submission) note.needsEdit = true;
    }
    update(all => ({ ...all, [owner]: {
      ...all[owner], actionNotes, refused, reconciliations: reconciliation ?? [],
      closeoutReport: closeout?.reportId ?? reconciliation?.[0]?.reportId ?? "",
      ...(reporting && { pendingReporting: { submitted: reporting, staffAuthor } }),
      ...(packet && { pendingPacket: { submitted: packet } }),
      ...(closeout && { pendingCloseout: { submitted: closeout } }),
    } }));
  }, { exclusive: true });
  return visible && dirty && !kept ? <p role="alert">This browser could not update the review notes, reconciliation or financial drafts. Keep this tab open and copy your edits before reloading.</p> : null;
}

/** Only a fresh authorized history read mounts the private editors. Keep the
 * backup active for late receipts even while another owner is selected. */
export function ReportingDrafts({ owner, children }: { owner: string; children: ReactNode }) {
  const [drafts, update] = useState<ByOwner>({});
  const owners = [owner, ...Object.keys(drafts).filter(id => id !== owner)];
  return <DraftContext.Provider value={{ owner, draft: drafts[owner], update }}>
    {owners.map(id => <RateBackup key={id} owner={id} draft={drafts[id]} update={update} visible={owner === id}/>)}
    {owners.map(id => <DecisionBackup key={id} owner={id} draft={drafts[id]} update={update} visible={owner === id}/>)}
    {children}
  </DraftContext.Provider>;
}

export const periodActions = {
  review: "Freeze report for review", return: "Return for changes", issue: "Issue reviewed report", correct: "Start corrected version",
};
export const packetActions = {
  review: "Freeze packet for review", submit: "Record that it was sent", return: "Record return for correction", accept: "Record that it was accepted",
};
export const closeoutActions = {
  approve: "Save reconciliation approval", reopen: "Reopen approved reconciliation",
  close_period: "Close accounting period", reopen_period: "Reopen accounting period",
};
export function closeoutVersion(version: number, closure: number) {
  return `${version}, period decision ${closure}`;
}

export type ReportingCommand = ActualCommand | ManagementCommand | ReimbursementCommand | CloseoutCommand;

export function ownStaffTime(command: unknown, data: ReportingData, userId: string) {
  if (data.canManage !== false || !data.ownTime) return false;
  const result = staffTime.safeParse(command);
  if (!result.success) return false;
  const { staffId, entryId, expectedVersion, contractId } = result.data;
  return data.staff.some(s => s.id === staffId && s.active && s.user_id === userId) &&
    (expectedVersion ? data.ownTime.some(row =>
      row.entryId === entryId && row.staffId === staffId && row.contractId === contractId) : contractId === null);
}

export function useRefusedDrafts(userId: string) {
  const [copies, update] = useReportingDraft("refused", []);
  function keep(command: ReportingCommand, staffAuthor?: string) {
    const label = "entryId" in command ? "Actual work" : command.kind === "rate" ? "Cost rate" :
      command.kind === "period" ? "Reporting period" : "draft" in command ? "Reimbursement packet" : null;
    if (!label) return;
    const version = "expectedVersion" in command && command.expectedVersion ? `based on version ${command.expectedVersion}` : "before first save";
    const copy = { staffAuthor, requestId: command.requestId, packet: "claimId" in command, label: `${label} · ${version}`, text: JSON.stringify(command, null, 2) };
    update(current => current.some(item => item.text === copy.text) ? current : [...current, copy]);
  }
  function earlier(history: "packet" | ReportingData) {
    return copies.filter(copy => {
      if (history === "packet") return copy.packet;
      if (copy.packet) return false;
      if (history.canManage === true) return copy.staffAuthor === undefined || copy.staffAuthor === userId;
      if (copy.staffAuthor !== userId) return false;
      try { return ownStaffTime(JSON.parse(copy.text), history, userId); }
      catch { return false; }
    }).map((copy, index) =>
      <details key={`${copy.requestId}:${index}`} className="min-w-0 rounded-lg border p-3 text-sm">
        <summary className="cursor-pointer font-semibold">Earlier financial draft · {copy.label}</summary>
        <p>Check this refused request against the current records before copying any amounts or notes.</p>
        <textarea aria-label="Earlier financial draft" className="w-full font-mono" rows={10} readOnly value={copy.text}/>
        <button type="button" className="underline" onClick={() => update(current => current.filter(item => item !== copy))}>Discard this copy</button>
      </details>);
  }
  return { keep, earlier };
}

// A restored request can belong to a different selection. Only the command
// identifies its evidence. Approval and reopening carry no period version.
function decision(command: Exclude<Extract<ReportingCommand, { note: string }>, { kind: "period" }>) {
  const version = command.expectedVersion;
  if ("periodId" in command) return { scope: `period:${command.periodId}`, action: periodActions[command.kind], version };
  if ("claimId" in command) return { scope: `claim:${command.claimId}`, action: packetActions[command.kind], version };
  return {
    scope: `closeout:${command.reportId}:${command.sourceHash}`, action: closeoutActions[command.kind],
    version: "expectedClosureVersion" in command ? closeoutVersion(version, command.expectedClosureVersion) : version,
  };
}

/** Closeout notes can authorize a specific reconciliation, so even unsent
 * text stays with that version. A receipt retires only its own submission. */
export function useActionNote(scope: string, version: string | number, reportScope?: string) {
  const [notes, update] = useReportingDraft("actionNotes", {});
  const key = `${scope}:${version}`;
  const editKey = reportScope ? `${key}:draft` : scope;
  const submitted = notes[editKey] ? undefined : notes[key];
  const note = notes[editKey]?.text ?? submitted?.text ?? "";
  function replace(entry: Drafts["actionNotes"][string]) {
    update(current => {
      const next = { ...current };
      const prior = current[key];
      if (prior?.submission) next[`${scope}:earlier:${prior.submission.requestId}`] = prior;
      delete next[key];
      delete next[editKey];
      next[entry.submission ? key : editKey] = entry;
      return next;
    });
  }
  function setNote(text: string) {
    replace({ text });
  }
  function available(action: string) {
    return !!note.trim() && !notes[editKey]?.needsEdit && (!submitted || submitted.submission?.action === action);
  }
  function startAction(action: string) {
    const requestId = crypto.randomUUID();
    replace({ text: note, submission: { requestId, action, version } });
    return requestId;
  }
  function settleNote(command: ReportingCommand, outcome: "saved" | "refused") {
    if (!("note" in command) || command.kind === "period" || typeof command.note !== "string") return;
    const { scope, action, version } = decision(command);
    const matches = (key: string) => key === `${scope}:${version}` ||
      (typeof version === "number" && "sourceHash" in command && key.startsWith(`${scope}:${version}, period decision `));
    const { requestId, note: text } = command;
    update(current => {
      const next = { ...current };
      // Keep an unchanged submission editable for the same action only.
      // After an edit, retain its original separately for review and copying.
      const id = Object.keys(current).find(id => {
        const { submission, text: original } = current[id];
        return submission?.requestId === requestId && submission.action === action && original === text &&
          (matches(id) || id === `${scope}:earlier:${requestId}`);
      });
      if (id) delete next[id];
      if (outcome === "refused") {
        next[id && matches(id) ? id : `${scope}:earlier:${requestId}`] = { text, submission: { requestId, action, version } };
      }
      return next;
    });
  }
  const previous = <>
    {notes[editKey]?.needsEdit && <p className="text-sm">This draft may predate the last save. Edit it before choosing an action.</p>}
    {submitted?.submission && <p className="text-sm">This note is for “{submitted.submission.action}”. Edit the note before choosing another action.</p>}
    {Object.entries(notes).map(([id, entry]) =>
      entry.text && id !== editKey && entry !== submitted && id.startsWith((reportScope ?? scope) + ":") && <details key={id} className="text-sm">
        <summary>Earlier note{entry.submission && ` for “${entry.submission.action}” · version ${entry.submission.version}`}</summary>
        <p className="whitespace-pre-wrap break-words">{entry.text}</p>
      </details>)}
  </>;
  return { note, setNote, startAction, settleNote, available, previous };
}

/** A retry can settle outside the rate form. Retire only the edit it sent. */
export function useRateDraft() {
  const [draft, update] = useReportingDraft("rate", { fields: blankRate });
  function editRate(change: Partial<typeof blankRate>) {
    update(current => ({ fields: { ...current.fields, ...change } }));
  }
  function startRate() {
    const requestId = crypto.randomUUID();
    update({ fields: draft.fields, requestId });
    return { kind: "rate" as const, requestId, rateId: crypto.randomUUID(), ...draft.fields };
  }
  function confirmRate(requestId: string) {
    update(current => current.requestId === requestId ? { fields: blankRate } : current);
  }
  return { rate: draft.fields, editRate, startRate, confirmRate };
}

/** A receipt can arrive while the entry form is unavailable or displaying another draft. */
export function useConfirmEntry() {
  const scope = useContext(DraftContext);
  return (requestId: string, blank: (manager: boolean) => ActualCommand) => {
    if (!scope) return;
    const { owner, draft, update } = scope;
    for (const field of ["staffEntry", "managerEntry"] as const) {
      const entry = draft?.[field];
      if (entry?.requestId !== requestId) continue;
      const next = blank(field === "managerEntry");
      update(all => all[owner]?.[field] === entry ? { ...all, [owner]: { ...all[owner], [field]: next } } : all);
    }
  };
}

type PeriodCommand = Extract<ManagementCommand, { periodId: string }>;

/** Settle the receipt before waiting for history, so a remount sees the
 * saved version. Only that same selection can receive the refreshed row. */
export function usePeriodEditor() {
  const [editor, update] = useReportingDraft("periodEditor", () => ({
    period: newReportingPeriod(), saved: null, cutoff: null, copiedFrom: null,
  }));
  const shared = useContext(DraftContext) !== null;
  const action = useActionNote(`period:${editor.period.id}`, editor.period.version);
  function confirm(command: PeriodCommand) {
    if (!shared) action.settleNote(command, "saved");
    const version = command.expectedVersion + 1;
    const state = { review: "review", return: "returned", issue: "issued", correct: "correcting" } as const;
    function reconcile(history: ReportingPeriod[] = []) {
      const latest = history.find(row => row.id === command.periodId && row.version >= version);
      update(current => {
        const { period } = current;
        if (period.id !== command.periodId) return current;
        // A period can be reopened during either the POST or the history read.
        const refreshing = latest && period.version === version && period === current.saved && current.cutoff === null;
        if (period.version !== command.expectedVersion && !refreshing) return current;
        const saved = latest ? { ...latest, review_snapshot: null } : command.kind === "period"
          ? { ...period, version, name: command.name.trim(), starts_on: command.startsOn, ends_on: command.endsOn,
              baseline_id: command.baselineId, source_cutoff: command.sourceCutoff, progress: command.progress, note: command.note.trim() }
          : { ...period, state: state[command.kind], version,
              note: command.kind === "return" || command.kind === "correct" ? command.note.trim() : period.note };
        return { period: saved, saved, cutoff: null, copiedFrom: null };
      });
    }
    reconcile();
    return reconcile;
  }
  return { editor, update, action, confirm, shared };
}

export function useReportingDraft<K extends keyof Drafts>(field: K, initial: Drafts[K] | (() => Drafts[K])) {
  const scope = useContext(DraftContext);
  const [local, setLocal] = useState<Drafts[K]>(initial);
  const owner = scope?.owner, update = scope?.update;
  const set = useCallback((change: SetStateAction<Drafts[K]>) => {
    if (!owner || !update) return;
    update(all => {
      const draft = all[owner];
      const current = draft?.[field] ?? local;
      const value = typeof change === "function" ? change(current) : change;
      return Object.is(current, value) ? all : { ...all, [owner]: { ...draft, [field]: value } };
    });
  }, [field, local, owner, update]);
  return [scope?.draft?.[field] ?? local, scope ? set : setLocal, scope?.draft?.[field] !== undefined] as const;
}
