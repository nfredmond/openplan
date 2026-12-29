import { lookupStageGateInTemplate } from "@/lib/stage-gates/gate-vocabulary";
import { inWords } from "@/lib/text/words";
import { formatFundingAwardRiskFlagLabel } from "@/lib/programs/catalog";
import { listedAwardObligation, awardRowObligationMet, MILESTONE_AWARD_SELECT, milestoneDateEnded } from "@/lib/projects/award-obligation";
/**
 * MY WORK's source descriptors — one entry per table that can put something on
 * a planner's week, each declaring exactly how it is read and how its rows
 * become queue items. Most put a DATE there; the three cross-module review
 * sources (6–8) put a WAITING THING there instead, and carry `dueOn: null`
 * rather than presenting the day a comment arrived as the day it is due.
 *
 * TENANCY IS PER-SOURCE AND DELIBERATE, exactly as in the Document Library.
 * NO project sub-record table carries a workspace_id of its own — deliverables,
 * milestones, submittals and issues are all scoped through `projects` by their
 * RLS policies (20260313000012). So this module reads them with a `!inner`
 * embed on `projects` and filters the workspace THROUGH that embed. The
 * `!inner` is load-bearing: a plain embed keeps the child row and nulls the
 * parent when the filter misses, so a planner who belongs to two workspaces
 * would see one workspace's deliverables listed on the other's work queue.
 * (Proven by fixture in `src/test/my-work-query.test.ts` — every person-scoped
 * source gets a decoy whose project lives in another workspace.)
 *
 * THE FOUR WORKSPACE-SCOPED SOURCES CARRY NO ASSIGNEE, AND NONE IS INVENTED.
 * `stage_gate_decisions`, `funding_opportunities`, `funding_awards` and
 * `billing_invoice_records` have no assignee column. Their items therefore OMIT
 * `assigneeUserId` entirely rather than setting it null — `undefined` says "this
 * kind of record does not have an assignee", `null` would say "we looked and
 * nobody is assigned", and only the first one is true.
 *
 * STATUS VOCABULARIES ARE THE DATABASE'S, NOT THIS FILE'S. `complete`,
 * `accepted`, `resolved`, `paid`/`rejected` come from the CHECK constraints in
 * 20260313000012, 20260313000013 and 20260321000033, and the ones shared with
 * the project control room are imported from `@/lib/work/deadlines` so that a
 * vocabulary change lands in one place.
 */

