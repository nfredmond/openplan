/**
 * The eleven tables `/my-work` reads, in memory, WITH POSTGREST'S JOIN
 * SEMANTICS ACTUALLY APPLIED — and one seeded workspace to read them from.
 *
 * WHY A FAKE THIS ELABORATE, AND WHY IT IS SHARED. Five of the eleven sources
 * (`project_deliverables`, `project_milestones`, `project_submittals`,
 * `project_issues`, `engagement_items`) carry no workspace_id of their own: the
 * ONLY thing scoping
 * them to the viewed workspace is the `!inner` embed on `projects` plus the
 * `.eq("projects.workspace_id", …)` filter in the descriptor's select string. A
 * fixture-replaying double would answer the same rows however it was queried,
 * so every test over it would pass with the join deleted. This one implements
 * the difference that matters:
 *
 *   - `projects!inner(...)` + mismatched embed filter → the ROW IS DROPPED;
 *   - plain `projects(...)`  + mismatched embed filter → the row is KEPT and the
 *     embed is nulled (what PostgREST actually does — and exactly the
 *     cross-tenant listing leak the `!inner` exists to prevent).
 *
 * It also projects ONLY the selected columns, so a column missing from a
 * descriptor's `select` surfaces as a broken title here rather than as
 * `undefined` in production — untyped Supabase clients never check projections
 * at build time.
 *
 * It is a shared helper because the queue's reader and the page that renders it
 * must be tested against the SAME workspace. A board test built from
 * hand-written items proves the renderer and nothing else; built from these
 * rows, through the real loader, it proves the feature. (This repository's
 * recorded lesson: a described fixture proves the assertion, only a built one
 * proves the feature.)
 */

import { loadMyWork } from "@/lib/my-work/query";
import type { MyWorkItem, MyWorkResult, MyWorkScope } from "@/lib/my-work/types";
import type { ProjectAssigneeRoster } from "@/lib/projects/assignee-roster";
import { splitTopLevel } from "./split-top-level";
import { calendarIn } from "./workspace-calendar";

// ── The fake ────────────────────────────────────────────────────────────────

type Row = Record<string, unknown>;
export type Db = Record<string, Row[]>;

/** FK graph the embeds resolve through — child table → embed name → relation. */
const RELATIONS: Record<string, Record<string, { fk: string; parent: string }>> = {
  projects: { workspaces: { fk: "workspace_id", parent: "workspaces" } },
  workspace_members: { workspaces: { fk: "workspace_id", parent: "workspaces" } },
  land_use_plan_implementation_actions: {
    land_use_plan_versions: { fk: "version_id", parent: "land_use_plan_versions" },
  },
  land_use_plan_versions: { land_use_plans: { fk: "plan_id", parent: "land_use_plans" } },
  project_deliverables: { projects: { fk: "project_id", parent: "projects" } },
  active_project_milestones: {
    projects: { fk: "project_id", parent: "projects" },
    funding_awards: { fk: "funding_award_id", parent: "funding_awards" },
  },
  active_project_submittals: {
    projects: { fk: "project_id", parent: "projects" },
    funding_awards: { fk: "funding_award_id", parent: "funding_awards" },
  },
  legacy_calendar_funding_awards: { projects: { fk: "project_id", parent: "projects" } },
  project_milestones: {
    projects: { fk: "project_id", parent: "projects" },
    funding_awards: { fk: "funding_award_id", parent: "funding_awards" },
  },
  project_submittals: {
    projects: { fk: "project_id", parent: "projects" },
    funding_awards: { fk: "funding_award_id", parent: "funding_awards" },
  },
  project_issues: { projects: { fk: "project_id", parent: "projects" } },
  stage_gate_decisions: { projects: { fk: "project_id", parent: "projects" } },
  funding_opportunities: { projects: { fk: "project_id", parent: "projects" } },
  rtp_cycles: { workspaces: { fk: "workspace_id", parent: "workspaces" } },
  rtp_extraction_candidates: { rtp_extraction_runs: { fk: "run_id", parent: "rtp_extraction_runs" } },
  rtp_extraction_runs: { kb_documents: { fk: "kb_document_id", parent: "kb_documents" } },
  project_rtp_cycle_links: { projects: { fk: "project_id", parent: "projects" } },
  award_contributions: { funding_awards: { fk: "award_id", parent: "funding_awards" } },
  funding_awards: { projects: { fk: "project_id", parent: "projects" } },
  billing_invoice_records: { projects: { fk: "project_id", parent: "projects" } },
  // Engagement comments are scoped through their CAMPAIGN, and the campaign's
  // project is a second hop — the only two-level embed in the queue, and the
  // reason `projectRow` recurses.
  engagement_items: {
    engagement_campaigns: { fk: "campaign_id", parent: "engagement_campaigns" },
  },
  engagement_campaigns: { projects: { fk: "project_id", parent: "projects" } },
  program_work_program_reviews: { programs: { fk: "program_id", parent: "programs" } },
  aerial_processing_jobs: { aerial_missions: { fk: "mission_id", parent: "aerial_missions" } },
  reports: {
    rtp_cycles: { fk: "rtp_cycle_id", parent: "rtp_cycles" },
    projects: { fk: "project_id", parent: "projects" },
    engagement_campaigns: { fk: "engagement_campaign_id", parent: "engagement_campaigns" },
    land_use_plans: { fk: "land_use_plan_id", parent: "land_use_plans" },
  },
  funding_opportunity_safety_seeds: {
    funding_opportunities: { fk: "opportunity_id", parent: "funding_opportunities" },
    report_artifacts: { fk: "artifact_id", parent: "report_artifacts" },
  },
};

