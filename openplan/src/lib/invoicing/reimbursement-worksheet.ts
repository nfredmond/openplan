import { decimalUnitsAtScale, moneyCents, moneyFromCents, parseExactDecimal, type ExactMoneyAmount } from "@/lib/money/optional-amount";
/**
 * THE REIMBURSEMENT WORKSHEET — the printable packet an agency takes into a
 * reimbursement claim against its funder.
 *
 * WHAT THIS IS NOT, said first because the whole design turns on it:
 *
 *   1. It is not OpenPlan billing anyone. The money direction here is an agency
 *      claiming reimbursement FROM its funder. Nothing here prices, charges, or
 *      gates anything.
 *   2. **It is not a funder's form.** It carries no form id, no exhibit number,
 *      no revision date, and it never calls itself official or certified. Every
 *      page says so — see `WORKSHEET_PREPARED_NOTE`, which is asserted by
 *      `src/test/a-reimbursement-worksheet-is-not-a-funders-form.test.ts`. A
 *      document that LOOKS like the exhibit a funder requires, and is not, is
 *      worse than no document: a planner would submit it.
 *
 * THE SEAM THAT MAKES THE MONEY TRUSTWORTHY. This builder is handed an
 * `AwardDrawdownLedger` and `LedgerInvoiceLine` objects — never raw invoice
 * rows. It therefore CANNOT compute what the award has claimed, been paid, or
 * has left; it can only render figures the ledger already derived. That is a
 * structural property, not a convention: there is nothing here to sum from.
 * A document that summed its own lines would be a second definition of the same
 * money, and the two would eventually disagree in front of a funder.
 *
 * The one exception is the itemized cost section, whose rows come from a table
 * (`project_spend_entries`) the ledger knows nothing about. Its arithmetic is
 * isolated in `summarizeWorksheetCostEntries` — one exported pure function,
 * pinned by a hand-derived fixture — rather than inlined into the markup, for
 * exactly the same reason.
 *
 * WHERE THE WORDS COME FROM. Every jurisdiction-specific string on the packet
 * comes off the bound `ReimbursementProfileBinding`: the profile name, its
 * framing note, its documentation checklist, its submit-to hint. This file
 * names no country, no state, no funder, and no program. Adding a jurisdiction
 * is a descriptor under `profiles/` plus a registration line — never an edit
 * here. `src/test/reimbursement-worksheet.test.ts` proves that with a pretend
 * funder's profile that has never been registered.
 *
 * NOTHING UNRECORDED IS ZERO. A read that failed renders as a failure, an
 * absent period cost ledger renders as "no cost entries recorded", and an award
 * with no authorized amount renders as "Not recorded". None of them render as
 * $0.00 — a zero on a money document reads as an actionable fact.
 */

import { costMoney, listedCosts, type CostRecord } from "./request-costs";
import { formatFundingAwardMatchPostureLabel } from "@/lib/programs/catalog";
import { esc } from "@/lib/export/html-escape";
import { renderManagedWorksheetLedger } from "@/lib/invoicing/managed-worksheet-ledger";
import type { AwardDrawdownLedger, LedgerInvoiceLine } from "@/lib/invoicing/drawdown-ledger";
import type { ReimbursementProfileBinding } from "@/lib/invoicing/reimbursement-profile-binding";
import { formatMoney, isSupportedCurrency } from "@/lib/money/format";
import { measureText } from "@/lib/reports/pdf-writer";
import { backToWholeWord } from "@/lib/whole-words";

/**
 * The sentence that keeps this document from being mistaken for the funder's
 * own paperwork. It appears in the body of page one AND in a footer that
 * repeats on every printed page, because page one is the page that gets
 * separated from the packet.
 *
 * Changing this wording changes what OpenPlan claims about a document an agency
 * hands a funder. The guard asserts the string, so a reword is a deliberate act
 * with a failing test attached.
 */
export const WORKSHEET_PREPARED_NOTE =
  "Prepared by OpenPlan from records this workspace entered. It is not a funder's form and carries no " +
  "form or revision number. Check it against the exhibit your funding agreement currently requires " +
  "before you submit.";

/**
 * What OpenPlan says when a profile declares a form-pack status.
 *
 * The raw `formPackStatus` value is an enum-ish token authored for the registry
 * ("deferred_exact_forms"), not a sentence for a planner. Printing the token
 * would be the same defect as printing a status code at a person; printing this
 * sentence says the one thing the token means that matters here.
 */
export const WORKSHEET_NO_FORM_PACK_NOTE =
  "OpenPlan does not generate this jurisdiction's exhibit packet.";

/** On page 1: costs from before a rescission may still need a final request, so the worksheet still prints. */
const WORKSHEET_RESCINDED_NOTE =
  "The funder rescinded this award, according to its current recorded terms. This worksheet does not establish that any cost can still be reimbursed. Ask the funder which earlier costs remain eligible.";

/** The document's title, everywhere. Never "Invoice" — this is not a claim. */
export const WORKSHEET_DOCUMENT_TITLE = "Reimbursement worksheet";

/**
 * The prepared note, short enough to be a PER-PAGE PDF FOOTER.
 *
 * WHY A SECOND, SHORTER STRING EXISTS. `WORKSHEET_PREPARED_NOTE` reaches every
 * printed page only under Chrome, where `.page-footer { position: fixed }` is a
 * repeating footer. Through the BUILT-IN typesetter — the tier a self-hosted
 * deployment with no Chrome always gets, and CLAUDE.md makes self-hosting
 * first-class — `htmlToPdfBlocks` has no concept of a fixed element: that div
 * became two ordinary paragraphs somewhere in the flow, and every page after
 * the first carried no disclaimer at all while the real per-page footer said
 * "Page 2 of 4 · Reimbursement worksheet". A middle page pulled out of a packet
 * was then an official-looking table of an agency's claim position with nothing
 * on it saying who made it.
 *
 * So this goes through `footerLabel`, which the built-in writer stamps on every
 * page. It is short because that footer is one 8pt line: it must name the maker
 * and deny the claim, and the full three sentences do not fit. The long form
 * still carries the "check it against your agreement" instruction on page one.
 *
 * ASCII only, deliberately — no em dash, no curly apostrophe. The PDF writer
 * transliterates what WinAnsi cannot encode and records the rest as
 * unsupported; a footer is the last place to spend that budget.
 */