import {
  resolveAerialProcessingSilenceMinutes,
  summarizeAerialProcessingJob,
} from "@/lib/aerial/catalog";
import { ENGAGEMENT_ITEM_ACTIONABLE_STATUSES } from "@/lib/engagement/catalog";
import { classifyRunLiveness, stalenessMessage } from "@/lib/models/run-liveness";
import { isWorkerExecutedRunMode } from "@/lib/models/run-modes";
import { isInterruptedModelRun } from "@/lib/models/run-status";
import {
  GRANT_DECISION_LABEL,
  fundingAwardEndsWork,
  fundingClosing,
  fundingClosingText,
  fundingDeadlineFacts,
  isCurrentFundingCall,
  isFundingDecisionOutstanding,
  UNDECIDED_FUNDING_STATES,
} from "@/lib/operations/funding-decision-status";
import {
  calendarDateInTimeZone,
  CLOSED_DELIVERABLE_STATUS,
  CLOSED_MILESTONE_STATUS,
  formatWorkDeadlineDate,
  isDeadlinePast,
  invoiceDatePassedNote,
  invoiceRecipient,
  isDraftInvoice,
  isInvoiceOverdue,
  RETURNED_SUBMITTAL_STATUS,
  SETTLED_INVOICE_STATUSES,
  SUBMITTAL_STATUSES_NOT_OURS,
} from "@/lib/work/deadlines";
import { isTimestampPast, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";

import type { MyWorkBlockId, MyWorkItem, MyWorkSourceId } from "./types";
import { recordCodeLabel } from "@/lib/projects/project-record-fields";
import { SUBMITTAL_AWARD_SELECT, submittalAwardTitle } from "@/lib/projects/submittal-award";

/** A project issue that has been dealt with (20260313000013 status CHECK). */
const CLOSED_ISSUE_STATUS = "resolved";

/** A model run the engine gave up on (20260317000025 status CHECK). */
const FAILED_RUN_STATUS = "failed";

/** A narrative draft no operator has accepted or dismissed yet (20260727000013). */
const UNREVIEWED_DRAFT_STATUS = "draft";

/**
 * The ONE draft target this queue can name a page for.
 *
 * `document_narrative_drafts.target_id` is deliberately polymorphic and carries
 * no foreign key, so the row cannot be embedded with its target. A report-section
 * draft is still linkable — `target_id` IS `reports.id`, and the review panel
 * sits at a known anchor on that page. An RTP CHAPTER draft is not: `target_id`
 * is `rtp_cycle_chapters.id`, and the review page is
 * `/rtp/<cycleId>/extraction/chapters`, whose cycle id this row does not carry
 * and cannot be embedded to fetch.
 *
 * So chapter drafts are FILTERED OUT rather than listed with a link to a list
 * page. An inbox item that cannot take you to the thing it is about is worse
 * than an absent one: it costs the same attention and returns nothing. Closing
 * the gap means giving the draft row its cycle (a column, a migration) or the
 * chapter review page a route of its own — not loosening this filter.
 */
const LINKABLE_DRAFT_TARGET_KIND = "report_section";

/**
 * Filters applied to every read of a source regardless of scope — the "is this
 * still live work" question, expressed against the database rather than after
 * the cap, so the per-source cap holds the soonest OPEN items rather than the
 * soonest items of which some are already done.
 */
export type MyWorkStaticFilter =
  | { kind: "eq"; column: string; value: string }
  | { kind: "neq"; column: string; value: string }
  | { kind: "notNull"; column: string }
  | { kind: "isNull"; column: string }
  | { kind: "in"; column: string; values: readonly string[] }
  | { kind: "notIn"; column: string; values: readonly string[] };

export type MyWorkSource = {
  id: MyWorkSourceId;
  /** Block heading / chip, planner voice. */
  label: string;
  /**
   * What a failed read of this source is called in the disclosure sentence:
   * plural, lowercase, no trailing period (`ReadFailureLog` renders it
   * mid-sentence).
   */
  readLabel: string;
  block: MyWorkBlockId;
  table: string;
  select: string;
  /** The column the workspace filter binds to — a dotted embed path for the four join-scoped tables. */
  workspaceFilterColumn: string;
  /**
   * The assignee column the scope filter binds to, or null for a source that
   * has no assignee. Null also means the scope toggles do not affect this
   * source at all.
   */
  assigneeColumn: string | null;
  orderColumn: string;
  orderAscending: boolean;
  /**
   * The due-date column of a source whose rows may or may not have one. A
   * dated row is a deadline and an undated row is not, so date bounds apply to
   * this column and still keep the undated rows (see `loadMyWork`).
   */
  dueColumn?: string;
  /**
   * True when the due column is a TIMESTAMPTZ rather than a DATE. Date bounds
   * on it then start and end at the workspace's midnight, not at midnight UTC.
   */
  dueIsInstant?: boolean;
  staticFilters: readonly MyWorkStaticFilter[];
  /**
   * True when `toItems` leaves out rows the filters above cannot, such as an
   * obligation already met. The read goes on past them, so they take no place
   * under the cap. `toItems` must then judge each row by itself.
   */
  skipsUnlisted?: boolean;
  /**
   * How deep to read before a source applies its item eligibility rules.
   * The stage-gate log instead uses the reader's counted, bounded paging.
   */
  readLimit?: (limitPerSource: number) => number;
  /**
   * Rows → items. Per-SOURCE rather than per-row (the Document Library's
   * `toEntry`) because two of these need to see the whole set: the stage-gate
   * source collapses a decision log to the latest decision per gate, and the
   * grant source applies the shared funding predicates.
   */
  toItems: (rows: Array<Record<string, unknown>>, context: MyWorkSourceContext) => MyWorkItem[];
};

export type MyWorkSourceContext = {
  now: Date;
  limitPerSource: number;
  /** The workspace's IANA zone. A TIMESTAMPTZ is shown as its day on this calendar. */
  timeZone: string;
  /** The same calendar with its source, which decides when a due day has passed. */
  calendar: WorkspaceCalendar;
};

// ── row helpers ─────────────────────────────────────────────────────────────

function asString(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

/**
 * A to-one PostgREST embed arrives as an object, but supabase-js types it
 * loosely and an ambiguous relationship can yield an array. Normalize to the
 * single record — or null, which after a `!inner` select should be impossible
 * and is treated as "parent unavailable" rather than hidden, so a broken join
 * shows up on screen instead of silently narrowing the queue.
 */
function embedded(value: unknown): Record<string, unknown> | null {
  if (Array.isArray(value)) return (value[0] as Record<string, unknown>) ?? null;
  if (value && typeof value === "object") return value as Record<string, unknown>;
  return null;
}

/** What a row whose `!inner` project came back empty is called — visible, not hidden. */
const PROJECT_UNAVAILABLE = "(project unavailable)";

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** How long a comment's own text may stand in for a title it does not have. */
const COMMENT_TITLE_MAX_CHARS = 90;

/**
 * `engagement_items.title` is nullable — a resident dropping a pin usually
 * types only a body. The first line of what they wrote is what a moderator
 * recognises the item by, so it becomes the title, trimmed rather than padded
 * out with a manufactured one.
 */
function summarizeComment(body: string | null): string {
  const text = (body ?? "").replace(/\s+/g, " ").trim();
  if (!text) return "(no comment text)";
  if (text.length <= COMMENT_TITLE_MAX_CHARS) return text;
  return `${text.slice(0, COMMENT_TITLE_MAX_CHARS).trimEnd()}…`;
}

/** Whether a run failed recently enough to still be live work. See FAILED_RUN_QUEUE_WINDOW_DAYS. */
function isWithinFailedRunWindow(createdAt: string | null, now: Date): boolean {
  if (!createdAt) return false;
  const failedAt = Date.parse(createdAt);
  if (Number.isNaN(failedAt)) return false;
  const ageDays = (now.getTime() - failedAt) / 86_400_000;
  return ageDays <= FAILED_RUN_QUEUE_WINDOW_DAYS;
}

function humanizeStatus(value: string | null): string | null {
  return value ? inWords(value) : null;
}

function deadlineBadge(kindLabel: string, overdue: boolean): MyWorkItem["badge"] {
  // The word "overdue" is IN THE LABEL, not only in the colour. A queue that
  // signals lateness by tone alone is unreadable to anyone who cannot see the
  // difference, and this is the one distinction the whole page turns on.
  return overdue
    ? { label: `${kindLabel} overdue`, tone: "danger" }
    : { label: `${kindLabel} due`, tone: "info" };
}

/**
 * A record that may have no date. Undated, it gets a plain badge and sits with
 * the undated work, because it is neither due nor overdue.
 */
function optionalDeadline(kindLabel: string, dueOn: string | null, overdue: boolean) {
  return {
    block: dueOn ? "deadlines" : "undated",
    badge: dueOn ? deadlineBadge(kindLabel, overdue) : { label: kindLabel, tone: "neutral" },
  } satisfies Pick<MyWorkItem, "block" | "badge">;
}

function projectHref(projectId: string | null, hash?: string): string {
  if (!projectId) return "/projects";
  return hash ? `/projects/${projectId}#${hash}` : `/projects/${projectId}`;
}

function campaignHref(campaignId: string | null, hash: string): string {
  if (!campaignId) return "/engagement";
  return `/engagement/${campaignId}#${hash}`;
}

function modelHref(modelId: string | null): string {
  return modelId ? `/models/${modelId}` : "/models";
}

/**
 * The report's own page, at the anchor of the panel that accepts or dismisses
 * the draft (`report-standard-detail.tsx` claims `report-narrative-draft-panel`
 * for one of its tabs, so the hash opens that tab too).
 */
function reportNarrativeDraftHref(reportId: string | null): string {
  if (!reportId) return "/reports";
  return `/reports/${reportId}#report-narrative-draft-panel`;
}

/**
 * The `assigneeUserId` key is only ever set from a row that CARRIED it. A
 * deployment behind 20260811000006 fails the read outright (the column is in
 * the select), so this is belt-and-braces: an item that never saw the column
 * omits the key rather than claiming nobody is assigned.
 */
function assigneeKey(row: Record<string, unknown>): { assigneeUserId?: string | null } {
  if (!("assignee_user_id" in row)) return {};
  const value = row.assignee_user_id;
  return { assigneeUserId: typeof value === "string" && value ? value : null };
}

// ── 1. Deliverables ─────────────────────────────────────────────────────────

const deliverablesSource: MyWorkSource = {
  id: "deliverables",
  label: "Deliverables",
  readLabel: "project deliverables",
  block: "deadlines",
  table: "project_deliverables",
  select:
    "id, project_id, title, summary, status, due_date, owner_label, assignee_user_id, projects!inner(id, name, workspace_id)",
  workspaceFilterColumn: "projects.workspace_id",
  assigneeColumn: "assignee_user_id",
  orderColumn: "due_date",
  orderAscending: true,
  staticFilters: [
    { kind: "neq", column: "status", value: CLOSED_DELIVERABLE_STATUS },
    { kind: "notNull", column: "due_date" },
  ],
  toItems: (rows, { now, calendar, timeZone }) =>
    rows.map((row) => {
      const project = embedded(row.projects);
      const dueOn = asString(row.due_date);
      const overdue = isDeadlinePast(dueOn, now, calendar);
      const status = humanizeStatus(asString(row.status));
      const due = dueOn ? `due ${formatWorkDeadlineDate(dueOn, timeZone)}` : "no due date";
      return {
        sourceId: "deliverables",
        ...optionalDeadline("Deliverable", dueOn, overdue),
        id: String(row.id),
        title: asString(row.title) ?? "(untitled deliverable)",
        projectId: asString(row.project_id),
        projectName: asString(project?.name) ?? PROJECT_UNAVAILABLE,
        dueOn,
        isOverdue: overdue,
        ...assigneeKey(row),
        ownerLabel: asString(row.owner_label),
        detail: status ? `${status} · ${due}` : `${due.charAt(0).toUpperCase()}${due.slice(1)}`,
        href: projectHref(asString(row.project_id), "project-deliverables"),
        dedupKey: null,
      } satisfies MyWorkItem;
    }),
};

// ── 2. Milestones (obligation milestones included — see the de-dup note) ────

const milestonesSource: MyWorkSource = {
  id: "milestones",
  label: "Milestones",
  readLabel: "project milestones",
  block: "deadlines",
  table: "active_project_milestones",
  select:
    `id, project_id, title, status, target_date, owner_label, assignee_user_id, milestone_type, phase_code, funding_award_id, ${MILESTONE_AWARD_SELECT}, projects!inner(id, name, workspace_id)`,
  workspaceFilterColumn: "projects.workspace_id",
  assigneeColumn: "assignee_user_id",
  orderColumn: "target_date",
  orderAscending: true,
  skipsUnlisted: true,
  staticFilters: [
    { kind: "neq", column: "status", value: CLOSED_MILESTONE_STATUS },
    { kind: "notNull", column: "target_date" },
  ],
  toItems: (rows, { now, calendar, timeZone }) => {
    const today = calendarDateInTimeZone(now, timeZone);
    // Recording the award's obligated date finishes the milestone too, and so does the funder rescinding the award.
    return rows.filter((row) => !milestoneDateEnded(row, today)).map((row) => {
      const project = embedded(row.projects);
      const dueOn = asString(row.target_date);
      const overdue = isDeadlinePast(dueOn, now, calendar);
      const phase = asString(row.phase_code);
      const awardId = asString(row.funding_award_id);
      const isObligation = asString(row.milestone_type) === "obligation";
      const target = dueOn ? `target ${formatWorkDeadlineDate(dueOn, timeZone)}` : "no target date";
      return {
        sourceId: "milestones",
        ...optionalDeadline("Milestone", dueOn, overdue),
        id: String(row.id),
        title: asString(row.title) ?? "(untitled milestone)",
        projectId: asString(row.project_id),
        projectName: asString(project?.name) ?? PROJECT_UNAVAILABLE,
        dueOn,
        isOverdue: overdue,
        ...assigneeKey(row),
        ownerLabel: asString(row.owner_label),
        detail: `${phase ? `${recordCodeLabel(phase)} phase checkpoint` : "Project checkpoint"} · ${target}`,
        href: projectHref(asString(row.project_id), `project-milestone-${row.id}`),
        // An obligation milestone mirrors a funding award's own
        // obligation_due_at (20260416000053). Both would otherwise appear —
        // once on someone's list and once in the workspace block.
        dedupKey: isObligation && awardId ? `award:${awardId}` : null,
      } satisfies MyWorkItem;
    });
  },
};

// ── 3. Submittals — agency_label names the REVIEWER, never the assignee ─────

/** What a submittal is, who it goes to and the award it names, then its date. */
function submittalDetail(row: Record<string, unknown>, date: string | null): string {
  const agency = asString(row.agency_label);
  const type = asString(row.submittal_type);
  const award = submittalAwardTitle(row);
  return [type ? recordCodeLabel(type) : "Packet", agency ? `for ${agency}` : null, award ? `award ${award}` : null, date]
    .filter(Boolean)
    .join(" · ");
}

const submittalsSource: MyWorkSource = {
  id: "submittals",
  label: "Submittals",
  readLabel: "project submittals",
  block: "deadlines",
  table: "active_project_submittals",
  select:
    `id, project_id, title, status, due_date, agency_label, submittal_type, assignee_user_id, funding_award_id, ${SUBMITTAL_AWARD_SELECT}, projects!inner(id, name, workspace_id)`,
  workspaceFilterColumn: "projects.workspace_id",
  assigneeColumn: "assignee_user_id",
  orderColumn: "due_date",
  orderAscending: true,
  staticFilters: [
    // Accepted is closed and sent is with the reviewer. Neither is this
    // agency's deadline, so neither takes a place under the per-source cap.
    // A returned packet is read by the next source.
    { kind: "notIn", column: "status", values: SUBMITTAL_STATUSES_NOT_OURS },
    { kind: "notNull", column: "due_date" },
  ],
  toItems: (rows, { now, calendar, timeZone }) =>
    rows.map((row) => {
      const project = embedded(row.projects);
      const dueOn = asString(row.due_date);
      const overdue = isDeadlinePast(dueOn, now, calendar);
      return {
        sourceId: "submittals",
        ...optionalDeadline("Submittal", dueOn, overdue),
        id: String(row.id),
        title: asString(row.title) ?? "(untitled submittal)",
        projectId: asString(row.project_id),
        projectName: asString(project?.name) ?? PROJECT_UNAVAILABLE,
        dueOn,
        isOverdue: overdue,
        ...assigneeKey(row),
        // project_submittals has no owner_label column at all: the free-text
        // lane here names the reviewing AGENCY, which is a different fact and
        // is rendered as one.
        ownerLabel: null,
        detail: submittalDetail(row, dueOn ? `due ${formatWorkDeadlineDate(dueOn, timeZone)}` : "no due date"),
        href: projectHref(asString(row.project_id), `project-submittal-${row.id}`),
        dedupKey: null,
      } satisfies MyWorkItem;
    }),
};

// Read separately because a returned packet is open work with no deadline
// (`submittalDeadline`), so its date cannot take a place under the deadline cap.
const returnedSubmittalsSource: MyWorkSource = {
  ...submittalsSource,
  id: "returned_submittals",
  label: "Returned submittals",
  readLabel: "returned submittals",
  block: "undated",
  orderColumn: "updated_at",
  orderAscending: false,
  staticFilters: [{ kind: "eq", column: "status", value: RETURNED_SUBMITTAL_STATUS }],
  toItems: (rows, { timeZone }) => rows.map((row) => {
    const dueDate = formatWorkDeadlineDate(asString(row.due_date), timeZone);
    return {
      sourceId: "returned_submittals",
      block: "undated",
      id: String(row.id),
      title: asString(row.title) ?? "(untitled submittal)",
      projectId: asString(row.project_id),
      projectName: asString(embedded(row.projects)?.name) ?? PROJECT_UNAVAILABLE,
      dueOn: null,
      isOverdue: false,
      ...assigneeKey(row),
      ownerLabel: null,
      badge: { label: "Returned for revision", tone: "warning" },
      detail: submittalDetail(row, dueDate ? `due date ${dueDate}` : null),
      href: projectHref(asString(row.project_id), `project-submittal-${row.id}`),
      dedupKey: null,
    } satisfies MyWorkItem;
  }),
};

// ── 4. Issues — NO date column exists, so they get their own block ──────────

const issuesSource: MyWorkSource = {
  id: "issues",
  label: "Issues",
  readLabel: "project issues",
  block: "undated",
  table: "project_issues",
  select:
    "id, project_id, title, status, severity, owner_label, assignee_user_id, created_at, projects!inner(id, name, workspace_id)",
  workspaceFilterColumn: "projects.workspace_id",
  assigneeColumn: "assignee_user_id",
  orderColumn: "created_at",
  orderAscending: false,
  staticFilters: [{ kind: "neq", column: "status", value: CLOSED_ISSUE_STATUS }],
  toItems: (rows) =>
    rows.map((row) => {
      const project = embedded(row.projects);
      const severity = humanizeStatus(asString(row.severity));
      const status = humanizeStatus(asString(row.status));
      return {
        sourceId: "issues",
        block: "undated",
        id: String(row.id),
        title: asString(row.title) ?? "(untitled issue)",
        projectId: asString(row.project_id),
        projectName: asString(project?.name) ?? PROJECT_UNAVAILABLE,
        // project_issues has no date column (20260313000013). Not "undated
        // today" — the table has never had one, and an issue given a fake date
        // would sort into the deadline queue as either due now or long overdue.
        dueOn: null,
        isOverdue: false,
        ...assigneeKey(row),
        ownerLabel: asString(row.owner_label),
        badge: { label: "Issue", tone: severity === "Critical" || severity === "High" ? "warning" : "neutral" },
        detail: [severity ? `${severity} severity` : null, status].filter(Boolean).join(" · ") || null,
        href: projectHref(asString(row.project_id), "project-issues"),
        dedupKey: null,
      } satisfies MyWorkItem;
    }),
};

// ── 5. Stage-gate holds — a fact about a PROJECT, not about a person ────────

/**
 * The decision log collapses to the latest decision per (project, gate) exactly
 * as `buildProjectStageGateSummary` does. Rows arrive newest-first, so the first
 * one seen for a gate is the current one — a gate held in March and passed in
 * April is NOT blocked, and a queue that showed the March row would send a
 * planner to unblock something that is already through.
 */
export function collapseToHeldGates(
  rows: Array<Record<string, unknown>>
): Array<Record<string, unknown>> {
  const latest = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    const projectId = asString(row.project_id);
    const gateId = asString(row.gate_id);
    if (!projectId || !gateId) continue;
    const key = `${projectId}::${gateId}`;
    if (!latest.has(key)) latest.set(key, row);
  }
  return [...latest.values()].filter((row) => asString(row.decision) === "HOLD");
}

const stageGateHoldsSource: MyWorkSource = {
  id: "stage_gate_holds",
  label: "Blocked projects",
  readLabel: "stage-gate decisions",
  block: "blocked_projects",
  table: "stage_gate_decisions",
  select: "id, workspace_id, project_id, template_id, gate_id, decision, rationale, decided_at, projects!stage_gate_decisions_project_id_fkey!inner(id, name)",
  // Name the original relationship: the restore-safe workspace constraint adds
  // a second project foreign key, making an unqualified embed ambiguous.
  // This table carries its own workspace_id; the `!inner` here attaches the
  // project name and drops decisions with no project — an unattributed decision
  // is not evidence about any project, which is the summary builder's own rule.
  workspaceFilterColumn: "workspace_id",
  assigneeColumn: null,
  orderColumn: "decided_at",
  orderAscending: false,
  staticFilters: [],
  toItems: (rows, { limitPerSource, timeZone }) =>
    collapseToHeldGates(rows)
      .slice(0, limitPerSource)
      .map((row) => {
        const project = embedded(row.projects);
        const rationale = asString(row.rationale);
        // Name the review under its recorded template, even if the workspace later changed templates.
        const review = lookupStageGateInTemplate(asString(row.template_id) ?? "", asString(row.gate_id) ?? "");
        return {
          sourceId: "stage_gate_holds",
          block: "blocked_projects",
          id: String(row.id),
          title: asString(project?.name) ?? PROJECT_UNAVAILABLE,
          projectId: asString(row.project_id),
          projectName: asString(project?.name) ?? PROJECT_UNAVAILABLE,
          // A hold has a decision date, not a deadline. Presenting `decided_at`
          // as a due date would invent an obligation nobody recorded.
          dueOn: null,
          isOverdue: false,
          ownerLabel: null,
          badge: { label: "Awaiting sign-off", tone: "warning" },
          detail: [
            review.kind === "gate" ? review.gate.name : "Review name unavailable",
            asString(row.decided_at) ? `held ${formatWorkDeadlineDate(asString(row.decided_at), timeZone)}` : null,
            rationale,
          ]
            .filter(Boolean)
            .join(" · "),
          href: projectHref(asString(row.project_id), "project-governance"),
          dedupKey: null,
        } satisfies MyWorkItem;
      }),
};

// ── 6–8. The cross-module review queue (2026-08-21) ─────────────────────────
//
// Three sources that answer one question a planner previously had to open
// three modules to ask: is anything WAITING ON A PERSON here?
//
// NONE OF THEM CARRIES AN ASSIGNEE, AND THAT IS THE POINT. A resident's comment
// is moderated by whoever reaches it first; a model run that crashed is a fact
// about the workspace; a drafted narrative awaits any member authorized to
// accept it. `assigneeColumn: null` therefore also means the scope toggles do
// not touch these — switching to "Assigned to me" must not hide a queue nobody
// is assigned to, which is exactly how a moderation backlog becomes invisible.
// (`engagement_items.created_by` and `model_runs.created_by` DO exist. They are
// authorship, not assignment: the person who launched a run did not thereby
// agree to be the one who fixes it, and reading a `created_by` as an assignee
// would put a name on an obligation nobody accepted — the same rule the
// workspace-deadline sources follow.)

/**
 * How far back a failed model run stays on the queue.
 *
 * The other two sources have no window and must not have one: a comment that
 * has waited three weeks is the MOST urgent thing in a moderation queue, and a
 * narrative draft does not expire while it waits for a verdict. A failed run is
 * different in kind — nothing in the product ever marks one resolved (this
 * module writes nothing, deliberately), so without a window every failure a
 * workspace has ever had would sit in the inbox forever, and a block that can
 * never be emptied is a block people learn to scroll past. Older failures are
 * still on the model's own page, which is where run history belongs.
 */
export const FAILED_RUN_QUEUE_WINDOW_DAYS = 30;

const engagementModerationSource: MyWorkSource = {
  id: "engagement_moderation",
  label: "Comments to moderate",
  readLabel: "engagement comments",
  block: "needs_review",
  table: "engagement_items",
  // `engagement_items` has NO workspace_id of its own (20260314000020) — it is
  // scoped through its campaign, exactly like the four project sources are
  // scoped through `projects`. The `!inner` is load-bearing for the same
  // reason: a plain embed would keep the comment and null the campaign when the
  // workspace filter missed, putting one agency's residents in another's queue.
  select:
    "id, campaign_id, title, body, status, source_type, created_at, engagement_campaigns!inner(id, title, workspace_id, project_id, projects(id, name))",
  workspaceFilterColumn: "engagement_campaigns.workspace_id",
  assigneeColumn: null,
  // OLDEST FIRST, which is the opposite of every other source here. The queue's
  // question is "who has been waiting longest for an answer", and a resident who
  // commented three weeks ago is further down the page under any other ordering.
  orderColumn: "created_at",
  orderAscending: true,
  staticFilters: [
    // The shared definition, imported rather than spelled out — the campaign
    // console counts its review queue from this same list.
    { kind: "in", column: "status", values: ENGAGEMENT_ITEM_ACTIONABLE_STATUSES },
  ],
  toItems: (rows, { timeZone }) =>
    rows.map((row) => {
      const campaign = embedded(row.engagement_campaigns);
      const project = embedded(campaign?.projects);
      const status = asString(row.status);
      const campaignTitle = asString(campaign?.title) ?? "(campaign unavailable)";
      return {
        sourceId: "engagement_moderation",
        block: "needs_review",
        id: String(row.id),
        title: asString(row.title) ?? summarizeComment(asString(row.body)),
        projectId: asString(campaign?.project_id),
        projectName: asString(project?.name),
        // A comment has a submission date, not a deadline. Presenting the date
        // it arrived as a due date would invent an SLA no agency agreed to.
        dueOn: null,
        isOverdue: false,
        ownerLabel: null,
        badge:
          status === "flagged"
            ? { label: "Flagged", tone: "danger" }
            : { label: "Awaiting review", tone: "warning" },
        detail: [
          campaignTitle,
          asString(row.created_at) ? `received ${formatWorkDeadlineDate(asString(row.created_at), timeZone)}` : null,
          humanizeStatus(asString(row.source_type)),
        ]
          .filter(Boolean)
          .join(" · "),
        // Straight to the comment: `engagement-item-` is the Responses tab's
        // own anchor prefix (`(app)/engagement/[campaignId]/_tabs.ts`), so the
        // hash opens the right tab and scrolls to the row, rather than dropping
        // a moderator at the top of a long console.
        href: campaignHref(asString(row.campaign_id), `engagement-item-${String(row.id)}`),
        dedupKey: null,
      } satisfies MyWorkItem;
    }),
};

const failedModelRunsSource: MyWorkSource = {
  id: "failed_model_runs",
  label: "Failed model runs",
  readLabel: "model runs",
  block: "needs_review",
  table: "model_runs",
  select: "id, model_id, run_title, status, error_message, engine_key, created_at",
  // This table carries its own workspace_id (20260317000025).
  workspaceFilterColumn: "workspace_id",
  assigneeColumn: null,
  orderColumn: "created_at",
  orderAscending: false,
  staticFilters: [{ kind: "eq", column: "status", value: FAILED_RUN_STATUS }],
  toItems: (rows, { now, timeZone }) =>
    rows
      .filter((row) => isWithinFailedRunWindow(asString(row.created_at), now))
      .map((row) => {
        const error = asString(row.error_message);
        return {
          sourceId: "failed_model_runs",
          block: "needs_review",
          id: String(row.id),
          title: asString(row.run_title) ?? "(untitled run)",
          projectId: null,
          projectName: null,
          dueOn: null,
          isOverdue: false,
          ownerLabel: null,
          badge: { label: "Run failed", tone: "danger" },
          // THE CAUSE IS THE ROW'S OWN, OR IT IS ABSENT. A run whose worker
          // died without writing `error_message` once read as benign on the
          // model page; the fix there was to stop implying success, and the fix
          // here is the same — this queue never guesses why a run failed.
          detail: [
            humanizeStatus(asString(row.engine_key)),
            asString(row.created_at) ? `failed ${formatWorkDeadlineDate(asString(row.created_at), timeZone)}` : null,
            error ?? "No cause recorded. Open the run to see how far it got.",
          ]
            .filter(Boolean)
            .join(" · "),
          // The model's own page is where run history lives; there is no
          // per-run route to deep-link to.
          href: modelHref(asString(row.model_id)),
          dedupKey: null,
        } satisfies MyWorkItem;
      }),
};

// ── 7b–7d. Jobs that stopped (2026-11-02) ──────────────────────────────────
//
// Each source reuses the owning module's own definition of "stopped". None
// writes anything: the model page and the cron reaper still move a stale run to
// `failed`, and a planner re-runs from the linked page. A job kind with no
// stall definition in its module is shown only once it has failed.

/** The model run status a worker holds while it runs (20260317000025). */
const RUNNING_RUN_STATUS = "running";

const stalledModelRunsSource: MyWorkSource = {
  id: "stalled_model_runs",
  label: "Stopped model runs",
  readLabel: "running model runs",
  block: "needs_review",
  table: "model_runs",
  select:
    "id, model_id, run_title, status, engine_key, attempt_managed, created_at, started_at, updated_at, stages:model_run_stages(status, started_at, completed_at, updated_at, error_message)",
  workspaceFilterColumn: "workspace_id",
  assigneeColumn: null,
  // Least recent progress first: the longest-silent run is the likeliest stop.
  orderColumn: "updated_at",
  orderAscending: true,
  skipsUnlisted: true,
  staticFilters: [{ kind: "eq", column: "status", value: RUNNING_RUN_STATUS }],
  toItems: (rows, { now }) =>
    rows.flatMap((row) => {
      // A worker run enrolled as historical (20261016000018) is fenced: its
      // status and timestamps never change, and an owner's keep-or-close
      // decision is a separate receipt. The model page reads both through the
      // service role (`inspect_model_recovery_status`) and checks them before
      // liveness. The caller can read neither, so a worker run is listed only
      // after a managed attempt claimed it (`attempt_managed`, 20261016000014).
      // That leaves out every historical run except one claimed in the gap
      // between those two migrations, and it also leaves out a new run on the
      // worker's unmanaged write path. Their model pages still say whether
      // they need a decision or have stopped.
      if (isWorkerExecutedRunMode(asString(row.engine_key)) && row.attempt_managed !== true) return [];
      const stages = Array.isArray(row.stages) ? (row.stages as Array<Record<string, unknown>>) : [];
      const run = {
        status: asString(row.status) ?? "",
        created_at: asString(row.created_at),
        started_at: asString(row.started_at),
        updated_at: asString(row.updated_at),
        stages: stages.map((stage) => ({
          status: asString(stage.status) ?? "",
          started_at: asString(stage.started_at),
          completed_at: asString(stage.completed_at),
          updated_at: asString(stage.updated_at),
          error_message: asString(stage.error_message),
        })),
      };
      const interrupted = isInterruptedModelRun(run);
      // Only running runs are read, so the queued branch, which needs every
      // workspace's runs to judge whether the worker is alive, never applies.
      const liveness = classifyRunLiveness(run, now.getTime(), { workerLikelyAlive: true });
      if (!interrupted && liveness !== "stale_running") return [];
      const stageError = run.stages.find((stage) => stage.status === "running" && stage.error_message)?.error_message ?? null;
      return [{
        sourceId: "stalled_model_runs",
        block: "needs_review",
        id: String(row.id),
        title: asString(row.run_title) ?? "(untitled run)",
        projectId: null,
        projectName: null,
        dueOn: null,
        isOverdue: false,
        ownerLabel: null,
        badge: interrupted
          ? { label: "Run interrupted", tone: "warning" }
          : { label: "Run stopped reporting", tone: "warning" },
        detail: [
          humanizeStatus(asString(row.engine_key)),
          interrupted ? stageError : stalenessMessage(liveness),
        ].filter(Boolean).join(" · "),
        href: modelHref(asString(row.model_id)),
        dedupKey: null,
      } satisfies MyWorkItem];
    }),
};

/** The county run state a failed dispatch or worker attempt leaves (20260824000005). */
const FAILED_COUNTY_RUN_STATUS = "failed";

const failedCountyRunsSource: MyWorkSource = {
  id: "failed_county_runs",
  label: "Failed county runs",
  readLabel: "county runs",
  block: "needs_review",
  table: "county_runs",
  // One row per county run; enqueue_status is its current attempt, so a re-run
  // replaces the failure. The codebase has no stall threshold for county runs,
  // so a silent `running` row is not called stopped here.
  select: "id, run_name, geography_label, enqueue_status, worker_dispatch_error, updated_at",
  workspaceFilterColumn: "workspace_id",
  assigneeColumn: null,
  orderColumn: "updated_at",
  orderAscending: false,
  staticFilters: [{ kind: "eq", column: "enqueue_status", value: FAILED_COUNTY_RUN_STATUS }],
  toItems: (rows, { timeZone }) =>
    rows.map((row) => ({
      sourceId: "failed_county_runs",
      block: "needs_review",
      id: String(row.id),
      title: asString(row.run_name) ?? "(unnamed county run)",
      projectId: null,
      projectName: null,
      dueOn: null,
      isOverdue: false,
      ownerLabel: null,
      badge: { label: "County run failed", tone: "danger" },
      detail: [
        asString(row.geography_label),
        asString(row.updated_at) ? `failed ${formatWorkDeadlineDate(asString(row.updated_at), timeZone)}` : null,
        asString(row.worker_dispatch_error) ?? "No cause recorded. Open the run to see how far it got.",
      ].filter(Boolean).join(" · "),
      href: `/county-runs/${String(row.id)}`,
      dedupKey: null,
    } satisfies MyWorkItem)),
};

/**
 * The latest processing job per mission, so a failure that a later job
 * replaced is not listed. Rows arrive newest first, as in `collapseToHeldGates`.
 */
function latestJobPerMission(rows: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  const latest = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    const missionId = asString(row.mission_id);
    if (missionId && !latest.has(missionId)) latest.set(missionId, row);
  }
  return [...latest.values()];
}