/**
 * To-many embeds, written `alias:child_table(...)` or `child_table!fk(...)` in a
 * select. PostgREST returns the matching child rows as an array, projected to
 * the listed columns, ordered and limited per parent by `referencedTable`.
 */
const CHILD_RELATIONS: Record<string, Record<string, { fk: string }>> = {
  projects: { project_funding_profiles: { fk: "project_id" } },
  funding_opportunities: { funding_awards: { fk: "funding_opportunity_id" } },
  funding_awards: { project_milestones: { fk: "funding_award_id" } },
  model_runs: { model_run_stages: { fk: "run_id" } },
  reports: { report_artifacts: { fk: "report_id" } },
  scenario_sets: { scenario_entries: { fk: "scenario_set_id" } },
};

/** To-one embeds written `alias:table!foreign_key(...)`, keyed by the alias. */
const ALIASED_PARENTS: Record<string, Record<string, { fk: string; parent: string }>> = {
  funding_awards: { current_terms: { fk: "current_handoff_revision_id", parent: "funding_award_handoff_revisions" } },
};

/** PostgREST's `max_rows` on this deployment: a longer answer is cut, with no error. */
export const FAKE_POSTGREST_MAX_ROWS = 1000;

type OrderKey = { column: string; ascending: boolean };
/** Per-embed ordering and limit, keyed by the referenced table name. */
type ChildShaping = Record<string, { orders: OrderKey[]; limit: number | null }>;

function sortRows(rows: Row[], orders: readonly OrderKey[]): Row[] {
  if (orders.length === 0) return rows;
  return [...rows].sort((a, b) => {
    for (const { column, ascending } of orders) {
      const compared = String(a[column] ?? "").localeCompare(String(b[column] ?? ""));
      if (compared !== 0) return ascending ? compared : -compared;
    }
    return 0;
  });
}

function childRows(db: Db, table: string, name: string, row: Row, nodes: SelectNode[], shaping: ChildShaping): Row[] | null {
  const child = CHILD_RELATIONS[table]?.[name];
  if (!child) return null;
  const shape = shaping[name] ?? { orders: [], limit: null };
  const matched = sortRows((db[name] ?? []).filter((candidate) => candidate[child.fk] === row.id), shape.orders);
  const limited = shape.limit === null ? matched : matched.slice(0, shape.limit);
  return limited.map((candidate) => projectRow(db, name, candidate, nodes, new Set(), shaping) as Row);
}

type SelectNode =
  | { kind: "column"; name: string }
  | { kind: "embed"; name: string; inner: boolean; children: SelectNode[] };

function parseSelect(select: string): SelectNode[] {
  return splitTopLevel(select).map((rawPart) => {
    const part = rawPart.trim();
    const parenIndex = part.indexOf("(");
    if (parenIndex === -1) return { kind: "column", name: part };
    const head = part.slice(0, parenIndex);
    const inner = head.endsWith("!inner");
    return {
      kind: "embed",
      name: head.split("!")[0],
      inner,
      children: parseSelect(part.slice(parenIndex + 1, part.lastIndexOf(")"))),
    };
  });
}

/** Whether every embed hop along a dotted filter path is declared `!inner` in the select. */
function pathIsAllInner(nodes: SelectNode[], path: string[]): boolean {
  let current = nodes;
  for (const hop of path.slice(0, -1)) {
    const node = current.find((candidate) => candidate.kind === "embed" && candidate.name === hop);
    if (!node || node.kind !== "embed" || !node.inner) return false;
    current = node.children;
  }
  return true;
}

const DROP = Symbol("drop");

function lookupParent(db: Db, table: string, embedName: string, row: Row): Row | null {
  const relation = RELATIONS[table]?.[embedName];
  if (!relation) throw new Error(`fake has no relation ${table} -> ${embedName}`);
  return (db[relation.parent] ?? []).find((parent) => parent.id === row[relation.fk]) ?? null;
}

