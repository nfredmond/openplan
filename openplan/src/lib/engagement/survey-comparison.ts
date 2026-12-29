import { SMALL_GROUP_MINIMUM } from "./demographics";
import { readSurveyVisibilityCondition, resolveSurveyVisibility } from "./survey";
import type { SavedSurveyQuestion } from "./survey-responses";

/** A saved survey definition that approved responses arrived under. */
export type SurveyComparisonVersion = { id: string; created_at?: string | null; questions: SavedSurveyQuestion[] };

export type SurveyComparisonResponse = { answers: { question_id: string | null; answer_json: unknown }[] };

/**
 * Counts only. `null` is a number the table hides, and it never leaves the server.
 *
 * WHO THE HIDING IS FOR. This table and the result cards sit on one staff page,
 * and staff there can open every response, so nothing on it is hidden from
 * them. The cards keep each answer's exact count because reviewing responses
 * needs it, and a count for one question ties no two answers of one person
 * together. This table does: it is the piece that gets printed, shared or
 * copied into a report, so it hides every number under the minimum, totals
 * included, for a reader who has only the table. The cells where two answers
 * meet must also hold for a reader who has the cards beside it. `hideSmallCells`
 * proves that for questions every response could answer freely. It cannot for
 * a pair tied by a show-when rule (`linked`), so no table is made for one.
 */
export type SurveyComparison =
  | { state: "withheld" }
  | { state: "linked" }
  | {
      state: "shown";
      responses: number;
      hidden: boolean;
      columns: { label: string; total: number | null }[];
      rows: { label: string; total: number | null; cells: (number | null)[] }[];
    };

/** The questions of a saved version that can be compared: one choice each. */
export function comparableQuestions(version: Pick<SurveyComparisonVersion, "questions">): SavedSurveyQuestion[] {
  return version.questions.filter((question) => question.question_type === "single_choice");
}

/**
 * What the page address asks to compare. Everything is looked up in the saved
 * versions, so an address can only ever name a real pair from one version.
 * `row` and `column` start as the first two questions; only a valid address
 * makes the pair `chosen`.
 */
export function readComparisonChoice(
  versions: SurveyComparisonVersion[],
  query: Record<string, string | string[] | undefined>
) {
  const { compareVersion, compareRow, compareColumn } = query;
  const named = versions.find((version) => version.id === compareVersion);
  const version = named ?? versions[0];
  if (!version) return null;
  const questions = comparableQuestions(version);
  const row = questions.find((question) => question.id === compareRow);
  const column = questions.find((question) => question.id === compareColumn && question !== row);
  const chosen = Boolean(named && row && column);
  const shownRow = row ?? questions.find((question) => question !== column)!;
  return {
    version,
    row: shownRow,
    column: column ?? questions.find((question) => question !== shownRow)!,
    chosen,
    problem: !chosen && Boolean(compareVersion || compareRow || compareColumn),
  };
}

/** The two questions, and every earlier question that decides whether they were asked. */
export function comparisonQuestionIds(version: SurveyComparisonVersion, pair: SavedSurveyQuestion[]): string[] {
  const needed = new Set<string>();
  const add = (question: SavedSurveyQuestion | undefined) => {
    if (!question || needed.has(question.id)) return;
    needed.add(question.id);
    const condition = readSurveyVisibilityCondition(question.config_json);
    if (condition) add(version.questions.find((saved) => saved.id === condition.question_id));
  };
  pair.forEach(add);
  return [...needed];
}

/**
 * Whether a show-when rule ties the two questions together: one decides whether
 * the other is asked, or one earlier answer decides both.
 *
 * Such a pair has cells no response can be in. Of 20 people, 10 say yes and
 * only they get the follow-up; if one of them picks X, the X count on its card
 * is the hidden "yes and X" cell, because nobody who said no could pick X.
 * Hiding more cells does not help: the hiding rests on a hidden count being
 * able to sit in another cell, and here the reader knows it cannot.
 */
export function comparisonIsLinked(version: SurveyComparisonVersion, row: SavedSurveyQuestion, column: SavedSurveyQuestion): boolean {
  const deciders = new Set(comparisonQuestionIds(version, [row]));
  return comparisonQuestionIds(version, [column]).some((id) => deciders.has(id));
}