const aerialProcessingSource: MyWorkSource = {
  id: "aerial_processing",
  label: "Aerial processing",
  readLabel: "aerial processing jobs",
  block: "needs_review",
  table: "aerial_processing_jobs",
  select:
    "id, mission_id, project_id, status, progress, message, dispatch_error, last_callback_at, created_at, aerial_missions(id, title)",
  // This table carries its own workspace_id (20260721000001).
  workspaceFilterColumn: "workspace_id",
  assigneeColumn: null,
  orderColumn: "created_at",
  orderAscending: false,
  staticFilters: [],
  // Job history, not only failures: the latest job per mission decides.
  readLimit: (limitPerSource) => Math.max(limitPerSource * 10, 200),
  toItems: (rows, { now, limitPerSource }) => {
    // The mission page's own reporting window.
    const silenceMinutes = resolveAerialProcessingSilenceMinutes(process.env.OPENPLAN_AERIAL_PROCESSING_SILENCE_MINUTES);
    return latestJobPerMission(rows)
      .flatMap((row) => {
        const summary = summarizeAerialProcessingJob(
          {
            status: asString(row.status) ?? "",
            progress: (row.progress ?? null) as number | string | null,
            message: asString(row.message),
            dispatch_error: asString(row.dispatch_error),
            last_callback_at: asString(row.last_callback_at),
            created_at: asString(row.created_at),
          },
          { now, silenceMinutes },
        );
        if (summary.liveness !== "failed" && summary.liveness !== "silent") return [];
        const mission = embedded(row.aerial_missions);
        const missionId = asString(row.mission_id);
        return [{
          sourceId: "aerial_processing",
          block: "needs_review",
          id: String(row.id),
          title: asString(mission?.title) ?? "(untitled mission)",
          projectId: asString(row.project_id),
          projectName: null,
          dueOn: null,
          isOverdue: false,
          ownerLabel: null,
          badge: summary.liveness === "failed"
            ? { label: summary.status === "dispatch_failed" ? "Processing never started" : "Processing failed", tone: "danger" }
            : { label: "Processing stopped reporting", tone: "warning" },
          detail: summary.liveness === "failed" ? summary.failureDetail : summary.livenessDetail,
          href: missionId ? `/aerial/missions/${missionId}` : "/aerial",
          dedupKey: null,
        } satisfies MyWorkItem];
      })
      .slice(0, limitPerSource);
  },
};