function projectRow(
  db: Db,
  table: string,
  row: Row,
  nodes: SelectNode[],
  nulledEmbeds: ReadonlySet<string>,
  shaping: ChildShaping = {}
): Row | typeof DROP {
  const out: Row = {};
  for (const node of nodes) {
    if (node.kind === "column") {
      // `alias:column->key::text`: NULL for a missing key, the text "null" for a stored null.
      const scalar = /^(\w+):(\w+)->>(\w+)$/.exec(node.name);
      if (scalar) {
        const [, alias, column, key] = scalar;
        const value = (row[column] as Row | undefined)?.[key];
        out[alias] = value == null ? null : String(value);
        continue;
      }
      const jsonText = /^(\w+):(\w+)->(\w+)::text$/.exec(node.name);
      if (jsonText) {
        const [, alias, column, key] = jsonText;
        const value = row[column];
        out[alias] = value && typeof value === "object" && !Array.isArray(value) && Object.hasOwn(value, key)
          ? JSON.stringify((value as Row)[key]) ?? null : null;
        continue;
      }
      const cast = /^(\w+)::text$/.exec(node.name);
      if (cast) {
        const value = row[cast[1]];
        out[cast[1]] = value == null ? null : String(value);
        continue;
      }
      const [name, column = name] = node.name.split(":");
      // `alias:column->key->>key`: NULL when any step is missing.
      const [first, ...keys] = column.split(/->>?/);
      out[name] = keys.reduce<unknown>((value, key) => (value as Row | null | undefined)?.[key] ?? null, row[first]);
      continue;
    }
    if (nulledEmbeds.has(node.name)) {
      out[node.name] = null;
      continue;
    }
    if (node.name.includes(":")) {
      const [alias, childTable] = node.name.split(":");
      const aliased = ALIASED_PARENTS[table]?.[alias];
      if (aliased) {
        const parent = (db[aliased.parent] ?? []).find((candidate) => candidate.id === row[aliased.fk]);
        out[alias] = parent ? projectRow(db, aliased.parent, parent, node.children, new Set()) : null;
        continue;
      }
      const child = CHILD_RELATIONS[table]?.[childTable];
      if (!child) throw new Error(`fake has no child relation ${table} -> ${childTable}`);
      out[alias] = (db[childTable] ?? [])
        .filter((candidate) => candidate[child.fk] === row.id)
        .map((candidate) => projectRow(db, childTable, candidate, node.children, new Set()));
      continue;
    }
    const children = childRows(db, table, node.name, row, node.children, shaping);
    if (children) {
      out[node.name] = children;
      continue;
    }
    const parent = lookupParent(db, table, node.name, row);
    if (!parent) {
      if (node.inner) return DROP;
      out[node.name] = null;
      continue;
    }
    const relation = RELATIONS[table][node.name];
    const sub = projectRow(db, relation.parent, parent, node.children, new Set(), shaping);
    if (sub === DROP) {
      if (node.inner) return DROP;
      out[node.name] = null;
      continue;
    }
    out[node.name] = sub;
  }
  return out;
}

function resolvePathValue(db: Db, table: string, row: Row, path: string[]): unknown {
  let currentRow: Row | null = row;
  let currentTable = table;
  for (const hop of path.slice(0, -1)) {
    if (!currentRow) return undefined;
    const parent = lookupParent(db, currentTable, hop, currentRow);
    currentTable = RELATIONS[currentTable][hop].parent;
    currentRow = parent;
  }
  return currentRow ? currentRow[path[path.length - 1]] : undefined;
}

type Filter =
  | { kind: "eq"; path: string[]; value: unknown }
  | { kind: "in"; column: string; values: readonly string[] }
  | { kind: "neq"; column: string; value: unknown }
  | { kind: "notNull"; column: string }
  | { kind: "isObject"; column: string }
  | { kind: "notIn"; column: string; values: string[] }
  | { kind: "or"; clauses: string[] }
  /** Date bounds compare as strings, as ISO dates and timestamps do in PostgREST. */
  | { kind: "range"; column: string; op: "lt" | "gte" | "lte"; value: string };

/**
 * `col.is.null`, `col.not.in.(a,b)`, a quoted date bound `col.lt."2026-10-10"`
 * and `and(...)` of bounds: the shapes the loader builds.
 */
function evaluateOrClause(clause: string, row: Row): boolean {
  const andMatch = /^and\((.*)\)$/.exec(clause.trim());
  if (andMatch) return splitTopLevel(andMatch[1]).every((inner) => evaluateOrClause(inner, row));
  const rangeMatch = /^([a-z_]+)\.(lt|gt|gte|lte)\."([^"]*)"$/.exec(clause.trim());
  if (rangeMatch) {
    const [, column, op, bound] = rangeMatch;
    const cell = row[column];
    // NULL compares as unknown in PostgREST, so a bound never keeps it.
    if (typeof cell !== "string") return false;
    return op === "lt" ? cell < bound : op === "gt" ? cell > bound : op === "gte" ? cell >= bound : cell <= bound;
  }
  const isNullMatch = /^([a-z_]+)\.is\.null$/.exec(clause.trim());
  if (isNullMatch) return row[isNullMatch[1]] === null || row[isNullMatch[1]] === undefined;
  const oneOf = /^([a-z_]+)\.(?:eq\.([^(]+)|in\.\(([^)]*)\))$/.exec(clause.trim());
  if (oneOf) return (oneOf[2] ?? oneOf[3]).split(",").includes(String(row[oneOf[1]]));
  const notInMatch = /^([a-z_]+)\.not\.in\.\(([^)]*)\)$/.exec(clause.trim());
  if (notInMatch) {
    const value = row[notInMatch[1]];
    // PostgREST: NULL is not IN anything, and NOT IN over NULL is NULL — the
    // row does not match. The `is.null` alternative is what covers those.
    if (value === null || value === undefined) return false;
    return !notInMatch[2]
      .split(",")
      .map((entry) => entry.trim())
      .includes(String(value));
  }
  throw new Error(`fake cannot evaluate or-clause: ${clause}`);
}

