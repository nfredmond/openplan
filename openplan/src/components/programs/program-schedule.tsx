"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { useEntryRefusal } from "@/components/ui/entry-refusal";
import { Input } from "@/components/ui/input";
import { RetrySave } from "@/components/ui/retry-save";
import { expectedUserHeader } from "@/lib/http/expected-user";
import { sendRecoverableSave } from "@/lib/http/recoverable-save";
import { useKeptDraft } from "@/lib/ui/use-kept-draft";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import {
  scheduleAmount, scheduleCommand, scheduleTitles, type Edition, type Schedule, type ScheduleCommand, type ScheduleRead,
} from "@/lib/programs/schedule";
import { ScheduleFields } from "./schedule-fields";
import { Balances, EditionActions, EditionDetails } from "./schedule-review";

type Props = {
  workspaceId: string; userId: string; programId: string; canEdit: boolean; canRecord: boolean;
  projects: { id: string; name: string }[];
};

const field = z.string();
const amount = z.object({ year: field, fund: field, amount: field });
const fields = z.object({
  expected: z.number().int(), corrects: z.number().int().nullable(), kind: z.enum(["opening", "draft", "correction", "adopted"]),
  sourceNote: field, reason: field, decisionBody: field, decisionDay: field, decisionReference: field,
  content: z.object({
    years: z.array(z.object({ label: field, start: field, end: field })),
    limits: z.array(amount), lines: z.array(amount.extend({ project: field, projectId: field.nullish(), phase: field })),
  }),
});
const keptForm = fields.extend({ queued: z.array(fields).optional() });
type Form = z.infer<typeof keptForm>;

function refusedForm({ expected, entry }: ScheduleCommand): Form | null {
  if (entry.kind === "discarded") return null;
  // A retry holds the original schedule revision, but no separate decision
  // number. Never copy decision details or content from a newer edition.
  return {
    decisionBody: "", decisionDay: "", decisionReference: "", reason: "",
    ...entry, expected, corrects: null,
    sourceNote: entry.kind === "adopted" ? "" : entry.sourceNote ?? "",
    content: entry.kind === "adopted" ? { years: [], lines: [], limits: [] } : entry.content,
  };
}

function nextForm(form: Form) {
  const [next, ...queued] = form.queued ?? [];
  return next ? { ...next, queued } : null;
}

// A pending request can outlive its tab's original editor. A new provider
// in this tab reads recovery storage only after that request settles.
const savingSchedules = new Map<string, Promise<unknown>>();

function updateStoredForm(key: string, update: (value: Form | null) => Form | null) {
  try {
    const text = sessionStorage.getItem(key);
    const saved = text === null ? null : keptForm.parse(JSON.parse(text));
    const next = update(saved);
    if (next === saved) return;
    if (next) sessionStorage.setItem(key, JSON.stringify(next));
    else sessionStorage.removeItem(key);
  } catch { /* The mounted editor still keeps the form and warns about storage. */ }
}

function prepare(schedule: Schedule) {
  const seen = new Set<string>();
  function parse<T extends Schedule["limits"][number]>(item: T, index: number): T {
    const label = "project" in item ? "Line" : "Limit";
    if (!item.fund || !item.year || !schedule.years.some(y => y.label === item.year)) {
      throw new Error(`${label} ${index + 1} needs a fund and a listed year.`);
    }
    if (label === "Limit") {
      const key = JSON.stringify([item.year, item.fund]);
      if (seen.has(key)) throw new Error(`Limit ${index + 1} repeats a fund and year.`);
      seen.add(key);
    }
    try { return { ...item, amount: scheduleAmount(item.amount) }; }
    catch (error) { throw new Error(`${label} ${index + 1} · ${(error as Error).message}`); }
  }
  try { return { content: { years: schedule.years, lines: schedule.lines.map(parse), limits: schedule.limits.map(parse) } }; }
  catch (error) { return { error: (error as Error).message }; }
}

