"use client";

import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import { sameAnswer } from "@/lib/api/changed-fields";
import { useState } from "react";
import { useResponseWrites } from "./response-write-recovery";
import { ResponseBroadcastNotice } from "./response-broadcast-notice";
import type { PendingResponse } from "@/lib/engagement/pending-response";
import type { ResponseWriteIntent } from "@/lib/engagement/response-write";
import { ResponseHistory } from "./response-history";
import { DecisionLinksPanel } from "./decision-links-panel";
import { Loader2, Plus, Sparkles, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { StatusBadge } from "@/components/ui/status-badge";
import { closeLoopEntrySchema, type CloseLoopEntryRow, type CloseLoopStatus } from "@/lib/engagement/close-loop";
import type { WorkspaceCalendar } from "@/lib/time/workspace-calendar";

const LABEL_CLASS = "text-compact font-semibold text-foreground";
const SELECT_CLASS =
  "flex h-11 w-full rounded-xl border border-input bg-background px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";
const ERROR_CLASS =
  "rounded-[0.5rem] border border-red-300/80 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200";

type Category = { id: string; label: string };

type Draft = { themeTitle: string; youSaid: string; sourceItemIds: string[] };
type DraftResponse = {
  drafts: Draft[];
  source: "ai" | "deterministic-fallback";
  model: string | null;
  fallbackReason: string | null;
  totalApproved: number;
  analyzedItemCount: number;
  caveat: string;
};

function describeCoverage(meta: Omit<DraftResponse, "drafts">) {
  if (!Number.isInteger(meta.totalApproved) || !Number.isInteger(meta.analyzedItemCount)) {
    return "Comment coverage is unknown. Generate drafts again to check.";
  }
  if (meta.totalApproved === 0) return "No approved comments yet.";
  const total = meta.totalApproved.toLocaleString("en-US");
  const omitted = meta.totalApproved - meta.analyzedItemCount;
  const comments = `${total} approved comment${meta.totalApproved === 1 ? "" : "s"}`;
  if (meta.source !== "ai") {
    return `${meta.fallbackReason === "missing_api_key" ? "AI is offline. " : ""}Grouped ${comments} by topic without AI.`;
  }
  const source = meta.model ? `AI (${meta.model})` : "AI";
  if (!omitted) return `${source} drafted from ${comments}.`;
  return `${source} drafted from the newest ${meta.analyzedItemCount} of ${comments}. It skipped ${omitted.toLocaleString("en-US")} older comment${omitted === 1 ? "" : "s"}.`;
}

async function api(url: string, method: string, body?: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(url, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error((payload.error as string) || `Request failed (${res.status})`);
  return payload;
}

function CloseLoopCard({ entry, categories, submit, broadcast }: {
  entry: CloseLoopEntryRow;
  categories: Category[];
  submit: (intent: ResponseWriteIntent, before: CloseLoopEntryRow | null, origin: PendingResponse["origin"]) => Promise<boolean>;
  broadcast?: { requestId: string; report: unknown };
}) {
  const [editing, setEditing] = useState(false);
  const [themeTitle, setThemeTitle] = useState(entry.theme_title);
  const [youSaid, setYouSaid] = useState(entry.you_said);
  const [weDid, setWeDid] = useState(entry.we_did);
  const [categoryId, setCategoryId] = useState(entry.category_id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState("");

  useLeaveWarning(
    Boolean(reason.trim()) ||
      (editing &&
        !(
          sameAnswer(themeTitle, entry.theme_title) &&
          sameAnswer(youSaid, entry.you_said) &&
          sameAnswer(weDid, entry.we_did) &&
          sameAnswer(categoryId, entry.category_id)
        ))
  );

  const categoryLabel = entry.category_id ? categories.find((c) => c.id === entry.category_id)?.label ?? null : null;


  async function patch(body: Partial<Extract<ResponseWriteIntent, { operation: "update" }>["body"]>) {
    if (!reason.trim()) { setError("Record a reason for this change."); return false; }
    setBusy(true);
    setError(null);
    const ok = await submit({ operation: "update", entryId: entry.id, body: {
      ...body, requestId: crypto.randomUUID(), expectedUpdatedAt: entry.updated_at, reason: reason.trim(),
    } }, entry, "entry");
    setBusy(false);
    // A reason belongs to the change it was saved with.
    if (ok) setReason("");
    return ok;
  }

  async function save() {
    const ok = await patch({
      themeTitle: themeTitle.trim(),
      youSaid: youSaid.trim(),
      weDid: weDid.trim(),
      categoryId: categoryId || null,
    });
    if (ok) setEditing(false);
  }

  async function togglePublish() {
    const next: CloseLoopStatus = entry.status === "published" ? "draft" : "published";
    await patch({ status: next });
  }

  async function remove() {
    if (!reason.trim()) { setError("Record a reason for this removal."); return; }
    setBusy(true);
    setError(null);
    await submit({ operation: "remove", entryId: entry.id, body: {
      requestId: crypto.randomUUID(), expectedUpdatedAt: entry.updated_at, reason: reason.trim(),
    } }, entry, "entry");
    setBusy(false);
  }

  return (
    <div className="module-record-row">
      <div className="module-record-kicker">
        <StatusBadge tone={entry.status === "published" ? "success" : "neutral"}>
          {entry.status === "published" ? "Published" : "Draft"}
        </StatusBadge>
        {categoryLabel ? <StatusBadge tone="info">{categoryLabel}</StatusBadge> : null}
        {entry.ai_assisted ? <StatusBadge tone="warning">AI-assisted draft</StatusBadge> : null}
      </div>

      <label className="mt-3 flex flex-col gap-1 text-sm">
        <span>Reason for this change</span>
        <Textarea value={reason} onChange={event => setReason(event.target.value)} maxLength={2000} rows={2} placeholder="Why are you correcting, publishing or removing this response?" />
      </label>

      {editing ? (
        <div className="mt-2 space-y-3">
          <label className="flex flex-col gap-1">
            <span className={LABEL_CLASS}>Theme</span>
            <Input value={themeTitle} onChange={(e) => setThemeTitle(e.target.value)} maxLength={200} />
          </label>
          {categories.length > 0 ? (
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-muted-foreground">Theme tag (optional)</span>
              <select className={SELECT_CLASS} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                <option value="">No tag</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.label}</option>
                ))}
              </select>
            </label>
          ) : null}
          <label className="flex flex-col gap-1">
            <span className={LABEL_CLASS}>You said</span>
            <Textarea value={youSaid} onChange={(e) => setYouSaid(e.target.value)} rows={3} placeholder="What the community told us" />
          </label>
          <label className="flex flex-col gap-1">
            <span className={LABEL_CLASS}>We did</span>
            <Textarea value={weDid} onChange={(e) => setWeDid(e.target.value)} rows={3} placeholder="How the project team responded" />
          </label>
          {error ? <p role="alert" className={ERROR_CLASS}>{error}</p> : null}
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => void save()} disabled={busy || !themeTitle.trim()}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Save
            </Button>
            <Button type="button" variant="outline" onClick={() => setEditing(false)} disabled={busy}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-1 space-y-2">
          <p className="font-medium text-foreground">{entry.theme_title}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <div>
              <p className="text-label font-semibold uppercase tracking-wide text-muted-foreground">You said</p>
              <p className="text-sm text-foreground">{entry.you_said || <span className="text-muted-foreground">—</span>}</p>
            </div>
            <div>
              <p className="text-label font-semibold uppercase tracking-wide text-muted-foreground">We did</p>
              <p className="text-sm text-foreground">{entry.we_did || <span className="text-muted-foreground">—</span>}</p>
            </div>
          </div>
          {entry.status === "published" && !entry.we_did.trim() ? (
            <p className="text-xs text-amber-700 dark:text-amber-300">
              Published with no “we did” response yet. The public sees only what was heard.
            </p>
          ) : null}
          {error ? <p role="alert" className={ERROR_CLASS}>{error}</p> : null}
          {broadcast && <ResponseBroadcastNotice key={broadcast.requestId} anchorId={`closeloop-broadcast-notice-${entry.id}`} campaignId={entry.campaign_id} entryId={entry.id} requestId={broadcast.requestId} initialReport={broadcast.report} />}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)} disabled={busy}>
              Edit
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => void togglePublish()} disabled={busy}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {entry.status === "published" ? "Unpublish" : "Publish"}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => void remove()} disabled={busy} aria-label="Delete entry">
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function EngagementCloseLoopBuilder({
  workspaceId,
  userId,
  campaignId,
  categories,
  initialEntries,
  initialReadError = false,
  sourceItems = [],
  canWrite,
  calendar,
}: {
  /** engagement.write, as the response routes check. False shows the responses with every control off. */
  canWrite: boolean;
  workspaceId: string;
  userId: string;
  campaignId: string;
  categories: Category[];
  initialEntries: CloseLoopEntryRow[];
  initialReadError?: boolean;
  sourceItems?: Array<{id:string;title:string}>;
  calendar: WorkspaceCalendar | null;
}) {
  const [entries, setEntries] = useState<CloseLoopEntryRow[]>(initialEntries);
  const [historyRevision, setHistoryRevision] = useState(0);
  const [readError, setReadError] = useState(initialReadError);
  const [readLoading, setReadLoading] = useState(false);

  async function retryEntries() {
    if (readLoading) return;
    setReadLoading(true);
    try {
      const payload = await api(`/api/engagement/campaigns/${campaignId}/closeloop`, "GET");
      const rows = closeLoopEntrySchema.array().parse(payload.entries);
      if (rows.some(row => row.campaign_id !== campaignId) || new Set(rows.map(row => row.id)).size !== rows.length) throw new Error("Invalid response scope");
      setEntries(rows);
      setReadError(false);
    } catch {
      setReadError(true);
    } finally {
      setReadLoading(false);
    }
  }
  const [sourceItemIds,setSourceItemIds] = useState<string[]>([]);
  const [themeTitle, setThemeTitle] = useState("");
  const [youSaid, setYouSaid] = useState("");
  const [weDid, setWeDid] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useLeaveWarning(Boolean(themeTitle.trim() || youSaid.trim() || weDid.trim()) || sourceItemIds.length > 0);

  // AI draft-assist state.
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [draftMeta, setDraftMeta] = useState<Omit<DraftResponse, "drafts"> | null>(null);
  const [draftLoading, setDraftLoading] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);

  const [broadcasts, setBroadcasts] = useState<Record<string, { requestId: string; report: unknown }>>({});
  const writes = useResponseWrites({ userId, campaignId, categories, sourceItems, onAbsent(id) { setEntries(previous => previous.filter(row => row.id !== id)); }, onConfirmed(result, pending, payload) {
    setHistoryRevision(value => value + 1);
    setEntries(previous => result.removed ? previous.filter(row => row.id !== result.entryId)
      : previous.some(row => row.id === result.entryId) ? previous.map(row => row.id === result.entryId ? result.entry : row)
        : [...previous, result.entry]);
    if (result.becamePublished) setBroadcasts(previous => ({ ...previous, [result.entryId]: { requestId: result.requestId, report: payload.broadcast } }));
    if (pending.origin === "manual") {
      setSourceItemIds([]); setThemeTitle(""); setYouSaid(""); setWeDid(""); setCategoryId("");
    }
    if (pending.origin === "suggestion" && pending.intent.operation === "create") {
      const body = pending.intent.body;
      setDrafts(previous => previous.filter(draft => draft.themeTitle.trim() !== body.themeTitle || draft.youSaid.trim() !== (body.youSaid ?? "") || JSON.stringify(draft.sourceItemIds) !== JSON.stringify(body.sourceItemIds ?? [])));
    }
  } });

  const publishedCount = entries.filter((e) => e.status === "published").length;

  async function addEntry(event: React.FormEvent) {
    event.preventDefault();
    if (!themeTitle.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await writes.submit({ operation: "create", body: {
        requestId: crypto.randomUUID(), themeTitle: themeTitle.trim(), youSaid: youSaid.trim(), weDid: weDid.trim(),
        categoryId: categoryId || null, sourceItemIds, sortOrder: entries.length,
      } }, null, "manual");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add entry");
    } finally {
      setBusy(false);
    }
  }

  async function generateDrafts() {
    setDraftLoading(true);
    setDraftMeta(null);
    setDrafts([]);
    setDraftError(null);
    try {
      const payload = (await api(`/api/engagement/campaigns/${campaignId}/closeloop/draft`, "POST", {})) as unknown as DraftResponse;
      setDrafts(payload.drafts ?? []);
      setDraftMeta({
        source: payload.source,
        model: payload.model,
        fallbackReason: payload.fallbackReason,
        totalApproved: payload.totalApproved,
        analyzedItemCount: payload.analyzedItemCount,
        caveat: payload.caveat,
      });
    } catch (err) {
      setDraftError(err instanceof Error ? err.message : "Failed to generate drafts");
    } finally {
      setDraftLoading(false);
    }
  }

  async function addDraft(draft: Draft) {
    setBusy(true);
    setError(null);
    try {
      await writes.submit({ operation: "create", body: {
        requestId: crypto.randomUUID(), themeTitle: draft.themeTitle, youSaid: draft.youSaid,
        sourceItemIds: draft.sourceItemIds, aiAssisted: true, sortOrder: entries.length,
      } }, null, "suggestion");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add draft entry");
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="module-section-surface">
      <div className="module-section-header">
        <div className="module-section-heading">
          <p className="module-section-label">Close the loop</p>
          <h2 className="module-section-title">Staff responses</h2>
          <p className="module-section-description">
            Publish what the community told you and how the project team responded.{" "}
            {!readError && <>{publishedCount} published, {entries.length} total.{" "}</>}
            Drafts stay private until you publish them.
          </p>
        </div>
      </div>

      <ResponseHistory calendar={calendar} campaignId={campaignId} revision={historyRevision} />
      {canWrite ? <DecisionLinksPanel calendar={calendar} actorId={userId} workspaceId={workspaceId} campaignId={campaignId} responses={entries} responsesUnavailable={readError || readLoading} revision={historyRevision} /> : null}

      {readError && <div className="mt-4 space-y-2">
        <p role="alert" className={ERROR_CLASS}>Saved staff responses could not be loaded. Retry before adding or changing a response.</p>
        <Button type="button" variant="outline" onClick={() => void retryEntries()} disabled={readLoading}>
          {readLoading ? "Loading responses…" : "Retry loading responses"}
        </Button>
      </div>}
      {writes.recovery}
      <fieldset disabled={!canWrite || readError || readLoading || !writes.ready || writes.busy || Boolean(writes.pending)} className="min-w-0">
      <div className="mt-5 space-y-3">
        {entries.length === 0 ? (
          !readError && <p className="text-sm text-muted-foreground">{canWrite ? "No entries yet. Draft one from comments or add one below." : "No entries yet."}</p>
        ) : (
          entries.map((entry) => (
            <CloseLoopCard
              key={`${entry.id}:${entry.updated_at}`}
              entry={entry}
              categories={categories}
              submit={writes.submit}
              broadcast={broadcasts[entry.id]}
            />
          ))
        )}
      </div>

      {canWrite ? (
      <>
      {/* AI draft-assist — seeds "you said" from approved input; never auto-publishes. */}
      <div className="mt-6 space-y-3 border-t border-border/60 pt-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className={LABEL_CLASS}>Draft from community input</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void generateDrafts()} disabled={draftLoading}>
            {draftLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} Generate drafts
          </Button>
        </div>
        {draftMeta ? (
          <p className="text-xs text-muted-foreground">
            {describeCoverage(draftMeta)}
            {draftMeta.totalApproved === 0 ? null : " Review and edit before publishing."}
          </p>
        ) : null}
        {draftError ? <p role="alert" className={ERROR_CLASS}>{draftError}</p> : null}
        {drafts.length > 0 ? (
          <div className="space-y-2">
            {drafts.map((draft, index) => (
              <div key={index} className="rounded-lg border border-border/60 p-3">
                <p className="font-medium text-foreground">{draft.themeTitle}</p>
                <p className="mt-1 text-sm text-muted-foreground">{draft.youSaid}</p>
                <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => void addDraft(draft)} disabled={busy}>
                  <Plus className="h-4 w-4" /> Add as draft entry
                </Button>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {/* Manual add. */}
      <form onSubmit={addEntry} className="mt-6 space-y-3 border-t border-border/60 pt-5">
        <p className={LABEL_CLASS}>Add an entry</p>
        <label className="flex flex-col gap-1">
          <span className="text-sm text-muted-foreground">Theme</span>
          <Input value={themeTitle} onChange={(e) => setThemeTitle(e.target.value)} maxLength={200} placeholder="e.g. Safer crossings downtown" />
        </label>
        {categories.length > 0 ? (
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-muted-foreground">Theme tag (optional)</span>
            <select className={SELECT_CLASS} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">No tag</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>{c.label}</option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="flex flex-col gap-1">
          <span className="text-sm text-muted-foreground">You said</span>
          <Textarea value={youSaid} onChange={(e) => setYouSaid(e.target.value)} rows={2} placeholder="What the community told us" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm text-muted-foreground">We did</span>
          <Textarea value={weDid} onChange={(e) => setWeDid(e.target.value)} rows={2} placeholder="How the project team responded" />
        </label>
        {sourceItems.length ? <label className="flex flex-col gap-1">
          <span className="text-sm text-muted-foreground">Contributions addressed</span>
          <select aria-label="Contributions addressed" multiple className="w-full rounded border p-2" size={Math.min(5,sourceItems.length)} value={sourceItemIds} onChange={event=>setSourceItemIds(Array.from(event.target.selectedOptions,option=>option.value))}>
            {sourceItems.map(item=><option key={item.id} value={item.id}>{item.title}</option>)}
          </select>
          <span className="text-xs text-muted-foreground">Choose the published contributions this response addresses. Use Ctrl or Command to select more than one.</span>
        </label> : null}
        {error ? <p role="alert" className={ERROR_CLASS}>{error}</p> : null}
        <Button type="submit" disabled={busy || !themeTitle.trim()}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Add entry
        </Button>
      </form>
      </>
      ) : null}
      </fieldset>
    </article>
  );
}