export const WORKSHEET_FOOTER_NOTE =
  "Reimbursement worksheet prepared by OpenPlan - not a funder's form";

/**
 * Identify loose pages without printing the private award ID. The route supplies
 * a short hash reference that stays fixed when an award is renamed. This is an
 * OpenPlan filing reference, not a funder form or agreement number.
 *
 * Keep the full disclaimer. Only the repeated title is shortened and converted
 * to printable ASCII; the body retains the complete escaped original title.
 * The built-in footer does not wrap. Its 8pt line must fit A4's narrower column,
 * including the writer's page count through its safety-limit disclosure page.
 */
export function buildWorksheetFooterLabel(
  award: Pick<WorksheetAward, "title" | "rescinded"> & { spending_status?: string | null },
  reference: string
): string {
  if (!/^[A-F0-9]{12}$/.test(reference)) throw new Error("Invalid worksheet filing reference");
  const title = (award.title?.trim() || "Untitled award")
    .slice(0, 256)
    .normalize("NFKD")
    .replace(/(\p{L})\p{M}+/gu, "$1")
    .replace(/[^\x20-\x7e]|[<>&]/g, " ")
    .replace(/\s+/g, " ")
    .trim() || "Award";
  // A loose page can also belong to a different download of this same award.
  // Leave the status off if the register does not establish it.
  const status = award.rescinded ? " Rescinded"
    : award.spending_status === "fully_spent" ? " Closed"
    : ["active", "delayed", "not_started"].includes(award.spending_status ?? "") ? " Open" : "";
  const label = (shortTitle: string) => `${WORKSHEET_FOOTER_NOTE} | ${shortTitle} [${reference}]${status}`;
  let shortTitle = title.slice(0, 48);
  while (shortTitle && measureText(`Page 2001 of 2001 · ${label(shortTitle + "...")}`, "F1", 8) > 490) {
    shortTitle = shortTitle.slice(0, -1);
  }
  if (!shortTitle) throw new Error("Worksheet filing reference does not fit the page");
  if (shortTitle.length < title.length || (award.title?.trim().length ?? 0) > 256) {
    shortTitle = `${backToWholeWord(shortTitle)}...`;
  }
  return label(shortTitle);
}

export type WorksheetPeriod = {
  start: string | null;
  end: string | null;
};

export type WorksheetWorkspace = {
  name?: string | null;
} | null;

export type WorksheetAward = {
  title?: string | null;
  /** The project the award funds, for the header line. Never a money figure. */
  projectName?: string | null;
  /**
   * When the award was obligated, authorized or allocated (YYYY-MM-DD), as the
   * planner recorded it. Missing prints "Not recorded", never a guessed date.
   */
  obligatedOn?: string | null;
  /** The close-out, when the award is closed; null or absent when open. */
  closure?: WorksheetAwardClosure | null;
  /** Its current recorded terms say the funder rescinded it. */
  rescinded?: boolean;
};

export type WorksheetAwardClosure = {
  basis: string | null;
  /** The workspace calendar day the award closed, computed by the route. */
  closedOn: string | null;
  note: string | null;
  /** On a close with the balance released: the ceiling minus paid requests. */
  releasedAmount: ExactMoneyAmount | null;
};

const CLOSURE_BASIS_LABELS: Record<string, string> = {
  earned_coverage: "Closed on paid coverage",
  reconciled_with_balance: "Closed with balance released",
  recorded_on_import: "Recorded as already closed",
  unrecorded_legacy: "Closed, basis not recorded",
};

/** One `project_spend_entries` row, in the shape the worksheet needs it. */
export type WorksheetCostEntryLike = {
  entry_date?: string | null;
  description?: string | null;
  vendor_label?: string | null;
  amount?: number | string | null;
};

/**
 * The cost rows, or the reason there are none to show.
 *
 * Same discriminated shape as the ledger's `DrawdownInvoiceRead`, and for the
 * same reason: a failed read arriving as `[]` would print "no cost entries
 * recorded for this period" — a sentence that is a database error wearing the
 * clothes of a finding.
 */
export type WorksheetCostEntryRead =
  | { ok: true; entries: readonly WorksheetCostEntryLike[] }
  | { ok: false; pending: boolean; message: string };

export type WorksheetCostLine = {
  entryDate: string | null;
  description: string | null;
  vendorLabel: string | null;
  amount: ExactMoneyAmount;
};

export type WorksheetCostSection =
  | {
      ok: true;
      lines: readonly WorksheetCostLine[];
      /**
       * Σ of the lines above, or NULL when there are no lines.
       *
       * Null rather than 0: "costs recorded this period: $0.00" states that
       * someone looked and found nothing spent, which is a different claim from
       * "nobody has entered any cost rows for this period".
       */
      recordedTotal: ExactMoneyAmount | null;
    }
  | { ok: false; pending: boolean; message: string; unassessed?: boolean };

/**
 * Sum the period's recorded project costs.
 *
 * The ONLY arithmetic in this module, deliberately exported and deliberately
 * separate from the markup so a hand-derived fixture can pin it to the cent and
 * a mutation to the addition changes a number a test names.
 *
 * Round each nonnegative cost to cents before adding. Keep the sum in integer
 * cents so a long project ledger never loses a cent to floating point.
 */
export function summarizeWorksheetCostEntries(read: WorksheetCostEntryRead): WorksheetCostSection {
  if (!read.ok) return { ok: false, pending: read.pending, message: read.message };
  const lines: WorksheetCostLine[] = [];
  let total = BigInt(0);
  for (const entry of read.entries) {
    const amount = parseExactDecimal(entry.amount);
    if (!amount || amount.units < BigInt(0)) {
      return { ok: false, pending: false, message: "A project cost is missing or invalid." };
    }
    const cents = decimalUnitsAtScale(amount, 2, true)!;
    total += cents;
    lines.push({
      entryDate: typeof entry.entry_date === "string" && entry.entry_date ? entry.entry_date : null,
      description: typeof entry.description === "string" && entry.description ? entry.description : null,
      vendorLabel: typeof entry.vendor_label === "string" && entry.vendor_label ? entry.vendor_label : null,
      amount: moneyFromCents(cents),
    });
  }
  return { ok: true, lines, recordedTotal: lines.length ? moneyFromCents(total) : null };
}

