"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { z } from "zod";
import { RTP_EXTRACTION_TARGET_KINDS, RTP_EXTRACTION_TARGETS, type RtpExtractionTargetKind } from "@/lib/rtp/extraction/contract";
import { EXTRACTION_FIELD_LABELS, formatComparedValue } from "@/lib/rtp/extraction/display";
import { formatWorkspaceTime, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { retainedPageSchema, type RetainedSourcePage } from "@/lib/rtp/extraction/source-pages";

const kindHelp: Record<RtpExtractionTargetKind, string> = {
  financial_line: "Copy one revenue or cost item. Skip totals, subtotals and balances.",
  performance_measure: "Copy one measure with its baseline or target. Leave missing values blank.",
  horizon_band: "Copy one planning period. Enter the escalation year only if this page gives the exact year.",
  programmed_project: "Copy the project name and any stated cost. Match the project during review.",
  cycle_financial_basis: "Enter the year the plan uses for its dollar amounts. Record inflation separately.",
  chapter_block: "Copy up to 4,000 characters exactly. After saving, choose the chapter under Place copied chapter text.",
};
const draftSchema = z.object({ requestId: z.string(), kbDocumentId: z.string(), documentExtractionId: z.string(),
  sourcePage: z.number().int().positive(), targetKind: z.enum(RTP_EXTRACTION_TARGET_KINDS), quote: z.string(), fields: z.record(z.string(), z.string()) });
type Draft = z.infer<typeof draftSchema>;
const initialDraft: Draft = { requestId: "", kbDocumentId: "", documentExtractionId: "", sourcePage: 1, targetKind: "financial_line", quote: "", fields: {} };
const versionsSchema = z.object({ extractions: z.array(z.object({ id: z.string().uuid(), created_at: z.string(), page_count: z.number() })),
  workerConfigured: z.boolean(), latestJob: z.object({ status: z.string(), failure_detail: z.string().nullable().optional() }).nullable() });

export function ManualSourceIntake({ rtpCycleId, actorId, documents, canWrite, calendar }: {
  rtpCycleId: string; actorId: string; documents: Array<{ id: string; title: string; unreadableReason?: string | null }>; canWrite: boolean;
  /** The workspace's clock for version times. Null when it could not be read. */
  calendar: WorkspaceCalendar | null;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft>(initialDraft);
  const [hydrated, setHydrated] = useState(false);
  const [source, setSource] = useState<RetainedSourcePage | null>(null);
  const [versions, setVersions] = useState<Array<{ id: string; created_at: string; page_count: number }>>([]);
  const readable = documents.filter((document) => !document.unreadableReason);
  const available = readable.some((document) => document.id === draft.kbDocumentId);
  const [step, setStep] = useState<"versions" | "page" | "save">("versions");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [recovery, setRecovery] = useState("This tab saves your draft. Reopen the page after reloading.");
  const storageKey = `rtp-manual-source:${actorId}:${rtpCycleId}`;
  useEffect(() => {
    try {
      const retained = sessionStorage.getItem(storageKey);
      if (retained) {
        const parsed = draftSchema.safeParse(JSON.parse(retained));
        if (parsed.success) { setDraft(parsed.data); setRecovery("Draft restored in this tab. Find the text version and reopen the page before saving."); }
        else setRecovery("The saved draft could not be restored. Keep a separate copy before reloading.");
      }
    } catch { setRecovery("Draft recovery is unavailable. Keep a separate copy before reloading."); }
    setHydrated(true);
  }, [storageKey]);
  useEffect(() => {
    if (!hydrated) return;
    try { sessionStorage.setItem(storageKey, JSON.stringify(draft)); }
    catch { setRecovery("This tab cannot save draft recovery. Copy your quote and values before reloading."); }
  }, [draft, hydrated, storageKey]);

  function update(patch: Partial<Draft>) { setDraft((current) => ({ ...current, ...patch })); }
  async function loadVersions() {
    setStep("versions");
    setBusy(true); setSource(null); setVersions([]); setMessage("");
    try {
      const response = await fetch(`/api/knowledge-base/documents/${draft.kbDocumentId}/ocr`, { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Retained versions could not be read.");
      const parsed = versionsSchema.safeParse(payload);
      if (!parsed.success) throw new Error("Retained version status could not be interpreted. Keep your draft and retry.");
      const data = parsed.data;
      setVersions(data.extractions);
      if (!data.extractions.length) setMessage(data.workerConfigured
        ? "No page text found. Request a reading in Documents and try again."
        : "Page reading is unavailable. The original is still in Documents.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Retained versions are unavailable."); }
    finally { setBusy(false); }
  }
  async function openPage() {
    setStep("page");
    setBusy(true); setSource(null); setMessage("");
    try {
      const query = new URLSearchParams({ kbDocumentId: draft.kbDocumentId, documentExtractionId: draft.documentExtractionId, page: String(draft.sourcePage) });
      const response = await fetch(`/api/rtp-cycles/${rtpCycleId}/extraction-source-pages?${query}`, { cache: "no-store" });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "This retained page is unavailable.");
      const parsed = retainedPageSchema.safeParse(payload);
      if (!parsed.success) throw new Error("The retained page response is incomplete. Nothing can be staged from it; keep your draft and retry.");
      setSource(parsed.data);
    } catch (error) { setMessage(error instanceof Error ? error.message : "This retained page is unavailable."); }
    finally { setBusy(false); }
  }
  async function stage() {
    setStep("save");
    if (!source) return;
    const requestId = draft.requestId || crypto.randomUUID();
    update({ requestId }); setBusy(true); setMessage("");
    const fields = Object.fromEntries(RTP_EXTRACTION_TARGETS[draft.targetKind].fields.map((field) => [field.key,
      field.kind === "verbatim_block" ? draft.quote : (draft.fields[`${draft.targetKind}:${field.key}`] ?? "")]));
    try {
      const response = await fetch(`/api/rtp-cycles/${rtpCycleId}/extraction-candidates`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        requestId, kbDocumentId: draft.kbDocumentId, documentExtractionId: draft.documentExtractionId,
        sourcePage: draft.sourcePage, documentChecksum: source.checksum, contentSha256: source.contentSha256,
        targetKind: draft.targetKind, quote: draft.quote, fields,
      }) });
      const payload = await response.json();
      if (!response.ok) throw new Error([payload.error, ...(Array.isArray(payload.details) ? payload.details : []).map((detail: { field: string | null; message: string }) => `${detail.field ? `${EXTRACTION_FIELD_LABELS[detail.field] ?? "Value"}: ` : ""}${detail.message}`)].filter(Boolean).join(" "));
      setMessage(payload.deduped ? "This proposal is already saved. Review it below or use Place copied chapter text." : "Proposal saved. Review it below or use Place copied chapter text. No plan text or figures changed.");
      router.refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : "The save could not be confirmed. Retry the same proposal."); }
    finally { setBusy(false); }
  }
  const feedback = message ? <p role="status" className="whitespace-pre-wrap text-sm">{message}</p> : null;
  const spec = RTP_EXTRACTION_TARGETS[draft.targetKind];
  return <details className="mt-4 rounded border p-4">
    <summary className="cursor-pointer font-semibold">Manual source entry</summary>
    <p className="my-3 text-sm">Copy one item from a saved page without AI (up to 200,000 characters per page). Check the original for missing pages, source authority and adoption.</p>
    <p className="text-sm">Leave unknown values blank. Enter whole dollars without rounding. Check categories, columns, units and scanned text against the original. Review maps and tables that span pages separately.</p>
    <p className="my-2 text-sm"><Link className="underline" href="/knowledge-base">Open Documents</Link>. Only documents with page text can be cited here.</p>
    <p role="status" className="my-2 text-sm">{recovery}</p>
    <fieldset disabled={!canWrite || busy || !hydrated} className="space-y-3 disabled:opacity-60">
      <label className="block">Source document<select className="mt-1 block w-full rounded border bg-background p-2" disabled={!readable.length} value={available ? draft.kbDocumentId : ""} onChange={(event) => { setMessage(""); update({ kbDocumentId: event.target.value, documentExtractionId: "", sourcePage: 1 }); setSource(null); setVersions([]); }}>
        <option value="">Choose a document</option>{readable.map((doc) => <option key={doc.id} value={doc.id}>{doc.title}</option>)}
      </select></label>
      <button type="button" className="module-inline-action" disabled={!available} onClick={loadVersions}>{busy && step === "versions" ? "Looking for text…" : "Find text versions"}</button>
      {step === "versions" ? feedback : null}
      <label className="block">Text version<select className="mt-1 block w-full rounded border bg-background p-2" value={draft.documentExtractionId} onChange={(event) => { update({ documentExtractionId: event.target.value }); setSource(null); }}>
        <option value="">Choose a version</option>{versions.map((version) => <option key={version.id} value={version.id}>{formatWorkspaceTime(version.created_at, calendar)} · {version.page_count} pages</option>)}
      </select></label>
      <label className="block">PDF page number<input className="mt-1 block w-full rounded border bg-background p-2" type="number" min={1} value={draft.sourcePage} onChange={(event) => { const page = Number(event.target.value); if (Number.isInteger(page) && page > 0) update({ sourcePage: page }); setSource(null); }} /></label>
      <button type="button" className="module-inline-action" disabled={!available || !versions.some((v) => v.id === draft.documentExtractionId)} onClick={openPage}>{busy && step === "page" ? "Opening…" : "Open page"}</button>
      {step === "page" ? feedback : null}
      {source ? <section aria-label="Retained source page" className="min-w-0 space-y-2">
        <p className="text-sm">Page {source.page} of {source.pageCount}. {source.source === "ocr" ? "Text recognized from a scan" : "PDF text layer"}. Retained version <span className="break-all">{source.extractionId}</span>.</p>
        <a className="text-sm underline" href={`/api/knowledge-base/documents/${source.documentId}/download`}>Download retained original</a>
        <details><summary>Source identity</summary><p className="break-all text-xs">Original checksum: {source.checksum}<br />Retained content checksum: {source.contentSha256}</p></details>
        <pre className="max-h-96 overflow-y-auto whitespace-pre-wrap break-words rounded border p-3 text-sm" tabIndex={0}>{source.text}</pre>
      </section> : null}
      <label className="block">Source record<select className="mt-1 block w-full rounded border bg-background p-2" value={draft.targetKind} onChange={(event) => update({ targetKind: event.target.value as RtpExtractionTargetKind })}>
        {RTP_EXTRACTION_TARGET_KINDS.map((kind) => <option key={kind} value={kind}>{RTP_EXTRACTION_TARGETS[kind].label}</option>)}
      </select></label>
      <p className="text-sm">{kindHelp[draft.targetKind]}</p>
      <label className="block">{draft.targetKind === "chapter_block" ? "Verbatim chapter text and source quote" : "Short source quote containing these values"}<textarea className="mt-1 block min-h-28 w-full rounded border bg-background p-2" maxLength={draft.targetKind === "chapter_block" ? 4000 : 8000} value={draft.quote} onChange={(event) => update({ quote: event.target.value })} /></label>
      {spec.fields.filter((field) => field.kind !== "verbatim_block").map((field) => {
        const key = `${draft.targetKind}:${field.key}`;
        return <label className="block" key={key}>
          {EXTRACTION_FIELD_LABELS[field.key]}{field.zeroMeansUnpriced ? " in whole dollars" : ""} {field.required ? "(required)" : "(optional)"}
          {field.kind === "classification" ? <select className="mt-1 block w-full rounded border bg-background p-2" value={draft.fields[key] ?? ""} onChange={(event) => update({ fields: { ...draft.fields, [key]: event.target.value } })}>
            <option value="">{field.required ? "Choose a category" : "Not stated"}</option>{field.enumValues?.map((value) => <option key={value} value={value}>{formatComparedValue("classification", value)}</option>)}
          </select> : <input className="mt-1 block w-full rounded border bg-background p-2" inputMode={field.kind === "numeric" ? "decimal" : "text"} maxLength={field.maxChars ?? 200} value={draft.fields[key] ?? ""} onChange={(event) => update({ fields: { ...draft.fields, [key]: event.target.value } })} />}
          {field.key === "amountBasisYear" || field.key === "costBasisYear" ? (
            <span className="block text-xs text-muted-foreground">Enter the year only if it appears on this page.</span>
          ) : null}
        </label>;
      })}
      <div className="flex flex-wrap gap-3"><button type="button" className="module-inline-action" disabled={!available || !source || !draft.quote} onClick={stage}>{busy && step === "save" ? "Saving proposal…" : "Save proposal"}</button>
        <button type="button" className="module-inline-action" onClick={() => { setStep("save"); update({ requestId: "" }); setMessage("New proposal started."); }}>Start a new proposal</button></div>
      <p className="text-sm">If a save is uncertain, retry without edits. Start a new proposal before changing a saved or uncertain entry.</p>
    </fieldset>
    {!canWrite ? <p className="text-sm">Your role has read-only access.</p> : null}
    {step === "save" ? feedback : null}
  </details>;
}
