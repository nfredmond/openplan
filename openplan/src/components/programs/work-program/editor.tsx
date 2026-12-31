"use client";
import { WorkProgramAccess, useProgramAccess } from "./access";
import { WorkProgramWorkflow } from "./workflow";
import { describeReadFailure, describeRequestFailure } from "@/lib/http/request-failure";
import { WorkProgramComparison } from "./comparison";
import { WorkProgramExports } from "./exports";
import { useEffect, useRef, useState } from "react";
import { focusInvalidAmount } from "@/components/ui/money-field";
import { Button } from "@/components/ui/button";
import { ReadOnlyAccessNote } from "@/components/workspaces/read-only-access-note";
import { WorkProgramProposalText, rowsToRead } from "./proposal-text";
import { reconcileWorkProgram, workProgramDraftSchema, type WorkProgramDraft, type WorkProgramElement } from "@/lib/programs/work-program/schema";
import { proposeSourceElement } from "@/lib/programs/work-program/source-review";
import type { WorkProgramPreparation, WorkProgramRevision } from "@/lib/programs/work-program/types";
import { StructuredWorkProgramEditor } from "./structured-editor";
import { recoverWorkProgramDraft, upgradeWorkProgramDraft } from "@/lib/programs/work-program/draft-recovery";
import { reconcileStructuredWorkProgram } from "@/lib/programs/work-program/reconciliation";
import { selectWorkProgramSources, workProgramCoverage } from "@/lib/programs/work-program/source-review";
import { refusedForm } from "@/lib/programs/work-program/refusals";
import { formatMoney } from "@/lib/money/format";
import { Field, MoneyField, SelectField } from "./fields";
import { TechnicalDetails, useSavedTime } from "./display";
import { inWords } from "@/lib/text/words";
import { WorkProgramSources } from "./sources";
import { WorkProgramElementEditor } from "./element-editor";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";

