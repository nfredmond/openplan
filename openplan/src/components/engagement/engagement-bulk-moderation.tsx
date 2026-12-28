"use client";

import { useCallback, useEffect, useState, useRef } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Loader2, ShieldAlert, Trash2, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { engagementStatusTone, titleizeEngagementValue } from "@/lib/engagement/catalog";

export type BulkItem = {
  id: string;
  campaign_id: string;
  category_id: string | null;
  title: string | null;
  body?: string | null;
  status: string;
  source_type: string;
  updated_at: string;
};

type CategoryOption = {
  id: string;
  label: string;
};

/** Where a comment's text is cut when it stands in for the comment's name. */
const NAME_CHARS = 80;

/** What a reviewer recognizes a comment by: its title, else what the resident wrote. */
function commentText(item: BulkItem): string {
  return item.title?.trim() || item.body?.trim() || "No comment text";
}

function commentName(item: BulkItem): string {
  const text = commentText(item).replace(/\s+/g, " ");
  return text.length > NAME_CHARS ? `${text.slice(0, NAME_CHARS).trimEnd()}…` : text;
}

function BulkRow({
  item,
  topic,
  selected,
  onToggle,
}: {
  item: BulkItem;
  topic: string;
  selected: boolean;
  onToggle: () => void;
}) {
  const [open, setOpen] = useState(false);
  const headline = commentText(item);
  const body = item.title?.trim() ? item.body?.trim() ?? "" : "";
  const headlineRef = useRef<HTMLSpanElement>(null);
  const bodyRef = useRef<HTMLParagraphElement>(null);
  /** Whether the two-line preview hides some text, which depends on how wide the row is. */
  const [cut, setCut] = useState(false);
  useEffect(() => {
    // Open text is never cut, so the last closed answer stands until it closes.
    if (open || typeof ResizeObserver === "undefined") return;
    const shown = [headlineRef.current, bodyRef.current].filter((element) => element !== null);
    const observer = new ResizeObserver(() => setCut(shown.some((element) => element.scrollHeight > element.clientHeight)));
    for (const element of shown) observer.observe(element);
    return () => observer.disconnect();
  }, [open, headline, body]);
  const textClass = `min-w-0 break-words ${open ? "whitespace-pre-wrap" : "line-clamp-2"}`;

  return (
    <li className={`border-b border-border/40 px-3 py-2 text-sm transition last:border-b-0 hover:bg-accent/30 ${selected ? "bg-primary/5" : ""}`}>
      <label className="flex cursor-pointer items-start gap-3">
        <input type="checkbox" checked={selected} onChange={onToggle} className="mt-1 h-3.5 w-3.5 shrink-0 rounded border-border" />
        <span ref={headlineRef} dir="auto" className={`flex-1 ${textClass}`}>{headline}</span>
        <StatusBadge tone={engagementStatusTone(item.status)} className="shrink-0">
          {titleizeEngagementValue(item.status)}
        </StatusBadge>
      </label>
      {/* Outside the label, so reading a comment never selects it. */}
      <div className="pl-7">
        {body ? <p ref={bodyRef} dir="auto" className={`text-muted-foreground ${textClass}`}>{body}</p> : null}
        <div className="flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
          <span>{topic}</span>
          {cut ? (
            <button
              type="button"
              aria-expanded={open}
              aria-label={`${open ? "Show less of" : "Read all of"} ${commentName(item)}`}
              onClick={() => setOpen(!open)}
              className="py-1 font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {open ? "Show less" : "Read all"}
            </button>
          ) : null}
        </div>
      </div>
    </li>
  );
}

