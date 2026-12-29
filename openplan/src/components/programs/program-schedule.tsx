"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { useEntryRefusal } from "@/components/ui/entry-refusal";
import { Input } from "@/components/ui/input";
import { RetrySave } from "@/components/ui/retry-save";
import { expectedUserHeader } from "@/lib/http/expected-user";
import { sendRecoverableSave } from "@/lib/http/recoverable-save";
import { useKeptDraft } from "@/lib/ui/use-kept-draft";
import {
  scheduleAmount, scheduleCommand, scheduleTitles, type Schedule, type ScheduleCommand, type ScheduleRead,
} from "@/lib/programs/schedule";
import { ScheduleFields } from "./schedule-fields";
import { Balances, EditionActions, EditionDetails } from "./schedule-review";

type Props = {
  userId: string; programId: string; canEdit: boolean; canRecord: boolean;
  projects: { id: string; name: string }[];
};

const field = z.string();
const amount = z.object({ year: field, fund: field, amount: field });
const keptForm = z.object({
  expected: z.number().int(), kind: z.enum(["opening", "draft", "correction", "adopted"]),
  sourceNote: field, reason: field, decisionBody: field, decisionDay: field, decisionReference: field,
  content: z.object({
    years: z.array(z.object({ label: field, start: field, end: field })),
    limits: z.array(amount), lines: z.array(amount.extend({ project: field, projectId: field.nullish(), phase: field })),
  }),
});
type Form = z.infer<typeof keptForm>;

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