const narrativeDraftsSource: MyWorkSource = {
  id: "narrative_drafts",
  label: "Drafts awaiting review",
  readLabel: "narrative drafts",
  block: "needs_review",
  table: "document_narrative_drafts",
  select:
    "id, target_kind, target_id, section_key, model, grounded_sentence_count, total_sentence_count, created_at",
  workspaceFilterColumn: "workspace_id",
  assigneeColumn: null,
  orderColumn: "created_at",
  orderAscending: false,
  staticFilters: [
    { kind: "eq", column: "status", value: UNREVIEWED_DRAFT_STATUS },
    // ONLY REPORT SECTIONS, AND THE OMISSION IS DELIBERATE — see the note below.
    { kind: "eq", column: "target_kind", value: LINKABLE_DRAFT_TARGET_KIND },
  ],
  toItems: (rows, { timeZone }) =>
    rows.map((row) => {
      const grounded = asNumber(row.grounded_sentence_count);
      const total = asNumber(row.total_sentence_count);
      return {
        sourceId: "narrative_drafts",
        block: "needs_review",
        id: String(row.id),
        title: `Draft narrative: ${humanizeStatus(asString(row.section_key)) ?? "report section"}`,
        projectId: null,
        projectName: null,
        dueOn: null,
        isOverdue: false,
        ownerLabel: null,
        badge: { label: "Awaiting accept", tone: "warning" },
        // The GROUNDING RATIO rides along, because it is the fact that decides
        // how hard this draft needs reading: a queue item saying 4 of 11
        // sentences are grounded is asking for a different kind of attention
        // than one saying 11 of 11.
        detail: [
          grounded !== null && total !== null ? `${grounded} of ${total} sentences grounded` : null,
          asString(row.model) ? `drafted by ${asString(row.model)}` : null,
          asString(row.created_at) ? `${formatWorkDeadlineDate(asString(row.created_at), timeZone)}` : null,
        ]
          .filter(Boolean)
          .join(" · "),
        href: reportNarrativeDraftHref(asString(row.target_id)),
        dedupKey: null,
      } satisfies MyWorkItem;
    }),
};

