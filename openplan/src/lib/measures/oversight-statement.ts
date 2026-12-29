import { esc } from "@/lib/export/html-escape";
import {
  MEASURE_OVERSIGHT_COPY,
  noClaimsSentence,
  type OversightCategoryRow,
  type OversightDivision,
  type OversightFigure,
  type OversightMoeRow,
  type OversightRecipientRow,
} from "@/lib/measures/oversight";

/**
 * THE ANNUAL STATEMENT — one year of a local measure fund, as a document a
 * committee member can print and take to a meeting.
 *
 * ============================================================================
 * IT CANNOT ADD ANYTHING UP, AND THAT IS THE DESIGN
 * ============================================================================
 *
 * The `reimbursement-worksheet.ts` posture, copied deliberately. Every money
 * value reaching this module is already a STRING — an `OversightFigure` or a
 * pre-formatted row built by `oversight.ts` from the receipt and claim ledgers.
 * There is no number in `MeasureAnnualStatementData` for this file to sum, so a
 * future session cannot introduce a second definition of what the fund
 * received: there is nothing here to define it from. A document that summed its
 * own lines would eventually disagree with the page it was generated from, in
 * front of the body whose whole job is to notice that.
 *
 * `measure-oversight-statement.test.ts` holds the property by TYPE and by
 * fixture: the data shape carries no `number` money field, and a statement
 * built from figures whose text says one thing prints exactly that text.
 *
 * ============================================================================
 * A PARTIAL YEAR SAYS WHICH MONTHS IT HAS
 * ============================================================================
 *
 * The most dangerous document this lane can produce is a statement headed
 * "FY 2026" that silently covers two of four quarters. A committee compares it
 * against the prior year and reads a collapse in revenue that did not happen.
 *
 * So `coverage` is REQUIRED, it is rendered immediately under the title before
 * any figure, and `statementCoverageSentence` names the periods included, the
 * span they cover, and every period that was opened with no amount recorded.
 * `assertStatementCoverage` refuses to build a statement whose coverage lists
 * no periods at all — a statement about nothing is not a document, it is a
 * blank form with an agency's year on it.
 *
 * ============================================================================
 * THE SUBTRACTION IS PART OF THE DOCUMENT, NOT AN OPTION ON IT
 * ============================================================================
 *
 * Until 2026-08-12 this statement printed what the fund received, what was
 * asked for, what was paid out and the ordinance's category table, and NOTHING
 * about the amount the ordinance takes off the top before the categories are
 * cut. A committee member doing the obvious subtraction on a document they had
 * just filed found money with nothing on the page to say where it went — the
 * same defect the public page carried, on the surface with the higher stakes,
 * because this one gets printed and cited.
 *
 * `division` is therefore REQUIRED and non-null. There is no way to build a
 * statement without the section, in the same spirit as `OversightFigure`'s
 * required coverage sentence: a future caller cannot forget it, it would have
 * to delete a field. The route narrows the model's
 * `OversightSection<OversightDivision> | null` before it gets here and refuses
 * the document when the section could not be built, which is the posture the
 * next paragraph but one describes.
 *
 * The arithmetic itself is `buildMeasureDivisionSummary` in `oversight.ts` —
 * the same function the public page uses, producing the same sentences. This
 * module adds ONE sentence of its own, `statementDivisionScopeSentence`,
 * because the two surfaces genuinely differ in scope: the page spans every
 * period the fund has ever divided up, and this document spans one fiscal
 * year's. That difference is stated in a sentence rather than expressed as a
 * second implementation.
 *
 * AND THE SUBTRACTION CLOSED, later the same day. The paragraph that stood here
 * said reserves were not stored per period, so an ordinance holding an amount
 * back could not close this document's arithmetic and the shared builder's
 * settlement sentence had to name a held-back reserve as a possible cause of a
 * difference it could not show. `measure_period_reserve` (20260812000019)
 * records it. The chain is four figures rather than three, the reserves get a
 * table of their own beside the clause table, and a fund that keeps money back
 * now reconciles on a filed document. The sentence is still inherited unchanged
 * from the shared builder rather than rewritten here — one wording of the
 * arithmetic, in one place.
 *
 * ============================================================================
 * WHAT IT IS NOT
 * ============================================================================
 *
 * Not the audited financial statement, not the agency's official accounting,
 * and not a legal instrument. `STATEMENT_PREPARED_NOTE` says so on the first
 * page and `STATEMENT_FOOTER_NOTE` repeats it small on every page, for the
 * reason `WORKSHEET_FOOTER_NOTE` exists: a fixed footer only repeats under
 * Chrome, and a self-hosted deployment renders through the built-in typesetter
 * where it does not — so the short form is placed in the flow as well.
 */

