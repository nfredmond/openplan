import { describe, expect, it } from "vitest";
import {
  compareSurveyQuestions,
  hideSmallCells,
  readComparisonChoice,
  type SurveyComparisonVersion,
} from "@/lib/engagement/survey-comparison";

const add = (values: number[]) => values.reduce((a, b) => a + b, 0);
const withTotals = (counts: number[][]) => {
  const rows = counts.map((row) => [...row, add(row)]);
  return [...rows, rows[0].map((_, c) => add(rows.map((row) => row[c])))];
};

/**
 * What a reader could work out: every table of whole numbers that agrees with
 * everything shown. Returns the hidden cells that are the same in all of them.
 */
function workedOut(counts: number[][], mask: boolean[][], knowsTotals = false): string[] {
  const full = withTotals(counts);
  const [R, C] = [counts.length, counts[0].length];
  const all = full[R][C];
  const shown = (r: number, c: number) => !mask[r][c] || (knowsTotals && (r === R || c === C));
  const seen = new Map<string, Set<number>>();
  const trial = counts.map((row) => row.map(() => 0));
  const fill = (cell: number, left: number) => {
    const [r, c] = [Math.floor(cell / C), cell % C];
    if (c === 0 && r > 0 && shown(r - 1, C) && add(trial[r - 1]) !== full[r - 1][C]) return;
    if (r === R) {
      if (left) return;
      const totals = withTotals(trial);
      for (let j = 0; j < C; j += 1) if (shown(R, j) && totals[R][j] !== full[R][j]) return;
      totals.forEach((row, i) => row.forEach((value, j) => {
        const key = `${i},${j}`;
        seen.set(key, (seen.get(key) ?? new Set()).add(value));
      }));
      return;
    }
    const [from, to] = shown(r, c) ? [counts[r][c], Math.min(counts[r][c], left)] : [0, left];
    for (let value = from; value <= to; value += 1) {
      trial[r][c] = value;
      fill(cell + 1, left - value);
    }
  };
  fill(0, all);
  return [...seen].filter(([key, values]) => {
    const [r, c] = key.split(",").map(Number);
    return !shown(r, c) && values.size === 1;
  }).map(([key]) => key);
}

describe("hideSmallCells", () => {
  it("leaves no hidden number that the rest of the table gives away", () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    let partly = 0;
    for (let run = 0; run < 60; run += 1) {
      const [R, C] = [2 + random(2), 2 + random(2)];
      const counts = Array.from({ length: R }, () => Array.from({ length: C }, () => random(4) ? random(4) : 0));
      counts[random(R)][random(C)] += 5;
      counts[random(R)][random(C)] += 5;
      const used = counts.filter((row) => add(row) > 0);
      const kept = used[0].map((_, c) => c).filter((c) => add(used.map((row) => row[c])) > 0);
      const table = used.map((row) => kept.map((c) => row[c]));
      if (table.length < 2 || kept.length < 2 || add(table.flat()) > 20) continue;
      const mask = hideSmallCells(table)!;
      expect(mask, JSON.stringify(table)).not.toBeNull();
      withTotals(table).forEach((row, r) => row.forEach((count, c) => {
        if (count < 5) expect(mask[r][c], JSON.stringify(table)).toBe(true);
      }));
      expect(workedOut(table, mask), JSON.stringify(table)).toEqual([]);
      // The result cards show how many chose each answer, so small cells hold up against those too.
      const small = new Set(table.flatMap((row, r) => row.flatMap((count, c) => (count < 5 ? [`${r},${c}`] : []))));
      expect(workedOut(table, mask, true).filter((key) => small.has(key)), JSON.stringify(table)).toEqual([]);
      if (mask.some((row, r) => r < R && row.slice(0, -1).includes(false))) partly += 1;
    }
    expect(partly).toBeGreaterThan(0);
  });

  it("would fail that check if only the small cells were hidden", () => {
    const counts = [[8, 3], [6, 7]];
    const onlySmall = withTotals(counts).map((row) => row.map((count) => count < 5));
    expect(workedOut(counts, onlySmall)).toEqual(["0,1"]);
  });

  it("hides as little as it can and keeps the rest", () => {
    const mask = hideSmallCells([[30, 3, 20], [25, 12, 40], [18, 22, 9]])!;
    // The small cell, one more in its row and column, and the corner that joins them.
    expect(mask.flat().filter(Boolean)).toHaveLength(4);
    expect(mask[0][1]).toBe(true);
    expect(hideSmallCells([[30, 5], [25, 12]])!.flat()).not.toContain(true);
  });

  it("does not leave one or two people as the only thing hidden in a row", () => {
    // Hiding only the two ones would say that two of twenty chose one of them.
    expect(hideSmallCells([[18, 1, 1], [20, 20, 20]])![0][0]).toBe(true);
  });

  it("gives up only when nothing can protect the table", () => {
    expect(hideSmallCells([[2, 2]])).toBeNull();
    expect(hideSmallCells([[9], [3]])).toBeNull();
    expect(hideSmallCells([])).toBeNull();
    expect(hideSmallCells([[9, 3], [0, 6]])).not.toBeNull();
  });
});

