import { CURRENT_TERMS_SELECT } from "@/lib/grants/award-handoff";
import { importedAwardColumns } from "./helpers/funding-award-columns";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A pursued call stops counting as likely money once an award is recorded for
 * it (`likelyFundingOpportunities` in src/lib/projects/funding.ts). The rule
 * matches the award's `funding_opportunity_id` to the call's `id`, and a select
 * string is not type-checked: a reader that leaves either column out compiles
 * and quietly counts the same grant twice, or counts a rescinded one. This walks every reader that hands
 * rows to the funding totals and checks both columns are loaded.
 */
const SRC = path.resolve(__dirname, "..");
const BUILDERS = /\b(buildProjectFundingStackSummary|buildProjectFundingSnapshot|buildRtpFundingReviewSummary|sumLikelyFunding|summarizePursuedDollars)\(/;

/** The shared read behind every plan page, report, export and chapter draft. */
const FEEDERS = ["lib/rtp/plan-reads.ts"];

/** Without its current terms, a rescinded award is counted as committed money. */
const CURRENT_TERMS = "${CURRENT_TERMS_SELECT}";

/** Selects in a reader file that never reach the funding totals. */
const NOT_FUNDING_TOTALS: Record<string, readonly string[]> = {
  // The Planner Agent's module list: calls by title and status, no totals.
  "lib/assistant/context.ts": ["MODULE_LANE_FUNDING_OPPORTUNITY_COLUMNS"],
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const absolute = path.join(dir, name);
    if (statSync(absolute).isDirectory()) return name === "test" || name === "node_modules" ? [] : sourceFiles(absolute);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [absolute] : [];
  });
}

/** The columns a select loads: a string literal, or a constant declared in the same file. */
function resolveColumns(text: string, argument: string, depth = 0): string | null {
  if (/^["'`]/.test(argument)) return argument.slice(1, -1);
  if (depth > 3) return null;
  const declaration = new RegExp(`const ${argument}\\s*=\\s*([\\s\\S]*?);\\s*\\n`).exec(text)?.[1];
  if (!declaration) return null;
  const literal = /^\s*(["'`][\s\S]*?["'`])\s*$/.exec(declaration)?.[1];
  if (literal) return literal.slice(1, -1);
  // A constant built from another one, for example BASE.replace("a,", "a, b,").
  const base = /^\s*([A-Z][A-Z0-9_]*)\b/.exec(declaration)?.[1];
  const inherited = base ? resolveColumns(text, base, depth + 1) : null;
  return inherited === null ? null : `${inherited} ${declaration}`;
}

function selects(text: string, table: string): Array<{ argument: string; columns: string | null }> {
  const pattern = new RegExp(
    `\\.from\\("${table}"\\)\\s*\\.select\\(\\s*("[^"]*"|'[^']*'|\`[^\`]*\`|[A-Za-z_][A-Za-z0-9_]*)`,
    "g"
  );
  return [...text.matchAll(pattern)].map((match) => ({
    argument: match[1],
    columns: importedAwardColumns(text, match[1]) ?? resolveColumns(text, match[1]),
  }));
}

/** Columns of the row itself. A joined table's columns, in brackets, are not the row's. */
const hasColumn = (columns: string, column: string) =>
  columns.replace(/\([^()]*\)/g, "").split(/[\s,]+/).some((token) => token === column);

describe("every reader of the funding totals loads the award's link to its call and its current terms", () => {
  const readers = sourceFiles(SRC)
    .map((absolute) => ({ file: path.relative(SRC, absolute).split(path.sep).join("/"), text: readFileSync(absolute, "utf8") }))
    .filter(({ file, text }) => BUILDERS.test(text) || FEEDERS.includes(file));

  it("finds the readers it is meant to check", () => {
    const names = readers.map((reader) => reader.file);
    for (const feeder of FEEDERS) expect(names).toContain(feeder);
    expect(names).toContain("app/(app)/rtp/[rtpCycleId]/page.tsx");
    expect(names).toContain("lib/operations/workspace-summary.ts");
    expect(names.length).toBeGreaterThanOrEqual(14);
  });

  it("loads funding_opportunity_id with awards and id with calls", () => {
    const problems: string[] = [];
    let checked = 0;
    for (const { file, text } of readers) {
      const skipped = NOT_FUNDING_TOTALS[file] ?? [];
      for (const [table, column] of [["funding_awards", "funding_opportunity_id"], ["funding_opportunities", "id"]] as const) {
        for (const select of selects(text, table)) {
          if (skipped.includes(select.argument)) continue;
          checked += 1;
          if (select.columns === null) problems.push(`${file}: cannot read the ${table} select ${select.argument}`);
          else if (!hasColumn(select.columns, column)) problems.push(`${file}: the ${table} select leaves out ${column}`);
          if (table === "funding_awards" && select.columns && hasColumn(select.columns, "awarded_amount")
            && !select.columns.includes(CURRENT_TERMS) && !select.columns.includes(CURRENT_TERMS_SELECT)) {
            problems.push(`${file}: the award select leaves out its current terms`);
          }
        }
      }
    }
    expect(problems).toEqual([]);
    // Fourteen readers, most with one select per table. A walk that matched nothing proves nothing.
    expect(checked).toBeGreaterThanOrEqual(24);
  });

  it("reports a select that leaves a column out", () => {
    const text = 'supabase.from("funding_awards").select("id, awarded_amount")';
    expect(selects(text, "funding_awards")).toEqual([{ argument: '"id, awarded_amount"', columns: "id, awarded_amount" }]);
    expect(hasColumn("id, awarded_amount", "funding_opportunity_id")).toBe(false);
    // A joined table that names the column does not count as loading it on the row.
    expect(hasColumn("project_id, funding_opportunities(id, title)", "id")).toBe(false);
    expect(hasColumn("id, funding_opportunity_id, title", "funding_opportunity_id")).toBe(true);
  });
});
