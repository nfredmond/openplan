"use client";
import { WorkProgramAccess, useProgramAccess } from "./access";
import { SIGNED_IN_AS_ANOTHER } from "@/lib/http/expected-user";
import { z } from "zod";
import { describeReadFailure } from "@/lib/http/request-failure";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { WorkProgramExports } from "./exports";
import { Button } from "@/components/ui/button";
import { UploadDocumentFirst } from "@/components/ui/upload-document-first";
import { RetrySave } from "@/components/ui/retry-save";
import { useEntryRefusal } from "@/components/ui/entry-refusal";
import { formatMoney } from "@/lib/money/format";
import { Field, SelectField } from "./fields";
import { TechnicalDetails, useSavedTime, workProgramWord } from "./display";
import { workProgramDifferenceLabel, workProgramDifferenceValue, workflowCommandSchema, workflowKinds, workflowLabels, type WorkflowCommand, type WorkflowData } from "@/lib/programs/work-program/workflow";
import { mayHaveSaved } from "@/lib/http/recoverable-save";
import { refusedForm } from "@/lib/programs/work-program/refusals";
import { EARLIER_SAVED } from "./use-work-program-save";
import type { WorkProgramPreparation } from "@/lib/programs/work-program/types";

// A withdrawn form can still be reading a response while its replacement
// retries the same command. Count those attempts together, without retaining
// any review text. A retry restored without its first attempt starts unknown.
type ReviewAttempts = { open: number; unknown: boolean; onRefused?: () => void };
const attempts = new Map<string, ReviewAttempts>();

function beginReview(key: string, retry: boolean) {
  const group: ReviewAttempts = attempts.get(key) ?? { open: 0, unknown: false };
  const priorUnknown = retry && group.open === 0;
  attempts.set(key, group);
  group.open++;
  return (refusedStatus?: number) => {
    // Only a complete refusal of every outstanding attempt can release a
    // command on access loss. A confirmed save settles separately by receipt.
    group.unknown ||= refusedStatus === undefined || mayHaveSaved(refusedStatus, priorUnknown);
    if (--group.open) return;
    attempts.delete(key);
    if (!group.unknown) return group;
  };
}

// Keep incomplete entries editable. Enforce submission limits only when saving.
const reviewFormSchema = workflowCommandSchema.omit({requestId:true,expectedSequence:true,expectedRevision:true,revisionId:true,revisionHash:true}).extend({
  note: z.string(), authority: z.string().default(""), scope: z.string().default(""),
  reviewerIds: z.array(z.string().uuid()).default([]), documentIds: z.array(z.string().uuid()).default([]),
});
type ReviewVersion = Pick<WorkProgramPreparation["revisions"][number], "id" | "content_sha256">;
type ReviewForm = z.infer<typeof reviewFormSchema>;
const blankReview = reviewFormSchema.parse({ kind: "submit", note: "", visibility: "internal" });
type ReviewDraft = {
  selected: ReviewVersion | null;
  form: ReviewForm | null;
  // Editing a decision or choosing another version leaves its submitted note
  // intact. Retyping even the same note makes it new work.
  noteRequest: string | null;
  formRequest: string | null;
};
const emptyDraft: ReviewDraft = { selected: null, form: null, noteRequest: null, formRequest: null };
const storedReview = z.object({
  revisionId: z.string().uuid(), revisionHash: z.string(), form: reviewFormSchema,
  noteRequest: z.string().uuid().nullish(), formRequest: z.string().uuid().nullish(),
});

