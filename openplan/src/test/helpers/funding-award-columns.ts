import { FUNDING_AWARD_COLUMNS } from "@/lib/grants/award-handoff";

/** The award list includes a terms join, so the literal-only scanner cannot
 * resolve its import. Accept only the two actual select forms, with one named
 * import and one use. Extra bindings or computed expressions stay unchecked. */
export function importedAwardColumns(source: string, expression: string): string | null {
  if (expression !== "FUNDING_AWARD_COLUMNS" && expression !== '`project_id, ${FUNDING_AWARD_COLUMNS}`') return null;
  const bindings = /import\s*\{([^{}]*\bFUNDING_AWARD_COLUMNS\b[^{}]*)\}\s*from\s*["']@\/lib\/grants\/award-handoff["']/.exec(source);
  if (!bindings?.[1].split(",").some(name => name.trim() === "FUNDING_AWARD_COLUMNS") ||
      source.match(/\bFUNDING_AWARD_COLUMNS\b/g)?.length !== 2) return null;
  return expression === "FUNDING_AWARD_COLUMNS" ? FUNDING_AWARD_COLUMNS : "project_id, " + FUNDING_AWARD_COLUMNS;
}