type Props = { programId: string; workspaceId: string; userId: string; agency: string; initial: WorkProgramPreparation; documents: { id: string; title: string }[]; evidenceDocuments?: { id: string; title: string }[]; projects: { id: string; name: string }[]; canWrite: boolean; staff?: { value: string; label: string }[]; contracts?: { value: string; label: string }[] };
type PendingSave = { expectedRevision: number; requestId: string; draft: WorkProgramDraft };
function emptyDraft(agency: string): WorkProgramDraft {
  return { schemaVersion: 1, documentKind: "owp", agency, responsibleAuthority: "", authorityBasis: "", periodStart: "", periodEnd: "", introduction: "", staffing: "", financialNotes: "", currency: "USD", priorBalance: null, priorBalanceBasis: "", elements: [] };
}
export function WorkProgramEditor(props: Props) {
  return <WorkProgramAccess section="page" userId={props.userId} programId={props.programId} workspaceId={props.workspaceId} canWrite={props.canWrite}><WorkProgramEditorForm key={`${props.workspaceId}:${props.programId}:${props.userId}:${props.canWrite}`} {...props}/></WorkProgramAccess>;
}
function WorkProgramEditorForm({ programId, workspaceId, userId, agency, initial: pagePreparation, documents, evidenceDocuments = documents, projects, canWrite, staff = [], contracts = [] }: Props) {
  const access = useProgramAccess();
  const requestProgram = access?.request ?? fetch;
  const initial = access?.preparation ?? pagePreparation;
  const savedTime = useSavedTime();
  const [preparation, setPreparation] = useState(initial);
  const [draft, setDraft] = useState(initial.latest?.content_json ?? emptyDraft(agency));
  const [baseRevision, setBaseRevision] = useState(initial.latest?.revision ?? 0);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [recovered, setRecovered] = useState(false);
  const [suggestions, setSuggestions] = useState<{ existingId: string; proposed: WorkProgramElement }[]>([]);
  const [corruptRecovery, setCorruptRecovery] = useState<string | null>(null);
  const pending = useRef<PendingSave | null>(null);
  const storageKey = `openplan-work-program:${workspaceId}:${userId}:${programId}`;
  // The text of the version being edited, which is not always the latest one.
  const [savedText, setSavedText] = useState(() => JSON.stringify(draft));
  const dirty = JSON.stringify(draft) !== savedText;
  const openedText = useRef(savedText);
  useEffect(() => {
    try {
      const archived = sessionStorage.getItem(`${storageKey}:unreadable`);
      if (archived && canWrite) setCorruptRecovery(archived);
      const saved = sessionStorage.getItem(storageKey);
      if (saved && canWrite) {
        const local = recoverWorkProgramDraft(saved);
        if (local && !local.pending && JSON.stringify(local.draft) === openedText.current) {
          // Nothing here was unsaved.
        } else if (local) {
          setDraft(local.draft); setBaseRevision(local.baseRevision); pending.current = local.pending; setRecovered(true);
          setMessage("Your unsaved changes are back. Check them against the saved version before you save.");
        } else {
          setCorruptRecovery(saved);
          sessionStorage.setItem(`${storageKey}:unreadable`, saved);
          setMessage("Your unsaved changes could not be opened. Their text is kept below. The saved version has not changed.");
        }
      }
    } catch { setMessage("This browser cannot keep unsaved changes. Save before you leave this page."); }
    setReady(true);
  }, [storageKey, canWrite]);
  useEffect(() => {
    if (!ready || !canWrite) return;
    try {
      if (dirty || pending.current) sessionStorage.setItem(storageKey, JSON.stringify({ draft, baseRevision, pending: pending.current }));
      else sessionStorage.removeItem(storageKey);
    } catch { /* Saving to the server remains available when browser storage is full. */ }
  }, [draft, dirty, baseRevision, storageKey, ready, canWrite]);
  useLeaveWarning(dirty);
  const update = <K extends keyof WorkProgramDraft>(key: K, value: WorkProgramDraft[K]) => setDraft((current) => ({ ...current, [key]: value }));
  async function refreshSources() {
    const response = await requestProgram(`/api/programs/${programId}/work-program`, { cache: "no-store" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? "Could not reload the saved sources");
    setPreparation(result);
  }
  const proposal = useRef<HTMLFieldSetElement>(null);
  const [reload, setReload] = useState(0);
  function amountsReady() {
    if (!focusInvalidAmount(proposal.current)) return true;
    setMessage("Check the amount before continuing.");
    return false;
  }
  async function save() {
    if (!amountsReady()) return;
    const parsed = workProgramDraftSchema.safeParse(upgradeWorkProgramDraft(draft));
    if (!parsed.success) { setMessage(refusedForm(parsed.error.issues).error); return; }
    setBusy(true); setMessage("");
    if (!pending.current || JSON.stringify(pending.current.draft) !== JSON.stringify(parsed.data) || pending.current.expectedRevision !== baseRevision) pending.current = { expectedRevision: baseRevision, requestId: crypto.randomUUID(), draft: parsed.data };
    try {
      try { sessionStorage.setItem(storageKey, JSON.stringify({ draft, baseRevision, pending: pending.current })); } catch { /* The confirmed server revision is the durable record. */ }
      const response = await requestProgram(`/api/programs/${programId}/work-program`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(pending.current) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "This was not saved. Try again.");
      const revision = result.revision as WorkProgramRevision;
      setBaseRevision(revision.revision); setDraft(revision.content_json); setSavedText(JSON.stringify(revision.content_json)); pending.current = null; setRecovered(false);
      // An idempotent retry can confirm an edit already in the history we just loaded.
      setPreparation(current => current.latest && current.latest.revision >= revision.revision
        ? current
        : { ...current, latest: revision, revisions: [revision, ...current.revisions.filter(row => row.id !== revision.id)] });
      setMessage(`Saved as version ${revision.revision}.`);
    } catch (error) { setMessage(describeRequestFailure(error, "save the work program")); }
    finally { setBusy(false); }
  }
  async function loadLatest() {
    setBusy(true);
    try {
      const response = await requestProgram(`/api/programs/${programId}/work-program`, { cache: "no-store" });
      const result = await response.json() as WorkProgramPreparation & { error?: string };
      if (!response.ok) throw new Error(result.error ?? "The saved version could not be loaded.");
      setReload((version) => version + 1);
      const loaded = result.latest?.content_json ?? emptyDraft(agency);
      setPreparation(result); setDraft(loaded); setSavedText(JSON.stringify(loaded)); setBaseRevision(result.latest?.revision ?? 0); pending.current = null; setRecovered(false);
      setMessage("The saved version is loaded. Your unsaved changes are gone.");
    } catch (error) { setMessage(describeReadFailure(error, "load the saved version")); }
    finally { setBusy(false); }
  }
  const money = (amount: number | null) => formatMoney(amount, { precision: "auto", currency: draft.currency, absent: "not known yet" });
  const totals = reconcileWorkProgram(draft);
  const selectedSources = selectWorkProgramSources(draft, preparation.sources);
  const reconciliation = draft.preparation ? reconcileStructuredWorkProgram(draft) : null;
  const readable = rowsToRead(draft);
  const coverage = workProgramCoverage(draft, preparation.sources);
  return <div className="min-w-0 space-y-6">
    <div className="rounded-lg border p-4 text-sm">{canWrite ? <p>Saving here does not adopt a program, approve spending, assign work or record costs.</p> : <ReadOnlyAccessNote />}<p className="mt-2">{preparation.latest ? `You are ${canWrite ? "editing" : "reading"} version ${baseRevision}. The latest saved version is ${preparation.latest.revision}.` : "Nothing saved yet."}{dirty ? " You have unsaved changes." : ""}{recovered ? " Unsaved changes from this tab were brought back." : ""}</p></div>
    <WorkProgramWorkflow programId={programId} workspaceId={workspaceId} userId={userId} preparation={preparation} dirty={dirty} behind={baseRevision !== (preparation.latest?.revision ?? 0)} canWrite={canWrite} saving={busy} documents={evidenceDocuments} onAmendment={loadLatest} />
    <WorkProgramSources userId={userId} programId={programId} workspaceId={workspaceId} sources={selectedSources} documents={documents} canWrite={canWrite && !busy} onAttached={refreshSources} onSelectVersion={(sourceId, versionId) => {
      const converted = upgradeWorkProgramDraft(draft);
      const p = converted.preparation!;
      setDraft({ ...converted, preparation: { ...p, extractionSelections: [...p.extractionSelections.filter((row) => row.sourceId !== sourceId), { sourceId, versionId }] } });
      setMessage("Reading selected. Your text has not changed. Check the differences before you accept a replacement.");
    }} onPropose={(source, elements) => {
      setSuggestions(elements.flatMap((element) => {
        const existing = draft.elements.find((row) => row.source?.sourceId === source.id && row.source.elementKey === element.key);
        return existing ? [{ existingId: existing.id, proposed: proposeSourceElement(source, element) }] : [];
      }));
      const additions = elements.filter((element) => !draft.elements.some((row) => row.source?.sourceId === source.id && row.source.elementKey === element.key));
      update("elements", [...draft.elements, ...additions.map((element) => proposeSourceElement(source, element))]);
      setMessage(`${additions.length} work elements added for review. Repeats were added once. Copy amounts, owners and schedules from the original yourself.`);
    }} />
    {suggestions.length > 0 && <section className="space-y-4 rounded border p-4"><h3 className="font-semibold">Differences from the document</h3><p className="text-sm">Your text stays until you accept a replacement.</p>{suggestions.map(({ existingId, proposed }) => {
      const existing = draft.elements.find((row) => row.id === existingId);
      if (!existing) return null;
      return <details key={existingId} className="rounded border p-3"><summary className="cursor-pointer">{existing.code} · compare source text</summary>{(["title", "objective", "discussion"] as const).map((field) => <div key={field} className="my-3 space-y-2"><p className="text-sm font-medium">{inWords(field)}</p><p className="whitespace-pre-wrap text-sm">Yours: {existing[field]}</p><p className="whitespace-pre-wrap text-sm">From the document: {proposed[field]}</p><Button type="button" variant="outline" disabled={!canWrite} onClick={() => update("elements", draft.elements.map((row) => row.id === existingId ? { ...row, [field]: proposed[field], sourceRefs: [...(row.sourceRefs ?? []), ...(proposed.source ? [{ ...proposed.source, purpose: field }] : [])] } : row))}>Use the document {field}</Button></div>)}{(["tasks", "products"] as const).map((kind) => <div key={kind} className="my-4 space-y-2"><h4 className="font-medium [overflow-wrap:anywhere]">{inWords(kind)}</h4><p className="text-sm">Yours: {existing[kind].map((row) => row.description).join("; ") || "None"}</p>{proposed[kind].map((activity) => <div key={activity.id} className="space-y-2 border p-2"><p className="text-sm whitespace-pre-wrap">From the document: {activity.description}</p><Button type="button" variant="outline" disabled={!canWrite || existing[kind].some((row) => row.description === activity.description)} onClick={() => update("elements", draft.elements.map((row) => row.id === existingId ? { ...row, [kind]: [...row[kind], { ...activity, sourceRefs: proposed.source ? [proposed.source] : [] }] } : row))}>Add this {kind === "tasks" ? "task" : "product"}</Button><SelectField label="Replace only an existing description" value="" onChange={(id) => { if (id) update("elements", draft.elements.map((row) => row.id === existingId ? { ...row, [kind]: row[kind].map((current) => current.id === id ? { ...current, description: activity.description, sourceRefs: [...(current.sourceRefs ?? []), ...(proposed.source ? [proposed.source] : [])] } : current) } : row)); }}><option value="">Keep existing descriptions</option>{existing[kind].map((current) => <option key={current.id} value={current.id}>{current.description.slice(0,160)}</option>)}</SelectField></div>)}</div>)}<Button type="button" variant="outline" onClick={() => setSuggestions((rows) => rows.filter((row) => row.existingId !== existingId))}>Keep mine and close</Button></details>;
    })}</section>}
    <WorkProgramComparison draft={draft} sources={selectedSources} />
    {corruptRecovery && <details className="rounded border p-3"><summary className="cursor-pointer">Unsaved text that could not be opened</summary><textarea aria-label="Unsaved draft text" readOnly className="mt-3 w-full" rows={10} value={corruptRecovery} /></details>}
    {canWrite ? <fieldset ref={proposal} key={reload} disabled={busy || !ready} className="min-w-0 space-y-6">
      <section className="space-y-4 rounded-lg border p-4"><h3 className="text-xl font-semibold">Agency and proposed cycle</h3><div className="grid min-w-0 gap-4 md:grid-cols-2">
        <SelectField label="Work program kind" value={draft.documentKind} onChange={(value) => update("documentKind", value as WorkProgramDraft["documentKind"])}><option value="owp">Overall work program</option><option value="upwp">Unified planning work program</option><option value="agency_work_program">Agency work program</option></SelectField>
        <Field label="Responsible agency" value={draft.agency} onChange={(value) => update("agency", value)} /><Field label="Responsible authority or adopting body" value={draft.responsibleAuthority} onChange={(value) => update("responsibleAuthority", value)} /><Field label="Authority basis and source reference" value={draft.authorityBasis} onChange={(value) => update("authorityBasis", value)} /><Field label="Program starts" type="date" value={draft.periodStart} onChange={(value) => update("periodStart", value)} /><Field label="Program ends" type="date" value={draft.periodEnd} onChange={(value) => update("periodEnd", value)} />
      </div><Field label="Proposed program narrative" multiline value={draft.introduction} onChange={(value) => update("introduction", value)} /><Field label="Proposed agency staffing and organization" multiline value={draft.staffing} onChange={(value) => update("staffing", value)} /><Field label="Financial assumptions, agency-wide tables and reconciliation notes" multiline value={draft.financialNotes} onChange={(value) => update("financialNotes", value)} />
        <div className="grid gap-4 md:grid-cols-2"><Field label="Currency code" value={draft.currency} onChange={(value) => update("currency", value)} /><MoneyField label="Prior-year balance for reference, blank if not known" value={draft.priorBalance} onChange={(value) => update("priorBalance", value)} /></div><Field label="Prior balance source, period and restrictions" multiline value={draft.priorBalanceBasis} onChange={(value) => update("priorBalanceBasis", value)} />
      </section>
      {!draft.preparation && <Button type="button" variant="outline" onClick={() => { if (amountsReady()) setDraft(upgradeWorkProgramDraft(draft)); }}>Prepare structured funding and staffing tables</Button>}
      <StructuredWorkProgramEditor draft={draft} sources={selectedSources} staff={staff} contracts={contracts} onChange={(preparation) => update("preparation", preparation)} />
      <section className="min-w-0 space-y-4"><h3 className="text-xl font-semibold">Proposed work elements</h3>{draft.elements.map((element) => <WorkProgramElementEditor key={element.id} element={element} sources={selectedSources} projects={projects} structured={Boolean(draft.preparation)} onChange={(value) => update("elements", draft.elements.map((row) => row.id === value.id ? value : row))} />)}<Button type="button" variant="outline" onClick={() => update("elements", [...draft.elements, { id: crypto.randomUUID(), source: null, code: "", title: "", disposition: "unresolved", decisionNote: "", objective: "", discussion: "", responsible: "", schedule: "", personMonths: null, budgetTreatment: "unresolved", budgetTreatmentNote: "", tasks: [], products: [], budget: [], projectId: null }])}>Add work element manually</Button></section>
    </fieldset> : <WorkProgramProposalText draft={draft} staff={staff} />}
    <section className="space-y-3 rounded-lg border p-4"><h3 className="text-xl font-semibold">Proposal totals</h3><p>Revenue: {money(totals.revenue)}. Cost: {money(totals.cost)}. Difference: {money(totals.difference)}.</p><p className="text-sm">Still to decide: {totals.unresolvedDecisions} carry-forward, {totals.unresolvedBudgetTreatments} budget. Elements missing revenue or cost lines: {totals.missingBudgetElements}. Lines missing an amount: {totals.missingAmounts}. Prior balance: {totals.priorBalanceUnresolved ? "not known yet" : "for reference only"}.</p><p className="text-sm text-muted-foreground">A balanced proposal is not approval to spend. Check agency-wide tables and appendices yourself.</p></section>
    {reconciliation && <section className="space-y-3 rounded border p-4"><h3 className="font-semibold">Things to check</h3><p className="text-sm">Funding so far: {money(reconciliation.knownRevenue)}. Cost so far: {money(reconciliation.knownCost)}. Elements still missing amounts are left out.</p>{reconciliation.issues.length ? reconciliation.issues.map((issue, index) => <p key={index} className="text-sm">{issue.message} {issue.rowIds.filter((id) => canWrite || readable.has(id)).map((id, i) => <a key={id + i} className="mr-2 underline" href={`#owp-row-${id}`} onClick={() => { const node = document.getElementById(`owp-row-${id}`); if (node) { let parent: HTMLElement | null = node; while (parent) { if (parent instanceof HTMLDetailsElement) parent.open = true; parent = parent.parentElement; } } }}>Row {i + 1}</a>)}</p>) : <p>Nothing to check in the rows you entered.</p>}</section>}
    <section className="space-y-3 rounded border p-4"><h3 className="font-semibold">Source coverage</h3>{!coverage.length && <p className="text-sm text-muted-foreground">No documents added yet.</p>}{coverage.map((row) => <p key={row.sourceId} className="text-sm">{row.title}: {row.unmappedElements.length} unmatched work elements ({row.unmappedElements.map((element) => element.code).join(", ") || "none"}); {row.uncoveredPages.length} PDF pages without a recorded passage ({row.uncoveredPages.join(", ") || "none"}).{row.amendmentUnresolved ? " Say which document this amendment changes." : ""}</p>)}</section>
    {message && <p role="status" className="break-words rounded border p-3 text-sm">{message}</p>}
    {canWrite && <div className="flex flex-wrap gap-3"><Button type="button" disabled={busy || !ready} onClick={() => void save()}>{busy ? "Saving or loading…" : "Save work program"}</Button><Button type="button" variant="outline" className="h-auto min-h-10 max-w-full whitespace-normal" disabled={busy || !ready} onClick={() => void loadLatest()}>Discard changes and load the saved version</Button></div>}
    <section className="space-y-3"><h3 className="text-xl font-semibold">Saved versions</h3>{preparation.revisions.length === 0 ? <p>No saved versions yet.</p> : preparation.revisions.map((revision) => <div key={revision.id} className="rounded border p-3 text-sm"><p>Version {revision.revision} · {savedTime(revision.created_at)}</p><WorkProgramExports programId={programId} revision={revision.revision} /><TechnicalDetails>Version checksum (SHA-256): {revision.content_sha256}</TechnicalDetails></div>)}</section>
  </div>;
}