export const STATEMENT_DOCUMENT_TITLE = "Annual statement";

/** The framing paragraph, in the spirit of WORKSHEET_PREPARED_NOTE. */
export const STATEMENT_PREPARED_NOTE =
  "Prepared by OpenPlan from the records this agency has entered. It is not an audited financial " +
  "statement, it is not the agency's official accounting, and it carries no auditor's opinion. Every " +
  "figure below is only as complete as the records behind it, and this page says where those records " +
  "are missing rather than filling the gaps in.";

export const STATEMENT_FOOTER_NOTE =
  "Generated by OpenPlan from agency records. Not an audited financial statement.";

/**
 * Which periods this statement actually has.
 *
 * `periodsIncluded` is the list of reporting periods with an amount recorded.
 * `unreportedPeriods` is the list opened with none. Both are named, never
 * counted only: "one period is missing" sends a reader to ask which, and the
 * answer is already known.
 */
export type MeasureStatementCoverage = {
  periodsIncluded: string[];
  unreportedPeriods: string[];
  /** "July 1, 2025 to December 31, 2025", or null when no period carries dates. */
  spanText: string | null;
  /** How the fund's ordinance says money arrives — "Quarterly", "Monthly". */
  cadenceLabel: string | null;
};

/**
 * Everything the statement prints.
 *
 * EVERY MONEY FIELD IS TEXT. Adding a `number` here is how the "cannot sum"
 * property is lost, and `measure-oversight-statement.test.ts` fails when one
 * appears.
 */
export type MeasureAnnualStatementData = {
  measureTitle: string;
  agencyName: string | null;
  fiscalYearLabel: string;
  rateLabel: string | null;
  ordinanceReference: string | null;
  coverage: MeasureStatementCoverage;
  received: OversightFigure;
  askedFor: OversightFigure;
  paidOut: OversightFigure;
  /**
   * What the ordinance took out of this year's divided periods, and what was
   * left. REQUIRED — see the module header. A statement whose arithmetic does
   * not close is the document this field exists to make impossible to produce.
   */
  division: OversightDivision;
  categories: OversightCategoryRow[];
  /** Internal ordinance notes stay with the period and out of the shared view. */
  narratives?: { periodLabel: string; text: string; linked: boolean }[];
  recipients: OversightRecipientRow[];
  moe: { rows: OversightMoeRow[]; summarySentence: string };
  hasStaffEnteredAmounts: boolean;
  /** The date the document was produced, ISO. Rendered, never used in arithmetic. */
  generatedOnText: string;
};

/**
 * The sentence directly under the title.
 *
 * Never omitted and never empty — see the module header. It is built even when
 * everything is complete, because "all four quarters are here" is itself the
 * fact a reader needs in order to trust the total, and a sentence that appears
 * only when something is wrong teaches readers to skip it.
 */
export function statementCoverageSentence(
  coverage: MeasureStatementCoverage,
  fiscalYearLabel: string
): string {
  const parts: string[] = [];
  const included = coverage.periodsIncluded;

  if (included.length === 0) {
    parts.push(
      `No reporting period in ${fiscalYearLabel} has an amount recorded, so this statement has no ` +
        "receipts to report for the year."
    );
  } else {
    parts.push(
      `Covers ${included.length} reporting ${included.length === 1 ? "period" : "periods"} in ` +
        `${fiscalYearLabel}: ${included.join(", ")}${coverage.spanText ? ` (${coverage.spanText})` : ""}.`
    );
  }

  if (coverage.unreportedPeriods.length > 0) {
    parts.push(
      `${coverage.unreportedPeriods.length} further ${
        coverage.unreportedPeriods.length === 1 ? "period has" : "periods have"
      } been opened for this year with no amount recorded yet (${coverage.unreportedPeriods.join(", ")}). ` +
        "The totals below are therefore at least what came in, not necessarily all of it."
    );
  }

  if (coverage.cadenceLabel) {
    parts.push(`The ordinance's reporting cadence for this fund is: ${coverage.cadenceLabel.toLowerCase()}.`);
  }

  return parts.join(" ");
}