function Changes({ latest, form }: { latest: Edition; form: Form }) {
  const [shown, setShown] = useState(25);
  const changes: { label: string; from: string; to: string }[] = [];
  function compare(label: string, from: string | null, to: string) {
    if ((from ?? "") !== to) changes.push({ label, from: from || "None", to: to || "None" });
  }
  function rows<T>(name: string, saved: T[], local: T[], describe: (row: T) => string) {
    for (let i = 0; i < Math.max(saved.length, local.length); i++) {
      compare(`${name} ${i + 1}`, saved[i] ? describe(saved[i]) : "", local[i] ? describe(local[i]) : "");
    }
  }
  compare("Source", latest.source_note, form.sourceNote);
  if (form.kind === "correction") {
    compare("Adopting body", latest.decision_body, form.decisionBody);
    compare("Date adopted", latest.decision_day, form.decisionDay);
    compare("Resolution or minutes reference", latest.decision_reference, form.decisionReference);
  }
  const saved = latest.content_json;
  rows("Year", saved.years, form.content.years, y => `${y.label} · ${y.start} to ${y.end}`);
  const amount = (item: Schedule["limits"][number]) => `${item.fund} · ${item.year} · ${item.amount}`;
  rows("Limit", saved.limits, form.content.limits, amount);
  rows("Line", saved.lines, form.content.lines, item =>
    `${item.project} · ${item.phase} · ${amount(item)} · ${item.projectId || "Name only"}`);
  const title = `Changes from edition ${latest.revision}`;
  return <section aria-label={title} className="space-y-2 text-sm">
    <h4 className="font-semibold">{title} ({changes.length})</h4>
    {changes.slice(0, shown).map(item => <div key={item.label} className="border-t py-1">
      <strong>{item.label}</strong>
      <p>Saved · {item.from}</p>
      <p>Yours · {item.to}</p>
    </div>)}
    {changes.length > shown && <Button type="button" variant="outline" onClick={() => setShown(shown + 25)}>More changes</Button>}
  </section>;
}

const ScheduleContext = createContext<ReturnType<typeof useScheduleDraft> | null>(null);

// Funding suspends its effects while hidden. Keep recovery and the workspace
// switch warning mounted above it, leaving the schedule read inside the tab.
export function ProgramScheduleDraft({ children, ...props }: Props & { children: ReactNode }) {
  const key = `program-schedule:${props.userId}:${props.workspaceId}:${props.programId}`;
  return <DraftProvider key={key} storageKey={key} {...props}>{children}</DraftProvider>;
}

function DraftProvider({ children, ...props }: Props & { storageKey: string; children: ReactNode }) {
  const draft = useScheduleDraft(props);
  return <ScheduleContext.Provider value={draft}>{children}</ScheduleContext.Provider>;
}

function isAmendment(command: ScheduleCommand) {
  return command.entry.kind === "draft" || command.entry.kind === "discarded";
}

