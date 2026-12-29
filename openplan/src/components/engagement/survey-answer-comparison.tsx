import { Button } from "@/components/ui/button";
import { comparableQuestions, type readComparisonChoice, type SurveyComparison, type SurveyComparisonVersion } from "@/lib/engagement/survey-comparison";
import { formatWorkspaceRecordTime, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { pctText } from "./survey-results-panel";

const SELECT_CLASS = "mt-1 block h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm";
// Stays in view while the counts scroll sideways, over a solid background.
const ROW_LABEL_CLASS = "sticky left-0 min-w-32 bg-card p-2 text-left [overflow-wrap:anywhere]";

function countText(count: number | null): string {
  return count === null ? "Hidden" : String(count);
}

/**
 * How people who gave one answer answered another question. The choice lives in
 * the page address. The server counts; this only draws counts it was given.
 */
export function SurveyAnswerComparison({
  action,
  query,
  versions,
  choice,
  result,
  waitingForReviewCount,
  isOpen,
  calendar,
}: {
  action: string;
  /** The rest of the page address, kept when a new comparison opens. */
  query: Record<string, string | string[] | undefined>;
  versions: SurveyComparisonVersion[];
  choice: NonNullable<ReturnType<typeof readComparisonChoice>>;
  result: { comparison: SurveyComparison | null } | null;
  /** Null when it could not be read. */
  waitingForReviewCount: number | null;
  isOpen: boolean;
  calendar: WorkspaceCalendar | null;
}) {
  const { version, row, column } = choice;
  const table = result?.comparison;
  const saved = (item: SurveyComparisonVersion) => formatWorkspaceRecordTime(item.created_at, calendar);
  const questionSelect = (name: string, label: string, selected: string) => (
    <label className="min-w-0 text-sm font-medium">
      {label}
      <select key={selected} name={name} defaultValue={selected} className={SELECT_CLASS}>
        {comparableQuestions(version).map((question) => <option key={question.id} value={question.id}>{question.prompt}</option>)}
      </select>
    </label>
  );

  return (
    <article id="compare-answers" className="module-section-surface min-w-0 scroll-mt-24 space-y-4">
      <h2 className="module-section-title">Compare two questions</h2>
      <form action={action} method="get" className="grid gap-3 sm:grid-cols-2 print:hidden">
        {Object.entries(query).map(([name, value]) =>
          typeof value === "string" && !name.startsWith("compare") ? <input key={name} type="hidden" name={name} value={value} /> : null
        )}
        {versions.length > 1 ? (
          <label className="min-w-0 text-sm font-medium sm:col-span-2">
            Survey version
            <select key={version.id} name="compareVersion" defaultValue={version.id} className={SELECT_CLASS}>
              {versions.map((item) => <option key={item.id} value={item.id}>Saved {saved(item)}</option>)}
            </select>
          </label>
        ) : <input type="hidden" name="compareVersion" value={version.id} />}
        {questionSelect("compareRow", "Rows", row.id)}
        {questionSelect("compareColumn", "Columns", column.id)}
        <Button type="submit" variant="outline" className="w-fit">Compare</Button>
      </form>
      {choice.problem ? <p role="alert" className="text-sm">Choose two different questions from the same survey version.</p> : null}
      {result && !table ? <p className="text-sm">The answers could not be read. Reload to try again.</p> : null}
      {table && table.state !== "linked" ? (
        <p className="text-sm text-muted-foreground">
          {isOpen ? "The survey is still open. " : ""}
          {waitingForReviewCount === null
            ? "The number of responses waiting for review could not be read."
            : `${waitingForReviewCount} ${waitingForReviewCount === 1 ? "response" : "responses"} waiting for review.`}
        </p>
      ) : null}
      {table?.state === "withheld" ? <p className="text-sm">This table would reveal small groups, so it is not shown.</p> : null}
      {table?.state === "linked" ? (
        <p className="text-sm">A show-when rule links these questions, so this table could reveal small groups and is not shown.</p>
      ) : null}
      {table?.state === "shown" ? (
        <div className="min-w-0 space-y-2">
          {/* Outside the scrolling area, so they wrap on a phone. The table is named by both. */}
          <div className="text-sm [overflow-wrap:anywhere]">
            <p id="compare-answers-heading" className="font-semibold">{row.prompt} × {column.prompt}</p>
            <p id="compare-answers-note">
              {table.responses} approved responses to the survey saved {saved(version)}. Percentages are shares of each row.
              {table.hidden ? " Small groups are hidden." : ""}
            </p>
          </div>
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Answer comparison">
            <table aria-labelledby="compare-answers-heading" aria-describedby="compare-answers-note" className="w-full text-right text-sm">
              <thead>
                <tr>
                  <th scope="col" className={ROW_LABEL_CLASS}>Answer</th>
                  {table.columns.map((item, index) => <th key={index} scope="col" className="min-w-24 p-2 break-words">{item.label}</th>)}
                  <th scope="col" className="p-2">All</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {table.rows.map((item, index) => (
                  <tr key={index} className="border-t border-border">
                    <th scope="row" className={ROW_LABEL_CLASS}>{item.label}</th>
                    {item.cells.map((count, at) => (
                      <td key={at} className="whitespace-nowrap p-2">
                        {countText(count)}{count !== null && item.total ? ` · ${pctText(count / item.total)}` : ""}
                      </td>
                    ))}
                    <td className="p-2">{countText(item.total)}</td>
                  </tr>
                ))}
                <tr className="border-t border-border">
                  <th scope="row" className={ROW_LABEL_CLASS}>All</th>
                  {table.columns.map((item, index) => <td key={index} className="p-2">{countText(item.total)}</td>)}
                  <td className="p-2">{table.responses}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </article>
  );
}
