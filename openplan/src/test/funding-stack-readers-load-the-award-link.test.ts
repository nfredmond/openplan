import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CURRENT_TERMS_SELECT, FUNDING_AWARD_COLUMNS } from "@/lib/grants/award-handoff";
import { splitTopLevel } from "./migrations/read-migrations";
import { collectSupabaseSelectSites } from "./supabase-call-sites";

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

/** These shared reads feed totals even when the builder runs in another file. */
const FEEDERS = ["lib/rtp/plan-reads.ts", "app/(app)/reports/[reportId]/_components/_helpers.ts"];

/** Selects in a reader file that never reach the funding totals. */
const NOT_FUNDING_TOTALS: Record<string, readonly string[]> = {
  // The Planner Agent's module list: calls by title and status, no totals.
  "src/lib/assistant/context.ts": ["MODULE_LANE_FUNDING_OPPORTUNITY_COLUMNS"],
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const absolute = path.join(dir, name);
    if (statSync(absolute).isDirectory()) return name === "test" || name === "node_modules" ? [] : sourceFiles(absolute);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [absolute] : [];
  });
}

/** A joined table's id and an aliased-away field cannot supply the row's own keys. */
function missingFields(table: string, projection: string): string[] {
  const fields = splitTopLevel(projection, ",").map((field) => field.trim());
  const key = table === "funding_awards" ? "funding_opportunity_id" : "id";
  const missing = fields.includes(key) ? [] : [key];
  if (table === "funding_awards" && fields.includes("awarded_amount") && !fields.includes(CURRENT_TERMS_SELECT)) {
    missing.push("current terms");
  }
  return missing;
}

describe("every reader of the funding totals loads the award's link to its call and its current terms", () => {
  const readers = sourceFiles(SRC)
    .map((absolute) => path.relative(SRC, absolute).split(path.sep).join("/"))
    .filter((file) => FEEDERS.includes(file) || BUILDERS.test(readFileSync(path.join(SRC, file), "utf8")));
  const sites = collectSupabaseSelectSites({ files: readers.map((file) => path.join(SRC, file)) })
    .filter(({ table }) => table === "funding_awards" || table === "funding_opportunities")
    .filter(({ file, projectionExpression }) => !NOT_FUNDING_TOTALS[file]?.includes(projectionExpression));

  it("finds the readers it is meant to check", () => {
    for (const feeder of FEEDERS) expect(readers).toContain(feeder);
    expect(readers).toContain("app/(app)/rtp/[rtpCycleId]/page.tsx");
    expect(readers).toContain("lib/operations/workspace-summary.ts");
    expect(readers.length).toBeGreaterThanOrEqual(14);
  });

  it("loads funding_opportunity_id with awards and id with calls", () => {
    expect(sites.length).toBeGreaterThanOrEqual(26);
    expect(sites.flatMap(({ file, line, table, projection, projectionExpression }) => {
      if (!table || projection === null) return [`${file}:${line} cannot resolve ${projectionExpression}`];
      return missingFields(table, projection).map((field) => `${file}:${line} ${table} leaves out ${field}`);
    })).toEqual([]);
  });

  it("checks the shared award projection directly and after the plan reader adds project_id", () => {
    const awards = sites.filter(({ table }) => table === "funding_awards");
    expect(CURRENT_TERMS_SELECT).toBe(
      "current_terms:funding_award_handoff_revisions!funding_awards_current_handoff_revision_id_id_project_id_w_fkey(state:terms->issuanceDisposition->>state)"
    );
    expect(awards.filter(({ projection }) => projection === FUNDING_AWARD_COLUMNS).length).toBeGreaterThanOrEqual(5);
    expect(awards).toContainEqual(expect.objectContaining({
      file: "src/lib/rtp/plan-reads.ts", projection: `project_id, ${FUNDING_AWARD_COLUMNS}`,
    }));
  });

  it("rejects missing links, joined substitutes and missing current terms", () => {
    expect(missingFields("funding_awards", FUNDING_AWARD_COLUMNS.replace("funding_opportunity_id", "")))
      .toEqual(["funding_opportunity_id"]);
    expect(missingFields("funding_awards", FUNDING_AWARD_COLUMNS.replace(CURRENT_TERMS_SELECT, "")))
      .toEqual(["current terms"]);
    expect(missingFields("funding_awards", `  ${FUNDING_AWARD_COLUMNS}, programs(id) `)).toEqual([]);
    expect(missingFields("funding_opportunities", "project_id, funding_awards(id, projects(id))")).toEqual(["id"]);
  });
});