export type WorksheetInvoiceSelection = {
  lines: readonly LedgerInvoiceLine[];
  /** True when a period actually narrowed the set; false when every line is shown. */
  scopedToPeriod: boolean;
  /**
   * Invoices excluded from the period table because they carry no invoice date.
   *
   * REPORTED, never silently dropped. A date-scoped view that quietly omits
   * undated rows shows a planner a shorter list than their register holds and
   * gives them no way to notice.
   */
  excludedForMissingDate: number;
};

/**
 * Choose which ledger lines belong in the period table.
 *
 * Selection, not arithmetic: no line's figures are touched, and the whole-award
 * position on the packet always comes from the full ledger regardless of what
 * this returns. Dates are compared as ISO `YYYY-MM-DD` strings, which orders
 * correctly by construction and avoids dragging a timezone into a date column.
 */
export function selectWorksheetInvoiceLines(
  lines: readonly LedgerInvoiceLine[],
  period: WorksheetPeriod | null | undefined
): WorksheetInvoiceSelection {
  const start = period?.start?.trim() || null;
  const end = period?.end?.trim() || null;

  if (!start && !end) {
    return { lines, scopedToPeriod: false, excludedForMissingDate: 0 };
  }

  const selected: LedgerInvoiceLine[] = [];
  let excludedForMissingDate = 0;

  for (const line of lines) {
    if (!line.invoiceDate) {
      excludedForMissingDate += 1;
      continue;
    }
    if (start && line.invoiceDate < start) continue;
    if (end && line.invoiceDate > end) continue;
    selected.push(line);
  }

  return { lines: selected, scopedToPeriod: true, excludedForMissingDate };
}

export type ReimbursementWorksheetData = {
  workspace: WorksheetWorkspace;
  award: WorksheetAward;
  /** Null when the packet covers the award to date rather than one period. */
  period: WorksheetPeriod | null;
  /** The whole-award position. Every money figure on the packet is read from here. */
  ledger: AwardDrawdownLedger;
  /** The bound profile — the ONLY source of jurisdiction-specific wording. */
  profile: ReimbursementProfileBinding;
  /** Why an interim default applied, quoted verbatim when one did. */
  interimDefaultRationale?: string | null;
  costs: WorksheetCostSection;
  requestCosts?: Map<string, CostRecord> | null;
  /**
   * ISO-4217 code for the amounts. The invoice register records no currency
   * column, so this defaults to USD exactly as `invoice-pdf.ts` does — carried
   * as an input so a future currency column is a data change, not a code change.
   */
  currencyCode?: string | null;
  /** When the packet was produced. Not a claim about when anything happened. */
  generatedAt?: string | null;
  /**
   * Anything the assembling route degraded on — e.g. payment dates unavailable
   * because a migration has not been applied yet. Rendered verbatim; an
   * undisclosed degradation is the defect.
   */
  assemblyNotices?: readonly string[];
};

/**
 * Which currency this packet's figures are in, and whether anyone said so.
 *
 * Precedence: the caller's explicit code, then the bound profile's — the
 * currency is a property of the funding process, so the profile is the right
 * place for it — and US dollars only as a last resort. `declared` carries
 * whether that last resort was taken, because the defect being fixed is not
 * that USD was the fallback; it is that a packet formatted every figure as US
 * dollars with NOTHING on it naming a currency, so a non-US agency's packet
 * looked exactly like a correct one.
 *
 * When nothing declares a currency the packet says so, in the same breath as
 * saying it is showing dollars. A silent assumption is the only version of this
 * that can mislead.
 */
export function resolveWorksheetCurrency(data: {
  currencyCode?: string | null;
  profile?: { currencyCode?: string | null } | null;
}): { code: string; declared: boolean } {
  const explicit = data.currencyCode?.trim().toUpperCase();
  if (explicit) return { code: explicit, declared: true };

  const fromProfile = data.profile?.currencyCode?.trim().toUpperCase();
  if (fromProfile) return { code: fromProfile, declared: true };

  return { code: "USD", declared: false };
}

/** The sentence naming the currency, which every packet now carries. */
export function worksheetCurrencyNote(currency: { code: string; declared: boolean }): string {
  return currency.declared
    ? `All amounts on this worksheet are in ${currency.code}.`
    : `All amounts on this worksheet are shown in USD. This reimbursement process does not ` +
      `declare a currency, so USD is an assumption OpenPlan made, not a fact from your record.`;
}

function formatAmount(value: ExactMoneyAmount, currencyCode: string | null | undefined): string {
  const code = currencyCode?.trim().toUpperCase() || "USD";
  // An unrecognized code must not sink the document. `code` is escaped because
  // it is an input like any other — which is why this fallback stays here
  // rather than inside the shared formatter.
  if (!isSupportedCurrency(code)) {
    const cents = moneyCents(value);
    const magnitude = cents < BigInt(0) ? -cents : cents;
    return `${cents < BigInt(0) ? "-" : ""}${magnitude / BigInt(100)}.${String(magnitude % BigInt(100)).padStart(2, "0")} ${esc(code)}`;
  }
  // A reimbursement worksheet is what the funder reconciles: cents, always.
  return formatMoney(value, { precision: "cents", currency: code });
}

/** A nullable money figure. Null is "Not recorded" — never a zero. */
function formatNullableAmount(value: ExactMoneyAmount | null, currencyCode: string | null | undefined): string {
  return value === null ? "Not recorded" : formatAmount(value, currencyCode);
}