function runQuery(
  db: Db,
  table: string,
  select: string,
  filters: Filter[],
  orders: readonly OrderKey[],
  limitCount: number | null,
  range: { from: number; to: number } | null = null,
  shaping: ChildShaping = {},
  maxRows = FAKE_POSTGREST_MAX_ROWS
): Row[] {
  const nodes = parseSelect(select);
  const kept: Row[] = [];

  for (const row of db[table] ?? []) {
    let dropped = false;
    const nulled = new Set<string>();
    for (const filter of filters) {
      if (filter.kind === "neq") {
        if (resolvePathValue(db, table, row, filter.column.split(".")) === filter.value) {
          dropped = true;
          break;
        }
        continue;
      }
      if (filter.kind === "notNull") {
        if (row[filter.column] === null || row[filter.column] === undefined) {
          dropped = true;
          break;
        }
        continue;
      }
      if (filter.kind === "isObject") {
        const cell = row[filter.column];
        if (!cell || typeof cell !== "object" || Array.isArray(cell)) {
          dropped = true;
          break;
        }
        continue;
      }
      if (filter.kind === "in") {
        if (!filter.values.includes(String(resolvePathValue(db, table, row, filter.column.split("."))))) {
          dropped = true;
          break;
        }
        continue;
      }
      if (filter.kind === "notIn") {
        if (filter.values.includes(String(row[filter.column]))) {
          dropped = true;
          break;
        }
        continue;
      }
      if (filter.kind === "range") {
        const cell = row[filter.column];
        const value = typeof cell === "string" ? cell : null;
        const keep =
          value !== null &&
          (filter.op === "lt" ? value < filter.value : filter.op === "gte" ? value >= filter.value : value <= filter.value);
        if (!keep) {
          dropped = true;
          break;
        }
        continue;
      }
      if (filter.kind === "or") {
        if (!filter.clauses.some((clause) => evaluateOrClause(clause, row))) {
          dropped = true;
          break;
        }
        continue;
      }
      if (filter.path.length === 1) {
        if (row[filter.path[0]] !== filter.value) {
          dropped = true;
          break;
        }
        continue;
      }
      const value = resolvePathValue(db, table, row, filter.path);
      if (value === filter.value) continue;
      // THE SEMANTICS UNDER TEST: an embed filter only removes the parent row
      // when the whole path is `!inner`; otherwise PostgREST nulls the embed
      // and keeps the row — the leak shape.
      if (pathIsAllInner(nodes, filter.path)) {
        dropped = true;
        break;
      }
      nulled.add(filter.path[0]);
    }
    if (dropped) continue;
    const projected = projectRow(db, table, row, nodes, nulled, shaping);
    if (projected === DROP) continue;
    kept.push(projected);
  }

  let rows = sortRows(kept, orders);
  if (range) rows = rows.slice(range.from, range.to + 1);
  if (limitCount !== null) rows = rows.slice(0, limitCount);
  return rows.slice(0, maxRows);
}

/** Model the three security-invoker views without replacing their base history. */
function withAwardCalendarViews(db: Db): Db {
  const current = db.current_award_handoff_records ?? [];
  const active = (table: string, key: string) => (db[table] ?? []).filter((row) =>
    row.handoff_origin_revision_id == null || current.some((occurrence) => occurrence[key] === row.id)
  );
  return {
    ...db,
    active_project_milestones: active("project_milestones", "milestone_id"),
    active_project_submittals: active("project_submittals", "submittal_id"),
    legacy_calendar_funding_awards: (db.funding_awards ?? []).filter((row) => row.current_handoff_revision_id == null),
  };
}

type FakeResult = { data: unknown; error: { message: string } | null; count?: number | null };