const decisionPackageReviewsSource: MyWorkSource = {
  id: "decision_package_reviews",
  label: "Decision packages",
  readLabel: "decision packages",
  block: "needs_review",
  table: "project_decision_package_my_work",
  select:
    "id, workspace_id, project_id, bundle_id, bundle_sha256, submitted_by, assigned_approver_id, replaces_submission_id, note, submitted_at, stale_for_current_use, decision, reason, decided_at, project_name, queue_state",
  workspaceFilterColumn: "workspace_id",
  assigneeColumn: null,
  orderColumn: "submitted_at",
  orderAscending: true,
  staticFilters: [],
  toItems: (rows) => rows.map((row) => {
    const returned = asString(row.queue_state) === "returned";
    const stale = row.stale_for_current_use === true;
    return {
      sourceId: "decision_package_reviews",
      block: "needs_review",
      id: String(row.id),
      title: returned ? "Replace returned decision package" : "Review submitted decision package",
      projectId: asString(row.project_id),
      projectName: asString(row.project_name),
      dueOn: null,
      isOverdue: false,
      ownerLabel: null,
      badge: returned
        ? { label: "Returned", tone: "warning" }
        : { label: "Approval pending", tone: "info" },
      detail: [
        stale ? "Historical package is stale for current use" : null,
        returned ? asString(row.reason) : `Bundle ${asString(row.bundle_sha256)?.slice(0, 12) ?? "hash unavailable"}…`,
      ].filter(Boolean).join(" · ") || null,
      href: projectHref(asString(row.project_id), "project-decision-packages"),
      dedupKey: null,
    } satisfies MyWorkItem;
  }),
};

const landUsePlanActionsSource: MyWorkSource = {
  id: "land_use_plan_actions",
  label: "Plan implementation",
  readLabel: "land use plan implementation actions",
  block: "deadlines",
  table: "land_use_plan_implementation_actions",
  select: "id, version_id, title, status, due_on, responsible_party, assignee_user_id, land_use_plan_versions!inner(plan_id, land_use_plans!land_use_plan_versions_plan_id_workspace_id_fkey!inner(id, title, workspace_id))",
  workspaceFilterColumn: "land_use_plan_versions.land_use_plans.workspace_id",
  assigneeColumn: "assignee_user_id",
  orderColumn: "due_on",
  orderAscending: true,
  dueColumn: "due_on",
  staticFilters: [
    { kind: "notIn", column: "status", values: ["completed", "deferred"] },
  ],
  toItems: (rows, { now, calendar, timeZone }) => rows.map((row) => {
    const version = embedded(row.land_use_plan_versions);
    const plan = embedded(version?.land_use_plans);
    const dueOn = asString(row.due_on);
    const overdue = isDeadlinePast(dueOn, now, calendar);
    const planId = asString(plan?.id);
    return {
      sourceId: "land_use_plan_actions",
      ...optionalDeadline("Plan action", dueOn, overdue),
      id: String(row.id),
      title: asString(row.title) ?? "(untitled plan action)",
      projectId: null,
      projectName: asString(plan?.title),
      dueOn,
      isOverdue: overdue,
      ...assigneeKey(row),
      ownerLabel: asString(row.responsible_party),
      detail: `${humanizeStatus(asString(row.status)) ?? "Open"} · ${dueOn ? `due ${formatWorkDeadlineDate(dueOn, timeZone)}` : "No due date"}`,
      href: planId ? `/land-use-plans/${planId}` : "/land-use-plans",
      dedupKey: null,
    } satisfies MyWorkItem;
  }),
};