export function EngagementBulkModeration({
  campaignId,
  items,
  categories,
}: {
  campaignId: string;
  items: BulkItem[];
  categories: CategoryOption[];
}) {
  const router = useRouter();
  const selectedVersions = useRef(new Map<string, string>());
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isProcessing, setIsProcessing] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [failures, setFailures] = useState<{ id: string; name: string; message: string }[]>([]);

  const pendingItems = items.filter((i) => i.status === "pending");
  const flaggedItems = items.filter((i) => i.status === "flagged");

  const toggleItem = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
        selectedVersions.current.delete(id);
      } else {
        next.add(id);
        const item = items.find((item) => item.id === id);
        if (item) selectedVersions.current.set(id, item.updated_at);
      }
      return next;
    });
  }, [items]);

  const selectAll = useCallback((subset: BulkItem[]) => {
    selectedVersions.current = new Map(subset.map((item) => [item.id, item.updated_at]));
    setSelectedIds(new Set(subset.map((i) => i.id)));
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
  }, []);

  async function bulkUpdateStatus(newStatus: string) {
    if (selectedIds.size === 0) return;
    if (!reason.trim()) { setError("Enter a review reason for these exact selected contributions."); return; }
    if ([...selectedIds].some((id) => !items.some((item) => item.id === id && item.updated_at === selectedVersions.current.get(id)))) {
      setError("The selection changed. Clear it and select the current contributions again."); return;
    }
    setError(null);
    setResult(null);
    setFailures([]);
    setIsProcessing(true);

    let successCount = 0;
    const failed: { id: string; name: string; message: string }[] = [];

    // Process in serial to avoid overwhelming the API
    for (const itemId of selectedIds) {
      const item = items.find((candidate) => candidate.id === itemId);
      const fail = (message: string) => failed.push({ id: itemId, name: item ? commentName(item) : "A comment", message });
      try {
        const response = await fetch(`/api/engagement/campaigns/${campaignId}/items/${itemId}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ status: newStatus, expectedUpdatedAt: selectedVersions.current.get(itemId), reviewReason: reason }),
        });

        if (response.ok) {
          successCount++;
        } else {
          const payload = (await response.json().catch(() => null)) as { error?: string } | null;
          fail(payload?.error || "This change was not saved. Try again.");
        }
      } catch {
        fail("The server did not answer. Check this comment before trying again.");
      }
    }

    setIsProcessing(false);
    setResult(`Updated ${successCount} item${successCount === 1 ? "" : "s"} to ${titleizeEngagementValue(newStatus)}.${failed.length > 0 ? ` ${failed.length} failed.` : ""}`);
    setFailures(failed);
    setSelectedIds(new Set());
    router.refresh();
  }

  const waiting = pendingItems.length + flaggedItems.length > 0;
  if (!waiting && !result) {
    return null;
  }

  return (
    <article className="module-section-surface">
      <div className="module-section-header">
        <div className="module-section-heading">
          <p className="module-section-label">Bulk moderation</p>
          <h2 className="module-section-title">Bulk comment review</h2>
          {waiting ? (
            <p className="module-section-description">
              Select items and apply status changes in bulk. Showing {pendingItems.length} pending and {flaggedItems.length} flagged items.
            </p>
          ) : null}
        </div>
        <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-amber-500/12 text-amber-700 dark:text-amber-300">
          <Zap className="h-5 w-5" />
        </span>
      </div>

      {waiting ? (
        <>
          <label className="mt-4 block text-sm">Review reason for selected contributions
            <textarea className="mt-1 block w-full rounded border p-2" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={2000} />
          </label>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => selectAll([...pendingItems, ...flaggedItems])}
            >
              Select all actionable ({pendingItems.length + flaggedItems.length})
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => selectAll(pendingItems)}>
              Select pending ({pendingItems.length})
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => selectAll(flaggedItems)}>
              Select flagged ({flaggedItems.length})
            </Button>
            {selectedIds.size > 0 && (
              <Button type="button" variant="ghost" size="sm" onClick={clearSelection}>
                Clear selection ({selectedIds.size})
              </Button>
            )}
          </div>

          <ul className="mt-4 max-h-96 overflow-y-auto rounded-xl border border-border/70">
            {[...pendingItems, ...flaggedItems].map((item) => (
              <BulkRow
                key={item.id}
                item={item}
                topic={item.category_id ? categories.find((c) => c.id === item.category_id)?.label ?? "Categorized" : "Uncategorized"}
                selected={selectedIds.has(item.id)}
                onToggle={() => toggleItem(item.id)}
              />
            ))}
          </ul>

          {selectedIds.size > 0 && (
            <div className="mt-4 flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                disabled={isProcessing}
                onClick={() => void bulkUpdateStatus("approved")}
              >
                {isProcessing ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                Approve {selectedIds.size} selected
              </Button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={isProcessing}
                onClick={() => void bulkUpdateStatus("flagged")}
              >
                <ShieldAlert className="h-4 w-4" />
                Flag {selectedIds.size} selected
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={isProcessing}
                onClick={() => void bulkUpdateStatus("rejected")}
              >
                <Trash2 className="h-4 w-4" />
                Reject {selectedIds.size} selected
              </Button>
            </div>
          )}

          {error && (
            <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>
          )}
        </>
      ) : null}
      {result && (
        <p role="status" className="mt-3 text-sm text-[color:var(--pine)]">{result}</p>
      )}
      {failures.length > 0 && (
        <ul aria-label="Comments that were not updated" className="mt-2 space-y-1 text-sm text-destructive">
          {failures.map((failure) => (
            <li key={failure.id} className="break-words">{failure.name}: {failure.message}</li>
          ))}
        </ul>
      )}
    </article>
  );
}
