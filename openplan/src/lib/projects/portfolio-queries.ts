/**
 * The read side of the portfolio table on /projects — six BATCHED reads, one per
 * lane, each grouped by `project_id`.
 *
 * WHY BATCHED, AND WHY THIS IS NOT "THE PROJECT PAGE, N TIMES". Everything the
 * portfolio table shows already exists per project: `loadProjectBudgetInputs`
 * reads one project's money, `buildProjectControlsSummary` shapes one project's
 * deadlines. Calling either in a loop over an agency's portfolio is four reads
 * per project — a hundred projects is four hundred round trips on one render.
 * So each lane is read ONCE for the whole workspace and grouped here, and the
 * per-project shaping (`./portfolio.ts`) is fed from the groups. The burn
 * arithmetic itself is NOT re-implemented: `buildProjectBudgetSnapshot` is the
 * one definition of burn in this repo and the shaping layer calls it per project
 * with these rows.
 *
 * TENANCY IS PER-LANE AND DELIBERATE, exactly as in the Document Library and
 * `/my-work`. `project_deliverables`, `project_milestones`, `project_submittals`
 * and `project_spend_entries` have NO workspace_id of their own — they are
 * scoped through `projects` by their RLS policies (20260313000012) — so each is
 * read with a `projects!inner(...)` embed and filtered on
 * `projects.workspace_id`. The `!inner` is load-bearing: a plain embed keeps the
 * child row and nulls the parent when the filter misses, which for a planner in
 * two workspaces would mix one workspace's deliverables into the other's
 * portfolio. `client_invoices` and `projects` carry `workspace_id` themselves
 * and are filtered on it directly. There is NO service-role client anywhere in
 * this module, and a test greps for one.
 *
 * THREE WAYS A LANE CAN FAIL TO ANSWER, AND ALL THREE ARE REPORTED SEPARATELY.
 *
 *   - `pending` — the deployment is behind a migration. A known state with a
 *     named operator move, not an outage.
 *   - `failed`  — anything else. The database's own words go into the
 *     `ReadFailureLog` so the page can say which columns to disbelieve.
 *   - `truncated` — the read stopped before its last page. THIS IS THE ONE
 *     THAT WOULD OTHERWISE LIE. A partial read returns the first N rows across
 *     the whole workspace, so a project whose rows all fell outside it comes
 *     back with none — and "no open deliverables" is then rendered over a
 *     project that has forty. A truncated lane therefore makes every value
 *     derived from it unknown ("—") rather than wrong, and the page says so.
 *
 * EVERY LANE IS READ TO ITS LAST PAGE, WHATEVER THE TABLE SHOWS. The reads are
 * workspace-wide, so their size is the workspace's, not the number of projects
 * a search or filter left on screen. An allowance sized by the projects shown
 * (40 rows each, until December 24, 2026) cut every lane short as soon as a
 * search matched one project in a workspace of sixty, and blanked that
 * project's dates and budget. One request also stops at the server's own row
 * cap with no error, so each lane is paged until an empty page ends it.
 *
 * The caller must branch on these flags and never on emptiness: an empty group
 * is the same value in all four cases, and only one of them means "this project
 * has none of these".
 */

import {
  DEFAULT_PAGED_READ_MAX_PAGES,
  DEFAULT_PAGED_READ_SIZE,
  readEveryPage,
} from "@/lib/supabase/paged-read";
import { BILLING_INVOICE_STATUSES } from "@/lib/invoicing/invoice-records";
import { SETTLED_INVOICE_STATUSES } from "@/lib/work/deadlines";
import { MILESTONE_AWARD_SELECT, withAwardObligation } from "@/lib/projects/award-obligation";
import { looksLikePendingSchema } from "@/lib/supabase/pending-schema";
import { ReadFailureLog } from "@/lib/ui/read-failures";

/**
 * How many projects one batch groups unless the caller asks for more with
 * `maxProjects`. /projects asks for every project its search and filter
 * matched, so any of them can be ordered by its next due date.
 */
export const PORTFOLIO_MAX_PROJECTS = 50;