const OTHER = "other";
const SKIPPED = "skipped";
const NOT_ASKED = "not_asked";
const UNAVAILABLE = "unavailable";

/** Where each response stands on a question: a choice, or why there is none. */
function placeResponse(version: SurveyComparisonVersion, response: SurveyComparisonResponse) {
  const answers: Record<string, unknown> = {};
  const removed = new Set<string>();
  for (const { question_id, answer_json } of response.answers) {
    if (!question_id) continue;
    if (answer_json && typeof answer_json === "object" && "reviewed_redaction" in answer_json) removed.add(question_id);
    else answers[question_id] = answer_json;
  }
  const { visible } = resolveSurveyVisibility(
    version.questions.map((question) => ({ ...question, config: question.config_json })),
    answers
  );
  return (question: SavedSurveyQuestion): string => {
    const answer = answers[question.id] as { option_id?: unknown; other_text?: unknown } | undefined;
    if (answer) {
      if (question.options?.some((option) => option.id === answer.option_id)) return answer.option_id as string;
      return typeof answer.other_text === "string" ? OTHER : UNAVAILABLE;
    }
    // A reviewer removed this answer, or one that decided whether it was asked.
    if (comparisonQuestionIds(version, [question]).some((id) => removed.has(id))) return UNAVAILABLE;
    return visible.has(question.id) ? SKIPPED : NOT_ASKED;
  };
}

/**
 * Which numbers of a table must be hidden, with the totals as its last row and
 * column, or null when hiding cannot protect it. The grand total is always shown.
 *
 * Every number under the minimum is hidden. Each hidden number then has to be
 * able to be something else. `move` finds another table with the same visible
 * numbers by shifting one response around a loop of cells, one up and the next
 * down, and hides every cell on that loop. It takes the loop that hides the
 * fewest and smallest new numbers, and repeats until a small count could be a
 * count at the minimum. Anyone reading the visible numbers is left with all of
 * those tables, so no subtraction settles on one.
 *
 * Cells inside the table use loops that leave every total alone, because the
 * result cards on the same page show how many chose each answer.
 */
