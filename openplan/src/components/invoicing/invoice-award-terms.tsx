import { awardTermsSchema, dispositionLabels, type AwardTerms } from "@/lib/grants/award-handoff";
import { formatWorkDeadlineDate } from "@/lib/work/deadlines";
import { z } from "zod";
import { formatMoney } from "@/lib/money/format";

/** Only the default wording changes on screen. The exact saved answer stays in the terms. */
export function awardAnswer(value: string) {
  return value === "Not recorded; unresolved" ? "Not recorded" : value;
}

export type InvoiceAwardTerms = {
  award: {
    id: string;
    workspace_id: string;
    project_id: string | null;
    current_handoff_revision_id: string | null;
    latest_handoff_revision_id: string | null;
    currency_code: string | null;
  };
  history: Array<{ id: string; terms: unknown }>;
  names: ReadonlyMap<string, string>;
  effectiveTerms: AwardTerms | null;
};

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Bind complete retained terms to the selected award before offering a review. */
export function readInvoiceAwardTerms(value: unknown, workspaceId: string, selection: {
  fundingAwardId: string;
  projectId: string | null;
  awardProjectId: string | null;
  managed?: boolean;
}): InvoiceAwardTerms {
  if (!record(value) || !record(value.award) || !Array.isArray(value.history)) throw new Error("Award terms response is unavailable.");
  const award = value.award;
  if (award.id !== selection.fundingAwardId || award.workspace_id !== workspaceId ||
    !(award.project_id === null || (typeof award.project_id === "string" && award.project_id.length > 0)) ||
    award.project_id !== selection.awardProjectId ||
    (selection.projectId && award.project_id !== null && award.project_id !== selection.projectId)) {
    throw new Error("Award terms do not match the selected workspace and project.");
  }
  for (const key of ["current_handoff_revision_id", "latest_handoff_revision_id", "currency_code"]) {
    if (!(award[key] === null || (typeof award[key] === "string" && award[key].trim().length > 0))) throw new Error("Award terms identity is incomplete.");
  }
  if (award.currency_code !== null && !/^[A-Z]{3}$/.test(String(award.currency_code))) throw new Error("Award currency is unavailable.");
  const history: InvoiceAwardTerms["history"] = [];
  const names = new Map<string, string>();
  if (record(value.titles)) for (const [id, title] of Object.entries(value.titles)) {
    if (typeof title === "string" && title.trim()) names.set(`pdf:${id}`, title);
  }
  for (const rows of [value.legacyObligations, value.invoices, value.occurrences]) {
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      if (!record(row) || typeof row.id !== "string") continue;
      const name = row.invoice_number ?? row.title ?? (record(row.requirement) && row.requirement.requirement);
      if (typeof name === "string" && name.trim()) names.set(row.id, name);
    }
  }
  for (const row of value.history) {
    if (!record(row) || typeof row.id !== "string" || !row.id.trim() || !("terms" in row)) throw new Error("Award history is incomplete.");
    if (history.some((revision) => revision.id === row.id)) throw new Error("Award history contains ambiguous versions. Reload before reviewing.");
    history.push({ id: row.id, terms: row.terms });
    names.set(row.id, revisionLabel(row.sequence));
  }
  if (award.latest_handoff_revision_id !== null && !history.some((row) => row.id === award.latest_handoff_revision_id)) throw new Error("Latest retained terms are unavailable.");
  if (award.latest_handoff_revision_id === null && (award.current_handoff_revision_id !== null || history.length > 0)) throw new Error("Award terms pointers are inconsistent.");
  if (award.latest_handoff_revision_id === null && (selection.managed === true || value.award.has_source_backed_issuance === true)) throw new Error("Retained conditions for this managed award are unavailable. Reload before saving.");
  let effectiveTerms: AwardTerms | null = null;
  if (award.current_handoff_revision_id !== null) {
    const current = history.find((row) => row.id === award.current_handoff_revision_id);
    const parsed = awardTermsSchema.safeParse(current?.terms);
    if (!parsed.success || !parsed.data.effective || parsed.data.currency.code !== award.currency_code) throw new Error("Current award version or currency is unavailable.");
    effectiveTerms = parsed.data;
  }
  return { award: award as InvoiceAwardTerms["award"], history, names, effectiveTerms };
}

export function revisionLabel(sequence: unknown) {
  return typeof sequence === "number" && Number.isSafeInteger(sequence) && sequence > 0
    ? `revision ${sequence}` : "revision number unavailable";
}

/**
 * One version of the terms as text. `names` gives a saved version, requirement,
 * obligation or invoice its own name, where the page has it, in place of its id.
 */