/**
 * THE ONE SENTENCE THIS DOCUMENT ADDS TO THE SHARED SECTION.
 *
 * `buildMeasureDivisionSummary` writes its coverage sentences about "the
 * reporting periods this measure has divided up". On the public page that is
 * the fund's whole history and the phrase is complete. Here every read was
 * filtered to one fiscal year first, so the same phrase would let a reader
 * believe the measure has divided up only the periods this document names —
 * and a committee holding four annual statements would read four separate
 * lifetimes.
 *
 * The scope is therefore stated in words, ONCE, at the head of the section and
 * before any figure. The alternative was a second set of coverage sentences
 * for the statement, which is a second wording of the same arithmetic and the
 * thing this lane keeps paying for.
 */
export function statementDivisionScopeSentence(fiscalYearLabel: string): string {
  return (
    `Everything in this section is limited to ${fiscalYearLabel}. It counts only the reporting periods in ` +
    "that year the ordinance has already been applied to, so amounts taken out in an earlier or later " +
    "year are no part of these figures."
  );
}

/**
 * Refuse a statement that covers nothing at all.
 *
 * Thrown rather than rendered empty. A document with an agency's name, a fiscal
 * year and no periods behind it is the shape somebody files and cites; refusing
 * to produce it is cheaper than explaining it later.
 */
function assertStatementCoverage(coverage: MeasureStatementCoverage): void {
  if (coverage.periodsIncluded.length === 0 && coverage.unreportedPeriods.length === 0) {
    throw new Error(
      "measure annual statement: no reporting period belongs to this fiscal year, so there is nothing to state"
    );
  }
}

const DOCUMENT_STYLES = `
  * { box-sizing: border-box; }
  body { max-width: 56rem; margin: 0 auto; padding: 2rem; font: 1rem/1.5 Georgia, 'Times New Roman', serif; color: #1a2330; overflow-wrap: anywhere; }
  header { border-bottom: 2px solid #1a2330; padding-bottom: 14px; margin-bottom: 18px; }
  .doc-title { font-size: 1.6em; line-height: 1.25; margin: 0; }
  .measure-name { font-size: 1.15em; margin: 4px 0 0; }
  .header-meta { margin: 8px 0 0; color: #44506a; }
  .header-meta span { display: inline-block; max-width: 100%; margin-right: 1em; }
  .coverage { border: 1px solid #1a2330; background: #f2f4f8; padding: 10px 14px; margin: 0 0 16px; }
  .prepared-note { border-left: 3px solid #44506a; background: #f7f8fb; padding: 8px 14px; margin: 0 0 20px; }
  h2 { font-size: 1.05em; color: #344560; margin: 0 0 8px; break-after: avoid; }
  section { margin-bottom: 1.5em; }
  table { width: 100%; border-collapse: collapse; font-size: .94em; margin: 12px 0; }
  th, td { padding: 7px; text-align: left; vertical-align: top; border-bottom: 1px solid #d3dae5; }
  thead th { background: #f2f4f8; color: #344560; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .cell-label { display: none; }
  .period, .rule-note { display: block; font-weight: normal; color: #44506a; }
  .undistributed { display: block; color: #8a3324; }
  .chain-figure { border-left: 3px solid #c6cdda; padding-left: 12px; margin: 0 0 12px; }
  .figure { font-size: 1.4em; font-weight: bold; margin: 0; break-after: avoid; }
  .figure-note { color: #44506a; margin: 3px 0 0; }
  .floor-flag, .staff-flag { display: inline-block; border: 1px solid currentColor; padding: 1px 6px; font-size: .85em; }
  .floor-flag { color: #8a3324; margin-left: 8px; font-size: .7em; vertical-align: middle; }
  .staff-flag, .note { color: #44506a; }
  .note { margin: 6px 0 0; }
  .empty, .undetermined { color: #44506a; font-style: italic; }
  .page-footer { padding: 10px 0; border-top: 1px solid #c6cdda; color: #44506a; font-size: .88em; }
  @media screen and (max-width: 42rem) {
    body { padding: 1rem; }
    table, tbody, tr, th[scope="row"] { display: block; }
    thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    tr { margin: 0 0 1rem; border: 1px solid #c6cdda; }
    th[scope="row"] { background: #f2f4f8; }
    td { display: grid; grid-template-columns: 34% minmax(0,1fr); gap: .5rem; }
    td:last-child { border: 0; }
    .cell-label { display: block; text-align: left; color: #344560; font-weight: bold; }
  }
  @page { margin: 14mm 15mm 24mm; }
  @media print {
    body { max-width: none; padding: 0; font-size: 10.5pt; }
    th, td { padding: 5px; }
    thead { display: table-header-group; }
    tr, .chain-figure, header, .coverage, .prepared-note { break-inside: avoid; }
    .page-footer { position: fixed; bottom: -16mm; left: 0; right: 0; margin: 0; font-size: 9pt; }
  }
`;