export function createFakeSupabase(
  db: Db,
  failures: Record<string, string> = {},
  intercept?: (result: FakeResult, query: { table: string; range: { from: number; to: number } | null }) => FakeResult
) {
  const selects: Record<string, string> = {};
  const limits: Record<string, number> = {};
  const countSelects: Record<string, string> = {};
  /** Every read, with each chained call in order, so a test can assert the filter it relies on. */
  const queries: Array<{ table: string; ops: Array<{ verb: string; args: unknown[] }> }> = [];
  /** The column list of each entry in `queries`, at the same index. */
  const querySelects: string[] = [];
  const client = {
    from(table: string) {
      return {
        select(select: string, options?: { count?: "exact" }) {
          selects[table] = select;
          if (options?.count) countSelects[table] = options.count;
          const ops: Array<{ verb: string; args: unknown[] }> = [];
          queries.push({ table, ops });
          querySelects.push(select);
          const filters: Filter[] = [];
          const orders: OrderKey[] = [];
          let limitCount: number | null = null;
          let range: { from: number; to: number } | null = null;
          const shaping: ChildShaping = {};
          const builder = {
            eq(column: string, value: unknown) {
              ops.push({ verb: "eq", args: [column, value] });
              filters.push({ kind: "eq", path: column.split("."), value });
              return builder;
            },
            neq(column: string, value: unknown) {
              ops.push({ verb: "neq", args: [column, value] });
              filters.push({ kind: "neq", column, value });
              return builder;
            },
            in(column: string, values: readonly string[]) {
              ops.push({ verb: "in", args: [column, values] });
              filters.push({ kind: "in", column, values });
              return builder;
            },
            /** Only `@> '{}'`, which every jsonb object passes and nothing else does. */
            contains(column: string, value: Record<string, unknown>) {
              ops.push({ verb: "contains", args: [column, value] });
              if (Object.keys(value).length) throw new Error("fake can only apply contains(column, {})");
              filters.push({ kind: "isObject", column });
              return builder;
            },
            is(column: string, value: null) {
              ops.push({ verb: "is", args: [column, value] });
              filters.push({ kind: "or", clauses: [`${column}.is.${String(value)}`] });
              return builder;
            },
            not(column: string, operator: string, value: unknown) {
              ops.push({ verb: "not", args: [column, operator, value] });
              if (operator === "is" && value === null) {
                filters.push({ kind: "notNull", column });
                return builder;
              }
              if (operator === "in") {
                const inner = String(value).replace(/^\(|\)$/g, "");
                filters.push({
                  kind: "notIn",
                  column,
                  values: inner.split(",").map((entry) => entry.trim()),
                });
                return builder;
              }
              throw new Error(`fake cannot apply not(${column}, ${operator})`);
            },
            or(filter: string) {
              ops.push({ verb: "or", args: [filter] });
              filters.push({ kind: "or", clauses: splitTopLevel(filter) });
              return builder;
            },
            lt(column: string, value: string) {
              ops.push({ verb: "lt", args: [column, value] });
              filters.push({ kind: "range", column, op: "lt", value });
              return builder;
            },
            gte(column: string, value: string) {
              ops.push({ verb: "gte", args: [column, value] });
              filters.push({ kind: "range", column, op: "gte", value });
              return builder;
            },
            lte(column: string, value: string) {
              ops.push({ verb: "lte", args: [column, value] });
              filters.push({ kind: "range", column, op: "lte", value });
              return builder;
            },
            order(column: string, options?: { ascending?: boolean; referencedTable?: string }) {
              ops.push({ verb: "order", args: [column, options] });
              const key = { column, ascending: options?.ascending === true };
              if (options?.referencedTable) {
                const shape = (shaping[options.referencedTable] ??= { orders: [], limit: null });
                shape.orders.push(key);
              } else {
                orders.push(key);
              }
              return builder;
            },
            limit(count: number, options?: { referencedTable?: string }) {
              ops.push({ verb: "limit", args: [count, options] });
              if (options?.referencedTable) {
                (shaping[options.referencedTable] ??= { orders: [], limit: null }).limit = count;
                return builder;
              }
              limitCount = count;
              limits[table] = count;
              return builder;
            },
            range(from: number, to: number) {
              ops.push({ verb: "range", args: [from, to] });
              range = { from, to };
              return builder;
            },
            maybeSingle(): Promise<FakeResult> {
              ops.push({ verb: "maybeSingle", args: [] });
              return builder.then((result) => {
                if (!Array.isArray(result.data)) return result;
                if (result.data.length > 1) return { data: null, error: { message: "Multiple rows returned" } };
                return { ...result, data: result.data[0] ?? null };
              });
            },
            then<T>(resolve: (result: FakeResult) => T, reject?: (reason: unknown) => T): Promise<T> {
              const failure = failures[table];
              const result: FakeResult = failure
                ? { data: null, error: { message: failure } }
                : { data: runQuery(withAwardCalendarViews(db), table, select, filters, orders, limitCount, range, shaping), error: null };
              if (options?.count === "exact" && !failure) {
                result.count = runQuery(withAwardCalendarViews(db), table, select, filters, [], null, null, shaping, Infinity).length;
              }
              return Promise.resolve().then(() => intercept ? intercept(result, { table, range }) : result).then(resolve, reject);
            },
          };
          return builder;
        },
      };
    },
  };
  return { client, selects, limits, queries, querySelects, countSelects };
}

// ── Fixtures ────────────────────────────────────────────────────────────────

export const WS_A = "aaaaaaaa-0000-4000-8000-000000000001";
export const WS_B = "bbbbbbbb-0000-4000-8000-000000000002";
export const P1 = "11111111-0000-4000-8000-000000000001";
export const P2 = "22222222-0000-4000-8000-000000000002";
export const P_B = "33333333-0000-4000-8000-000000000003";
export const ME = "44444444-0000-4000-8000-000000000004";
export const TEAMMATE = "55555555-0000-4000-8000-000000000005";
/** Assigned work whose person is no longer on the roster. */
export const DEPARTED = "66666666-0000-4000-8000-000000000006";
export const AWARD_MIRRORED = "77777777-0000-4000-8000-000000000007";
export const AWARD_PLAIN = "88888888-0000-4000-8000-000000000008";
export const CAMPAIGN_A = "99999999-0000-4000-8000-000000000009";
/** A campaign in WS_A with NO project — a comment on it is a workspace record. */
export const CAMPAIGN_UNLINKED = "99999999-0000-4000-8000-000000000010";
export const CAMPAIGN_B = "99999999-0000-4000-8000-000000000011";
export const MODEL_A = "cccccccc-0000-4000-8000-000000000012";
export const REPORT_A = "dddddddd-0000-4000-8000-000000000013";
export const RTP_CHAPTER_A = "eeeeeeee-0000-4000-8000-000000000014";

export const NOW = new Date("2026-08-11T12:00:00Z");

export const ROSTER: ProjectAssigneeRoster = {
  ok: true,
  members: [
    { userId: ME, email: "planner@example.gov", role: "member" },
    { userId: TEAMMATE, email: "colleague@example.gov", role: "member" },
  ],
};

