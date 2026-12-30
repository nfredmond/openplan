"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { useEntryRefusal } from "@/components/ui/entry-refusal";
import { Input } from "@/components/ui/input";
import { RetrySave } from "@/components/ui/retry-save";
import { Textarea } from "@/components/ui/textarea";
import { expectedUserHeader } from "@/lib/http/expected-user";
import { sendRecoverableSave } from "@/lib/http/recoverable-save";
import { formatWorkspaceRecordTime, formatWorkspaceTime, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";

type FileIdentity = { kind: string; generatedAt: string; digest: string };
type Delivery = {
  file_identity: FileIdentity;
  id: string; artifact_id: string; day: string; organization: string; note: string | null;
  corrects: string | null; reason: string | null; withdrawn: boolean; recorded_at: string;
};
type FileRef = { id: string; artifact_kind: string };
type GeneratedFile = FileRef & { generated_at: string | null };
type Command = {
  workspaceId: string; fileIdentity: FileIdentity;
  artifactId: string; requestId: string; organization?: string; day?: string; note?: string;
  corrects?: string; reason?: string; withdrawn?: true;
};
type History = { current: Delivery[]; past: Delivery[]; earlier: Set<string> };

// Compare UTC PostgREST times without losing submillisecond precision. Z
// and +00:00 are equivalent, and an absent fraction sorts before a fraction.
function utcTime(value: string) {
  return value.replace(/(?:Z|\+00:00)$/, "").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

// Files arrive newest first, deliveries by receipt day then entry time, newest
// first. For two receipts on the same day prefer the newer edition.
function histories(files: FileRef[], rows: Delivery[]) {
  const byFile = new Map<string, History>();
  const replaced = new Set(rows.map(row => row.corrects));
  const newest = new Set<string>();
  const latest = new Map<string, { row: Delivery; history: History; older: boolean }>();
  for (const file of files) byFile.set(file.id, { current: [], past: [], earlier: new Set() });
  for (const row of rows) {
    const history = byFile.get(row.artifact_id);
    if (!history) throw new Error("The list of files changed");
    (row.withdrawn || replaced.has(row.id) ? history.past : history.current).push(row);
  }
  for (const file of files) {
    const history = byFile.get(file.id)!;
    // Receipt dates can move backwards. Display changes in recording order.
    history.past.sort((a, b) => utcTime(a.recorded_at).localeCompare(utcTime(b.recorded_at)));
    const older = newest.has(file.artifact_kind);
    newest.add(file.artifact_kind);
    for (const row of history.current) {
      const key = file.artifact_kind + ":" + row.organization.trim().replace(/\s+/g, " ").toLowerCase();
      const prior = latest.get(key);
      if (!prior || row.day > prior.row.day) latest.set(key, { row, history, older });
    }
  }
  for (const { row, history, older } of latest.values()) if (older) history.earlier.add(row.id);
  return byFile;
}

type Context = {
  url: string; reportId: string; calendar: WorkspaceCalendar | null; reload: () => Promise<void>;
  data?: { userId: string; workspaceId: string; byFile: Map<string, History> };
};
const Deliveries = createContext<Context | null>(null);

// One private history read for all files. Verify an individual download only when starting an entry.
export function DeliveryHistory({ reportId, files, calendar, children }: {
  reportId: string; files: FileRef[]; calendar: WorkspaceCalendar | null; children: ReactNode;
}) {
  const url = `/api/reports/${reportId}/deliveries`;
  const [data, setData] = useState<Context["data"]>();
  const [failed, setFailed] = useState(false);
  const read = useRef(0);
  const reload = useCallback(async () => {
    const attempt = ++read.current;
    setFailed(false);
    try {
      const response = await fetch(url, { cache: "no-store" });
      if (!response.ok) throw new Error();
      const { userId, workspaceId, rows } = await response.json();
      if (!userId || !workspaceId || !Array.isArray(rows)) throw new Error();
      if (attempt === read.current) setData({ userId, workspaceId, byFile: histories(files, rows) });
    } catch {
      if (attempt === read.current) { setData(undefined); setFailed(true); }
    }
  }, [url, files]);
  useEffect(() => { if (files.length) void reload(); }, [files, reload]);
  if (!files.length) return children;
  return <Deliveries.Provider value={{ url, reportId, data, calendar, reload }}>
    {!data && !failed && <p role="status" className="text-sm print:hidden">Loading delivery records…</p>}
    {failed && <p role="alert" className="text-sm print:hidden">Delivery records could not be loaded. Reload this page to try again.</p>}
    {children}
  </Deliveries.Provider>;
}

export function FileDeliveries({ artifact }: { artifact: GeneratedFile }) {
  const context = useContext(Deliveries);
  const history = context?.data?.byFile.get(artifact.id);
  if (!history || !context?.data) return null;
  const { userId, workspaceId } = context.data;
  const scope = `report-delivery:${userId}:${workspaceId}:${context.reportId}:${artifact.id}`;
  return <DeliveryEditor key={scope} storageKey={scope} {...context} userId={userId} workspaceId={workspaceId}
    artifact={artifact} history={history} />;
}

function DeliveryEditor({ url, reload, calendar, history, artifact, userId, workspaceId, storageKey: key }: Context & {
  history: History; artifact: GeneratedFile; userId: string; workspaceId: string; storageKey: string;
}) {
  const artifactId = artifact.id;
  const [form, setForm] = useState<{ fileIdentity: FileIdentity; row?: Delivery; withdraw?: boolean } | null>(null);
  const [pending, setPending] = useState<Command | null>(null);
  const [busy, setBusy] = useState(false);
  const heldDraft = useRef(false);
  const [notice, setNotice] = useState("");
  const { confirm, confirmDialog } = useConfirmDialog();
  const refusal = useEntryRefusal();
  useEffect(() => {
    try {
      const kept = JSON.parse(localStorage.getItem(key) ?? "null");
      if (kept?.artifactId === artifactId && kept.workspaceId === workspaceId) setPending(kept);
    } catch { setNotice("Check the records below before trying your last save again."); }
  }, [key, artifactId, workspaceId]);

  async function startEntry() {
    setBusy(true);
    setNotice("");
    try {
      const response = await fetch(`${url}?artifactId=${artifactId}`, {
        cache: "no-store", headers: expectedUserHeader(userId),
      });
      if (!response.ok) throw new Error();
      const file = await response.json();
      if (file.workspaceId !== workspaceId || file.fileIdentity?.kind !== artifact.artifact_kind ||
          !artifact.generated_at || utcTime(file.fileIdentity.generatedAt) !== utcTime(artifact.generated_at)) throw new Error();
      setForm({ fileIdentity: file.fileIdentity });
    } catch {
      setNotice("The file could not be verified. Reload and try again.");
    } finally { setBusy(false); }
  }

  async function save(command: Command) {
    setBusy(true);
    setNotice("");
    refusal.clear();
    try {
      const result = await sendRecoverableSave(url, key, command, pending, userId);
      if (result.outcome === "unknown" || result.outcome === "held") {
        if (result.outcome === "held") {
          heldDraft.current = true;
          setNotice("Retry the earlier save first. Your entry is still below.");
        }
        setPending(result.outcome === "held" ? result.command : command);
        return;
      }
      if (result.outcome === "saved" || !result.kept) setPending(null);
      if (result.outcome === "refused") {
        if (!result.kept) heldDraft.current = false;
        if (pending || !refusal.refuse(result.body)) setNotice(result.body.error ?? "Check the entry and try again.");
        return;
      }
      if (!heldDraft.current) setForm(null);
      setNotice(heldDraft.current ? "Earlier save confirmed. Save your entry below." : "Saved.");
      heldDraft.current = false;
      await reload();
    } finally { setBusy(false); }
  }

  const date = (day: string) => formatWorkspaceRecordTime(day, calendar);
  const row = form?.row;
  const action = form?.withdraw ? "Withdraw" : row ? "Correct" : "Record";
  // Several files and organizations share a page, so each control names its own.
  const file = `${artifact.artifact_kind.toUpperCase()} generated ${formatWorkspaceTime(artifact.generated_at, calendar)}`;
  const title = (action: string, entry: Delivery) => `${action} delivery for ${entry.organization} · ${date(entry.day)}`;
  const label = (action: string, entry?: Delivery) => entry ? `${title(action, entry)}, ${file}` : `${action} delivery of ${file}`;
  function describe(entry: Delivery) {
    return <>
      <strong>{entry.organization}</strong> · {date(entry.day)}
      {entry.note && <p>{entry.note}</p>}
      {entry.reason && <p>{entry.withdrawn ? "Withdrawn" : "Corrected"} · {entry.reason}</p>}
    </>;
  }
  const canStart = !form && !busy && !pending;
  return <div className="min-w-0 space-y-2 border-t pt-2 text-sm [overflow-wrap:anywhere] print:hidden" {...refusal.pressed}>
    {history.current.length === 0 ? <p className="text-muted-foreground">No delivery recorded</p> : <p className="font-medium">Received by</p>}
    {history.current.map(entry => <div key={entry.id}>
      {describe(entry)}
      {history.earlier.has(entry.id) && <p className="font-medium text-amber-800 dark:text-amber-300">Has an earlier version</p>}
      {canStart && <div className="flex flex-wrap gap-2">
        <Button variant="link" size="sm" aria-label={label("Correct", entry)} onClick={() => { setNotice(""); setForm({ fileIdentity: entry.file_identity, row: entry }); }}>Correct</Button>
        <Button variant="link" size="sm" aria-label={label("Withdraw", entry)} onClick={() => { setNotice(""); setForm({ fileIdentity: entry.file_identity, row: entry, withdraw: true }); }}>Withdraw</Button>
      </div>}
    </div>)}
    {history.past.length > 0 && <details>
      <summary className="cursor-pointer">Delivery history</summary>
      {history.past.map(entry => <div key={entry.id} className="mt-2 text-muted-foreground">
        {describe(entry)}
        <p>Recorded {date(entry.recorded_at)}</p>
      </div>)}
    </details>}
    {notice && <p role="status">{notice}</p>}
    {pending && <RetrySave what={pending.organization ?? pending.reason} busy={busy} onRetry={() => void save(pending)} />}
    {canStart && <Button variant="outline" size="sm" aria-label={label("Record")} onClick={() => void startEntry()}>Record delivery</Button>}
    {form && <form onSubmit={async event => {
      event.preventDefault();
      const values = new FormData(event.currentTarget);
      const value = (name: string) => String(values.get(name) ?? "").trim();
      if (form.withdraw && row && !await confirm({
        headline: "Withdraw delivery record?", prompt: `${row.organization} · ${date(row.day)}`,
        consequence: "The entry will stay in delivery history.", confirmLabel: "Withdraw record",
      })) return;
      await save({
        requestId: crypto.randomUUID(), artifactId, workspaceId, fileIdentity: form.fileIdentity,
        ...(row ? { corrects: row.id, reason: value("reason") } : {}),
        ...(form.withdraw ? { withdrawn: true } : { organization: value("organization"), day: value("day"), note: value("note") }),
      });
    }}>
      <fieldset disabled={busy || !!pending} aria-label={label(action, row)} className="grid min-w-0 gap-2">
        <legend className="font-medium">{row ? title(action, row) : "Record delivery"}</legend>
        {!form.withdraw && <>
          <label>Organization<Input name="organization" defaultValue={row?.organization} required maxLength={200} /></label>
          <label>Date received<Input name="day" type="date" defaultValue={row?.day} required /></label>
          <label>Note (optional)<Textarea name="note" defaultValue={row?.note ?? ""} maxLength={1000} /></label>
        </>}
        {row && <label>Reason<Input name="reason" required maxLength={500} /></label>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit">{busy ? "Saving…" : form.withdraw ? "Withdraw record" : "Save record"}</Button>
          <Button type="button" variant="outline" onClick={() => { setForm(null); refusal.clear(); }}>Cancel</Button>
        </div>
      </fieldset>
    </form>}
    {confirmDialog}
  </div>;
}