const contractWorkReviewsSource: MyWorkSource = {
 staticFilters:[],id:"contract_work_reviews",label:"Remaining-work reviews",readLabel:"submitted contract remaining-work updates",block:"needs_review",table:"contract_delivery_my_work",
 select:"id, workspace_id, engagement_id, task_id, project_id, title, assignee_user_id, reported_on",workspaceFilterColumn:"workspace_id",assigneeColumn:"assignee_user_id",orderColumn:"reported_on",orderAscending:true,
 toItems:rows=>rows.map(row=>({sourceId:"contract_work_reviews",block:"needs_review",id:String(row.id),title:`Review remaining work: ${asString(row.title)??"Contract task"}`,projectId:asString(row.project_id),projectName:null,dueOn:null,isOverdue:false,assigneeUserId:asString(row.assignee_user_id),ownerLabel:null,badge:{label:"PM review",tone:"warning"},detail:`Staff update as of ${asString(row.reported_on)??"unrecorded"}`,href:`/invoicing/engagements/${row.engagement_id}?tab=remaining#work-update-${row.id}`,dedupKey:null} satisfies MyWorkItem)),
};

const contractPendingReviewsSource: MyWorkSource = {
 id:"contract_pending_reviews",label:"Contract decisions",readLabel:"pending contract approvals and invoice reviews",block:"needs_review",table:"contract_pending_my_work",
 select:"id, workspace_id, engagement_id, project_id, title, review_kind, reported_on",workspaceFilterColumn:"workspace_id",assigneeColumn:null,orderColumn:"reported_on",orderAscending:true,staticFilters:[],
 toItems:rows=>rows.map(row=>{
  const kind=asString(row.review_kind),label=kind==="baseline"?"Approve contract baseline":kind==="master"?"Approve master terms":kind==="received_finance"?"Approve received invoice":kind==="received_review"?"Review received invoice":kind==="accounting"?"Reconcile accounting import":"Review proposed response";
  const tab=kind==="baseline"?"baselines":kind==="master"?"master-terms":kind?.startsWith("received")?"received":kind==="accounting"?"accounting":"remaining&section=Responses";
  return {sourceId:"contract_pending_reviews",block:"needs_review",id:`${kind}:${row.id}`,title:`${label}: ${asString(row.title)??"Planning assignment"}`,projectId:asString(row.project_id),projectName:null,dueOn:null,isOverdue:false,assigneeUserId:null,ownerLabel:null,badge:{label:"Contract decision",tone:"warning"},detail:kind==="response"?"Check the compared inputs before applying; changed inputs require a new comparison.":"Review the exact retained version. This queue does not grant approval authority.",href:`/invoicing/engagements/${row.engagement_id}?tab=${tab}`,dedupKey:null} satisfies MyWorkItem;
 }),
};

const contractTasksSource: MyWorkSource = {
  id: "contract_tasks", label: "Contract tasks", readLabel: "approved contract task assignments", block: "undated",
  table: "contract_active_tasks_my_work", select: "id, engagement_id, workspace_id, assignee_user_id, project_id, title, deadline",
  workspaceFilterColumn: "workspace_id", assigneeColumn: "assignee_user_id", orderColumn: "id", orderAscending: true, dueColumn: "deadline",
  staticFilters: [],
  toItems: (rows,{now,calendar}) => rows.map(row => { const task=row,dueOn=asString(task?.deadline),overdue=dueOn?isDeadlinePast(dueOn,now,calendar):false;return { sourceId:"contract_tasks",block:dueOn?"deadlines":"undated",id:String(row.id),title:asString(task?.title)??"Contract task",projectId:asString(task?.project_id),projectName:null,dueOn,isOverdue:overdue,assigneeUserId:asString(row.assignee_user_id),ownerLabel:null,badge:{label:"Contract task",tone:overdue?"warning":"neutral"},detail:dueOn?`Agreed deadline ${dueOn}`:"Agreed deadline unrecorded",href:`/invoicing/engagements/${row.engagement_id}?tab=remaining`,dedupKey:null } satisfies MyWorkItem; }),
};

const workProgramPeriodsSource: MyWorkSource = {
  id: "work_program_periods", label: "Work program reporting", readLabel: "work program reporting periods", block: "undated",
  table: "work_program_reporting_periods", select: "id, program_id, workspace_id, name, state, created_by, programs!inner(title, workspace_id)",
  workspaceFilterColumn: "workspace_id", assigneeColumn: "created_by", orderColumn: "updated_at", orderAscending: false,
  staticFilters: [{ kind: "in", column: "state", values: ["draft", "review", "returned", "correcting"] }],
  toItems: rows => rows.map(row => ({ sourceId: "work_program_periods", block: "undated", id: String(row.id), title: `Report ${asString(row.name) ?? "work program period"}`, projectId: null, projectName: null, dueOn: null, isOverdue: false, assigneeUserId: asString(row.created_by), ownerLabel: null, badge: { label: "OWP reporting", tone: "neutral" }, detail: asString(row.state), href: `/programs/${row.program_id}/work-program#period-reports`, dedupKey: null } satisfies MyWorkItem)),
};

const workProgramReviewsSource: MyWorkSource = {
  id: "work_program_reviews", label: "Work program reviews", readLabel: "work program reviews", block: "undated",
  table: "program_work_program_reviews", select: "id, program_id, revision_id, assignee_user_id, due_on, status, programs!inner(title, workspace_id)",
  workspaceFilterColumn: "workspace_id", assigneeColumn: "assignee_user_id", orderColumn: "due_on", orderAscending: true, dueColumn: "due_on",
  staticFilters: [{ kind: "in", column: "status", values: ["pending", "returned"] }],
  toItems: (rows, { now, calendar, timeZone }) => rows.map(row => {
    const program = embedded(row.programs), dueOn = asString(row.due_on), overdue = isDeadlinePast(dueOn, now, calendar);
    return { sourceId: "work_program_reviews", block: dueOn ? "deadlines" : "undated", id: String(row.id),
      title: `${row.status === "returned" ? "Revise" : "Review"} ${asString(program?.title) ?? "work program"}`, projectId: null, projectName: null, dueOn, isOverdue: overdue,
      ...assigneeKey(row), ownerLabel: null, badge: dueOn ? deadlineBadge("OWP review", overdue) : { label: row.status === "returned" ? "Changes requested" : "OWP review", tone: "neutral" }, detail: dueOn ? `Due ${formatWorkDeadlineDate(dueOn, timeZone)}` : "No due date assigned",
      href: `/programs/${row.program_id}/work-program#work-program-review`, dedupKey: null } satisfies MyWorkItem;
  }),
};

const landUsePlanProcessSource: MyWorkSource = {
  id: "land_use_plan_process",
  label: "Plan process",
  readLabel: "land use plan process records",
  block: "workspace_deadlines",
  table: "land_use_plan_process_records",
  select: "id, plan_id, process_key, status, due_on, land_use_plans!inner(id, title, workspace_id)",
  workspaceFilterColumn: "workspace_id",
  assigneeColumn: null,
  orderColumn: "due_on",
  orderAscending: true,
  staticFilters: [
    { kind: "notNull", column: "due_on" },
    { kind: "notIn", column: "status", values: ["complete", "not_applicable"] },
  ],
  toItems: (rows, { now, calendar, timeZone }) => rows.map((row) => {
    const plan = embedded(row.land_use_plans);
    const dueOn = asString(row.due_on);
    const overdue = isDeadlinePast(dueOn, now, calendar);
    return {
      sourceId: "land_use_plan_process",
      block: "workspace_deadlines",
      id: String(row.id),
      title: humanizeStatus(asString(row.process_key)) ?? "Plan process step",
      projectId: null,
      projectName: asString(plan?.title),
      dueOn,
      isOverdue: overdue,
      ownerLabel: null,
      badge: deadlineBadge("Plan process", overdue),
      detail: `${humanizeStatus(asString(row.status)) ?? "Open"} · due ${formatWorkDeadlineDate(dueOn, timeZone)}`,
      href: asString(row.plan_id) ? `/land-use-plans/${row.plan_id}` : "/land-use-plans",
      dedupKey: null,
    } satisfies MyWorkItem;
  }),
};

const landUsePlanReviewClosingSource: MyWorkSource = {
  id: "land_use_plan_review_closing",
  label: "Plan review closing",
  readLabel: "open land use plan review releases",
  block: "workspace_deadlines",
  table: "land_use_plan_review_releases",
  select: "id, plan_id, round_number, status, review_close_on, land_use_plans!inner(id, title, workspace_id)",
  workspaceFilterColumn: "workspace_id",
  assigneeColumn: null,
  orderColumn: "review_close_on",
  orderAscending: true,
  staticFilters: [{ kind: "eq", column: "status", value: "open" }],
  toItems: (rows, { now, calendar, timeZone }) => rows.map((row) => {
    const plan = embedded(row.land_use_plans);
    const dueOn = asString(row.review_close_on);
    const overdue = isDeadlinePast(dueOn, now, calendar);
    return {
      sourceId: "land_use_plan_review_closing",
      block: "workspace_deadlines",
      id: String(row.id),
      title: `Close review round ${asNumber(row.round_number) ?? ""}`.trim(),
      projectId: null,
      projectName: asString(plan?.title),
      dueOn,
      isOverdue: overdue,
      ownerLabel: null,
      badge: deadlineBadge("Plan review", overdue),
      detail: `Public review closes ${formatWorkDeadlineDate(dueOn, timeZone)}`,
      href: asString(row.plan_id) ? `/land-use-plans/${row.plan_id}` : "/land-use-plans",
      dedupKey: null,
    } satisfies MyWorkItem;
  }),
};