// A condition can only name a real question id.
const TRAVEL = "10000000-0000-4000-8000-000000000001";
const question = (id: string, options: string[], config: Record<string, unknown> = {}) => ({
  id, question_type: "single_choice", prompt: `${id}?`, config_json: config,
  options: options.map((option) => ({ id: `${id}-${option}`, label: option })),
});
const version = {
  id: "v2",
  questions: [
    question(TRAVEL, ["Bus", "Car"]),
    question("wait", ["Short", "Long"], { visible_when: { question_id: TRAVEL, operator: "equals", value: `${TRAVEL}-Bus` } }),
    { id: "why", question_type: "free_text", prompt: "Why?", config_json: {}, options: [] },
    question("want", ["Shelters", "Lanes", "Ferries"], { allow_other: true }),
  ],
} as unknown as SurveyComparisonVersion;
const [travel, wait, , want] = version.questions;
const people = (count: number, given: Record<string, unknown>) =>
  Array.from({ length: count }, () => ({
    answers: Object.entries(given).map(([question_id, value]) => ({
      question_id, answer_json: typeof value === "string" ? { option_id: `${question_id}-${value}` } : value,
    })),
  }));

describe("compareSurveyQuestions", () => {
  it("counts each response once and keeps skipped, not asked, other and removed answers apart", () => {
    const table = compareSurveyQuestions(version, wait, want, [
      ...people(6, { [TRAVEL]: "Bus", wait: "Short", want: "Shelters" }),
      ...people(7, { [TRAVEL]: "Bus", wait: "Long", want: "Shelters" }),
      ...people(8, { [TRAVEL]: "Bus", want: "Shelters" }),
      ...people(9, { [TRAVEL]: "Car", want: "Shelters" }),
      ...people(10, { [TRAVEL]: { reviewed_redaction: "gone" }, want: "Shelters" }),
      ...people(11, { [TRAVEL]: "Car", want: { other_text: "private words" } }),
      ...people(12, { [TRAVEL]: "Car" }),
    ]);
    if (table.state !== "shown") throw new Error("withheld");
    expect(table.responses).toBe(63);
    expect(table.columns.map((column) => [column.label, column.total])).toEqual([
      ["Shelters", 40], ["Lanes", 0], ["Ferries", 0], ["Other", 11], ["Skipped", 12],
    ]);
    expect(table.rows.map((row) => [row.label, row.total])).toEqual([
      ["Short", 6], ["Long", 7], ["Skipped", 8], ["Not asked", 32], ["Answer unavailable", 10],
    ]);
    expect(table.hidden).toBe(true);
    expect(JSON.stringify(table)).not.toContain("private words");
  });

  it("shows every count when no group is small, and hides the same people whichever way round it is", () => {
    const large = [...people(6, { [TRAVEL]: "Bus", want: "Shelters" }), ...people(9, { [TRAVEL]: "Bus", want: "Lanes" }),
      ...people(7, { [TRAVEL]: "Car", want: "Shelters" }), ...people(5, { [TRAVEL]: "Car", want: "Lanes" })];
    expect(compareSurveyQuestions(version, travel, want, large)).toMatchObject({
      hidden: false, rows: [{ cells: [6, 9, 0], total: 15 }, { cells: [7, 5, 0], total: 12 }],
    });
    const small = [...large, ...large, ...people(3, { [TRAVEL]: "Bus", want: "Ferries" }), ...people(30, { [TRAVEL]: "Car", want: "Ferries" })];
    const [one, other] = [compareSurveyQuestions(version, travel, want, small), compareSurveyQuestions(version, want, travel, small)];
    if (one.state !== "shown" || other.state !== "shown") throw new Error("withheld");
    expect(one.rows[0].cells[2]).toBeNull();
    expect(one.rows.some((row) => row.cells.some((count) => count !== null))).toBe(true);
    expect(other.rows.map((row) => row.cells)).toEqual([0, 1, 2].map((c) => one.rows.map((row) => row.cells[c])));
    expect(other.columns).toEqual(one.rows.map(({ label, total }) => ({ label, total })));
  });

  it("hides the same cells when the rows and columns are swapped, even where another cell would have done", () => {
    const letters = ["a", "b", "c"];
    const plain = { id: "v3", questions: [question("one", letters), question("two", letters)] } as unknown as SurveyComparisonVersion;
    const [one, two] = plain.questions;
    const given = [[10, 1, 8], [7, 11, 9], [6, 12, 9]].flatMap((row, r) =>
      row.flatMap((count, c) => people(count, { one: letters[r], two: letters[c] })));
    const [first, swapped] = [compareSurveyQuestions(plain, one, two, given), compareSurveyQuestions(plain, two, one, given)];
    if (first.state !== "shown" || swapped.state !== "shown") throw new Error("withheld");
    expect(swapped.rows.map((row) => row.cells)).toEqual([0, 1, 2].map((c) => first.rows.map((row) => row.cells[c])));
  });

  it("makes no table for two questions a show-when rule ties together", () => {
    // Of 20 people, 10 take the bus and only they are asked about the wait. One says Long.
    // "Long: 1" on its result card would be the hidden Bus and Long cell, since nobody else could pick Long.
    const given = [...people(9, { [TRAVEL]: "Bus", wait: "Short" }), ...people(1, { [TRAVEL]: "Bus", wait: "Long" }), ...people(10, { [TRAVEL]: "Car" })];
    expect(compareSurveyQuestions(version, travel, wait, given)).toEqual({ state: "linked" });
    expect(compareSurveyQuestions(version, wait, travel, given)).toEqual({ state: "linked" });
    // Two questions the same earlier answer decides are tied the same way.
    const rule = { visible_when: { question_id: TRAVEL, operator: "equals", value: `${TRAVEL}-Bus` } };
    const both = { id: "v4", questions: [travel, wait, question("seat", ["Yes", "No"], rule)] } as unknown as SurveyComparisonVersion;
    expect(compareSurveyQuestions(both, wait, both.questions[2], given)).toEqual({ state: "linked" });
    // A question asked only of some is still compared with one that rule does not touch, as the first test shows.
    expect(compareSurveyQuestions(version, wait, want, given).state).not.toBe("linked");
  });

  it("withholds a table of fewer than five responses", () => {
    expect(compareSurveyQuestions(version, travel, want, people(4, { [TRAVEL]: "Bus", want: "Lanes" }))).toEqual({ state: "withheld" });
  });
});

