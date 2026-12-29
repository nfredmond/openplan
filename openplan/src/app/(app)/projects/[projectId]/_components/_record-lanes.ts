import { milestoneObligationMetOn, withAwardObligation } from "@/lib/projects/award-obligation";
import type { ReadFailureLog } from "@/lib/ui/read-failures";
import { readEveryPageByIds } from "@/lib/supabase/paged-read";
import { looksLikePendingSchema, readPendingSchemaMissingColumn } from "@/lib/supabase/pending-schema";
import type {
  DecisionRow,
  IssueRow,
  MeetingRow,
  MilestoneRow,
  RiskRow,
  SubmittalRow,
} from "./_types";

/**
 * The four narrative record lanes of a project control room — risks, issues,
 * decisions, meetings — loaded together because they fail together in exactly
 * the same way.
 *
 * WHY THIS EXISTS. Each lane used to be read as `const { data: risks } = await
 * supabase…`, which discards the error, so `null` meant both "this project has
 * no risks" and "the risk register could not be read". The panel then printed
 * "No risks recorded yet." — a statement about the project — and the header
 * printed a confident `0` next to "Open risks", which is the reassuring
 * direction of the error: a planner who sees zero stops looking.
 *
 * So every lane here returns rows AND whether its read failed, and registers
 * the failure on the page's `ReadFailureLog` so the disclosure names the panel
 * the planner is looking at. Rows are `[]` on failure rather than null: the
 * caller must branch on the flag, never on emptiness.
 */

/** The narrow slice of supabase-js this loader uses. Untyped by convention. */
export type ProjectRecordLaneSupabaseLike = {
  from(table: string): {
    select(columns: string): {
      eq(
        column: string,
        value: string
      ): {
        order(
          column: string,
          options: { ascending: boolean }
        ): {
          limit(count: number): Promise<{
            data: unknown[] | null;
            error: { message?: string | null } | null;
          }>;
        };
      };
    };
  };
};

type ActiveRecordClient = {
  from(view: string): {
    select(columns: string): {
      in(column: string, values: string[]): {
        order(column: string, options: { ascending: boolean }): { range(from: number, to: number): PromiseLike<unknown> };
      };
    };
  };
};

export type ProjectRecordLanes = {
  risks: RiskRow[];
  issues: IssueRow[];
  decisions: DecisionRow[];
  meetings: MeetingRow[];
  risksReadFailed: boolean;
  issuesReadFailed: boolean;
  decisionsReadFailed: boolean;
  meetingsReadFailed: boolean;
  /** Lanes holding more rows than one read returns. Their counts are floors. */
  truncated: { risks: boolean; issues: boolean; decisions: boolean; meetings: boolean };
};

/**
 * One lane's table, its projection, and the words the disclosure uses for it.
 *
 * The projection lives here as a literal so it stays greppable: a Supabase
 * `.select()` string is never checked against the schema, so a column dropped
 * from one of these arrives as `undefined` with nothing failing anywhere.
 */
const LANES = {
  risks: {
    table: "project_risks",
    columns: "id, title, description, severity, status, mitigation, created_at",
    label: "project risks",
  },
  issues: {
    table: "project_issues",
    columns: "id, title, description, severity, status, owner_label, assignee_user_id, created_at",
    label: "project issues",
  },
  decisions: {
    table: "project_decisions",
    columns: "id, title, rationale, status, impact_summary, decided_at, created_at",
    label: "project decisions",
  },
  meetings: {
    table: "project_meetings",
    columns: "id, title, notes, meeting_at, attendees_summary, created_at",
    label: "project meetings",
  },
} as const;

/**
 * How many rows one lane read returns. Every lane is read in full so a count
 * is a count of the project, not of a display window: these lanes used to stop
 * at 6 or 8 rows, and the Open risks, Overdue and Pending figures were counted
 * from what was left. A lane past this bound says so (`truncated`) and its
 * counts read "at least".
 */
export const PROJECT_LANE_READ_BOUND = 500;