/**
 * The most rows one lane reads: the paged read's own ceiling. It does not
 * depend on how many projects the table shows, because the read does not. Past
 * it the lane is `truncated` and its columns show "—".
 */
export const PORTFOLIO_MAX_ROWS_PER_LANE = DEFAULT_PAGED_READ_SIZE * DEFAULT_PAGED_READ_MAX_PAGES;

export const PORTFOLIO_LANE_IDS = [
  "project_budgets",
  "deliverables",
  "milestones",
  "submittals",
  "project_invoices",
  "spend_entries",
  "billed_lines",
] as const;

export type PortfolioLaneId = (typeof PORTFOLIO_LANE_IDS)[number];

export type PortfolioLaneOutcome = {
  rowCount: number;
  pending: boolean;
  failed: boolean;
  truncated: boolean;
};

/** A lane is usable only when it neither failed, nor is pending, nor was cut short. */
export function laneAnswered(outcome: PortfolioLaneOutcome | undefined): boolean {
  return Boolean(outcome && !outcome.pending && !outcome.failed && !outcome.truncated);
}

export type PortfolioLane<TRow> = {
  byProjectId: Map<string, TRow[]>;
  outcome: PortfolioLaneOutcome;
};

export type PortfolioProjectBudgetRow = { id: string; budget_amount?: number | string | null };
export type PortfolioDeliverableRow = {
  id: string;
  project_id: string;
  title: string | null;
  status: string | null;
  due_date: string | null;
  budget_amount?: number | string | null;
  percent_complete?: number | string | null;
};
export type PortfolioMilestoneRow = {
  id: string;
  project_id: string;
  title: string | null;
  status: string | null;
  target_date: string | null;
  /** See ProjectMilestoneRecordLike. */
  withdrawn?: boolean | "rescinded" | "closed";
};
export type PortfolioSubmittalRow = {
  id: string;
  project_id: string;
  title: string | null;
  status: string | null;
  due_date: string | null;
};
/** A reimbursement request on the project, the Delivery tab's "Invoices". Not a client invoice. */
export type PortfolioInvoiceRow = {
  id: string;
  project_id: string;
  invoice_number: string | null;
  status: string | null;
  due_date: string | null;
};
export type PortfolioSpendRow = {
  project_id: string;
  deliverable_id: string | null;
  amount: number | string | null;
};
export type PortfolioBilledLineRow = {
  project_id: string;
  deliverable_id: string | null;
  amount: number | string | null;
  invoice_status: string | null;
};

export type ProjectPortfolioInputs = {
  /** The project ids the batch covered — the table's own row set. */
  projectIds: readonly string[];
  /** True when the workspace has more projects than one batch covers. */
  projectsTruncated: boolean;
  projectBudgets: PortfolioLane<PortfolioProjectBudgetRow>;
  deliverables: PortfolioLane<PortfolioDeliverableRow>;
  milestones: PortfolioLane<PortfolioMilestoneRow>;
  submittals: PortfolioLane<PortfolioSubmittalRow>;
  projectInvoices: PortfolioLane<PortfolioInvoiceRow>;
  spendEntries: PortfolioLane<PortfolioSpendRow>;
  billedLines: PortfolioLane<PortfolioBilledLineRow>;
  /**
   * True when `project_deliverables.budget_amount` / `percent_complete` are not
   * on this deployment yet — a different fact from "no budgets entered", and the
   * reason the burn column can say which of the two it is.
   */
  deliverableBudgetColumnsPending: boolean;
  reads: ReadFailureLog;
  rowLimitPerLane: number;
};

/** The slice of a supabase-js chain this module uses. Structural: clients are untyped by design. */
type PortfolioReadError = { message?: string | null };
type PortfolioRow = Record<string, unknown>;
type PortfolioPage = { data: PortfolioRow[] | null; error: PortfolioReadError | null };
/** One lane, read to its end. `complete` is false when the page ceiling stopped it. */
type PortfolioReadResult = { data: PortfolioRow[] | null; error: PortfolioReadError | null; complete: boolean };