function statusLabel(status: string): string {
  const words = status.trim().toLowerCase().split(/[_\s-]+/).filter(Boolean);
  if (words.length === 0) return "Not recorded";
  return [words[0].charAt(0).toUpperCase() + words[0].slice(1), ...words.slice(1)].join(" ");
}

function textOr(value: string | null | undefined, fallback: string): string {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? esc(trimmed) : fallback;
}

// Keep a recorded day together in print. Missing dates can wrap normally.
function worksheetDate(value: string | null | undefined): string {
  const date = value?.trim();
  if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) return `<time>${esc(date)}</time>`;
  return textOr(date, '<span class="empty">Not recorded</span>');
}

function periodLabel(period: WorksheetPeriod | null): string {
  const start = period?.start?.trim();
  const end = period?.end?.trim();
  if (!start && !end) return "Award to date (no period selected)";
  return `${start ? esc(start) : "…"} to ${end ? esc(end) : "…"}`;
}

function figureRow(label: string, value: string, note?: string): string {
  return `<tr>
        <th scope="row">${esc(label)}${note ? `<span class="row-note">${esc(note)}</span>` : ""}</th>
        <td class="num">${value}</td>
      </tr>`;
}

function ceilingComparison(value: string, award: WorksheetAward): string {
  return figureRow(
    "Award ceiling minus gross claims",
    value,
    award.closure
      ? "Closed award. This difference is not available for new claims."
      : "Check the award terms for spending authority."
  );
}

function ledgerSection(data: ReimbursementWorksheetData): string {
  const { ledger } = data;
  if (ledger.managed) return renderManagedWorksheetLedger(data);
  const resolvedCurrency = resolveWorksheetCurrency(data);
  const currency = resolvedCurrency.code;
  const overClaimed = ledger.remainingAgainstCeiling !== null && ledger.remainingAgainstCeiling < 0;

  const obligatedOn = data.award.obligatedOn?.trim();
  const closure = data.award.closure ?? null;
  const closedOn = closure?.closedOn ?? "date not recorded";
  const closureRows = closure
    ? [
        figureRow(
          "Award close-out",
          esc(CLOSURE_BASIS_LABELS[closure.basis ?? ""] ?? "Closed, basis not recorded"),
          `closed ${closedOn}${closure.note ? `: ${closure.note}` : ""}`
        ),
        ...(closure.basis === "reconciled_with_balance"
          ? [
              figureRow(
                "Balance released at close-out",
                formatNullableAmount(closure.releasedAmount, currency),
                "Award ceiling minus net payments at closeout."
              ),
            ]
          : []),
      ]
    : [];

  const rows = [
    figureRow("Recorded award ceiling", formatNullableAmount(ledger.recordedAwardCeiling, currency)),
    figureRow(
      "Obligated, authorized or allocated on",
      obligatedOn ? esc(obligatedOn) : "Not recorded",
      "costs before this date are generally not reimbursable"
    ),
    figureRow(
      "Claimed to date (gross)",
      formatAmount(ledger.claimedGrossToDate, currency),
      `${ledger.claimedCount} invoice record${ledger.claimedCount === 1 ? "" : "s"}`
    ),
    figureRow(
      "Paid to date (net of retention)",
      formatAmount(ledger.paidToDate, currency),
      `${ledger.paidCount} invoice record${ledger.paidCount === 1 ? "" : "s"}`
    ),
    figureRow(
      "Claimed and not yet paid (net)",
      formatAmount(ledger.outstandingClaimed, currency),
      `${ledger.outstandingCount} invoice record${ledger.outstandingCount === 1 ? "" : "s"}`
    ),
    figureRow("Retention withheld on paid invoices", formatAmount(ledger.retentionHeld, currency)),
    figureRow(
      "Retention proposed on unpaid claims",
      formatAmount(ledger.retentionPendingOnUnpaid, currency),
      "proposed, not yet withheld"
    ),
    ceilingComparison(formatNullableAmount(ledger.remainingAgainstCeiling, currency), data.award),
    figureRow(
      "Drafted, not yet claimed (net)",
      formatAmount(ledger.draftedNotClaimed, currency),
      `${ledger.draftedCount} draft${ledger.draftedCount === 1 ? "" : "s"} (excluded from claimed totals)`
    ),
    figureRow(
      "Rejected by the funder (gross)",
      formatAmount(ledger.rejectedGross, currency),
      `${ledger.rejectedCount} record${ledger.rejectedCount === 1 ? "" : "s"} (excluded from claimed totals)`
    ),
    figureRow(
      "Local match recorded on the award",
      formatNullableAmount(ledger.matchAmount, currency),
      ledger.matchPosture?.trim()
        ? `Recorded as ${formatFundingAwardMatchPostureLabel(ledger.matchPosture).toLowerCase()}`
        : "Match status not recorded"
    ),
  ].join("\n");

  const overClaimNotice = overClaimed
    ? `<p class="alert">Claims against this award exceed its recorded award ceiling. The difference above shows the excess as a negative amount.</p>`
    : "";

  // The currency, named on the document. Every figure below used to be
  // formatted as US dollars with nothing anywhere saying so, which is only
  // invisible until the funder is not American.
  const currencyNotice = `<p class="${resolvedCurrency.declared ? "note" : "alert"}">${esc(
    worksheetCurrencyNote(resolvedCurrency)
  )}</p>`;

  return `<section class="ledger">
      <h2>Award position</h2>
      ${currencyNotice}
      <table class="figures">
        <tbody>
          ${rows}
        </tbody>
        ${closureRows.length ? `<tbody class="closeout">${closureRows.join("\n")}</tbody>` : ""}
      </table>
      ${overClaimNotice}
    </section>`;
}

/**
 * List each resubmission right after the request it replaces (invoice 1
 * becomes 1A), keeping every other line in its order. A resubmission
 * whose original is not in this selection stays where it was.
 */
