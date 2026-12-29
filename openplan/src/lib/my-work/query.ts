/**
 * `loadMyWork` — the one read path of the personal work queue.
 *
 * A LIVE UNION over the source tables, never a mirror: each source is read in
 * parallel with the CALLER'S client, capped per source, and classified per
 * source. There is deliberately NO service-role client anywhere in this module
 * (a test greps for it): four of the eight sources have no workspace_id column
 * of their own, so a service-role read of them would be a cross-tenant leak —
 * the caller's RLS is the outer wall and the descriptor's workspace filter,
 * through the `!inner` embed, is the inner one.
 *
 * THE ROSTER IS NOT READ HERE, AND THAT IS DELIBERATE. `workspace_members`'
 * only SELECT policy is `members_read_own`, so an RLS roster read returns
 * exactly one row — the caller — and any feature built on it silently believes
 * the caller is the whole team. The roster therefore has one legitimate reader
 * (`loadWorkspaceRoster`, service role behind its own caller-membership check),
 * and the PAGE does that read and hands the result in. This module stays
 * RLS-only, and a failed roster read arrives as `{ ok: false }` rather than as
 * an empty team — against an empty member list every assigned record would
 * resolve to "departed", i.e. the product telling a planner that everyone left.
 *
 * READ-FAILURE ≠ EMPTY, PER SOURCE. One module's failed read must not empty the
 * whole queue, and must not let its own lane render as "nothing due". Each
 * read's error is bound into the source's outcome: `pending` when the
 * deployment is behind a migration (a known state with a named operator move —
 * `assignee_user_id` arrived in 20260811000006 and IS in three of these select
 * strings), `failed` for everything else — collected into the `ReadFailureLog`
 * so the page can say which lanes to disbelieve.
 *
 * THIS MODULE WRITES NOTHING. No insert, no update, no status change. A queue
 * that could tick its own items off would be a queue nobody could trust.
 */