/** Asks for one row past the bound, which is how a full lane is told from a cut one. */
function boundRows<Row>(rows: Row[] | null): { rows: Row[]; truncated: boolean } {
  const all = rows ?? [];
  return { rows: all.slice(0, PROJECT_LANE_READ_BOUND), truncated: all.length > PROJECT_LANE_READ_BOUND };
}

type Lane = (typeof LANES)[keyof typeof LANES];

async function readLane(supabase: ProjectRecordLaneSupabaseLike, projectId: string, lane: Lane) {
  const read = (columns: string) => supabase
    .from(lane.table)
    .select(columns)
    .eq("project_id", projectId)
    .order("updated_at", { ascending: false })
    .limit(PROJECT_LANE_READ_BOUND + 1);
  if (lane !== LANES.decisions) return read(lane.columns);
  const result = await read(`${lane.columns}, decision_kind`);
  return readPendingSchemaMissingColumn(result.error?.message, lane.table) === "decision_kind"
    ? read(lane.columns)
    : result;
}

function checkLane(
  reads: ReadFailureLog,
  lane: Lane,
  result: Awaited<ReturnType<typeof readLane>>
): { rows: unknown[]; failed: boolean; truncated: boolean } {
  const failed = reads.check(lane.label, result);
  return { ...boundRows(failed ? [] : result.data), failed };
}

export async function loadProjectRecordLanes(
  supabase: ProjectRecordLaneSupabaseLike,
  projectId: string,
  reads: ReadFailureLog
): Promise<ProjectRecordLanes> {
  // Read together, then checked in a fixed order, so the disclosure sentence
  // lists failed lanes the same way whichever answer came back first.
  const [riskResult, issueResult, decisionResult, meetingResult] = await Promise.all(
    [LANES.risks, LANES.issues, LANES.decisions, LANES.meetings].map(async (lane) => readLane(supabase, projectId, lane))
  );
  const risks = checkLane(reads, LANES.risks, riskResult);
  const issues = checkLane(reads, LANES.issues, issueResult);
  const decisions = checkLane(reads, LANES.decisions, decisionResult);
  const meetings = checkLane(reads, LANES.meetings, meetingResult);

  return {
    risks: risks.rows as RiskRow[],
    issues: issues.rows as IssueRow[],
    decisions: decisions.rows as DecisionRow[],
    meetings: meetings.rows as MeetingRow[],
    risksReadFailed: risks.failed,
    issuesReadFailed: issues.failed,
    decisionsReadFailed: decisions.failed,
    meetingsReadFailed: meetings.failed,
    truncated: {
      risks: risks.truncated,
      issues: issues.truncated,
      decisions: decisions.truncated,
      meetings: meetings.truncated,
    },
  };
}

/**
 * The two DATED control lanes — milestones and submittals.
 *
 * They lived inline on the project page until the assignee column arrived and
 * pushed that file past its line cap, which was the nudge to put them where
 * they belonged anyway: beside the other record projections, in the module
 * whose header explains why a `.select()` string is kept as a greppable
 * literal. Their shape differs from the four lanes above — each is ordered by
 * its own date and tolerates a PENDING MIGRATION separately from a failed read
 * — so they get their own loader rather than another LANES entry.
 *
 * Three outcomes per lane, and the page renders different words for each:
 * pending (apply the migration), failed (say so), or an answer.
 */
const MILESTONE_COLUMNS =
  "id, title, summary, milestone_type, phase_code, status, owner_label, assignee_user_id, target_date, actual_date, notes, created_at, handoff_origin_revision_id, funding_awards(obligated_on)";
const SUBMITTAL_COLUMNS =
  "id, title, submittal_type, status, agency_label, assignee_user_id, reference_number, due_date, submitted_at, review_cycle, notes, handoff_origin_revision_id, created_at, funding_award_id, funding_awards(title)";

