"use client";

import { createContext, useCallback, useContext, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { useEntryRefusal } from "@/components/ui/entry-refusal";
import { Input } from "@/components/ui/input";
import { RetrySave } from "@/components/ui/retry-save";
import { Textarea } from "@/components/ui/textarea";
import { expectedUserHeader } from "@/lib/http/expected-user";
import { sendRecoverableSave, type SaveOutcome } from "@/lib/http/recoverable-save";
import { formatWorkspaceRecordTime, formatWorkspaceTime, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";

type FileIdentity = { kind: string; generatedAt: string; digest: string };
type Delivery = {
  file_identity: FileIdentity;
  id: string; artifact_id: string; day: string; organization: string; note: string | null;
  corrects: string | null; reason: string | null; withdrawn: boolean; recorded_at: string;
};
type GeneratedFile = { id: string; artifact_kind: string; generated_at: string | null; deliveryDigest?: string };
type Command = {
  workspaceId: string; fileIdentity: FileIdentity;
  artifactId: string; requestId: string; organization?: string; day?: string; note?: string;
  corrects?: string; reason?: string; withdrawn?: true;
};
type History = { artifact: GeneratedFile; current: Delivery[]; past: Delivery[]; earlier: Set<string> };

// Compare UTC PostgREST times without losing submillisecond precision. Z
// and +00:00 are equivalent, and an absent fraction sorts before a fraction.
function utcTime(value: string) {
  return value.replace(/(?:Z|\+00:00)$/, "").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

function matchesFile(file: GeneratedFile, identity: FileIdentity) {
  return file.deliveryDigest && file.deliveryDigest === identity?.digest && identity.kind === file.artifact_kind &&
    file.generated_at && utcTime(identity.generatedAt) === utcTime(file.generated_at);
}

// Files arrive newest first, deliveries by receipt day then entry time, newest
// first. For two receipts on the same day prefer the newer edition.
function histories(files: GeneratedFile[], rows: Delivery[]) {
  const byFile = new Map<string, History>();
  const replaced = new Set(rows.map(row => row.corrects));
  const newest = new Map<string, string>();
  const latest = new Map<string, { row: Delivery; history: History; older: boolean }>();
  for (const file of files) {
    if (!file.deliveryDigest || !file.generated_at) throw new Error("The file could not be verified");
    if (!newest.has(file.artifact_kind)) newest.set(file.artifact_kind, utcTime(file.generated_at));
    byFile.set(file.id, { artifact: file, current: [], past: [], earlier: new Set() });
  }
  for (const row of rows) {
    const history = byFile.get(row.artifact_id);
    if (!history || !matchesFile(history.artifact, row.file_identity)) throw new Error("The list of files changed");
    (row.withdrawn || replaced.has(row.id) ? history.past : history.current).push(row);
  }
  for (const file of files) {
    const history = byFile.get(file.id)!;
    // Receipt dates can move backwards. Display changes in recording order.
    history.past.sort((a, b) => utcTime(a.recorded_at).localeCompare(utcTime(b.recorded_at)));
    // File IDs break sorting ties but do not establish a later edition.
    const older = utcTime(file.generated_at!) < newest.get(file.artifact_kind)!;
    for (const row of history.current) {
      const key = file.artifact_kind + ":" + row.organization.trim().replace(/\s+/g, " ").toLowerCase();
      const prior = latest.get(key);
      if (!prior || row.day > prior.row.day) latest.set(key, { row, history, older });
    }
  }
  for (const { row, history, older } of latest.values()) if (older) history.earlier.add(row.id);
  return byFile;
}

function accessDenied(status: unknown) {
  return status === 401 || status === 403 || status === 404;
}

type Context = {
  url: string; reportId: string; calendar: WorkspaceCalendar | null; reload: () => void;
  ready: boolean; denyAccess: () => void;
  data?: { files: GeneratedFile[]; userId: string; workspaceId: string; byFile: Map<string, History> };
};
const Deliveries = createContext<Context | null>(null);

// One private history read for all files. Verify an individual download only when starting an entry.
export function DeliveryHistory({ reportId, files, calendar, children }: {
  reportId: string; files: GeneratedFile[]; calendar: WorkspaceCalendar | null; children: ReactNode;
}) {
  const url = `/api/reports/${reportId}/deliveries`;
  const [data, setData] = useState<Context["data"]>();
  const [status, setStatus] = useState<"loading" | "ready" | "failed" | "denied">("loading");
  // A save may finish after the report has refreshed. Request a read of the
  // current files, without handing an old list back to the editor.
  const [revision, refresh] = useState(0);
  // A denial on any file invalidates the whole private view, including a read
  // that started before the denial. Only a fresh history can reopen it.
  const cancelRead = useRef<(() => void) | null>(null);
  const denyAccess = useCallback(() => {
    cancelRead.current?.();
    setData(undefined);
    setStatus("denied");
  }, []);
  const denied = status === "denied";
  const reload = useCallback(() => {
    setStatus("loading");
    refresh(value => value + 1);
  }, []);
  // Check the draft owner before paging history, even if a later page fails.
  const historyHeaders = useEffectEvent(() => expectedUserHeader(data?.userId));
  useEffect(() => {
    if (!files.length || denied) return;
    let current = true;
    cancelRead.current = () => { current = false; };
    async function read() {
      setStatus("loading");
      try {
        const response = await fetch(url, { cache: "no-store", headers: historyHeaders() });
        if (!response.ok) {
          if (current && accessDenied(response.status)) return denyAccess();
          throw new Error();
        }
        const { userId, workspaceId, rows } = await response.json();
        if (!current) return;
        // A new editor must not inherit drafts even if the file list is stale.
        setData(previous => previous?.userId === userId && previous?.workspaceId === workspaceId ? previous : undefined);
        if (!userId || !workspaceId || !Array.isArray(rows)) throw new Error();
        setData({ files, userId, workspaceId, byFile: histories(files, rows) });
        setStatus("ready");
      } catch {
        // Keep unsent forms mounted through a failed refresh, but hide stale history.
        if (current) setStatus("failed");
      }
    }
    void read();
    return cancelRead.current;
  }, [url, files, revision, denied, denyAccess]);
  if (!files.length) return children;
  const ready = status === "ready" && data?.files === files;
  return <Deliveries.Provider value={{ url, reportId, data, calendar, reload, ready, denyAccess }}>
    {status === "loading" && <p role="status" className="text-sm print:hidden">Loading delivery history…</p>}
    {(denied || status === "failed") && <div role="alert" className="text-sm print:hidden">
      <p>Delivery history could not be loaded. {denied ? "Check your sign-in and report access." : "Reload if the files changed."}</p>
      <Button type="button" variant="outline" size="sm" onClick={reload}>Retry history</Button>
    </div>}
    {children}
  </Deliveries.Provider>;
}

export function FileDeliveries({ artifactId }: { artifactId: string }) {
  const context = useContext(Deliveries);
  const history = context?.data?.byFile.get(artifactId);
  if (!history || !context?.data) return null;
  const { userId, workspaceId } = context.data;
  const { artifact } = history;
  const edition = `${artifact.artifact_kind}:${utcTime(artifact.generated_at ?? "")}:${artifact.deliveryDigest}`;
  const scope = `report-delivery:${userId}:${workspaceId}:${context.reportId}:${artifact.id}:${edition}`;
  return <DeliveryEditor key={scope} storageKey={scope} {...context} userId={userId} workspaceId={workspaceId}
    artifact={artifact} history={history} />;
}

function DeliveryEditor({ url, reload, denyAccess, ready, calendar, history, artifact, userId, workspaceId, storageKey: key }: Context & {
  history: History; artifact: GeneratedFile; userId: string; workspaceId: string; storageKey: string;
}) {
  const artifactId = artifact.id;
  const [form, setForm] = useState<{
    fileIdentity: FileIdentity; row?: Delivery; withdraw?: boolean; restored?: Omit<Command, "requestId">;
  } | null>(null);
  const [retries, setRetries] = useState<Command[]>([]);
  const [otherDrafts, setOtherDrafts] = useState<Command[]>([]);
  const [pending = null, ...displaced] = retries;
  const [busy, setBusy] = useState(false);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const editor = useRef<HTMLFormElement>(null);
  // Another tab can still retry a refused request. Reuse its ID whenever
  // this draft submits the same values, even after an edit and a revert.
  const draftRequests = useRef(new Map<string, string>());
  const [notice, setNotice] = useState("");
  const { confirm, confirmDialog } = useConfirmDialog();
  const refusal = useEntryRefusal();
  // The shared slot belongs to the latest save in any tab. Keep this tab's
  // outstanding requests separately so replacing that slot cannot lose them.
  const belongsHere = useCallback((item: Command) => (
    item?.artifactId === artifactId && item.workspaceId === workspaceId && !!item.requestId && matchesFile(artifact, item.fileIdentity)
  ), [artifactId, workspaceId, artifact]);
  const recover = useCallback(() => {
    const recovered = new Map<string, Command>();
    let blocked = false;
    let sharedId: string | undefined;
    try {
      const kept = JSON.parse(localStorage.getItem(key) ?? "null");
      if (kept !== null && !belongsHere(kept)) blocked = true;
      else if (kept) {
        sharedId = kept.requestId;
        recovered.set(kept.requestId, kept);
      }
    } catch { blocked = true; }
    try {
      const saved: Command[] = JSON.parse(sessionStorage.getItem(key) ?? "[]");
      for (const item of saved) {
        if (belongsHere(item)) recovered.set(item.requestId, item);
        else blocked = true;
      }
    } catch { blocked = true; }
    return { recovered, sharedId, blocked };
  }, [key, belongsHere]);
  useEffect(() => {
    const { recovered, blocked } = recover();
    if (blocked) setNotice("Check the records below before trying your last save again.");
    if (recovered.size) setRetries(current => current.length ? current : [...recovered.values()]);
  }, [recover]);

  function keepRetries(next: Command[]) {
    setRetries(next);
    try {
      if (next.length) sessionStorage.setItem(key, JSON.stringify(next));
      else sessionStorage.removeItem(key);
    } catch {
      setNotice("This browser could not update your saves. Keep this tab open and check the records.");
    }
  }

  function closeForm() {
    draftRequests.current.clear();
    refusal.clear();
    setForm(null);
  }

  function restoreDraft({ requestId, ...entry }: Command) {
    const row = entry.corrects ? history.current.find(item => item.id === entry.corrects)
      ?? history.past.find(item => item.id === entry.corrects) : undefined;
    // Never turn a correction into a new receipt or apply it to a replacement.
    if (entry.corrects && !row) {
      setNotice("The original delivery is missing. Reload its history before correcting it.");
      return;
    }
    setOtherDrafts(current => current.filter(item => item.requestId !== requestId));
    draftRequests.current.set(JSON.stringify(entry), requestId);
    setForm({ fileIdentity: entry.fileIdentity, row, withdraw: entry.withdrawn, restored: entry });
  }

  function draft(element: HTMLFormElement, current: NonNullable<typeof form>): Omit<Command, "requestId"> {
    // FormData omits the disabled controls while a retry is in progress.
    const value = (name: string) => (element.elements.namedItem(name) as HTMLInputElement | HTMLTextAreaElement).value.trim();
    return {
      artifactId, workspaceId, fileIdentity: current.fileIdentity,
      ...(current.row ? { corrects: current.row.id, reason: value("reason") } : {}),
      ...(current.withdraw ? { withdrawn: true } : {
        organization: value("organization"), day: value("day"), note: value("note"),
      }),
    };
  }

  async function startEntry() {
    setBusy(true);
    setNotice("");
    try {
      const response = await fetch(`${url}?artifactId=${artifactId}`, {
        cache: "no-store", headers: expectedUserHeader(userId),
      });
      if (!mounted.current) return;
      if (accessDenied(response.status)) return denyAccess();
      if (!response.ok) throw new Error();
      const file = await response.json();
      if (file.workspaceId !== workspaceId || !matchesFile(artifact, file.fileIdentity)) throw new Error();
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
      const { recovered, blocked } = recover();
      if (blocked) {
        setNotice("This browser could not check your saves. Keep this tab open and try again.");
        return;
      }
      if ([...recovered.keys()].some(id => !retries.some(item => item.requestId === id))) {
        for (const item of retries) recovered.set(item.requestId, item);
        setNotice("Retry the other save first.");
        keepRetries([...recovered.values()]);
        return;
      }
      // Protect the request before posting, even if another tab takes the
      // shared slot while this response is in flight.
      const copy = JSON.stringify(pending ? retries : [command]);
      if (sessionStorage.getItem(key) !== copy) sessionStorage.setItem(key, copy);
      // A file change may block receipt lookup. Only a correction whose target
      // was already replaced can be settled on that refusal.
      const result = await sendRecoverableSave(url, key, command, pending, userId, {
        keepOnRetryConflict: !history.past.some(entry => entry.id === command.corrects),
      }).catch((): SaveOutcome<Command> => ({ outcome: "unknown" }));
      if (!mounted.current) return;
      if (result.outcome === "refused" && result.kept) return denyAccess();
      const denied = "status" in result && accessDenied(result.status);
      if (denied) denyAccess();
      if (result.outcome === "held") {
        if (!belongsHere(result.command)) {
          setNotice("The file could not be verified. Reload and try again.");
          return;
        }
        setNotice("Retry the other save first.");
        keepRetries([result.command, ...retries.filter(item => item.requestId !== result.command.requestId)]);
        return;
      }
      if (result.outcome === "unknown") {
        setRetries([command, ...displaced]);
        if (result.status === 409) {
          setNotice("Check the file and retry the original save.");
          reload();
        } else if (result.message) setNotice(result.message);
        return;
      }
      // Settle only this request against current storage. A failed cleanup
      // leaves the tab's exact copy in place.
      const latest = recover();
      if (latest.blocked || latest.sharedId === command.requestId) {
        setRetries([command, ...displaced]);
        return;
      }
      latest.recovered.delete(command.requestId);
      const remaining = [...latest.recovered.values()];
      keepRetries(remaining);
      if (denied) return;
      // A different tab may have retried this request after our refusal.
      // Close only the draft whose current values belong to that request.
      const own = form && editor.current &&
        draftRequests.current.get(JSON.stringify(draft(editor.current, form))) === command.requestId;
      if (own && result.outcome === "saved") closeForm();
      // After a reload the retry may be the only copy of this editor's work.
      if (pending && !own && result.outcome === "refused") {
        if (!form && !remaining.length) restoreDraft(command);
        else setOtherDrafts(current => [...current.filter(item => item.requestId !== command.requestId), command]);
      }
      if (remaining.length) {
        setNotice(result.outcome === "saved" ? "Other save confirmed. Retry your save below." : result.body.error ?? "Other save refused.");
      } else if (result.outcome === "refused") {
        if (pending || !refusal.refuse(result.body)) setNotice(result.body.error ?? "Check the entry and try again.");
      } else {
        setNotice(form && !own ? "Earlier save confirmed. Save your entry below." : "Saved.");
      }
      if (result.outcome === "saved" || remaining.length) reload();
    } catch {
      setNotice("This browser could not keep a copy. Keep this tab open and try again.");
    } finally { setBusy(false); }
  }

  const date = (day: string) => formatWorkspaceRecordTime(day, calendar);
  const row = form?.row;
  const values = form?.restored ?? row;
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
  const canStart = ready && !form && !busy && !pending;
  return <div className="min-w-0 space-y-2 border-t pt-2 text-sm [overflow-wrap:anywhere] print:hidden" {...refusal.pressed}>
    {ready && <>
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
    </>}
    {notice && <p role="status">{notice}</p>}
    {ready && pending && <RetrySave what={pending.organization ?? pending.reason} busy={busy} onRetry={() => void save(pending)} />}
    {ready && otherDrafts.map(item => <Button type="button" variant="outline" key={item.requestId}
      disabled={!canStart} onClick={() => restoreDraft(item)}>
      Review refused draft for {item.organization ?? item.reason}
    </Button>)}
    {canStart && <Button variant="outline" size="sm" aria-label={label("Record")} onClick={() => void startEntry()}>Record delivery</Button>}
    {form && <form ref={editor} onSubmit={async event => {
      event.preventDefault();
      if (!ready || pending || busy) return;
      const entry = draft(event.currentTarget, form);
      if (form.withdraw && row && !await confirm({
        headline: "Withdraw delivery record?", prompt: `${row.organization} · ${date(row.day)}`,
        consequence: "The entry will stay in delivery history.", confirmLabel: "Withdraw record",
      })) return;
      const payload = JSON.stringify(entry);
      const requestId = draftRequests.current.get(payload) ?? crypto.randomUUID();
      draftRequests.current.set(payload, requestId);
      await save({ requestId, ...entry });
    }}>
      <fieldset disabled={!ready || busy || !!pending} aria-label={label(action, row)} className="grid min-w-0 gap-2">
        <legend className="font-medium">{row ? title(action, row) : "Record delivery"}</legend>
        {!form.withdraw && <>
          <label>Organization<Input name="organization" defaultValue={values?.organization} required maxLength={200} /></label>
          <label>Date received<Input name="day" type="date" defaultValue={values?.day} required /></label>
          <label>Note (optional)<Textarea name="note" defaultValue={values?.note ?? ""} maxLength={1000} /></label>
        </>}
        {row && <label>Reason<Input name="reason" defaultValue={form.restored?.reason} required maxLength={500} /></label>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit">{busy ? "Saving…" : form.withdraw ? "Withdraw record" : "Save record"}</Button>
          <Button type="button" variant="outline" onClick={closeForm}>Cancel</Button>
        </div>
      </fieldset>
    </form>}
    {confirmDialog}
  </div>;
}