export function buildDb(): Db {
  return {
    projects: [
      { id: P1, workspace_id: WS_A, name: "Corridor Rehabilitation" },
      { id: P2, workspace_id: WS_A, name: "Bridge Condition Study" },
      { id: P_B, workspace_id: WS_B, name: "Another Workspace's Plan" },
    ],
    project_deliverables: [
      {
        id: "d-mine-overdue",
        project_id: P1,
        title: "Existing conditions memo",
        summary: null,
        status: "in_progress",
        due_date: "2026-08-01",
        owner_label: null,
        assignee_user_id: ME,
      },
      {
        id: "d-mine-upcoming",
        project_id: P1,
        title: "Draft alternatives",
        summary: null,
        status: "not_started",
        due_date: "2026-09-01",
        owner_label: null,
        assignee_user_id: ME,
      },
      {
        id: "d-teammate",
        project_id: P2,
        title: "Field review notes",
        summary: null,
        status: "in_progress",
        due_date: "2026-08-05",
        owner_label: null,
        assignee_user_id: TEAMMATE,
      },
      {
        id: "d-unassigned",
        project_id: P2,
        title: "Public meeting materials",
        summary: null,
        status: "not_started",
        due_date: "2026-08-20",
        owner_label: "Outside design consultant",
        assignee_user_id: null,
      },
      {
        id: "d-departed",
        project_id: P1,
        title: "Traffic count summary",
        summary: null,
        status: "in_progress",
        due_date: "2026-08-02",
        owner_label: null,
        assignee_user_id: DEPARTED,
      },
      {
        id: "d-complete",
        project_id: P1,
        title: "Kickoff agenda",
        summary: null,
        status: "complete",
        due_date: "2026-07-01",
        owner_label: null,
        assignee_user_id: ME,
      },
      {
        // THE DECOY: another workspace's deliverable, assigned to the same
        // person. Only the `!inner` embed keeps it off this queue.
        id: "d-decoy",
        project_id: P_B,
        title: "Decoy deliverable from another workspace",
        summary: null,
        status: "in_progress",
        due_date: "2026-08-03",
        owner_label: null,
        assignee_user_id: ME,
      },
    ],
    project_milestones: [
      {
        id: "m-mine",
        project_id: P1,
        title: "Environmental scoping complete",
        status: "in_progress",
        target_date: "2026-08-15",
        owner_label: null,
        assignee_user_id: ME,
        milestone_type: "schedule",
        phase_code: "environmental",
        funding_award_id: null,
      },
      {
        id: "m-obligation",
        project_id: P1,
        title: "Obligate construction funds",
        status: "not_started",
        target_date: "2026-09-10",
        owner_label: null,
        assignee_user_id: ME,
        milestone_type: "obligation",
        phase_code: "programming",
        funding_award_id: AWARD_MIRRORED,
      },
      {
        id: "m-decoy",
        project_id: P_B,
        title: "Decoy milestone",
        status: "in_progress",
        target_date: "2026-08-04",
        owner_label: null,
        assignee_user_id: ME,
        milestone_type: "schedule",
        phase_code: "initiation",
        funding_award_id: null,
      },
    ],
    project_submittals: [
      {
        id: "s-mine",
        project_id: P1,
        title: "Authorization packet",
        status: "internal_review",
        due_date: "2026-08-12",
        agency_label: "State DOT district office",
        submittal_type: "authorization_packet",
        assignee_user_id: ME,
      },
      {
        id: "s-accepted",
        project_id: P1,
        title: "Progress report 1",
        status: "accepted",
        due_date: "2026-07-01",
        agency_label: "State DOT district office",
        submittal_type: "progress_report",
        assignee_user_id: ME,
      },
      {
        // Sent and past its due date: with the reviewer, not late work.
        id: "s-sent",
        project_id: P1,
        title: "Environmental packet",
        status: "submitted",
        due_date: "2026-08-03",
        agency_label: "State DOT district office",
        submittal_type: "other",
        assignee_user_id: ME,
      },
      {
        id: "s-decoy",
        project_id: P_B,
        title: "Decoy submittal",
        status: "draft",
        due_date: "2026-08-06",
        agency_label: null,
        submittal_type: "other",
        assignee_user_id: ME,
      },
    ],
    project_issues: [
      {
        id: "i-mine",
        project_id: P1,
        title: "Right-of-way conflict at the north approach",
        status: "open",
        severity: "high",
        owner_label: null,
        assignee_user_id: ME,
        created_at: "2026-08-01T00:00:00Z",
      },
      {
        id: "i-resolved",
        project_id: P1,
        title: "Survey access resolved",
        status: "resolved",
        severity: "low",
        owner_label: null,
        assignee_user_id: ME,
        created_at: "2026-07-01T00:00:00Z",
      },
      {
        id: "i-decoy",
        project_id: P_B,
        title: "Decoy issue",
        status: "open",
        severity: "critical",
        owner_label: null,
        assignee_user_id: ME,
        created_at: "2026-08-02T00:00:00Z",
      },
    ],
    stage_gate_decisions: [
      {
        id: "g-hold-p1",
        workspace_id: WS_A,
        project_id: P1,
        template_id: "ca_stage_gates_v0_1",
        gate_id: "G03_ENVIRONMENTAL_CEQA_VMT_METHOD",
        decision: "HOLD",
        rationale: "Cultural resources survey outstanding",
        decided_at: "2026-08-05T00:00:00Z",
      },
      {
        // Held in July, PASSED in August. The project is not blocked, and a
        // queue that showed the July row would send someone to unblock it.
        id: "g-pass-p2",
        workspace_id: WS_A,
        project_id: P2,
        gate_id: "programming",
        decision: "PASS",
        rationale: "Programming confirmed",
        decided_at: "2026-08-06T00:00:00Z",
      },
      {
        id: "g-hold-p2-old",
        workspace_id: WS_A,
        project_id: P2,
        gate_id: "programming",
        decision: "HOLD",
        rationale: "Awaiting programming confirmation",
        decided_at: "2026-07-01T00:00:00Z",
      },
      {
        id: "g-orphan",
        workspace_id: WS_A,
        project_id: null,
        gate_id: "environmental_clearance",
        decision: "HOLD",
        rationale: "Unattributed legacy decision",
        decided_at: "2026-08-07T00:00:00Z",
      },
      {
        id: "g-decoy",
        workspace_id: WS_B,
        project_id: P_B,
        gate_id: "environmental_clearance",
        decision: "HOLD",
        rationale: "Decoy hold",
        decided_at: "2026-08-08T00:00:00Z",
      },
    ],
    funding_opportunities: [
      {
        id: "f-pending",
        workspace_id: WS_A,
        project_id: P1,
        title: "Active transportation program call",
        opportunity_status: "open",
        decision_state: "monitor",
        closes_at: "2026-08-30T00:00:00Z",
        decision_due_at: "2026-08-01T00:00:00Z",
        agency_name: "State transportation agency",
      },
      {
        id: "f-decided",
        workspace_id: WS_A,
        project_id: P2,
        title: "Bridge program call",
        opportunity_status: "open",
        decision_state: "pursue",
        closes_at: "2026-09-30T00:00:00Z",
        decision_due_at: "2026-08-20T00:00:00Z",
        agency_name: "State transportation agency",
      },
      {
        id: "f-decoy",
        workspace_id: WS_B,
        project_id: P_B,
        title: "Decoy opportunity",
        opportunity_status: "open",
        decision_state: "monitor",
        closes_at: "2026-08-30T00:00:00Z",
        decision_due_at: "2026-08-02T00:00:00Z",
        agency_name: null,
      },
    ],
    funding_awards: [
      {
        id: AWARD_MIRRORED,
        workspace_id: WS_A,
        project_id: P1,
        title: "Construction award",
        obligation_due_at: "2026-09-10T00:00:00Z",
        spending_status: "not_started",
        risk_flag: "watch",
      },
      {
        id: AWARD_PLAIN,
        workspace_id: WS_A,
        project_id: P2,
        title: "Planning award",
        obligation_due_at: "2026-08-25T00:00:00Z",
        spending_status: "active",
        risk_flag: "none",
      },
      {
        id: "a-spent",
        workspace_id: WS_A,
        project_id: P1,
        title: "Closed-out award",
        obligation_due_at: "2026-08-09T00:00:00Z",
        spending_status: "fully_spent",
        risk_flag: "none",
      },
      {
        id: "a-decoy",
        workspace_id: WS_B,
        project_id: P_B,
        title: "Decoy award",
        obligation_due_at: "2026-08-03T00:00:00Z",
        spending_status: "active",
        risk_flag: "none",
      },
    ],
    engagement_campaigns: [
      { id: CAMPAIGN_A, workspace_id: WS_A, title: "Downtown circulation study", project_id: P1 },
      {
        id: CAMPAIGN_UNLINKED,
        workspace_id: WS_A,
        title: "Countywide bike survey",
        project_id: null,
      },
      { id: CAMPAIGN_B, workspace_id: WS_B, title: "Decoy campaign", project_id: P_B },
    ],
    engagement_items: [
      {
        // Oldest pending, so it must sort FIRST — this queue answers "who has
        // been waiting longest", the opposite of every other source here.
        id: "c-pending-oldest",
        campaign_id: CAMPAIGN_A,
        title: null,
        body: "The crossing at 4th and Main is impossible to use with a stroller and the signal is far too short for anyone walking slowly.",
        status: "pending",
        source_type: "public",
        created_at: "2026-07-20T00:00:00Z",
      },
      {
        id: "c-flagged",
        campaign_id: CAMPAIGN_A,
        title: "Speeding on Elm",
        body: "Cars regularly exceed the limit here.",
        status: "flagged",
        source_type: "public",
        created_at: "2026-08-02T00:00:00Z",
      },
      {
        id: "c-pending-unlinked",
        campaign_id: CAMPAIGN_UNLINKED,
        title: "Bike lane request",
        body: "Please stripe a lane on Ridge Road.",
        status: "pending",
        source_type: "internal",
        created_at: "2026-08-04T00:00:00Z",
      },
      {
        // Already moderated — neither pending nor flagged, so it is off the queue.
        id: "c-approved",
        campaign_id: CAMPAIGN_A,
        title: "Thanks for the new signal",
        body: "It works well.",
        status: "approved",
        source_type: "public",
        created_at: "2026-07-01T00:00:00Z",
      },
      {
        id: "c-rejected",
        campaign_id: CAMPAIGN_A,
        title: "Off topic",
        body: "Unrelated.",
        status: "rejected",
        source_type: "public",
        created_at: "2026-07-02T00:00:00Z",
      },
      {
        // THE DECOY: another workspace's resident, waiting for moderation.
        // `engagement_items` has no workspace_id — only the `!inner` embed on
        // engagement_campaigns keeps this off WS_A's queue, and leaking it
        // would put one agency's residents in another agency's inbox.
        id: "c-decoy",
        campaign_id: CAMPAIGN_B,
        title: "Decoy comment from another workspace",
        body: "Should never appear.",
        status: "pending",
        source_type: "public",
        created_at: "2026-07-10T00:00:00Z",
      },
    ],
    model_runs: [
      {
        id: "r-failed-recent",
        workspace_id: WS_A,
        model_id: MODEL_A,
        run_title: "Corridor screening — build alternative",
        status: "failed",
        error_message: "Worker exited before writing skims",
        engine_key: "aequilibrae",
        created_at: "2026-08-09T00:00:00Z",
      },
      {
        // Failed with NO recorded cause. The queue must say so rather than
        // inventing one — the recorded "a failed run said Run recorded" defect.
        id: "r-failed-no-cause",
        workspace_id: WS_A,
        model_id: MODEL_A,
        run_title: "Corridor screening — no build",
        status: "failed",
        error_message: null,
        engine_key: "activitysim",
        created_at: "2026-08-08T00:00:00Z",
      },
      {
        // Failed in JUNE — outside the window, so it is history rather than
        // inbox. Its absence is what keeps this block emptiable.
        id: "r-failed-stale",
        workspace_id: WS_A,
        model_id: MODEL_A,
        run_title: "Old screening attempt",
        status: "failed",
        error_message: "Network package missing",
        engine_key: "aequilibrae",
        created_at: "2026-06-01T00:00:00Z",
      },
      {
        id: "r-succeeded",
        workspace_id: WS_A,
        model_id: MODEL_A,
        run_title: "Corridor screening — baseline",
        status: "succeeded",
        error_message: null,
        engine_key: "aequilibrae",
        created_at: "2026-08-10T00:00:00Z",
      },
      {
        id: "r-decoy",
        workspace_id: WS_B,
        model_id: MODEL_A,
        run_title: "Decoy failed run",
        status: "failed",
        error_message: "Should never appear",
        engine_key: "aequilibrae",
        created_at: "2026-08-09T00:00:00Z",
      },
    ],
    document_narrative_drafts: [
      {
        id: "n-draft-report",
        workspace_id: WS_A,
        status: "draft",
        target_kind: "report_section",
        target_id: REPORT_A,
        section_key: "existing_conditions",
        model: "claude-opus-5",
        grounded_sentence_count: 7,
        total_sentence_count: 11,
        created_at: "2026-08-07T00:00:00Z",
      },
      {
        // An RTP CHAPTER draft. Genuinely awaiting a human — and deliberately
        // NOT on the queue, because this row cannot name a page a planner can
        // open (see LINKABLE_DRAFT_TARGET_KIND).
        id: "n-draft-chapter",
        workspace_id: WS_A,
        status: "draft",
        target_kind: "rtp_chapter",
        target_id: RTP_CHAPTER_A,
        section_key: null,
        model: "claude-opus-5",
        grounded_sentence_count: 4,
        total_sentence_count: 9,
        created_at: "2026-08-06T00:00:00Z",
      },
      {
        id: "n-accepted",
        workspace_id: WS_A,
        status: "accepted",
        target_kind: "report_section",
        target_id: REPORT_A,
        section_key: "recommendations",
        model: "claude-opus-5",
        grounded_sentence_count: 9,
        total_sentence_count: 9,
        created_at: "2026-08-05T00:00:00Z",
      },
      {
        id: "n-dismissed",
        workspace_id: WS_A,
        status: "dismissed",
        target_kind: "report_section",
        target_id: REPORT_A,
        section_key: "methodology",
        model: "claude-opus-5",
        grounded_sentence_count: 1,
        total_sentence_count: 8,
        created_at: "2026-08-04T00:00:00Z",
      },
      {
        id: "n-decoy",
        workspace_id: WS_B,
        status: "draft",
        target_kind: "report_section",
        target_id: REPORT_A,
        section_key: "existing_conditions",
        model: "claude-opus-5",
        grounded_sentence_count: 3,
        total_sentence_count: 3,
        created_at: "2026-08-07T00:00:00Z",
      },
    ],
    billing_invoice_records: [
      {
        id: "inv-open",
        workspace_id: WS_A,
        project_id: P1,
        invoice_number: "2026-004",
        status: "submitted",
        due_date: "2026-08-08",
        submitted_to: "Grant administrator",
      },
      {
        id: "inv-paid",
        workspace_id: WS_A,
        project_id: P1,
        invoice_number: "2026-003",
        status: "paid",
        due_date: "2026-08-01",
        submitted_to: "Grant administrator",
      },
      {
        id: "inv-decoy",
        workspace_id: WS_B,
        project_id: P_B,
        invoice_number: "9999-001",
        status: "submitted",
        due_date: "2026-08-04",
        submitted_to: null,
      },
    ],
  };
}