type PortfolioQuery = PromiseLike<PortfolioPage> & {
  eq(column: string, value: string): PortfolioQuery;
  in(column: string, values: readonly string[]): PortfolioQuery;
  order(column: string, options: { ascending: boolean }): PortfolioQuery;
  range(from: number, toInclusive: number): PortfolioQuery;
};

type PortfolioReadClient = {
  from(table: string): { select(columns: string): PortfolioQuery };
};

export type LoadProjectPortfolioOptions = {
  workspaceId: string;
  /** The workspace's project ids, in the order the page lists them. Capped here, not by the caller. */
  projectIds: readonly string[];
  maxProjects?: number;
};

type LaneSpec = {
  id: PortfolioLaneId;
  table: string;
  select: string;
  workspaceFilterColumn: string;
  /** Column the rows are grouped by. `projects` groups by its own id. */
  groupColumn: string;
  /** Restrict to a value set (client invoices: billed statuses only; project invoices: open ones). */
  inFilter?: { column: string; values: readonly string[] };
};

/**
 * Invoice statuses whose lines count as billed, in the receivable vocabulary.
 * `buildProjectBudgetSnapshot` keeps the billed-vs-draft rule; this filter only
 * avoids dragging void and draft invoices across the wire.
 */
const BILLED_INVOICE_STATUSES = ["sent", "paid"] as const;

const OPEN_PROJECT_INVOICE_STATUSES = BILLING_INVOICE_STATUSES.filter((status) => !SETTLED_INVOICE_STATUSES.includes(status));

const PROJECT_EMBED = "projects!inner(id, workspace_id)";

const LANE_SPECS: readonly LaneSpec[] = [
  {
    id: "project_budgets",
    table: "projects",
    select: "id, budget_amount",
    workspaceFilterColumn: "workspace_id",
    groupColumn: "id",
  },
  {
    id: "deliverables",
    table: "project_deliverables",
    // Every deliverable, not only the open ones: budget COVERAGE is a statement
    // about all of them, and a completed deliverable's budget is still spent.
    select: `id, project_id, title, status, due_date, budget_amount, percent_complete, ${PROJECT_EMBED}`,
    workspaceFilterColumn: "projects.workspace_id",
    groupColumn: "project_id",
  },
  {
    id: "milestones",
    // Leaves out rows an award's current terms no longer hold, as My Work does.
    table: "active_project_milestones",
    select: `id, project_id, title, status, target_date, milestone_type, ${MILESTONE_AWARD_SELECT}, ${PROJECT_EMBED}`,
    workspaceFilterColumn: "projects.workspace_id",
    groupColumn: "project_id",
  },
  {
    id: "submittals",
    table: "active_project_submittals",
    select: `id, project_id, title, status, due_date, ${PROJECT_EMBED}`,
    workspaceFilterColumn: "projects.workspace_id",
    groupColumn: "project_id",
  },
  {
    id: "project_invoices",
    table: "billing_invoice_records",
    select: "id, project_id, invoice_number, status, due_date",
    workspaceFilterColumn: "workspace_id",
    groupColumn: "project_id",
    inFilter: { column: "status", values: OPEN_PROJECT_INVOICE_STATUSES },
  },
  {
    id: "spend_entries",
    table: "project_spend_entries",
    select: `project_id, deliverable_id, amount, ${PROJECT_EMBED}`,
    workspaceFilterColumn: "projects.workspace_id",
    groupColumn: "project_id",
  },
  {
    id: "billed_lines",
    // client_invoices carries its own workspace_id, so no embed is needed —
    // and none is used. An embed that is not load-bearing is a join a reader
    // has to reason about for nothing.
    table: "client_invoices",
    select: "id, project_id, status, client_invoice_line_items(deliverable_id, amount)",
    workspaceFilterColumn: "workspace_id",
    groupColumn: "project_id",
    inFilter: { column: "status", values: BILLED_INVOICE_STATUSES },
  },
];

