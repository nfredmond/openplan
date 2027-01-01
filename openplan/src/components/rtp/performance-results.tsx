"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useInlineFormFocus } from "@/components/projects/use-inline-form-focus";
import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { useEntryRefusal } from "@/components/ui/entry-refusal";
import { Input } from "@/components/ui/input";
import { RetrySave } from "@/components/ui/retry-save";
import { Textarea } from "@/components/ui/textarea";
import { sendRecoverableSave } from "@/lib/http/recoverable-save";
import { resultNumber, resultYears, type ResultEntry } from "@/lib/rtp/performance-results";
import { formatWorkspaceTime, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import { PerformanceResultTable } from "./performance-result-table";

export type PlanResults = {
  workspaceId: string; userId: string; planUpdatedAt: string; calendar: WorkspaceCalendar | null; rows: ResultEntry[] | null;
};

type Command = { requestId: string; measureId: string; result: Record<string, string | boolean> };

type Draft = {
  requestId?: string; row?: Pick<ResultEntry, "id" | "yr" | "unit" | "plan_title">; withdraw: boolean; updatedAt: string; planUpdatedAt: string;
  year: string; value: string; source: string; note: string; reason: string;
};

function pendingSave(key: string): Command | null {
  return JSON.parse(localStorage.getItem(key) ?? "null");
}

type ResultProps = {
  plan: PlanResults; cycleId: string; measure: { id: string; label: string; updatedAt?: string; unit: string | null }; canWrite: boolean;
};

export function PerformanceResults(props: ResultProps) {
  const { plan, cycleId, measure } = props;
  const scope = [plan.workspaceId, plan.userId, cycleId, measure.id].join(":");
  return <ResultEditor key={scope} {...props} draftKey={"plan-result-draft:" + scope} />;
}

function ResultEditor({ plan, cycleId, measure, canWrite, draftKey }: ResultProps & { draftKey: string }) {
  const rows = plan.rows?.filter((row) => row.measure_id === measure.id) ?? [];
  const years = resultYears(rows);
  const router = useRouter();
  const { confirm, confirmDialog } = useConfirmDialog();
  const refusal = useEntryRefusal();
  const [draft, restoreDraft] = useState<Draft | null>(null);
  const [storageError, setStorageError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState<Command | null>(null);
  const key = "plan-result:" + plan.userId + ":" + cycleId + ":" + measure.id;
  const writable = canWrite && !!measure.updatedAt && !!plan.rows;
  useEffect(() => {
    if (!writable) return;
    try {
      setPending(pendingSave(key));
    } catch { setMessage("Check the saved results before entering this one again."); }
  }, [key, writable]);
  // A retry is shared across tabs. Unsent edits belong only to this tab, even
  // when the whole measures section disappears after a failed read.
  useEffect(() => {
    if (!writable) return;
    try {
      const saved = sessionStorage.getItem(draftKey);
      if (saved) {
        const stored: Draft = JSON.parse(saved);
        restoreDraft((current) => current ?? stored);
      }
    } catch { setStorageError(true); }
  }, [draftKey, writable]);

  function setDraft(next: Draft | null, confirmedId?: string) {
    restoreDraft(next);
    try {
      if (next) sessionStorage.setItem(draftKey, JSON.stringify(next));
      else {
        const saved = sessionStorage.getItem(draftKey);
        if (!confirmedId || (saved && JSON.parse(saved).requestId === confirmedId)) sessionStorage.removeItem(draftKey);
      }
      setStorageError(false);
    } catch { setStorageError(true); }
  }

  const focus = useInlineFormFocus<HTMLButtonElement>(!!draft);
  useLeaveWarning(!!draft && (!pending || pending.requestId !== draft.requestId));

  function retryLabel(command: Command) {
    const year = command.result?.year ?? rows.find((entry) => entry.id === command.result?.corrects)?.yr;
    return (command.result?.withdrawn ? "Withdrawal" : "Result") + (year ? " for " + year : "");
  }

  function open(row?: ResultEntry, withdraw = false) {
    setMessage("");
    refusal.clear();
    setDraft({
      row: row && { id: row.id, yr: row.yr, unit: row.unit, plan_title: row.plan_title },
      withdraw, updatedAt: measure.updatedAt!, planUpdatedAt: plan.planUpdatedAt,
      year: String(row?.yr ?? ""), value: row?.value ?? "", source: row?.source ?? "", note: row?.note ?? "", reason: "",
    });
  }

  async function save(command: Command) {
    setBusy(true);
    setMessage("");
    refusal.clear();
    try {
      const result = await sendRecoverableSave("/api/rtp-cycles/" + cycleId + "/performance-measures", key, command, pending, plan.userId);
      if (result.outcome === "unknown" && result.message) setMessage(result.message);
      if (result.outcome === "held" || result.outcome === "unknown") {
        setPending(result.outcome === "held" ? result.command : command);
        return;
      }
      // The save helper clears only this request. Another tab may have
      // replaced it while the request was in flight.
      if (result.outcome === "refused" && result.kept) setPending(command);
      else {
        try { setPending(pendingSave(key)); } catch { setPending(null); }
      }
      if (result.outcome === "refused") {
        if (pending || !refusal.refuse(result.body)) setMessage(result.body.error ?? "Check the result and try again.");
        return;
      }
      if (pending && draft && command.requestId !== draft.requestId) {
        setMessage(retryLabel(command) + " saved. Your entry below is still unsent.");
      } else {
        setDraft(null, command.requestId);
        setMessage("Result saved.");
      }
      router.refresh();
    } finally { setBusy(false); }
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || busy || pending) return;
    const { row, withdraw, updatedAt, planUpdatedAt } = draft;
    if (withdraw && !(await confirm({
      headline: "Withdraw result", prompt: "Withdraw the result for " + row?.yr + "?",
      consequence: "It stays in the history.", confirmLabel: "Withdraw result",
    }))) return;
    const requestId = crypto.randomUUID();
    setDraft({ ...draft, requestId });
    await save({ requestId, measureId: measure.id, result: {
      updatedAt, planUpdatedAt,
      ...(row ? { corrects: row.id, reason: draft.reason.trim() } : {}),
      ...(withdraw ? { withdrawn: true } : { year: draft.year.trim(), value: draft.value.trim(), source: draft.source.trim(), note: draft.note.trim() }),
    } });
  }

  function field(name: "year" | "value" | "source" | "note" | "reason") {
    return {
      name, value: draft?.[name] ?? "",
      onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        if (draft) setDraft({ ...draft, requestId: undefined, [name]: event.target.value });
      },
    };
  }

  const row = draft?.row;
  return <div {...refusal.pressed} className="min-w-0 space-y-3 text-sm [overflow-wrap:anywhere]">
    {!years.length && <h4 className="font-semibold">Performance results</h4>}
    {!plan.rows ? <p role="alert">Performance results could not be loaded. Reload to try again.</p> :
      !years.length ? <p>No results recorded</p> :
      <PerformanceResultTable label="Performance results" years={years} detail={(entry) => <>
        {entry.note && <p>Note: {entry.note}</p>}
        {writable && <div className="mt-2 flex flex-wrap gap-1">
          <Button type="button" size="xs" variant="outline" disabled={!!draft || !!pending} onClick={() => open(entry)}>Correct</Button>
          <Button type="button" size="xs" variant="ghost" disabled={!!draft || !!pending} onClick={() => open(entry, true)}>Withdraw</Button>
        </div>}
      </>} />}
    {rows.length > 0 && <details>
      <summary className="cursor-pointer font-semibold">Result history</summary>
      <ol>{[...rows].sort((a, b) => b.recorded_at.localeCompare(a.recorded_at)).map((entry) =>
        <li className="mt-2 border-t pt-2" key={entry.id}>
          {formatWorkspaceTime(entry.recorded_at, plan.calendar)} · {entry.withdrawn ? "Withdrawn" : entry.corrects ? "Corrected" : "Recorded"}
          <p>{entry.plan_title} · {entry.yr} · {resultNumber(entry.value)} {entry.unit} · {entry.source}</p>
          {entry.note && <p>Note: {entry.note}</p>}
          {entry.reason && <p>Reason: {entry.reason}</p>}
        </li>)}</ol>
    </details>}
    {writable && storageError && <p role="alert">This tab could not update the draft. Copy your entry before reloading.</p>}
    {message && <p role="status">{message}</p>}
    {writable && pending && <RetrySave what={retryLabel(pending)} busy={busy} onRetry={() => void save(pending)} />}
    {writable && !pending && !draft && <Button ref={focus.triggerRef} type="button" size="sm" variant="outline" onClick={() => open()}>Add result</Button>}
    {writable && draft && <form ref={focus.formRef} onSubmit={submit}>
      <fieldset className="grid min-w-0 gap-3 rounded-lg border p-3 sm:grid-cols-2" disabled={busy || !!pending}>
        <legend className="font-semibold">{draft.withdraw ? "Withdraw result" : row ? "Correct result" : "New result"} · {row ? row.plan_title + " · " + row.yr : measure.label}</legend>
        {!draft.withdraw && <>
          <label>Year<Input {...field("year")} required inputMode="numeric" maxLength={4} /></label>
          <label>Result {row ? row.unit : measure.unit}<Input {...field("value")} required inputMode="decimal" /></label>
          <label className="col-span-full">Source<Input {...field("source")} required maxLength={500} /></label>
          <label className="col-span-full">Note<Textarea {...field("note")} maxLength={1000} /></label>
        </>}
        {row && <label className="col-span-full">Reason<Input {...field("reason")} required maxLength={500} /></label>}
        <div className="col-span-full flex flex-wrap gap-2">
          <Button type="submit" size="sm">{busy ? "Saving…" : draft.withdraw ? "Withdraw result" : "Save result"}</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setDraft(null)}>Cancel</Button>
        </div>
      </fieldset>
    </form>}
    {confirmDialog}
  </div>;
}