export async function loadSeededMyWork(
  options: {
    scope?: MyWorkScope;
    roster?: ProjectAssigneeRoster;
    failures?: Record<string, string>;
    limitPerSource?: number;
    db?: Db;
    timeZone?: string;
    now?: Date;
    readOnly?: boolean;
  } = {}
): Promise<{
  result: MyWorkResult;
  selects: Record<string, string>;
  limits: Record<string, number>;
  reads: Pick<ReturnType<typeof createFakeSupabase>, "queries" | "querySelects">;
}> {
  const { client, selects, limits, queries, querySelects } = createFakeSupabase(options.db ?? buildDb(), options.failures);
  const result = await loadMyWork(client, {
    workspaceId: WS_A,
    userId: ME,
    scope: options.scope,
    roster: options.roster ?? ROSTER,
    limitPerSource: options.limitPerSource,
    now: options.now ?? NOW,
    calendar: calendarIn(options.timeZone ?? "UTC"),
    readOnly: options.readOnly,
  });
  return { result, selects, limits, reads: { queries, querySelects } };
}

export const idsOf = (items: MyWorkItem[]) => items.map((item) => item.id);

/**
 * The columns one read asked for. Two My Work sources read the awards view,
 * so the read is named by the column it orders on, not by its table alone.
 */
export function columnsRead(
  reads: Pick<ReturnType<typeof createFakeSupabase>, "queries" | "querySelects">,
  table: string,
  orderColumn: string
): string[] {
  const index = reads.queries.findIndex((query) =>
    query.table === table && query.ops.some((op) => op.verb === "order" && op.args[0] === orderColumn));
  return (reads.querySelects[index] ?? "").split(",").map((column) => column.trim());
}