/**
 * Marks the rows an award's current terms no longer hold. They stay listed as
 * history and are never counted as work. The active view knows which; only rows
 * award terms made can be missing from it, so other projects ask nothing. A
 * failed answer returns null: calling an old row due would be a guess.
 */
async function markWithdrawn<Row extends { id: string; handoff_origin_revision_id?: string | null }>(
  rows: Row[],
  label: string,
  reads: ReadFailureLog,
  readActive: (batch: string[], from: number, to: number) => PromiseLike<unknown>
): Promise<Row[] | null> {
  const madeByTerms = rows.filter((row) => row.handoff_origin_revision_id).map((row) => row.id);
  if (madeByTerms.length === 0) return rows;
  const active = await readEveryPageByIds<{ id: string }>(madeByTerms, readActive, `${label} could not be read to the end.`);
  if (reads.check(label, active) || !active.data) return null;
  const current = new Set(active.data.map((row) => row.id));
  return rows.map((row) => (row.handoff_origin_revision_id && !current.has(row.id) ? { ...row, withdrawn: true } : row));
}

export type ProjectScheduleLanes = {
  milestones: MilestoneRow[];
  milestonesPending: boolean;
  milestonesReadFailed: boolean;
  submittals: SubmittalRow[];
  submittalsPending: boolean;
  submittalsReadFailed: boolean;
  /** Lanes holding more rows than one read returns. Their counts are floors. */
  truncated: { milestones: boolean; submittals: boolean };
};

export async function loadProjectScheduleLanes(
  supabase: ProjectRecordLaneSupabaseLike,
  projectId: string,
  reads: ReadFailureLog
): Promise<ProjectScheduleLanes> {
  // Read together, checked milestones first, as the page has always listed them.
  const [milestoneResult, submittalResult] = await Promise.all([
    supabase
      .from("project_milestones")
      .select(MILESTONE_COLUMNS)
      .eq("project_id", projectId)
      .order("target_date", { ascending: true })
      .limit(PROJECT_LANE_READ_BOUND + 1),
    supabase
      .from("project_submittals")
      .select(SUBMITTAL_COLUMNS)
      .eq("project_id", projectId)
      .order("due_date", { ascending: true })
      .limit(PROJECT_LANE_READ_BOUND + 1),
  ]);
  const milestonesPending = looksLikePendingSchema(milestoneResult.error?.message);
  const milestonesReadFailed = milestonesPending
    ? false
    : reads.check("this project's milestones", milestoneResult);

  const submittalsPending = looksLikePendingSchema(submittalResult.error?.message);
  const submittalsReadFailed = submittalsPending
    ? false
    : reads.check("this project's submittals", submittalResult);

  const milestones = boundRows(milestonesPending ? [] : (milestoneResult.data as MilestoneRow[] | null));
  const submittals = boundRows(submittalsPending ? [] : (submittalResult.data as SubmittalRow[] | null));

  const active = supabase as unknown as ActiveRecordClient;
  const [markedMilestones, markedSubmittals] = await Promise.all([
    markWithdrawn(milestones.rows, "this project's current milestones", reads, (batch, from, to) =>
      active.from("active_project_milestones").select("id").in("id", batch).order("id", { ascending: true }).range(from, to)),
    markWithdrawn(submittals.rows, "this project's current submittals", reads, (batch, from, to) =>
      active.from("active_project_submittals").select("id").in("id", batch).order("id", { ascending: true }).range(from, to)),
  ]);

  return {
    milestones: (markedMilestones ?? []).map((row) =>
      milestoneObligationMetOn(row)
        ? { ...withAwardObligation(row), recorded: { status: row.status, actual_date: row.actual_date } }
        : row
    ),
    milestonesPending,
    milestonesReadFailed: milestonesReadFailed || markedMilestones === null,
    submittals: markedSubmittals ?? [],
    submittalsPending,
    submittalsReadFailed: submittalsReadFailed || markedSubmittals === null,
    truncated: { milestones: milestones.truncated, submittals: submittals.truncated },
  };
}
