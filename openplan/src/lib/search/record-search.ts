import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Find something by name from the header search.
 *
 * One list says which tables are searched, what each row is called on screen
 * and where it opens. The route reads through it and the search box labels rows
 * with it, so a new kind is one entry here.
 *
 * Every read names the workspace as well as relying on row security: a planner
 * who belongs to two workspaces must only see the one that is open.
 */

export const RECORD_SEARCH_MIN_QUERY_LENGTH = 2;
export const RECORD_SEARCH_MAX_QUERY_LENGTH = 80;
export const RECORD_SEARCH_PER_KIND_LIMIT = 5;
/**
 * Matches read per kind before they are ranked and cut to the five shown. The
 * database can only hand back the newest, so reading just five would let newer
 * near-matches hide an older name that fits better.
 */
export const RECORD_SEARCH_CANDIDATE_LIMIT = 50;
export const RECORD_SEARCH_RESULT_LIMIT = 20;
export const RECORD_SEARCH_RECENT_LIMIT = 8;
/** Each word adds a filter to all the reads, so a pasted sentence is cut short. */
const RECORD_SEARCH_MAX_WORDS = 6;

export type RecordSearchKindDefinition = {
  kind: string;
  table: string;
  titleColumn: "name" | "title";
  /** What one of these is called beside its name. */
  label: string;
  /** What the group is called when it could not be searched. */
  plural: string;
  href: (id: string) => string;
};

export const RECORD_SEARCH_KINDS = [
  { kind: "project", table: "projects", titleColumn: "name", label: "Project", plural: "Projects", href: (id) => `/projects/${id}` },
  { kind: "plan", table: "plans", titleColumn: "title", label: "Plan", plural: "Plans", href: (id) => `/plans/${id}` },
  { kind: "report", table: "reports", titleColumn: "title", label: "Report", plural: "Reports", href: (id) => `/reports/${id}` },
  {
    kind: "grant",
    table: "funding_opportunities",
    titleColumn: "title",
    label: "Grant",
    plural: "Grants",
    // The Grants page has no page per opportunity. This is the link the rest of
    // the app uses to open the list on one card (`buildFocusedOpportunityCardHref`).
    href: (id) => `/grants?${new URLSearchParams({ focusOpportunityId: id }).toString()}#funding-opportunity-${id}`,
  },
  { kind: "program", table: "programs", titleColumn: "title", label: "Programming cycle", plural: "Programming cycles", href: (id) => `/programs/${id}` },
  { kind: "rtp_cycle", table: "rtp_cycles", titleColumn: "title", label: "Regional plan", plural: "Regional plans", href: (id) => `/rtp/${id}` },
  { kind: "land_use_plan", table: "land_use_plans", titleColumn: "title", label: "Land use plan", plural: "Land use plans", href: (id) => `/land-use-plans/${id}` },
  { kind: "engagement", table: "engagement_campaigns", titleColumn: "title", label: "Engagement", plural: "Engagement", href: (id) => `/engagement/${id}` },
  { kind: "scenario", table: "scenario_sets", titleColumn: "title", label: "Scenario", plural: "Scenarios", href: (id) => `/scenarios/${id}` },
  { kind: "model", table: "models", titleColumn: "title", label: "Model", plural: "Models", href: (id) => `/models/${id}` },
  { kind: "aerial_mission", table: "aerial_missions", titleColumn: "title", label: "Aerial mission", plural: "Aerial missions", href: (id) => `/aerial/missions/${id}` },
] as const satisfies readonly RecordSearchKindDefinition[];

export type RecordSearchKind = (typeof RECORD_SEARCH_KINDS)[number]["kind"];

export type RecordSearchResult = {
  kind: RecordSearchKind;
  title: string;
  href: string;
};

export type RecordSearchResponse = {
  results: RecordSearchResult[];
  /** Plural names of the kinds whose read failed. Empty when everything was searched. */
  unsearched: string[];
  /** True when matches were left out, so a cut list never reads as the whole answer. */
  more: boolean;
};

const KIND_LABELS = new Map<string, string>(RECORD_SEARCH_KINDS.map((entry) => [entry.kind, entry.label]));

export function recordSearchKindLabel(kind: string): string {
  return KIND_LABELS.get(kind) ?? "";
}

/** Trim, collapse runs of spaces, and cap the length. */
export function normalizeRecordSearchQuery(raw: string | null | undefined): string {
  return (raw ?? "").replace(/\s+/g, " ").trim().slice(0, RECORD_SEARCH_MAX_QUERY_LENGTH).trim();
}

export function recordSearchWords(query: string): string[] {
  return normalizeRecordSearchQuery(query).split(" ").filter(Boolean).slice(0, RECORD_SEARCH_MAX_WORDS);
}

/**
 * A typed word as an ILIKE pattern that means the word itself.
 *
 * `%`, `_` and the backslash are escaped so "100%" finds "100% affordable" and
 * not "1000 homes". PostgREST also turns `*` into `%` before Postgres sees it
 * and offers no escape for it, so an asterisk is sent as "any one character":
 * it still finds a name with an asterisk there and cannot widen to everything.
 */
export function recordSearchPattern(word: string): string {
  return `%${likeLiteral(word)}%`;
}

function likeLiteral(text: string): string {
  return text.replace(/[\\%_]/g, "\\$&").replace(/\*/g, "_");
}

