"use client";
import { errorText } from "@/lib/ui/error-text";
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { expectedUserHeader, SIGNED_IN_AS_ANOTHER } from "@/lib/http/expected-user";
import { changedFields, sameAnswer } from "@/lib/api/changed-fields";
import { counted, inWords } from "@/lib/text/words";
import { downloadText } from "@/lib/export/download";
import { readAwardTermsEntry, type EntryRefusals } from "@/lib/grants/award-terms-entry";
import { useRouter } from "next/navigation";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { AwardNoticePicker } from "./award-notice-picker";
import { dispositionLabels, serializeHandoffApply, awardTermsSchema, type AwardTerms, type AwardOccurrence } from "@/lib/grants/award-handoff";
import { formatWorkspaceRecordTime, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { awardAnswer, InvoiceAwardTermsReview } from "@/components/invoicing/invoice-award-terms";

type Revision = { id: string; sequence: number; proposal: unknown; terms: AwardTerms; receipt: unknown; created_at: string };
type History = { titles?: Record<string, string>; obligations:Array<{id:string;title:string;status:string;actual_date:string|null;handoff_origin_revision_id:string|null}>; issuance?:{source_backed_award_count:number|string;award_ids:string[]}|null; award: { id:string; workspace_id:string; project_id:string; current_handoff_revision_id: string | null; latest_handoff_revision_id: string | null; has_source_backed_issuance: boolean; spending_status?: string | null }; application:unknown; history: Revision[]; occurrences: Array<{ id: string; requirement: AwardOccurrence; submittal_id: string | null; milestone_id: string | null; submittal_status:string|null;submitted_at:string|null;fulfillment_evidence:string|null;milestone_status:string|null;actual_date:string|null }>; invoices:Array<{id:string;invoice_number:string;award_handoff_revision_id:string|null;currency_code:string|null;status:string}>; sourceLimits: string };
type Review = { reviewed: Record<string, unknown>; reviewHash: string };
type Revisions = { expectedLatest: string | null; expectedCurrent: string | null };
function revisions({ award }: History): Revisions {
  return { expectedLatest: award.latest_handoff_revision_id, expectedCurrent: award.current_handoff_revision_id };
}
function matchesOpened(opened: Revisions | null, state: Partial<Revisions> | undefined) {
  return !!opened && state?.expectedLatest === opened.expectedLatest && state?.expectedCurrent === opened.expectedCurrent;
}
const unknown = "Not recorded; unresolved";
const AUTHORIZATION_LABELS = { unknownReason: "Why the authorized amount is unknown", authority: "Who authorized spending", scope: "What the authorization covers", period: "Authorization period", evidence: "Evidence of authorization" } as const;
const SOURCE_LABELS = { version: "version", sourceDate: "date", citation: "page or section" } as const;
const INSTANT_LABELS = { value: "Date and time with UTC offset", sourceZone: "Time zone in the notice", calendarDate: "Calendar date", calendarDateBasis: "How the calendar date was set" } as const;
const CLOCK_LABELS = { date_only: "A date", instant: "A date and time", unresolved_trigger: "Something that has not happened yet" } as const;
const ACCEPTANCE_LABELS = { not_recorded: "Not recorded", pending: "Pending", accepted: "Accepted", declined: "Declined" } as const;
const AUTHORIZATION_STATES = { not_recorded: "Not recorded", not_authorized: "Not authorized", authorized: "Authorized" } as const;
const FUNDER_DECISIONS = { issued: "Issued", rescinded: "Rescinded", corrected: "Corrected" } as const;
const KIND_LABELS = { report: "Report", obligation: "Obligation", expenditure: "Expenditure" } as const;
const emptyTerms: AwardTerms = {
  ceiling: "", match: "", currency: { code: "", minorUnits: 2, source: "" }, issued: true, issuanceDisposition:{state:"issued",evidence:"",priorRevisionId:null},
  recipient: "", funder: "", scope: "", differences: "", commitments: "", applicability: unknown,
  submissionReceipt: unknown, scheduleCoverage: "Further dates unresolved",
  acceptance: "not_recorded", acceptanceEvidence: unknown, acceptanceSourceId:null,
  authorization: { state: "not_recorded", amount: null, amountCurrencyCode:null, unknownReason: "Authorization amount not recorded", sourceId:null, authority: unknown, scope: unknown, period: unknown, evidence: unknown },
  effective: false, effectiveEvidence: "", sources: [], noticeSourceId: "", occurrences: [], invoiceApplicability: [],
};
/** What is wrong with each box, by its path in the terms. Empty until a review is asked for. */
const Refusals = createContext<EntryRefusals>({});
function useRefusal(path: string | undefined, label: string) {
  const id = useId();
  const refusals = useContext(Refusals);
  const found = path === undefined ? undefined : refusals[path];
  const missing = label.includes(",") ? `Enter the ${label[0].toLowerCase()}${label.slice(1)}.` : `${label} is missing.`;
  const text = found === undefined ? null : found || missing;
  return { id, text, described: text ? { "aria-invalid": true, "aria-describedby": `${id}-refusal` } : {} };
}
function RefusalText({ id, text }: { id: string; text: string | null }) {
  return text ? <p id={`${id}-refusal`} className="break-words text-sm text-destructive">{text}</p> : null;
}
function Field({ label, value, change, path, type, multiline = false }: { label: string; value: string; change: (v: string) => void; path?: string; type?: "date"; multiline?: boolean }) {
  const { id, text, described } = useRefusal(path, label);
  const box = { id, value, onChange: (e: { target: { value: string } }) => change(e.target.value), ...described };
  return <div className="grid gap-1 text-sm"><label htmlFor={id}>{label}</label>{multiline ? <Textarea {...box} /> : <Input type={type} {...box} />}<RefusalText id={id} text={text} /></div>;
}
function Choice({ label, value, options, change, path, disabled }: { disabled?: boolean; label: string; value: string; options: ReadonlyArray<readonly [string, string]>; change: (v: string) => void; path?: string }) {
  const { id, text, described } = useRefusal(path, label);
  return <div className="grid gap-1 text-sm"><label htmlFor={id}>{label}</label><select id={id} className="module-select" disabled={disabled} value={value} onChange={(e) => change(e.target.value)} {...described}>{options.map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select><RefusalText id={id} text={text} /></div>;
}
function messageOf(error: unknown): string {
  return errorText(error, "The award terms could not be reached. Try again.");
}

/** The application text of a saved version, or of the application now. */
function ApplicationText({ application }: { application: unknown }) {
  const sections = (application as { sections?: unknown } | null)?.sections;
  if (!Array.isArray(sections)) return <p>The application text could not be read.</p>;
  if (sections.length === 0) return <p>No application text was saved.</p>;
  return <>{(sections as Array<Record<string, unknown>>).map((section, index) => {
    const text = section.finalText ?? section.final_markdown;
    return <div key={index}><h5 className="font-medium">{String(section.title ?? "Untitled section")}</h5><p className="whitespace-pre-wrap">{text ? String(text) : "No final text."}</p></div>;
  })}</>;
}
function ExactRecordButton({ record, filename }: { record: unknown; filename: string }) {
  return <Button type="button" variant="outline" onClick={() => downloadText(JSON.stringify(record, null, 2), filename, "application/json")}>Download the exact copy</Button>;
}

type HandoffProps = { /** The signed-in person, whose reviewed terms are kept in this tab. */ userId:string; awardId:string; opportunityId:string; title:string; initiallyOpen?:boolean;
  /** May write grants (programs.write). A read-only member reads the current terms and history. */
  canWrite:boolean;
  /** The workspace's calendar. Revision times are shown on its clock with the zone named. */
  calendar?:WorkspaceCalendar|null };
export function AwardConditionHandoff(props:HandoffProps) {
  return <AwardConditionHandoffSession key={JSON.stringify([props.userId,props.awardId,props.opportunityId])} {...props} />;
}

const currentRevision = (data: History) => data.history.find((revision) => revision.id === data.award.current_handoff_revision_id);
/** The invoices these terms cover that are still on the award. One that has left it has no row to untick. */
const coveredOnAward = (terms: AwardTerms, data: History) => terms.invoiceApplicability.filter((covered) => data.invoices.some((invoice) => invoice.id === covered.invoiceId));
/** Fresh editing starts with current occurrences, never a pending version's old IDs. */
function editingTerms(data:History):AwardTerms {
  const current = currentRevision(data);
  if (data.award.current_handoff_revision_id && !current) throw new Error("Current terms are unavailable. Reload before reviewing.");
  const baseline = current ?? data.history.at(-1);
  if (!baseline) return emptyTerms;
  if (!current && baseline.terms.effective === false) return baseline.terms;
  return { ...baseline.terms, effective:false, effectiveEvidence:"", occurrences:current ? data.occurrences.map((occurrence) => ({ ...occurrence.requirement, disposition:"carry", legacyObligationId:null, priorOccurrenceId:occurrence.id, reason:"Unchanged requirement carried from current terms", fulfillmentStillApplies:true })) : baseline.terms.occurrences };
}

/** One pending exact request survives response loss and reload in this tab. */
function AwardConditionHandoffSession({ userId, awardId, opportunityId, title, initiallyOpen = false, canWrite, calendar = null }: HandoffProps) {
  const router = useRouter(); const [manualOpen, setOpen] = useState<boolean|null>(null); const open=manualOpen??initiallyOpen; const [loaded, setHistory] = useState<History | null>(null);
  // Keep outcome drafts mounted while replacing the terms, without offering the old terms for review.
  const [rebasing, setRebasing] = useState(false);
  // A replacement gets its own editor. Keep the original mounted until its edits are resolved.
  const [editing, setEditing] = useState(new Map<string, Outcome>());
  const activeTargets = new Set(loaded?.occurrences.map(outcomeKey));
  const retired = [...editing.values()].filter(row => !activeTargets.has(outcomeKey(row)));
  const history = rebasing ? null : loaded;
  const [terms, setTerms] = useState<AwardTerms>(emptyTerms); const [review, setReview] = useState<Review | null>(null);
  // The terms this form opened with or last saved.
  const [openedTerms, setOpenedTerms] = useState(terms);
  // Refreshing history must not silently move the draft to a different revision.
  const [opened, setOpened] = useState<Revisions | null>(null);
  const needsComparison = history && opened && !matchesOpened(opened, revisions(history));
  const [openedPending, setOpenedPending] = useState<string | null>(null);
  const changed = !sameAnswer(terms, openedTerms);
  useLeaveWarning(changed);
  const [key, setKey] = useState(""); const [message, setMessage] = useState(""); const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<"checking"|"saving"|null>(null);
  // Counts the refused reviews. Above zero, each box says what it still needs.
  const [refused, setRefused] = useState(0); const form = useRef<HTMLFieldSetElement>(null);
  const [confirmed, setConfirmed] = useState(false); const storageKey = `award-handoff-pending:${userId}:${awardId}`;
  const [recoveryBlocked,setRecoveryBlocked] = useState(false);
  const reviewRef=useRef<Review|null>(null); const active=useRef(false); const initialized=useRef(false); const request=useRef<AbortController|null>(null);
  const retainReview=useCallback((next:Review|null)=>{reviewRef.current=next;setReview(next);},[]);
  useEffect(()=>{active.current=true;return()=>{active.current=false;request.current?.abort();};},[]);
  useEffect(() => {
    setKey(crypto.randomUUID());
    try {
      const pending=sessionStorage.getItem(storageKey);
      if(pending){
        const restored:Review=JSON.parse(pending); serializeHandoffApply(restored); awardTermsSchema.parse(restored.reviewed.terms);
        if((restored.reviewed.state as {awardId?:string}|undefined)?.awardId!==awardId || restored.reviewed.opportunityId!==opportunityId)throw new Error("Retained review belongs to another selection");
        retainReview(restored);setMessage("These reviewed terms may not have been saved. Save them again to be sure. They are never saved twice.");
      }
    } catch {setRecoveryBlocked(true);setMessage("Terms reviewed earlier in this tab cannot be read here. To enter new terms, open this page in a new tab.");}
  },[storageKey,awardId,opportunityId,retainReview]);
  const load=useCallback(async(intent:"initialize"|"refresh"|"rebase"="initialize")=>{
    request.current?.abort(); const controller=new AbortController();request.current=controller;
    setBusy(true);
    if(intent==="rebase"){initialized.current=false;setRebasing(true);}
    try {
      const response=await fetch(`/api/funding-awards/${awardId}/handoff?opportunityId=${opportunityId}`,{cache:"no-store",signal:controller.signal}); const data:History & {error?:string}=await response.json();
      if(!active.current || controller.signal.aborted || request.current!==controller)return;
      if(!response.ok)throw new Error(data.error);
      if(data.award.id!==awardId)throw new Error("Award history does not match this selection");
      if(!reviewRef.current){
        const start=intent==="rebase" || (intent==="initialize" && !initialized.current) ? editingTerms(data) : null;
        const level=(old:AwardTerms)=>({...(start ?? old),invoiceApplicability:coveredOnAward(start ?? old,data)});
        setTerms(level);setOpenedTerms(level);if(start){initialized.current=true;setOpenedPending(null);setOpened(revisions(data));}
      }
      setRebasing(false);
      setHistory(data);
      return data;
    } catch(error){if(active.current && !controller.signal.aborted && request.current===controller)setMessage(messageOf(error));}
    finally {if(active.current && request.current===controller)setBusy(false);}
  },[awardId,opportunityId]);
  useEffect(()=>{if(initiallyOpen)void load("initialize");},[initiallyOpen,load]);
  async function preview() {
    setMessage(""); const entry = readAwardTermsEntry(terms, history);
    if (!entry.ok) { setRefused((count) => count + 1); return; }
    setRefused(0); setBusy(true); setStep("checking"); try {
      const response = await fetch(`/api/funding-awards/${awardId}/handoff`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ operation: "preview", requestKey: key, opportunityId, terms: entry.terms }) });
      const data = await response.json(); if (!active.current) return; if (!response.ok) throw new Error(data.error);
      if (!matchesOpened(opened, data.reviewed?.state)) {
        const fresh = await load("refresh");
        if (fresh && matchesOpened(opened, revisions(fresh))) {
          setMessage("The saved terms could not be verified. Reopen the award and try again.");
        }
        return;
      }
      serializeHandoffApply(data);
      sessionStorage.setItem(storageKey, JSON.stringify(data)); retainReview(data); setConfirmed(false);
    } catch (error) { if(active.current)setMessage(messageOf(error)); } finally { if(active.current){setBusy(false);setStep(null);} }
  }
  async function apply() {
    if (!review || !confirmed || recoveryBlocked) return; setBusy(true); setStep("saving"); try {
      const response = await fetch(`/api/funding-awards/${awardId}/handoff`, { method: "POST", headers: { "Content-Type": "application/json" }, body: serializeHandoffApply(review) });
      const data = await response.json(); if (!active.current) return; if (!response.ok) throw new Error(`${data.error} Your reviewed terms are kept in this tab.`);
      sessionStorage.removeItem(storageKey); retainReview(null); setOpenedTerms(terms); setConfirmed(false); setKey(crypto.randomUUID()); setMessage(`Saved as revision ${data.receipt.sequence}.`); router.refresh(); await load("rebase");
    } catch (error) { if(active.current)setMessage(messageOf(error)); } finally { if(active.current){setBusy(false);setStep(null);} }
  }
  const set = <K extends keyof AwardTerms>(field: K, value: AwardTerms[K]) => setTerms((old) => ({ ...old, [field]: value }));
  const refusals = useMemo<EntryRefusals>(() => {
    const entry = refused ? readAwardTermsEntry(terms, history) : null;
    return entry && !entry.ok ? entry.refusals : {};
  }, [refused, terms, history]);
  const refusalCount = Object.keys(refusals).length;
  useEffect(() => { if (refused) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(); }, [refused]);
  const revisionName = (id: string | null) => { const found = history?.history.find((revision) => revision.id === id); return found ? `revision ${found.sequence}` : id ? "not found" : "none"; };
  const names = new Map<string, string>([
    ...(history?.history.map((r) => [r.id, `revision ${r.sequence}`] as const) ?? []),
    ...(history?.occurrences.map((o) => [o.id, o.requirement.requirement] as const) ?? []),
    ...(history?.obligations.map((o) => [o.id, o.title] as const) ?? []),
    ...(history?.invoices?.map((i) => [i.id, i.invoice_number] as const) ?? []),
  ]);
  const setAuthorization = (patch: Partial<AwardTerms["authorization"]>) => set("authorization", { ...terms.authorization, ...patch });
  const setIssuance = (patch: Partial<AwardTerms["issuanceDisposition"]>) => set("issuanceDisposition", { ...terms.issuanceDisposition, ...patch });
  const [picked, setTitles] = useState<Record<string, string>>({});
  const titles = { ...history?.titles, ...picked };
  for (const [id, title] of Object.entries(titles)) names.set(`pdf:${id}`, title);
  const documentOptions: [string, string][] = [["", "Not entered"]];
  for (const [index, source] of canWrite ? terms.sources.entries() : []) {
    if (source.id) documentOptions.push([source.id, titles[source.id] || (source.id === terms.noticeSourceId ? "Award notice" : supportingPdfName(terms, index))]);
  }
  // A reader gets the complete current version, rescission included, or is told it cannot be shown.
  const current = history ? currentRevision(history) : undefined;
  const latest = history?.history.at(-1);
  const pending = latest && latest.id === history?.award.latest_handoff_revision_id && latest.id !== current?.id
    && latest.terms?.effective === false && awardTermsSchema.safeParse(latest.terms).success ? latest : null;
  const saved = canWrite ? (history?.history.find(r => r.id === openedPending) ?? current ?? latest)?.terms : undefined;
  function switchVersion() {
    if (!history || !pending || changed || review || busy || recoveryBlocked) return;
    // A pending revision keeps its original choices. Review checks each one against the current work.
    const next = openedPending ? editingTerms(history) : pending.terms;
    const start = { ...next, invoiceApplicability: coveredOnAward(next, history) };
    setOpened(revisions(history));
    setOpenedPending(openedPending ? null : pending.id);
    setTerms(start);
    setOpenedTerms(start);
    setRefused(0);
    setConfirmed(false);
    setMessage("");
    setKey(crypto.randomUUID());
  }
  const invoicesGone = history && saved ? saved.invoiceApplicability.length - coveredOnAward(saved, history).length : 0;
  const currentTerms = current ? awardTermsSchema.safeParse(current.terms) : null;
  return <section className="module-section-surface space-y-4">
    <Button variant="outline" className="h-auto min-h-10 max-w-full whitespace-normal text-start [overflow-wrap:anywhere]" onClick={() => { setOpen(!open); if (!open) void load(); }}>{canWrite ? "Record award conditions" : "Award conditions"}: {title}</Button>
    {open ? <>
      <p className="text-sm">{history?.sourceLimits || (busy ? "Loading the award terms." : "The award terms are not loaded.")}</p>
      {history ? <p className="text-sm">Award notice {history.award.has_source_backed_issuance ? "on file" : "not on file"}. Terms in effect: {revisionName(history.award.current_handoff_revision_id)}. Latest saved: {revisionName(history.award.latest_handoff_revision_id)}.</p> : null}
      {history?.issuance?<p className="text-sm">This grant has {counted(Number(history.issuance.source_backed_award_count), "award")} with a notice on file.</p>:null}
    </> : null}
    {loaded && <div hidden={!open} className="space-y-2">
      {[...loaded.occurrences, ...retired].map((o: Outcome) => <OccurrenceOutcome key={outcomeKey(o)}
        retired={!activeTargets.has(outcomeKey(o))} retain={keep => setEditing(previous => {
          const next = new Map(previous);
          if (keep) next.set(outcomeKey(o), o);
          else next.delete(outcomeKey(o));
          return next;
        })}
        occurrence={o} projectId={loaded.award.project_id} userId={userId} rebasing={rebasing}
        canWrite={canWrite} refreshOutcome={packet => {
          // The PATCH receipt is usable immediately, even if the full award refresh fails.
          if (packet) setHistory(previous => previous && ({ ...previous, occurrences: previous.occurrences.map((row: Outcome) =>
            row.submittal_id === o.submittal_id && row.submittal_updated_at === o.submittal_updated_at
              ? { ...row, submittal_status: packet.status, submitted_at: packet.submitted_at,
              fulfillment_evidence: packet.notes, submittal_updated_at: packet.updated_at } : row) }));
          void load("refresh");
        }} />)}
    </div>}
    {open ? <>
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="min-w-0 space-y-3"><h2 className="font-semibold">Application and saved versions</h2>
          {history?.application?<details><summary>Application text now</summary><div className="space-y-3 text-sm break-words"><ApplicationText application={history.application}/></div></details>:null}
          <p className="text-sm">The application text may differ from what was submitted.</p>
          {history?.history.map((r) => <details key={r.id}><summary>Revision {r.sequence}, {formatWorkspaceRecordTime(r.created_at, calendar)}</summary><SavedVersion revision={r} names={names}/></details>)}
        </div>
        {canWrite ? <Refusals.Provider value={refusals}><fieldset ref={form} disabled={!!review || busy || !history || recoveryBlocked} className="min-w-0 space-y-3"><legend className="font-semibold">Award notice terms</legend>
          {pending && current && <div className="space-y-1">
            <Button type="button" variant="outline" disabled={changed} onClick={switchVersion}>
              {openedPending ? "Use terms in effect" : `Open pending revision ${pending.sequence}`}
            </Button>
            {openedPending && <p className="text-sm">Editing {revisionName(openedPending)}. Saving adds a new revision.</p>}
          </div>}
          <Field path="ceiling" label="Award ceiling" value={String(terms.ceiling)} change={(v) => set("ceiling", v)} />
          <Field path="match" label="Required match, or 0 if none" value={String(terms.match)} change={(v) => set("match", v)} />
          <Field path="currency.code" label="Currency code, such as USD" value={terms.currency.code} change={(v) => set("currency", { ...terms.currency, code: v })} />
          <Field path="currency.source" label="Where the notice gives the currency" value={terms.currency.source} change={(v) => set("currency", { ...terms.currency, source: v })} />
          {([['recipient','Recipient'],['funder','Funder'],['scope','Awarded scope'],['differences','Differences from the application'],['commitments','Commitments and conditions'],['applicability','Rules that apply to this award'],['submissionReceipt','Evidence the application was received'],['scheduleCoverage','Period the schedule covers'],['acceptanceEvidence','Evidence of acceptance or decline'],['effectiveEvidence','What puts these terms in effect']] as const).map(([field,label]) => <Field key={field} path={field} label={label} value={awardAnswer(terms[field])} multiline change={(v) => set(field,v)} />)}
          <Choice label="Recipient acceptance" value={terms.acceptance} options={Object.entries(ACCEPTANCE_LABELS)} change={(v) => set("acceptance", v as AwardTerms["acceptance"])} />
          <Choice label="Spending authorization" value={terms.authorization.state} options={Object.entries(AUTHORIZATION_STATES)} change={(v) => setAuthorization({ state: v as AwardTerms["authorization"]["state"] })} />
          <Field path="authorization.amount" label="Authorized amount, blank if unknown" value={String(terms.authorization.amount ?? "")} change={(v) => setAuthorization({ amount: v || null })} />
          <Field path="authorization.amountCurrencyCode" label="Currency of the authorized amount" value={terms.authorization.amountCurrencyCode ?? ""} change={(v) => setAuthorization({ amountCurrencyCode: v || null })} />
          {(['unknownReason','authority','scope','period','evidence'] as const).map((field) => <Field key={field} path={`authorization.${field}`} label={AUTHORIZATION_LABELS[field]} value={awardAnswer(terms.authorization[field])} change={(v) => setAuthorization({ [field]: v })} />)}
          <Choice label="Funder's decision" value={terms.issuanceDisposition.state} options={Object.entries(FUNDER_DECISIONS)} change={(v) => setIssuance({ state: v as AwardTerms["issuanceDisposition"]["state"] })} />
          <Field path="issuanceDisposition.evidence" label="Where the notice states the decision" value={terms.issuanceDisposition.evidence} change={(v) => setIssuance({ evidence: v })} />
          {terms.issuanceDisposition.state!=='issued'?<Choice path="issuanceDisposition.priorRevisionId" label="Version corrected or rescinded" value={terms.issuanceDisposition.priorRevisionId ?? ""} options={[["", "Not entered"], ...(history?.history.map((r) => [r.id, `Revision ${r.sequence}, ${formatWorkspaceRecordTime(r.created_at, calendar)}`] as const) ?? [])]} change={(v) => setIssuance({ priorRevisionId: v || null })} />:null}
          <NoticeSources terms={terms} titles={titles} remember={(id, title) => setTitles((previous) => ({ ...previous, [id]: title }))} change={(next) => {
            const kept = (id: string | null) => next.sources.some((source) => source.id === id) ? id : null;
            setTerms({ ...next, acceptanceSourceId: kept(next.acceptanceSourceId), authorization: { ...next.authorization, sourceId: kept(next.authorization.sourceId) } });
          }} workspaceId={history?.award.workspace_id??""} />
          <Choice path="acceptanceSourceId" label="Document showing the acceptance or decline" value={terms.acceptanceSourceId ?? ""} options={documentOptions} disabled={documentOptions.length === 1} change={(v) => set("acceptanceSourceId", v || null)} />
          <Choice path="authorization.sourceId" label="Document showing the spending authorization" value={terms.authorization.sourceId ?? ""} options={documentOptions} disabled={documentOptions.length === 1} change={(v) => setAuthorization({ sourceId: v || null })} />
          <OccurrenceEditor existing={history?.obligations.filter((o) => !o.handoff_origin_revision_id) ?? []} rows={terms.occurrences} change={(v) => set("occurrences",v)} />
          {history?.invoices.length ? <div className="space-y-2"><h3 className="font-semibold">Invoices on earlier terms</h3><p className="text-sm">Tick each invoice that these terms also cover, and say why. Only invoices in the same currency can be ticked.</p>{history.invoices.map((invoice)=><div key={invoice.id}><label><input type="checkbox" disabled={!terms.invoiceApplicability.some((i)=>i.invoiceId===invoice.id) && (!invoice.award_handoff_revision_id || invoice.currency_code!==terms.currency.code.trim().toUpperCase())} checked={terms.invoiceApplicability.some((i)=>i.invoiceId===invoice.id)} onChange={(e)=>set("invoiceApplicability",e.target.checked?[...terms.invoiceApplicability,{invoiceId:invoice.id,reason:''}]:terms.invoiceApplicability.filter((i)=>i.invoiceId!==invoice.id))}/>{invoice.invoice_number}, {inWords(invoice.status)}, {invoice.currency_code??'currency unknown'}, {invoice.award_handoff_revision_id ? revisionName(invoice.award_handoff_revision_id) : 'no terms recorded'}</label>{terms.invoiceApplicability.some((i)=>i.invoiceId===invoice.id)?<Field path={`invoiceApplicability.${terms.invoiceApplicability.findIndex((i)=>i.invoiceId===invoice.id)}.reason`} label="Why these terms cover this invoice" value={terms.invoiceApplicability.find((i)=>i.invoiceId===invoice.id)!.reason} change={(v)=>set("invoiceApplicability",terms.invoiceApplicability.map((i)=>i.invoiceId===invoice.id?{...i,reason:v}:i))}/>:null}</div>)}</div>:null}
          {invoicesGone ? <p className="text-sm">{counted(invoicesGone, "invoice")} on the saved terms {invoicesGone === 1 ? "is" : "are"} no longer on this award, so {invoicesGone === 1 ? "it is" : "they are"} left out here.</p> : null}
          <label className="flex gap-2 text-sm"><input type="checkbox" aria-invalid={refusals.effective ? true : undefined} checked={terms.effective} onChange={(e) => set("effective", e.target.checked)} />These terms are in effect. Leave this clear for an amendment that is still pending.</label>
        </fieldset></Refusals.Provider> : history ? <div className="min-w-0 space-y-3"><h2 className="font-semibold">Current terms</h2>{currentTerms?.success ? <InvoiceAwardTermsReview terms={currentTerms.data} names={names}/> : <p className="text-sm">{currentTerms ? "The current terms could not be read completely. The stored copy is under its revision." : "No current terms yet."}</p>}</div> : null}
      </div>
      {!canWrite ? null : review ? <div className="space-y-3"><h2 className="font-semibold">Check these terms</h2><InvoiceAwardTermsReview terms={review.reviewed.terms as AwardTerms} names={names}/>
        <details><summary>Application text saved with these terms</summary><div className="space-y-3 text-sm break-words"><ApplicationText application={(review.reviewed.state as { proposal?: unknown } | undefined)?.proposal}/></div></details>
        <ExactRecordButton record={review.reviewed} filename="award-terms-under-review.json"/>
        <label className="flex gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />I checked these amounts, approvals and dates against the award notice.</label>
        <Button disabled={busy || !confirmed} onClick={() => void apply()}>{step === "saving" ? "Saving..." : "Save these terms"}</Button>
        <Button variant="outline" disabled={busy} onClick={() => { sessionStorage.removeItem(storageKey); retainReview(null); setKey(crypto.randomUUID()); setConfirmed(false); void load("rebase"); }}>Discard and start from the saved terms</Button>
      </div> : <div className="space-y-2">
        {history && needsComparison && <div role="alert" className="space-y-2">
          <p>The saved terms changed. Compare your edits with the saved versions before reviewing.</p>
          <Button variant="outline" disabled={busy || recoveryBlocked} onClick={() => { setOpened(revisions(history)); setMessage(""); }}>I compared my edits</Button>
        </div>}
        <Button disabled={busy || !history || recoveryBlocked || !!needsComparison} onClick={() => void preview()}>{step === "checking" ? "Checking..." : "Review these terms"}</Button>
        {refusalCount ? <p role="alert" className="text-sm text-destructive">{counted(refusalCount, "box needs", "boxes need")} a change. {["sources", "occurrences", "invoiceApplicability", "effective"].map((list) => refusals[list]).filter(Boolean).join(" ")}</p> : null}</div>}
      <p role="status" className="text-sm whitespace-pre-wrap">{message}</p>
    </> : null}
  </section>;
}