/** Preserve table roles when a narrow screen stacks each record. The first cell names the row.
 * Columns contain plain text. Callers escape every value in the formatted cell markup. */
function statementTable(
  name: string,
  columns: Array<[heading: string, amount?: boolean]>,
  rows: string[][]
): string {
  const headings = columns.map(([title, amount]) =>
    `<th role="columnheader" scope="col"${amount ? ' class="num"' : ""}>${esc(title)}</th>`
  ).join("");
  const body = rows.map((values) => {
    if (values.length !== columns.length) throw new Error("A statement row has an incomplete set of columns.");
    const cells = values.map((value, index) => {
      if (index === 0) return `<th role="rowheader" scope="row">${value}</th>`;
      const [title, amount] = columns[index];
      return `<td role="cell"${amount ? ' class="num"' : ""}><span class="cell-label" aria-hidden="true">${esc(title)}</span><span class="value">${value}</span></td>`;
    });
    return `<tr role="row">${cells.join("")}</tr>`;
  });
  return `<table role="table" aria-label="${esc(name)}">
    <thead role="rowgroup"><tr role="row">${headings}</tr></thead>
    <tbody role="rowgroup">${body.join("\n")}</tbody>
  </table>`;
}

/**
 * A headline figure and the sentence it may not be printed without.
 *
 * THE ONLY PLACE `coverageSentence` IS RENDERED in this document, which is what
 * keeps it from becoming optional. The division section below needs three
 * figures INSIDE a section of its own rather than as three sections, so the
 * body is split from its wrapper — a second copy of these four lines is exactly
 * how a figure eventually appears somewhere without its sentence.
 */
function figureBody(heading: string, figure: OversightFigure): string {
  return `
        <h2>${esc(heading)}</h2>
        <p class="figure">${esc(figure.amountText)}${
          figure.isFloor ? `<span class="floor-flag">At least this much</span>` : ""
        }</p>
        <p class="figure-note">${esc(figure.coverageSentence)}</p>`;
}

function figureBlock(heading: string, figure: OversightFigure): string {
  return `
      <section>${figureBody(heading, figure)}
      </section>`;
}

/**
 * WHAT THE ORDINANCE TOOK OUT AND KEPT BACK BEFORE THE REST WAS DIVIDED.
 *
 * The page's section, in the page's words, in the page's order: the scope
 * sentence, the explainer, the four figures in the order the arithmetic runs,
 * the clause table, the reserve table, and the sentence that says whether the
 * ordinance's headings add back up to what was left for them.
 *
 * The chain is four figures rather than a total and footnotes for the reason
 * the page gives: the two in the middle are the amounts that were missing from
 * this document, and a reader has to be able to see each as a number of its
 * own. TWO TABLES rather than one with a kind column, for the reason the page
 * gives as well: money taken out of the fund and money kept inside it are
 * different facts, and the reserve table carries a column the clause table has
 * no use for — which purpose the money was kept out of.
 */