function useScheduleDraft(props: Props & { storageKey: string }) {
  const { storageKey: key, workspaceId, userId, programId, canEdit, canRecord } = props;
  // Undefined has no local edit. Null explicitly clears a saved or cancelled
  // copy, even if the reply and a change to read-only access arrive together.
  const [entry, setEntry] = useState<Form | null>();
  const [amendment, setAmendment] = useState<Form | null>();
  const [entryRetry, setEntryRetry] = useState<ScheduleCommand | null>(null);
  const [draftRetry, setDraftRetry] = useState<ScheduleCommand | null>(null);
  const [saving, setSaving] = useState<"entry" | "amendment" | null>(null);
  const [notice, setNotice] = useState("");
  const amendmentKey = key + ":amendment";
  const [returning, setReturning] = useState(() => savingSchedules.get(key));
  const mounted = useRef(true);
  useLeaveWarning(!!returning);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    const resume = () => setReturning(undefined);
    if (returning) void returning.then(resume, resume);
  }, [returning]);
  // Keep the submitted copy registered until its reply can retire it, even
  // if the role change hides the fields and closes the confirmation.
  const restricted = entry && entry.kind !== "draft" && !canRecord;
  const keepEntry = !returning && (entry === null || saving === "entry" || (canEdit && !restricted));
  const entryKept = useKeptDraft(keepEntry ? key + ":entry" : null, keepEntry ? entry ?? null : null, value => {
    const saved = keptForm.safeParse(value);
    if (saved.success) setEntry(saved.data);
  });
  function recover(storageKey: string) {
    try {
      const retry = scheduleCommand.safeParse(JSON.parse(localStorage.getItem(storageKey) ?? "null"));
      if (retry.success && retry.data.workspaceId === workspaceId) return retry.data;
    } catch { setNotice("Check the schedule before trying your last save again."); }
    return null;
  }
  const keepAmendment = !returning && (amendment === null || saving === "amendment" || canEdit);
  const amendmentKept = useKeptDraft(keepAmendment ? amendmentKey : null, keepAmendment ? amendment ?? null : null, value => {
    if (!keepAmendment) return;
    const saved = keptForm.safeParse(value);
    if (saved.success && saved.data.kind === "draft" && !saved.data.queued?.some(item => item.kind !== "draft")) setAmendment(saved.data);
    setEntryRetry(recover(key));
    setDraftRetry(recover(amendmentKey));
  });

  const url = `/api/programs/${programId}/schedule`;
  const [data, setData] = useState<ScheduleRead | null>();
  const request = useRef(0);
  const reload = useCallback(async () => {
    if (!mounted.current) return;
    const attempt = ++request.current;
    try {
      const response = await fetch(`${url}?workspaceId=${workspaceId}`, { cache: "no-store", headers: expectedUserHeader(userId) });
      if (!response.ok) throw new Error();
      const result = await response.json();
      if (!result || !Number.isInteger(result.latest) || !("current" in result) || !("selected" in result)) throw new Error();
      if (attempt === request.current) setData(result);
    } catch { if (attempt === request.current) setData(null); }
  }, [url, userId, workspaceId]);

  // Older tabs kept every request at the original key. Retry those in place.
  const suspended = entryRetry && !isAmendment(entryRetry) && !canRecord;
  const pending = (!suspended && entryRetry) || draftRetry;
  // Let the planner repair a draft link while its adoption details stay
  // attached to the original revision. Saving the repair makes them stale.
  const heldAdoption = canRecord && entry?.kind === "adopted" && amendment ? entry.expected : null;
  const showAmendment = entry?.kind !== "draft" &&
    (restricted || (pending ? isAmendment(pending) : heldAdoption !== null || (!entry && !!amendment)));
  function saveTarget(command: ScheduleCommand) {
    return isAmendment(command) && command !== entryRetry
      ? { key: amendmentKey, setPending: setDraftRetry }
      : { key, setPending: setEntryRetry };
  }
  return { ...props, data, reload, url, returning, pending, suspended, notice, setNotice, saving, setSaving,
    saveTarget, showAmendment, setAmendment, heldAdoption,
    form: showAmendment ? amendment : entry, setForm: showAmendment ? setAmendment : setEntry,
    kept: showAmendment ? amendmentKept : entryKept };
}

export function ProgramSchedule() {
  const draftState = useContext(ScheduleContext);
  if (!draftState) throw new Error("ProgramSchedule needs ProgramScheduleDraft.");
  // Close any open confirmation when authority changes, keeping edits above it.
  const role = !draftState.canEdit ? "viewer" : draftState.canRecord ? "recorder" : "editor";
  return <ScheduleEditor key={role} {...draftState} />;
}