// ── 9. Grant decisions — the shared predicates, used verbatim ───────────────

const grantDecisionsSource: MyWorkSource = {
  id: "grant_decisions",
  label: "Grant decisions",
  readLabel: "grant opportunities",
  block: "workspace_deadlines",
  table: "funding_opportunities",
  select:
    "id, project_id, title, opportunity_status, decision_state, funding_awards(id), has_source_backed_issuance, closes_at, decision_due_at, agency_name, projects(id, name)",
  workspaceFilterColumn: "workspace_id",
  assigneeColumn: null,
  orderColumn: "decision_due_at",
  orderAscending: true,
  dueIsInstant: true,
  skipsUnlisted: true,
  staticFilters: [
    { kind: "notNull", column: "decision_due_at" },
    { kind: "in", column: "decision_state", values: UNDECIDED_FUNDING_STATES },
  ],
  toItems: (rows, { now, calendar, timeZone }) =>
    rows
      .map((row) => {
        // The predicates come from lib/operations/funding-decision-status.ts
        // UNCHANGED. That module exists because two surfaces had each written
        // their own "awaiting a decision" test and one of them keyed on a null
        // decision_state the schema cannot produce, making its counter
        // permanently zero. A third copy here would be the same defect.
        const facts = fundingDeadlineFacts(row);
        if (!isFundingDecisionOutstanding(facts)) return null as MyWorkItem | null;
        const project = embedded(row.projects);
        const overdue = isDeadlinePast(facts.decisionDueAt, now, calendar);
        const closing = fundingClosingText(facts, now, timeZone);
        return {
          sourceId: "grant_decisions",
          block: "workspace_deadlines",
          id: String(row.id),
          title: asString(row.title) ?? "(untitled opportunity)",
          projectId: asString(row.project_id),
          projectName: asString(project?.name),
          dueOn: facts.decisionDueAt,
          isOverdue: overdue,
          // No assigneeUserId key at all: funding_opportunities has no assignee
          // column, and nobody has accepted this deadline.
          ownerLabel: null,
          badge: overdue
            ? { label: "Decision overdue", tone: "danger" }
            : { label: GRANT_DECISION_LABEL, tone: "info" },
          detail: [
            asString(row.agency_name),
            `Decision due ${formatWorkDeadlineDate(facts.decisionDueAt, timeZone)}`,
            closing,
          ]
            .filter(Boolean)
            .join(" · "),
          otherDate: closing,
          href: "/grants",
          dedupKey: null,
        } satisfies MyWorkItem;
      })
      .filter((item): item is MyWorkItem => item !== null),
};

// ── 9b. Application due dates on pursued opportunities ──────────────────────

/**
 * The decision state that means "we are applying" (20260410000042). Every later
 * state (under_review, awarded, denied) means the application went in, and
 * skip means it was dropped, so none of those rows is read: a call that closed
 * after the planner recorded a submission or dropped it is never overdue.
 */
const PURSUED_DECISION_STATE = "pursue";

/**
 * Opportunity statuses that end the pursuit regardless of decision state
 * (20260410000041): an archived call was set aside, an awarded one went in.
 * A `closed` status stays readable, because a pursued call that closed with no
 * recorded submission is exactly the missed deadline this source exists for.
 */
export const PURSUIT_ENDED_OPPORTUNITY_STATUSES: readonly string[] = ["archived", "awarded"];

const grantApplicationDueSource: MyWorkSource = {
  id: "grant_application_due",
  label: "Applications due",
  readLabel: "pursued grant opportunities",
  block: "workspace_deadlines",
  table: "funding_opportunities",
  select: "id, project_id, title, opportunity_status, decision_state, funding_awards(id), has_source_backed_issuance, closes_at, agency_name, projects(id, name)",
  workspaceFilterColumn: "workspace_id",
  assigneeColumn: null,
  orderColumn: "closes_at",
  orderAscending: true,
  dueIsInstant: true,
  skipsUnlisted: true,
  staticFilters: [
    { kind: "notNull", column: "closes_at" },
    { kind: "eq", column: "decision_state", value: PURSUED_DECISION_STATE },
    { kind: "notIn", column: "opportunity_status", values: PURSUIT_ENDED_OPPORTUNITY_STATUSES },
  ],
  toItems: (rows, { now, timeZone }) =>
    rows.filter((row) => !fundingAwardEndsWork(fundingDeadlineFacts(row))).map((row) => {
      const project = embedded(row.projects);
      const id = String(row.id);
      // A moment somebody entered, or the plain day of a listing with no time.
      // That day is the funder's, so it is past once it has ended everywhere.
      const closesAt = fundingClosing(asString(row.closes_at));
      const overdue = isTimestampPast(closesAt, now);
      const closes = formatWorkDeadlineDate(closesAt, timeZone);
      return {
        sourceId: "grant_application_due",
        block: "workspace_deadlines",
        id,
        title: asString(row.title) ?? "(untitled opportunity)",
        projectId: asString(row.project_id),
        projectName: asString(project?.name),
        dueOn: closesAt,
        isOverdue: overdue,
        // No assigneeUserId key: funding_opportunities has no assignee column.
        ownerLabel: null,
        badge: deadlineBadge("Application", overdue),
        detail: overdue
          ? `Call closed ${closes}. Set the decision to Under review if it went in, or Skip.`
          : [asString(row.agency_name), `closes ${closes}`].filter(Boolean).join(" · "),
        href: `/grants?focusOpportunityId=${id}#funding-opportunity-${id}`,
        dedupKey: null,
      } satisfies MyWorkItem;
    }),
};

// ── 9c. Written-questions deadlines on proposals ────────────────────────────

/** Listed while the call can still be answered. The reader takes only deadlines still ahead. */
const proposalQuestionsDueSource: MyWorkSource = {
  id: "proposal_questions_due",
  label: "Questions due",
  readLabel: "proposal questions deadlines",
  block: "workspace_deadlines",
  table: "funding_opportunities",
  select: "id, project_id, title, opportunity_status, decision_state, funding_awards(id), has_source_backed_issuance, closes_at, questions_due_at, agency_name, projects(id, name)",
  workspaceFilterColumn: "workspace_id",
  assigneeColumn: null,
  orderColumn: "questions_due_at",
  orderAscending: true,
  dueIsInstant: true,
  skipsUnlisted: true,
  staticFilters: [{ kind: "eq", column: "pursuit_kind", value: "proposal" }],
  toItems: (rows, { now, timeZone }) =>
    rows.filter((row) => isCurrentFundingCall(fundingDeadlineFacts(row), now)).map((row) => {
      const id = String(row.id);
      const dueOn = asString(row.questions_due_at);
      return {
        sourceId: "proposal_questions_due",
        block: "workspace_deadlines",
        id,
        title: asString(row.title) ?? "(untitled opportunity)",
        projectId: asString(row.project_id),
        projectName: asString(embedded(row.projects)?.name),
        dueOn,
        isOverdue: false,
        ownerLabel: null,
        badge: deadlineBadge("Questions", false),
        detail: [asString(row.agency_name), `questions due ${formatWorkDeadlineDate(dueOn, timeZone)}`].filter(Boolean).join(" · "),
        href: `/grants?focusOpportunityId=${id}#funding-opportunity-${id}`,
        dedupKey: null,
      } satisfies MyWorkItem;
    }),
};

// ── 10. Award obligations — de-duplicated against mirrored milestones ────────