export function orderResubmissionsAfterOriginals(lines: readonly LedgerInvoiceLine[]): LedgerInvoiceLine[] {
  const present = new Set(lines.map((line) => line.invoiceId).filter(Boolean));
  const byOriginal = new Map<string, LedgerInvoiceLine[]>();
  for (const line of lines) {
    if (line.resubmitsInvoiceId && present.has(line.resubmitsInvoiceId)) {
      byOriginal.set(line.resubmitsInvoiceId, [...(byOriginal.get(line.resubmitsInvoiceId) ?? []), line]);
    }
  }
  const ordered: LedgerInvoiceLine[] = [];
  const placed = new Set<LedgerInvoiceLine>();
  const place = (line: LedgerInvoiceLine) => {
    if (placed.has(line)) return;
    placed.add(line);
    ordered.push(line);
    for (const next of (line.invoiceId ? byOriginal.get(line.invoiceId) : undefined) ?? []) place(next);
  };
  for (const line of lines) {
    if (line.resubmitsInvoiceId && present.has(line.resubmitsInvoiceId)) continue;
    place(line);
  }
  for (const line of lines) place(line);
  return ordered;
}

/** Bounded rows keep long explanations within a page in both PDF renderers. */
function overCeilingExplanationRows(line: LedgerInvoiceLine): string {
  if (!line.overCeilingNote) return "";
  const characters = Array.from(line.overCeilingNote.replace(/\r\n?/g, "\n"));
  const rows: string[] = [];
  const request = line.invoiceNumber || line.invoiceId || "Unnumbered request";
  for (let offset = 0; offset < characters.length;) {
    // A list can fill the page well before it reaches the character limit.
    let end = Math.min(offset + 600, characters.length);
    let breaks = 0;
    for (let i = offset; i < end; i++) {
      if (characters[i] === "\n" && ++breaks === 10) end = i + 1;
    }
    // Keep words whole. Only a single oversized word needs a hard break.
    if (end < characters.length && !/\s/.test(characters[end])) {
      let boundary = end;
      while (boundary > offset && !/\s/.test(characters[boundary - 1])) boundary--;
      if (boundary > offset) end = boundary;
    }
    const label = `Over-ceiling explanation for ${request}${offset ? " (continued)" : ""}:`;
    rows.push(`<tr class="ceiling-explanation"><td colspan="8"><strong>${esc(label)}</strong> ${esc(characters.slice(offset, end).join(""))}</td></tr>`);
    offset = end;
  }
  return rows.join("\n");
}

/** Keep award-wide evidence distinct from the period's request list. */
function overCeilingScopeNotice(data: ReimbursementWorksheetData, selection: WorksheetInvoiceSelection): string {
  const excluded = data.ledger.lines.filter((line) => line.overCeilingNote && !selection.lines.includes(line));
  const notices: string[] = [];
  if (data.ledger.lines.some((line) => line.overCeilingNote)) notices.push("An over-ceiling explanation records the workspace basis. It does not amend the recorded award ceiling or establish funder authorization.");
  if (excluded.length) {
    const requests = excluded.map((line) => `${line.invoiceNumber || line.invoiceId || "Unnumbered request"} (invoice date ${line.invoiceDate || "not recorded"})`).join("; ");
    notices.push(`Dedicated over-ceiling explanations are recorded on requests excluded from this period table: ${requests}. Download this award's worksheet without period dates to read those explanations under their requests, or open those requests in Invoicing.`);
  }
  if (data.ledger.remainingAgainstCeiling !== null && data.ledger.remainingAgainstCeiling < 0) {
    const missing = data.ledger.lines.filter((line) => line.isClaimed && !line.overCeilingNote).length;
    if (missing) notices.push(`${missing} claimed request${missing === 1 ? " has" : "s have"} no dedicated over-ceiling explanation recorded. Historical exception evidence is unassessed. Today's award balance does not establish which request required an explanation when claimed. General request notes are not treated as exception evidence. Review the requests and award history in Invoicing.`);
  }
  return notices.map((notice) => `<p class="note">${esc(notice)}</p>`).join("\n");
}

function depositRows(line: LedgerInvoiceLine, currency: string) {
  const position = line.deposits;
  const detail = position?.rows.map(row => [
    row.kind === "payment" ? "Deposit" : "Released retention",
    worksheetDate(row.day), formatAmount(row.amount, currency),
    Number(row.disallowed) > 0 && `Not paid by the funder ${formatAmount(row.disallowed, currency)}`,
    row.reference && esc(row.reference), row.note && esc(row.note),
  ].filter(Boolean).join(" · ")) ?? [];
  if (position && (line.isPaid || line.isClaimed)) {
    detail.push(`Received so far ${formatAmount(position.received, currency)} · Still due ${formatAmount(position.stillDue, currency)} · Still held ${formatAmount(position.held, currency)}`);
  }
  return detail.map(text => `<tr><td colspan="8" class="row-note">${text}</td></tr>`).join("");
}