function divisionSection(data: MeasureAnnualStatementData): string {
  const head = `
        <h2>${esc(MEASURE_OVERSIGHT_COPY.divisionHeading)}</h2>
        <p class="note">${esc(statementDivisionScopeSentence(data.fiscalYearLabel))}</p>
        <p class="note">${esc(MEASURE_OVERSIGHT_COPY.divisionExplainer)}</p>`;

  if (data.division.kind === "none") {
    return `
      <section>${head}
        <p class="empty">${esc(data.division.sentence)}</p>
      </section>`;
  }

  const chain = [
    [MEASURE_OVERSIGHT_COPY.divisionReceivedHeading, data.division.received],
    [MEASURE_OVERSIGHT_COPY.divisionTakenOutHeading, data.division.takenOut],
    [MEASURE_OVERSIGHT_COPY.divisionHeldBackHeading, data.division.heldBack],
    [MEASURE_OVERSIGHT_COPY.divisionLeftHeading, data.division.leftToDivide],
  ] as const;

  const copy = MEASURE_OVERSIGHT_COPY;
  const clauses = data.division.noClausesSentence
    ? `<p class="empty">${esc(data.division.noClausesSentence)}</p>`
    : statementTable(copy.divisionTakenOutHeading, [
        [copy.divisionClauseColumn], [copy.divisionAmountColumn, true], [copy.divisionNoteColumn],
      ], data.division.clauses.map((clause) => [
        esc(clause.label), esc(clause.amountText), clause.noteSentence ? esc(clause.noteSentence) : "",
      ]));

  const reserves = data.division.noReservesSentence
    ? `<p class="empty">${esc(data.division.noReservesSentence)}</p>`
    : statementTable(copy.divisionHeldBackHeading, [
        [copy.divisionReserveClauseColumn], [copy.divisionReserveAmountColumn, true],
        [copy.divisionReserveSourceColumn], [copy.divisionNoteColumn],
      ], data.division.reserves.map((reserve) => [
        esc(reserve.label), esc(reserve.amountText), esc(reserve.heldOutOfText),
        reserve.noteSentence ? esc(reserve.noteSentence) : "",
      ]));

  return `
      <section>${head}
        ${chain.map(([heading, figure]) => `<div class="chain-figure">${figureBody(heading, figure)}
        </div>`).join("")}
        ${clauses}
        ${reserves}
        <p class="note">${esc(data.division.settlementSentence)}</p>
      </section>`;
}

function categoriesSection(data: MeasureAnnualStatementData): string {
  const heading = MEASURE_OVERSIGHT_COPY.ordinanceHeading;
  if (!data.categories.length) {
    return `<section><h2>${esc(heading)}</h2>
      <p class="empty">No allocations or claims are recorded by purpose for this year.</p>
    </section>`;
  }
  const narratives = (data.narratives ?? []).map(({ periodLabel, text, linked }) => {
    const source = linked ? "Rule saved with the allocation" : "Rule recorded for the period";
    return `<p class="ordinance-text"><strong>${esc(periodLabel)}</strong> · ${source}<br />${esc(text)}</p>`;
  });
  const rows = data.categories.map((row) => [
    [
      row.periodLabel ? `<span class="period">${esc(row.periodLabel)}</span>` : "",
      esc(row.label),
      row.isStaffEntered ? `<span class="staff-flag">${esc(MEASURE_OVERSIGHT_COPY.staffEnteredBadge)}</span>` : "",
      row.ruleNote ? `<span class="rule-note">${esc(row.ruleNote)}</span>` : "",
      row.undistributedText ? `<strong class="undistributed">${esc(row.undistributedText)}</strong>` : "",
    ].filter(Boolean).join(" "),
    row.shareText ? esc(row.shareText) : '<span class="empty">Set out in the ordinance text</span>',
    row.setAsideText ? esc(row.setAsideText) : '<span class="empty">Nothing set aside on the record</span>',
    esc(row.claimedText),
  ]);
  return `<section>
    <h2>${esc(heading)}</h2>
    ${statementTable(heading, [["Purpose"], ["Share"], ["Set aside", true], ["Claimed against it", true]], rows)}
    ${narratives.join("")}
    ${data.hasStaffEnteredAmounts ? `<p class="note">${esc(MEASURE_OVERSIGHT_COPY.staffEnteredNote)}</p>` : ""}
  </section>`;
}