/** The select strings, exported so a projection assertion can read them without a live database. */
export const PORTFOLIO_LANE_SELECTS: Readonly<Record<PortfolioLaneId, string>> = Object.freeze(
  Object.fromEntries(LANE_SPECS.map((spec) => [spec.id, spec.select])) as Record<PortfolioLaneId, string>
);

/** The deliverable projection without the columns 20260727000012 added, for a deployment behind it. */
const DELIVERABLE_SELECT_WITHOUT_BUDGET = `id, project_id, title, status, due_date, ${PROJECT_EMBED}`;

/**
 * Read one lane page by page until an empty page ends it.
 *
 * Ordered by `id` alone. Nothing downstream depends on the order the rows
 * arrive in (deadlines are sorted where they are shaped, money is summed), so
 * the only job of the order is to keep a row from moving between two page
 * requests, and a primary key does that with no ties.
 */
async function readLane(
  client: PortfolioReadClient,
  spec: LaneSpec,
  workspaceId: string,
  selectOverride?: string
): Promise<PortfolioReadResult> {
  try {
    const read = await readEveryPage<PortfolioRow, PortfolioReadError>((from, toInclusive) => {
      let query = client
        .from(spec.table)
        .select(selectOverride ?? spec.select)
        .eq(spec.workspaceFilterColumn, workspaceId);
      if (spec.inFilter) query = query.in(spec.inFilter.column, spec.inFilter.values);
      return query.order("id", { ascending: true }).range(from, toInclusive);
    });
    return { data: read.error ? null : read.rows, error: read.error, complete: read.complete };
  } catch (error) {
    // A thrown read (network, malformed response) is still a failed read, not
    // an empty lane; shape it like one so the classification below sees it.
    return {
      data: null,
      error: { message: error instanceof Error ? error.message : "read threw" },
      complete: false,
    };
  }
}

function groupRows<TRow extends Record<string, unknown>>(
  rows: TRow[],
  groupColumn: string,
  keep: ReadonlySet<string>
): Map<string, TRow[]> {
  const grouped = new Map<string, TRow[]>();
  for (const row of rows) {
    const key = row[groupColumn];
    if (typeof key !== "string" || !keep.has(key)) continue;
    const current = grouped.get(key) ?? [];
    current.push(row);
    grouped.set(key, current);
  }
  return grouped;
}

function emptyLane<TRow>(outcome: PortfolioLaneOutcome): PortfolioLane<TRow> {
  return { byProjectId: new Map<string, TRow[]>(), outcome };
}