const awardObligationsSource: MyWorkSource = {
  id: "award_obligations",
  label: "Award obligations",
  readLabel: "funding awards",
  block: "workspace_deadlines",
  // The base table, not `legacy_calendar_funding_awards`: that view was created
  // before `obligated_on` existed and does not carry it. The first filter below
  // is the view's own rule.
  table: "funding_awards",
  select:
    "id, project_id, title, obligation_due_at, obligated_on, spending_status, closure_basis, closed_at, risk_flag, project_milestones(milestone_type, status, actual_date), projects!inner(id, name)",
  workspaceFilterColumn: "workspace_id",
  assigneeColumn: null,
  orderColumn: "obligation_due_at",
  orderAscending: true,
  dueIsInstant: true,
  skipsUnlisted: true,
  staticFilters: [
    { kind: "isNull", column: "current_handoff_revision_id" },
    { kind: "notNull", column: "obligation_due_at" },
  ],
  toItems: (rows, { now, timeZone }) => {
    const today = calendarDateInTimeZone(now, timeZone);
    return rows.flatMap((row) => {
      if (awardRowObligationMet(row, today)) return [];
      const project = embedded(row.projects);
      const dueOn = asString(row.obligation_due_at);
      const risk = asString(row.risk_flag);
      const standing = listedAwardObligation(
        {
          spendingStatus: asString(row.spending_status),
          closureBasis: asString(row.closure_basis),
          closedAt: asString(row.closed_at),
          obligationDueAt: dueOn,
        },
        now,
      );
      if (!standing) return [];
      const overdue = standing.pastDue;
      const review = standing.state === "review" ? standing.sentence : null;
      return [{
        sourceId: "award_obligations",
        block: "workspace_deadlines",
        id: String(row.id),
        title: asString(row.title) ?? "(untitled award)",
        projectId: asString(row.project_id),
        projectName: asString(project?.name) ?? PROJECT_UNAVAILABLE,
        dueOn,
        isOverdue: overdue,
        ownerLabel: null,
        badge: review
          ? { label: overdue ? "Obligation date passed" : "Review obligation", tone: "warning" }
          : deadlineBadge("Obligation", overdue),
        detail: [
          review ? `Recorded obligation deadline ${formatWorkDeadlineDate(dueOn, timeZone)}. ${review}` : `Funds must be obligated by ${formatWorkDeadlineDate(dueOn, timeZone)}`,
          risk && risk !== "none" ? `Marked ${formatFundingAwardRiskFlagLabel(risk)}` : null,
        ]
          .filter(Boolean)
          .join(" · "),
        href: projectHref(asString(row.project_id), "project-funding-opportunities"),
        // A milestone cannot replace the closure evidence warning.
        dedupKey: review ? null : `award:${String(row.id)}`,
      } satisfies MyWorkItem];
    });
  },
};

// ── 10b. Award spend-by dates: the reminder sweep's rule, shown to everyone ──

/** The one spending status with nothing left to lapse (the sweep's own filter). */
const AWARD_FULLY_SPENT_STATUS = "fully_spent";

/**
 * The spend-by date as the queue should date it.
 *
 * The award form and the lapse date field on the project both store the day
 * that was typed as midnight UTC, which read as an instant is the evening
 * before anywhere west of Greenwich. A value at exactly midnight UTC is
 * therefore kept as that calendar date, the day the project page and the
 * reminder already show for it.
 *
 * Any other value is an instant on the workspace's calendar. Until December
 * 24, 2026 the award form took a date and time and stored the instant, so an
 * award recorded before then keeps the local day that was typed.
 *
 * Known limit: an older award whose typed time is exactly midnight UTC (5 p.m.
 * Pacific daylight time, 4 p.m. Pacific standard time, 8 p.m. Eastern daylight
 * time) cannot be told apart from a date, and reads as the next day here, as
 * it already does on the project page and in the reminder. Setting its lapse
 * date on the project corrects it.
 *
 * Second limit: a read bounded by days compares the stored instant, so a date
 * stored as midnight UTC falls in the window of the evening before in a US
 * workspace. The dashboard reads both sides of today, so the item still shows
 * on its own day.
 */
export function awardSpendByDue(value: string | null): string | null {
  if (!value) return null;
  const instant = new Date(value).getTime();
  if (Number.isNaN(instant)) return value;
  return instant % 86_400_000 === 0 ? calendarDateInTimeZone(new Date(instant), "UTC") : value;
}

const awardExpendituresSource: MyWorkSource = {
  id: "award_expenditures",
  label: "Award spend-by dates",
  readLabel: "award spend-by dates",
  block: "workspace_deadlines",
  // The view leaves out an award whose dates now come from a reviewed award
  // notice; those are project milestones and submittals, listed once above.
  table: "legacy_calendar_funding_awards",
  select: "id, project_id, title, expenditure_deadline_at, spending_status, risk_flag, projects!inner(id, name)",
  workspaceFilterColumn: "workspace_id",
  assigneeColumn: null,
  orderColumn: "expenditure_deadline_at",
  orderAscending: true,
  dueIsInstant: true,
  staticFilters: [
    { kind: "notNull", column: "expenditure_deadline_at" },
    { kind: "neq", column: "spending_status", value: AWARD_FULLY_SPENT_STATUS },
  ],
  toItems: (rows, { now, calendar, timeZone }) =>
    rows.map((row) => {
      const project = embedded(row.projects);
      const dueOn = awardSpendByDue(asString(row.expenditure_deadline_at));
      const overdue = isDeadlinePast(dueOn, now, calendar);
      const risk = asString(row.risk_flag);
      return {
        sourceId: "award_expenditures",
        block: "workspace_deadlines",
        id: String(row.id),
        title: asString(row.title) ?? "(untitled award)",
        projectId: asString(row.project_id),
        projectName: asString(project?.name) ?? PROJECT_UNAVAILABLE,
        dueOn,
        isOverdue: overdue,
        // No assigneeUserId key: funding_awards has no assignee column.
        ownerLabel: null,
        badge: deadlineBadge("Spending", overdue),
        detail: [
          `Funds must be spent by ${formatWorkDeadlineDate(dueOn, timeZone)}`,
          risk && risk !== "none" ? `Marked ${formatFundingAwardRiskFlagLabel(risk)}` : null,
        ]
          .filter(Boolean)
          .join(" · "),
        href: projectHref(asString(row.project_id), "project-funding-opportunities"),
        dedupKey: null,
      } satisfies MyWorkItem;
    }),
};

// ── 11. Invoice windows — the shared invoice rule ────────────────────────────

const invoiceWindowsSource: MyWorkSource = {
  id: "invoice_windows",
  label: "Invoices",
  readLabel: "invoice records",
  block: "workspace_deadlines",
  table: "billing_invoice_records",
  select: "id, project_id, invoice_number, status, due_date, submitted_to, projects(id, name)",
  workspaceFilterColumn: "workspace_id",
  assigneeColumn: null,
  orderColumn: "due_date",
  orderAscending: true,
  staticFilters: [
    { kind: "notNull", column: "due_date" },
    // The same settled-status vocabulary `isInvoiceOverdue` uses, imported
    // rather than retyped.
    { kind: "notIn", column: "status", values: SETTLED_INVOICE_STATUSES },
  ],
  toItems: (rows, { now, calendar, timeZone }) =>
    rows.map((row) => {
      const project = embedded(row.projects);
      const dueOn = asString(row.due_date);
      const status = asString(row.status);
      const recipient = invoiceRecipient(status, asString(row.submitted_to));
      const overdue = isInvoiceOverdue(status, dueOn, now, calendar);
      const datePassedNote = invoiceDatePassedNote(status, dueOn, now, calendar);
      const dueDate = formatWorkDeadlineDate(dueOn, timeZone);
      return {
        sourceId: "invoice_windows",
        block: "workspace_deadlines",
        id: String(row.id),
        title: `Invoice ${asString(row.invoice_number) ?? "(unnumbered)"}`,
        projectId: asString(row.project_id),
        projectName: asString(project?.name),
        dueOn,
        isOverdue: overdue,
        datePassedNote,
        ownerLabel: null,
        badge: datePassedNote ? { label: datePassedNote, tone: "neutral" } : deadlineBadge("Invoice", overdue),
        detail: [
          recipient ?? (isDraftInvoice(status) ? null : "Review and payment lane"),
          datePassedNote ? null : humanizeStatus(status),
          datePassedNote ? `due date ${dueDate}` : `due ${dueDate}`,
        ]
          .filter(Boolean)
          .join(" · "),
        href: asString(row.project_id)
          ? projectHref(asString(row.project_id), `project-invoice-${row.id}`)
          : "/invoicing",
        dedupKey: null,
      } satisfies MyWorkItem;
    }),
};

// The board needs to know which lists depend on these reads. Keep the
// database loaders in stale-evidence.ts so the board only imports descriptions.
export const EVIDENCE_REVIEW_SOURCES = {
  packets: { id: "stale_report_packets", label: "Report packets to refresh", readLabel: "report packets", block: "needs_review" },
  applications: { id: "stale_ss4a_seeds", label: "Seeded SS4A applications", readLabel: "seeded SS4A applications", block: "needs_review" },
} as const satisfies Record<string, Pick<MyWorkSource, "id" | "label" | "readLabel" | "block">>;

/**
 * The sources in presentation order. This array IS the queue's scope: the
 * loader reads exactly these and nothing else.
 */
export const MY_WORK_SOURCES: readonly MyWorkSource[] = [
  deliverablesSource,
  milestonesSource,
  submittalsSource,
  returnedSubmittalsSource,
  issuesSource,
  stageGateHoldsSource,
  engagementModerationSource,
  failedModelRunsSource,
  stalledModelRunsSource,
  failedCountyRunsSource,
  aerialProcessingSource,
  narrativeDraftsSource,
  decisionPackageReviewsSource,
  landUsePlanActionsSource,
  workProgramReviewsSource,
  workProgramPeriodsSource,
  contractTasksSource,
  contractWorkReviewsSource,
  contractPendingReviewsSource,
  landUsePlanProcessSource,
  landUsePlanReviewClosingSource,
  grantDecisionsSource,
  grantApplicationDueSource,
  proposalQuestionsDueSource,
  awardObligationsSource,
  awardExpendituresSource,
  invoiceWindowsSource,
];