describe("readComparisonChoice", () => {
  const older = { ...version, id: "v1", questions: [travel, wait] };
  const pick = (query: Record<string, string | string[]>) => {
    const choice = readComparisonChoice([version, older], query)!;
    return [choice.version.id, choice.row.id, choice.column.id, choice.chosen, choice.problem];
  };

  it("opens any two single-choice questions of one saved version from the address", () => {
    expect(pick({ compareVersion: "v2", compareRow: "want", compareColumn: TRAVEL })).toEqual(["v2", "want", TRAVEL, true, false]);
    expect(pick({})).toEqual(["v2", TRAVEL, "wait", false, false]);
    expect(readComparisonChoice([], {})).toBeNull();
  });

  it.each([
    [{ compareVersion: "other", compareRow: TRAVEL, compareColumn: "want" }],
    [{ compareVersion: "v1", compareRow: TRAVEL, compareColumn: "want" }],
    [{ compareVersion: "v2", compareRow: TRAVEL, compareColumn: TRAVEL }],
    [{ compareVersion: "v2", compareRow: "why", compareColumn: "want" }],
    [{ compareRow: TRAVEL, compareColumn: "want" }],
    [{ compareVersion: ["v2", "v1"], compareRow: TRAVEL, compareColumn: "want" }],
  ])("compares nothing for %j", (query) => {
    expect(pick(query).slice(3)).toEqual([false, true]);
  });
});