export function InvoiceAwardTermsReview({ terms: t, names }: { terms: AwardTerms; names?: ReadonlyMap<string, string> }) {
  const nameOf = (id: string) => names?.get(id) ?? "name unavailable";
  const pdfTitle = (id: string) => names?.get(`pdf:${id}`);
  const documentOf = (id: string) => {
    const source = t.sources.find((item) => item.id === id);
    if (!source) return "document unavailable";
    const title = source.family === "kb_pdf" && pdfTitle(id);
    return `${title ? title + ", " : ""}${source.version}, ${source.citation}`;
  };
  const money = (amount: string | number, currency: string | null) => formatMoney(amount, { precision: "cents", currency });
  return (
    <div className="space-y-3 text-sm break-words [overflow-wrap:anywhere]">
      <p>Recorded award ceiling: {money(t.ceiling, t.currency.code)}. Required match: {money(t.match, t.currency.code)}.</p>
      <p>Currency: {t.currency.code}. Basis: {t.currency.source}</p>
      <p>Recipient: {t.recipient}. Funder: {t.funder}.</p>
      <p>Scope: {t.scope}</p>
      <p>Differences from the application: {t.differences}</p>
      <p>Commitments: {t.commitments}</p>
      <p>Award applicability: {awardAnswer(t.applicability)}</p>
      <p>Submission and receipt evidence: {awardAnswer(t.submissionReceipt)}</p>
      <p>Issuance decision: {t.issuanceDisposition.state === "issued" ? "Award issued" : t.issuanceDisposition.state === "rescinded" ? "Award rescinded" : "Award corrected"}. {t.issuanceDisposition.evidence}</p>
      {t.issuanceDisposition.priorRevisionId ? <p>Prior issuance version: {nameOf(t.issuanceDisposition.priorRevisionId)}.</p> : null}
      <p>Recipient acceptance: {t.acceptance === "not_recorded" ? "not recorded" : t.acceptance}. Evidence: {awardAnswer(t.acceptanceEvidence)}</p>
      {t.acceptanceSourceId ? <p>Acceptance document: {documentOf(t.acceptanceSourceId)}.</p> : null}
      <p>Spending authorization: {t.authorization.state === "not_recorded" ? "not recorded" : t.authorization.state === "not_authorized" ? "not authorized" : "authorized"}.</p>
      <p>{t.authorization.amount === null ? "Authorization amount not recorded." : `Authorized amount: ${money(t.authorization.amount, t.authorization.amountCurrencyCode)}.`}</p>
      <p>Authorization amount basis and limits: {t.authorization.unknownReason}</p>
      <p>Authorizing body or official: {awardAnswer(t.authorization.authority)}. Authorized scope: {awardAnswer(t.authorization.scope)}. Authorization period: {awardAnswer(t.authorization.period)}.</p>
      <p>Authorization evidence: {awardAnswer(t.authorization.evidence)}</p>
      {t.authorization.sourceId ? <p>Authorization document: {documentOf(t.authorization.sourceId)}.</p> : null}
      <p>{t.effective ? "In effect." : "Not in effect yet. A pending amendment."} {t.effectiveEvidence}</p>
      <p>Schedule coverage and limits: {t.scheduleCoverage}</p>
      <p>Award notice: {documentOf(t.noticeSourceId)}.</p>
      <h4 className="font-semibold">Source documents</h4>
      <ul className="list-disc space-y-2 pl-5">
        {t.sources.map((source) => <li key={`${source.family}/${source.id}`}>
          {source.family === "kb_pdf" ? pdfTitle(source.id) || "Uploaded PDF" : "Application PDF"}. Version: {source.version}. Source date: {z.iso.date().safeParse(source.sourceDate).success ? formatWorkDeadlineDate(source.sourceDate) : source.sourceDate}. Citation: {source.citation}.
        </li>)}
      </ul>
      <h4 className="font-semibold">Scheduled requirements and recorded choices</h4>
      <p>A scheduled requirement does not establish actual completion or reimbursement eligibility.</p>
      {t.occurrences.length === 0 ? <p>No scheduled requirements are recorded in this version.</p> : <ul className="list-disc space-y-3 pl-5">
        {t.occurrences.map((o) => <li key={`${o.conditionKey}/${o.occurrenceKey}`}>
          <p>{o.kind === "report" ? "Report" : o.kind === "obligation" ? "Obligation" : "Expenditure"}: {o.requirement}</p>
          <p>Responsible party: {o.responsibleParty}. Citation: {o.citation}.</p>
          <p>{o.clock.kind === "date_only" ? `Due ${formatWorkDeadlineDate(o.clock.date)}.` : o.clock.kind === "instant" ? `Scheduled time: ${o.clock.value}. Source time zone: ${o.clock.sourceZone}. Due ${formatWorkDeadlineDate(o.clock.calendarDate)}. Calendar date basis: ${o.clock.calendarDateBasis}.` : `Date awaits a trigger: ${o.clock.trigger}`}</p>
          <p>Recorded choice: {dispositionLabels[o.disposition]}. Reason: {o.reason}</p>
          <p>{o.fulfillmentStillApplies ? "Prior fulfillment still applies." : "Prior fulfillment does not carry forward."}</p>
          <p>Requirement code: {o.conditionKey}. Date code: {o.occurrenceKey}. Set apart in the notice by: {o.distinctSourceIdentity}.</p>
          {o.priorOccurrenceId ? <p>Earlier requirement: {nameOf(o.priorOccurrenceId)}.</p> : null}
          {o.legacyObligationId ? <p>Existing obligation: {nameOf(o.legacyObligationId)}.</p> : null}
        </li>)}
      </ul>}
      <h4 className="font-semibold">Application to existing invoices</h4>
      {t.invoiceApplicability.length === 0 ? <p>No existing invoices are named for this version.</p> : <ul className="list-disc space-y-2 pl-5">
        {t.invoiceApplicability.map((invoice, index) => <li key={`${invoice.invoiceId}/${index}`}>Invoice: {nameOf(invoice.invoiceId)}. Reason: {invoice.reason}</li>)}
      </ul>}
    </div>
  );
}