/**
 * True when every typed word appears in the name, in any order and anywhere in
 * a word. The search box uses it to narrow what it already shows while the next
 * answer is on its way.
 */
export function recordTitleMatchesQuery(title: string, query: string): boolean {
  const haystack = title.toLowerCase();
  return recordSearchWords(query).every((word) => haystack.includes(word.toLowerCase()));
}

/** Lower-case words without punctuation: "SR-49" is "sr" and "49". */
function plainWords(text: string): string[] {
  return text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/**
 * 0: the name is what was typed. 1: it starts with it. 2: every typed word
 * starts a word. 3: found inside words. The search box ranks page names with
 * the same numbers, so a page and a record are compared on one scale.
 */
export function recordMatchRank(title: string, query: string): number {
  const lower = title.toLowerCase();
  const typed = query.toLowerCase();
  if (lower === typed) return 0;
  if (lower.startsWith(typed)) return 1;
  const titleWords = plainWords(title);
  return plainWords(query).every((word) => titleWords.some((titleWord) => titleWord.startsWith(word))) ? 2 : 3;
}

type FoundRow = RecordSearchResult & { id: string; updatedAt: number };

/**
 * Search every kind in the workspace, or list what changed most recently when
 * `query` is empty.
 *
 * A read that fails is named in `unsearched` and the rest still answer, so the
 * caller can show what was found without claiming the search was complete.
 * `failures` carries the database's words for the route's audit line.
 *
 * A typed search reads up to fifty matches of each kind, ranks them, and keeps
 * the best five. When a kind has more than fifty, a second read asks for the
 * name that is exactly what was typed, so typing a whole name always finds it.
 * `more` is true whenever a match was left out.
 */
export async function searchWorkspaceRecords(
  supabase: Pick<SupabaseClient, "from">,
  workspaceId: string,
  query: string
): Promise<RecordSearchResponse & { failures: Array<{ table: string; message: string }> }> {
  const normalized = normalizeRecordSearchQuery(query);
  const words = recordSearchWords(normalized);
  const typed = words.length > 0;
  const newestFirst = (left: FoundRow, right: FoundRow) =>
    right.updatedAt - left.updatedAt || left.title.localeCompare(right.title);
  const bestFirst = (rows: FoundRow[]) => {
    if (!typed) return rows.sort(newestFirst);
    const ranks = new Map(rows.map((row) => [row, recordMatchRank(row.title, normalized)]));
    return rows.sort((left, right) => (ranks.get(left) ?? 3) - (ranks.get(right) ?? 3) || newestFirst(left, right));
  };

  const reads = await Promise.all(
    RECORD_SEARCH_KINDS.map(async (entry) => {
      const read = async (patterns: readonly string[], limit: number): Promise<FoundRow[]> => {
        let request = supabase
          .from(entry.table)
          .select(`id, ${entry.titleColumn}, updated_at`)
          .eq("workspace_id", workspaceId);
        for (const pattern of patterns) {
          request = request.ilike(entry.titleColumn, pattern);
        }
        const { data, error } = await request.order("updated_at", { ascending: false }).limit(limit);
        if (error) throw new Error(error.message ?? "read failed");
        return ((data ?? []) as unknown as Array<Record<string, unknown>>).flatMap((row): FoundRow[] => {
          if (typeof row.id !== "string") return [];
          const title = typeof row[entry.titleColumn] === "string" ? (row[entry.titleColumn] as string).trim() : "";
          return [
            {
              id: row.id,
              kind: entry.kind,
              title: title || "Untitled",
              href: entry.href(row.id),
              updatedAt: (typeof row.updated_at === "string" && Date.parse(row.updated_at)) || 0,
            },
          ];
        });
      };

      try {
        if (!typed) {
          return { entry, rows: await read([], RECORD_SEARCH_RECENT_LIMIT), more: false, message: null };
        }
        // One row past the cap says whether the newest fifty are all there is.
        const newest = await read(words.map(recordSearchPattern), RECORD_SEARCH_CANDIDATE_LIMIT + 1);
        const candidates = newest.slice(0, RECORD_SEARCH_CANDIDATE_LIMIT);
        if (newest.length > RECORD_SEARCH_CANDIDATE_LIMIT) {
          const exact = await read([likeLiteral(normalized)], RECORD_SEARCH_PER_KIND_LIMIT);
          candidates.push(...exact.filter((row) => !candidates.some((candidate) => candidate.id === row.id)));
        }
        return {
          entry,
          rows: bestFirst(candidates).slice(0, RECORD_SEARCH_PER_KIND_LIMIT),
          more: newest.length > RECORD_SEARCH_PER_KIND_LIMIT,
          message: null,
        };
      } catch (error) {
        return { entry, rows: null, more: false, message: error instanceof Error ? error.message : "read failed" };
      }
    })
  );

  const found = bestFirst(reads.flatMap((read) => read.rows ?? []));
  const resultLimit = typed ? RECORD_SEARCH_RESULT_LIMIT : RECORD_SEARCH_RECENT_LIMIT;

  return {
    results: found.slice(0, resultLimit).map(({ kind, title, href }) => ({ kind, title, href })),
    more: typed && (found.length > resultLimit || reads.some((read) => read.more)),
    unsearched: reads.filter((read) => read.rows === null).map((read) => read.entry.plural),
    failures: reads.flatMap((read) =>
      read.rows === null ? [{ table: read.entry.table, message: read.message ?? "read failed" }] : []
    ),
  };
}