function recipientsSection(data: MeasureAnnualStatementData): string {
  const heading = MEASURE_OVERSIGHT_COPY.recipientsHeading;
  const rows = data.recipients.map((row) => [
    esc(row.name) + (row.kindLabel ? `<br /><span class="note">${esc(row.kindLabel)}</span>` : ""),
    `${esc(row.askedForText)}<br /><span class="note">${row.askedForCount} ${row.askedForCount === 1 ? "claim" : "claims"}</span>`,
    `${esc(row.paidText)}<br /><span class="note">${row.paidCount} paid</span>` +
      row.paidNotes.map((note) => `<br /><span class="note">${esc(note)}</span>`).join(""),
    row.waitingNotes.map((note) => `<span class="note">${esc(note)}</span>`).join("<br />") +
    (row.notCountedCount > 0
      ? `<br /><span class="note">${row.notCountedCount} not counted (being prepared, turned down or withdrawn)</span>`
      : ""),
  ]);
  return `<section>
    <h2>${esc(heading)}</h2>
    ${rows.length
      ? `<p class="note">${esc(MEASURE_OVERSIGHT_COPY.recipientPaymentNote)}</p>` +
        statementTable(heading, [["Who"], ["Asked for", true], ["Paid", true], ["Awaiting decision or payment"]], rows)
      : `<p class="empty">${esc(noClaimsSentence(data.fiscalYearLabel))}</p>`}
  </section>`;
}

function moeSection(data: MeasureAnnualStatementData): string {
  const heading = MEASURE_OVERSIGHT_COPY.moeHeading;
  const rows = data.moe.rows.map((row) => [
    esc(row.recipientName),
    esc(row.fiscalYearLabel),
    row.requiredText ? esc(row.requiredText) : '<span class="empty">Not recorded</span>',
    row.reportedText ? esc(row.reportedText) : '<span class="empty">Not recorded</span>',
    row.notDeterminedSentence
      ? `<span class="undetermined">${esc(MEASURE_OVERSIGHT_COPY.notDeterminedLabel)}: ${esc(row.notDeterminedSentence)}</span>`
      : row.isShortfall
        ? `Spent ${esc(row.differenceText ?? "")} less than required`
        : `Spent ${esc(row.differenceText ?? "")} more than required`,
  ]);
  return `<section>
    <h2>${esc(heading)}</h2>
    <p class="note">${esc(MEASURE_OVERSIGHT_COPY.moeExplainer)}</p>
    ${rows.length
      ? statementTable(heading, [["Who"], ["Year"], ["Required", true], ["Spent", true], ["Result"]], rows)
      : ""}
    <p class="${rows.length ? "note" : "empty"}">${esc(data.moe.summarySentence)}</p>
  </section>`;
}

/**
 * Build the complete annual statement as one self-contained HTML string.
 *
 * Pure: data in, markup out, no I/O and no clock — `generatedOnText` is given
 * by the caller so the same inputs always produce the same document, which is
 * what makes a statement two people printed on different days comparable.
 */
export function buildMeasureAnnualStatementHtml(data: MeasureAnnualStatementData): string {
  assertStatementCoverage(data.coverage);

  const meta = [
    data.rateLabel,
    data.ordinanceReference,
    `Prepared ${data.generatedOnText}`,
  ].filter((part): part is string => Boolean(part));

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex, nofollow" />
    <title>${esc(STATEMENT_DOCUMENT_TITLE)} ${esc(data.fiscalYearLabel)}: ${esc(data.measureTitle)}</title>
    <style>${DOCUMENT_STYLES}</style>
  </head>
  <body>
    <header>
      <h1 class="doc-title">${esc(STATEMENT_DOCUMENT_TITLE)} · ${esc(data.fiscalYearLabel)}</h1>
      <p class="measure-name">${esc(data.measureTitle)}${
        data.agencyName ? `, ${esc(data.agencyName)}` : ""
      }</p>
      <p class="header-meta">${meta.map((part) => `<span>${esc(part)}</span>`).join("")}</p>
    </header>

    <main>
    <p class="coverage">${esc(statementCoverageSentence(data.coverage, data.fiscalYearLabel))}</p>
    <p class="prepared-note">${esc(STATEMENT_PREPARED_NOTE)}</p>
${figureBlock(MEASURE_OVERSIGHT_COPY.receiptsHeading, data.received)}
${figureBlock("What cities and districts asked for", data.askedFor)}
${figureBlock("What the fund paid out", data.paidOut)}
${divisionSection(data)}
${categoriesSection(data)}
${recipientsSection(data)}
${moeSection(data)}

    </main>
    <footer class="page-footer">${esc(STATEMENT_FOOTER_NOTE)}</footer>
  </body>
</html>`;
}
