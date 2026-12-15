import { createHash } from "node:crypto";
import type { ReimbursementWorksheetData } from "@/lib/invoicing/reimbursement-worksheet";
import { esc } from "@/lib/invoicing/html-escape";
import { formatMoney } from "@/lib/money/format";
import { moneyCents, subtractMoney, type ExactMoneyAmount } from "@/lib/money/optional-amount";
import { storageMoney } from "@/lib/grants/award-handoff";

type RecordValue = Record<string, unknown>;
const UUID = /[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/gi;
const STATUS: Record<string, string> = {
  draft: "Draft", internal_review: "Internal review", submitted: "Submitted",
  approved_for_payment: "Approved for payment", paid: "Paid", rejected: "Rejected",
};

function record(value: unknown): RecordValue {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : {};
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

// Namespace the digest so identical source IDs in different record families stay distinct.
function reference(kind: "Award" | "Terms" | "Invoice" | "Record", value: unknown): string {
  const id = text(value);
  if (!id) return `${kind} reference not recorded`;
  const canonical = /^[a-f0-9-]{36}$/i.test(id) ? id.toLowerCase() : id;
  const digest = createHash("sha256").update(`openplan:reimbursement-worksheet:${kind.toLowerCase()}:v1\0${canonical}`).digest("hex").slice(0, 20).toUpperCase();
  return `${kind} reference ${digest}`;
}

// Free text can quote identifiers too. Keep those identifiers private even inside notes.
function safeText(value: unknown, fallback = "Not recorded"): string {
  return esc((text(value) ?? fallback).replace(UUID, (id) => reference("Record", id)));
}

function sameIdentity(left: unknown, right: unknown): boolean {
  const a = text(left), b = text(right);
  if (!a || !b) return false;
  // Compare the complete identity. Shortened references are for printing only.
  return a === b || (/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(a) && a.toLowerCase() === b.toLowerCase());
}

// Match the managed storage contract's supported two-decimal currency precision.
function currency(value: unknown): string | null {
  if (typeof value !== "string" || !/^[A-Z]{3}$/.test(value)) return null;
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency: value }).resolvedOptions().maximumFractionDigits === 2 ? value : null;
  } catch { return null; }
}

function amount(value: unknown, kind?: "award" | "invoice"): value is ExactMoneyAmount {
  if ((typeof value !== "string" && typeof value !== "number") || !/^\d+(?:\.\d{1,2})?$/.test(String(value))) return false;
  try {
    if (kind) storageMoney(value, kind);
    return moneyCents(value) >= BigInt(0);
  } catch { return false; }
}

function money(value: unknown, code: string | null, assessed: boolean, kind?: "award" | "invoice"): string {
  return assessed && code && amount(value, kind)
    ? esc(formatMoney(value, { precision: "cents", currency: code, currencyDisplay: "code" }))
    : "Unassessed";
}

