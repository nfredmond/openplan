"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Eye, Loader2, Pencil, Save, Settings2 } from "lucide-react";
import { ActionFeedback } from "@/components/ui/action-feedback";
import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { formatRtpChapterStatusLabel, RTP_CHAPTER_STATUS_OPTIONS } from "@/lib/rtp/catalog";
import { useKeptDraft } from "@/lib/ui/use-kept-draft";
import { renderChapterMarkdownToHtml } from "@/lib/markdown/render";
import { RtpChapterDraftAssist } from "@/components/rtp/rtp-chapter-draft-assist";

const FIELD_LABELS = {
  title: "Chapter title",
  status: "Chapter status",
  summary: "Working summary",
  contentMarkdown: "Chapter text",
  guidance: "Editorial guidance",
} as const;

type Field = keyof typeof FIELD_LABELS;
type ChapterFields = Record<Field, string>;
const FIELDS = Object.keys(FIELD_LABELS) as Field[];

/** A saved version of the chapter and the exact timestamp the database gave it. */
type SavedChapter = { fields: ChapterFields; updatedAt: string };
/** What is kept on this device: the typed text and the version it was typed over. */
type KeptChapter = { form: ChapterFields; base: SavedChapter };

type ChapterResponse = {
  title: string;
  status: string;
  guidance: string | null;
  summary: string | null;
  content_markdown: string | null;
  updated_at: string;
};

type Props = {
  rtpCycleId: string;
  /** Keeps one person's unsaved text away from the next person on the same tab. */
  userId: string;
  chapter: {
    id: string;
    title: string;
    status: string;
    guidance: string | null;
    summary: string | null;
    contentMarkdown: string | null;
    updatedAt: string;
  };
};

const SAVE_FAILED = "The chapter did not save. Your text is still here. Try again.";

function savedFromResponse(chapter: ChapterResponse): SavedChapter {
  return {
    fields: {
      title: chapter.title,
      status: chapter.status,
      guidance: chapter.guidance ?? "",
      summary: chapter.summary ?? "",
      contentMarkdown: chapter.content_markdown ?? "",
    },
    updatedAt: chapter.updated_at,
  };
}

/** The server trims every field, so space at the ends is not a change. */
function changedFields(form: ChapterFields, saved: ChapterFields): Field[] {
  return FIELDS.filter((field) => form[field].trim() !== saved[field].trim());
}

/** Where `form` still says what `from` said, take what `to` says. Typed text stays. */
function moveUntouchedFields(form: ChapterFields, from: ChapterFields, to: ChapterFields): ChapterFields {
  const next = { ...form };
  for (const field of FIELDS) if (form[field] === from[field]) next[field] = to[field];
  return next;
}

function isChapterFields(value: unknown): value is ChapterFields {
  return typeof value === "object" && value !== null &&
    FIELDS.every((field) => typeof (value as Record<string, unknown>)[field] === "string");
}

function isKeptChapter(value: unknown): value is KeptChapter {
  if (typeof value !== "object" || value === null) return false;
  const { form, base } = value as { form?: unknown; base?: { fields?: unknown; updatedAt?: unknown } | null };
  return isChapterFields(form) && isChapterFields(base?.fields) && typeof base?.updatedAt === "string";
}

