"use client";

import { useEffect, useRef, useDeferredValue, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { changedFields } from "@/lib/api/changed-fields";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import { CheckCircle2, Loader2, Search, ShieldAlert, Tags } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  ENGAGEMENT_ITEM_SOURCE_TYPES,
  ENGAGEMENT_ITEM_STATUSES,
  engagementStatusTone,
  titleizeEngagementValue,
} from "@/lib/engagement/catalog";
import {
  engagementGeometryTypeLabel,
  hasEngagementLocation,
  readStoredEngagementGeometry,
} from "@/lib/engagement/geometry";
import { LocationDisplayMap } from "./location-display-map";
import { StatusBadge } from "@/components/ui/status-badge";
import { inspectHiddenCharacters } from "@/lib/engagement/hidden-character-inspection";
import { EngagementTextInspection } from "./engagement-text-inspection";
import { useFocusReturn } from "@/lib/ui/use-focus-return";
import { formatWorkspaceRecordTime, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";

type CategoryOption = {
  id: string;
  label: string;
};

export type ItemRecord = {
  id: string;
  campaign_id: string;
  category_id: string | null;
  title: string | null;
  body: string;
  submitted_by: string | null;
  status: string;
  source_type: string;
  moderation_notes: string | null;
  latitude?: number | null;
  longitude?: number | null;
  geometry?: unknown;
  votes_count?: number | null;
  parent_item_id?: string | null;
  photo_url?: string | null;
  updated_at: string;
};

type RegistryCounts = {
  totalItems: number;
  uncategorizedItems: number;
  geographyCoverage: {
    geolocatedItems: number;
  };
  moderationQueue: {
    actionableCount: number;
    pendingCount: number;
    flaggedCount: number;
  };
};

function parseCoordinateInput(value: string): number | null {
  if (!value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

/** The campaign as it was set up when a comment arrived. */
type CampaignDefinition = { id: string; campaign: { instructions?: string }; categories: Array<{ id: string; label: string }> };
type EarlierCopy = {
  id: string;
  event: string;
  recorded_at: string;
  reason: string | null;
  record: { title: string | null; body: string; status: string; hasPhoto?: boolean };
};

function CommentHistory({ item, definition, history, calendar }: { item: ItemRecord; definition: CampaignDefinition | null; history: EarlierCopy[]; calendar: WorkspaceCalendar | null }) {
  return (
    <div className="space-y-3">
      {definition ? (
        <>
          <p>Category name when it arrived: {definition.categories.find((category) => category.id === item.category_id)?.label ?? "Not in the list then"}</p>
          <p>Instructions when it arrived: {definition.campaign.instructions ?? "None"}</p>
          <p className="break-all text-xs">Setup version {definition.id}</p>
        </>
      ) : (
        <p>The wording this person saw was not kept. It may differ from today&apos;s.</p>
      )}
      <p className="font-medium">Earlier copies: {history.length}</p>
      {history.length === 0 ? <p>This comment arrived before copies were kept and has not been edited since.</p> : null}
      {history.map((entry) => (
        <article key={entry.id} className="space-y-2 border-l-2 border-border pl-3">
          <p>{titleizeEngagementValue(entry.event)} · {formatWorkspaceRecordTime(entry.recorded_at, calendar)} · {titleizeEngagementValue(entry.record.status)}</p>
          {entry.reason ? <p>{entry.reason}</p> : null}
          {entry.record.hasPhoto ? (
            <a className="underline" href={`/api/engagement/campaigns/${item.campaign_id}/attachments?itemId=${item.id}&historyId=${entry.id}`} target="_blank" rel="noreferrer">Open original photograph</a>
          ) : null}
          {entry.record.title !== null ? <EngagementTextInspection text={entry.record.title} label="Earlier title" /> : null}
          <EngagementTextInspection text={entry.record.body} label="Earlier comment" />
        </article>
      ))}
    </div>
  );
}

function ItemRow({
  item,
  categories,
  calendar,
  canWrite,
  onSaved,
}: {
  onSaved: (approved: boolean) => void;
  item: ItemRecord;
  categories: CategoryOption[];
  calendar: WorkspaceCalendar | null;
  canWrite: boolean;
}) {
  const router = useRouter();
  const [title, setTitle] = useState(item.title ?? "");
  const [body, setBody] = useState(item.body);
  const [submittedBy, setSubmittedBy] = useState(item.submitted_by ?? "");
  const [sourceType, setSourceType] = useState(item.source_type);
  const [status, setStatus] = useState(item.status);
  const [categoryId, setCategoryId] = useState(item.category_id ?? "");
  const [reviewReason, setReviewReason] = useState("");
  const [latitude, setLatitude] = useState(item.latitude?.toString() ?? "");
  const [longitude, setLongitude] = useState(item.longitude?.toString() ?? "");
  const [definition, setDefinition] = useState<CampaignDefinition | null>(null);
  const [history, setHistory] = useState<EarlierCopy[] | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [recordDetails, returnFocus] = useFocusReturn<HTMLDivElement>();
  const [removeGeometry, setRemoveGeometry] = useState(false);
  const [removePhoto, setRemovePhoto] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useLeaveWarning(
    canWrite &&
      (removeGeometry || removePhoto || Boolean(reviewReason.trim()) ||
        Object.keys(changedFields<Record<string, unknown>>(
          { ...item, submittedBy: item.submitted_by, sourceType: item.source_type, categoryId: item.category_id },
          { title, body, submittedBy, sourceType, status, categoryId, latitude, longitude },
          { latitude: "number", longitude: "number" }
        )).length > 0)
  );
  const storedGeometry = readStoredEngagementGeometry(item.geometry ?? null);
  const votesCount = typeof item.votes_count === "number" ? item.votes_count : 0;
  const hiddenCharacters = useMemo(
    () => inspectHiddenCharacters(item.title ?? "").total + inspectHiddenCharacters(item.body).total,
    [item.title, item.body]
  );

  async function loadHistory() {
    const unread = "History could not be loaded. Try again.";
    setHistoryError(null);
    setIsLoadingHistory(true);
    try {
      const response = await fetch(`/api/engagement/campaigns/${item.campaign_id}/items/${item.id}/history`);
      const payload = await response.json();
      if (response.ok) {
        setHistory(payload.history);
        setDefinition(payload.definition);
      } else {
        setHistoryError(payload.error || unread);
      }
    } catch {
      // No answer, or one that is not ours. The browser's own wording helps nobody.
      setHistoryError(unread);
    } finally {
      setIsLoadingHistory(false);
      // The copies when they loaded, the button when they did not.
      returnFocus("history");
    }
  }

  /** True when the server saved the change. */
  async function submitItem(nextStatus?: string): Promise<boolean> {
    const nextLatitude = parseCoordinateInput(latitude);
    const nextLongitude = parseCoordinateInput(longitude);

    if (Number.isNaN(nextLatitude) || Number.isNaN(nextLongitude)) {
      setError("Latitude and longitude must be valid numbers when provided.");
      return false;
    }

    setIsSubmitting(true);

    try {
      const response = await fetch(`/api/engagement/campaigns/${item.campaign_id}/items/${item.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          expectedUpdatedAt: item.updated_at,
          removePhoto,
          removeGeometry,
          title: title || null,
          body,
          submittedBy: submittedBy || null,
          sourceType,
          status: nextStatus ?? status,
          categoryId: categoryId || null,
          reviewReason: reviewReason || null,
          latitude: nextLatitude,
          longitude: nextLongitude,
        }),
      });

      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(payload.error || "Failed to update engagement item");
      }

      onSaved((nextStatus ?? status) === "approved" && item.status !== "approved");
      router.refresh();
      return true;
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Failed to update engagement item");
      return false;
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleSave() {
    setError(null);
    await submitItem();
  }

  async function handleQuickStatus(nextStatus: string) {
    setError(null);
    setStatus(nextStatus);
    // A refused change leaves the saved status on screen, not the one refused.
    if (!(await submitItem(nextStatus))) setStatus(item.status);
  }

  return (
    <div className="module-record-row" tabIndex={-1} id={`contribution-${item.id}`}>
      {canWrite && storedGeometry ? <label className="flex gap-2 text-sm"><input type="checkbox" checked={removeGeometry} onChange={(event) => setRemoveGeometry(event.target.checked)} />Withhold the drawing and coordinates from the public copy</label> : null}
      {canWrite && item.photo_url ? <label className="flex gap-2 text-sm"><input type="checkbox" checked={removePhoto} onChange={(event) => setRemovePhoto(event.target.checked)} />Withhold photograph from the public copy</label> : null}
      <div className="module-record-head">
        <div className="module-record-main">
          <div className="module-record-kicker">
            <StatusBadge tone={engagementStatusTone(status)}>{titleizeEngagementValue(status)}</StatusBadge>
            {item.parent_item_id ? <StatusBadge tone="neutral">↳ Reply</StatusBadge> : null}
            <StatusBadge tone="info">{titleizeEngagementValue(sourceType)}</StatusBadge>
            {categoryId ? (
              <StatusBadge tone="neutral">{categories.find((category) => category.id === categoryId)?.label ?? "Category"}</StatusBadge>
            ) : (
              <StatusBadge tone="warning">Uncategorized</StatusBadge>
            )}
            {storedGeometry ? (
              <StatusBadge tone="neutral">{engagementGeometryTypeLabel(storedGeometry.type)} geometry</StatusBadge>
            ) : item.geometry != null ? (
              <StatusBadge tone="warning">Invalid retained drawing</StatusBadge>
            ) : hasEngagementLocation(item) ? (
              <StatusBadge tone="neutral">Geolocated</StatusBadge>
            ) : null}
            {votesCount > 0 ? <StatusBadge tone="info">▲ {votesCount} support</StatusBadge> : null}
            {item.photo_url ? <StatusBadge tone="neutral">Photo attached</StatusBadge> : null}
          </div>

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <h3 className="module-record-title text-[1rem]">{title || "Untitled feedback item"}</h3>
              <p className="module-record-stamp">Updated {formatWorkspaceRecordTime(item.updated_at, calendar)}</p>
            </div>
            <p dir="auto" className="whitespace-pre-wrap break-words text-sm" style={{ unicodeBidi: "plaintext" }}>{item.body}</p>
            {item.photo_url && !canWrite && item.status !== "approved" ? (
              <p className="text-sm text-muted-foreground">Only editors can open this photo.</p>
            ) : item.photo_url ? (
              // eslint-disable-next-line @next/next/no-img-element -- this private route checks access on each request
              <img
                src={item.photo_url}
                alt="Photo attached to this submission"
                className="mt-2 h-24 w-24 rounded-[0.5rem] border border-border/70 object-cover"
              />
            ) : null}
            <details className="min-w-0 text-sm">
              <summary className="cursor-pointer py-1 text-muted-foreground">
                Record details{hiddenCharacters > 0 ? `, ${hiddenCharacters} hidden character${hiddenCharacters === 1 ? "" : "s"}` : ""}
              </summary>
              <div ref={recordDetails} className="mt-2 space-y-3 break-words">
                <p className="break-all text-xs">Comment {item.id}</p>
                {item.title !== null ? <EngagementTextInspection text={item.title} label="Saved comment title" /> : null}
                <EngagementTextInspection text={item.body} label="Saved comment body" />
                {history ? (
                  <div data-focus-key="history" tabIndex={-1}>
                    <CommentHistory item={item} definition={definition} history={history} calendar={calendar} />
                  </div>
                ) : canWrite ? (
                  <Button type="button" variant="outline" size="sm" data-focus-key="history" disabled={isLoadingHistory} onClick={() => void loadHistory()}>
                    {isLoadingHistory ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Show the original and earlier copies
                  </Button>
                ) : null}
                {historyError ? <p role="alert" className="text-destructive">{historyError}</p> : null}
              </div>
            </details>
          </div>
        </div>
      </div>

      {canWrite ? (
        <>
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <label className="text-compact font-semibold" htmlFor={`engagement-item-title-${item.id}`}>
                Title
              </label>
              <Input id={`engagement-item-title-${item.id}`} value={title} onChange={(event) => setTitle(event.target.value)} />
            </div>

            <div className="space-y-1.5">
              <label className="text-compact font-semibold" htmlFor={`engagement-item-submitter-${item.id}`}>
                Submitter/source label
              </label>
              <Input
                id={`engagement-item-submitter-${item.id}`}
                value={submittedBy}
                onChange={(event) => setSubmittedBy(event.target.value)}
              />
            </div>
          </div>

          <div className="mt-4 space-y-1.5">
            <label className="text-compact font-semibold" htmlFor={`engagement-item-body-${item.id}`}>
              Body
            </label>
            <Textarea
              id={`engagement-item-body-${item.id}`}
              rows={4}
              value={body}
              onChange={(event) => setBody(event.target.value)}
            />
          </div>

          <div className="mt-4 grid gap-4 md:grid-cols-[0.95fr_0.95fr_1.1fr]">
            <div className="space-y-1.5">
              <label className="text-compact font-semibold" htmlFor={`engagement-item-category-${item.id}`}>
                Category
              </label>
              <select
                id={`engagement-item-category-${item.id}`}
                className="flex h-10 w-full rounded-xl border border-input bg-background px-3 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
                value={categoryId}
                onChange={(event) => setCategoryId(event.target.value)}
              >
                <option value="">Uncategorized</option>
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-compact font-semibold" htmlFor={`engagement-item-status-${item.id}`}>
                Status
              </label>
              <select
                id={`engagement-item-status-${item.id}`}
                className="flex h-10 w-full rounded-xl border border-input bg-background px-3 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
                value={status}
                onChange={(event) => setStatus(event.target.value)}
              >
                {ENGAGEMENT_ITEM_STATUSES.map((value) => (
                  <option key={value} value={value}>
                    {titleizeEngagementValue(value)}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-compact font-semibold" htmlFor={`engagement-item-source-${item.id}`}>
                Source type
              </label>
              <select
                id={`engagement-item-source-${item.id}`}
                className="flex h-10 w-full rounded-xl border border-input bg-background px-3 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
                value={sourceType}
                onChange={(event) => setSourceType(event.target.value)}
              >
                {ENGAGEMENT_ITEM_SOURCE_TYPES.map((value) => (
                  <option key={value} value={value}>
                    {titleizeEngagementValue(value)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <label className="text-compact font-semibold" htmlFor={`engagement-item-latitude-${item.id}`}>
                Latitude
              </label>
              <Input
                id={`engagement-item-latitude-${item.id}`}
                inputMode="decimal"
                placeholder="optional"
                value={latitude}
                onChange={(event) => setLatitude(event.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-compact font-semibold" htmlFor={`engagement-item-longitude-${item.id}`}>
                Longitude
              </label>
              <Input
                id={`engagement-item-longitude-${item.id}`}
                inputMode="decimal"
                placeholder="optional"
                value={longitude}
                onChange={(event) => setLongitude(event.target.value)}
              />
            </div>
          </div>

          <div className="mt-4 space-y-1.5">
            <label className="text-compact font-semibold" htmlFor={`engagement-item-reason-${item.id}`}>
              Review reason
            </label>
            <Textarea
              id={`engagement-item-reason-${item.id}`}
              className="min-h-24"
              placeholder="Required to approve, flag or edit"
              value={reviewReason}
              onChange={(event) => setReviewReason(event.target.value)}
            />
          </div>
        </>
      ) : null}

      <div className="mt-3 module-record-meta">
        <span className="module-record-chip">Submitter {submittedBy || "Unknown"}</span>
        <span className="module-record-chip">Source {titleizeEngagementValue(sourceType)}</span>
        <span className="module-record-chip">Category {categories.find((category) => category.id === categoryId)?.label ?? "Uncategorized"}</span>
        {!canWrite && latitude && longitude ? <span className="module-record-chip">Location {latitude}, {longitude}</span> : null}
      </div>

      {error ? <p role="alert" className="mt-3 text-sm text-destructive">{error}</p> : null}

      {canWrite ? (
        <div className="mt-4 flex flex-wrap gap-2">
          <Button type="button" size="sm" variant={status === "approved" ? "default" : "outline"} disabled={isSubmitting} onClick={() => handleQuickStatus("approved")}>
            <CheckCircle2 className="h-4 w-4" />
            Approve
          </Button>
          <Button type="button" size="sm" variant={status === "flagged" ? "secondary" : "outline"} disabled={isSubmitting} onClick={() => handleQuickStatus("flagged")}>
            <ShieldAlert className="h-4 w-4" />
            Flag
          </Button>
          <Button type="button" size="sm" variant={status === "pending" ? "ghost" : "outline"} disabled={isSubmitting} onClick={() => handleQuickStatus("pending")}>
            Return to pending
          </Button>
          <Button type="button" disabled={isSubmitting} onClick={handleSave}>
            {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Save item
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export function EngagementItemRegistry({
  items,
  categories,
  counts,
  canWrite = true,
  calendar = null,
}: {
  items: ItemRecord[];
  categories: CategoryOption[];
  counts: RegistryCounts;
  canWrite?: boolean;
  calendar?: WorkspaceCalendar | null;
}) {
  const [page, setPage] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [sourceFilter, setSourceFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [reviewFilter, setReviewFilter] = useState("all");
  const deferredQuery = useDeferredValue(query);

  const filteredItems = useMemo(() => {
    const normalizedQuery = deferredQuery.trim().toLowerCase();

    return items.filter((item) => {
      if (statusFilter !== "all" && item.status !== statusFilter) return false;
      if (sourceFilter !== "all" && item.source_type !== sourceFilter) return false;
      if (categoryFilter === "uncategorized" && item.category_id) return false;
      if (categoryFilter !== "all" && categoryFilter !== "uncategorized" && item.category_id !== categoryFilter) return false;

      if (reviewFilter === "needs_review" && !["pending", "flagged"].includes(item.status)) return false;
      if (reviewFilter === "uncategorized" && item.category_id) return false;
      if (reviewFilter === "geolocated" && !hasEngagementLocation(item)) return false;
      if (reviewFilter === "with_notes" && !item.moderation_notes?.trim()) return false;

      if (!normalizedQuery) return true;

      const searchable = [item.title, item.body, item.submitted_by, item.status, item.source_type]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      return searchable.includes(normalizedQuery);
    });
  }, [categoryFilter, deferredQuery, items, reviewFilter, sourceFilter, statusFilter]);

  const pageCount = Math.max(1, Math.ceil(filteredItems.length / 25));
  const activePage = Math.min(page, pageCount - 1);
  const pageItems = useMemo(() => filteredItems.slice(activePage * 25, (activePage + 1) * 25), [filteredItems, activePage]);
  const mapItems = useMemo(() => pageItems.map(item => ({...item,latitude:item.latitude ?? null,longitude:item.longitude ?? null})), [pageItems]);
  // What the last save did. It goes when staff turn to another comment.
  const [result, setResult] = useState<{ id: string; approved: boolean } | null>(null);
  const resultRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (result) resultRef.current?.focus();
  }, [result]);
  function select(id: string | null) {
    setSelectedId(id);
    setResult(null);
  }
  function filterBy(set: (value: string) => void, value: string) {
    set(value);
    setResult(null);
  }
  const nextWaiting = result && filteredItems.find((item) =>
    item.id !== result.id && (item.status === "pending" || item.status === "flagged")
  );
  const selected = pageItems.find((item) => item.id === selectedId) ?? pageItems[0];
  const onScreen = useRef<string | undefined>(undefined);
  useEffect(() => {
    onScreen.current = selected?.id;
  }, [selected?.id]);

  return (
    <article className="module-section-surface">
      <div className="module-section-header">
        <div className="module-section-heading">
          <p className="module-section-label">Moderation</p>
          <h2 className="module-section-title">{canWrite ? "Response review queue" : "Responses"}</h2>
          {canWrite ? (
            <p className="module-section-description">
              Review each contribution before publishing it. Give a reason for approval, withholding or a redacted public copy. Publishing does not mean the agency has answered.
            </p>
          ) : null}
        </div>
      </div>

      <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        <div className="module-summary-card">
          <p className="module-summary-label">{canWrite ? "Loaded for review" : "Responses shown"}</p>
          <p className="module-summary-value">{items.length}</p>
          <p className="module-summary-detail">{counts.totalItems} total campaign items, newest first.</p>
        </div>
        <div className="module-summary-card">
          <p className="module-summary-label">Actionable</p>
          <p className="module-summary-value">{counts.moderationQueue.actionableCount}</p>
          <p className="module-summary-detail">
            {counts.moderationQueue.pendingCount} pending, {counts.moderationQueue.flaggedCount} flagged.
          </p>
        </div>
        <div className="module-summary-card">
          <p className="module-summary-label">Needs category</p>
          <p className="module-summary-value">{counts.uncategorizedItems}</p>
          <p className="module-summary-detail">Uncategorized items still weaken reporting readiness.</p>
        </div>
        <div className="module-summary-card">
          <p className="module-summary-label">Map signal</p>
          <p className="module-summary-value">{counts.geographyCoverage.geolocatedItems}</p>
          <p className="module-summary-detail">Items with a mapped location already attached.</p>
        </div>
      </div>

      <div data-nothing-to-save className="mt-5 grid gap-3 xl:grid-cols-[1.1fr_repeat(4,minmax(0,0.8fr))]">
        <label className="space-y-1.5">
          <span className="text-compact font-semibold">Search</span>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input className="pl-9" placeholder="Title, body, submitter, source" value={query} onChange={(event) => filterBy(setQuery, event.target.value)} />
          </div>
        </label>

        <label className="space-y-1.5">
          <span className="text-compact font-semibold">Status</span>
          <select
            className="flex h-10 w-full rounded-xl border border-input bg-background px-3 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
            value={statusFilter}
            onChange={(event) => filterBy(setStatusFilter, event.target.value)}
          >
            <option value="all">All statuses</option>
            {ENGAGEMENT_ITEM_STATUSES.map((value) => (
              <option key={value} value={value}>
                {titleizeEngagementValue(value)}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1.5">
          <span className="text-compact font-semibold">Source</span>
          <select
            className="flex h-10 w-full rounded-xl border border-input bg-background px-3 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
            value={sourceFilter}
            onChange={(event) => filterBy(setSourceFilter, event.target.value)}
          >
            <option value="all">All sources</option>
            {ENGAGEMENT_ITEM_SOURCE_TYPES.map((value) => (
              <option key={value} value={value}>
                {titleizeEngagementValue(value)}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1.5">
          <span className="text-compact font-semibold">Category</span>
          <select
            className="flex h-10 w-full rounded-xl border border-input bg-background px-3 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
            value={categoryFilter}
            onChange={(event) => filterBy(setCategoryFilter, event.target.value)}
          >
            <option value="all">All categories</option>
            <option value="uncategorized">Uncategorized</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.label}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1.5">
          <span className="text-compact font-semibold">Review focus</span>
          <select
            className="flex h-10 w-full rounded-xl border border-input bg-background px-3 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
            value={reviewFilter}
            onChange={(event) => filterBy(setReviewFilter, event.target.value)}
          >
            <option value="all">Everything</option>
            <option value="needs_review">Pending + flagged</option>
            <option value="uncategorized">Needs category</option>
            <option value="geolocated">Geolocated</option>
            <option value="with_notes">Has review reason</option>
          </select>
        </label>
      </div>

      <div className="mt-4 module-record-meta">
        <span className="module-record-chip">
          <Tags className="h-3.5 w-3.5" />
          {filteredItems.length} matching
        </span>
        {statusFilter !== "all" ? <span className="module-record-chip">Status {titleizeEngagementValue(statusFilter)}</span> : null}
        {reviewFilter === "needs_review" ? <span className="module-record-chip">Focused on review queue</span> : null}
        {categoryFilter === "uncategorized" ? <span className="module-record-chip">Needs category</span> : null}
      </div>

      <div className="mt-5 space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="outline" disabled={activePage === 0} onClick={() => { setPage(activePage - 1); select(null); }}>Previous page</Button>
          <span>Page {activePage + 1} of {pageCount}. {filteredItems.length} matching contributions.</span>
          <Button type="button" variant="outline" disabled={activePage + 1 >= pageCount} onClick={() => { setPage(activePage + 1); select(null); }}>Next page</Button>
        </div>
        <p className="text-sm text-muted-foreground">Select a list entry or an available map marker to {canWrite ? "review" : "read"} a contribution.</p>
        <LocationDisplayMap items={mapItems} onSelectItem={select}/>
        {result && (
          <div className="space-y-2">
            <p role="status" ref={resultRef} tabIndex={-1} className="scroll-mt-24 text-sm">
              {result.approved ? "Comment approved." : "Comment saved."}
            </p>
            {nextWaiting && <Button type="button" variant="outline" onClick={() => {
              setPage(Math.floor(filteredItems.indexOf(nextWaiting) / 25));
              select(nextWaiting.id);
              requestAnimationFrame(() => document.getElementById(`contribution-${nextWaiting.id}`)?.focus());
            }}>Review next waiting comment</Button>}
          </div>
        )}
        <div className="grid gap-4 lg:grid-cols-[minmax(12rem,1fr)_minmax(0,3fr)]">
          <nav aria-label="Contributions on this page" className="space-y-2">{pageItems.map((item) => <button type="button" key={item.id} onClick={() => select(item.id)} aria-current={selected?.id === item.id ? "true" : undefined} className={`block w-full rounded border p-3 text-left text-sm ${selected?.id === item.id ? "border-primary bg-secondary" : ""}`}>
            <span className="block font-medium">{item.title || item.body.slice(0,90)}</span><span>{titleizeEngagementValue(item.status)} · {item.parent_item_id ? "Reply" : "Contribution"}</span>
          </button>)}</nav>
          {selected ? <div className="min-w-0 space-y-3">
            {!hasEngagementLocation(selected) ? <p>This contribution describes its location in words or has no mapped location.</p> : null}
            <ItemRow onSaved={(approved) => {
              // A save can finish after staff have turned to another comment.
              if (onScreen.current === selected.id) setResult({ id: selected.id, approved });
            }} key={`${selected.id}:${selected.updated_at}`} item={selected} categories={categories} calendar={calendar} canWrite={canWrite} />
            <Button type="button" variant="outline" disabled={filteredItems.indexOf(selected) === filteredItems.length - 1} onClick={() => {
              const next = filteredItems.indexOf(selected) + 1; setPage(Math.floor(next / 25)); select(filteredItems[next]?.id ?? null);
            }}>{canWrite ? "Review next contribution" : "Next contribution"}</Button>
          </div> : null}
        </div>
        {filteredItems.length === 0 ? (
          <div className="rounded-[0.5rem] border border-dashed border-border/80 bg-background/70 px-5 py-6 text-sm text-muted-foreground">
            No items match the current moderation filters.
          </div>
        ) : null}
      </div>
    </article>
  );
}