function day(value: unknown): string | null {
  const candidate = text(value);
  if (!candidate || candidate.startsWith("0000-") || !/^\d{4}-\d{2}-\d{2}$/.test(candidate)) return null;
  const parsed = new Date(`${candidate}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === candidate ? candidate : null;
}

function date(value: unknown): string {
  const valid = day(value);
  return valid ? `<time datetime="${valid}">${valid}</time>` : text(value) ? "Unassessed: invalid recorded date" : "Not recorded";
}

function row(label: string, value: string, note?: string): string {
  return `<tr><th scope="row">${esc(label)}${note ? `<span class="row-note">${safeText(note)}</span>` : ""}</th><td>${value}</td></tr>`;
}

function evidence(value: unknown): string[] {
  if (!Array.isArray(value) || value.some((reason) => !text(reason))) return ["Evidence reasons are unavailable or malformed."];
  return [...value] as string[];
}

function notes(items: string[]): string {
  return items.length ? `<ul class="managed-evidence">${items.map((item) => `<li>${safeText(item)}</li>`).join("")}</ul>` : "";
}

function invoiceSection(value: unknown, version: RecordValue, awardCurrency: string | null, period: ReimbursementWorksheetData["period"]): string {
  const invoice = record(value);
  const code = currency(invoice.currency_code);
  const original = text(invoice.award_handoff_revision_id);
  const current = text(version.revisionId);
  const awardMatches = sameIdentity(invoice.funding_award_id, version.awardId);
  const originalIsCurrent = sameIdentity(original, current);
  const reconciled = sameIdentity(invoice.handoff_applicable_revision_id, current);
  const remarks: string[] = [];
  const bound = Boolean(original && code);
  if (!bound) remarks.push("Amounts unassessed: original terms version or a supported amount currency is missing.");
  if (!awardMatches) remarks.push("The invoice's award identity does not match the current award evidence. Current applicability is unassessed.");
  if (code && code !== awardCurrency) remarks.push("The invoice amount currency differs from, or cannot be compared with, the award currency. No exchange is inferred.");
  const applicable = bound && code === awardCurrency && awardMatches && current && (originalIsCurrent || reconciled);
  const applicability = applicable
    ? originalIsCurrent ? "Recorded against current terms." : "Applicable to current terms by explicit retained reconciliation."
    : "Current applicability is unassessed. Review the retained award terms and reconciliation.";
  const status = text(invoice.status);
  const knownStatus = Boolean(status && Object.hasOwn(STATUS, status));
  if (!knownStatus) remarks.push("The recorded status is missing or unrecognized. Claim and payment classification is unassessed.");
  const validMoney = [invoice.amount, invoice.retention_amount, invoice.net_amount].every((value) => amount(value, "invoice"));
  if (!validMoney) remarks.push("One or more invoice amounts are unavailable or invalid. Missing amounts are not zero.");
  else if (moneyCents(invoice.amount as ExactMoneyAmount) - moneyCents(invoice.retention_amount as ExactMoneyAmount) !== moneyCents(invoice.net_amount as ExactMoneyAmount)) {
    remarks.push("Recorded gross, retention and net amounts disagree. Reconcile the source record before using these figures.");
  }
  if (status === "paid" && !day(invoice.paid_date)) remarks.push("Marked paid, but a valid payment date is not recorded. No payment date is inferred.");
  const start = text(period?.start), end = text(period?.end);
  const invoiceDay = day(invoice.invoice_date);
  const rangeValid = (!start || day(start)) && (!end || day(end)) && !(start && end && start > end);
  const scope = !start && !end ? "Award to date, no invoice-date range selected."
    : !rangeValid ? "Selected invoice-date range is invalid. Range membership is unassessed."
    : !invoiceDay ? "Selected invoice-date range membership is unassessed because the invoice date is missing or invalid."
    : (start && invoiceDay < start) || (end && invoiceDay > end) ? "Outside selected invoice-date range. Retained in award-to-date detail."
    : "Inside selected invoice-date range. Retained in award-to-date detail.";
  const heading = `Invoice ${safeText(invoice.invoice_number, "number not recorded")}<br><span class="managed-identity">${esc(reference("Invoice", invoice.id))}</span>`;
  return `<section class="managed-invoice"><table class="figures"><thead><tr><th colspan="2"><h3>${heading}</h3></th></tr></thead><tbody>${[
    row("Recorded status", knownStatus && status ? esc(STATUS[status]) : status ? "Unrecognized recorded status" : "Not recorded"),
    row("Amount currency", safeText(invoice.currency_code, "Not recorded"), code ? undefined : "Supported two-decimal currency is not established."),
    row("Gross amount", money(invoice.amount, code, bound, "invoice")),
    row("Retention amount", money(invoice.retention_amount, code, bound, "invoice"), status === "paid" ? "Recorded withheld retention on this paid invoice." : "Recorded retention. Withholding is not established by this invoice's status."),
    row("Net amount", money(invoice.net_amount, code, bound, "invoice")),
    row("Invoice date", date(invoice.invoice_date)), row("Due date", date(invoice.due_date)), row("Payment date", date(invoice.paid_date)),
    row("Invoice-date range", esc(scope)),
    row("Original terms", esc(reference("Terms", original))),
    row("Current award terms", esc(reference("Terms", current))),
    row("Retained reconciliation to terms", esc(reference("Terms", invoice.handoff_applicable_revision_id))),
    row("Applicability to current terms", esc(applicability)),
    row("Invoice award", esc(reference("Award", invoice.funding_award_id))),
    ...(text(invoice.rejection_reason) ? [row("Recorded rejection reason", safeText(invoice.rejection_reason))] : []),
    ...(text(invoice.resubmits_invoice_id) ? [row("Replaces rejected invoice", esc(reference("Invoice", invoice.resubmits_invoice_id)))] : []),
  ].join("")}</tbody></table>${notes(remarks)}</section>`;
}

/** Render retained managed-ledger facts without changing their arithmetic or claim tier. */
export function renderManagedWorksheetLedger(data: ReimbursementWorksheetData): string {
  const managed = record(data.ledger.managed);
  const funding = record(managed.funding), invoices = record(managed.invoices);
  const versions = Array.isArray(funding.versions) ? funding.versions.map(record) : [];
  const version = versions.length === 1 ? versions[0] : {};
  const invoiceRows: unknown[] = Array.isArray(invoices.rows) ? invoices.rows : [];
  const fundingCode = currency(funding.currency), invoiceCode = currency(invoices.currency);
  const fundingReasons = evidence(funding.reasons), invoiceReasons = evidence(invoices.reasons);
  if (!fundingCode) fundingReasons.push("Award amount currency is missing or has unsupported precision.");
  if (!text(version.awardId) || !text(version.revisionId)) fundingReasons.push("One current award and terms identity is not established.");
  if (!amount(funding.ceiling, "award") || !amount(funding.match, "award")) fundingReasons.push("The recorded award ceiling or required match is unavailable or invalid.");
  if (!invoiceCode || invoiceCode !== fundingCode) invoiceReasons.push("Invoice totals and the award do not establish one compatible currency. No exchange is inferred.");
  if (!Array.isArray(invoices.rows)) invoiceReasons.push("Invoice records are unavailable. An unavailable register is not an empty register.");
  if (invoiceRows.some((value) => { const status = text(record(value).status); return !status || !Object.hasOwn(STATUS, status); })) invoiceReasons.push("An invoice status is missing or unrecognized. Aggregate classification is unassessed.");
  if ([invoices.grossClaimed, invoices.paid, invoices.outstanding, invoices.draft, invoices.rejected, invoices.retentionHeld, invoices.retentionPending].some((value) => !amount(value))) invoiceReasons.push("One or more award-to-date invoice totals are unavailable or invalid.");
  if (invoiceRows.some((value) => {
    const invoice = record(value);
    if (!text(invoice.award_handoff_revision_id) || !sameIdentity(invoice.funding_award_id, version.awardId) ||
      currency(invoice.currency_code) !== invoiceCode || !invoiceCode ||
      !(sameIdentity(invoice.award_handoff_revision_id, version.revisionId) || sameIdentity(invoice.handoff_applicable_revision_id, version.revisionId))) return true;
    if (![invoice.amount, invoice.retention_amount, invoice.net_amount].every((value) => amount(value, "invoice"))) return true;
    return moneyCents(invoice.amount as ExactMoneyAmount) - moneyCents(invoice.retention_amount as ExactMoneyAmount) !== moneyCents(invoice.net_amount as ExactMoneyAmount);
  })) invoiceReasons.push("Invoice currency, terms applicability or recorded money requires reconciliation. Combined totals are unassessed.");
  const fundingExact = funding.state === "exact" && fundingReasons.length === 0;
  const invoicesExact = invoices.state === "exact" && invoiceReasons.length === 0;
  if (funding.state !== "exact" && fundingReasons.length === 0) fundingReasons.push("Recorded award funding remains unassessed.");
  if (invoices.state !== "exact" && invoiceReasons.length === 0) invoiceReasons.push("Invoice totals remain unassessed.");
  const difference = fundingExact && invoicesExact && amount(funding.ceiling, "award") && amount(invoices.grossClaimed)
    ? esc(formatMoney(subtractMoney(funding.ceiling, invoices.grossClaimed), { precision: "cents", currency: fundingCode, currencyDisplay: "code" })) : "Unassessed";
  const closure = data.award.closure;
  const closureBasis = text(closure?.basis);
  const closureText = !closure ? "No close-out record supplied. This does not establish spending authority or eligibility."
    : closureBasis === "recorded_on_import" ? "Recorded as closed on import. This record does not establish paid coverage or a documented balance release."
    : closureBasis === "earned_coverage" ? "Closed on recorded paid coverage. This closure does not establish a separate balance release."
    : closureBasis === "reconciled_with_balance" ? "Closed with a documented balance release. The recorded release is separate from the current ceiling-minus-claims difference."
    : "Closed award. The close-out basis and any documented balance release are unassessed.";
  const start = text(data.period?.start), end = text(data.period?.end);
  return `<section class="managed-ledger"><h2>Version-bound award ledger, award to date</h2>
    <p>All award-position totals and invoice details cover the award to date. ${start || end ? `Selected invoice-date range: ${safeText(start, "open start")} to ${safeText(end, "open end")}. Each invoice states its range membership. Invoices outside that range remain visible.` : "No invoice-date range is selected."}</p>
    <p>Amounts compare recorded ceilings, claims and payments. They do not establish spending authorization, approval or eligibility. Authorization amount, scope, period and evidence require separate review.</p>
    <h3>Current award and terms</h3>${versions.length ? `<ul class="managed-identity">${versions.map((item) => `<li>${esc(reference("Award", item.awardId))}; ${esc(reference("Terms", item.revisionId))}</li>`).join("")}</ul>` : "<p>Current award and terms references are unassessed.</p>"}
    <p>References are stable shortened identifiers for this worksheet. They are not invoice numbers or an order of revisions.</p>
    <table class="figures"><caption>Award position, award to date</caption><tbody>${[
      row("Recorded award ceiling", money(funding.ceiling, fundingCode, fundingExact, "award")),
      row("Recorded required match", money(funding.match, fundingCode, fundingExact, "award")),
      row("Claimed gross", money(invoices.grossClaimed, invoiceCode, invoicesExact)),
      row("Paid net", money(invoices.paid, invoiceCode, invoicesExact)),
      row("Outstanding net", money(invoices.outstanding, invoiceCode, invoicesExact)),
      row("Retention withheld on paid invoices", money(invoices.retentionHeld, invoiceCode, invoicesExact)),
      row("Proposed retention on unpaid claims", money(invoices.retentionPending, invoiceCode, invoicesExact)),
      row("Draft net, not claimed", money(invoices.draft, invoiceCode, invoicesExact)),
      row("Rejected gross", money(invoices.rejected, invoiceCode, invoicesExact)),
      row("Award ceiling minus gross claims", difference, closure ? "Closed award. This difference is not available for new claims." : "Check the award terms for spending authority. This difference does not establish eligibility."),
      row("Obligated, authorized or allocated on", date(data.award.obligatedOn), "The recorded date alone does not establish cost eligibility."),
    ].join("")}</tbody><tbody class="closeout">${[
      row("Award close-out", esc(closureText)),
      ...(closure ? [row("Close-out date", date(closure.closedOn)), row("Close-out note", safeText(closure.note)),
        row("Documented release at close-out", closureBasis === "reconciled_with_balance" ? money(closure.releasedAmount, fundingCode, Boolean(fundingCode)) : "Unassessed: no documented release established by this close-out basis.")] : []),
    ].join("")}</tbody></table>${notes([...fundingReasons, ...invoiceReasons])}
    <p class="note">Only records marked paid count as payments. Approval alone does not confirm payment. Drafts and rejected records are outside claimed totals. Retention on unpaid claims is proposed. Later retention payments and release dates are not established here.</p>
    <h3>Invoice records, award to date</h3>${invoiceRows.length ? invoiceRows.map((invoice) => invoiceSection(invoice, version, fundingCode, data.period)).join("") : `<p>${Array.isArray(invoices.rows) ? "No invoice records in the supplied register." : "Invoice register unavailable."}</p>`}
    </section>`;
}