/** The number a supporting PDF carries in its box and in the document lists. The notice is not counted. */
function supportingPdfName(terms: AwardTerms, index: number) {
  return `Supporting PDF ${terms.sources.slice(0, index + 1).filter((source) => source.id !== terms.noticeSourceId).length}`;
}

function NoticeSources({ terms, titles, change, workspaceId, remember }: { titles: Record<string, string>; remember: (id: string, title: string) => void; terms: AwardTerms; change: (t: AwardTerms) => void; workspaceId:string }) {
  const refusals = useContext(Refusals);
  const refusalOf = (index: number, label: string, own?: string) => { const found = own ?? refusals[`sources.${index}.id`]; return found === undefined ? undefined : found || `${label} is missing.`; };
  const noticeIndex = Math.max(0, terms.sources.findIndex((s) => s.id === terms.noticeSourceId));
  const notice = terms.sources.find((s) => s.id === terms.noticeSourceId) ?? { family: "kb_pdf" as const, id: "", version: "", sourceDate: "", citation: "" };
  function update(field: "id" | "version" | "sourceDate" | "citation", value: string) { const next = { ...notice, [field]: value }; change({ ...terms, noticeSourceId: next.id, sources: [next,...terms.sources.filter((s)=>s.id!==terms.noticeSourceId)] }); }
  return <div className="space-y-3"><h3 className="font-semibold">Award notice</h3><p className="text-sm">Your whole team can open the PDF you select.</p>
    <AwardNoticePicker workspaceId={workspaceId} value={notice.id} title={titles[notice.id]} refusal={refusalOf(noticeIndex, "Award notice PDF", refusals.noticeSourceId)} onChange={(id,title)=>{remember(id,title);const next={family:'kb_pdf' as const,id,version:'',sourceDate:'',citation:''};change({...terms,noticeSourceId:id,sources:[next,...terms.sources.filter((source)=>source.id!==terms.noticeSourceId)]});}} />
    {(['version','sourceDate','citation'] as const).map((field) => <Field key={field} path={`sources.${noticeIndex}.${field}`} label={`Notice ${SOURCE_LABELS[field]}`} value={notice[field]} change={(v) => update(field,v)} />)}
    {terms.sources.map((source,index)=>{const name=supportingPdfName(terms,index);return source.id===terms.noticeSourceId?null:<fieldset key={index} className="space-y-2"><legend>{name}</legend><AwardNoticePicker workspaceId={workspaceId} label={name} refusal={refusalOf(index, name)} value={source.id} title={titles[source.id]} onChange={(id,title)=>{remember(id,title);change({...terms,sources:terms.sources.map((entry)=>entry===source?{family:'kb_pdf',id,version:'',sourceDate:'',citation:''}:entry)});}}/>{(['version','sourceDate','citation'] as const).map((field)=><Field key={field} path={`sources.${index}.${field}`} label={`${name} ${SOURCE_LABELS[field]}`} value={source[field]} change={(v)=>change({...terms,sources:terms.sources.map((s)=>s===source?{...s,[field]:v}:s)})}/>)}</fieldset>;})}
    <Button type="button" variant="outline" onClick={()=>change({...terms,sources:[...terms.sources,{family:'kb_pdf',id:'',version:'',sourceDate:'',citation:''}]})}>Add supporting PDF</Button>
  </div>;
}
function OccurrenceEditor({ rows, change, existing }: { existing:History["obligations"]; rows: AwardOccurrence[]; change: (r: AwardOccurrence[]) => void }) {
  const refusals = useContext(Refusals); const add = useRef<HTMLButtonElement>(null);
  return <div className="space-y-3"><h3 className="font-semibold">Award requirements and deadlines</h3><p className="text-sm">Add one entry for each due date. Give entries for the same requirement the same requirement code, and keep both codes when the terms change.</p>
    {rows.map((row,index) => { const edit = (patch: Partial<AwardOccurrence>) => change(rows.map((r,i) => i === index ? { ...r,...patch } : r)); const applies = refusals[`occurrences.${index}.fulfillmentStillApplies`]; const at = (field: string) => `occurrences.${index}.${field}`; return <fieldset key={index} className="border-l-2 pl-3 space-y-2"><legend>Entry {index+1}</legend>
      {(['conditionKey','occurrenceKey','requirement','responsibleParty','citation','distinctSourceIdentity','reason'] as const).map((field) => <Field key={field} path={at(field)} label={({conditionKey:"Requirement code, such as report",occurrenceKey:"Date code, such as first",requirement:"Requirement",responsibleParty:"Responsible organization or role",citation:"Page or clause in the notice",distinctSourceIdentity:"What sets this entry apart in the notice",reason:"Reason for this entry"})[field]} value={row[field]} change={(v) => edit({ [field]: v })} />)}
      <Choice path={at("kind")} label="Kind" value={row.kind} options={Object.entries(KIND_LABELS)} change={(v) => edit({ kind: v as AwardOccurrence["kind"] })} />
      <Choice path={at("disposition")} label="What to do" value={row.disposition} options={Object.entries(dispositionLabels)} change={(v) => edit({ disposition: v as AwardOccurrence["disposition"] })} />
      {row.disposition==='adopt_legacy'?<Choice path={at("legacyObligationId")} label="Existing obligation" value={row.legacyObligationId ?? ""} options={[["", "Select an obligation"], ...existing.map((m) => [m.id, `${m.title}, ${inWords(m.status)}, completed ${m.actual_date ?? "date not recorded"}`] as const)]} change={(v) => edit({ legacyObligationId: v || null })} />:null}
      <Choice label="Due on" value={row.clock.kind} options={Object.entries(CLOCK_LABELS)} change={(v) => edit({ clock: v === 'date_only' ? { kind:'date_only', date:'' } : v === 'instant' ? { kind:'instant', value:'', sourceZone:'', calendarDate:'', calendarDateBasis:'' } : { kind:'unresolved_trigger', trigger:'' } })} />
      {row.clock.kind === 'date_only' ? <Field type="date" path={at("clock.date")} label="Due date" value={row.clock.date} change={(v) => edit({ clock:{ kind:'date_only',date:v } })} /> : row.clock.kind === 'unresolved_trigger' ? <Field path={at("clock.trigger")} label="What the date waits on" value={row.clock.trigger} change={(v) => edit({ clock:{ kind:'unresolved_trigger', trigger:v } })} /> : <>
        {(['value','sourceZone','calendarDate','calendarDateBasis'] as const).map((field) => <Field key={field} path={at(`clock.${field}`)} type={field === "calendarDate" ? "date" : undefined} label={INSTANT_LABELS[field]} value={row.clock.kind === 'instant' ? row.clock[field] : ''} change={(v) => { if (row.clock.kind === 'instant') edit({ clock:{ ...row.clock,[field]:v } }); }} />)}
      </>}
      <label className="flex gap-2 text-sm"><input type="checkbox" aria-invalid={applies ? true : undefined} checked={row.fulfillmentStillApplies} onChange={(e) => edit({ fulfillmentStillApplies:e.target.checked })} />Work already done still meets this requirement.</label>{applies === undefined ? null : <p className="text-sm text-destructive">{applies}</p>}
      {row.priorOccurrenceId ? null : <Button type="button" variant="outline" size="sm" onClick={() => { change(rows.filter((r) => r !== row)); add.current?.focus(); }}>Remove entry {index + 1}</Button>}
    </fieldset>; })}
    <Button ref={add} type="button" variant="outline" onClick={() => change([...rows,{ conditionKey:'', occurrenceKey:'', requirement:'', responsibleParty:'',citation:'',kind:'report',clock:{ kind:'unresolved_trigger',trigger:'' }, disposition:'new',legacyObligationId:null,priorOccurrenceId:null,reason:'New source requirement',distinctSourceIdentity:'',fulfillmentStillApplies:false }])}>Add an entry</Button>
  </div>;
}