function invoiceSection(data: ReimbursementWorksheetData, selection: WorksheetInvoiceSelection): string {
  const currency = resolveWorksheetCurrency(data).code;

  const heading = selection.scopedToPeriod ? "Invoice records in this period" : "Invoice records on this award";

  if (selection.lines.length === 0) {
    const empty = selection.scopedToPeriod
      ? "No invoice records carry an invoice date inside this period."
      : "No invoice records are linked to this award.";
    return `<section class="invoices">
      <h2>${esc(heading)}</h2>
      <p class="empty">${esc(empty)}</p>
      ${missingDateNotice(selection)}
      ${overCeilingScopeNotice(data, selection)}
    </section>`;
  }

  const numberById = new Map(
    data.ledger.lines.filter((line) => line.invoiceId).map((line) => [line.invoiceId as string, line.invoiceNumber])
  );
  const ordered = orderResubmissionsAfterOriginals(selection.lines);
  const missingDeposits = ordered
    .filter(line => line.isPaid && !line.deposits?.rows.some(row => row.kind === "payment"))
    .map(line => textOr(line.invoiceNumber, "Unnumbered request"));
  const rows = ordered
    .map(
      (line) => `<tr>
        <td${(line.invoiceNumber?.length ?? 0)>14 ? ' class="long-number"' : ""}>${textOr(line.invoiceNumber, "<span class=\"empty\">Not numbered</span>")}${
          line.resubmitsInvoiceId
            ? `<span class="row-note">resubmits ${textOr(numberById.get(line.resubmitsInvoiceId) ?? null, "a rejected request")}</span>`
            : ""
        }</td>
        <td>${esc(statusLabel(line.status))}${
          line.rejectionReason ? `<span class="row-note">${esc(line.rejectionReason)}</span>` : ""
        }</td>
        <td>${worksheetDate(line.invoiceDate)}</td>
        <td>${worksheetDate(line.dueDate)}</td>
        <td>${worksheetDate(line.paidDate)}</td>
        <td class="num">${formatAmount(line.grossAmount, currency)}</td>
        <td class="num">${formatAmount(line.retentionWithheld, currency)}</td>
        <td class="num">${formatAmount(line.netAmount, currency)}</td>
      </tr>${overCeilingExplanationRows(line)}${depositRows(line, currency)}`
    )
    .join("\n");

  // No total row. The award position above is the one place these figures are
  // totalled, and it is totalled by the ledger — a total typeset here would be
  // this document doing its own arithmetic.
  return `<section class="invoices">
      <h2>${esc(heading)}</h2>
      <table class="lines">
        <thead>
          <tr>
            <th>Invoice</th>
            <th>Status</th>
            <th>Invoice date</th>
            <th>Due</th>
            <th>Paid</th>
            <th class="num">Gross</th>
            <th class="num">Retention</th>
            <th class="num">Net</th>
          </tr>
        </thead>
        <tbody>
          ${rows}
        </tbody>
      </table>
      <p class="note">Totals for this award appear once, under Award position.</p>
      ${missingDeposits.length ? `<p class="note">No deposit detail recorded for ${missingDeposits.join(", ")}.</p>` : ""}
      ${missingDateNotice(selection)}
      ${overCeilingScopeNotice(data, selection)}
    </section>`;
}

function missingDateNotice(selection: WorksheetInvoiceSelection): string {
  if (selection.excludedForMissingDate === 0) return "";
  const count = selection.excludedForMissingDate;
  return `<p class="note">${count} invoice record${
    count === 1 ? " carries" : "s carry"
  } no invoice date and ${count === 1 ? "is" : "are"} therefore not shown in this period table. ${
    count === 1 ? "It is" : "They are"
  } still counted in the award position above.</p>`;
}

function requestCostSection(data: ReimbursementWorksheetData, selection: WorksheetInvoiceSelection): string {
  if (data.requestCosts === undefined || !selection.lines.length) return "";
  if (!data.requestCosts) return '<p class="note">Costs listed on requests could not be loaded.</p>';
  return selection.lines.map(line => {
    const record = line.invoiceId && data.requestCosts?.get(line.invoiceId);
    if (!record) return '<p class="note">Costs listed on this request could not be loaded.</p>';
    const { listed, released, unlisted } = listedCosts(record);
    if (!listed.size) return "";
    const request = esc(line.invoiceNumber || "Unnumbered request");
    const rows = [...listed.values()].map(row => `<tr>
      <td>${worksheetDate(row.day)}</td>
      <td>${esc(row.description)}${row.warning ? `<span class="row-note">${esc(row.warning)}</span>` : ""}</td>
      <td>${esc(row.vendor ?? "")}</td>
      <td class="num">${costMoney(row.claimed)}</td></tr>`).join("");
    return `<section class="costs"><h2>Costs in request ${request}</h2>
      ${released ? '<p class="note">Released after rejection. Original amounts shown.</p>' : ""}
      <table><thead><tr><th>Date</th><th>Description</th><th>Vendor</th><th>Listed amount</th></tr></thead>
      <tbody>${rows}</tbody></table>
      <p>Not linked to a cost: ${costMoney(unlisted)}</p></section>`;
  }).join("");
}

function costSection(data: ReimbursementWorksheetData): string {
  const currency = resolveWorksheetCurrency(data).code;
  const { costs } = data;
  const heading = "<h2>Recorded project costs in this period</h2>";
  const scope = "The project ledger covers all costs entered for this period. A request may claim only part of them.";

  if (!costs.ok) {
    const reason = "unassessed" in costs && costs.unassessed
      ? "Project costs are not linked to this award's terms version and currency, so their applicability to this claim is unassessed. No cost detail or total is included. This is not a statement that no costs were recorded."
      : costs.pending
      ? "The project cost ledger is not available on this deployment yet, so no cost detail is shown. This is not a statement that no costs were recorded."
      : "The project cost ledger could not be read, so no cost detail is shown. This is not a statement that no costs were recorded.";
    return `<section class="costs">
      ${heading}
      <p class="alert">${scope} ${esc(reason)}</p>
    </section>`;
  }

  // Branch on the TOTAL rather than on the line count, so the "no total to
  // show" case and the "nothing to list" case are one branch and cannot drift
  // apart. It also leaves `recordedTotal` narrowed to a number below, which is
  // why nothing here needs a `?? 0` — an unreachable zero-coalesce is code no
  // test can ever prove right or wrong, and it is exactly how a zero gets into
  // a money document.
  if (costs.recordedTotal === null) {
    return `<section class="costs">
      ${heading}
      <p class="note">${scope}</p>
      <p class="empty">No cost entries recorded for this period.</p>
    </section>`;
  }

  const rows = costs.lines
    .map(
      (line) => `<tr>
        <td>${worksheetDate(line.entryDate)}</td>
        <td>${textOr(line.description, "<span class=\"empty\">No description</span>")}</td>
        <td>${textOr(line.vendorLabel, "<span class=\"empty\">Not recorded</span>")}</td>
        <td class="num">${formatAmount(line.amount, currency)}</td>
      </tr>`
    )
    .join("\n");

  return `<section class="costs">
      ${heading}
      <p class="note">${scope}</p>
      <table class="lines">
        <thead>
          <tr><th>Date</th><th>Description</th><th>Vendor</th><th class="num">Amount</th></tr>
        </thead>
        <tbody>
          ${rows}
        </tbody>
        <tfoot>
          <tr><th colspan="3">Cost entries recorded in this period</th><td class="num">${formatAmount(
            costs.recordedTotal,
            currency
          )}</td></tr>
        </tfoot>
      </table>
    </section>`;
}