export function hideSmallCells(counts: number[][]): boolean[][] | null {
  const R = counts.length;
  const C = counts[0]?.length ?? 0;
  const table = [...counts.map((row) => [...row, sum(row)]), Array.from({ length: C }, (_, c) => sum(counts.map((row) => row[c])))];
  const all = sum(table[R]);
  table[R].push(all);
  if (all < SMALL_GROUP_MINIMUM) return null;
  const isCorner = (r: number, c: number) => r === R && c === C;
  const hidden = table.map((row, r) => row.map((count, c) => count < SMALL_GROUP_MINIMUM && !isCorner(r, c)));

  /** Move one response so that cell (r0, c0) changes by `by`. False when nothing else can absorb it. */
  const move = (at: number[][], r0: number, c0: number, by: 1 | -1, useTotals: boolean): boolean => {
    // Rows are nodes 0..R and columns R+1..R+1+C. Crossing a cell from its row
    // to its column raises it, and back lowers it. A total sits on the other
    // side of its own sum, so for totals the two directions swap.
    const rises = (r: number, c: number, fromRow: boolean) => (r === R) !== (c === C) ? !fromRow : fromRow;
    const startsAtRow = rises(r0, c0, false) === (by === 1);
    const start = startsAtRow ? r0 : R + 1 + c0;
    const end = startsAtRow ? R + 1 + c0 : r0;
    const cost = Array<number>(R + C + 2).fill(Infinity);
    const via = Array<number>(R + C + 2).fill(-1);
    const done = new Set<number>();
    cost[start] = 0;
    for (;;) {
      let node = -1;
      for (let n = 0; n < cost.length; n += 1) if (!done.has(n) && cost[n] < (cost[node] ?? Infinity)) node = n;
      if (node === -1) return false;
      if (node === end) break;
      done.add(node);
      const fromRow = node <= R;
      for (let i = 0; i <= (fromRow ? C : R); i += 1) {
        const [r, c] = fromRow ? [node, i] : [i, node - R - 1];
        if (isCorner(r, c) || (r === r0 && c === c0) || (!useTotals && (r === R || c === C))) continue;
        if (!rises(r, c, fromRow) && at[r][c] === 0) continue;
        const next = fromRow ? R + 1 + i : i;
        const reached = cost[node] + (hidden[r][c] ? 0 : all + 1 + table[r][c]);
        if (reached < cost[next]) { cost[next] = reached; via[next] = node; }
      }
    }
    for (let node = end; node !== start; node = via[node]) {
      const fromRow = via[node] <= R;
      const [r, c] = fromRow ? [via[node], node - R - 1] : [node, via[node] - R - 1];
      at[r][c] += rises(r, c, fromRow) ? 1 : -1;
      hidden[r][c] = true;
    }
    at[r0][c0] += by;
    return true;
  };

  const protect = (r: number, c: number, useTotals: boolean): boolean => {
    const at = table.map((row) => [...row]);
    while (at[r][c] < SMALL_GROUP_MINIMUM && move(at, r, c, 1, useTotals));
    return at[r][c] > table[r][c] || (table[r][c] > 0 && move(at, r, c, -1, useTotals));
  };
  for (const useTotals of [false, true]) {
    for (let r = 0; r <= R; r += 1) {
      for (let c = 0; c <= C; c += 1) {
        if (isCorner(r, c) || table[r][c] >= SMALL_GROUP_MINIMUM || (r === R || c === C) !== useTotals) continue;
        if (!protect(r, c, useTotals)) return null;
      }
    }
  }
  return hidden;
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/**
 * One table of approved responses to one saved version. Each response is one
 * count, whatever it answered. The hidden cells are decided with the earlier
 * question as the rows, whichever way round the planner asked, so turning the
 * table over cannot show a number the first view hid.
 */
export function compareSurveyQuestions(
  version: SurveyComparisonVersion,
  row: SavedSurveyQuestion,
  column: SavedSurveyQuestion,
  responses: SurveyComparisonResponse[]
): SurveyComparison {
  if (comparisonIsLinked(version, row, column)) return { state: "linked" };
  const turned = version.questions.indexOf(row) > version.questions.indexOf(column);
  const pair = turned ? [column, row] : [row, column];
  const places = responses.map((response) => pair.map(placeResponse(version, response)));
  const [rows, columns] = pair.map((question, side) => {
    const used = new Map<string, number>();
    for (const place of places) used.set(place[side], (used.get(place[side]) ?? 0) + 1);
    return [
      ...(question.options ?? []).map(({ id, label }) => ({ id, label })),
      ...[
        { id: OTHER, label: "Other" },
        { id: SKIPPED, label: "Skipped" },
        { id: NOT_ASKED, label: "Not asked" },
        { id: UNAVAILABLE, label: "Answer unavailable" },
      ].filter(({ id }) => used.has(id)),
    ].map((line) => ({ ...line, total: used.get(line.id) ?? 0 }));
  });
  // An answer nobody gave is a line of zeros: there is no group in it to hide,
  // and no hidden count can be moved into it.
  const [usedRows, usedColumns] = [rows, columns].map((lines) => lines.filter((line) => line.total > 0));
  const counts = usedRows.map((a) => usedColumns.map((b) => places.filter(([x, y]) => x === a.id && y === b.id).length));
  const mask = hideSmallCells(counts);
  if (!mask) return { state: "withheld" };

  type Line = (typeof rows)[number];
  const total = (line: Line, used: Line[], hides: (index: number) => boolean) =>
    line.total > 0 && hides(used.indexOf(line)) ? null : line.total;
  const rowTotals = rows.map((line) => ({ label: line.label, total: total(line, usedRows, (i) => mask[i][usedColumns.length]) }));
  const columnTotals = columns.map((line) => ({ label: line.label, total: total(line, usedColumns, (i) => mask[usedRows.length][i]) }));
  const cell = (a: Line, b: Line) => {
    if (!a.total || !b.total) return 0;
    const [i, j] = [usedRows.indexOf(a), usedColumns.indexOf(b)];
    return mask[i][j] ? null : counts[i][j];
  };
  return {
    state: "shown",
    responses: responses.length,
    hidden: mask.some((line) => line.includes(true)),
    columns: turned ? rowTotals : columnTotals,
    rows: turned
      ? columnTotals.map((line, j) => ({ ...line, cells: rows.map((a) => cell(a, columns[j])) }))
      : rowTotals.map((line, i) => ({ ...line, cells: columns.map((b) => cell(rows[i], b)) })),
  };
}