// Compare all fields, including hidden edits omitted from the command.
// Older tab copies link only the note to its request.
function matchesSubmission(form: ReviewForm, selected: ReviewVersion, command: WorkflowCommand) {
  return selected.id === command.revisionId && selected.content_sha256 === command.revisionHash &&
    (Object.keys(form) as (keyof ReviewForm)[]).every(key => JSON.stringify(form[key]) === JSON.stringify(command[key]));
}
function settleReview(current: ReviewDraft, command: WorkflowCommand): ReviewDraft {
  if (current.formRequest === command.requestId) {
    return { ...emptyDraft, selected: command.kind === "start_amendment" ? null : current.selected };
  }
  if (current.form && current.noteRequest === command.requestId) {
    return { ...current, form: { ...current.form, note: "" }, noteRequest: null };
  }
  return current;
}
function matchVersion(rows: WorkProgramPreparation["revisions"], selected: ReviewVersion) {
  return rows.find(row => row.id === selected.id && row.content_sha256 === selected.content_sha256);
}
function decodeReview(raw: string): unknown {
  try { return JSON.parse(raw); } catch { return null; }
}
type Props = { programId: string; workspaceId: string; userId: string; preparation: WorkProgramPreparation; dirty: boolean; /** The editor beside this form shows an older version than the latest. */ behind?: boolean; canWrite: boolean; saving?: boolean; documents: { id: string; title: string }[]; onAmendment: () => Promise<void> };
export function WorkProgramWorkflow(props: Props) {
  return <WorkProgramAccess section="review history" userId={props.userId} programId={props.programId} workspaceId={props.workspaceId} canWrite={props.canWrite}><WorkProgramWorkflowForm key={`${props.workspaceId}:${props.programId}:${props.userId}:${props.canWrite}`} {...props}/></WorkProgramAccess>;
}
function WorkProgramWorkflowForm({ programId, workspaceId, userId, preparation, dirty, behind = false, canWrite, saving = false, documents, onAmendment }: Props) {
  const requestProgram = useProgramAccess()?.request ?? fetch;
  const savedTime = useSavedTime(), refusal = useEntryRefusal();
  const [data, setData] = useState<WorkflowData | null>(null), [message, setMessage] = useState("");
  const [draft, setDraft] = useState<ReviewDraft>(emptyDraft);
  const { selected, form } = draft;
  const { kind, note, authority, scope, evidenceDate, dueOn, reviewerIds: reviewers, documentIds: evidence,
    visibility, targetEventId: target } = form ?? blankReview;
  const [audience, setAudience] = useState<"internal" | "public">("internal"), [publicReviewedFor, setPublicReviewedFor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false), [generation, setGeneration] = useState(0);
  const [unreadableDraft, setUnreadableDraft] = useState<string | null>(null);
  const [recovery, setRecovery] = useState<"loading" | "ready" | "draftUnavailable">("loading");
  const pending = useRef<{ command: WorkflowCommand; body: string } | null>(null);
  const active = useRef(true);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const initialRevisions = useRef(preparation.revisions);
  const recoveryKey = `owp-review:${userId}:${programId}`;
  const revision = selected ? matchVersion(preparation.revisions, selected) : preparation.latest;
  function edit(change: Partial<ReviewForm>) {
    if (!revision) return;
    setDraft(current => ({
      selected: revision, form: { ...(current.form ?? blankReview), ...change },
      noteRequest: change.note === undefined ? current.noteRequest : null, formRequest: null,
    }));
  }
  function chooseVersion(id: string) {
    const row = preparation.revisions.find(row => row.id === id);
    if (row) setDraft(current => ({ ...current, selected: row, formRequest: null }));
  }
  useEffect(() => {
    let group: ReviewAttempts | undefined;
    if (!canWrite) { setRecovery("ready"); return; }
    function archive(key: string, raw: string) {
      const backup = `${recoveryKey}:unreadable`;
      const earlier = sessionStorage.getItem(backup);
      const text = earlier && earlier !== raw ? `${earlier}\n\n${raw}` : raw;
      sessionStorage.setItem(backup, text);
      setUnreadableDraft(text);
      if (sessionStorage.getItem(key) === raw) sessionStorage.removeItem(key);
      setMessage("An earlier review could not be matched to a version. Its text is kept below.");
    }
    try {
      setUnreadableDraft(sessionStorage.getItem(`${recoveryKey}:unreadable`));
      const saved = sessionStorage.getItem(recoveryKey);
      if (saved !== null) {
        const command = decodeReview(saved) as WorkflowCommand;
        if (!workflowCommandSchema.safeParse(command).success) archive(recoveryKey, saved);
        else {
          // Validation trims text. Keep the original bytes for replay and settlement.
          pending.current = { command, body: saved };
          group = attempts.get(`${recoveryKey}:${command.requestId}`);
          if (group) group.onRefused = () => {
            if (pending.current?.command !== command) return;
            pending.current = null;
            setMessage("The earlier review was refused. You can edit the note and save another action.");
          };
        }
      }
    } catch { setMessage("This browser could not recover the earlier request. Check site storage before saving."); }
    try {
      const form = sessionStorage.getItem(`${recoveryKey}:draft`);
      if (form) {
        const parsed = storedReview.safeParse(decodeReview(form));
        const original = parsed.success && matchVersion(initialRevisions.current, { id: parsed.data.revisionId, content_sha256: parsed.data.revisionHash });
        if (parsed.success && original) {
          const { noteRequest, formRequest, form: row } = parsed.data;
          const command = pending.current?.command;
          const linkedNote = command && command.note === row.note && (noteRequest === undefined || noteRequest === command.requestId)
            ? command.requestId : null;
          const linkedForm = command && linkedNote && (formRequest === undefined || formRequest === linkedNote) && matchesSubmission(row, original, command)
            ? linkedNote : null;
          setDraft({ selected: original, form: row, noteRequest: linkedNote, formRequest: linkedForm });
        } else archive(`${recoveryKey}:draft`, form);
      }
      setRecovery("ready");
    } catch {
      // An empty form cannot replace a draft we failed to read or archive.
      setRecovery("draftUnavailable");
      setMessage("This browser could not recover the earlier draft. Keep this page open and check site storage.");
    }
    return () => { if (group) delete group.onRefused; };
  }, [recoveryKey, canWrite]);
  useEffect(() => {
    if (recovery !== "ready" || !canWrite || !revision) return;
    const key = `${recoveryKey}:draft`;
    try {
      if (!draft.form) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, JSON.stringify({
        revisionId: revision.id, revisionHash: revision.content_sha256, form: draft.form,
        noteRequest: draft.noteRequest, formRequest: draft.formRequest,
      }));
    } catch { /* The confirmed event remains in the database. */ }
  }, [recovery, canWrite, recoveryKey, revision, draft]);
  useEffect(() => {
    if (recovery === "loading") return;
    let active = true;
    void requestProgram(`/api/programs/${programId}/work-program/workflow${revision?.id ? `?revisionId=${revision.id}` : ""}`, { cache: "no-store" }, () => active).then(async response => {
      const result = await response.json(); if (!response.ok) throw new Error(result.error);
      if (active) setData(result);
    }).catch(error => { if (active) { setData(null); setMessage(describeReadFailure(error, "read the review history")); } });
    return () => { active = false; };
  }, [programId, userId, preparation.latest?.id, revision?.id, generation, requestProgram, recovery]);
  async function record(retry = false) {
    if (!data || !revision || !preparation.latest) return;
    if (retry && !pending.current) return;
    if (pending.current && !retry) { setMessage("An earlier save may have gone through. Retry it first."); return; }
    const command: WorkflowCommand = pending.current?.command ?? {
      ...(form ?? blankReview), requestId: crypto.randomUUID(), expectedSequence: data.state.sequence,
      expectedRevision: preparation.latest.revision, revisionId: revision.id, revisionHash: revision.content_sha256,
      authority: authorityAction ? authority : "", scope: authorityAction ? scope : "", evidenceDate: authorityAction ? evidenceDate : null,
      dueOn: kind === "submit" ? dueOn : null, reviewerIds: kind === "submit" ? reviewers : [],
      targetEventId: ["resolve_comment", "withdraw_authority"].includes(kind) ? target : null,
    };
    setMessage(""); refusal.clear();
    const body = pending.current?.body ?? JSON.stringify(command);
    const checked = workflowCommandSchema.safeParse(command);
    if (!checked.success) { refusal.refuse(refusedForm(checked.error.issues)); return; }
    try {
      const stored = sessionStorage.getItem(recoveryKey);
      if (stored !== null && stored !== body) {
        setMessage("Another review may have been saved. Reopen the page to recover it before saving this action.");
        return;
      }
      if (stored === null) sessionStorage.setItem(recoveryKey, body);
    } catch {
      setMessage("This browser could not keep a copy of the request. Check site storage and try again. Nothing was sent.");
      return;
    }
    if (!retry && form) setDraft({
      ...draft, noteRequest: command.requestId,
      formRequest: matchesSubmission(form, revision, command) ? command.requestId : null,
    });
    pending.current = { command, body };
    // A replacement editor may already have retried this command or sent another.
    function settle(refused?: ReviewAttempts) {
      if (sessionStorage.getItem(recoveryKey) === body) {
        sessionStorage.removeItem(recoveryKey);
        refused?.onRefused?.();
      }
      if (pending.current?.command === command) pending.current = null;
    }
    const finish = beginReview(`${recoveryKey}:${command.requestId}`, retry);
    let refusedStatus: number | undefined;
    setBusy(true);
    try {
      const response = await requestProgram(`/api/programs/${programId}/work-program/workflow`, { method: "POST", headers: { "Content-Type": "application/json" }, body });
      const result = await response.json();
      // Headers withdraw access immediately. Only the body distinguishes an
      // explicit refusal from a changed account or an unreadable answer.
      if (!response.ok && result?.code !== SIGNED_IN_AS_ANOTHER.code && typeof result?.error === "string" && result.error.trim()) {
        refusedStatus = response.status;
      }
      if (!active.current || pending.current?.command !== command) return;
      if (!response.ok) {
        if (result.code === SIGNED_IN_AS_ANOTHER.code) { setMessage(SIGNED_IN_AS_ANOTHER.error); return; }
        if (refusal.refuse(result)) return;
        throw new Error(result.error ?? "This was not saved. Try again.");
      }
      settle();
      setDraft(current => settleReview(current, command));
      setGeneration(value => value + 1);
      setMessage(retry && form && draft.formRequest !== command.requestId ? EARLIER_SAVED : `${workflowLabels[command.kind]} saved.`);
      if (command.kind === "start_amendment") await onAmendment();
    } catch (error) { setMessage(pending.current ? "This may not have been saved. Retry it." : error instanceof Error ? error.message : "This was not saved. Try again."); }
    finally {
      const refused = finish(refusedStatus);
      if (refused) {
        try { settle(refused); }
        catch { setMessage("This browser could not clear the refused review. Keep this page open and check site storage."); }
      }
      setBusy(false);
    }
  }
  const disclosureIdentity = `${revision?.id}:${revision?.content_sha256}:${data?.state.sequence}`;
  const publicReviewed = publicReviewedFor === disclosureIdentity;
  const authorityAction = ["adoption", "external_acceptance", "spending_authorization", "withdraw_authority"].includes(kind);
  const eligibleReviewers = data?.members.filter(member => member.id !== userId && member.id !== revision?.created_by) ?? [];
  const unavailableReviewers = reviewers.filter(id => !eligibleReviewers.some(member => member.id === id));
  const unavailableDocuments = evidence.filter(id => !documents.some(document => document.id === id));
  const name = (id: string) => data?.members.find(member => member.id === id)?.label ?? "Someone no longer listed";
  const money = (amount: number | null) => formatMoney(amount, { precision: "auto", currency: data?.effective?.currency, absent: "not known yet" });
  const revisionNumber = (id: string) => preparation.revisions.find(row => row.id === id)?.revision ?? "not listed here";
  return <section id="work-program-review" className="min-w-0 space-y-4 rounded border p-4" {...refusal.pressed}>
    <h3 className="text-xl font-semibold">Review, adoption and amendments</h3>
    <p className="text-sm">Send a saved version to someone else for review. Adoption, funder acceptance and approval to spend each need their own document.</p>
    {data && <><p>Review status: {workProgramWord(data.state.status)}. {data.state.effective_revision_id ? `Adopted version: ${data.effective?.revision ?? revisionNumber(data.state.effective_revision_id)}.` : "No version adopted yet."}</p>{data.state.effective_revision_id && <p className="text-sm">Edits and pending amendments do not change the adopted version. An authorization covers only the version and scope its evidence names.</p>}</>}
    {data?.effective && <p className="rounded border p-3 text-sm">Adopted revenue: {money(data.effective.revenue)}. Cost: {money(data.effective.cost)}. Adoption alone does not make a cost eligible.</p>}
    {data?.comparison && <details><summary>Changes from adopted version {data.comparison.baselineRevision}: {data.comparison.changes.length} changed fields</summary><ul className="space-y-3 pt-3">{data.comparison.changes.map((change, index) => <li key={index} className="min-w-0 break-words border-b pb-3 text-sm"><p className="font-medium">{workProgramDifferenceLabel(change.path)}</p><p className="whitespace-pre-wrap">Before: {workProgramDifferenceValue(change.before)}</p><p className="whitespace-pre-wrap">After: {workProgramDifferenceValue(change.after)}</p></li>)}</ul></details>}
    {(revision || selected) && <SelectField label="Version to review" name="revisionId" value={revision?.id ?? ""} onChange={chooseVersion}>
      {!revision && <option disabled value="">The reviewed version no longer matches. Choose a version.</option>}
      {preparation.revisions.map(row => <option key={row.id} value={row.id}>Version {row.revision}{row.id === data?.state.effective_revision_id ? " · adopted" : ""}</option>)}
    </SelectField>}
    {revision && <TechnicalDetails>Version checksum (SHA-256): {revision.content_sha256}</TechnicalDetails>}
    {data?.assignments.length ? <ul className="space-y-2 text-sm">{data.assignments.map(row => <li key={row.id}>{name(row.assignee_user_id)}: {workProgramWord(row.status)}. {row.due_on ? `Due ${row.due_on}` : "No due date assigned"}. <a className="underline" href="/my-work">Open My work</a></li>)}</ul> : null}
    {canWrite && data && <><fieldset disabled={!revision || busy || saving || dirty || behind} className="min-w-0 space-y-4">
      <legend className="font-medium">Save a review action</legend>
      <SelectField label="Review action" value={kind} onChange={value => edit({ kind: value as WorkflowCommand["kind"] })}>{workflowKinds.map(value => <option key={value} value={value}>{workflowLabels[value]}</option>)}</SelectField>
      {kind === "submit" && <><fieldset className="space-y-2"><legend>Assign independent reviewers</legend>{eligibleReviewers.map(member => <label key={member.id} className="flex items-start gap-2 text-sm"><input type="checkbox" name="reviewerIds" checked={reviewers.includes(member.id)} onChange={event => edit({ reviewerIds: event.target.checked ? [...reviewers, member.id] : reviewers.filter(id => id !== member.id) })} /><span className="break-all">{member.label}</span></label>)}{unavailableReviewers.map(id => <label key={id} className="flex items-start gap-2 text-sm"><input type="checkbox" checked onChange={() => edit({ reviewerIds: reviewers.filter(value => value !== id) })} /><span className="break-all">Unavailable reviewer. Uncheck to remove.</span></label>)}</fieldset><Field label="Review due date, optional" type="date" name="dueOn" value={dueOn ?? ""} onChange={value => edit({ dueOn: value || null })} /></>}
      {kind === "start_amendment" && <p>Choose the adopted version above. This starts a new version you can edit, with the same work, staffing and project links.</p>}
      {["resolve_comment", "withdraw_authority"].includes(kind) && <SelectField label="Comment or decision to resolve or withdraw" name="targetEventId" value={target ?? ""} onChange={value => edit({ targetEventId: value || null })}><option value="">Select a history item</option>{data?.events.filter(event => event.revision_id === revision?.id && (kind === "resolve_comment" ? event.kind === "comment" : ["adoption", "external_acceptance", "spending_authorization"].includes(event.kind))).map(event => <option key={event.id} value={event.id}>{event.sequence}. {workflowLabels[event.kind]}: {event.payload.note.slice(0,80)}</option>)}</SelectField>}
      <Field label="Review note or requested changes" name="note" value={note} onChange={note => edit({ note })} multiline />
      {authorityAction && <><Field label="Who decided" name="authority" value={authority} onChange={authority => edit({ authority })} /><Field label="Decision or authorization date" name="evidenceDate" value={evidenceDate ?? ""} onChange={value => edit({ evidenceDate: value || null })} type="date" /><Field label="What it covers, and any conditions" name="scope" value={scope} onChange={scope => edit({ scope })} multiline /></>}
      <fieldset className="space-y-2"><legend>Supporting documents</legend>{documents.length === 0 && <UploadDocumentFirst workspaceId={workspaceId} />}{documents.map(document => <label key={document.id} className="flex items-start gap-2 text-sm"><input type="checkbox" name="documentIds" checked={evidence.includes(document.id)} onChange={event => edit({ documentIds: event.target.checked ? [...evidence, document.id] : evidence.filter(id => id !== document.id) })} /><span className="break-words">{document.title}</span></label>)}{unavailableDocuments.map(id => <label key={id} className="flex items-start gap-2 text-sm"><input type="checkbox" checked onChange={() => edit({ documentIds: evidence.filter(value => value !== id) })} /><span className="break-all">Unavailable document. Uncheck to remove.</span></label>)}</fieldset>
      <SelectField label="Disclosure in review copies" value={visibility} onChange={value => edit({ visibility: value as "internal" | "public" })}><option value="internal">Internal only</option><option value="public">Reviewed for public copy, including document references</option></SelectField>
      <Button type="button" className="h-auto whitespace-normal" onClick={() => void record()} disabled={!note.trim()}>Save selected action</Button>
    </fieldset>
    {dirty && <p role="status">Save or discard local edits before saving a review action against a saved version.</p>}
    {behind && !dirty && <p role="status">A newer version was saved. Load it before you save a review action.</p>}
    {pending.current && !busy && <RetrySave busy={busy} onRetry={() => void record(true)}/>}</>}
    <Button type="button" variant="outline" disabled={busy} onClick={() => setGeneration(value => value + 1)}>Reload review history</Button>
    {canWrite && data && unreadableDraft && <details><summary>Unsaved review text</summary><p>This text was not saved as a decision.</p><textarea className="w-full min-w-0" rows={6} readOnly aria-label="Unsaved review text" value={unreadableDraft} /></details>}
    {message && <p role="status" className="break-words">{message}</p>}
    {revision && data && <section className="min-w-0 space-y-3"><h4 className="font-semibold">Selected review and amendment files</h4>
      <p className="text-sm">Includes this version, its review history, open comments and changes from the adopted version. Copies are kept in Documents.</p>
      <SelectField label="Review file audience" value={audience} onChange={value => { setAudience(value as "internal" | "public"); setPublicReviewedFor(null); }}><option value="internal">Internal history, including all review notes</option><option value="public">Public copy, excluding internal review notes</option></SelectField>
      {audience === "public" && <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={publicReviewed} onChange={event => setPublicReviewedFor(event.target.checked ? disclosureIdentity : null)} /><span>I am a workspace administrator and have checked that everything in this version and the adopted one can be made public. This prepares a copy; it does not publish online.</span></label>}
      <WorkProgramExports key={`${revision.id}:${data.state.sequence}:${audience}`} programId={programId} revision={revision.revision} packet={{sequence:data.state.sequence,audience,publicReviewed}} />
    </section>}
    <details><summary>Review and authority history</summary><ol className="space-y-4 pt-3">{data?.events.map(event => <li key={event.id} className="min-w-0 rounded border p-3 text-sm"><p>{event.sequence}. {workflowLabels[event.kind]} · version {revisionNumber(event.revision_id)}</p><p className="break-words">{event.payload.note}</p><p>{name(event.actor_id)} · recorded {savedTime(event.created_at)}</p>{event.payload.authority && <p>{event.payload.authority} · decision date {event.payload.evidenceDate}. Scope: {event.payload.scope}</p>}<p>{event.payload.visibility === "internal" ? "Internal history" : "Reviewed for public copy"}</p>{event.evidence.map(document => <p key={document.id}><a className="underline" href={`/api/knowledge-base/documents/${document.id}/download?delivery=authenticated`}>{document.title}</a></p>)}{event.evidence.length > 0 && <TechnicalDetails>{event.evidence.map(document => <span key={document.id} className="block">{document.title}, checksum (SHA-256): {document.checksum}</span>)}</TechnicalDetails>}</li>)}</ol></details>
  </section>;
}