export function ProgramSchedule({ userId, programId, canEdit, canRecord, projects }: Props) {
  const url = `/api/programs/${programId}/schedule`;
  const key = `program-schedule:${userId}:${programId}`;
  const [data, setData] = useState<ScheduleRead | null>();
  const [form, setForm] = useState<Form | null>(null);
  const [pending, setPending] = useState<ScheduleCommand | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [history, setHistory] = useState("");
  const { confirm, confirmDialog } = useConfirmDialog();
  const refusal = useEntryRefusal();
  const request = useRef(0);
  const reload = useCallback(async () => {
    const attempt = ++request.current;
    try {
      const response = await fetch(url, { cache: "no-store", headers: expectedUserHeader(userId) });
      if (!response.ok) throw new Error();
      const result = await response.json();
      if (!result || !Number.isInteger(result.latest) || !("current" in result) || !("selected" in result)) throw new Error();
      if (attempt === request.current) setData(result);
    } catch { if (attempt === request.current) setData(null); }
  }, [url, userId]);

  const kept = useKeptDraft(canEdit ? key + ":entry" : null, form, value => {
    if (!canEdit) return;
    const saved = keptForm.safeParse(value);
    if (saved.success && (saved.data.kind === "draft" || canRecord)) setForm(saved.data);
    try {
      const retry = scheduleCommand.safeParse(JSON.parse(localStorage.getItem(key) ?? "null"));
      if (retry.success) setPending(retry.data);
    } catch { setNotice("Check the schedule before trying your last save again."); }
  });

  useEffect(() => { void reload(); }, [reload]);

  const current = data?.current, draft = data?.selected;
  const stale = !!draft && current?.revision !== draft.based_on;
  const different = !!form && form.expected !== data?.latest;
  const prepared = form && form.kind !== "adopted" ? prepare(form.content) : null;
  const action = form?.kind === "draft" ? "Save draft" : form?.kind === "correction" ? "Record correction" : "Record adoption";
  function start(kind: Form["kind"]) {
    if (!data) return;
    const base = kind === "draft" && draft ? draft : current;
    setNotice("");
    refusal.clear();
    setForm({
      expected: data.latest, kind, sourceNote: base?.source_note ?? "", decisionBody: "", decisionDay: "",
      decisionReference: "", reason: "",
      content: base?.content_json ?? { years: [{ label: "", start: "", end: "" }], limits: [], lines: [] },
    });
  }

  async function save(command: ScheduleCommand) {
    setNotice("");
    refusal.clear();
    setBusy(true);
    try {
      const result = await sendRecoverableSave(url, key, command, pending, userId);
      if (result.outcome === "held" || result.outcome === "unknown") {
        setPending(result.outcome === "held" ? result.command : command);
        return;
      }
      if (result.outcome === "refused") {
        if (!result.kept) setPending(null);
        if (pending || result.conflict || !refusal.refuse(result.body)) setNotice(result.body.error ?? "Check the fields and try again.");
        if (result.conflict) await reload();
        return;
      }
      setPending(null);
      const retry = scheduleCommand.safeParse({ expected: form?.expected, requestId: command.requestId, entry: entry() });
      if (!pending || (retry.success && JSON.stringify(retry.data) === JSON.stringify(command))) setForm(null);
      setNotice(`Saved edition ${result.body.revision}.`);
      await reload();
    } finally { setBusy(false); }
  }

  function entry() {
    if (!form) return null;
    const { kind, decisionBody, decisionDay, decisionReference, sourceNote, reason } = form;
    const decision = { decisionBody, decisionDay, decisionReference };
    if (kind === "adopted") return { kind, ...decision };
    if (!prepared?.content) return null;
    return { kind, content: prepared.content, ...(sourceNote ? { sourceNote } : {}),
      ...(kind === "opening" ? decision : kind === "correction" ? { reason } : {}) };
  }

  async function submit() {
    if (!form || different || reviewing || busy || pending) return;
    const parsed = scheduleCommand.safeParse({ expected: form.expected, requestId: crypto.randomUUID(), entry: entry() });
    if (!parsed.success) {
      const issue = parsed.error.issues[0], path = issue.path.slice(2);
      const row = typeof path[1] === "number" ? `${String(path[0])} row ${path[1] + 1} · ` : "";
      refusal.refuse({ field: issue.path.slice(1).join("."), error: prepared?.error ?? `Check ${row}${String(issue.path.at(-1))}.` });
      return;
    }
    if (form.kind !== "draft" && !await confirm({
      headline: action + "?", prompt: form.kind === "correction" ? form.reason :
        `${form.decisionBody} · ${form.decisionDay} · ${form.decisionReference}`,
      consequence: form.kind === "correction" ? "The original decision and earlier entries stay on file." :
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
        <EditionActions programId={programId} edition={current} />
      </> : <p>No opening schedule recorded</p>}
      {draft && <>
        <h3 className="font-semibold">Open draft · Compared with edition {current?.revision}</h3>
        {stale && <p role="alert">The schedule changed after this draft. Review and save the draft again before recording adoption.</p>}
        <EditionDetails key={draft.revision} edition={draft} />
        <Balances before={current?.content_json} after={draft.content_json} />
        {!stale && <EditionActions programId={programId} edition={draft} before={current?.content_json} />}
      </>}
      {data.latest > 1 && <div className="flex flex-wrap items-end gap-2" data-nothing-to-save="">
        <label>Edition history (1 to {data.latest})<Input type="number" min="1" max={data.latest} value={history} onChange={e => setHistory(e.target.value)} /></label>
        {/^[1-9]\d*$/.test(history) && Number(history) <= data.latest &&
          <Button asChild variant="outline"><Link target="_blank" prefetch={false} href={`/programs/${programId}/schedule?revision=${history}`}>Open edition</Link></Button>}
      </div>}
      {canEdit && !form && !pending && <div className="flex flex-wrap gap-2">
        {!current && canRecord && <Button onClick={() => start("opening")}>Enter opening schedule</Button>}
        {current && <Button disabled={busy} onClick={() => start("draft")}>{draft ? "Edit draft" : "Draft amendment"}</Button>}
        {current && canRecord && <Button variant="outline" disabled={busy} onClick={() => start("correction")}>Correct entry</Button>}
        {draft && canRecord && !stale && <Button disabled={busy} onClick={() => start("adopted")}>Record adoption</Button>}
        {draft && <Button variant="outline" disabled={busy} onClick={async () => {
          if (await confirm({ headline: "Discard draft?", prompt: `Edition ${draft.revision}`,
            consequence: "The draft stays in the edition history.", confirmLabel: "Discard draft" })) {
            await save({ requestId: crypto.randomUUID(), expected: data.latest, entry: { kind: "discarded" } });
          }
        }}>{busy ? "Saving…" : "Discard draft"}</Button>}
      </div>}
    </>}
    {canEdit && pending && <RetrySave busy={busy} what={scheduleTitles[pending.entry.kind]} onRetry={() => void save(pending)} />}
    {canEdit && form && <form className="space-y-3" onSubmit={e => { e.preventDefault(); void submit(); }}>
      {!kept && <p role="alert">This tab cannot keep unsaved edits after a reload.</p>}
      {different && data && <p role="alert">The schedule changed. Compare your entries with the latest edition above.
        {form.kind === "draft" && <Button type="button" disabled={busy || !!pending} variant="outline" onClick={() => setForm({ ...form, expected: data.latest })}>Use latest comparison</Button>}
      </p>}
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
        {(form.kind === "opening" || form.kind === "adopted") &&
          (["decisionBody","decisionDay","decisionReference"] as const).map((field,i) => <label key={field}>
            {["Adopting body","Date adopted","Resolution or minutes reference"][i]}
            <Input type={i === 1 ? "date" : "text"} required maxLength={500} name={field} value={form[field]} onChange={e => setForm({ ...form, [field]: e.target.value })} />
          </label>)}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={reviewing || different}>{busy ? "Saving…" : action}</Button>
          <Button type="button" variant="outline" onClick={async () => {
            if (await confirm({ headline: "Cancel edits?", consequence: "Unsaved changes will be lost.", confirmLabel: "Cancel edits" })) {
              setForm(null); setReviewing(false); refusal.clear();
            }
          }}>Cancel edits</Button>
        </div>
      </fieldset>
    </form>}
    {confirmDialog}
  </article>;
}