function profileSection(data: ReimbursementWorksheetData): string {
  const { profile } = data;

  const parts: string[] = [
    `<p><strong>Process:</strong> ${esc(profile.profileName)}</p>`,
  ];

  if (profile.framingNote) {
    parts.push(`<p class="framing">${esc(profile.framingNote)}</p>`);
  }

  if (profile.selection === "interim_unconfigured_default") {
    const rationale = data.interimDefaultRationale?.trim();
    parts.push(
      `<p class="alert">This process was not chosen for this workspace.${
        rationale ? ` ${esc(rationale)}` : ""
      }</p>`
    );
  }

  if (profile.formPackStatus) {
    // Our own sentence, not user text — inserted raw so the string on the page
    // is byte-identical to the exported constant a guard asserts.
    parts.push(`<p>${WORKSHEET_NO_FORM_PACK_NOTE}</p>`);
  }

  if (profile.submittedToHint) {
    parts.push(
      `<p><strong>Typically submitted to:</strong> ${esc(profile.submittedToHint)} (a hint from the process profile, not an address recorded for this award).</p>`
    );
  }

  return `<section class="profile">
      <h2>Reimbursement process</h2>
      ${parts.join("\n      ")}
    </section>`;
}

function checklistSection(data: ReimbursementWorksheetData): string {
  const checklist = data.profile.documentationChecklist;
  if (!checklist || checklist.length === 0) return "";

  const items = checklist
    .map(
      (item) => `<li>
        <span class="box" aria-hidden="true">&#9744;</span>
        <span class="item-label">${esc(item.label)}</span>
        <span class="item-guidance">${esc(item.guidance)}</span>
      </li>`
    )
    .join("\n");

  return `<section class="checklist">
      <h2>What your funder likely expects you to have in hand</h2>
      <p class="note">Unchecked on purpose. OpenPlan does not verify any of these and does not know whether you hold them.</p>
      <ul>
        ${items}
      </ul>
    </section>`;
}

function disclosureSection(data: ReimbursementWorksheetData): string {
  const held = data.ledger.managed ? data.ledger.managed.invoices.retentionHeld : data.ledger.retentionHeld;
  const disclosures: string[] = [
    "Claimed totals include invoices under internal review and those submitted, approved for payment or paid. Drafts and rejected invoices are excluded from claimed totals.",
    "Only requests marked paid count toward payments. Approval alone does not confirm payment.",
    "Retention on paid requests excludes amounts released or denied. On unpaid requests it is proposed.",
    "Paid totals include released retention and exclude amounts the funder did not pay.",
  ];

  let heldCents: bigint | null = null;
  try {
    heldCents = held == null ? null : moneyCents(held);
  } catch {
    // An invalid retained aggregate cannot establish whether payment is still due.
  }
  if (heldCents === null || heldCents < BigInt(0)) {
    disclosures.push("Withheld retention is unassessed. Check the invoice amounts and applicable award terms.");
  } else if (heldCents > BigInt(0)) {
    disclosures.push(data.award.closure
      ? "This closed award shows withheld retention. Check the payment records with the funder."
      : "Keep the award open while the funder holds retention.");
  }

  // A managed worksheet identifies each missing date beside the specific invoice.
  // Its combined payment total may be unassessed, so do not promise inclusion here.
  if (!data.ledger.managed && data.ledger.paidWithNoDateCount > 0) {
    const count = data.ledger.paidWithNoDateCount;
    disclosures.push(
      `${count} invoice record${count === 1 ? " is" : "s are"} marked paid with no payment date recorded. ${
        count === 1 ? "It is" : "They are"
      } included in paid totals. The payment date remains unknown.`
    );
  }

  if (!data.ledger.managed && data.ledger.recordedAwardCeiling === null) {
    disclosures.push(
      "No award ceiling is recorded on this award, so no remaining balance and no percentage of the award is shown."
    );
  }

  for (const notice of data.assemblyNotices ?? []) {
    if (notice.trim()) disclosures.push(notice.trim());
  }

  return `<section class="disclosures">
      <h2>How to read these figures</h2>
      <ul>
        ${disclosures.map((line) => `<li>${esc(line)}</li>`).join("\n        ")}
      </ul>
    </section>`;
}

