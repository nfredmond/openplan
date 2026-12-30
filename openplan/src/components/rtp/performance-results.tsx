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
  userId: string; planUpdatedAt: string; calendar: WorkspaceCalendar | null; rows: ResultEntry[] | null;
};

type Command = { requestId: string; measureId: string; result: Record<string, string | boolean> };

export function PerformanceResults({ plan, cycleId, measure, canWrite }: {
  plan: PlanResults; cycleId: string; measure: { id: string; label: string; updatedAt?: string; unit: string | null }; canWrite: boolean;
}) {
  const rows = plan.rows?.filter((row) => row.measure_id === measure.id) ?? [];
  const years = resultYears(rows);
  const router = useRouter();
  const { confirm, confirmDialog } = useConfirmDialog();
  const refusal = useEntryRefusal();
  const [draft, setDraft] = useState<{ requestId?: string; row?: ResultEntry; withdraw: boolean; updatedAt: string; planUpdatedAt: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState<Command | null>(null);
  const key = "plan-result:" + plan.userId + ":" + cycleId + ":" + measure.id;
  const writable = canWrite && !!measure.updatedAt && !!plan.rows;
  useEffect(() => {
    if (!writable) return;
    try {
      const raw = localStorage.getItem(key);
      if (raw) setPending(JSON.parse(raw));
    } catch { setMessage("Check the saved results before entering this one again."); }
  }, [key, writable]);
  const focus = useInlineFormFocus<HTMLButtonElement>(!!draft);
  useLeaveWarning(!!draft && (!pending || pending.requestId !== draft.requestId));

  function retryLabel(command: Command) {
    const year = command.result?.year ?? rows.find((entry) => entry.id === command.result?.corrects)?.yr;
    return (command.result?.withdrawn ? "Withdrawal" : "Result") + (year ? " for " + year : "");
  }

  function open(row?: ResultEntry, withdraw = false) {
    setMessage("");
    refusal.clear();
    setDraft({ row, withdraw, updatedAt: measure.updatedAt!, planUpdatedAt: plan.planUpdatedAt });
  }

  async function save(command: Command) {
    setBusy(true);
    setMessage("");
    refusal.clear();
    try {
      const result = await sendRecoverableSave("/api/rtp-cycles/" + cycleId + "/performance-measures", key, command, pending, plan.userId);
      if (result.outcome === "held" || result.outcome === "unknown") {
        setPending(result.outcome === "held" ? result.command : command);
        return;
      }
      if (result.outcome === "refused") {
        setPending(result.kept ? command : null);
        if (pending || !refusal.refuse(result.body)) setMessage(result.body.error ?? "Check the result and try again.");
        return;
      }
      setPending(null);
      if (pending && draft && command.requestId !== draft.requestId) {
        setMessage(retryLabel(command) + " saved. Your entry below is still unsent.");
      } else {
        setDraft(null);
        setMessage("Result saved.");
      }
      router.refresh();
    } finally { setBusy(false); }
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || busy || pending) return;
    const { row, withdraw, updatedAt, planUpdatedAt } = draft;
    const fields = new FormData(event.currentTarget);
    const field = (name: string) => String(fields.get(name) ?? "").trim();
    if (withdraw && !(await confirm({
      headline: "Withdraw result", prompt: "Withdraw the result for " + row?.yr + "?",
      consequence: "It stays in the history.", confirmLabel: "Withdraw result",
    }))) return;
    const requestId = crypto.randomUUID();
    setDraft({ ...draft, requestId });
    await save({ requestId, measureId: measure.id, result: {
      updatedAt, planUpdatedAt,
      ...(row ? { corrects: row.id, reason: field("reason") } : {}),
      ...(withdraw ? { withdrawn: true } : { year: field("year"), value: field("value"), source: field("source"), note: field("note") }),
    } });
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
    {message && <p role="status">{message}</p>}
    {writable && pending && <RetrySave what={retryLabel(pending)} busy={busy} onRetry={() => void save(pending)} />}
    {writable && !pending && !draft && <Button ref={focus.triggerRef} type="button" size="sm" variant="outline" onClick={() => open()}>Add result</Button>}
    {writable && draft && <form ref={focus.formRef} onSubmit={submit}>
      <fieldset className="grid min-w-0 gap-3 rounded-lg border p-3 sm:grid-cols-2" disabled={busy || !!pending}>
        <legend className="font-semibold">{draft.withdraw ? "Withdraw result" : row ? "Correct result" : "New result"} · {row ? row.plan_title + " · " + row.yr : measure.label}</legend>
        {!draft.withdraw && <>
          <label>Year<Input name="year" required inputMode="numeric" maxLength={4} defaultValue={row?.yr} /></label>
          <label>Result {row ? row.unit : measure.unit}<Input name="value" required inputMode="decimal" defaultValue={row?.value} /></label>
          <label className="col-span-full">Source<Input name="source" required maxLength={500} defaultValue={row?.source} /></label>
          <label className="col-span-full">Note<Textarea name="note" maxLength={1000} defaultValue={row?.note ?? ""} /></label>
        </>}
        {row && <label className="col-span-full">Reason<Input name="reason" required maxLength={500} /></label>}
        <div className="col-span-full flex flex-wrap gap-2">
          <Button type="submit" size="sm">{busy ? "Saving…" : draft.withdraw ? "Withdraw result" : "Save result"}</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setDraft(null)}>Cancel</Button>
        </div>
      </fieldset>
    </form>}
    {confirmDialog}
  </div>;
}