export function RtpChapterControls({ rtpCycleId, userId, chapter }: Props) {
  const router = useRouter();
  const { confirm, confirmDialog } = useConfirmDialog();
  const onPage: SavedChapter = {
    fields: {
      title: chapter.title,
      status: chapter.status,
      guidance: chapter.guidance ?? "",
      summary: chapter.summary ?? "",
      contentMarkdown: chapter.contentMarkdown ?? "",
    },
    updatedAt: chapter.updatedAt,
  };
  // The version the typed text started from. A save is refused when the stored
  // chapter has moved past it.
  const [base, setBase] = useState(onPage);
  const [form, setForm] = useState(onPage.fields);
  const [seenUpdatedAt, setSeenUpdatedAt] = useState(chapter.updatedAt);
  const [conflict, setConflict] = useState<SavedChapter | null>(null);
  const [contentMode, setContentMode] = useState<"edit" | "preview">("edit");
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const dirty = changedFields(form, base.fields).length > 0;
  const newestSaved = [conflict, onPage].reduce<SavedChapter>(
    (newest, saved) => (saved && Date.parse(saved.updatedAt) > Date.parse(newest.updatedAt) ? saved : newest),
    base
  );

  // The page reloaded its data. With nothing typed, show what it brought. With
  // text typed, leave it alone: saving will find any newer version.
  if (chapter.updatedAt !== seenUpdatedAt) {
    setSeenUpdatedAt(chapter.updatedAt);
    if (!dirty && !isSaving && newestSaved !== base) {
      setBase(newestSaved);
      setForm(newestSaved.fields);
    }
  }

  useKeptDraft<KeptChapter>(
    `openplan-rtp-chapter:${userId}:${chapter.id}`,
    dirty ? { form, base } : null,
    (kept) => {
      if (!isKeptChapter(kept) || changedFields(kept.form, onPage.fields).length === 0) return;
      setForm(kept.form);
      setBase(kept.base);
    }
  );

  function setField(field: Field, value: string) {
    setForm((current) => ({ ...current, [field]: value }));
    setMessage(null);
  }

  function adoptSaved(saved: SavedChapter, sent: ChapterFields) {
    setBase(saved);
    // Anything typed while the save was running stays, still unsaved.
    setForm((current) => moveUntouchedFields(current, sent, saved.fields));
    setConflict(null);
    setMessage("Saved");
    router.refresh();
  }

  async function save(sent: ChapterFields, against: SavedChapter) {
    const changed = changedFields(sent, against.fields);
    setError(null);
    setMessage(null);
    if (changed.length === 0) {
      setMessage("No changes to save");
      return;
    }

    setIsSaving(true);
    try {
      const response = await fetch(`/api/rtp-cycles/${rtpCycleId}/chapters/${chapter.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...Object.fromEntries(
            changed.map((field) => [
              field,
              sent[field].trim() || (field === "title" || field === "status" ? sent[field] : null),
            ])
          ),
          expectedUpdatedAt: against.updatedAt,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string; chapter?: ChapterResponse };

      if (response.ok && payload.chapter) {
        adoptSaved(savedFromResponse(payload.chapter), sent);
        return;
      }
      if (response.status === 409 && payload.chapter) {
        const stored = savedFromResponse(payload.chapter);
        // An earlier try that saved but whose answer was lost looks like a
        // conflict with yourself. Every change is already stored.
        if (changed.every((field) => sent[field].trim() === stored.fields[field].trim())) {
          adoptSaved(stored, against.fields);
          return;
        }
        setConflict(stored);
        return;
      }
      setError(payload.error || SAVE_FAILED);
    } catch {
      setError(SAVE_FAILED);
    } finally {
      setIsSaving(false);
    }
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void save(form, base);
  }

  async function saveOverConflict() {
    if (!conflict) return;
    const merged = moveUntouchedFields(form, base.fields, conflict.fields);
    setForm(merged);
    setBase(conflict);
    setConflict(null);
    await save(merged, conflict);
  }

  async function discardChanges() {
    const confirmed = await confirm({
      headline: "Discard your changes",
      consequence: "The text you typed and have not saved will be gone. The saved chapter stays.",
      confirmLabel: "Discard changes",
      cancelLabel: "Keep editing",
    });
    if (!confirmed) return;
    setBase(newestSaved);
    setForm(newestSaved.fields);
    setConflict(null);
    setError(null);
    setMessage(null);
  }

  return (
    <article className="module-section-surface">
      <div className="module-section-header">
        <div className="module-section-heading">
          <h4 className="min-w-0 break-words [overflow-wrap:anywhere] module-section-title">Chapter details</h4>
        </div>
        <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-sky-500/12 text-sky-700 dark:text-sky-300">
          <Settings2 className="h-5 w-5" />
        </span>
      </div>

      <form className="mt-5 space-y-4" onSubmit={handleSubmit}>
        <div className="space-y-1.5">
          <label htmlFor={`rtp-chapter-title-${chapter.id}`} className="text-compact font-semibold">
            Chapter title
          </label>
          <Input id={`rtp-chapter-title-${chapter.id}`} value={form.title} onChange={(event) => setField("title", event.target.value)} required />
        </div>

        <div className="space-y-1.5">
          <label htmlFor={`rtp-chapter-status-${chapter.id}`} className="text-compact font-semibold">
            Chapter status
          </label>
          <select
            id={`rtp-chapter-status-${chapter.id}`}
            className="flex h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
            value={form.status}
            onChange={(event) => setField("status", event.target.value)}
          >
            {RTP_CHAPTER_STATUS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <label htmlFor={`rtp-chapter-summary-${chapter.id}`} className="text-compact font-semibold">
            Working summary
          </label>
          <Textarea
            id={`rtp-chapter-summary-${chapter.id}`}
            rows={5}
            value={form.summary}
            onChange={(event) => setField("summary", event.target.value)}
            placeholder="What this chapter needs to say, and what is still open"
          />
        </div>

        <RtpChapterDraftAssist
          rtpCycleId={rtpCycleId}
          chapterId={chapter.id}
          onInsert={(markdown) => {
            // Inserted text becomes the operator's own working draft: append
            // to what they already wrote (never overwrite), and land them in
            // the editor to review it.
            setForm((current) => ({
              ...current,
              contentMarkdown: current.contentMarkdown.trim()
                ? `${current.contentMarkdown.replace(/\s+$/, "")}\n\n${markdown}`
                : markdown,
            }));
            setMessage(null);
            setContentMode("edit");
          }}
        />

        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor={`rtp-chapter-content-${chapter.id}`} className="text-compact font-semibold">
              Chapter text
            </label>
            <div className="inline-flex overflow-hidden rounded-[0.5rem] border border-border/70 text-label font-medium">
              <button
                type="button"
                aria-pressed={contentMode === "edit"}
                onClick={() => setContentMode("edit")}
                className={`inline-flex items-center gap-1 px-2.5 py-1 transition-colors ${
                  contentMode === "edit"
                    ? "bg-foreground text-background"
                    : "bg-background text-muted-foreground hover:text-foreground"
                }`}
              >
                <Pencil className="h-3 w-3" />
                Edit
              </button>
              <button
                type="button"
                aria-pressed={contentMode === "preview"}
                onClick={() => setContentMode("preview")}
                className={`inline-flex items-center gap-1 px-2.5 py-1 transition-colors ${
                  contentMode === "preview"
                    ? "bg-foreground text-background"
                    : "bg-background text-muted-foreground hover:text-foreground"
                }`}
              >
                <Eye className="h-3 w-3" />
                Preview
              </button>
            </div>
          </div>
          {contentMode === "edit" ? (
            <Textarea
              id={`rtp-chapter-content-${chapter.id}`}
              rows={10}
              value={form.contentMarkdown}
              onChange={(event) => setField("contentMarkdown", event.target.value)}
              placeholder="Write the chapter here. Markdown headings, lists and tables work."
            />
          ) : form.contentMarkdown.trim() ? (
            <div
              className="chapter-markdown rounded-xl border border-border/70 bg-background px-4 py-4 text-sm leading-7 text-foreground/90"
              dangerouslySetInnerHTML={{ __html: renderChapterMarkdownToHtml(form.contentMarkdown, 4) }}
            />
          ) : (
            <div className="rounded-xl border border-dashed border-border/70 bg-background px-4 py-6 text-center text-sm text-muted-foreground">
              Nothing to preview yet.
            </div>
          )}
        </div>

        <div className="space-y-1.5">
          <label htmlFor={`rtp-chapter-guidance-${chapter.id}`} className="text-compact font-semibold">
            Editorial guidance
          </label>
          <Textarea
            id={`rtp-chapter-guidance-${chapter.id}`}
            rows={4}
            value={form.guidance}
            onChange={(event) => setField("guidance", event.target.value)}
            placeholder="Notes for whoever writes this chapter"
          />
        </div>

        {conflict ? (
          <div className="space-y-3 rounded-[0.5rem] border border-amber-400/45 bg-amber-400/10 px-4 py-3 text-sm">
            <div role="alert">
              <p className="font-semibold">Not saved. This chapter was changed after you opened it.</p>
              <p className="mt-1 text-muted-foreground">Your text is still here. Compare it with the saved version first.</p>
            </div>
            <details>
              <summary className="cursor-pointer font-medium">View the saved version</summary>
              <dl className="mt-2 max-h-96 space-y-3 overflow-y-auto" tabIndex={0} aria-label="Saved version">
                {changedFields(form, conflict.fields).map((field) => (
                  <div key={field}>
                    <dt className="font-medium">{FIELD_LABELS[field]}</dt>
                    <dd className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">
                      {(field === "status" ? formatRtpChapterStatusLabel(conflict.fields.status) : conflict.fields[field].trim()) || "Empty"}
                    </dd>
                  </div>
                ))}
              </dl>
            </details>
            <Button type="button" variant="outline" onClick={saveOverConflict} disabled={isSaving}>
              Save my changes over it
            </Button>
          </div>
        ) : null}

        <ActionFeedback state={{ busy: isSaving, error, details: null, message }} />

        <div className="flex flex-wrap items-center gap-3">
          {conflict ? null : (
            <Button type="submit" disabled={isSaving}>
              {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              {isSaving ? "Saving" : "Save chapter"}
            </Button>
          )}
          {dirty ? (
            <>
              <span className="text-sm text-muted-foreground">Unsaved changes</span>
              <Button type="button" variant="ghost" onClick={discardChanges} disabled={isSaving}>
                Discard changes
              </Button>
            </>
          ) : null}
        </div>
      </form>
      {confirmDialog}
    </article>
  );
}