function ScheduleEditor(state: ReturnType<typeof useScheduleDraft>) {
  const { workspaceId, userId, programId, canEdit, canRecord, projects, data, reload, url,
    form, setForm, pending, notice, setNotice, kept, saving, setSaving } = state;
  const busy = saving !== null;
  const [reviewing, setReviewing] = useState(false);
  const [history, setHistory] = useState("");
  const { confirm, confirmDialog } = useConfirmDialog();
  const refusal = useEntryRefusal();
  useEffect(() => { if (!state.returning) void reload(); }, [reload, state.returning]);
  if (state.returning) return <p role="status">Saving schedule…</p>;

  const current = data?.current, draft = data?.selected;
  const stale = !!draft && current?.revision !== draft.based_on;
  const different = !!form && form.expected !== data?.latest;
  const prepared = form && form.kind !== "adopted" ? prepare(form.content) : null;
  // With append-only history, a decision still in force from at or before
  // the retry's revision is the one being corrected, even after draft edits.
  const sameDecision = form?.kind === "correction" && current && data && data.latest >= form.expected &&
    (form.corrects === null ? current.revision <= form.expected : form.corrects === current.revision);
  const comparison = different && current && form
    ? form.kind === "draft" ? draft ?? current
      : sameDecision ? current : null
    : null;
  const action = form?.kind === "draft" ? (comparison && draft ? "Replace draft" : "Save draft")
    : form?.kind === "correction" ? (comparison ? "Confirm correction" : "Record correction") : "Record adoption";
  function start(kind: Form["kind"]) {
    if (!data) return;
    const base = kind === "draft" && draft ? draft : current;
    const decision = kind === "correction" ? current : null;
    setNotice("");
    refusal.clear();
    const open = kind === "draft" ? state.setAmendment : setForm;
    open({
      expected: data.latest, corrects: decision?.revision ?? null, kind, sourceNote: base?.source_note ?? "", decisionBody: decision?.decision_body ?? "",
      decisionDay: decision?.decision_day ?? "", decisionReference: decision?.decision_reference ?? "", reason: "",
      content: base?.content_json ?? { years: [{ label: "", start: "", end: "" }], limits: [], lines: [] },
    });
  }

  async function save(command: ScheduleCommand) {
    if (busy || savingSchedules.has(state.storageKey) || !canEdit || (!canRecord && !isAmendment(command))) return;
    const { key, setPending } = state.saveTarget(command);
    const formKey = state.storageKey + (state.showAmendment ? ":amendment" : ":entry");
    function reviseSubmitted(next: Form | null) {
      const submitted = JSON.stringify(keptForm.parse(form));
      updateStoredForm(formKey, latest => JSON.stringify(latest) === submitted ? next : latest);
      setForm(latest => latest === form ? next : latest);
    }
    setNotice("");
    refusal.clear();
    setSaving(state.showAmendment ? "amendment" : "entry");
    try {
      const reply = sendRecoverableSave(url, key, command, pending, userId)
        .finally(() => savingSchedules.delete(state.storageKey));
      savingSchedules.set(state.storageKey, reply);
      const result = await reply;
      if (result.outcome === "unknown" && result.message) setNotice(result.message);
      if (result.outcome === "held" || result.outcome === "unknown") {
        // Only our own confirmed submission may advance a recovered form.
        // A command held by a different tab may concern another revision.
        if (result.outcome === "unknown" && !pending && form && form.expected !== command.expected) {
          reviseSubmitted({ ...form, expected: command.expected });
        }
        setPending(result.outcome === "held" ? result.command : command);
        return;
      }
      const retry = pending && scheduleCommand.safeParse({ workspaceId, expected: form?.expected, requestId: command.requestId, entry: entry() });
      const matches = !retry || (retry.success && JSON.stringify(retry.data) === JSON.stringify(command));
      if (result.outcome === "refused") {
        const recovered = !result.kept && !matches && refusedForm(command);
        if (recovered) {
          // A different tab may have submitted the only copy. Keep this
          // tab's edits first and review the refused entry separately.
          const keepBoth = (latest?: Form | null) => latest
            ? { ...latest, queued: [...(latest.queued ?? []), recovered] } : recovered;
          updateStoredForm(formKey, keepBoth);
          setForm(keepBoth);
        }
        if (!result.kept) setPending(null);
        if (pending || result.conflict || !refusal.refuse(result.body)) setNotice(result.body.error ?? "Check the fields and try again.");
        if (result.conflict) await reload();
        return;
      }
      setPending(null);
      if (matches && form) reviseSubmitted(nextForm(form));
      setNotice(`Saved edition ${result.body.revision}.`);
      await reload();
    } finally { setSaving(null); }
  }

  function entry() {
    if (!form) return null;
    const { kind, decisionBody, decisionDay, decisionReference, sourceNote, reason } = form;
    const decision = { decisionBody, decisionDay, decisionReference };
    if (kind === "adopted") return { kind, ...decision };
    if (!prepared?.content) return null;
    if (kind === "correction") return { kind, content: prepared.content, sourceNote: sourceNote || null, reason, ...decision };
    if (kind === "opening") return { kind, content: prepared.content, sourceNote, ...decision };
    return { kind, content: prepared.content, sourceNote: sourceNote || undefined };
  }

  async function submit() {
    if (!form || !data || (different && !comparison) || reviewing || busy || pending) return;
    const parsed = scheduleCommand.safeParse({ workspaceId, expected: data.latest, requestId: crypto.randomUUID(), entry: entry() });
    if (!parsed.success) {
      const issue = parsed.error.issues[0], path = issue.path.slice(2);
      const row = typeof path[1] === "number" ? `${String(path[0])} row ${path[1] + 1} · ` : "";
      refusal.refuse({ field: issue.path.slice(1).join("."), error: prepared?.error ?? `Check ${row}${String(issue.path.at(-1))}.` });
      return;
    }
    if (form.kind === "draft" && comparison && !await confirm({
      headline: action + "?",
      prompt: draft ? `Replace all of draft ${draft.revision} with your entries?` : `Start a new draft from your entries against edition ${comparison.revision}?`,
      consequence: "Only your entries will appear in the new draft. Earlier editions stay on file.", confirmLabel: action,
    })) return;
    if (form.kind !== "draft" && !await confirm({
      headline: action + "?",
      prompt: [form.decisionBody, form.decisionDay, form.decisionReference, form.reason].filter(Boolean).join(" · "),
      consequence: form.kind === "correction" ? `This corrects edition ${current?.revision}. The original decision and earlier entries stay on file.` :
        "This records a decision the body has already made.", confirmLabel: action,
    })) return;
    await save(parsed.data);
  }

  return <article id="program-schedule" className="module-section-surface min-w-0 space-y-4 [overflow-wrap:anywhere]" {...refusal.pressed}>
    <h2 className="module-section-title">Programming schedule</h2>
    {notice && <p role="status">{notice}</p>}
    {data === undefined && <p role="status">Loading schedule…</p>}
    {data === null && <div role="alert">The schedule could not be loaded. <Button variant="outline" onClick={reload}>Try again</Button></div>}
    {data && <>
      {current ? <>
        <h3 className="font-semibold">In force · Edition {current.revision}</h3>
        <EditionDetails key={current.revision} edition={current} />
        <Balances after={current.content_json} />
        <EditionActions workspaceId={workspaceId} programId={programId} edition={current} />
      </> : <p>No opening schedule recorded</p>}
      {draft && <>
        <h3 className="font-semibold">Open draft · Compared with edition {current?.revision}</h3>
        {stale && <p role="alert">The schedule changed after this draft. Review and save the draft again before recording adoption.</p>}
        <EditionDetails key={draft.revision} edition={draft} />
        <Balances before={current?.content_json} after={draft.content_json} />
        {!stale && <EditionActions workspaceId={workspaceId} programId={programId} edition={draft} before={current?.content_json} />}
      </>}
      {data.latest > 1 && <div className="flex flex-wrap items-end gap-2" data-nothing-to-save="">
        <label>Edition history (1 to {data.latest})<Input type="number" min="1" max={data.latest} value={history} onChange={e => setHistory(e.target.value)} /></label>
        {/^[1-9]\d*$/.test(history) && Number(history) <= data.latest &&
          <Button asChild variant="outline"><Link target="_blank" prefetch={false} href={`/programs/${programId}/schedule?workspaceId=${workspaceId}&revision=${history}`}>Open edition</Link></Button>}
      </div>}
      {canEdit && !form && !pending && <div className="flex flex-wrap gap-2">
        {!current && canRecord && <Button disabled={busy} onClick={() => start("opening")}>Enter opening schedule</Button>}
        {current && <Button disabled={busy} onClick={() => start("draft")}>{draft ? "Edit draft" : "Draft amendment"}</Button>}
        {current && canRecord && <Button variant="outline" disabled={busy} onClick={() => start("correction")}>Correct entry</Button>}
        {draft && canRecord && !stale && <Button disabled={busy} onClick={() => start("adopted")}>Record adoption</Button>}
        {draft && <Button variant="outline" disabled={busy} onClick={async () => {
          if (await confirm({ headline: "Discard draft?", prompt: `Edition ${draft.revision}`,
            consequence: "The draft stays in the edition history.", confirmLabel: "Discard draft" })) {
            await save({ workspaceId, requestId: crypto.randomUUID(), expected: data.latest, entry: { kind: "discarded" } });
          }
        }}>{busy ? "Saving…" : "Discard draft"}</Button>}
      </div>}
    </>}
    {canEdit && state.suspended && <p role="status">Only an owner or admin can retry your earlier decision.</p>}
    {canEdit && pending && (canRecord || isAmendment(pending)
      ? <RetrySave busy={busy} what={scheduleTitles[pending.entry.kind]} onRetry={() => void save(pending)} />
      : <p role="alert">You need owner or admin access to retry your last save.</p>)}
    {canEdit && form && <form key={form.kind + (form.queued?.length ?? 0)} className="space-y-3" onSubmit={e => { e.preventDefault(); void submit(); }}>
      {!!form.queued?.length && <p role="status">Another {form.queued[0].kind === "draft" ? "amendment" : "decision"} is kept in this tab. Save or cancel these edits to review it.</p>}
      {state.showAmendment && state.heldAdoption !== null &&
        <p role="status">This tab keeps the adoption details for draft {state.heldAdoption}. They apply only to that draft.</p>}
      {!kept && <p role="alert">This tab cannot keep unsaved edits after a reload.</p>}
      {different && data && <p role="alert">The schedule changed. {comparison
        ? "Review the differences below before saving." : "Cancel your edits and review the latest edition."}</p>}
      {comparison && <Changes latest={comparison} form={form} />}
      <fieldset disabled={busy || !!pending || !data} className="grid min-w-0 gap-3">
        <legend className="font-semibold">{form.kind === "adopted" ? `Adoption of draft ${form.expected}` : scheduleTitles[form.kind]}</legend>
        {form.kind !== "adopted" && <>
          <label>Source document{form.kind !== "opening" && " (optional)"}<Input name="sourceNote" maxLength={500} required={form.kind === "opening"}
            value={form.sourceNote} onChange={e => setForm({ ...form, sourceNote: e.target.value })} /></label>
          <ScheduleFields value={form.content} projects={projects} onReview={setReviewing} change={content => setForm({ ...form, content })} />
          {prepared?.content && <Balances before={current?.content_json} after={prepared.content} />}
          {prepared?.error && <p role="alert">{prepared.error}</p>}
        </>}
        {form.kind === "correction" && <label>Reason for correction<Input name="reason" required maxLength={500} value={form.reason} onChange={e => setForm({ ...form, reason: e.target.value })} /></label>}
        {form.kind !== "draft" &&
          (["decisionBody","decisionDay","decisionReference"] as const).map((field,i) => <label key={field}>
            {["Adopting body","Date adopted","Resolution or minutes reference"][i]}
            <Input type={i === 1 ? "date" : "text"} required maxLength={500} name={field} value={form[field]} onChange={e => setForm({ ...form, [field]: e.target.value })} />
          </label>)}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={reviewing || (different && !comparison)}>{busy ? "Saving…" : action}</Button>
          {form.kind === "adopted" && draft && !different &&
            <Button type="button" variant="outline" onClick={() => start("draft")}>Edit draft</Button>}
          <Button type="button" variant="outline" onClick={async () => {
            if (await confirm({ headline: "Cancel edits?", consequence: "Unsaved changes will be lost.", confirmLabel: "Cancel edits" })) {
              setForm(nextForm(form)); setReviewing(false); refusal.clear();
            }
          }}>Cancel edits</Button>
        </div>
      </fieldset>
    </form>}
    {confirmDialog}
  </article>;
}