// The body's padding is cloned onto every printed page. The fixed page-footer
// repeats on each page but reserves no space, so without the clone the row or
// line that reaches the bottom of a page prints under it (lane 84: an invoice's
// amounts cut in half at the foot of page 1).
const DOCUMENT_STYLES = `
  * { box-sizing: border-box; }
  body { font-family: Georgia, 'Times New Roman', serif; color: #1a2330; margin: 0; padding: 40px 48px 96px; font-size: 12px; line-height: 1.5; -webkit-box-decoration-break: clone; box-decoration-break: clone; }
  header { border-bottom: 2px solid #1a2330; padding-bottom: 14px; margin-bottom: 18px; }
  .doc-title { font-size: 24px; font-weight: 700; margin: 0; letter-spacing: 0.03em; }
  .issuer-name { font-size: 15px; margin: 4px 0 0; }
  .header-meta { margin: 8px 0 0; color: #44506a; }
  .header-meta span { display: inline-block; margin-right: 18px; }
  .prepared-note { border: 1px solid #1a2330; background: #f2f4f8; padding: 10px 14px; margin: 0 0 20px; }
  h2 { break-after: avoid; page-break-after: avoid; font-size: 11px; text-transform: uppercase; letter-spacing: 0.08em; color: #52607a; margin: 0 0 8px; }
  section { margin-bottom: 20px; }
  table { width: 100%; border-collapse: collapse; }
  table.figures tr { break-inside: avoid; page-break-inside: avoid; }
  .closeout, .checklist { break-inside: avoid; page-break-inside: avoid; }
  .header-meta, .closeout, .managed-ledger, .managed-evidence { overflow-wrap: anywhere; }
  .managed-ledger h3, .managed-ledger caption { break-after: avoid; page-break-after: avoid; margin: 12px 0 4px; font-size: 13px; text-align: left; font-weight: 700; }
  .managed-ledger table { table-layout: fixed; }
  .managed-ledger th, .managed-ledger td { vertical-align: top; }
  .managed-ledger tbody th { width: 44%; }
  .managed-ledger time { white-space: nowrap; }
  .managed-invoice thead { display: table-header-group; break-inside: avoid; page-break-inside: avoid; }
  .managed-invoice thead th { background: #f2f4f8; border-top: 1px solid #44506a; }
  .managed-invoice thead h3 { margin: 0; }
  .managed-identity { font-family: Arial, sans-serif; font-size: 11px; letter-spacing: 0.015em; font-weight: 400; color: #44506a; }
  .managed-evidence { padding-left: 18px; }
  .managed-evidence li { margin-bottom: 4px; }
  table.figures th { text-align: left; font-weight: 400; padding: 5px 8px; border-bottom: 1px solid #e4e8ef; }
  table.figures td { padding: 5px 8px; border-bottom: 1px solid #e4e8ef; }
  .row-note { display: block; color: #52607a; font-size: 10px; }
  table.lines th { text-align: left; font-size: 10px; text-transform: uppercase; letter-spacing: 0.05em; color: #52607a; border-bottom: 1px solid #c6cdda; padding: 5px 8px; }
  table.lines td { border-bottom: 1px solid #e4e8ef; padding: 6px 8px; vertical-align: top; }
  table.lines time { white-space: nowrap; }
  .invoices table.lines { font-size: 11px; }
  .invoices table.lines th, .invoices table.lines td { padding: 5px 4px; }
  .invoices table.lines td:first-child { min-width: 6.5em; overflow-wrap: anywhere; }
  .invoices table.lines td:first-child:not([colspan]):not(.long-number) { white-space: nowrap; }
  .invoices table.lines td:nth-child(2) { min-width: 7em; white-space: nowrap; }
  .invoices table.lines .row-note { white-space: normal; overflow-wrap: anywhere; }
  /* Leave a column gap even when adjacent dates both read "Not recorded" in Georgia. */
  .invoices table.lines th:nth-child(n+3):nth-child(-n+5) { width: 13.5%; }
  table.lines th.num { text-align: right; }
  table.lines tr.ceiling-explanation { break-inside: avoid; page-break-inside: avoid; }
  table.lines tr.ceiling-explanation td { white-space: pre-wrap; overflow-wrap: anywhere; }
  table.lines tfoot th { border-top: 2px solid #1a2330; border-bottom: none; text-align: right; }
  table.lines tfoot td { border-top: 2px solid #1a2330; border-bottom: none; font-weight: 700; }
  th.num, td.num { text-align: right; white-space: nowrap; }
  .note { color: #52607a; margin: 6px 0 0; }
  .empty { color: #52607a; font-style: italic; }
  .alert { border-left: 3px solid #8a3324; background: #f8f2f1; padding: 8px 12px; margin: 8px 0 0; }
  .framing { border-left: 3px solid #44506a; background: #f2f4f8; padding: 8px 12px; margin: 8px 0; }
  .checklist ul { list-style: none; margin: 0; padding: 0; }
  .checklist li { break-inside: avoid; page-break-inside: avoid; border-bottom: 1px solid #e4e8ef; padding: 7px 0 7px 22px; position: relative; }
  .checklist .box { position: absolute; left: 0; top: 5px; font-size: 14px; }
  .checklist .item-label { font-weight: 700; display: block; }
  .checklist .item-guidance { color: #44506a; display: block; }
  .disclosures ul { margin: 0; padding-left: 18px; }
  .disclosures li { margin-bottom: 4px; }
  .page-footer { position: fixed; bottom: 0; left: 0; right: 0; padding: 8px 48px; border-top: 1px solid #c6cdda; background: #ffffff; color: #44506a; font-size: 9px; }
`;

/**
 * Build the complete reimbursement worksheet as one self-contained HTML string.
 *
 * Pure: data in, markup out, no I/O and no clock. The route renders it through
 * `renderReportPdf` — THE one PDF pipeline in this codebase — exactly as the
 * client-invoice document does. This module deliberately owns no rendering.
 */
export function buildReimbursementWorksheetHtml(data: ReimbursementWorksheetData): string {
  const selection = selectWorksheetInvoiceLines(data.ledger.lines, data.period);
  const workspaceName = data.workspace?.name?.trim() || "This workspace";
  const awardTitle = data.award.title?.trim() || "Untitled award";
  const projectName = data.award.projectName?.trim();

  return `<!doctype html>
<html lang="en" data-pdf-keep-headings>
  <head>
    <meta charset="utf-8" />
    <title>${esc(WORKSHEET_DOCUMENT_TITLE)}: ${esc(awardTitle)}</title>
    <style>${DOCUMENT_STYLES}</style>
  </head>
  <body>
    <header>
      <p class="doc-title">${esc(WORKSHEET_DOCUMENT_TITLE)}</p>
      <p class="issuer-name">${esc(workspaceName)}</p>
      <p class="header-meta">
        <span><strong>Award:</strong> ${esc(awardTitle)}</span>
        ${projectName ? `<span><strong>Project:</strong> ${esc(projectName)}</span>` : ""}
        <span><strong>Period:</strong> ${periodLabel(data.period)}</span>
        ${data.generatedAt ? `<span><strong>Prepared:</strong> ${esc(data.generatedAt)}</span>` : ""}
      </p>
    </header>
    <p class="prepared-note">${WORKSHEET_PREPARED_NOTE}</p>${data.award.rescinded ? `
    <p class="alert">${WORKSHEET_RESCINDED_NOTE}</p>` : ""}
    ${ledgerSection(data)}
    ${data.ledger.managed ? "" : invoiceSection(data, selection)}
    ${requestCostSection(data, selection)}
    ${costSection(data)}
    ${profileSection(data)}
    ${checklistSection(data)}
    ${disclosureSection(data)}
    <div class="page-footer">${WORKSHEET_PREPARED_NOTE}</div>
  </body>
</html>`;
}
