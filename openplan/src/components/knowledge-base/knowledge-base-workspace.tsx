"use client";

import { InlineFormError } from "@/components/ui/form";
import { inWords } from "@/lib/text/words";
import { useMemo, useRef, useState } from "react";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import Link from "next/link";
import {
  Download,
  Filter,
  FolderKanban,
  Loader2,
  ScanText,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import { OperatorDetail } from "@/components/ui/read-failure-notice";
import { navLabel } from "@/components/nav/nav-registry";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { ScreeningGradeLink } from "@/components/ui/screening-grade-link";
import { ReadOnlyAccessNote } from "@/components/workspaces/read-only-access-note";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { StatusBadge } from "@/components/ui/status-badge";
import type { StatusTone } from "@/lib/ui/status";
import { calendarDayOf, UTC_TIME_ZONE } from "@/lib/time/workspace-calendar";
import { KB_DOC_KINDS, type KbDocKind, type KbDocumentStatus } from "@/lib/knowledge-base/types";
import {
  DEFAULT_KB_DOCUMENT_MAX_BYTES,
  KB_STORED_DOCUMENT_NOTICE,
  type KbDocumentRow,
} from "@/lib/knowledge-base/documents";
import { excerptPageLabel, type KnowledgeBaseExcerpt } from "@/lib/knowledge-base/retrieval";
import { uploadKnowledgeBaseFile } from "@/lib/knowledge-base/upload-client";
import {
  describeKbDocumentListResult,
  isKbDocumentSort,
  KB_DOCUMENT_SORT_LABELS,
  KB_DOCUMENT_SORTS,
  resolveKbDocumentListFilters,
  type KbDocumentSort,
} from "@/lib/knowledge-base/document-list-filters";
import {
  describeUnreadableDocument,
  documentCanBeOcred,
  KB_OCR_PROVENANCE_NOTICE,
} from "@/lib/knowledge-base/ocr-availability";
import {
  describeDocumentLibraryOrdering,
  DOCUMENT_LIBRARY_SOURCE_IDS,
  type DocumentLibraryBadgeTone,
  type DocumentLibraryEntry,
  type DocumentLibrarySourceId,
  type DocumentSourceOutcome,
} from "@/lib/document-library/types";

const DOC_KIND_LABELS: Record<KbDocKind, string> = {
  rtp: "Regional Transportation Plan",
  comment_letter: "Comment letter",
  prior_study: "Prior study",
  nofo: "Grant notice (NOFO)",
  staff_report: "Staff report",
  policy: "Policy / guidance",
  drawing: "Drawing / plan sheet",
  exhibit: "Exhibit / map",
  other: "Other",
};

/**
 * The file picker's suggestion list — the server's accept lists in
 * `knowledge-base/extract.ts` remain the authority (the upload route refuses
 * what they refuse), this only pre-filters the dialog. First the indexed
 * formats, then the stored-for-reference ones.
 */
const ACCEPTED_EXTENSIONS =
  ".pdf,.docx,.txt,.md,.markdown" +
  ",.jpg,.jpeg,.png,.tif,.tiff,.csv,.xlsx,.xls,.ods,.dwg,.dxf,.pptx,.ppt,.doc,.rtf,.odt,.odp";
/** How many passages one search asks for. The RPC caps at 25. */
const SEARCH_LIMIT = 10;

/**
 * The four outcomes of a search, kept apart on purpose. A failed read and a
 * successful read that matched nothing are DIFFERENT FACTS, and only the
 * second one may be shown as "nothing matched" — that is a claim about the
 * planner's own corpus.
 */
type KbSearchState =
  | { status: "idle" }
  | { status: "running" }
  | { status: "done"; query: string; scopeProjectId: string; hits: KnowledgeBaseExcerpt[] }
  | { status: "failed"; query: string; message: string };

/**
 * WHERE the list currently in `documents` came from, and whether the read that
 * produced it succeeded — kept apart from the rows themselves for the same
 * reason as above.
 *
 * "12 documents" is a count of the planner's corpus and "linked to Corridor
 * Rehab" is a claim about what a project holds. Neither may be assembled from a
 * read that failed. Two ways they were before: the page's own `kb_documents`
 * read failing rendered "0 documents in this workspace" directly above the
 * paragraph saying the list could not be read; and a failed project refetch
 * kept the PREVIOUS workspace-wide rows on screen and relabelled them
 * "N documents linked to <Project>" — a count and a scope, both invented.
 */
type KbDocumentListState =
  | {
      status: "loaded";
      scopeProjectId: string;
      /**
       * What the read that produced these rows ACTUALLY narrowed by, echoed
       * back by the route. Held apart from the controls' own state because a
       * planner mid-edit has a half-typed filter the rows do not reflect: the
       * caption describes this, never the boxes.
       */
      applied: AppliedDocumentFilters;
    }
  | { status: "failed"; scopeProjectId: string };

/** The route's `appliedFilters` echo — the shape of `KbDocumentListFilters`. */
type AppliedDocumentFilters = {
  nameTerm: string | null;
  sort: KbDocumentSort;
  addedFrom: string | null;
  addedTo: string | null;
};

const UNFILTERED_DOCUMENTS: AppliedDocumentFilters = {
  nameTerm: null,
  sort: "newest",
  addedFrom: null,
  addedTo: null,
};

function statusTone(status: KbDocumentStatus): StatusTone {
  switch (status) {
    case "ready":
      return "success";
    case "failed":
      return "danger";
    case "pending":
    case "extracting":
      return "warning";
    // "stored" lands in the default arm on purpose: kept by design, neither a
    // success to celebrate nor a failure to flag.
    default:
      return "neutral";
  }
}

/** Library badge tones (Lane B's vocabulary) mapped onto the app's StatusBadge tones. */
function libraryBadgeTone(tone: DocumentLibraryBadgeTone): StatusTone {
  switch (tone) {
    case "positive":
      return "success";
    case "warning":
      return "warning";
    case "critical":
      return "danger";
    default:
      return "neutral";
  }
}

function formatBytes(bytes: number | null): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The day a document was added, on the workspace's calendar: the calendar the date filter reads. */
function formatDate(iso: string, timeZone: string): string {
  return calendarDayOf(iso, timeZone) ?? "";
}

export type KnowledgeBaseProjectOption = {
  id: string;
  name: string;
  status: string;
};

/**
 * The Document Library lane, serialized by the page: `ReadFailureLog` is a
 * class and cannot cross the server/client boundary, so the page sends its
 * `describe()` sentence and the per-source outcomes instead. Everything here
 * came from `loadDocumentLibrary` — the component only renders it and never
 * reads or writes anything on its own.
 */
export type DocumentLibraryView = {
  entries: DocumentLibraryEntry[];
  perSource: Partial<Record<DocumentLibrarySourceId, DocumentSourceOutcome>>;
  limitPerSource: number;
  sourceLabels: Partial<Record<DocumentLibrarySourceId, string>>;
  /** `reads.describe()` — null when every source read cleanly. */
  readFailureSummary: string | null;
};

type KnowledgeBaseWorkspaceProps = {
  workspaceId: string;
  initialDocuments: KbDocumentRow[];
  /** The workspace's projects, powering attach-on-upload and the list filter. */
  projects?: KnowledgeBaseProjectOption[];
  /** Deep-link filter (?projectId=), pre-validated against `projects` by the page. */
  initialProjectId?: string | null;
  /**
   * Which of the page's reads failed. Without this the list cannot tell an empty
   * corpus from an unreadable one, and says the first.
   */
  readFailures?: { documents: boolean; projects: boolean };
  /**
   * This deployment's per-file ceiling, resolved by the page from
   * OPENPLAN_KB_DOCUMENT_MAX_BYTES. The server enforces it either way; this
   * only lets the pre-flight check and the copy tell the truth about it.
   */
  maxUploadBytes?: number;
  /** The cross-module file index. Absent = the page did not load it (older callers). */
  library?: DocumentLibraryView | null;
  /**
   * Whether this deployment has an OCR service, resolved by the page from
   * OPENPLAN_KB_OCR_WORKER_URL + _TOKEN (server-only env vars that must never
   * reach a browser bundle — hence a prop, not a read).
   *
   * This decides which honest sentence a scanned document gets, so it defaults
   * to FALSE: a caller that forgot to pass it under-promises rather than
   * offering a button that answers 501.
   */
  ocrConfigured?: boolean;
  /**
   * The workspace's IANA zone, resolved by the page. Dates are printed on its
   * calendar so they agree with the "Added between" filter, which the route
   * reads on the same calendar. Absent means UTC.
   */
  timeZone?: string;
  /**
   * False for a read-only member, as the upload, paste, OCR and delete routes
   * refuse one. Search, the project filter and downloads stay.
   */
  canWrite: boolean;
};

const PDF_READING_STATUS = {
  unknown: "",
  queued: "Reading queued.",
  running: "Reading in progress.",
  failed: "Reading failed.",
  missing: "No reading request was found.",
  rejected: "Reading could not be queued.",
  unavailable: "Reading status unavailable.",
  updated: "The document changed. Refresh the list for its latest status.",
} as const;
type PdfReadingStatus = keyof typeof PDF_READING_STATUS;

// Check on demand so opening a long library does not issue a request per PDF.
// The server checks the requesting member again and reuses an active job.
function PdfReading({
  document, canWrite, status, setStatus,
}: {
  document: KbDocumentRow;
  canWrite: boolean;
  status: PdfReadingStatus;
  setStatus: (next: PdfReadingStatus) => void;
}) {
  const [busy, setBusy] = useState(false);
  const canRetry = canWrite && ["missing", "rejected", "failed"].includes(status);
  async function request(retry: boolean) {
    if (busy || (retry && !canRetry)) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/knowledge-base/documents/${document.id}/ocr`, retry ? {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "text" }),
      } : { method: "GET" });
      if (!response.ok) {
        setStatus(retry && response.status === 503 ? "rejected" : "unavailable");
        return;
      }
      const data: {
        document?: { status?: string };
        latestJobUnreadable?: boolean;
        latestJob?: { status?: string } | null;
        job?: { status?: string };
      } = await response.json();
      const job = retry ? data.job : data.latestJob;
      if (!retry && (!data.document?.status || data.latestJobUnreadable)) setStatus("unavailable");
      else if (!retry && data.document?.status !== "stored") setStatus("updated");
      else if (!retry && job === null) setStatus("missing");
      else if (job?.status === "queued" || job?.status === "running" || job?.status === "failed") setStatus(job.status);
      else setStatus("unavailable");
    } catch {
      setStatus("unavailable");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span role="status">{PDF_READING_STATUS[status]}</span>
      {canRetry ? (
        <Button type="button" variant="outline" size="sm" disabled={busy}
          aria-label={`Retry reading ${document.title}`} onClick={() => void request(true)}>
          Retry reading
        </Button>
      ) : null}
      <Button type="button" variant="ghost" size="sm" disabled={busy}
        aria-label={`Check reading status for ${document.title}`} onClick={() => void request(false)}>
        Check reading status
      </Button>
    </div>
  );
}

export function KnowledgeBaseWorkspace({
  workspaceId,
  initialDocuments,
  projects = [],
  initialProjectId = null,
  readFailures = { documents: false, projects: false },
  maxUploadBytes = DEFAULT_KB_DOCUMENT_MAX_BYTES,
  library = null,
  ocrConfigured = false,
  timeZone = UTC_TIME_ZONE,
  canWrite,
}: KnowledgeBaseWorkspaceProps) {
  const [pdfReadings, setPdfReadings] = useState<Record<string, PdfReadingStatus>>({});
  const [documents, setDocuments] = useState<KbDocumentRow[]>(initialDocuments);
  const [documentList, setDocumentList] = useState<KbDocumentListState>(() =>
    readFailures.documents
      ? { status: "failed", scopeProjectId: initialProjectId ?? "" }
      : {
          status: "loaded",
          scopeProjectId: initialProjectId ?? "",
          // The page's own first read applies no filters.
          applied: UNFILTERED_DOCUMENTS,
        }
  );
  const [mode, setMode] = useState<"upload" | "paste">("upload");
  const [docKind, setDocKind] = useState<KbDocKind>("other");
  const [title, setTitle] = useState("");
  const [pasteText, setPasteText] = useState("");
  useLeaveWarning(Boolean(title.trim() || pasteText.trim()));
  // One selector, two duties: new uploads attach to this project, and the
  // document list narrows to it. "" means no attachment and no filter.
  const [projectId, setProjectId] = useState(initialProjectId ?? "");
  const [busy, setBusy] = useState(false);
  const [listLoading, setListLoading] = useState(false);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState<KbSearchState>({ status: "idle" });
  // The list controls. These are what the planner has TYPED; `documentList`
  // holds what the loaded rows were actually read with.
  const [nameQuery, setNameQuery] = useState("");
  const [sort, setSort] = useState<KbDocumentSort>("newest");
  const [addedFrom, setAddedFrom] = useState("");
  const [addedTo, setAddedTo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | { documentId: string; text: string } | null>(null);
  /** Which document's OCR request is in flight, so only its own button spins. */
  const [ocrBusyId, setOcrBusyId] = useState<string | null>(null);
  // Library filters: null = every source; the set = only the chips toggled on.
  const [activeSources, setActiveSources] = useState<ReadonlySet<DocumentLibrarySourceId> | null>(
    null
  );
  const [citableOnly, setCitableOnly] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const maxUploadMiB = Math.floor(maxUploadBytes / (1024 * 1024));

  const projectNameById = useMemo(
    () => new Map(projects.map((project) => [project.id, project.name])),
    [projects]
  );
  const selectedProjectName = projectId ? projectNameById.get(projectId) ?? null : null;
  // The scope the ROWS belong to, which is not always the scope the selector
  // shows: a failed refetch leaves the selector on the project the planner
  // picked while the list itself was never read for it.
  const listScopeName = documentList.scopeProjectId
    ? projectNameById.get(documentList.scopeProjectId) ?? "the selected project"
    : null;

  // Only documents whose text was successfully read are indexed by the search
  // RPC. A planner reading "nothing matched" is owed the fact that some of
  // their corpus was never looked at — otherwise an extraction failure reads as
  // an absent passage.
  const unsearchableCount = documents.filter((entry) => entry.status !== "ready").length;
  const listIsNarrowed =
    documentList.status === "loaded" &&
    Boolean(
      documentList.applied.nameTerm ||
        documentList.applied.addedFrom ||
        documentList.applied.addedTo
    );

  /**
   * What the search could NOT look at. This is owed to the planner on BOTH
   * outcomes, not just the empty one: "3 passages matched" reads as the whole
   * answer, so a corpus with documents that never finished extracting turns a
   * partial result into an apparently complete one. Same fact, same sentence,
   * whether or not anything matched.
   *
   * The DENOMINATOR is the trap. The list below can be narrowed by name and by
   * date; the search below is not — it covers the whole project or workspace
   * scope. So a filtered list may show 2 unreadable documents out of 3 while the
   * search looked at hundreds. When the list is narrowed the sentence counts
   * only what it can see and says so, rather than passing a filtered subset off
   * as the searched corpus.
   */
  const coverageCaveat = documentList.status === "failed"
    ? "The document list could not be read, so this screen cannot say how many of your documents were searchable."
    : unsearchableCount === 0
      ? ""
      : listIsNarrowed
        ? `Among the documents shown below (a filtered view, not everything the search covers), ${unsearchableCount} ${unsearchableCount === 1 ? "has" : "have"} no readable text yet, so ${unsearchableCount === 1 ? "it was" : "they were"} not searched. Clear the filters to see how many there are in total.`
        : `${unsearchableCount} of the ${documents.length} document${documents.length === 1 ? "" : "s"} listed below ${unsearchableCount === 1 ? "has" : "have"} no readable text yet, so ${unsearchableCount === 1 ? "it was" : "they were"} not searched. Only documents OpenPlan has finished reading can be searched.`;

  function upsertDocument(document: KbDocumentRow) {
    setDocuments((prev) => [document, ...prev.filter((entry) => entry.id !== document.id)]);
  }

  /**
   * Re-read the list from the server with the current project scope, name
   * filter, date range, and order.
   *
   * ALWAYS a server read, never a filter over the rows in the browser. The read
   * is capped at `KB_DOCUMENT_LIST_LIMIT`, so a workspace holding more than that
   * has documents the browser has never seen — filtering what is loaded would
   * leave exactly those documents unfindable, which is the reason these controls
   * exist. The same argument already applied to the project selector.
   */
  async function reloadDocuments(overrides?: {
    projectId?: string;
    nameQuery?: string;
    sort?: KbDocumentSort;
    addedFrom?: string;
    addedTo?: string;
  }) {
    const nextProjectId = overrides?.projectId ?? projectId;
    const nextName = overrides?.nameQuery ?? nameQuery;
    const nextSort = overrides?.sort ?? sort;
    const nextFrom = overrides?.addedFrom ?? addedFrom;
    const nextTo = overrides?.addedTo ?? addedTo;

    setError(null);
    setNotice(null);
    setListLoading(true);
    try {
      const params = new URLSearchParams({ workspaceId, sort: nextSort });
      if (nextProjectId) params.set("projectId", nextProjectId);
      if (nextName.trim()) params.set("q", nextName.trim());
      if (nextFrom) params.set("addedFrom", nextFrom);
      if (nextTo) params.set("addedTo", nextTo);
      const response = await fetch(`/api/knowledge-base/documents?${params.toString()}`);
      const payload = (await response.json()) as {
        documents?: KbDocumentRow[];
        appliedFilters?: AppliedDocumentFilters;
        error?: string;
        hint?: string;
      };
      if (!response.ok) {
        throw new Error(
          [payload.error, payload.hint].filter(Boolean).join(": ") || "Failed to load documents"
        );
      }
      setDocuments(payload.documents ?? []);
      setDocumentList({
        status: "loaded",
        scopeProjectId: nextProjectId,
        // The ROUTE'S echo when it sent one. Falling back to a local resolve of
        // the same inputs keeps an older deployment honest rather than claiming
        // the list is unfiltered when it is not.
        applied:
          payload.appliedFilters ??
          resolveKbDocumentListFilters({
            q: nextName,
            sort: nextSort,
            addedFrom: nextFrom,
            addedTo: nextTo,
            timeZone,
          }),
      });
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Failed to load documents");
      // The rows on screen belong to the scope and filters the planner just
      // LEFT. Keeping them would restate them as this project's documents, or
      // as this filter's matches — a count and a scope, both invented. Drop
      // them and say so.
      setDocuments([]);
      setDocumentList({ status: "failed", scopeProjectId: nextProjectId });
    } finally {
      setListLoading(false);
    }
  }

  async function changeProject(nextProjectId: string) {
    setProjectId(nextProjectId);
    await reloadDocuments({ projectId: nextProjectId });
  }

  /**
   * Ask the OCR service to read a scanned document.
   *
   * The row is left as it is on success: OCR of a long scan takes minutes, and
   * flipping the badge to "ready" here would be this screen asserting an
   * outcome nothing has reported yet. The notice says what was started, and the
   * list is refreshed when the planner comes back to it.
   */
  async function requestOcr(documentId: string, documentTitle: string) {
    setOcrBusyId(documentId);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/knowledge-base/documents/${documentId}/ocr`, {
        method: "POST",
      });
      const payload = (await response.json()) as { detail?: string; error?: string };
      if (!response.ok) {
        throw new Error(
          payload.detail || payload.error || "The request to read this document was not accepted"
        );
      }
      setNotice(
        payload.detail ??
          `OCR started for “${documentTitle}”. Reading a long scan can take many minutes.`
      );
    } catch (ocrError) {
      setError(
        ocrError instanceof Error
          ? ocrError.message
          : "The request to read this document was not accepted"
      );
    } finally {
      setOcrBusyId(null);
    }
  }

  async function runSearch() {
    const query = searchInput.replace(/\s+/g, " ").trim();
    if (!query) {
      setSearch({ status: "idle" });
      return;
    }
    const scopeProjectId = projectId;
    setSearch({ status: "running" });
    try {
      const params = new URLSearchParams({ workspaceId, q: query, limit: String(SEARCH_LIMIT) });
      if (scopeProjectId) params.set("projectId", scopeProjectId);
      const response = await fetch(`/api/knowledge-base/search?${params.toString()}`);
      const payload = (await response.json()) as {
        excerpts?: KnowledgeBaseExcerpt[];
        error?: string;
        hint?: string;
      };
      if (!response.ok) {
        throw new Error(
          [payload.error, payload.hint].filter(Boolean).join(": ") || "The search could not be run"
        );
      }
      // Only a response the server actually answered 2xx to may become a
      // statement about the corpus. `?? []` here is the parsed body of a
      // successful read, never a swallowed failure.
      setSearch({ status: "done", query, scopeProjectId, hits: payload.excerpts ?? [] });
    } catch (searchError) {
      setSearch({
        status: "failed",
        query,
        message:
          searchError instanceof Error ? searchError.message : "The search could not be run",
      });
    }
  }

  async function uploadFile(file: File) {
    if (file.size > maxUploadBytes) {
      setError(
        `That file is larger than this deployment's ${maxUploadMiB} MiB per-file ceiling. ` +
          "Whoever operates this deployment can raise it. OpenPlan itself has no usage tiers."
      );
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      // Through Storage, not as a request body: hosted functions refuse
      // bodies over about 4.5 MB, and adopted plans run far larger.
      const response = await uploadKnowledgeBaseFile(file, {
        workspaceId,
        docKind,
        title: title.trim() || undefined,
        projectId,
        contentType: file.type || "application/octet-stream",
      });
      const payload = (await response.json()) as {
        document?: KbDocumentRow;
        error?: string;
        hint?: string;
        warning?: string;
        job?: { status: string };
        deduped?: boolean;
        stored?: boolean;
        notice?: string;
      };
      if (!response.ok) {
        throw new Error([payload.error, payload.hint].filter(Boolean).join(": ") || "Upload failed");
      }
      if (payload.document) {
        upsertDocument(payload.document);
        const { id, source_kind, status } = payload.document;
        if (source_kind === "uploaded_pdf" && status === "stored" && !payload.deduped) {
          const reading = payload.warning ? "rejected" : payload.job?.status === "queued" ? "queued" : "unknown";
          setPdfReadings((previous) => ({ ...previous, [id]: reading }));
        }
        if (payload.stored || payload.notice) {
          // The route's own honest sentence: kept, findable, not citable.
          setNotice(`Kept "${payload.document.title}". ${payload.notice ?? KB_STORED_DOCUMENT_NOTICE}`);
        } else if (payload.warning) {
          setNotice({ documentId: id, text: `Stored "${payload.document.title}". ${payload.warning}` });
        } else if (payload.deduped) {
          setNotice("That document is already in your library.");
        } else {
          setNotice(`Added "${payload.document.title}".`);
        }
      }
      setTitle("");
      if (fileInputRef.current) fileInputRef.current.value = "";
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "Upload failed");
    } finally {
      setBusy(false);
    }
  }

  async function savePastedText() {
    if (!title.trim()) {
      setError("Pasted text needs a title.");
      return;
    }
    if (!pasteText.trim()) {
      setError("Paste some text before saving.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch("/api/knowledge-base/documents/paste", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          workspaceId,
          title: title.trim(),
          text: pasteText,
          docKind,
          ...(projectId ? { projectId } : {}),
        }),
      });
      const payload = (await response.json()) as { document?: KbDocumentRow; error?: string };
      if (!response.ok) {
        throw new Error(payload.error || "Failed to save text");
      }
      if (payload.document) {
        upsertDocument(payload.document);
        setNotice(`Saved "${payload.document.title}".`);
      }
      setTitle("");
      setPasteText("");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Failed to save text");
    } finally {
      setBusy(false);
    }
  }

  async function deleteDocument(id: string, docTitle: string) {
    setError(null);
    setNotice(null);
    const previous = documents;
    setDocuments((prev) => prev.filter((entry) => entry.id !== id));
    try {
      const response = await fetch(`/api/knowledge-base/documents/${id}`, { method: "DELETE" });
      if (!response.ok) {
        const payload = (await response.json()) as { error?: string };
        throw new Error(payload.error || "Failed to delete document");
      }
      setNotice(`Removed "${docTitle}".`);
    } catch (deleteError) {
      setDocuments(previous);
      setError(deleteError instanceof Error ? deleteError.message : "Failed to delete document");
    }
  }

  // --- Document Library (cross-module file index) -------------------------
  // Only sources the page actually QUERIED get a chip; an absent perSource key
  // means the caller excluded the source, which is different from zero rows.
  const librarySourceIds = library
    ? DOCUMENT_LIBRARY_SOURCE_IDS.filter((id) => library.perSource[id] !== undefined)
    : [];
  const pendingLibrarySources = librarySourceIds.filter((id) => library?.perSource[id]?.pending);
  const libraryEntries = library?.entries ?? [];
  const filteredLibraryEntries = libraryEntries.filter(
    (entry) =>
      (activeSources === null || activeSources.has(entry.sourceId)) &&
      (!citableOnly || entry.groundable)
  );

  function librarySourceLabel(id: DocumentLibrarySourceId): string {
    return library?.sourceLabels[id] ?? id;
  }

  // The library is loaded SERVER-SIDE with the page's initial project scope.
  // The selector above refetches only the Knowledge Base list, so a changed
  // selection must not relabel the library — it keeps its loaded scope and
  // offers a reload link to the new one instead of a false caption.
  const libraryScopeName = initialProjectId
    ? projectNameById.get(initialProjectId) ?? "the selected project"
    : null;
  const libraryScopeStale = projectId !== (initialProjectId ?? "");

  function toggleLibrarySource(id: DocumentLibrarySourceId) {
    setActiveSources((previous) => {
      // From "all sources" to just the clicked one; clicking the only active
      // chip returns to all — a filter with nothing selected shows everything
      // rather than an empty shelf.
      if (previous === null) return new Set([id]);
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next.size === 0 ? null : next;
    });
  }

  // One selector, shown to everyone: it attaches uploads and filters the list.
  const projectSelector = projects.length > 0 ? (
      <label className="grid gap-1 text-sm sm:col-span-2">
        <span className="text-foreground/70">
          {canWrite ? "Project (optional, attaches new documents and filters the list below)" : "Project (filters the list below)"}
        </span>
        <select
          data-nothing-to-save
          className="module-select"
          value={projectId}
          onChange={(event) => void changeProject(event.target.value)}
          disabled={busy || listLoading}
          aria-label="Project for Knowledge Base documents"
        >
          <option value="">{canWrite ? "All documents · no project attachment" : "All documents"}</option>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name}
            </option>
          ))}
        </select>
      </label>
    ) : readFailures.projects ? (
      // Disclose, never restrict. When the project read fails the selector
      // cannot be built — but silently dropping it would leave a planner
      // believing this workspace has no projects, and would let a search
      // they meant to scope run workspace-wide without saying so.
      <p className="module-note sm:col-span-2">
        Your project list could not be read, so the project selector is not shown. This does
        not mean the workspace has no projects. Uploads will not be attached to a project,
        and the search below covers every document in the workspace rather than a project
        you choose.
      </p>
    ) : null;

  return (
    <section className="module-page">
      <PageHeader title={navLabel("/knowledge-base")} description="Upload, search and download workspace documents.">
        <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
          Upload your agency&apos;s own documents (adopted plans, comment letters, prior studies, grant
          notices) so the Planner Agent and Grant Writer can ground and cite from them; images,
          spreadsheets, CAD drawings, and other office files are kept for reference and download.
          Retrieval is keyword-based (<ScreeningGradeLink />); scanned, image-only PDFs without a text
          layer are stored but not indexed yet.
        </p>
      </PageHeader>

      {canWrite ? (
      <div className="module-section-surface">
        <h2 className="module-section-title mb-4">Document upload and text entry</h2>
        <Tabs value={mode} onValueChange={(value) => setMode(value as "upload" | "paste")}>
          <TabsList className="module-tabs-list">
            <TabsTrigger value="upload" className="module-tab-trigger">
              Upload a file
            </TabsTrigger>
            <TabsTrigger value="paste" className="module-tab-trigger">
              Paste text
            </TabsTrigger>
          </TabsList>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-sm">
              <span className="text-foreground/70">Document type</span>
              <select
                className="module-select"
                value={docKind}
                onChange={(event) => setDocKind(event.target.value as KbDocKind)}
                disabled={busy}
              >
                {KB_DOC_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {DOC_KIND_LABELS[kind]}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-1 text-sm">
              <span className="text-foreground/70">
                Title {mode === "upload" ? "(optional, defaults to the filename)" : "(required)"}
              </span>
              <Input
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="e.g. 2045 RTP (Draft)"
                maxLength={200}
                disabled={busy}
              />
            </label>
            {projectSelector}
          </div>

          <TabsContent value="upload" className="mt-3">
            <Input
              ref={fileInputRef}
              type="file"
              aria-label="Upload a file"
              accept={ACCEPTED_EXTENSIONS}
              disabled={busy}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void uploadFile(file);
              }}
            />
            <p className="module-note mt-2 flex items-center gap-2">
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
              You can cite PDFs, Word files (.docx), plain text, Markdown and CSV after OpenPlan reads
              their text. Other files are kept for reference. Up to {maxUploadMiB} MiB per file.
            </p>
          </TabsContent>

          <TabsContent value="paste" className="mt-3 grid gap-2">
            <Textarea
              aria-label="Paste text"
              value={pasteText}
              onChange={(event) => setPasteText(event.target.value)}
              placeholder="Paste the document text here…"
              rows={6}
              maxLength={200000}
              disabled={busy}
            />
            <div>
              <Button type="button" onClick={() => void savePastedText()} disabled={busy}>
                {busy ? <Loader2 className="size-4 animate-spin" /> : null}
                Save text
              </Button>
            </div>
          </TabsContent>
        </Tabs>

        <div className="mt-3 grid gap-2">
          <InlineFormError error={error} />
          {notice ? <p className="module-note">{typeof notice === "string" ? notice : notice.text}</p> : null}
        </div>
      </div>
      ) : (
        <div className="module-section-surface grid gap-3">
          <ReadOnlyAccessNote />
          {projectSelector}
        </div>
      )}

      <div className="module-section-surface">
        <div className="module-section-header">
          <h2 className="module-section-title">Document search</h2>
          <p className="module-section-description">
            Finds the words you type in documents that finished extracting. Shows up to {SEARCH_LIMIT}{" "}
            passages, best match first.{" "}
            {projectId
              ? `Scoped to ${selectedProjectName ?? "the selected project"} plus documents not attached to any project.`
              : "Scoped to every document in this workspace."}
          </p>
        </div>

        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void runSearch();
          }}
        >
          <Input
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="e.g. complete streets policy, Title VI outreach, bridge scour"
            aria-label="Search the Knowledge Base"
            maxLength={500}
            className="max-w-md"
            disabled={search.status === "running"}
          />
          <Button type="submit" disabled={search.status === "running" || !searchInput.trim()}>
            {search.status === "running" ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Search className="size-4" />
            )}
            Search
          </Button>
        </form>

        <div className="mt-3 grid gap-2">
          {search.status === "failed" ? (
            <p className="rounded-[0.5rem] border border-red-300/80 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
              The search for &ldquo;{search.query}&rdquo; could not be run, so this screen cannot say
              whether your documents contain it. Nothing was searched. {search.message}
            </p>
          ) : null}

          {search.status === "done" && search.hits.length === 0 ? (
            <div className="module-empty-state">
              No passage in the searched documents matched &ldquo;{search.query}&rdquo;. The search
              itself succeeded. This is a result, not a failure.
              {coverageCaveat ? ` ${coverageCaveat}` : ""}
            </div>
          ) : null}

          {search.status === "done" && search.hits.length > 0 ? (
            <>
              <p className="module-note">
                {/*
                  The space before "matched" lives INSIDE the ternary on purpose.

                  Written as `passage{n === 1 ? "" : "s"} matched`, the singular
                  case renders "1 passagematched" IN A REAL BROWSER while jsdom
                  renders "1 passage matched" — an empty-string child between two
                  text segments is serialised differently by the server renderer
                  than it is assembled in a test DOM. `knowledge-base-search.test`
                  asserts /1 passage matched/ and passes; the page was wrong
                  anyway. Found by reading the rendered textContent in Chrome.

                  Carrying the space in the branch removes the empty child, so
                  both environments produce the same string and the test means
                  what it says.
                */}
                {search.hits.length} passage{search.hits.length === 1 ? " " : "s "}matched &ldquo;
                {search.query}&rdquo;
                {search.scopeProjectId
                  ? ` in ${projectNameById.get(search.scopeProjectId) ?? "the selected project"} plus unattached documents`
                  : " in this workspace"}
                , best match first
                {search.hits.length === SEARCH_LIMIT
                  ? ` (capped at ${SEARCH_LIMIT}, so there may be more)`
                  : ""}
                .{coverageCaveat ? ` ${coverageCaveat}` : ""}
              </p>
              <ul className="module-record-list">
                {search.hits.map((hit) => (
                  <li key={hit.chunkId} className="module-record-row">
                    <div className="module-record-main">
                      <div className="module-record-head">
                        <span className="module-record-title">{hit.documentTitle}</span>
                      </div>
                      <p className="module-record-summary">{hit.snippet}</p>
                      <div className="module-record-meta">
                        <span className="module-record-chip">
                          {DOC_KIND_LABELS[hit.docKind as KbDocKind] ?? hit.docKind}
                        </span>
                        {excerptPageLabel(hit.pageFrom, hit.pageTo) ? (
                          <span className="module-record-chip">
                            {excerptPageLabel(hit.pageFrom, hit.pageTo)}
                          </span>
                        ) : null}
                      </div>
                      {hit.extractionSource === "ocr" ? (
                        <p className="module-record-summary">{KB_OCR_PROVENANCE_NOTICE}</p>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
      </div>

      <div className="module-section-surface">
        <div className="module-section-header">
          <h2 className="module-section-title">Uploaded documents</h2>
          <p className="module-section-description" data-testid="kb-list-caption">
            {listLoading
              ? "Loading documents…"
              : documentList.status === "failed"
                ? listScopeName
                  ? `The list of documents linked to ${listScopeName} could not be read, so this screen cannot say how many there are.`
                  : "The document list could not be read, so this screen cannot say how many documents this workspace has."
                : describeKbDocumentListResult({
                    count: documents.length,
                    filters: documentList.applied,
                    scopeLabel: listScopeName,
                  })}
          </p>
        </div>

        {/*
          FIND A FILE BY ITS NAME. The search box above looks inside documents;
          this looks at what they are called — which is what a planner has when
          they remember the file and not the sentence. Every control here
          re-reads from the server (see `reloadDocuments`), so a document past
          the list cap is reachable by name even though it was never on screen.
        */}
        <form
          className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
          onSubmit={(event) => {
            event.preventDefault();
            void reloadDocuments();
          }}
        >
          <label className="grid gap-1 text-sm sm:col-span-2">
            <span className="text-foreground/70">Find by name or filename</span>
            <Input
              value={nameQuery}
              onChange={(event) => setNameQuery(event.target.value)}
              placeholder="e.g. 2045 RTP, scour-report.pdf"
              aria-label="Find documents by name or filename"
              maxLength={200}
              disabled={listLoading}
            />
          </label>
          <label className="grid gap-1 text-sm">
            <span className="text-foreground/70">Order</span>
            <select
              data-nothing-to-save
              className="module-select"
              value={sort}
              aria-label="Order the document list"
              disabled={listLoading}
              onChange={(event) => {
                const next = event.target.value;
                if (!isKbDocumentSort(next)) return;
                setSort(next);
                void reloadDocuments({ sort: next });
              }}
            >
              {KB_DOCUMENT_SORTS.map((option) => (
                <option key={option} value={option}>
                  {KB_DOCUMENT_SORT_LABELS[option]}
                </option>
              ))}
            </select>
          </label>
          <div className="grid gap-1 text-sm">
            <span className="text-foreground/70">Added between</span>
            <div className="grid min-w-0 gap-2">
              <Input
                type="date"
                value={addedFrom}
                onChange={(event) => setAddedFrom(event.target.value)}
                className="min-w-0"
                aria-label="Added on or after"
                disabled={listLoading}
              />
              <Input
                type="date"
                value={addedTo}
                onChange={(event) => setAddedTo(event.target.value)}
                className="min-w-0"
                aria-label="Added on or before"
                disabled={listLoading}
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-4">
            <Button type="submit" variant="outline" size="sm" disabled={listLoading}>
              {listLoading ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Filter className="size-4" />
              )}
              Apply
            </Button>
            {nameQuery || addedFrom || addedTo || sort !== "newest" ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={listLoading}
                onClick={() => {
                  setNameQuery("");
                  setSort("newest");
                  setAddedFrom("");
                  setAddedTo("");
                  void reloadDocuments({
                    nameQuery: "",
                    sort: "newest",
                    addedFrom: "",
                    addedTo: "",
                  });
                }}
              >
                Clear filters
              </Button>
            ) : null}
          </div>
        </form>

        {/*
          A DATE THE SERVER COULD NOT USE. The route drops an unparseable day
          rather than refusing the whole read, so without this the planner would
          see an unnarrowed list under a narrowed-looking form. Compared against
          the ECHO, never against the local guess.
        */}
        {documentList.status === "loaded" &&
        ((addedFrom && !documentList.applied.addedFrom) ||
          (addedTo && !documentList.applied.addedTo)) ? (
          <p className="module-note mt-2">
            One of the dates was not a date this screen could use, so the list was not narrowed by
            it. The documents below cover the whole date range.
          </p>
        ) : null}

        {documents.length === 0 ? (
          <div className="module-empty-state">
            {documentList.status === "failed"
              ? listScopeName
                ? `The list of documents linked to ${listScopeName} could not be read, so it is not shown. This does not mean none are linked. Do not re-upload on the strength of this screen.`
                : "The document list could not be read, so it is not shown. This does not mean the workspace has no documents. Do not re-upload on the strength of this screen."
              : listIsNarrowed
                ? // A filtered empty result is a statement about the FILTERS, not
                  // about the corpus. Saying "no documents yet" here would invite
                  // a planner to re-upload a plan the workspace already holds.
                  "No documents match these filters. Clearing them will show what is there. This is not a statement that the workspace has none."
                : projectId
                  ? canWrite
                    ? "No documents are attached to this project yet. Pick it in the selector above and upload, or switch back to all documents. Other workspace documents may still exist."
                    : "No documents are attached to this project yet. Other workspace documents may still exist."
                  : canWrite
                    ? "No documents yet. Upload a plan or paste text above to start building this workspace's library."
                    : "No documents yet."}
          </div>
        ) : (
          <ul className="module-record-list">
            {documents.map((doc) => (
              <li key={doc.id} className="module-record-row">
                <div className="module-record-main">
                  <div className="module-record-head">
                    <span className="module-record-title">{doc.title}</span>
                    <StatusBadge tone={statusTone(doc.status)}>{inWords(doc.status)}</StatusBadge>
                  </div>
                  <p className="module-record-summary">
                    {DOC_KIND_LABELS[doc.doc_kind] ?? doc.doc_kind}
                    {doc.status === "ready"
                      ? ` · ${doc.chunk_count} chunk${doc.chunk_count === 1 ? "" : "s"}${
                          doc.page_count ? ` · ${doc.page_count} page${doc.page_count === 1 ? "" : "s"}` : ""
                        }`
                      : ""}
                    {doc.status === "stored" && (doc.source_kind === "uploaded_pdf"
                      ? " · PDF text has not been read yet. Citations are unavailable."
                      : ` · ${KB_STORED_DOCUMENT_NOTICE}`)}
                    {/*
                      NOT the stored `extraction_error` verbatim. That string was
                      written at upload time and ends "OCR is not enabled" — a
                      claim about the DEPLOYMENT, recorded as a fact, that stops
                      being true the day an operator wires up a worker. The
                      parser's finding survives; the deployment half is
                      re-derived from what is true now.
                    */}
                    {doc.status === "failed"
                      ? ` · ${describeUnreadableDocument(doc.extraction_error, ocrConfigured)}`
                      : ""}
                    {doc.status === "ready" && doc.extraction_source === "ocr"
                      ? ` · ${KB_OCR_PROVENANCE_NOTICE}`
                      : ""}
                  </p>
                  {doc.status === "stored" && doc.source_kind === "uploaded_pdf" && doc.storage_ref ? (
                    <PdfReading
                      document={doc}
                      canWrite={canWrite}
                      status={pdfReadings[doc.id] ?? "unknown"}
                      setStatus={(next) => {
                        setPdfReadings((previous) => ({ ...previous, [doc.id]: next }));
                        setNotice((current) => current && typeof current !== "string" && current.documentId === doc.id ? null : current);
                      }}
                    />
                  ) : null}
                  <div className="module-record-meta">
                    <span className="module-record-stamp">{formatDate(doc.created_at, timeZone)}</span>
                    {doc.project_id ? (
                      <Link
                        href={`/projects/${doc.project_id}`}
                        className="module-record-chip inline-flex items-center gap-1"
                        aria-label={`Open project ${projectNameById.get(doc.project_id) ?? "linked to this document"}`}
                      >
                        <FolderKanban className="size-3" />
                        {projectNameById.get(doc.project_id) ?? "Linked project"}
                      </Link>
                    ) : null}
                    {doc.original_filename ? (
                      <span className="module-record-chip">{doc.original_filename}</span>
                    ) : (
                      <span className="module-record-chip">Pasted text</span>
                    )}
                    {formatBytes(doc.byte_size) ? (
                      <span className="module-record-chip">{formatBytes(doc.byte_size)}</span>
                    ) : null}
                    {/* Pasted text has no stored original — nothing to link, honestly nothing. */}
                    {doc.storage_ref ? (
                      <a
                        href={`/api/knowledge-base/documents/${doc.id}/download`}
                        className="module-record-chip inline-flex items-center gap-1"
                        aria-label={`Download ${doc.title}`}
                      >
                        <Download className="size-3" />
                        Download
                      </a>
                    ) : null}
                  </div>
                </div>
                {/*
                  The one place a planner can act on a scan. Rendered only when
                  the document is a failed PDF AND this deployment has an OCR
                  service: a button that answers 501 would be worse than no
                  button, and the sentence above already says why it is absent.
                */}
                {canWrite && ocrConfigured && documentCanBeOcred(doc) ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={ocrBusyId === doc.id}
                    onClick={() => void requestOcr(doc.id, doc.title)}
                    aria-label={`Read ${doc.title} with OCR`}
                  >
                    {ocrBusyId === doc.id ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <ScanText className="size-4" />
                    )}
                    Read with OCR
                  </Button>
                ) : null}
                {canWrite ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => void deleteDocument(doc.id, doc.title)}
                    aria-label={`Delete ${doc.title}`}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>

      {library ? (
        <div className="module-section-surface">
          <div className="module-section-header">
            <h2 className="module-section-title">Workspace file index</h2>
            <p className="module-section-description">
              One index across every module that holds files: generated reports, grant application
              exports, client invoices, aerial imagery and deliverables, model run outputs, and the
              documents above. Each file stays where its module keeps it; this list only points at
              it.{" "}
              {/* The memo's decision: the merged ordering is LABELED, never presented as a global sort. */}
              {describeDocumentLibraryOrdering(library.limitPerSource)}
              {libraryScopeName
                ? ` Scoped to ${libraryScopeName}.`
                : " Covering the whole workspace."}
            </p>
          </div>

          {libraryScopeStale ? (
            <p className="module-note">
              This file index still shows {libraryScopeName ? `${libraryScopeName}'s files` : "the whole workspace"}
              {". It does not follow the project selector above. "}
              <Link
                className="underline underline-offset-2"
                href={projectId ? `/knowledge-base?projectId=${projectId}` : "/knowledge-base"}
              >
                Reload it for {selectedProjectName ?? "the whole workspace"}
              </Link>
              .
            </p>
          ) : null}

          {library.readFailureSummary ? (
            <p className="rounded-[0.5rem] border border-amber-300/80 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300">
              {library.readFailureSummary}
            </p>
          ) : null}

          {pendingLibrarySources.length > 0 ? (
            // One template literal → one text node, so tests (and translations,
            // later) see the sentence the planner sees.
            <div className="module-note">
              <p>
                {`${pendingLibrarySources.map((id) => librarySourceLabel(id)).join(", ")}: ${
                  pendingLibrarySources.length === 1
                    ? "this source is not set up on this installation yet, so its files are"
                    : "these sources are not set up on this installation yet, so their files are"
                } not listed here. That means unavailable, not empty. Whoever runs this OpenPlan can turn ${
                  pendingLibrarySources.length === 1 ? "it" : "them"
                } on.`}
              </p>
              <OperatorDetail>
                <p>
                  {pendingLibrarySources.length === 1
                    ? "This source is behind a database migration on this deployment."
                    : "These sources are behind a database migration on this deployment."}
                </p>
              </OperatorDetail>
            </div>
          ) : null}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            {librarySourceIds.map((id) => {
              const outcome = library.perSource[id];
              const active = activeSources === null || activeSources.has(id);
              const unavailable = Boolean(outcome?.pending || outcome?.failed);
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => toggleLibrarySource(id)}
                  aria-pressed={active}
                  className={`module-record-chip transition-opacity ${active ? "" : "opacity-50"}`}
                >
                  {librarySourceLabel(id)}
                  {/* A failed or pending lane has no count to claim. */}
                  {unavailable ? " (unavailable)" : ` (${outcome?.count ?? 0})`}
                </button>
              );
            })}
            <label className="module-record-chip inline-flex cursor-pointer items-center gap-2">
              <input
                data-nothing-to-save
                type="checkbox"
                checked={citableOnly}
                onChange={(event) => setCitableOnly(event.target.checked)}
              />
              Citable only
            </label>
          </div>

          {filteredLibraryEntries.length === 0 ? (
            <div className="module-empty-state">
              {libraryEntries.length > 0
                ? "No files match the current filters. Clear a source chip or the citable-only filter to see the rest."
                : library.readFailureSummary || pendingLibrarySources.length > 0
                  ? "No files are listed, but some sources could not be read (see above), so this is not a statement about what the workspace holds."
                  : "No files yet. Files appear here as reports are generated, grant applications are exported, imagery is uploaded, and documents are added above."}
            </div>
          ) : (
            <ul className="module-record-list">
              {filteredLibraryEntries.map((entry) => (
                <li key={`${entry.sourceId}:${entry.id}`} className="module-record-row">
                  <div className="module-record-main">
                    <div className="module-record-head">
                      <span className="module-record-title">{entry.title}</span>
                      <StatusBadge tone={libraryBadgeTone(entry.badge.tone)}>
                        {entry.badge.label}
                      </StatusBadge>
                    </div>
                    {entry.detail ? (
                      <p className="module-record-summary">{entry.detail}</p>
                    ) : null}
                    <div className="module-record-meta">
                      <span className="module-record-chip">{librarySourceLabel(entry.sourceId)}</span>
                      {formatDate(entry.createdAt, timeZone) ? (
                        <span className="module-record-stamp">{formatDate(entry.createdAt, timeZone)}</span>
                      ) : null}
                      {formatBytes(entry.byteSize) ? (
                        <span className="module-record-chip">{formatBytes(entry.byteSize)}</span>
                      ) : null}
                      {entry.projectId ? (
                        <Link
                          href={`/projects/${entry.projectId}`}
                          className="module-record-chip inline-flex items-center gap-1"
                        >
                          <FolderKanban className="size-3" />
                          {projectNameById.get(entry.projectId) ?? "Linked project"}
                        </Link>
                      ) : null}
                      {/* Always the owning module's ROUTE, never a storage URL (Lane B's invariant). */}
                      {entry.downloadHref ? (
                        <a
                          href={entry.downloadHref}
                          className="module-record-chip inline-flex items-center gap-1"
                          aria-label={`${entry.hasBytes ? "Download" : "Open"} ${entry.title}`}
                        >
                          <Download className="size-3" />
                          {entry.hasBytes ? "Download" : "Open"}
                        </a>
                      ) : null}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </section>
  );
}
