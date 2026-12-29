"use client";
import { errorText, refusalsByBox, schemaRefusals } from "@/lib/ui/error-text";
import { MoneyFieldErrors } from "@/components/ui/money-field";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { bcaDraftSchema, bcaRetainedSaveSchema, readBcaDraft, type BcaDraftBasis } from "@/lib/bca/workbench/draft";
import type { BcaLatestVersionRead } from "@/lib/bca/workbench/latest-version";
import { endSentencesOnce } from "@/lib/text/words";
import { formatWorkspaceRecordTime, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import {
  bcaDocumentSchema,
  type BcaDocument,
  type BcaEvidence,
} from "@/lib/bca/workbench/schema";
import {
  newBcaDocument,
  newBcaFlow,
  exampleBcaDocument,
  reviewBcaProjectPlace,
} from "@/lib/bca/workbench/document";
import {
  BCA_PLACE_PLAIN_LIMIT, bcaPlacePlainDescription, bcaPlaceReview, bcaPlaceReviewLabel, bcaProjectPlaceSchema,
  formatBcaPlaceDate, type BcaProjectPlace, type BcaProjectPlaceRead,
} from "@/lib/bca/workbench/project-place";
import type { BcaSafetyEvidenceRead } from "@/lib/safety/bca-evidence";
import { BcaSafetyEvidencePanel, useBcaSafetyCounts } from "./safety-evidence-panel";
import { BCA_PROFILES, getBcaProfile } from "@/lib/bca/workbench/profiles";
import {
  importBcaModelEvidence,
  type BcaModelEvidence,
} from "@/lib/bca/workbench/model-evidence";
import { guidedRunClaimLabel } from "@/lib/models/guided-comparison-results";
import { bcaLabel } from "@/lib/bca/workbench/labels";
import { BcaFlowEditor } from "./flow-editor";
import { canonicalBcaJson } from "@/lib/bca/workbench/canonical";
import { BcaQuantityBuilder } from "./quantity-builder";
import { BcaResults } from "./results";
import { BcaProblems, Field, NumberField, selectClass, buttonClass } from "./fields";

type Version = {
  id: string;
  created_at: string;
  created_by: string;
  document_json: unknown;
  inputHash: string;
  projectPlaceReview?: { status: Parameters<typeof bcaPlaceReviewLabel>[0] };
};
type Pending = { id: string; document: BcaDocument };
const tabs = [
  "Scope and method",
  "Evidence",
  "Benefits and costs",
  "Results and review",
  "Saved versions",
] as const;
const INPUT_LABELS = {
  title: "Analysis title", priceYear: "Constant-dollar year", discountYear: "Discount epoch year", startYear: "First analysis year",
  openingYear: "Opening year", endYear: "Last analysis year", discountRatePct: "Real discount rate", evidence: "Source", flows: "Benefit or cost", sensitivity: "Sensitivity range",
};
function download(content: BlobPart, type: string, name: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function PlaceLines({ heading, snapshot }: { heading: string; snapshot: BcaProjectPlace }) {
  const entries = snapshot.jurisdiction?.entries ?? [];
  return <div>
    <p>{heading}: {bcaPlacePlainDescription(snapshot)}</p>
    <p>Project last changed {formatBcaPlaceDate(snapshot.projectUpdatedAt)}.{snapshot.placeSetAt ? ` Place set ${formatBcaPlaceDate(snapshot.placeSetAt)}.` : ""}</p>
    <p>Jurisdiction: {entries.length ? entries.map(entry => entry.label).join("; ") : "not recorded"}.</p>
  </div>;
}
/** Which analysis is open, in plain words, and the choice a blank one needs. */
function OpenAnalysisLine({ basis, recovered, latest, blankUnchosen, disabled, onOpenLatest, calendar }: {
  basis: BcaDraftBasis; recovered: boolean; latest: BcaLatestVersionRead; blankUnchosen: boolean;
  disabled: boolean; onOpenLatest: () => void; calendar: WorkspaceCalendar | null;
}) {
  const when = (value: string) => formatWorkspaceRecordTime(value, calendar);
  const openLatest = latest.status === "found" && <button className="underline" disabled={disabled} onClick={onOpenLatest}>Open latest saved version</button>;
  if (blankUnchosen) return <div role="alert" className="space-y-1 rounded border border-amber-600 p-3 text-sm">
    <p>{latest.status === "failed" ? "Saved versions could not be read. That does not mean none exist."
      : latest.status === "unreadable" ? `The latest saved version${latest.createdAt ? ` (${when(latest.createdAt)})` : ""} cannot be opened here.`
      : `This project has a version saved ${latest.status === "found" ? when(latest.createdAt) : ""}.`}</p>
    <p>{latest.status === "found" ? "Saving is off until you open it or start a blank analysis." : "Saving is off until you reload or start a blank analysis."} {openLatest}</p>
  </div>;
  const from = basis.kind === "saved" ? `the version saved ${when(basis.savedAt)}` : null;
  const newer = latest.status === "found" && !(basis.kind === "saved" && basis.id === latest.id);
  return <p className="text-sm">
    {recovered ? `Open: this tab's draft${from ? `, started from ${from}` : ""}.` : from ? `Open: ${from}.` : "Open: a blank analysis."}
    {newer ? <> Latest saved: {when(latest.createdAt)}. {openLatest}</>
      /* A draft started from the latest version still needs a way back to it. */
      : recovered && openLatest ? <> {openLatest}</> : null}
  </p>;
}
export function BcaWorkbench({
  projectId,
  projectName,
  userId,
  canSave,
  models,
  modelReadFailed,
  projectPlace,
  latestSaved,
  safety: listedSafety = { status: "read", plans: [], plansNotShown: 0 },
  calendar = null,
}: {
  models: BcaModelEvidence[];
  /** Saved safety plans on this project, listed on the Evidence tab and counted there on request. */
  safety?: BcaSafetyEvidenceRead;
  modelReadFailed: boolean;
  projectId: string;
  projectName: string;
  userId: string;
  canSave: boolean;
  projectPlace: BcaProjectPlaceRead;
  /** The project's latest saved version. With no draft in this tab, it opens. */
  latestSaved: BcaLatestVersionRead;
  /** The workspace's calendar. A saved version's time reads the same for everyone, with the zone named. */
  calendar?: WorkspaceCalendar | null;
}) {
  const when = (value: string) => formatWorkspaceRecordTime(value, calendar);
  const {confirm,confirmDialog}=useConfirmDialog();
  const [currentPlace, setCurrentPlace] = useState(projectPlace);
  const [latest, setLatest] = useState(latestSaved);
  const [doc, setDoc] = useState(() => latestSaved.status === "found" ? latestSaved.document
    : newBcaDocument(projectId, projectPlace.status === "available" ? projectPlace.snapshot : undefined));
  const [basis, setBasis] = useState<BcaDraftBasis>(() => latestSaved.status === "found"
    ? { kind: "saved", id: latestSaved.id, savedAt: latestSaved.createdAt } : { kind: "blank" });
  const [recovered, setRecovered] = useState(false);
  const [moneyErrors, setMoneyErrors] = useState(0);
  const invalidMoney = moneyErrors > 0;
  const [tab, setTab] = useState<(typeof tabs)[number]>(tabs[0]);
  const [notice, setNotice] = useState("");
  const safetyCounts = useBcaSafetyCounts(listedSafety, projectId);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [storageProblem, setStorageProblem] = useState<{raw: string | null} | null>(null);
  const [versions, setVersions] = useState<Version[]>([]);
  const [more, setMore] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const reviewPlace = useRef<HTMLButtonElement>(null);
  const key = `openplan:bca:${userId}:${projectId}`;
  useEffect(() => {
    let raw: string | null = null;
    try {
      raw = sessionStorage.getItem(key);
      if (raw) {
        const restored = readBcaDraft(raw, projectId);
        if (restored.document) setDoc(restored.document);
        else if (restored.pending) setDoc(restored.pending.document);
        if (restored.pending) setPending(restored.pending);
        setBasis(restored.basis);
        setRecovered(true);
        if (restored.unreadable) {
          setStorageProblem({raw});
          setNotice("Part of this tab's saved draft cannot be read. The original remains preserved. Download it before resuming draft storage.");
        } else setNotice("Recovered this tab's draft, including unfinished edits. Check saved versions for confirmed server saves.");
      }
    } catch (e) {
      setStorageProblem({raw});
      setNotice(`Could not restore the browser draft: ${errorText(e, "storage unavailable")}. The original has not been replaced.`);
    }
    setLoaded(true);
  }, [key, projectId]);
  useEffect(() => {
    if (!loaded || storageProblem) return;
    try {
      sessionStorage.setItem(key, JSON.stringify({ document: doc, pending, basis }));
    } catch {
      setNotice(
        "Browser draft storage is unavailable. Download analysis JSON before leaving this page.",
      );
    }
  }, [doc, pending, basis, key, loaded, storageProblem]);
  const parsed = bcaDocumentSchema.safeParse(doc);
  const problems = parsed.success ? {} : refusalsByBox(parsed.error.issues);
  const placeReview = bcaPlaceReview(doc, currentPlace);
  const canReviewPlace = !pending && !busy && !storageProblem && currentPlace.status === "available" && placeReview.status !== "matched-at-read";
  // A blank analysis nobody chose may not replace saved work: the report and
  // the SS4A appendix print the latest saved version.
  const blankUnchosen = basis.kind === "blank" && latest.status !== "none";
  function open(next: BcaDocument, nextBasis: BcaDraftBasis) {
    setDoc(next);
    setBasis(nextBasis);
    setRecovered(false);
  }
  async function openLatest() {
    if (latest.status !== "found" || pending) return;
    if (!await confirm({headline: "Latest saved analysis", prompt: "Open the latest saved version?",consequence:"It replaces the analysis open in this tab. Download analysis JSON first to keep unsaved edits.",confirmLabel:"Open saved version"})) return;
    open(latest.document, { kind: "saved", id: latest.id, savedAt: latest.createdAt });
    setTab(tabs[0]);
    setNotice(`Opened the version saved ${when(latest.createdAt)}.`);
  }
  async function startBlank() {
    if (pending) return;
    if (!await confirm({headline: "New analysis", prompt: "Start a blank analysis?",consequence:latest.status === "none"
      ? "It replaces the analysis open in this tab."
      : "If you save it, reports print it instead of the saved analysis. Saved versions stay in history.",
    confirmLabel:"Start blank"})) return;
    open(newBcaDocument(projectId, currentPlace.status === "available" ? currentPlace.snapshot : undefined), { kind: "other" });
    setTab(tabs[0]);
    setNotice("Started a blank analysis.");
  }
  const set = <K extends keyof BcaDocument>(k: K, v: BcaDocument[K]) =>
    setDoc({ ...doc, [k]: v });
  async function history(older = false) {
    setBusy(true);
    try {
      const last = older ? versions.at(-1) : undefined;
      const cursor = last
        ? `?${new URLSearchParams({ before: last.created_at, beforeId: last.id })}`
        : "";
      const r = await fetch(`/api/projects/${projectId}/bca-analyses${cursor}`);
      const p = await r.json();
      if (!r.ok) throw new Error(p.error);
      setVersions(older ? [...versions, ...p.versions] : p.versions);
      setMore(p.hasMore);
      const place = bcaProjectPlaceSchema.safeParse(p.projectPlace?.snapshot);
      setCurrentPlace(p.projectPlace?.status === "available" && place.success
        ? { status: "available", snapshot: place.data }
        : { status: p.projectPlace?.status === "invalid" ? "invalid" : "unavailable",
          message: typeof p.projectPlace?.message === "string" ? p.projectPlace.message
            : "The current project place could not be read. Reload the project before reviewing a new version." });
    } catch (e) {
      setNotice(errorText(e, "Could not load history"));
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (invalidMoney || !canSave || busy || storageProblem) return;
    if (!pending && blankUnchosen) {
      setNotice("Open the saved version or start a blank analysis before saving.");
      return;
    }
    if (!pending && placeReview.status !== "matched-at-read") {
      setNotice("Review the project place before saving.");
      return;
    }
    const initial =
      pending ??
      (parsed.success
        ? { id: crypto.randomUUID(), document: parsed.data }
        : null);
    if (!initial) {
      setNotice("Correct the input errors before saving.");
      return;
    }
    function retain(request: Pending, draft: BcaDocument) {
      sessionStorage.setItem(key, JSON.stringify({ document: draft, pending: request, basis }));
      setPending(request);
    }
    try {
      retain(initial, doc);
    } catch {
      setNotice("Cannot retain the save for retry. Download analysis JSON and restore browser storage before saving.");
      return;
    }
    const send = (request: Pending) => fetch(`/api/projects/${projectId}/bca-analyses`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(30000),
    });
    setBusy(true);
    try {
      let request: Pending = initial;
      let response = await send(request);
      let payload = await response.json();
      // Only a definitive place refusal permits changing a retained request.
      // An unknown outcome always keeps the exact id and document for replay.
      while (response.status === 409 && payload.projectPlace?.status === "available") {
        const snapshot = bcaProjectPlaceSchema.safeParse(payload.projectPlace.snapshot);
        if (!snapshot.success || snapshot.data.projectId !== projectId) break;
        const current = { status: "available" as const, snapshot: snapshot.data };
        setCurrentPlace(current);
        const review = bcaPlaceReview(request.document, current);
        if (review.status !== "matched-at-read") {
          // Refused before anything was written, so sending the same request again cannot succeed.
          setPending(null);
          setNotice(`Nothing was saved, because ${review.status === "unbound" ? "this analysis has no project place" : "the project's place changed"}. Review the place, then save.`);
          return;
        }
        // The same place under a newer project revision is sent again once.
        if (request !== initial || review.retained?.projectUpdatedAt === snapshot.data.projectUpdatedAt) break;
        const document = reviewBcaProjectPlace(request.document, snapshot.data);
        request = { id: crypto.randomUUID(), document };
        const draft = canonicalBcaJson(doc) === canonicalBcaJson(initial.document) ? document : doc;
        retain(request, draft);
        setDoc(draft);
        response = await send(request);
        payload = await response.json();
      }
      if (response.status === 409 && !payload.projectPlace) {
        // Another version holds this request's id, so it can never be saved.
        setPending(null);
        setNotice(payload.error);
        return;
      }
      if (!response.ok)
        throw new Error(payload.error ?? "The save is not confirmed.");
      if (
        payload.version?.id !== request.id ||
        payload.version?.created_by !== userId ||
        canonicalBcaJson(payload.version?.document_json) !==
          canonicalBcaJson(request.document)
      )
        throw new Error("Save reply did not match the request.");
      setPending(null);
      setBasis({ kind: "saved", id: request.id, savedAt: payload.version.created_at });
      setRecovered(false);
      setLatest({ status: "found", id: request.id, createdAt: payload.version.created_at, document: request.document });
      setNotice(
        `${request !== initial ? "The place is unchanged. " : ""}Saved an immutable version, ${when(payload.version.created_at)}. Further edits create a new version.`,
      );
    } catch (e) {
      setNotice(
        endSentencesOnce(`${errorText(e, "The save is not confirmed.")}. Your request is kept. Retry to finish the same save.`),
      );
    } finally {
      setBusy(false);
    }
  }
  async function exportPackage() {
    if (invalidMoney || !parsed.success) return;
    setBusy(true);
    try {
      const response = await fetch(
        `/api/projects/${projectId}/bca-analyses/export`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(parsed.data),
          signal: AbortSignal.timeout(60000),
        },
      );
      if (!response.ok) {
        const p = await response.json();
        throw new Error(p.error ?? "Export failed");
      }
      download(
        await response.arrayBuffer(),
        "application/zip",
        "openplan-bca.zip",
      );
      setNotice(
        "Downloaded calculation workbook, annual data, full inputs, source register, report and checksums. Review worklist and program attachments before use.",
      );
    } catch (e) {
      setNotice(errorText(e, "Export failed"));
    } finally {
      setBusy(false);
    }
  }
  const profile = getBcaProfile(doc.programId);
  return (
    <section
      aria-label="Benefit-cost analysis workbench"
      className="mx-auto w-full max-w-7xl space-y-6 p-4 sm:p-6"
    >
      <div className="flex flex-wrap gap-4 text-sm">
        <Link className="underline" href="/grants#grants-benefit-cost">
          Grants
        </Link>
        <Link className="underline" href={`/projects/${projectId}`}>
          {projectName}
        </Link>
        <Link className="underline" href="/scenarios">
          Model comparisons
        </Link>
        <Link className="underline" href="/safety">
          Safety evidence
        </Link>
      </div>
      <header className="space-y-3">
        <h1 className="text-3xl font-semibold tracking-tight">
          Benefit-cost analysis
        </h1>
        <p className="max-w-3xl text-muted-foreground">
          Build the comparison, inspect what drives it, and hand another analyst
          the calculations. Missing evidence stays visible. Program acceptance
          and professional review remain separate from arithmetic.
        </p>
      </header>
      <div className="flex flex-wrap gap-2">
        {canSave && canReviewPlace && <button className={buttonClass} onClick={() => reviewPlace.current?.focus()}>Review the project place</button>}
        <button
          className={buttonClass}
          disabled={invalidMoney || busy || !!storageProblem || !canSave || (!pending && (blankUnchosen || !parsed.success || placeReview.status !== "matched-at-read"))}
          onClick={save}
        >
          {pending ? "Retry the save" : "Save a version"}
        </button>
        <button
          className={buttonClass}
          disabled={invalidMoney || busy || !parsed.success}
          onClick={exportPackage}
        >
          Download analysis package
        </button>
        <button
          className={buttonClass}
          disabled={invalidMoney}
          onClick={() =>
            download(
              JSON.stringify(doc, null, 2),
              "application/json",
              "bca-analysis.json",
            )
          }
        >
          Download analysis JSON
        </button>
        <button
          className={buttonClass}
          disabled={invalidMoney || !!pending || busy}
          onClick={() => file.current?.click()}
        >
          Import analysis JSON
        </button>
        <button
          className={buttonClass}
          disabled={invalidMoney || !!pending || busy}
          onClick={async () => {
            if (
              await confirm({headline: "Example analysis", prompt: "Replace this draft with a synthetic example?",consequence:"Download your current analysis first if needed. Saved project versions remain available.",confirmLabel:"Load the example"})
            ) {
              open(exampleBcaDocument(projectId), { kind: "other" });
              setNotice(
                "Synthetic training example loaded. No project evidence or application validity is asserted.",
              );
            }
          }}
        >
          Try a synthetic example
        </button>
        <button
          className={buttonClass}
          disabled={invalidMoney || !!pending || busy}
          onClick={() => void startBlank()}
        >
          Start a blank analysis
        </button>
        <input
          ref={file}
          type="file"
          accept=".json,application/json"
          className="sr-only"
          aria-label="Import analysis JSON file"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            try {
              if (f.size > 1000000) throw new Error("Input file exceeds 1 MB.");
              const data: unknown = JSON.parse(await f.text());
              const retained = bcaRetainedSaveSchema.safeParse(data);
              const next = retained.success ? retained.data.document : bcaDraftSchema.parse(data);
              if (next.projectId !== projectId)
                throw new Error(
                  "This file belongs to a different project. Open that project's analysis.",
                );
              open(next, { kind: "other" });
              if (retained.success) setPending(retained.data);
              setNotice(retained.success ? "Opened an unconfirmed save. Retry it to finish." :
                "Imported inputs. Calculations and review checks use the current engine.",
              );
            } catch (error) {
              setNotice(
                errorText(error, "Invalid file"),
              );
            }
            e.target.value = "";
          }}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        Drafts stay in this browser tab until it closes. Saved versions belong
        to the project.{" "}
        {canSave
          ? ""
          : "Your workspace role permits reading and local analysis, but not saving project records."}
      </p>
      {loaded && <OpenAnalysisLine calendar={calendar} basis={basis} recovered={recovered} latest={latest}
        blankUnchosen={blankUnchosen} disabled={invalidMoney || !!pending || busy} onOpenLatest={() => void openLatest()} />}
      {notice && (
        <p
          role="status"
          className="rounded-md border border-border bg-card p-3 text-sm"
        >
          {notice}
        </p>
      )}
      {storageProblem && (
        <div role="alert" className="rounded border border-amber-600 p-3 text-sm">
          Draft storage is paused to protect the unreadable original. If storage could not be accessed, reload after restoring browser access.
          <button className={buttonClass} disabled={storageProblem.raw === null} onClick={async () => {
            download(storageProblem.raw ?? "", "application/json", "bca-browser-recovery.json");
            if (await confirm({headline: "Local draft storage", prompt: "Resume draft storage after downloading the original?",consequence:"The browser will retain the currently displayed analysis and any recovered pending save. Keep the downloaded original for repair.",confirmLabel:"Resume draft storage"})) setStorageProblem(null);
          }}>Download original and resume draft storage</button>
        </div>
      )}
      {pending && (
        <p role="alert" className="rounded border border-amber-600 p-3 text-sm">
          This save is not confirmed. Editing is paused until you retry it.{" "}
          <button
            className="underline"
            disabled={busy}
            onClick={async () => {
              download(
                JSON.stringify(pending, null, 2),
                "application/json",
                "bca-retained-save.json",
              );
              if (
                await confirm({headline: "Pending save request", prompt: "Resume editing without this save?",consequence:"It may already be saved. Check Saved versions before saving again.",confirmLabel:"Resume editing"})
              ) {
                setPending(null);
                setNotice(
                  "Downloaded the unconfirmed save. Check Saved versions before saving again.",
                );
              }
            }}
          >
            Download it and resume editing
          </button>
        </p>
      )}
      {invalidMoney && <p role="status">Correct the dollar amounts before continuing.</p>}
      <nav
        className="flex flex-wrap gap-2 border-b pb-3"
        aria-label="BCA workflow"
      >
        {tabs.map((name) => (
          <button
            className={`${buttonClass} ${tab === name ? "bg-card font-semibold" : ""}`}
            disabled={invalidMoney && tab !== name}
            aria-pressed={tab === name}
            key={name}
            onClick={() => {
              setTab(name);
              if (name === "Saved versions") void history();
            }}
          >
            {name}
          </button>
        ))}
      </nav>
      <section aria-label="Project place" className="space-y-3 rounded border p-4 text-sm">
        <h2 className="text-lg font-semibold">Project place</h2>
        {placeReview.retained && <p>{bcaPlaceReviewLabel(placeReview.status)}.</p>}
        {/* Unbound with the project place readable: an analysis saved before
            places were recorded. Unbound without it: an analysis that could
            not record the place, such as a new one on a tribal area, whose
            kind the saved-analysis rule does not admit yet. The alert below
            says why. */}
        {placeReview.retained ? <PlaceLines heading="Analysis place" snapshot={placeReview.retained} />
          : currentPlace.status === "available"
            ? <p>This analysis was saved without a project place.</p>
            : <p>This analysis has no place.</p>}
        {currentPlace.status === "available" ? <PlaceLines heading="Current project place" snapshot={currentPlace.snapshot} />
          : <p role="alert">The project&apos;s place could not be read. {currentPlace.message}</p>}
        <p>{BCA_PLACE_PLAIN_LIMIT}</p>
        <p>Describe the affected area and users separately below. Set or correct the place through <Link className="underline" href={`/projects/${projectId}`}>the project page</Link>.</p>
        <button className={buttonClass} disabled={busy} onClick={() => void history()}>Refresh project place and history</button>
        <button ref={reviewPlace} className={buttonClass} disabled={!canReviewPlace}
          onClick={() => {
            if (currentPlace.status !== "available" || pending) return;
            setDoc(reviewBcaProjectPlace(doc, currentPlace.snapshot));
            setNotice("The analysis now uses the current project place. Check the affected area and sources, then save.");
          }}>Use the current project place</button>
      </section>
      {!parsed.success && (
        <div
          role="alert"
          className="space-y-1 rounded border border-destructive p-3 text-sm"
        >
          <p>Correct these entries before saving.</p>
          {schemaRefusals(parsed.error.issues, INPUT_LABELS).slice(0, 8).map((line) => <p key={line}>{line}</p>)}
        </div>
      )}
      <BcaProblems.Provider value={problems}><fieldset
        disabled={!!pending || busy}
        className="min-w-0 space-y-5 border-0 p-0"
      >
        {tab === "Scope and method" && (
          <>
            <h2 className="text-xl font-semibold">Comparison scope and method</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label="Analysis title"
                path="title"
                value={doc.title}
                onChange={(v) => set("title", v)}
              />
              <Field label="Grant program and edition">
                <select
                  className={selectClass}
                  value={doc.programId}
                  onChange={(e) => {
                    const p = getBcaProfile(e.target.value)!;
                    setDoc({
                      ...doc,
                      programId: p.id,
                      programVersion: p.version,
                      priceYear: p.priceYear,
                      discountRatePct: p.discountRatePct,
                      costConvention: p.costConvention,
                    });
                  }}
                >
                  {BCA_PROFILES.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </select>
              </Field>
              <Field
                label="No Build case"
                path="noBuildDescription"
                multiline
                value={doc.noBuildDescription}
                onChange={(v) => set("noBuildDescription", v)}
              />
              <Field
                label="Build alternative"
                path="alternative"
                multiline
                value={doc.alternative}
                onChange={(v) => set("alternative", v)}
              />
              <Field
                label="Affected area and users (analyst narrative)"
                path="geography"
                multiline
                value={doc.geography}
                onChange={(v) => set("geography", v)}
              />
              <Field
                label="Why this program and edition apply"
                path="applicability"
                multiline
                value={doc.applicability}
                onChange={(v) => set("applicability", v)}
              />
            </div>
            {profile && (
              <div className="space-y-2 rounded-lg bg-card p-4">
                <h3 className="font-semibold [overflow-wrap:anywhere]">{profile.version}</h3>
                <ul className="list-disc space-y-1 pl-5 text-sm">
                  {profile.requirements.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
                <p className="text-sm">{profile.caution}</p>
                {profile.controllingSource && (
                  <a
                    className="mr-4 text-sm underline"
                    href={profile.controllingSource}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Read the controlling program guidance
                  </a>
                )}
                {profile.source && (
                  <a
                    className="text-sm underline"
                    href={profile.source}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Read the method source
                  </a>
                )}
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {(
                [
                  "priceYear",
                  "discountYear",
                  "startYear",
                  "openingYear",
                  "endYear",
                  "discountRatePct",
                ] as const
              ).map((k) => (
                <NumberField
                  key={k}
                  path={k}
                  label={
                    {
                      priceYear: "Constant-dollar year",
                      discountYear: "Discount epoch year",
                      startYear: "First analysis year",
                      openingYear: "Opening year",
                      endYear: "Last analysis year",
                      discountRatePct: "Real discount rate (%)",
                    }[k]
                  }
                  value={doc[k]}
                  onChange={(v) => set(k, v ?? 0)}
                />
              ))}
            </div>
            <Field label="BCR cost convention">
              <select
                className={selectClass}
                value={doc.costConvention}
                onChange={(e) =>
                  set(
                    "costConvention",
                    e.target.value as BcaDocument["costConvention"],
                  )
                }
              >
                <option value="capital-only">
                  USDOT: capital denominator; O&M and residual in numerator
                </option>
                <option value="all-costs">
                  Cal-B/C state: all incremental costs in denominator
                </option>
              </select>
            </Field>
            <Field
              label="Method, timing and departures from guidance"
              path="methodology"
              multiline
              value={doc.methodology}
              onChange={(v) => set("methodology", v)}
            />
            <p className="text-sm text-muted-foreground">
              Changing the program does not convert existing dollar values or
              re-estimate benefits. Review every stream. End-of-year discounting
              uses year minus the discount epoch; amounts in the epoch are
              undiscounted.
            </p>
          </>
        )}
        {tab === "Evidence" && (
          <>
            <h2 className="text-xl font-semibold">
              Sources and missing values
            </h2>
            <BcaSafetyEvidencePanel counts={safetyCounts} projectId={projectId} doc={doc} calendar={calendar} onChange={setDoc} onNotice={setNotice} />
            <section className="space-y-3 rounded border p-4">
              <h3 className="font-semibold">Project model comparisons</h3>
              <p className="text-sm">
                The newest 100 ready comparisons are considered. Each demand
                method remains separate. Importing adds its daily VMT pair and
                source identifiers; annualization and monetary values remain
                blank until supported.
              </p>
              {modelReadFailed ? (
                <p role="alert">
                  Model evidence could not be read. This is not a finding that
                  no models exist.
                </p>
              ) : models.length ? (
                models.map((m) => (
                  <div
                    key={`${m.snapshotId}-${m.result.method}`}
                    className="space-y-2 border-t py-3"
                  >
                    <p>
                      {m.label}: {m.result.methodLabel}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      No Build: {guidedRunClaimLabel(m.result.baseline)}.
                      Build: {guidedRunClaimLabel(m.result.build)}.
                    </p>
                    <button
                      className={buttonClass}
                      onClick={() => {
                        try {
                          setDoc(importBcaModelEvidence(doc, m));
                          setNotice(
                            "Copied one method's daily VMT pair. Complete the missing inputs and inspect its source limitations.",
                          );
                        } catch (e) {
                          setNotice(
                            errorText(e, "Import failed"),
                          );
                        }
                      }}
                    >
                      Import this method&apos;s VMT
                    </button>
                  </div>
                ))
              ) : (
                <p className="text-sm">
                  No ready guided model comparison is available for this
                  project. Create a comparison in Scenarios, or use documented
                  external evidence.
                </p>
              )}
            </section>
            <p className="text-sm">
              Use actual counts, crash reports, agency forecasts, cost estimates
              and hazard evidence. A source reference is not proof of
              suitability. Describe its period, geography, units and limitations.
            </p>
            {doc.evidence.map((s, index) => {
              const patch = (change: Partial<BcaEvidence>) =>
                set(
                  "evidence",
                  doc.evidence.map((v, i) =>
                    i === index ? { ...v, ...change } : v,
                  ),
                );
              return (
                <section key={s.id} className="space-y-4 rounded-lg border p-4">
                  <div className="flex flex-wrap justify-between gap-2">
                    <h3 className="font-semibold [overflow-wrap:anywhere]">{s.title || "New source"}</h3>
                    <button
                      className={buttonClass}
                      onClick={() =>
                        set(
                          "evidence",
                          doc.evidence.filter((v) => v.id !== s.id),
                        )
                      }
                    >
                      Remove source
                    </button>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                      label="Source title"
                      path={`evidence.${index}.title`}
                      value={s.title}
                      onChange={(v) => patch({ title: v })}
                    />
                    <Field label="Evidence status">
                      <select
                        className={selectClass}
                        value={s.status}
                        onChange={(e) =>
                          patch({
                            status: e.target.value as BcaEvidence["status"],
                          })
                        }
                      >
                        {[
                          "documented",
                          "assumption",
                          "missing",
                          "model-screening",
                        ].map((v) => (
                          <option key={v} value={v}>{bcaLabel(v)}</option>
                        ))}
                      </select>
                    </Field>
                    <Field
                      label="URL, document id or retained file reference"
                      path={`evidence.${index}.reference`}
                      value={s.reference}
                      onChange={(v) => patch({ reference: v })}
                    />
                    <Field
                      label="Page, table, cell or record locator"
                      path={`evidence.${index}.locator`}
                      value={s.locator}
                      onChange={(v) => patch({ locator: v })}
                    />
                    <NumberField
                      label="Observation or parameter year"
                      path={`evidence.${index}.observedYear`}
                      value={s.observedYear}
                      onChange={(v) => patch({ observedYear: v })}
                    />
                    <Field
                      label="Responsible person"
                      path={`evidence.${index}.owner`}
                      value={s.owner}
                      onChange={(v) => patch({ owner: v })}
                    />
                    <Field label="Needed by">
                      <input
                        type="date"
                        className={selectClass}
                        value={s.dueDate}
                        onChange={(e) => patch({ dueDate: e.target.value })}
                      />
                    </Field>
                    <Field
                      label="Method, units and coverage"
                      path={`evidence.${index}.method`}
                      multiline
                      value={s.method}
                      onChange={(v) => patch({ method: v })}
                    />
                    <Field
                      label="Limitations and unresolved questions"
                      path={`evidence.${index}.limitation`}
                      multiline
                      value={s.limitation}
                      onChange={(v) => patch({ limitation: v })}
                    />
                  </div>
                </section>
              );
            })}
            <button
              className={buttonClass}
              onClick={() =>
                set("evidence", [
                  ...doc.evidence,
                  {
                    id: crypto.randomUUID(),
                    title: "",
                    reference: "",
                    locator: "",
                    observedYear: null,
                    status: "missing",
                    method: "",
                    limitation: "",
                    owner: "",
                    dueDate: "",
                  },
                ])
              }
            >
              Add source or data gap
            </button>
          </>
        )}
        {tab === "Benefits and costs" && (
          <MoneyFieldErrors.Provider value={setMoneyErrors}>
            <h2 className="text-xl font-semibold">
              Incremental quantities and costs
            </h2>
            <p className="text-sm">
              Use full project costs, not just the grant request. Annual
              quantities need an annualization factor of 1. Keep benefits from
              the same effect from appearing twice. For resilience, enter
              expected annual losses from a documented hazard analysis, not the
              full loss from a single event.
            </p>
            <BcaQuantityBuilder doc={doc} onChange={setDoc} />
            {doc.flows.map((flow) => (
              <BcaFlowEditor
                key={flow.id}
                flow={flow}
                doc={doc}
                onChange={(next) =>
                  set(
                    "flows",
                    doc.flows.map((f) => (f.id === flow.id ? next : f)),
                  )
                }
                onDocument={setDoc}
                onRemove={() =>
                  set(
                    "flows",
                    doc.flows.filter((f) => f.id !== flow.id),
                  )
                }
              />
            ))}
            <div className="flex flex-wrap gap-2">
              <button
                className={buttonClass}
                onClick={() =>
                  set("flows", [
                    ...doc.flows,
                    newBcaFlow(doc, "benefit", crypto.randomUUID()),
                  ])
                }
              >
                Add benefit stream
              </button>
              <button
                className={buttonClass}
                onClick={() =>
                  set("flows", [
                    ...doc.flows,
                    newBcaFlow(doc, "cost", crypto.randomUUID()),
                  ])
                }
              >
                Add cost stream
              </button>
            </div>
            <Field
              label="Benefits not monetized"
              path="qualitativeBenefits"
              multiline
              value={doc.qualitativeBenefits}
              onChange={(v) => set("qualitativeBenefits", v)}
            />
            <Field
              label="Excluded effects and costs, with reasons"
              path="exclusions"
              multiline
              value={doc.exclusions}
              onChange={(v) => set("exclusions", v)}
            />
          </MoneyFieldErrors.Provider>
        )}
        {tab === "Results and review" && (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {(
                [
                  "benefitLowPct",
                  "benefitHighPct",
                  "costLowPct",
                  "costHighPct",
                  "alternateDiscountRatePct",
                ] as const
              ).map((k) => (
                <NumberField
                  key={k}
                  path={`sensitivity.${k}`}
                  label={
                    {
                      benefitLowPct: "Lower benefits change (%)",
                      benefitHighPct: "Higher benefits change (%)",
                      costLowPct: "Lower costs change (%)",
                      costHighPct: "Higher costs change (%)",
                      alternateDiscountRatePct: "Alternative discount rate (%)",
                    }[k]
                  }
                  value={doc.sensitivity[k]}
                  onChange={(v) =>
                    set("sensitivity", { ...doc.sensitivity, [k]: v ?? 0 })
                  }
                />
              ))}
            </div>
            <Field
              label="Basis for sensitivity ranges"
              path="sensitivity.rationale"
              multiline
              value={doc.sensitivity.rationale}
              onChange={(v) =>
                set("sensitivity", { ...doc.sensitivity, rationale: v })
              }
            />
            <Field
              label="Analyst review notes and unresolved decisions"
              path="reviewNotes"
              multiline
              value={doc.reviewNotes}
              onChange={(v) => set("reviewNotes", v)}
            />
            {parsed.success && <BcaResults doc={parsed.data} />}
          </>
        )}
      </fieldset></BcaProblems.Provider>
      {tab === "Saved versions" && (
        <section className="space-y-4">
          <h2 className="text-xl font-semibold">Retained project versions</h2>
          <p className="text-sm">
            Each save retains its author and complete values. Loading a version
            creates a local draft; it never replaces the original. Results
            recompute with the current engine.
          </p>
          <button
            className={buttonClass}
            disabled={busy}
            onClick={() => void history()}
          >
            Refresh history
          </button>
          {versions.map((v) => (
            <div className="space-y-2 rounded border p-4" key={v.id}>
              <p className="font-medium">
                {when(v.created_at)}
              </p>
              <p className="break-all text-xs">
                Author {v.created_by}; analysis SHA-256 {v.inputHash}
              </p>
              <p>{bcaPlaceReviewLabel(v.projectPlaceReview?.status)}.</p>
              <button
                className={buttonClass}
                disabled={!!pending || busy}
                onClick={() => {
                  const p = bcaDocumentSchema.safeParse(v.document_json);
                  if (!p.success || p.data.projectId !== projectId) {
                    setNotice(
                      "This retained document is invalid or uses an unsupported schema. It was not loaded.",
                    );
                    return;
                  }
                  open(p.data, { kind: "saved", id: v.id, savedAt: v.created_at });
                  setTab(tabs[0]);
                  setNotice("Loaded a retained version as a local draft.");
                }}
              >
                Load this version
              </button>
            </div>
          ))}
          {!versions.length && !busy && (
            <p>
              No versions loaded. A failed read does not establish that no saved
              work exists.
            </p>
          )}
          {more && (
            <button
              className={buttonClass}
              disabled={busy}
              onClick={() => void history(true)}
            >
              Load older versions
            </button>
          )}
        </section>
      )}
      {confirmDialog}
    </section>
  );
}
