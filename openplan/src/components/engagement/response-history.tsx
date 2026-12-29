"use client";

import { useEffect, useId, useState } from "react";
import { inWords } from "@/lib/text/words";
import { ResponseBroadcastNotice } from "./response-broadcast-notice";
import { Button } from "@/components/ui/button";
import { formatWorkspaceRecordTime, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { responseHistoryEntrySchema, type ResponseHistoryEntry } from "@/lib/engagement/response-history";

const eventLabels: Record<ResponseHistoryEntry["event"], string> = {
  legacy_baseline: "Retained baseline",
  created: "Created",
  corrected: "Corrected",
  published: "Published",
  unpublished: "Withdrawn from publication",
  removed: "Removed from current responses",
};

function HistoryRecords({ campaignId, revision, calendar }: { campaignId: string; revision: number; calendar: WorkspaceCalendar | null }) {
  const [history, setHistory] = useState<ResponseHistoryEntry[]>([]);
  const [selected, setSelected] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadedRevision, setLoadedRevision] = useState<number | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const selectId = useId();

  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      try {
        const response = await fetch(`/api/engagement/campaigns/${campaignId}/closeloop/history`, { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("History read failed");
        const payload = await response.json();
        const rows = responseHistoryEntrySchema.array().parse(payload.history);
        if (rows.some(row => row.campaign_id !== campaignId || row.record.campaign_id !== campaignId || row.record.id !== row.response_id)) throw new Error("Invalid history scope");
        if (controller.signal.aborted) return;
        setHistory(rows);
        setSelected(current => rows.some(row => row.response_id === current) ? current : rows[0]?.response_id ?? "");
        setError(false);
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        if (!controller.signal.aborted) { setLoading(false); setLoadedRevision(revision); }
      }
    }
    void read();
    return () => controller.abort();
  }, [campaignId, attempt, revision]);

  const refreshing = loadedRevision !== revision;
  if (loading || (refreshing && history.length === 0)) return <p role="status">Loading response history…</p>;
  if (error) return <div className="space-y-2">
    <p role="alert">Response history could not be read and verified completely. Saved responses have not been changed.</p>
    <Button type="button" variant="outline" onClick={() => { setLoading(true); setAttempt(value => value + 1); }}>Retry response history</Button>
  </div>;
  if (!history.length) return <p>No response history has been retained yet.</p>;

  const latest = new Map<string, ResponseHistoryEntry>();
  for (const row of history) latest.set(row.response_id, row);
  const revisions = history.filter(row => row.response_id === selected).reverse();
  return <div className="space-y-4" aria-busy={refreshing}>
    {refreshing && <p role="status">Refreshing response history. Showing the last verified copy.</p>}
    <label htmlFor={selectId} className="block text-sm font-medium">Response, including removed entries</label>
    <select data-nothing-to-save id={selectId} value={selected} onChange={event => setSelected(event.target.value)} className="w-full min-w-0 rounded-lg border border-input bg-background p-2 text-sm">
      {[...latest.values()].map(row => <option key={row.response_id} value={row.response_id}>
        {row.record.theme_title || "Untitled response"}{row.event === "removed" ? " (removed)" : ""} · {row.response_id}
      </option>)}
    </select>
    <p className="text-xs text-muted-foreground">{revisions.length} retained revisions. These copies preserve the response text and source references. Translation history is not recorded here. Reasons are shown when retained; earlier reasons remain unknown.</p>
    <ol className="space-y-4">
      {revisions.map(row => <li key={row.id} className="space-y-2 rounded-lg border border-border p-3 text-sm break-words">
        <h3 className="font-semibold">Revision {row.revision}: {eventLabels[row.event]}</h3>
        <p><time dateTime={row.recorded_at}>{formatWorkspaceRecordTime(row.recorded_at, calendar)}</time></p>
        <p className="text-xs text-muted-foreground">{row.actor_id ? `Recorded actor: ${row.actor_id}` : "Actor not recorded"}</p>
        <p className="whitespace-pre-wrap"><strong>Reason: </strong>{row.change_reason || "Not recorded"}</p>
        {row.change_origin === "source_withdrawal" && <p>Automatically withdrawn following a linked contribution change.</p>}
        {row.change_origin === "staff" && <p>Staff-reviewed change.</p>}
        {row.event === "legacy_baseline" && <p>This is the copy present when history retention began. Earlier changes are unknown.</p>}
        <p className="font-medium">{row.record.theme_title}</p>
        <p className="whitespace-pre-wrap"><strong>You said: </strong>{row.record.you_said || "Not recorded"}</p>
        <p className="whitespace-pre-wrap"><strong>We did: </strong>{row.record.we_did || "Not recorded"}</p>
        <p>Saved status: {inWords(row.record.status)}</p>
        {row.event === "published" && row.write_request_id && <ResponseBroadcastNotice campaignId={campaignId} entryId={row.response_id} requestId={row.write_request_id} initialReport={null} anchorId={`response-history-broadcast-${row.id}`} />}
        <p className="text-xs">Source contribution IDs: {row.record.source_item_ids.join(", ") || "None recorded"}</p>
        <details className="text-xs text-muted-foreground"><summary>Retained checksum verified</summary><p className="mt-2 break-all">SHA-256: {row.record_sha256}</p></details>
      </li>)}
    </ol>
  </div>;
}

/** Opens private campaign history independently of the current response list. */
export function ResponseHistory({ campaignId, revision = 0, calendar }: { campaignId: string; revision?: number; calendar: WorkspaceCalendar | null }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return <div className="mt-4">
    <Button type="button" variant="outline" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(value => !value)}>
      {open ? "Close response history" : "Response history"}
    </Button>
    <section id={panelId} aria-label="Response history" hidden={!open} className="mt-3 space-y-3 rounded-lg border border-border p-3">
      {open && <HistoryRecords key={campaignId} campaignId={campaignId} revision={revision} calendar={calendar} />}
    </section>
  </div>;
}
