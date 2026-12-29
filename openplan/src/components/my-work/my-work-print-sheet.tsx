"use client";

import { useSyncExternalStore } from "react";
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

function SheetTable({ heading, rows, dated }: { heading: string; rows: readonly WeekAheadRow[]; dated: boolean }) {
  return (
    <section>
      <h2>{heading}</h2>
      {rows.length === 0 ? (
        <p>None listed.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">Item</th>
              <th scope="col">Project</th>
              <th scope="col">Who</th>
              {dated ? <th scope="col">Due</th> : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>
                <td>{row.title}</td>
                <td>{row.project ?? ""}</td>
                <td>{row.who ?? ""}</td>
                {dated ? <td>{row.due ?? ""}</td> : null}
              </tr>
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
              <h1>Week ahead</h1>
              <p>{[workspaceName, sheet.today, scopeLabel].filter(Boolean).join(" · ")}</p>
              <SheetTable heading="Overdue" rows={sheet.overdue} dated />
              {sheet.draftsPastDate.length > 0 ? <SheetTable heading={DRAFT_DATE_PASSED} rows={sheet.draftsPastDate} dated /> : null}
              <SheetTable heading={`Due in the next ${sheet.days} days`} rows={sheet.dueSoon} dated />
              <SheetTable heading={MY_WORK_BLOCK_HEADINGS.blocked_projects} rows={sheet.blocked} dated={false} />
              <SheetTable heading={MY_WORK_BLOCK_HEADINGS.needs_review} rows={sheet.reviews} dated={false} />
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