type Outcome = History["occurrences"][number] & { submittal_updated_at?: string };
function outcomeKey(row: Outcome) {
  return row.submittal_id ? `submittal:${row.submittal_id}` : `milestone:${row.milestone_id ?? row.id}`;
}
function OccurrenceOutcome({ occurrence: o, projectId, userId, refreshOutcome, canWrite, rebasing, retired, retain }: {
  occurrence: Outcome;
  retired: boolean;
  retain: (keep: boolean) => void;
  rebasing: boolean;
  userId: string;
  projectId: string;
  refreshOutcome: (packet?: { status: string; submitted_at: string | null; notes: string | null; updated_at: string }) => void;
  canWrite: boolean;
}) {
  const current = {
    status: o.submittal_id ? o.submittal_status ?? "draft" : o.milestone_status ?? "not_started",
    note: o.fulfillment_evidence ?? "",
    ...(o.submittal_id ? { submittedAt: o.submitted_at } : { actualDate: o.actual_date }),
  };
  // A refresh updates an untouched row. Keep an edit paired with the exact version it started on.
  const [draft, setDraft] = useState<{ original: typeof current; fields: typeof current; seen?: string } | null>(null);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const fields = draft?.fields ?? current;
  const changes = changedFields(draft?.original ?? current, fields);
  const dirty = Object.keys(changes).length > 0;
  const stale = draft && o.submittal_id && draft.seen !== o.submittal_updated_at;
  useLeaveWarning(dirty);
  function edit(update: Partial<typeof current>) {
    const original = draft?.original ?? current;
    const next = { ...fields, ...update };
    setMessage("");
    const changed = Object.keys(changedFields(original, next)).length > 0;
    if (changed !== dirty) retain(changed);
    setDraft(changed
      ? { original, fields: next, seen: draft ? draft.seen : o.submittal_updated_at } : null);
  }
  function discard() {
    retain(false);
    setDraft(null);
    setMessage("");
  }
  const target = o.submittal_id ?? o.milestone_id;
  if (!target || (rebasing && !draft)) return null;
  const date = ("submittedAt" in fields ? fields.submittedAt : fields.actualDate) ?? "";
  if (retired) return <section className="min-w-0 space-y-2 text-sm [overflow-wrap:anywhere]">
    <p role="alert">“{o.requirement.requirement}” is no longer part of the award. Copy your edits before leaving this page.</p>
    <Textarea readOnly aria-label="Unsaved work" value={`Status: ${fields.status}\n${o.submittal_id ? "Submitted" : "Completed"}: ${date}\nEvidence: ${fields.note}`}/>
    <Button type="button" variant="outline" disabled={saving} onClick={discard}>Discard my edits</Button>
  </section>;
  const summary = `Work done: ${o.requirement.requirement} (${inWords(fields.status)})`;
  if (!canWrite) return <p className="text-sm">{[summary,date,fields.note].filter(Boolean).join(". ")}</p>;
  async function save() {
    if (!dirty || !draft) { setMessage("No changes to save."); return; }
    if (saving || stale || rebasing) return;
    if (o.submittal_id && !draft.seen) { setMessage("Reload this submittal before saving the change."); return; }
    const { status, note, ...dates } = changes;
    setSaving(true);
    try {
      const response = await fetch(`/api/projects/${projectId}/records/${target}`, {
        method: "PATCH", headers: { "Content-Type": "application/json", ...expectedUserHeader(userId) },
        body: JSON.stringify({
          recordType: o.submittal_id ? "submittal" : "milestone",
          status, note, ...dates, ...(o.submittal_id ? { seen: draft.seen } : {}),
        }),
      });
      const result = await response.json();
      if (!response.ok) {
        if (response.status === 409 && o.submittal_id && result.code !== SIGNED_IN_AS_ANOTHER.code) refreshOutcome();
        throw new Error(result.error);
      }
      retain(false);
      setDraft(o.submittal_id ? null : { original: fields, fields });
      setMessage("Saved.");
      refreshOutcome(o.submittal_id ? result.record : undefined);
    } catch (e) { setMessage(messageOf(e)); }
    finally { setSaving(false); }
  }
  return <details><summary>{summary}</summary>
    <fieldset disabled={saving || rebasing} className="min-w-0 space-y-2">
      <Choice label="Status" value={fields.status} options={(o.submittal_id ? ["draft","internal_review","submitted","accepted","revise_and_resubmit"] : ["not_started","scheduled","in_progress","blocked","complete"]).map(s => [s,inWords(s)] as const)} change={status => edit({status})}/>
      <Field label={o.submittal_id ? "Date and time submitted, with UTC offset" : "Date completed"} type={o.submittal_id ? undefined : "date"} value={date}
        change={value => edit(o.submittal_id ? {submittedAt:value || null} : {actualDate:value || null})}/>
      <Field label="Evidence" value={fields.note} change={note => edit({note})} multiline/>
      {stale && <div role="alert">
        <p>This submittal changed. Your edits are still here.</p>
        <Button variant="outline" onClick={discard}>Discard my edits</Button>
      </div>}
      <Button disabled={!!stale} onClick={() => void save()}>{saving ? "Saving…" : "Save work done"}</Button>
      <p role="status">{message}</p>
    </fieldset>
  </details>;
}

/** One saved version as text. The stored record is a download, for anyone who needs it exactly. */
function SavedVersion({ revision, names }: { revision: Revision; names: ReadonlyMap<string, string> }) {
  const terms = awardTermsSchema.safeParse(revision.terms);
  return <div className="mt-2 space-y-3 text-sm break-words">
    {terms.success ? <InvoiceAwardTermsReview terms={terms.data} names={names} /> : <p>These terms could not be read completely. Download the exact copy to see what was stored.</p>}
    <h4 className="font-semibold">Application text saved with this version</h4>
    <ApplicationText application={revision.proposal} />
    <ExactRecordButton record={{ proposal: revision.proposal, terms: revision.terms, receipt: revision.receipt }} filename={`award-terms-revision-${revision.sequence}.json`} />
  </div>;
}