import { addDays } from "@/lib/dashboard/coming-up";
import type { ProjectAssigneeRoster } from "@/lib/projects/assignee-roster";
import { readEveryPageAsResult, readFirstListed, type PagedReadPage } from "@/lib/supabase/paged-read";
import { looksLikePendingSchema } from "@/lib/supabase/pending-schema";
import { unsettledObligationFilter } from "@/lib/projects/award-obligation";
import { calendarDayOf, instantFromWallClock, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { ReadFailureLog } from "@/lib/ui/read-failures";
import { parseSortableDate, sortDeadlineItemsBy } from "@/lib/work/deadlines";
import { isUuid } from "@/lib/uuid";

import { collapseToHeldGates, MY_WORK_SOURCES, type MyWorkSource } from "./sources";
import { MY_WORK_LOADER_SOURCES, type MyWorkLoaderOutcome, type MyWorkLoaderSource } from "./stale-evidence";
import {
  DEFAULT_MY_WORK_SCOPE,
  MY_WORK_BLOCK_IDS,
  MY_WORK_DATED_BLOCKS,
  type MyWorkBlockId,
  type MyWorkItem,
  type OtherWorkspaceDecisionPackageWork,
  type MyWorkResult,
  type MyWorkScope,
  type MyWorkSourceId,
  type MyWorkSourceOutcome,
} from "./types";

/**
 * Default per-source cap. A work queue is a page you act from, not an export:
 * the twenty soonest of each kind is a week's work, and eight uncapped reads on
 * one render is how a page falls over on an agency's thousandth milestone.
 */
export const MY_WORK_DEFAULT_LIMIT_PER_SOURCE = 20;
export const MY_WORK_MAX_LIMIT_PER_SOURCE = 100;

/**
 * How large a roster the "unassigned" scope can carry into its filter.
 *
 * Including work left behind by a DEPARTED member means asking the database for
 * rows whose assignee is not on the roster, which means sending the roster's
 * ids. That URL grows with the team, and a request that fails because a
 * workspace has a lot of people is worse than a disclosed narrowing — so past
 * this size the scope falls back to strictly-null assignees and the result says
 * `departedIncludedInUnassigned: false`, which the page discloses.
 */
export const MY_WORK_DEPARTED_FILTER_MAX_ROSTER = 100;

/**
 * The slice of a supabase-js query chain this module uses. Structural, like
 * every per-domain access module in this repo (`src/lib/models/api.ts`
 * convention): the client is untyped by design and results are cast.
 */
type WorkReadResult = {
  data: unknown;
  error: { message?: string | null } | null;
  count?: number | null;
};

type WorkQuery = PromiseLike<WorkReadResult> & {
  eq(column: string, value: string): WorkQuery;
  neq(column: string, value: string): WorkQuery;
  in(column: string, values: readonly string[]): WorkQuery;
  is(column: string, value: null): WorkQuery;
  not(column: string, operator: string, value: unknown): WorkQuery;
  or(filter: string): WorkQuery;
  lt(column: string, value: string): WorkQuery;
  gte(column: string, value: string): WorkQuery;
  lte(column: string, value: string): WorkQuery;
  order(column: string, options: { ascending: boolean }): WorkQuery;
  limit(count: number): WorkQuery;
  range(from: number, to: number): WorkQuery;
};

type WorkReadClient = {
  from(table: string): { select(columns: string, options?: { count: "exact" }): WorkQuery };
};

export type OtherWorkspaceDecisionPackageWorkResult = {
  workspaces: OtherWorkspaceDecisionPackageWork[];
  reads: ReadFailureLog;
};

/**
 * Find decision-package obligations hidden only because another workspace is
 * active. The security-invoker view already limits rows to packages assigned
 * to this caller (or returned to this caller), and this read uses the same RLS
 * client as the queue. One-row limits answer only whether work exists; they do
 * not turn My Work into an unbounded cross-workspace export.
 */
export async function loadOtherWorkspaceDecisionPackageWork(
  supabase: unknown,
  options: {
    currentWorkspaceId: string;
    workspaces: ReadonlyArray<{ id: string; name: string }>;
  },
): Promise<OtherWorkspaceDecisionPackageWorkResult> {
  const client = supabase as WorkReadClient;
  const reads = new ReadFailureLog();
  const otherWorkspaces = options.workspaces.filter(
    (workspace) => workspace.id !== options.currentWorkspaceId,
  );
  const results = await Promise.all(
    otherWorkspaces.map(async (workspace) => {
      try {
        return {
          workspace,
          result: await client
            .from("project_decision_package_my_work")
            .select("id")
            .eq("workspace_id", workspace.id)
            .limit(1),
        };
      } catch (error) {
        return {
          workspace,
          result: {
            data: null,
            error: { message: error instanceof Error ? error.message : "read threw" },
          },
        };
      }
    }),
  );

  const workspaces: OtherWorkspaceDecisionPackageWork[] = [];
  for (const { workspace, result } of results) {
    const failed = reads.check(`decision packages in ${workspace.name}`, result);
    if (!failed && Array.isArray(result.data) && result.data.length > 0) {
      workspaces.push({ workspaceId: workspace.id, workspaceName: workspace.name });
    }
  }

  return { workspaces, reads };
}

export type LoadMyWorkOptions = {
  workspaceId: string;
  /** The signed-in caller — whose queue "assigned to me" means. */
  userId: string;
  scope?: MyWorkScope;
  /**
   * The workspace roster as the page read it (service role, behind
   * `loadWorkspaceRoster`'s caller-membership check). Only the `unassigned`
   * scope consults it, to include work left by departed members.
   */
  roster: ProjectAssigneeRoster;
  /** Per-source cap, clamped to 1..MY_WORK_MAX_LIMIT_PER_SOURCE. */
  limitPerSource?: number;
  /** Injectable clock — every overdue test in this module reads it, none calls Date.now() directly. */
  now?: Date;
  /**
   * The workspace's calendar (`loadWorkspaceCalendar`). It decides when a due
   * day has passed, a TIMESTAMPTZ due date is shown on it, and the date bounds
   * below are days on it.
   */
  calendar: WorkspaceCalendar;
  /**
   * Date bounds for the dated groups only (`deadlines`, `workspace_deadlines`),
   * applied to each source's due column. The dashboard reads the overdue
   * backlog and the coming weeks separately, so a long backlog cannot push
   * every upcoming item past the per-source cap. Undated groups ignore them.
   * Each bound is a calendar day in that zone: on a TIMESTAMPTZ column a day
   * starts at that zone's midnight, not at midnight UTC.
   */
  dueBefore?: string;
  dueOnOrAfter?: string;
  dueOnOrBefore?: string;
  /** Read only the dated groups. */
  datedOnly?: boolean;
  /** The caller may only read, so reviews that need an editor are neither read nor listed. */
  readOnly?: boolean;
};

/**
 * Reviews only someone who can edit the workspace can clear: comments to
 * moderate, drafts to accept, runs and jobs to start again, packets to refresh.
 * Decision packages and contract reviews are not here, because their own views
 * list only what this person was named to decide.
 */
export const EDITOR_REVIEW_SOURCES: ReadonlySet<MyWorkSourceId> = new Set([
  "engagement_moderation",
  "failed_model_runs",
  "stalled_model_runs",
  "failed_county_runs",
  "aerial_processing",
  "narrative_drafts",
  "stale_report_packets",
  "stale_ss4a_seeds",
]);

/** Sources by id, for callers that need a source's label or group. */
export const MY_WORK_SOURCES_BY_ID = Object.fromEntries(
  [...MY_WORK_SOURCES, ...MY_WORK_LOADER_SOURCES].map((source) => [source.id, source])
) as Record<MyWorkSourceId, MyWorkSource | MyWorkLoaderSource>;

/** Labels of the sources that returned as much as they were allowed, so more may exist. */
export function cappedSourceLabels(
  result: Pick<MyWorkResult, "rowsRead" | "perSource" | "limitPerSource">,
  include: (source: MyWorkSource | MyWorkLoaderSource) => boolean = () => true
): string[] {
  const { rowsRead, perSource, limitPerSource } = result;
  return (Object.keys(rowsRead) as MyWorkSourceId[]).flatMap((id) => {
    const source = MY_WORK_SOURCES_BY_ID[id];
    if (!source || !include(source)) return [];
    const rows = rowsRead[id] ?? 0;
    const listed = perSource[id]?.count ?? 0;
    const capped =
      "load" in source
        ? // A loader counts every match before it cuts the list.
          rows > limitPerSource
        : id === "stage_gate_holds"
          ? // The hold read stops once it has this many held gates, however long the history.
            listed >= limitPerSource
          : source.readLimit
            ? // Reads more rows than it lists, so either the read or the list can be the one cut.
              rows >= source.readLimit(limitPerSource) || listed >= limitPerSource
            : rows >= limitPerSource;
    return capped ? [source.label.toLowerCase()] : [];
  });
}

/** A loader source's read; a thrown loader is a failed read, not an empty source. */
async function readLoaderSource(
  supabase: unknown,
  source: MyWorkLoaderSource,
  context: { workspaceId: string; limitPerSource: number }
): Promise<MyWorkLoaderOutcome> {
  try {
    return await source.load(supabase, context);
  } catch (error) {
    return {
      items: [],
      rowsRead: 0,
      failures: [{ label: source.readLabel, message: error instanceof Error ? error.message : "read threw", pending: false }],
    };
  }
}

/**
 * The column date bounds apply to, or null for a source with no due dates.
 * Most dated sources order by their due column; a source whose rows may be
 * undated names it in `dueColumn`.
 */
function dueDateColumn(source: MyWorkSource): string | null {
  if (source.dueColumn) return source.dueColumn;
  return MY_WORK_DATED_BLOCKS.includes(source.block) ? source.orderColumn : null;
}

const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

type DueBounds = { dueBefore?: string; dueOnOrAfter?: string; dueOnOrBefore?: string };

/** The instant a calendar day begins in a zone, as an ISO 8601 literal. */
function dayStartIn(day: string, timeZone: string): string {
  return instantFromWallClock(`${day}T00:00`, timeZone) ?? `${day}T00:00:00.000Z`;
}

/**
 * Bound a read by due date. With `keepUndated`, rows with no due date pass
 * too: an undated contract task belongs in the backlog read even though a
 * dated one belongs only in the window its date falls in.
 *
 * A DATE column is compared with the day itself. A TIMESTAMPTZ column is
 * compared with the instants the workspace's day starts and ends, so an
 * obligation due at 11 p.m. Pacific on the last day of a window (06:00 UTC the
 * next day) is inside it.
 */
function applyDueBounds(
  query: WorkQuery,
  column: string,
  bounds: DueBounds,
  keepUndated: boolean,
  instant: { timeZone: string; listingDays: boolean } | null
): WorkQuery {
  const days: Array<["lt" | "gte" | "lte", string]> = [];
  if (bounds.dueBefore) days.push(["lt", bounds.dueBefore]);
  if (bounds.dueOnOrAfter) days.push(["gte", bounds.dueOnOrAfter]);
  if (bounds.dueOnOrBefore) days.push(["lte", bounds.dueOnOrBefore]);
  if (days.length === 0) return query;
  // The bounds are interpolated into a filter string below, so only a plain
  // calendar date is accepted. The throw becomes a reported failed read.
  if (!days.every(([, value]) => CALENDAR_DATE.test(value))) throw new Error("due-date bound is not a calendar date");
  const ranges: Array<["lt" | "gte" | "lte", string]> = instant
    ? days.map(([op, day]) => {
        const boundary = op === "lte" ? addDays(day, 1) : day;
        const local = dayStartIn(boundary, instant.timeZone);
        // A listing with no time is stored at 23:59:59 UTC on its named day.
        // East of UTC that can be later than the end of the local day.
        const utc = boundary + "T00:00:00.000Z";
        if (op === "gte") return ["gte", local];
        return ["lt", instant.listingDays && utc > local ? utc : local];
      })
    : days;
  if (!keepUndated) {
    return ranges.reduce((next, [op, value]) => next[op](column, value), query);
  }
  const clauses = ranges.map(([op, value]) => `${column}.${op}."${value}"`);
  const dated = clauses.length === 1 ? clauses[0] : `and(${clauses.join(",")})`;
  return query.or(`${column}.is.null,${dated}`);
}

function clampLimit(requested: number | undefined): number {
  if (
    typeof requested !== "number" ||
    !Number.isFinite(requested) ||
    !Number.isInteger(requested) ||
    requested < 1
  ) {
    return MY_WORK_DEFAULT_LIMIT_PER_SOURCE;
  }
  return Math.min(requested, MY_WORK_MAX_LIMIT_PER_SOURCE);
}

/**
 * What "unassigned" can be asked of the database, given what is known about the
 * team. Returns null when the roster cannot support the departed clause — the
 * caller then narrows to strictly-null and discloses it.
 */
export function buildDepartedAwareUnassignedFilter(
  roster: ProjectAssigneeRoster,
  column: string
): string | null {
  if (!roster.ok) return null;
  if (roster.members.length > MY_WORK_DEPARTED_FILTER_MAX_ROSTER) return null;

  const ids = roster.members.map((member) => member.userId);
  // Ids are interpolated into a PostgREST filter string, so they are checked
  // against the uuid shape first. They come from the database, not from a
  // request — this is the belt to that braces, and a roster that somehow
  // carried anything else narrows the scope honestly instead of building a
  // filter out of it.
  if (!ids.every((id) => isUuid(id))) return null;
  if (ids.length === 0) return `${column}.is.null`;

  return `${column}.is.null,${column}.not.in.(${ids.join(",")})`;
}

function applyScope(
  query: WorkQuery,
  source: MyWorkSource,
  options: { scope: MyWorkScope; userId: string; roster: ProjectAssigneeRoster }
): { query: WorkQuery; departedIncluded: boolean } {
  const column = source.assigneeColumn;
  // A source with no assignee column is not a statement about people, so no
  // scope applies to it: the workspace's grant, obligation and invoice
  // deadlines are the same list whichever toggle is selected.
  if (!column) return { query, departedIncluded: true };

  if (options.scope === "assigned") {
    return { query: query.eq(column, options.userId), departedIncluded: true };
  }

  if (options.scope === "unassigned") {
    const filter = buildDepartedAwareUnassignedFilter(options.roster, column);
    if (!filter) return { query: query.is(column, null), departedIncluded: false };
    return { query: query.or(filter), departedIncluded: true };
  }

  return { query, departedIncluded: true };
}

/** `undatedColumn` names a date column whose "has a date" rule is set aside for this read. */
function applyStaticFilters(query: WorkQuery, source: MyWorkSource, undatedColumn: string | null): WorkQuery {
  let next = query;
  for (const filter of source.staticFilters) {
    if (filter.kind === "notNull" && filter.column === undatedColumn) continue;
    if (filter.kind === "eq") next = next.eq(filter.column, filter.value);
    else if (filter.kind === "neq") next = next.neq(filter.column, filter.value);
    else if (filter.kind === "notNull") next = next.not(filter.column, "is", null);
    else if (filter.kind === "isNull") next = next.is(filter.column, null);
    else if (filter.kind === "in") next = next.in(filter.column, filter.values);
    else next = next.not(filter.column, "in", `(${filter.values.join(",")})`);
  }
  return next;
}

/**
 * Scan only the gate log in bounded pages. A current hold can be older than
 * thousands of decisions on another gate. Exact scoped counts distinguish a
 * complete history from a response cut short by a server cap. A failed scan
 * discards its rows through the existing source outcome, so it cannot say clear.
 */
async function readStageGateHistory(
  client: WorkReadClient,
  source: MyWorkSource,
  options: { workspaceId: string; limitPerSource: number }
): Promise<WorkReadResult> {
  const pageSize = 200;
  const rows: Array<Record<string, unknown>> = [];
  const seenIds = new Set<string>();
  let total: number | undefined;
  let previous: { decidedAt: number; fraction: string; id: string } | undefined;
  for (let offset = 0; ; offset += pageSize) {
    const page = await client
      .from(source.table)
      .select(source.select, { count: "exact" })
      .eq(source.workspaceFilterColumn, options.workspaceId)
      .order("decided_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(pageSize)
      .range(offset, offset + pageSize - 1);
    if (page.error) return { data: null, error: page.error };
    if (typeof page.count !== "number" || !Number.isSafeInteger(page.count) || page.count < 0) {
      throw new Error("Stage-gate history count is unavailable");
    }
    if (total !== undefined && page.count !== total) {
      throw new Error("Stage-gate history changed during paging");
    }
    total = page.count;
    const expected = Math.min(pageSize, Math.max(0, total - offset));
    if (!Array.isArray(page.data) || page.data.length !== expected) {
      throw new Error("Stage-gate history page is incomplete");
    }
    for (const value of page.data) {
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new Error("Stage-gate history row is unreadable");
      }
      const row = value as Record<string, unknown>;
      const id = typeof row.id === "string" ? row.id : "";
      const projectId = typeof row.project_id === "string" ? row.project_id : "";
      const gateId = typeof row.gate_id === "string" ? row.gate_id : "";
      const embed: unknown = Array.isArray(row.projects) ? row.projects[0] : row.projects;
      const project = embed && typeof embed === "object" && !Array.isArray(embed)
        ? embed as Record<string, unknown> : null;
      if (!id.trim() || !projectId.trim() || !gateId.trim()) {
        throw new Error("Stage-gate history identity is missing");
      }
      if (row.workspace_id !== options.workspaceId || !project || project.id !== projectId) {
        throw new Error("Stage-gate history row is outside the requested scope");
      }
      if (seenIds.has(id)) throw new Error("Stage-gate history pages overlap");
      const decidedAt = typeof row.decided_at === "string" ? Date.parse(row.decided_at) : NaN;
      if (!Number.isFinite(decidedAt) || (row.decision !== "HOLD" && row.decision !== "PASS")) {
        throw new Error("Stage-gate history decision is unreadable");
      }
      // PostgreSQL keeps microseconds that Date.parse rounds to milliseconds.
      // Retain the remaining fraction when checking the database's tie order.
      const fraction = (/\.(\d+)(?:Z|[+-]\d{2}:\d{2})$/i.exec(String(row.decided_at))?.[1] ?? "")
        .slice(3).padEnd(6, "0");
      if (previous && (decidedAt > previous.decidedAt || (decidedAt === previous.decidedAt &&
        (fraction > previous.fraction || (fraction === previous.fraction && id >= previous.id))))) {
        throw new Error("Stage-gate history order is inconsistent");
      }
      seenIds.add(id);
      previous = { decidedAt, fraction, id };
      rows.push(row);
    }
    if (offset + page.data.length >= total || collapseToHeldGates(rows).length >= options.limitPerSource) {
      return { data: rows, error: null };
    }
  }
}

type SourceReadOptions = {
  workspaceId: string;
  userId: string;
  scope: MyWorkScope;
  roster: ProjectAssigneeRoster;
  dueBefore?: string;
  dueOnOrAfter?: string;
  dueOnOrBefore?: string;
  datedOnly?: boolean;
  /**
   * Also read assigned records with no date. The list leaves an undated
   * deliverable, milestone or submittal out. A count of what each person holds
   * may not, because the record is still theirs.
   */
  undatedAssigned?: boolean;
  timeZone: string;
  now: Date;
};

/**
 * One source's read with its workspace, scope, open-work and date filters
 * applied. The caller orders and bounds it. A request is sent once, so a paged
 * read builds this again for each page.
 */
function filteredSourceQuery(client: WorkReadClient, source: MyWorkSource, options: SourceReadOptions) {
  const base = client
    .from(source.table)
    .select(source.select, source.skipsUnlisted ? { count: "exact" } : undefined)
    .eq(source.workspaceFilterColumn, options.workspaceId);
  const scoped = applyScope(base, source, options);
  const dueColumn = dueDateColumn(source);
  const undatedToo = Boolean(options.undatedAssigned && source.assigneeColumn && dueColumn);
  let query = applyStaticFilters(scoped.query, source, undatedToo ? dueColumn : null);
  if (source.id === "award_obligations") {
    query = query.or(unsettledObligationFilter(options.now, options.timeZone));
  }
  // Once the questions deadline passes there is nothing left to ask, so a
  // past one is never read, listed as overdue or counted against the cap.
  if (source.id === "proposal_questions_due") {
    query = query.gte("questions_due_at", options.now.toISOString());
  }
  // A source that may be undated keeps its undated rows, except in a read
  // of dated work only, which also takes its soonest rows first.
  const datedRead = Boolean(source.dueColumn && options.datedOnly);
  if (dueColumn) {
    query = applyDueBounds(
      query,
      dueColumn,
      options,
      (Boolean(source.dueColumn) || undatedToo) && !options.datedOnly,
      source.dueIsInstant ? { timeZone: options.timeZone, listingDays: source.id === "grant_application_due" } : null
    );
  }
  if (datedRead && dueColumn) query = query.not(dueColumn, "is", null);
  return { query, departedIncluded: scoped.departedIncluded, dueColumn, datedRead };
}

async function readSource(
  client: WorkReadClient,
  source: MyWorkSource,
  options: SourceReadOptions & { limitPerSource: number; calendar: WorkspaceCalendar }
): Promise<{ result: WorkReadResult; departedIncluded: boolean }> {
  try {
    if (source.id === "stage_gate_holds") {
      return { result: await readStageGateHistory(client, source, options), departedIncluded: true };
    }
    let departedIncluded = true;
    const ordered = () => {
      const read = filteredSourceQuery(client, source, options);
      departedIncluded = read.departedIncluded;
      return read.query.order(read.datedRead && read.dueColumn ? read.dueColumn : source.orderColumn, {
        ascending: read.datedRead ? true : source.orderAscending,
      });
    };
    if (source.skipsUnlisted) {
      const result = await readFirstListed<Record<string, unknown>, { message?: string | null }>(
        (from, to) =>
          ordered().order("id", { ascending: true }).range(from, to) as PromiseLike<
            PagedReadPage<Record<string, unknown>, { message?: string | null }>
          >,
        (row) => source.toItems([row], options).some(item => {
          if (source.id !== "grant_application_due") return true;
          // Check the displayed day before a timed closing can consume a place
          // in the widened candidate window.
          const day = calendarDayOf(item.dueOn, options.timeZone);
          return !!day && (!options.dueBefore || day < options.dueBefore)
            && (!options.dueOnOrAfter || day >= options.dueOnOrAfter)
            && (!options.dueOnOrBefore || day <= options.dueOnOrBefore);
        }),
        options.limitPerSource,
        `${source.readLabel} have more rows than could be read`
      );
      return { result, departedIncluded };
    }
    const readLimit = source.readLimit
      ? source.readLimit(options.limitPerSource)
      : options.limitPerSource;
    const result = await ordered().limit(readLimit);
    return { result, departedIncluded };
  } catch (error) {
    // A thrown read (network, malformed response) is still a failed read, not
    // an empty source; shape it like one so the classification below sees it.
    return {
      result: {
        data: null,
        error: { message: error instanceof Error ? error.message : "read threw" },
      },
      departedIncluded: true,
    };
  }
}

/**
 * Whether an award's deadline and its milestone's are the same day. The award
 * holds an instant and the milestone a date, so they are compared as days on
 * the workspace's calendar. An award date entered as a bare day is midnight
 * UTC and equals the milestone's date outright.
 */
function sameDeadline(left: string | null, right: string | null, timeZone: string): boolean {
  const instant = parseSortableDate(left);
  if (!Number.isFinite(instant) || !Number.isFinite(parseSortableDate(right))) return false;
  return instant === parseSortableDate(right) || calendarDayOf(left, timeZone) === calendarDayOf(right, timeZone);
}

/**
 * Collapse a mirrored obligation only when its readable deadline agrees.
 * A stale or unreadable milestone must not hide the award's current deadline.
 * Keep assignment and milestone status on the original project record.
 */
function deduplicate(items: MyWorkItem[], timeZone: string): MyWorkItem[] {
  const projectRecords = new Map<string, MyWorkItem[]>();
  for (const item of items) {
    if (item.block === "workspace_deadlines" || !item.dedupKey) continue;
    const records = projectRecords.get(item.dedupKey) ?? [];
    records.push(item);
    projectRecords.set(item.dedupKey, records);
  }
  return items.flatMap((item) => {
    if (item.block !== "workspace_deadlines" || !item.dedupKey) return [item];
    const records = projectRecords.get(item.dedupKey);
    if (!records?.length) return [item];
    if (records.every((record) => sameDeadline(item.dueOn, record.dueOn, timeZone))) {
      return [];
    }
    return [{
      ...item,
      detail: `${item.detail ? `${item.detail}. ` : ""}Review the obligation dates: the linked milestone has a different or unreadable deadline.`,
    }];
  });
}

function orderBlock(blockId: MyWorkBlockId, items: MyWorkItem[]): MyWorkItem[] {
  // Undated blocks keep their read order.
  if (!MY_WORK_DATED_BLOCKS.includes(blockId)) return items;
  return sortDeadlineItemsBy(items, (item) => ({
    // The far-future sentinel `sortByEarliestDate` uses, so an item that
    // somehow arrives undated sorts last rather than as the epoch — i.e. as
    // the most overdue thing on the page.
    deadlineAt: item.dueOn ?? "9999-12-31",
    isOverdue: item.isOverdue,
  }));
}

/**
 * Read the queue. Every queried source appears in `perSource` — with its item
 * count, or with the honest reason it contributed nothing — and `items` holds
 * the per-source-capped union, grouped by block, ordered within each block.
 */
export async function loadMyWork(
  supabase: unknown,
  options: LoadMyWorkOptions
): Promise<MyWorkResult> {
  const client = supabase as WorkReadClient;
  const limitPerSource = clampLimit(options.limitPerSource);
  const scope = options.scope ?? DEFAULT_MY_WORK_SCOPE;
  const now = options.now ?? new Date();
  const { calendar } = options;
  const { timeZone } = calendar;

  const reads = new ReadFailureLog();
  const canClear = (source: { id: MyWorkSourceId }) => !options.readOnly || !EDITOR_REVIEW_SOURCES.has(source.id);
  const sources = MY_WORK_SOURCES.filter(
    (source) => canClear(source) && (!options.datedOnly || dueDateColumn(source) !== null)
  );
  // The loader sources are undated, so a read of dated work skips them.
  const loaderSources = options.datedOnly ? [] : MY_WORK_LOADER_SOURCES.filter(canClear);
  const loaderOutcomesRead = Promise.all(
    loaderSources.map((source) =>
      readLoaderSource(supabase, source, { workspaceId: options.workspaceId, limitPerSource })
    )
  );
  const outcomes = await Promise.all(
    sources.map((source) =>
      readSource(client, source, {
        workspaceId: options.workspaceId,
        userId: options.userId,
        scope,
        roster: options.roster,
        limitPerSource,
        dueBefore: options.dueBefore,
        dueOnOrAfter: options.dueOnOrAfter,
        dueOnOrBefore: options.dueOnOrBefore,
        datedOnly: options.datedOnly,
        now,
        timeZone,
        calendar,
      })
    )
  );

  const collected: MyWorkItem[] = [];
  const perSource: Partial<Record<MyWorkSourceId, MyWorkSourceOutcome>> = {};
  const rowsRead: Partial<Record<MyWorkSourceId, number>> = {};
  let departedIncludedInUnassigned = true;

  sources.forEach((source, index) => {
    const { result, departedIncluded } = outcomes[index];
    if (!departedIncluded) departedIncludedInUnassigned = false;
    // Classify first (a pending migration has a truer thing to say than "could
    // not be read"), collect what is left.
    const pending = looksLikePendingSchema(result.error?.message);
    const failed = pending ? false : reads.check(source.readLabel, result);
    const rows = pending || failed ? [] : ((result.data ?? []) as Array<Record<string, unknown>>);
    rowsRead[source.id] = rows.length;
    collected.push(...source.toItems(rows, { now, limitPerSource, timeZone, calendar }));
    perSource[source.id] = { count: 0, pending, failed };
  });

  const loaderOutcomes = await loaderOutcomesRead;
  loaderSources.forEach((source, index) => {
    const outcome = loaderOutcomes[index];
    // A pending migration is named by the page, not counted as an outage.
    const pending = outcome.failures.length > 0 && outcome.failures.every((entry) => entry.pending);
    let failed = false;
    for (const entry of outcome.failures) {
      if (!entry.pending && reads.check(entry.label, { error: { message: entry.message } })) failed = true;
    }
    rowsRead[source.id] = outcome.rowsRead;
    collected.push(...outcome.items);
    perSource[source.id] = { count: 0, pending, failed };
  });

  const kept = deduplicate(collected, timeZone);

  // Counts are what RENDERS, so they are taken after de-duplication — an
  // outcome saying "3" beside two visible rows is a report about the loader
  // rather than about the workspace.
  for (const item of kept) {
    const outcome = perSource[item.sourceId];
    if (outcome) outcome.count += 1;
  }

  const items = MY_WORK_BLOCK_IDS.flatMap((blockId) =>
    orderBlock(
      blockId,
      kept.filter((item) => item.block === blockId)
    )
  );

  return {
    scope,
    items,
    reads,
    perSource,
    rowsRead,
    limitPerSource,
    departedIncludedInUnassigned: scope === "unassigned" ? departedIncludedInUnassigned : true,
  };
}

/**
 * The groups that hold work with a date or an assignee. A hold belongs to a
 * project and a review waits for whoever reaches it, so neither is counted
 * against a person.
 */
const TEAM_WORK_BLOCKS: readonly MyWorkBlockId[] = ["deadlines", "undated", "workspace_deadlines"];

export type TeamWorkResult = {
  /**
   * Every open record due on or before the last day, and every undated one,
   * from the sources that were read whole. Overdue first, then soonest.
   */
  items: MyWorkItem[];
  /**
   * The sources that were not read whole. `items` leaves them out, so a count
   * over it is not a total. With milestones unread it also leaves out award
   * obligations, which a milestone may already count.
   */
  unread: string[];
  reads: ReadFailureLog;
};

/**
 * Everyone's open work in one workspace, through one calendar day, read to the
 * end. `loadMyWork` keeps the soonest few of each source for a list. A count
 * needs every row, so each source is paged in id order with the same filters
 * and the same row rules, and a source that fails or does not finish is named
 * instead of counted short. The caller's own client reads, so a record the
 * reader may not open is not here.
 */
export async function loadTeamWork(
  supabase: unknown,
  options: { workspaceId: string; calendar: WorkspaceCalendar; dueOnOrBefore: string; now?: Date }
): Promise<TeamWorkResult> {
  const client = supabase as WorkReadClient;
  const now = options.now ?? new Date();
  const { calendar } = options;
  const { timeZone } = calendar;
  const sources = MY_WORK_SOURCES.filter((source) => TEAM_WORK_BLOCKS.includes(source.block));
  // Every project, whoever is assigned: that scope asks nothing about the reader or the roster.
  const readOptions: SourceReadOptions = {
    workspaceId: options.workspaceId,
    userId: "",
    scope: "all_projects",
    roster: { ok: false },
    dueOnOrBefore: options.dueOnOrBefore,
    undatedAssigned: true,
    timeZone,
    now,
  };
  const results = await Promise.all(
    sources.map(async (source) => {
      try {
        return await readEveryPageAsResult<Record<string, unknown>>(
          (from, to) =>
            filteredSourceQuery(client, source, readOptions)
              .query.order("id", { ascending: true })
              .range(from, to) as PromiseLike<PagedReadPage<Record<string, unknown>>>,
          `${source.readLabel} have more rows than could be read`
        );
      } catch (error) {
        return { data: null, error: { message: error instanceof Error ? error.message : "read threw" } };
      }
    })
  );

  const reads = new ReadFailureLog();
  const unread: string[] = [];
  let milestonesRead = true;
  const collected: MyWorkItem[] = [];
  sources.forEach((source, index) => {
    const result = results[index];
    if (reads.check(source.readLabel, result) || !result.data) {
      unread.push(source.readLabel);
      if (source.id === "milestones") milestonesRead = false;
      return;
    }
    collected.push(...source.toItems(result.data, { now, limitPerSource: Number.MAX_SAFE_INTEGER, timeZone, calendar }));
  });

  const counted = deduplicate(collected, timeZone).filter((item) => {
    // An award obligation is counted on its milestone when it has one. With
    // milestones unread that cannot be told, and counting it anyway could make
    // the shared line too high, so it is left out and every count stays a floor.
    if (!milestonesRead && item.block === "workspace_deadlines" && item.dedupKey) return false;
    // A spend-by date typed as a day is stored as midnight UTC. West of
    // Greenwich the bound above reads that as the evening before, so the day
    // after the last one arrives too. Keep only days the page would show in range.
    const day = calendarDayOf(item.dueOn, timeZone);
    return !day || day <= options.dueOnOrBefore;
  });

  return { items: orderBlock("deadlines", counted), unread, reads };
}
