/**
 * ONE answer to "is this error an unapplied migration?"
 *
 * WHY IT LIVES HERE. This reads PostgREST error text and nothing else. It is not
 * page-voiced, so it does not belong beside `lib/ui/read-failures.ts`; it is not
 * transport-shaped, so it does not belong in `lib/http`. It belongs at the seam
 * where the database's own words arrive — `lib/supabase` — next to the clients
 * that produce them.
 *
 * WHAT WENT WRONG. Twenty local definitions of this function existed across
 * `src/`, in five different patterns, plus a further set of anonymous regexes
 * asking the same question inline. They disagreed with each other. The narrowest
 * — five API routes under `reports/` and `scenarios/` — matched only
 * `/column .* does not exist|schema cache/i`, so a MISSING TABLE was not a
 * pending migration there and fell through to a hard failure. The widest — the
 * projects page helper — also matched "could not find the … column". The same
 * database error was therefore an expected setup gap on one surface and a
 * server fault on another, and which one you got depended on nothing but where
 * you happened to be standing.
 *
 * The pattern below is the UNION of all five. Consolidating to the union rather
 * than to the intersection is a deliberate direction, and the trade-off is real:
 *
 * THE COST, STATED PLAINLY. Supabase clients in this repo are deliberately
 * untyped, so a `.select()` string is not checked against the schema. A TYPO'd
 * column name produces exactly the same `column … does not exist` message an
 * unapplied migration produces, and this function cannot tell them apart. Every
 * caller that widens to this union therefore converts a class of code defect
 * from a loud failure into a quiet "not available yet" — a degrade that reads
 * like a setup step and never resolves, because no migration will ever add a
 * column nobody meant to ask for.
 *
 * WHY THAT IS ACCEPTED ANYWAY. Under-classification is the direction that lies
 * to people. A narrow variant does not surface the truth; it renders a pending
 * migration as an ordinary read failure, and this product has already shipped
 * "No X yet" to the public twice on the strength of a failed read. Between a
 * degrade an operator can act on and a sentence that states something false
 * about an agency's work, the degrade wins.
 *
 * THE COMPENSATING CONTROL for the typo case is not this function — it is the
 * projection assertions (`public-engagement-page.test.tsx`, "asks the database
 * for the columns it renders"). Those catch a wrong `.select()` at test time,
 * which is where a code defect should be caught. Do not narrow this pattern to
 * chase the typo case; add the projection assertion instead.
 *
 * NOT EXPORTED: the regex itself. A caller holding the pattern can widen or
 * narrow it locally, which is how twenty copies happened. Ask the question
 * through the function or not at all.
 */

/**
 * Whether a database error message means "this deployment has not applied the
 * migration yet" rather than "something is wrong".
 *
 * Matches the five shapes PostgREST and Postgres actually produce for a missing
 * table or column, in either the database's wording or the schema cache's.
 * Deliberately does NOT match a permission failure, an expired token, or a
 * row-level security refusal: those are security-relevant outcomes, and dressing
 * one up as a friendly setup message would hide it from the only person who
 * could act on it.
 */
export function looksLikePendingSchema(message: string | null | undefined): boolean {
  return /relation .* does not exist|column .* does not exist|could not find the table|could not find the .* column|schema cache/i.test(
    message ?? ""
  );
}

/**
 * Read a missing column for a single known relation, or refuse an unknown form.
 * This is narrower than the boolean classifier, whose behavior stays unchanged.
 * PostgreSQL may omit the relation; callers must know the read targets only the
 * supplied relation. Named relations must match exactly. PostgreSQL supports
 * unqualified or public-qualified, unquoted relation names and simple column
 * names, optionally quoted. PostgREST must name the table in its schema-cache
 * message. Aliases, other schemas, quoted relations and complex identifiers are
 * unsupported. Preserve identifier spelling so quoted names cannot be folded
 * into another column. Callers must still allowlist columns they may omit.
 */
export function readPendingSchemaMissingColumn(
  message: string | null | undefined,
  relation: string
): string | null {
  if (!message || !looksLikePendingSchema(message) || !/^[a-z_][a-z0-9_]*$/.test(relation)) return null;
  const postgres = /^column (?:(?:public\.)?([a-z_][a-z0-9_]*)\.)?(["']?)([a-z_][a-z0-9_]*)\2 does not exist$/i.exec(message);
  if (postgres) return !postgres[1] || postgres[1] === relation ? postgres[3] : null;
  const cache = /^could not find the (["'])([a-z_][a-z0-9_]*)\1 column of (["'])([a-z_][a-z0-9_]*)\3 in the schema cache$/i.exec(message);
  return cache && cache[4] === relation ? cache[2] : null;
}

/**
 * A cache outage cannot establish that a deployment lacks a table. Require
 * the exact public relation, preserving identifier case and any error code.
 */
export function isMissingPublicTable(
  error: { message: string; code?: string | null } | null,
  relation: string
): boolean {
  if (!error || !looksLikePendingSchema(error.message)) return false;
  const { message, code } = error;
  const postgres = message === 'relation "' + relation + '" does not exist'
    || message === 'relation "public.' + relation + '" does not exist';
  const cache = message === "Could not find the table 'public." + relation + "' in the schema cache";
  return (postgres && (code == null || code === "42P01")) || (cache && (code == null || code === "PGRST205"));
}

/** Retry a write only if PostgREST could not dispatch this exact public function. */
export function missingWriteRpc(error: { code?: string; message: string } | null, name: string) {
  if (error?.code !== "PGRST202") return false;
  const match = /^Could not find the function public\.([a-z_]+)(?:\([a-z_, ]*\))? in the schema cache$/.exec(error.message);
  return match?.[1] === name;
}