/** Read the seven lanes in parallel and group each by project. */
export async function loadProjectPortfolioInputs(
  supabase: unknown,
  options: LoadProjectPortfolioOptions
): Promise<ProjectPortfolioInputs> {
  const client = supabase as PortfolioReadClient;
  const maxProjects = options.maxProjects ?? PORTFOLIO_MAX_PROJECTS;
  const projectIds = options.projectIds.slice(0, maxProjects);
  const keep = new Set(projectIds);
  const reads = new ReadFailureLog();

  const readLabels: Record<PortfolioLaneId, string> = {
    project_budgets: "project budgets",
    deliverables: "project deliverables",
    milestones: "project milestones",
    submittals: "project submittals",
    project_invoices: "project invoices",
    spend_entries: "project spend ledgers",
    billed_lines: "client invoices billed to these projects",
  };

  if (projectIds.length === 0) {
    const idle: PortfolioLaneOutcome = { rowCount: 0, pending: false, failed: false, truncated: false };
    return {
      projectIds,
      projectsTruncated: false,
      projectBudgets: emptyLane(idle),
      deliverables: emptyLane(idle),
      milestones: emptyLane(idle),
      submittals: emptyLane(idle),
      projectInvoices: emptyLane(idle),
      spendEntries: emptyLane(idle),
      billedLines: emptyLane(idle),
      deliverableBudgetColumnsPending: false,
      reads,
      rowLimitPerLane: PORTFOLIO_MAX_ROWS_PER_LANE,
    };
  }

  const results = await Promise.all(
    LANE_SPECS.map((spec) => readLane(client, spec, options.workspaceId))
  );

  // The deliverable lane alone has a projection ladder: `budget_amount` and
  // `percent_complete` arrived in 20260727000012, and a deployment behind it
  // must still get its deadline counts rather than losing the whole lane.
  const deliverableIndex = LANE_SPECS.findIndex((spec) => spec.id === "deliverables");
  let deliverableBudgetColumnsPending = looksLikePendingSchema(results[deliverableIndex].error?.message);
  if (deliverableBudgetColumnsPending) {
    results[deliverableIndex] = await readLane(
      client,
      LANE_SPECS[deliverableIndex],
      options.workspaceId,
      DELIVERABLE_SELECT_WITHOUT_BUDGET
    );
    // A second failure means the TABLE is missing, not the columns; the lane's
    // own pending flag covers that and this one must not claim otherwise.
    if (looksLikePendingSchema(results[deliverableIndex].error?.message)) {
      deliverableBudgetColumnsPending = false;
    }
  }

  const lanes = new Map<PortfolioLaneId, PortfolioLane<Record<string, unknown>>>();

  LANE_SPECS.forEach((spec, index) => {
    const result = results[index];
    // Classify first (a pending migration has a truer thing to say than "could
    // not be read"), collect what is left.
    const pending = looksLikePendingSchema(result.error?.message);
    const failed = pending ? false : reads.check(readLabels[spec.id], result);
    const read = pending || failed ? [] : (result.data ?? []);
    const rows = spec.id === "milestones" ? read.map(withAwardObligation) : read;
    lanes.set(spec.id, {
      byProjectId: groupRows(rows, spec.groupColumn, keep),
      outcome: {
        rowCount: rows.length,
        pending,
        failed,
        // Only an empty page proves a lane was read to its end. A read the
        // page ceiling stopped is a prefix, whatever its length.
        truncated: !pending && !failed && !result.complete,
      },
    });
  });

  const lane = <TRow>(id: PortfolioLaneId): PortfolioLane<TRow> =>
    (lanes.get(id) ?? emptyLane({ rowCount: 0, pending: false, failed: true, truncated: false })) as PortfolioLane<TRow>;

  // Billed lines arrive nested inside their invoice; flatten to one row per
  // line, each stamped with its invoice's status, which is the shape
  // `buildProjectBudgetSnapshot` takes.
  const invoiceLane = lane<
    { project_id: string; status: string | null; client_invoice_line_items: unknown }
  >("billed_lines");
  const billedByProject = new Map<string, PortfolioBilledLineRow[]>();
  for (const [projectId, invoices] of invoiceLane.byProjectId) {
    const flattened: PortfolioBilledLineRow[] = [];
    for (const invoice of invoices) {
      const lines = Array.isArray(invoice.client_invoice_line_items)
        ? (invoice.client_invoice_line_items as Array<{
            deliverable_id?: string | null;
            amount?: number | string | null;
          }>)
        : [];
      for (const line of lines) {
        flattened.push({
          project_id: projectId,
          deliverable_id: line.deliverable_id ?? null,
          amount: line.amount ?? null,
          invoice_status: invoice.status ?? null,
        });
      }
    }
    billedByProject.set(projectId, flattened);
  }

  return {
    projectIds,
    projectsTruncated: options.projectIds.length > projectIds.length,
    projectBudgets: lane<PortfolioProjectBudgetRow>("project_budgets"),
    deliverables: lane<PortfolioDeliverableRow>("deliverables"),
    milestones: lane<PortfolioMilestoneRow>("milestones"),
    submittals: lane<PortfolioSubmittalRow>("submittals"),
    projectInvoices: lane<PortfolioInvoiceRow>("project_invoices"),
    spendEntries: lane<PortfolioSpendRow>("spend_entries"),
    billedLines: { byProjectId: billedByProject, outcome: invoiceLane.outcome },
    deliverableBudgetColumnsPending,
    reads,
    rowLimitPerLane: PORTFOLIO_MAX_ROWS_PER_LANE,
  };
}
