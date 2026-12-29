"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { PrintButton } from "@/components/ui/print-button";
import { MY_WORK_BLOCK_HEADINGS } from "@/lib/my-work/types";
import { DRAFT_DATE_PASSED } from "@/lib/work/deadlines";
// Types only: the module reads through server code.
import type { WeekAheadRow, WeekAheadSheet } from "@/lib/my-work/week-ahead";

/**
 * The Print button on My Work, and the sheet it prints.
 *
 * The sheet is rendered straight under `<body>`, not inside the page. The app
 * surface is fixed and clips its content, so anything printed from inside it
 * stops at the first screen. Under `<body>` it flows onto as many pages as it
 * needs, and the print rules in `globals.css` hide everything else.
 *
 * On screen the sheet is `display: none`, so it is not shown and a screen
 * reader does not read every item twice.
 */

const subscribeNever = () => () => {};

type Column = [heading: string, value: (row: WeekAheadRow) => ReactNode];

const DATED: Column[] = [
  ["Item", (row) => row.title], ["Date for", (row) => row.about], ["Project", (row) => row.project], ["Who", (row) => row.who], ["Due", (row) => row.due],
];
const UNDATED: Column[] = [
  ["Item", (row) => row.title], ["Status", (row) => <span>{row.about}</span>], ["Project", (row) => row.project], ["Who", (row) => row.who],
];
const BLOCKED: Column[] = [["Project", (row) => row.title], ["Reason", (row) => <span>{row.about}</span>]];
const REVIEWS: Column[] = [
  ["Item", (row) => row.title], ["Waiting on", (row) => <span>{row.about}</span>], ["Project", (row) => row.project], ["Who", (row) => row.who],
];

function SheetTable({ heading, rows, columns }: { heading: string; rows: readonly WeekAheadRow[]; columns: readonly Column[] }) {
  return (
    <section>
      <h2>{heading}</h2>
      {rows.length === 0 ? (
        <p>None listed.</p>
      ) : (
        <table>
          <thead>
            <tr>{columns.map(([name]) => <th key={name} scope="col">{name}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>{columns.map(([name, value]) => <td key={name}>{value(row)}</td>)}</tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export function MyWorkPrintSheet({
  sheet,
  workspaceName,
  scopeLabel,
  readFailureSummary,
}: {
  sheet: WeekAheadSheet;
  workspaceName: string | null;
  scopeLabel: string;
  /** The page's read-failure sentence, printed so a failed read is not a clear week. */
  readFailureSummary: string | null;
}) {
  // False while the server renders, where there is no `<body>` to render into.
  const inBrowser = useSyncExternalStore(subscribeNever, () => true, () => false);

  return (
    <>
      <PrintButton />
      {inBrowser
        ? createPortal(
            <div className="my-work-print-sheet" data-testid="my-work-print-sheet">
              <h1>Next {sheet.days} days</h1>
              <p>{[workspaceName, sheet.today, scopeLabel].filter(Boolean).join(" · ")}</p>
              <SheetTable heading="Overdue" rows={sheet.overdue} columns={DATED} />
              {sheet.draftsPastDate.length > 0 ? <SheetTable heading={DRAFT_DATE_PASSED} rows={sheet.draftsPastDate} columns={DATED} /> : null}
              <SheetTable heading={`Due in the next ${sheet.days} days`} rows={sheet.dueSoon} columns={DATED} />
              <SheetTable heading={MY_WORK_BLOCK_HEADINGS.undated} rows={sheet.undated} columns={UNDATED} />
              <SheetTable heading={MY_WORK_BLOCK_HEADINGS.blocked_projects} rows={sheet.blocked} columns={BLOCKED} />
              <SheetTable heading={MY_WORK_BLOCK_HEADINGS.needs_review} rows={sheet.reviews} columns={REVIEWS} />
              {sheet.departedWorkLeftOut ? <p>Work left by people who have left the team is not listed.</p> : null}
              {sheet.mayBeMissing ? <p>{sheet.mayBeMissing}</p> : null}
              {sheet.sourceUnavailable ? <p>Some work is not set up in this copy of OpenPlan and is not listed.</p> : null}
              {readFailureSummary ? <p>{readFailureSummary}</p> : null}
            </div>,
            document.body
          )
        : null}
    </>
  );
}
