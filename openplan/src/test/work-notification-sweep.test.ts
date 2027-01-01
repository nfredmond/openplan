import { invoicePageFailures } from "./helpers/invoice-page-failures";
import { invalidHistories, deposit as settlement } from "./helpers/request-receipt-rows";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  expenditureAtRiskSentence,
  loadWorkNotifications,
  sweepWorkDeadlines,
  WORK_DEADLINE_HORIZON_DAYS,
  WORK_NOTIFICATION_KINDS,
  WORK_NOTIFICATION_IDEMPOTENCY_COLUMNS,
  WORK_NOTIFICATION_INBOX_COLUMNS,
  WORK_NOTIFICATION_WRITE_COLUMNS,
  WORK_SWEEP_SOURCES,
  type WorkSweepClient,
} from "@/lib/notifications/work";
import { buildAwardDrawdownLedger, type AwardDrawdownLedger } from "@/lib/invoicing/drawdown-ledger";

/**
 * A real, empty ledger from the real builder — not a hand-written object
 * literal. Every field the branch tests below do not vary must be whatever the
 * ledger genuinely produces for an award with no invoices, so that a change to
 * its shape reaches these tests instead of passing them by.
 */
const EMPTY_LEDGER: AwardDrawdownLedger = (() => {
  const built = buildAwardDrawdownLedger({ award: {}, invoiceRead: { ok: true, invoices: [] } });
  if (!built.ok) throw new Error("empty fixture ledger failed to build");
  return built.ledger;
})();

import {
  FakeWorkDb,
  migrationRequiresReminderDueOn,
  migrationExists,
  migrationKindVocabulary,
  workNotificationUniqueKey,
} from "./helpers/fake-work-notification-tables";

/**
 * THE DAILY DEADLINE SWEEP.
 *
 * The four things that decide whether reminders are safe to ship, and the
 * mutation that proves each assertion is real (each reverted after; reported in
 * the lane's handoff):
 *
 *   1. IDEMPOTENCY IS THE INDEX. Removing the `CREATE UNIQUE INDEX` line from
 *      20260811000007 makes "runs twice, mails once" fail — the fake's
 *      uniqueness is read out of that migration, so the guard cannot pass while
 *      the constraint it depends on is gone.
 *   2. MEMBERSHIP IS PER WORKSPACE. Deleting the `isOnRoster` filter in
 *      `sweepWorkDeadlines` makes the decoy test fail: the same person is a
 *      member of workspace two and not of workspace one, so a filter that
 *      merely checked "is this a real user" would pass one fixture and this one
 *      catches it.
 *   3. OVERDUE IS NOT REDEFINED HERE. Replacing `isDeadlinePast` with a local
 *      comparison, or `isInvoiceOverdue(...)` with a date test, changes the
 *      digest's counts and fails.
 *   4. NO TRANSPORT STILL RECORDS. Skipping `enqueueEmail` when email is
 *      unconfigured — the tempting "why write a row nobody will read" —
 *      empties the outbox assertion.
 */

const WORKSPACE_ONE = "11111111-1111-4111-8111-111111111111";
const WORKSPACE_TWO = "22222222-2222-4222-8222-222222222222";
const ALICE = "aaaaaaaa-0000-4000-8000-00000000000a";
const BOB = "bbbbbbbb-0000-4000-8000-00000000000b";
/** A member of workspace two ONLY — the cross-workspace decoy. */
const CAROL = "cccccccc-0000-4000-8000-00000000000c";
/** Assigned work, on nobody's roster: someone who has left. */
const DEPARTED = "dddddddd-0000-4000-8000-00000000000d";

const PROJECT_ONE = "10000000-0000-4000-8000-000000000001";
const PROJECT_TWO = "10000000-0000-4000-8000-000000000002";
const PROJECT_THREE = "20000000-0000-4000-8000-000000000003";

const NOW = new Date("2026-08-11T12:00:00.000Z");

function projectOne() {
  return { id: PROJECT_ONE, name: "Corridor study", workspace_id: WORKSPACE_ONE };
}
function projectTwo() {
  return { id: PROJECT_TWO, name: "Safety action plan", workspace_id: WORKSPACE_ONE };
}
function projectThree() {
  return { id: PROJECT_THREE, name: "General plan update", workspace_id: WORKSPACE_TWO };
}

function fixtures() {
  return {
    project_deliverables: [
      // Earliest date first only matters because the sweep orders by it: this
      // row is the FIRST candidate the workspace sees, and its recipient has
      // left — so the roster lookup must move on to the next candidate rather
      // than giving up on the whole workspace.
      {
        id: "d-departed",
        project_id: PROJECT_ONE,
        title: "Draft existing-conditions memo",
        due_date: "2026-07-20",
        status: "in_progress",
        assignee_user_id: DEPARTED,
        projects: projectOne(),
      },
      {
        id: "d-overdue",
        project_id: PROJECT_ONE,
        title: "Public review draft",
        due_date: "2026-08-01",
        status: "in_progress",
        assignee_user_id: ALICE,
        projects: projectOne(),
      },
      {
        id: "d-soon",
        project_id: PROJECT_ONE,
        title: "Technical appendix",
        due_date: "2026-08-14",
        status: "not_started",
        assignee_user_id: ALICE,
        projects: projectOne(),
      },
      // Assigned to a member of the OTHER workspace. Same person, wrong team.
      {
        id: "d-decoy",
        project_id: PROJECT_ONE,
        title: "Decoy — assignee belongs to another workspace",
        due_date: "2026-08-12",
        status: "in_progress",
        assignee_user_id: CAROL,
        projects: projectOne(),
      },
      // Beyond the horizon.
      {
        id: "d-far",
        project_id: PROJECT_ONE,
        title: "Final report",
        due_date: "2026-09-30",
        status: "in_progress",
        assignee_user_id: ALICE,
        projects: projectOne(),
      },
      // Done.
      {
        id: "d-complete",
        project_id: PROJECT_ONE,
        title: "Kickoff agenda",
        due_date: "2026-08-12",
        status: "complete",
        assignee_user_id: ALICE,
        projects: projectOne(),
      },
      // Nobody assigned: an unassigned deadline is real, but it is not a
      // reminder for a person, and inventing a recipient is the one thing the
      // whole assignee lane refuses to do.
      {
        id: "d-unassigned",
        project_id: PROJECT_ONE,
        title: "Unassigned task",
        due_date: "2026-08-13",
        status: "in_progress",
        assignee_user_id: null,
        projects: projectOne(),
      },
      // The same person, in the workspace they ARE a member of.
      {
        id: "d-other-workspace",
        project_id: PROJECT_THREE,
        title: "Housing element outline",
        due_date: "2026-08-14",
        status: "in_progress",
        assignee_user_id: CAROL,
        projects: projectThree(),
      },
    ],
    active_project_milestones: [
      {
        id: "m-1",
        project_id: PROJECT_TWO,
        title: "Council presentation",
        target_date: "2026-08-15",
        status: "scheduled",
        assignee_user_id: BOB,
        projects: projectTwo(),
      },
    ],
    active_project_submittals: [
      {
        id: "s-1",
        project_id: PROJECT_TWO,
        title: "Authorization packet",
        due_date: "2026-08-17",
        status: "internal_review",
        agency_label: "the state DOT district office",
        assignee_user_id: BOB,
        projects: projectTwo(),
      },
      // Sent: the packet is with the reviewer, so neither a coming due date
      // nor a passed one is a reminder for the person who sent it.
      {
        id: "s-sent-soon",
        project_id: PROJECT_TWO,
        title: "Sent progress report",
        due_date: "2026-08-16",
        status: "submitted",
        agency_label: "the state DOT district office",
        assignee_user_id: BOB,
        projects: projectTwo(),
      },
      {
        id: "s-sent-past-due",
        project_id: PROJECT_TWO,
        title: "Sent environmental packet",
        due_date: "2026-08-01",
        status: "submitted",
        agency_label: "the state DOT district office",
        assignee_user_id: BOB,
        projects: projectTwo(),
      },
    ],
    funding_opportunities: [
      {
        id: "fo-pending",
        workspace_id: WORKSPACE_ONE,
        project_id: PROJECT_ONE,
        title: "Active transportation program",
        agency_name: "the state grant office",
        decision_due_at: "2026-08-13T00:00:00.000Z",
        opportunity_status: "open",
        decision_state: "monitor",
        created_by: ALICE,
      },
      // Already decided — excluded by the SHARED predicate, not by a filter
      // written here. A local "is it undecided" test is what made two other
      // surfaces disagree.
      {
        id: "fo-decided",
        workspace_id: WORKSPACE_ONE,
        project_id: PROJECT_ONE,
        title: "Already-decided opportunity",
        agency_name: "the state grant office",
        decision_due_at: "2026-08-13T00:00:00.000Z",
        opportunity_status: "open",
        decision_state: "pursue",
        created_by: ALICE,
      },
    ],
    legacy_calendar_funding_awards: [
      {
        id: "fa-1",
        workspace_id: WORKSPACE_ONE,
        project_id: PROJECT_TWO,
        title: "Safety implementation award",
        obligation_due_at: "2026-08-16T00:00:00.000Z",
        spending_status: "partially_spent",
        created_by: BOB,
      },
      {
        id: "fa-spent",
        closure_basis: "recorded_on_import",
        workspace_id: WORKSPACE_ONE,
        project_id: PROJECT_TWO,
        title: "Closed-out award",
        obligation_due_at: "2026-08-09T00:00:00.000Z",
        // The same row retains obligation review while expenditure reminders
        // continue to use the existing spending filter.
        expenditure_deadline_at: "2026-08-16T00:00:00.000Z",
        spending_status: "fully_spent",
        awarded_amount: 500000,
        match_amount: 0,
        match_posture: "not_required",
        created_by: BOB,
      },
      // THE LAPSE AWARD. Its four invoices below are the whole point: the
      // reminder has to say what is still unclaimed, and the figure comes from
      // the drawdown ledger rather than from arithmetic written in the sweep.
      {
        id: "fa-lapse",
        workspace_id: WORKSPACE_ONE,
        project_id: PROJECT_TWO,
        title: "Corridor construction award",
        obligation_due_at: null,
        expenditure_deadline_at: "2026-08-15T00:00:00.000Z",
        spending_status: "active",
        awarded_amount: 250000,
        match_amount: 32362.5,
        match_posture: "secured",
        created_by: BOB,
      },
    ],
    billing_invoice_records: [
      /**
       * THE LAPSE AWARD'S REGISTER, hand-derived.
       *
       * Authorized 250,000.00. CLAIMED is {internal_review, submitted,
       * approved_for_payment, paid}, so the claimed gross is 80,000.00 +
       * 33,333.33 = 113,333.33 — the draft has not been claimed from the funder
       * and the rejected claim never will be. 250,000.00 − 113,333.33 =
       * 136,666.67 still authorized and unclaimed, which is the figure the
       * reminder must print to the cent.
       *
       * None of these four carries a `due_date` or a `created_by`, so the
       * invoice-window source cannot pick them up: this fixture is about the
       * lapse reminder, and an extra invoice reminder would muddy every count
       * in the suite.
       */
      {
        id: "bi-lapse-paid",
        workspace_id: WORKSPACE_ONE,
        project_id: PROJECT_TWO,
        funding_award_id: "fa-lapse",
        request_receipts: [],
        invoice_number: "2026-101",
        status: "paid",
        amount: 80000,
        retention_percent: 5,
        retention_amount: 0,
        due_date: null,
        created_by: null,
      },
      {
        id: "bi-lapse-approved",
        workspace_id: WORKSPACE_ONE,
        project_id: PROJECT_TWO,
        funding_award_id: "fa-lapse",
        request_receipts: [],
        invoice_number: "2026-102",
        status: "approved_for_payment",
        amount: 33333.33,
        retention_percent: 10,
        retention_amount: 0,
        due_date: null,
        created_by: null,
      },
      {
        id: "bi-lapse-draft",
        workspace_id: WORKSPACE_ONE,
        project_id: PROJECT_TWO,
        funding_award_id: "fa-lapse",
        request_receipts: [],
        invoice_number: "2026-103",
        status: "draft",
        amount: 9000,
        retention_percent: 0,
        retention_amount: 0,
        due_date: null,
        created_by: null,
      },
      {
        id: "bi-lapse-rejected",
        workspace_id: WORKSPACE_ONE,
        project_id: PROJECT_TWO,
        funding_award_id: "fa-lapse",
        request_receipts: [],
        invoice_number: "2026-104",
        status: "rejected",
        amount: 55000,
        retention_percent: 0,
        retention_amount: 0,
        due_date: null,
        created_by: null,
      },
      {
        id: "bi-overdue",
        workspace_id: WORKSPACE_ONE,
        project_id: PROJECT_TWO,
        invoice_number: "2026-014",
        due_date: "2026-08-05",
        status: "submitted",
        submitted_to: "the funding agency",
        created_by: BOB,
      },
      {
        id: "bi-paid",
        workspace_id: WORKSPACE_ONE,
        project_id: PROJECT_TWO,
        invoice_number: "2026-013",
        due_date: "2026-08-05",
        status: "paid",
        submitted_to: "the funding agency",
        created_by: BOB,
      },
    ],
    workspace_members: [
      { workspace_id: WORKSPACE_ONE, user_id: ALICE, role: "member" },
      { workspace_id: WORKSPACE_ONE, user_id: BOB, role: "member" },
      { workspace_id: WORKSPACE_TWO, user_id: CAROL, role: "member" },
    ],
    workspaces: [
      { id: WORKSPACE_ONE, name: "Workspace one" },
      { id: WORKSPACE_TWO, name: "Workspace two" },
    ],
    workspace_reminder_preferences: [] as Array<Record<string, unknown>>,
    work_notifications: [],
  };
}

/**
 * The db AND the fixture tables it reads, so a test can add a record BETWEEN
 * two sweeps. Without a handle on the tables, every second run necessarily sees
 * the same world as the first, and the only second-run case the suite can
 * express is "everything is a duplicate" — which is how the digest's
 * newly-created filter went untested. See the incremental-day test below.
 */
function makeDbWithFixtures() {
  const tables = fixtures();
  const db = new FakeWorkDb({ tables });
  db.emails.set(ALICE, "alice@example.gov");
  db.emails.set(BOB, "bob@example.gov");
  db.emails.set(CAROL, "carol@example.gov");
  return { db, tables };
}

function makeDb() {
  return makeDbWithFixtures().db;
}

async function run(db: FakeWorkDb, options: Record<string, unknown> = {}) {
  return sweepWorkDeadlines(db as unknown as WorkSweepClient, {
    now: NOW,
    appOrigin: "https://plan.example.gov",
    ...options,
  });
}

let savedResendKey: string | undefined;

beforeEach(() => {
  savedResendKey = process.env.RESEND_API_KEY;
  delete process.env.RESEND_API_KEY;
});

afterEach(() => {
  if (savedResendKey === undefined) delete process.env.RESEND_API_KEY;
  else process.env.RESEND_API_KEY = savedResendKey;
});

describe("the daily deadline sweep", () => {
  it("is backed by a migration whose unique index is what makes it idempotent", () => {
    expect(migrationExists()).toBe(true);
    // The full identity remains kind-aware. The RPC handles both uniqueness
    // stages with targetless insertion; the database still enforces this key.
    expect(workNotificationUniqueKey()).toEqual([...WORK_NOTIFICATION_IDEMPOTENCY_COLUMNS]);
  });

  it("uses the kind vocabulary the database will accept, and no other", () => {
    // The CHECK constraint is the vocabulary; this module holds a copy of it,
    // and a copy that drifts becomes a sweep whose every insert is rejected at
    // 13:00 UTC with nobody watching. Derived from the migration rather than
    // retyped here, so the assertion cannot agree with a stale list.
    expect(migrationKindVocabulary().sort()).toEqual([...WORK_NOTIFICATION_KINDS].sort());
    // Reminder kinds come from the sweep. Change notices come from the atomic
    // opportunity trigger, without entering an email digest.
    expect(WORK_SWEEP_SOURCES.map((source) => source.kind).sort()).toEqual(
      WORK_NOTIFICATION_KINDS.filter((kind) => kind !== "grant_deadline_changed").sort()
    );
  });

  it("requires due_on for reminder rows, keeping null dates exclusive to change events", () => {
    // NULLs are distinct in a unique index. Reminder dates remain required;
    // only journal-backed change notices may have a null due date.
    expect(migrationRequiresReminderDueOn()).toBe(true);
  });

  it("writes one reminder per person per record, in the workspace the record belongs to", async () => {
    const db = makeDb();
    const result = await run(db);

    expect(result.writeError).toBeNull();
    const bySubject = db.notifications.map((row) => `${row.recipient_user_id}:${row.subject_id}`).sort();
    expect(bySubject).toEqual(
      [
        `${ALICE}:d-overdue`,
        `${ALICE}:d-soon`,
        `${ALICE}:fo-pending`,
        `${BOB}:bi-overdue`,
        `${BOB}:fa-1`,
        `${BOB}:fa-spent`,
        `${BOB}:fa-lapse`,
        `${BOB}:m-1`,
        `${BOB}:s-1`,
        `${CAROL}:d-other-workspace`,
      ].sort()
    );

    // Each row carries the workspace of its OWN record, not of the sweep.
    const carolRow = db.notifications.find((row) => row.recipient_user_id === CAROL);
    expect(carolRow?.workspace_id).toBe(WORKSPACE_TWO);
    expect(db.notifications.filter((row) => row.workspace_id === WORKSPACE_ONE)).toHaveLength(9);

    expect(result.notificationsCreated).toBe(10);
    expect(result.digestsComposed).toBe(3);
    expect(result.horizonDays).toBe(WORK_DEADLINE_HORIZON_DAYS);
  });

  it("filters each workspace by its own window and keeps in-app reminders when email is disabled", async () => {
    const { db, tables } = makeDbWithFixtures();
    tables.workspace_reminder_preferences.push({
      workspace_id: WORKSPACE_ONE,
      advance_days: 2,
      email_digest_enabled: false,
    });

    const result = await run(db);

    expect(db.notifications.some((row) => row.subject_id === "d-soon")).toBe(false);
    expect(db.notifications.some((row) => row.subject_id === "d-overdue")).toBe(true);
    expect(db.notifications.some((row) => row.subject_id === "fo-pending")).toBe(true);
    expect(db.notifications.some((row) => row.subject_id === "d-other-workspace")).toBe(true);
    expect(result.emailDigestsDisabled).toBe(2);
    expect(db.outbox).toHaveLength(1);
  });

  it("uses a full sentence for an overdue obligation even when an old reminder used a clause", async () => {
    const row = { id: "a", workspace_id: WORKSPACE_ONE, project_id: PROJECT_ONE, obligation_due_at: "2026-08-01T12:00:00Z",
      created_by: ALICE, title: "Bridge", spending_status: "active" };
    const db = new FakeWorkDb({ tables: { funding_awards: [row], workspaces: [{ id: WORKSPACE_ONE, time_zone: "UTC" }] } });
    await run(db, { loadRoster: async () => ({ ok: true, members: [{ userId: ALICE, email: null }] }) });
    expect(db.notifications[0].body).toContain("Obligation deadline was due Aug 1, 2026 and is now overdue.");
    Object.assign(db.notifications[0], { is_read: false, body: "Award funds must be obligated was due Aug 1, 2026." });
    const inbox = await loadWorkNotifications(db, ALICE);
    expect(inbox.ok && inbox.rows[0].body).toContain("Obligation deadline was due Aug 1, 2026 and is now overdue.");
  });

  it("takes 200,000 eligible records through bounded writes and a single local digest", async () => {
    const db = new FakeWorkDb({ tables: { workspaces: [{ id: WORKSPACE_ONE, time_zone: "UTC" }] } });
    const source = WORK_SWEEP_SOURCES.find(item => item.kind === "deliverable_due")!;
    const candidate = {
      kind: "deliverable_due" as const, workspace_id: WORKSPACE_ONE, recipient_user_id: ALICE,
      subject_table: "project_deliverables", project_id: PROJECT_ONE, due_on: "2026-08-01", body: "Due", isOverdue: true,
    };
    const produce = vi.spyOn(source, "toCandidates").mockImplementation(() =>
      Array.from({ length: 200000 }, (_, index) => ({ ...candidate, subject_id: String(index), title: `Draft ${index}` })));
    const rpc = db.rpc.bind(db);
    let writes = 0;
    db.rpc = async (name, args) => {
      if (!args) return rpc(name, args);
      const rows = args.p_rows;
      expect(rows.length).toBeLessThanOrEqual(500);
      expect(rows[0].subject_id).toBe(String(writes));
      writes += rows.length;
      expect(rows.at(-1)?.subject_id).toBe(String(writes - 1));
      return { error: null, data: { protocol: "work_reminder_batch_v1", requested_count: rows.length, inserted_count: rows.length,
        duplicate_count: 0, deferred_count: 0, outcomes: rows.map(row => ({ ...row, classification: "inserted", blocking_kind: null })) } };
    };
    try {
      const result = await run(db, { loadRoster: async () => ({ ok: true, members: [{ userId: ALICE, email: "test@example.invalid" }] }) });
      expect(result.writeError).toBeNull();
      expect(result.notificationsCreated).toBe(200000);
      expect(writes).toBe(200000);
      expect(result.emailsDelivered).toBe(0);
      expect(db.outbox).toHaveLength(1);
      expect(String(db.outbox[0].body)).toContain("Draft 199999");
    } finally {
      produce.mockRestore();
    }
  });

  it("keeps a disabled digest disabled when the previous settings row disappears", async () => {
    let page = 0;
    const tables = fixtures();
    const first = { workspace_id: WORKSPACE_ONE, advance_days: 7, email_digest_enabled: true };
    const second = { workspace_id: WORKSPACE_TWO, advance_days: 1, email_digest_enabled: false };
    tables.project_deliverables.find(row => row.id === "d-other-workspace")!.due_date = "2026-08-10";
    const db = new FakeWorkDb({ tables: { ...tables, get workspace_reminder_preferences() {
      return ++page === 1 ? [first, second] : [second];
    } } });
    db.emails.set(CAROL, "carol@example.gov");
    const result = await run(db, { pageSize: 1 });
    expect(result.reminderPreferencesUnavailable).toBe(false);
    expect(result.emailDigestsDisabled).toBe(1);
    expect(db.outbox.some(row => JSON.stringify(row).includes("carol@example.gov"))).toBe(false);
    expect(db.notifications.some(row => row.subject_id === "d-other-workspace")).toBe(true);
    expect(db.reads.filter(r => r.table === "workspace_reminder_preferences")[1].filters)
      .toContainEqual({ kind: "gt", column: "workspace_id", value: WORKSPACE_ONE });
  });

  it("sends and stores nothing for a workspace whose settings could not be read, then does so next time", async () => {
    const { db, tables } = makeDbWithFixtures();
    tables.workspace_reminder_preferences.push(
      { workspace_id: WORKSPACE_ONE, advance_days: 7, email_digest_enabled: true },
      { workspace_id: WORKSPACE_TWO, advance_days: 1, email_digest_enabled: false },
    );
    const from = db.from.bind(db);
    let down = true;
    db.from = ((table: string) => {
      const opened = from(table);
      if (table !== "workspace_reminder_preferences") return opened;
      return { ...opened, select: (columns: string) => {
        const query = opened.select(columns);
        const range = query.range.bind(query);
        // The second page fails, so only the first workspace's settings arrive.
        query.range = ((start: number, end: number) => down && db.reads.filter(read => read.table === table).length === 2
          ? Promise.resolve({ data: null, error: { message: "connection reset" } })
          : range(start, end)) as unknown as typeof query.range;
        return query;
      } };
    }) as typeof db.from;

    const first = await run(db, { pageSize: 1 });
    expect(first.reminderPreferencesUnavailable).toBe(true);
    expect(db.notifications.filter((row) => row.workspace_id === WORKSPACE_ONE)).toHaveLength(9);
    expect(db.notifications.filter((row) => row.workspace_id === WORKSPACE_TWO)).toEqual([]);
    const mailed = db.outbox.length;

    down = false;
    tables.project_deliverables.find((row) => row.id === "d-other-workspace")!.due_date = "2026-08-10";
    const second = await run(db, { pageSize: 1 });
    expect(second.reminderPreferencesUnavailable).toBe(false);
    // Reminded in OpenPlan, and not by email, as the saved settings say.
    expect(db.notifications.filter((row) => row.workspace_id === WORKSPACE_TWO).map((row) => row.subject_id)).toEqual(["d-other-workspace"]);
    expect(db.outbox).toHaveLength(mailed);
  });

  it("uses the defaults for a workspace with no saved settings only when the settings were read", async () => {
    const db = new FakeWorkDb({ tables: fixtures(), errors: { workspace_reminder_preferences: { message: "connection reset" } } });
    db.emails.set(ALICE, "alice@agency.example.gov");
    const result = await run(db);
    expect(result).toMatchObject({ reminderPreferencesUnavailable: true, notificationsCreated: 0, digestsComposed: 0 });
    expect(db.notifications).toEqual([]);
    expect((await run(makeDb())).notificationsCreated).toBeGreaterThan(0);
  });

  it("refuses a recipient who is not a member of THAT workspace, though they are of another", async () => {
    // THE DECOY, and the binding varied: one fixture, one person, two
    // workspaces, opposite answers. A membership check that asked "is this a
    // real user" — or that consulted the wrong workspace's roster — would put
    // Carol's name on workspace one's deliverable and pass a single-workspace
    // fixture.
    const db = makeDb();
    const result = await run(db);

    const carolsWorkspaceOneRows = db.notifications.filter(
      (row) => row.recipient_user_id === CAROL && row.workspace_id === WORKSPACE_ONE
    );
    expect(carolsWorkspaceOneRows).toEqual([]);
    expect(
      db.notifications.filter((row) => row.recipient_user_id === CAROL && row.workspace_id === WORKSPACE_TWO)
    ).toHaveLength(1);

    // The departed assignee, and Carol-in-the-wrong-workspace.
    expect(result.departedRecipients).toBe(2);
    expect(db.notifications.some((row) => row.recipient_user_id === DEPARTED)).toBe(false);
    // A departed FIRST candidate must not cost the workspace its roster: the
    // lookup moves on rather than giving up.
    expect(result.workspacesWithoutRoster).toEqual([]);
  });

  it("counts a workspace whose only assignee has left as departed, not as an unread roster", async () => {
    // Removing a member leaves their assignments in place, and an overdue row
    // is a candidate forever. That is an answered question, not a failed read:
    // the daily sweep must still count as a completed run.
    const { db, tables } = makeDbWithFixtures();
    tables.workspace_members = tables.workspace_members.filter((row) => row.workspace_id !== WORKSPACE_TWO);

    const result = await run(db);

    expect(result.workspacesWithoutRoster).toEqual([]);
    expect(result.departedRecipients).toBe(3);
    expect(db.notifications.some((row) => row.workspace_id === WORKSPACE_TWO)).toBe(false);
    expect(db.notifications.some((row) => row.workspace_id === WORKSPACE_ONE)).toBe(true);
  });

  it("runs twice and creates nothing, and mails nothing, the second time", async () => {
    const db = makeDb();
    const first = await run(db);
    expect(first.notificationsCreated).toBe(10);
    expect(first.digestsComposed).toBe(3);
    const outboxAfterFirst = db.outbox.length;
    expect(outboxAfterFirst).toBe(3);

    const second = await run(db);

    expect(second.notificationsCreated).toBe(0);
    expect(second.digestsComposed).toBe(0);
    expect(db.notifications).toHaveLength(10);
    expect(db.outbox).toHaveLength(outboxAfterFirst);

    // And it did TRY — the idempotency is the database's, not a pre-read that
    // could get out of step with it.
    expect(db.reminderWriteCalls).toHaveLength(2);
    expect(db.upsertCalls).toHaveLength(0);
    expect(Object.keys((db.reminderWriteResponses[1] as { outcomes: object[] }).outcomes[0]).sort())
      .toEqual(WORK_NOTIFICATION_WRITE_COLUMNS.split(", ").sort());
    expect(second.notificationsAlreadyPresent).toBe(10);
  });

  it("mails a second digest that contains ONLY what is genuinely new", async () => {
    /**
     * THE INCREMENTAL DAY — the case the sweep exists for and the suite could
     * not previously express.
     *
     * `newlyNotified` filters `eligible` down to the rows the database actually
     * created, and replacing that filter with `eligible` outright survived the
     * ENTIRE suite: the early exit at `if (created.length === 0) return` meant
     * the only second run ever exercised was the all-duplicate one, where the
     * two are indistinguishable because neither sends anything. It takes a run
     * in which SOME rows are new and some are not — i.e. an ordinary Tuesday —
     * to tell them apart. Without that, a planner who was told about a memo on
     * Monday would be told about it again every single morning until it was
     * due, which is how a reminder system trains people to ignore it.
     *
     * The new deliverable is due the SAME DAY as one Alice was already told
     * about, deliberately: the filter is per-record, not per-day, and a
     * date-based shortcut would pass a fixture where the new item stood alone
     * on its own date.
     */
    const { db, tables } = makeDbWithFixtures();

    const first = await run(db);
    expect(first.notificationsCreated).toBe(10);
    expect(first.digestsComposed).toBe(3);
    expect(db.outbox).toHaveLength(3);

    tables.project_deliverables.push({
      id: "d-new",
      project_id: PROJECT_ONE,
      title: "Council packet cover memo",
      due_date: "2026-08-14",
      status: "in_progress",
      assignee_user_id: ALICE,
      projects: projectOne(),
    });

    const second = await run(db);

    expect(second.notificationsCreated).toBe(1);
    // ONE digest — Alice's. Bob and Carol have nothing new, so they hear
    // nothing at all rather than hearing yesterday's list again.
    expect(second.digestsComposed).toBe(1);
    expect(db.outbox).toHaveLength(4);

    const digest = db.outbox[3];
    expect(digest.to_email).toBe("alice@example.gov");
    expect(String(digest.body)).toContain("Council packet cover memo");
    // …and NOT the three she was told about yesterday.
    for (const alreadyNotified of [
      "Public review draft",
      "Technical appendix",
      "Active transportation program",
    ]) {
      expect(
        String(digest.body),
        `${alreadyNotified} was already notified and must not be repeated`
      ).not.toContain(alreadyNotified);
    }
    // The counts are built from the same filtered list, so they cannot drift
    // from the body: one upcoming item, nothing overdue.
    expect(digest.subject).toBe("OpenPlan: 1 due in the next 7 days");
    expect((digest.payload_json as { itemCount: number }).itemCount).toBe(1);
  });

  it("records every digest in the outbox even though no transport is configured", async () => {
    const db = makeDb();
    const result = await run(db);

    expect(result.emailsDelivered).toBe(0);
    expect(result.emailsSkipped).toBe(3);
    expect(result.emailsFailed).toBe(0);
    expect(result.emailUnavailable).toBe(0);

    expect(db.outbox).toHaveLength(3);
    for (const row of db.outbox) {
      // NULL campaign, always: a deadline reminder is not a public-engagement
      // broadcast and must not be attributed to one.
      expect(row.campaign_id).toBeNull();
      expect(row.template).toBe("work_deadline_digest");
      // Recorded, then honestly marked as not sent.
      expect(row.status).toBe("skipped");
      expect(row.transport).toBe("none");
    }
    expect(db.outbox.map((row) => row.to_email).sort()).toEqual([
      "alice@example.gov",
      "bob@example.gov",
      "carol@example.gov",
    ]);
  });

  it("says the deadline is overdue only when the shared predicate says so", async () => {
    const db = makeDb();
    await run(db);

    const alice = db.outbox.find((row) => row.to_email === "alice@example.gov");
    // Two overdue for Alice? No — one: the 1 August draft. The 14 August
    // appendix and the 13 August grant decision are ahead of `now`.
    expect(alice?.subject).toBe("OpenPlan: 1 overdue, 2 due in the next 7 days");
    expect(String(alice?.body)).toContain("Overdue (1):");
    expect(String(alice?.body)).toContain("Public review draft");
    expect(String(alice?.body)).toContain("Due in the next 7 days (2):");
    expect(String(alice?.body)).toContain("https://plan.example.gov/my-work");
    expect(String(alice?.body)).toContain("Workspace one");

    // Bob's invoice is overdue by `invoicePriority`, not by a second date test
    // written here: unsettled AND past due.
    const bob = db.outbox.find((row) => row.to_email === "bob@example.gov");
    // The closed award (fa-spent) is a review item, not one of the deadlines due.
    expect(bob?.subject).toBe("OpenPlan: 1 overdue, 4 due in the next 7 days, 1 closed award to review");
    expect(String(bob?.body)).toContain("Invoice 2026-014");

    const overdueRow = db.notifications.find((row) => row.subject_id === "d-overdue");
    expect(String(overdueRow?.body)).toContain("is now overdue");
    const upcomingRow = db.notifications.find((row) => row.subject_id === "d-soon");
    expect(String(upcomingRow?.body)).toContain("due Aug 14, 2026");
    expect(String(upcomingRow?.body)).not.toContain("overdue");
  });

  it.each([
    ["earned_coverage", "Closed out on invoice coverage"],
    ["recorded_on_import", "Recorded as already closed"],
    ["unrecorded_legacy", "Closure basis not recorded"],
  ])("retains %s obligation review without declaring compliance", async (basis, label) => {
    const { db, tables } = makeDbWithFixtures();
    tables.legacy_calendar_funding_awards.find(row => row.id === "fa-spent")!.closure_basis = basis;
    await run(db);
    const reminder = db.notifications.find(row => row.subject_id === "fa-spent");
    expect(reminder?.kind).toBe("award_obligation_due");
    expect(reminder?.body).toContain(label);
    expect(reminder?.body).toContain("Obligation timing is not established");
    expect(reminder?.body).not.toContain("must be obligated");
    expect(WORK_SWEEP_SOURCES.find(source => source.kind === "award_obligation_due")?.select.split(",").map(x => x.trim())).toContain("closure_basis");
  });

  describe("a closed award's obligation deadline (KI-2026-10-12-015)", () => {
    const bobDigest = (db: FakeWorkDb) => db.outbox.find((row) => row.to_email === "bob@example.gov");
    const section = (body: string, heading: string) => {
      const start = body.indexOf(heading);
      if (start === -1) return "";
      const end = body.indexOf("\n\n", start);
      return body.slice(start, end === -1 ? undefined : end);
    };

    it("is listed for review and not counted or worded as overdue when the date has passed", async () => {
      const { db, tables } = makeDbWithFixtures();
      tables.legacy_calendar_funding_awards.find((row) => row.id === "fa-spent")!.obligation_due_at = "2026-08-01T00:00:00.000Z";
      await run(db);

      const digest = bobDigest(db);
      expect(digest?.subject).toBe("OpenPlan: 1 overdue, 4 due in the next 7 days, 1 closed award to review");
      const body = String(digest?.body);
      expect(section(body, "Overdue (1):")).not.toContain("Closed-out award");
      expect(section(body, "Closed awards to review (1):")).toContain("Closed-out award, obligation deadline Aug 1, 2026");
      expect(body).toContain("Closing an award does not show whether this deadline was met.");
      expect((digest?.payload_json as { overdue: number; toReview: number })).toMatchObject({ overdue: 1, toReview: 1 });

      const reminder = db.notifications.find((row) => row.subject_id === "fa-spent");
      expect(String(reminder?.body)).not.toContain("overdue");
    });

    it("has no upcoming deadline or reminder when the closure date is missing", async () => {
      const { db, tables } = makeDbWithFixtures();
      tables.legacy_calendar_funding_awards.find((row) => row.id === "fa-spent")!.obligation_due_at = "2026-08-16T00:00:00.000Z";
      await run(db);

      const body = String(bobDigest(db)?.body);
      expect(section(body, "Due in the next 7 days (4):")).not.toContain("Closed-out award");
      expect(body).not.toContain("Closed-out award");
      expect(db.notifications.some(row => row.subject_id === "fa-spent")).toBe(false);
    });

    // The rule My Work uses: only the recorded closure time varies here.
    it("sends nothing for an award recorded closed before its obligation date", async () => {
      const { db, tables } = makeDbWithFixtures();
      const award = tables.legacy_calendar_funding_awards.find((row) => row.id === "fa-spent")! as Record<string, unknown>;
      award.obligation_due_at = "2026-08-01T00:00:00.000Z";
      award.closed_at = "2026-07-31T23:00:00.000Z";
      await run(db);

      expect(db.notifications.find((row) => row.subject_id === "fa-spent" && row.kind === "award_obligation_due")).toBeUndefined();
      const digest = bobDigest(db);
      expect(String(digest?.body)).not.toContain("Closed awards to review");
      expect(digest?.subject).toBe("OpenPlan: 1 overdue, 4 due in the next 7 days");
    });

    it("lists an award recorded closed after its passed obligation date as past due for review", async () => {
      const { db, tables } = makeDbWithFixtures();
      const award = tables.legacy_calendar_funding_awards.find((row) => row.id === "fa-spent")! as Record<string, unknown>;
      award.obligation_due_at = "2026-08-01T00:00:00.000Z";
      award.closed_at = "2026-08-02T00:00:00.000Z";
      await run(db);

      const digest = bobDigest(db);
      expect(digest?.subject).toBe("OpenPlan: 1 overdue, 4 due in the next 7 days, 1 closed award to review");
      const body = String(digest?.body);
      expect(section(body, "Overdue (1):")).not.toContain("Closed-out award");
      expect(section(body, "Closed awards to review (1):")).toContain("Closed-out award, obligation deadline Aug 1, 2026 (passed)");
      const reminder = db.notifications.find((row) => row.subject_id === "fa-spent" && row.kind === "award_obligation_due");
      expect(String(reminder?.body)).toContain("which has passed");
      expect(String(reminder?.body)).toContain("Recorded closed on or after the obligation date");
    });

    it("leaves an open award with a passed date overdue", async () => {
      const { db, tables } = makeDbWithFixtures();
      tables.legacy_calendar_funding_awards.find((row) => row.id === "fa-1")!.obligation_due_at = "2026-08-01T00:00:00.000Z";
      await run(db);

      const digest = bobDigest(db);
      expect(digest?.subject).toBe("OpenPlan: 2 overdue, 3 due in the next 7 days, 1 closed award to review");
      expect(section(String(digest?.body), "Overdue (2):")).toContain("Safety implementation award");
    });
  });

  it("leaves out records that are closed, settled, already decided, unassigned or beyond the week", async () => {
    const db = makeDb();
    await run(db);

    const subjects = db.notifications.map((row) => row.subject_id);
    for (const excluded of ["d-complete", "d-far", "d-unassigned", "fo-decided", "bi-paid", "s-sent-soon", "s-sent-past-due"]) {
      expect(subjects, `${excluded} must not produce a reminder`).not.toContain(excluded);
    }
    // Closed awards retain obligation review independently of expenditure reminders.
    expect(
      db.notifications.filter((row) => row.kind === "award_expenditure_due").map((row) => row.subject_id)
    ).toEqual(["fa-lapse"]);
  });

  /**
   * ── THE LAPSE REMINDER ────────────────────────────────────────────────────
   *
   * Federal money that dies on a date is the most consequential thing this
   * product reminds anyone of, so this reminder says three things and each is
   * asserted: WHICH award, WHEN, and HOW MUCH is still at stake.
   *
   * The amount is the drawdown ledger's, quoted. The fixture is hand-derived
   * (see the invoice rows above) so the assertion is one exact string and not a
   * band: 250,000.00 authorized − 113,333.33 claimed = 136,666.67. A draft is
   * not a claim and a rejected invoice never will be, so a sweep that summed
   * the register instead of asking the ledger would print 177,666.67 or
   * 122,666.67 and fail here.
   *
   * MUTATION-VERIFIED (each reverted, all reported in the lane's handoff):
   * deleting `loadContext` from the source; replacing the quoted
   * `remainingAgainstCeiling` with a subtraction written in the sweep; returning
   * zeros instead of `unavailable` when the invoice read fails; dropping the
   * `>= limit` cap check; and removing the `ADD CONSTRAINT` from
   * 20260812000010, which fails the kind-vocabulary test above.
   */
  it.each([
    ["award", { currency_code: "CAD" }],
    ["award", { latest_handoff_revision_id: "unknown" }],
    ["claim", { currency_code: "CAD" }],
    ["claim", { award_handoff_revision_id: "old" }],
    ["claim", { handoff_applicable_revision_id: "old" }],
    ["ordinary", {}],
  ] as const)("quotes only comparable claims on the lapse reminder for %s %j", async (side, fields) => {
    const { db, tables } = makeDbWithFixtures();
    const award = tables.legacy_calendar_funding_awards.find(row => row.id === "fa-lapse")!;
    const claims = tables.billing_invoice_records.filter(row => row.funding_award_id === award.id);
    award.awarded_amount = 1000;
    for (const [index, row] of claims.entries()) {
      const amount = index === 0 ? 980 : 40;
      Object.assign(row, { amount, currency_code: "USD" });
    }
    Object.assign(side === "award" ? award : claims[1], fields);
    await run(db);
    const body = db.notifications.find(row => row.subject_id === award.id)?.body;
    expect(body).toContain("The spend-by deadline is Aug 15, 2026.");
    if (side === "ordinary") {
      expect(body).toMatch(/exceed the recorded award ceiling by USD\s20\.00/);
    } else {
      expect(body).toContain("Check the currency and award conditions");
      expect(body).not.toMatch(/USD|CAD|exceed|No awarded amount|could not read/);
    }
    const selected = (table: string, field: string) =>
      db.reads.find(read => read.table === table && read.select.includes(field))?.select.split(/,\s*/);
    expect(selected("legacy_calendar_funding_awards", "expenditure_deadline_at")).toEqual(expect.arrayContaining([
      "latest_handoff_revision_id", "current_handoff_revision_id", "currency_code",
    ]));
    expect(selected("billing_invoice_records", "retention_amount")).toEqual(expect.arrayContaining([
      "funding_award_id", "currency_code", "award_handoff_revision_id", "handoff_applicable_revision_id",
      "amount", "status", "retention_percent", "retention_amount", "request_receipts:request_receipt_history",
    ]));
  });

  it("names the award, the date and the unclaimed amount on a lapse deadline", async () => {
    const db = makeDb();
    const result = await run(db);

    const lapse = db.notifications.find((row) => row.subject_id === "fa-lapse");
    expect(lapse?.kind).toBe("award_expenditure_due");
    expect(lapse?.recipient_user_id).toBe(BOB);
    expect(lapse?.subject_table).toBe("funding_awards");
    expect(lapse?.due_on).toBe("2026-08-15");
    expect(lapse?.title).toBe("Corridor construction award");
    expect(lapse?.body).toBe(
      "The spend-by deadline is Aug 15, 2026. " +
        // The ISO code, not "$": this line is the whole reminder, and a bare
        // dollar sign is the same glyph for a dozen different currencies.
        "USD\u00a0136,666.67 of this award remains unclaimed. " +
        "You recorded this award; expenditure deadlines carry no assignee."
    );
    expect(result.perSource.award_expenditure_due.candidates).toBe(1);
    expect(result.perSource.award_expenditure_due.contextUnavailable).toBe(false);

    // The lapse and the obligation are separate reminders in separate words —
    // a planner told the wrong one of the two acts on the wrong deadline.
    const obligation = db.notifications.find((row) => row.subject_id === "fa-1");
    expect(obligation?.kind).toBe("award_obligation_due");
    expect(String(obligation?.body)).toContain("Obligation deadline");
    expect(String(lapse?.body)).not.toContain("obligated");
  });

  it("says the amount could not be read rather than showing zero at risk", async () => {
    // The invoice read fails; the deadline is still real and still arrives.
    const db = new FakeWorkDb({
      tables: fixtures(),
      errors: { billing_invoice_records: { message: "permission denied for table billing_invoice_records" } },
    });
    db.emails.set(BOB, "bob@example.gov");

    const result = await run(db);

    const lapse = db.notifications.find((row) => row.subject_id === "fa-lapse");
    expect(lapse, "the reminder is worth more than its figure").toBeDefined();
    expect(lapse?.body).toBe(
      "The spend-by deadline is Aug 15, 2026. " +
        "OpenPlan could not read this award's invoices, so the amount at risk is not stated here. " +
        "You recorded this award; expenditure deadlines carry no assignee."
    );
    // Never a number, and never a zero — an unread amount is not $0 at risk.
    expect(String(lapse?.body)).not.toContain("$");
    // …and the swallowed read is reported rather than absorbed.
    expect(result.perSource.award_expenditure_due.contextUnavailable).toBe(true);
    expect(result.perSource.award_expenditure_due.candidates).toBe(1);
  });

  it("reads every invoice behind the figure when the server caps a page", async () => {
    // Two of the four invoices would leave out claims and make the award look
    // richer than it is. The wrong direction to be wrong in.
    const db = new FakeWorkDb({ tables: fixtures(), maxRows: 2 });
    const result = await run(db);
    const whole = makeDb();
    await run(whole);

    expect(result.perSource.award_expenditure_due.contextUnavailable).toBe(false);
    const lapse = db.notifications.find((row) => row.subject_id === "fa-lapse");
    expect(lapse?.body).toMatch(/USD\s136,666\.67/);
    expect(lapse?.body).toBe(whole.notifications.find((row) => row.subject_id === "fa-lapse")?.body);
  });

  it("still reminds the last to join a team larger than a screen lists", async () => {
    const tables = fixtures();
    tables.workspace_members.unshift(...Array.from({ length: 205 }, (_, index) => ({
      workspace_id: WORKSPACE_ONE, user_id: `colleague-${index}`, role: "member",
    })) as typeof tables.workspace_members);
    const result = await run(new FakeWorkDb({ tables }));
    const usual = await run(makeDb());
    expect(result.departedRecipients).toBe(usual.departedRecipients);
    expect(result.notificationsCreated).toBe(usual.notificationsCreated);
  });

  it("counts two invoices for the same amount as two, one row at a time", async () => {
    const tables = fixtures();
    const claim = tables.billing_invoice_records.find((row) => row.id === "bi-lapse-approved")!;
    tables.billing_invoice_records.push({ ...claim, id: "bi-lapse-approved-2" });
    const db = new FakeWorkDb({ tables, maxRows: 1 });
    await run(db);
    expect(db.notifications.find((row) => row.subject_id === "fa-lapse")?.body).toMatch(/USD\s103,333\.34/);
  });

  it("writes the lapse reminder once when the sweep runs twice", async () => {
    const db = makeDb();
    await run(db);
    await run(db);

    // The new kind inherits the unique index rather than a check of its own:
    // (subject_table, subject_id, recipient_user_id, due_on, kind) is the key
    // the other six are de-duplicated by.
    expect(db.notifications.filter((row) => row.subject_id === "fa-lapse")).toHaveLength(1);
    // One digest mentioned it, on the first day only. The second run wrote no
    // row, so it composed no email — which is the whole guarantee.
    expect(
      db.outbox.filter((row) => String(row.body).includes("Corridor construction award"))
    ).toHaveLength(1);
  });

  it("dates the reminder by the calendar day the record is due, in UTC", async () => {
    const db = makeDb();
    await run(db);

    // A `date` column passes straight through; a `timestamptz` is reduced to
    // its UTC day, so a one-second edit to a grant deadline does not re-notify.
    expect(db.notifications.find((row) => row.subject_id === "d-soon")?.due_on).toBe("2026-08-14");
    expect(db.notifications.find((row) => row.subject_id === "fo-pending")?.due_on).toBe("2026-08-13");
  });

  it("reports a source that failed without emptying the ones that did not", async () => {
    const db = new FakeWorkDb({
      tables: fixtures(),
      errors: { active_project_milestones: { message: "permission denied for table project_milestones" } },
    });
    db.emails.set(ALICE, "alice@example.gov");
    db.emails.set(BOB, "bob@example.gov");
    db.emails.set(CAROL, "carol@example.gov");

    const result = await run(db);

    expect(result.perSource.milestone_due.failed).toBe(true);
    expect(result.perSource.milestone_due.pending).toBe(false);
    expect(result.perSource.milestone_due.message).toContain("permission denied");
    // The other five still ran, and the milestone is simply absent — never
    // rendered as "no milestone is due".
    expect(result.perSource.deliverable_due.candidates).toBeGreaterThan(0);
    expect(db.notifications.some((row) => row.subject_id === "m-1")).toBe(false);
    expect(db.notifications.some((row) => row.subject_id === "s-1")).toBe(true);
  });

  it("calls a deployment behind the migration pending, not broken", async () => {
    const db = new FakeWorkDb({
      tables: fixtures(),
      errors: {
        project_deliverables: {
          message: 'column project_deliverables.assignee_user_id does not exist',
        },
      },
    });
    const result = await run(db);

    expect(result.perSource.deliverable_due.pending).toBe(true);
    expect(result.perSource.deliverable_due.failed).toBe(false);
  });

  it("calls a read that could not finish failed, and sends nothing from its part of the list", async () => {
    const db = makeDb();
    const from = db.from.bind(db);
    // A server that ignores the range answers every page with the first one.
    db.from = ((table: string) => {
      const opened = from(table);
      if (table !== "project_deliverables") return opened;
      return { ...opened, select: (columns: string) => {
        const query = opened.select(columns);
        const range = query.range.bind(query);
        query.range = (start: number, end: number) => range(0, end - start);
        return query;
      } };
    }) as typeof db.from;
    const result = await run(db);
    expect(result.perSource.deliverable_due).toMatchObject({ failed: true, candidates: 0, message: "the database kept returning the same page" });
    expect(result.perSource.milestone_due.failed).toBe(false);
    expect(db.notifications.some((row) => row.subject_table === "project_deliverables")).toBe(false);
  });

  it("never writes when a workspace's roster cannot be read", async () => {
    const db = makeDb();
    const result = await run(db, {
      loadRoster: async () => ({ ok: false as const, reason: "roster_read_failed" as const, message: "boom" }),
    });

    expect(db.notifications).toEqual([]);
    expect(db.outbox).toEqual([]);
    // Named, not silent — an operator can tell this from "nothing was due".
    expect(result.workspacesWithoutRoster.sort()).toEqual([WORKSPACE_ONE, WORKSPACE_TWO].sort());
    expect(result.notificationsCreated).toBe(0);
  });

  it("still sends the digest when the workspace name cannot be read, and says so", async () => {
    const db = new FakeWorkDb({
      tables: fixtures(),
      errors: { workspaces: { message: "permission denied for table workspaces" } },
    });
    db.emails.set(ALICE, "alice@example.gov");
    db.emails.set(BOB, "bob@example.gov");
    db.emails.set(CAROL, "carol@example.gov");

    const result = await run(db);

    // The reminder matters more than its heading — nobody's digest is withheld.
    expect(result.notificationsCreated).toBe(10);
    expect(db.outbox).toHaveLength(3);
    const alice = db.outbox.find((row) => row.to_email === "alice@example.gov");
    expect(String(alice?.body)).toContain("Here is what is on your plate.");
    expect(String(alice?.body)).not.toContain("Workspace one");
    // … but the swallowed read is reported rather than absorbed.
    expect(result.workspaceNamesUnavailable).toBe(true);
  });

  it("records the reminder in-app when a recipient has no email address", async () => {
    const db = new FakeWorkDb({ tables: fixtures() });
    // No emails resolved at all: the auth lookup answered null for everyone.
    const result = await run(db);

    expect(result.notificationsCreated).toBe(10);
    expect(result.digestsComposed).toBe(3);
    expect(result.emailUnavailable).toBe(3);
    expect(result.emailsSkipped).toBe(0);
    expect(db.outbox).toEqual([]);
  });
});

/**
 * EACH WORKSPACE'S WINDOW IS ON ITS OWN CALENDAR.
 *
 * "Due in the next 7 days" and "waiting N days" used to be counted from the
 * UTC day. At 6 p.m. Pacific that is already tomorrow, and in Tokyo or
 * Auckland it is still yesterday. Each case below gives two workspaces the
 * same deadline and expects opposite answers, so a sweep that used one
 * calendar for both cannot pass.
 */
describe("the reminder window on each workspace's calendar", () => {
  type Rows = Array<Record<string, unknown>>;

  function calendarDb(
    zones: { one: string | null; two: string | null },
    deliverables: Array<{ id: string; workspace: "one" | "two"; due: string }>,
    errors?: Record<string, { message: string }>
  ) {
    const tables = fixtures();
    const db = new FakeWorkDb({ tables, errors });
    db.emails.set(ALICE, "alice@example.gov");
    db.emails.set(CAROL, "carol@example.gov");
    const all = tables as unknown as Record<string, Rows>;
    for (const table of [
      "project_deliverables",
      "active_project_milestones",
      "active_project_submittals",
      "funding_opportunities",
      "legacy_calendar_funding_awards",
      "billing_invoice_records",
    ]) {
      all[table].splice(0);
    }
    Object.assign(all.workspaces[0], { time_zone: zones.one, home_country_code: null });
    Object.assign(all.workspaces[1], { time_zone: zones.two, home_country_code: null });
    for (const row of deliverables) {
      all.project_deliverables.push({
        id: row.id,
        project_id: row.workspace === "one" ? PROJECT_ONE : PROJECT_THREE,
        title: row.id,
        due_date: row.due,
        status: "in_progress",
        assignee_user_id: row.workspace === "one" ? ALICE : CAROL,
        projects: row.workspace === "one" ? projectOne() : projectThree(),
      });
    }
    return { db, all };
  }

  const reminded = (db: FakeWorkDb) => db.notifications.map((row) => String(row.subject_id)).sort();

  it("reaches a day further for a workspace whose calendar is already tomorrow (Tokyo)", async () => {
    // 20:00 UTC Oct 14 is 5 a.m. Oct 15 in Tokyo: its week runs to Oct 22. In UTC it runs to Oct 21.
    const { db } = calendarDb({ one: "Asia/Tokyo", two: null }, [
      { id: "tokyo-oct-22", workspace: "one", due: "2026-10-22" },
      { id: "utc-oct-22", workspace: "two", due: "2026-10-22" },
    ]);
    const result = await run(db, { now: new Date("2026-10-14T20:00:00Z") });
    expect(reminded(db)).toEqual(["tokyo-oct-22"]);
    expect(result.workspaceCalendarsUnavailable).toBe(false);
  });

  it("stops a day short for a Pacific workspace at 6 p.m., when UTC is already tomorrow", async () => {
    // 01:00 UTC Oct 15 is 6 p.m. Oct 14 in Los Angeles: its week runs to Oct 21. In UTC it runs to Oct 22.
    const { db } = calendarDb({ one: "America/Los_Angeles", two: null }, [
      { id: "pacific-oct-21", workspace: "one", due: "2026-10-21" },
      { id: "pacific-oct-22", workspace: "one", due: "2026-10-22" },
      { id: "utc-oct-22", workspace: "two", due: "2026-10-22" },
    ]);
    await run(db, { now: new Date("2026-10-15T01:00:00Z") });
    expect(reminded(db)).toEqual(["pacific-oct-21", "utc-oct-22"]);
  });

  it("sends no reminder for a packet sent early and then returned", async () => {
    const { db, all } = calendarDb({ one: "America/Los_Angeles", two: null }, []);
    for (const [id, status, due_date] of [["returned-past", "revise_and_resubmit", "2026-10-10"], ["returned-ahead", "revise_and_resubmit", "2026-10-16"], ["draft-late", "draft", "2026-10-10"]]) {
      all.active_project_submittals.push({
        id, project_id: PROJECT_ONE, title: id, due_date, status, agency_label: null, assignee_user_id: ALICE, projects: projectOne(),
      });
    }
    await run(db, { now: new Date("2026-10-14T20:00:00Z") });
    expect(reminded(db)).toEqual(["draft-late"]);
  });

  it("reminds about a draft invoice before its date and never calls it late", async () => {
    const { db, all } = calendarDb({ one: "America/Los_Angeles", two: null }, []);
    for (const [id, status, due_date] of [["draft-past", "draft", "2026-10-10"], ["draft-ahead", "draft", "2026-10-16"], ["sent-past", "submitted", "2026-10-10"]]) {
      all.billing_invoice_records.push({
        id, workspace_id: WORKSPACE_ONE, project_id: PROJECT_ONE, invoice_number: id, due_date, status, submitted_to: null, created_by: ALICE,
      });
    }
    await run(db, { now: new Date("2026-10-14T20:00:00Z") });
    expect(reminded(db)).toEqual(["draft-ahead", "sent-past"]);
  });

  it("counts the window on the night daylight saving time ends, and in Honolulu", async () => {
    // 07:30 UTC Nov 2 is 11:30 p.m. PST Nov 1 (Nov 1 is 25 hours long) and 9:30 p.m. Nov 1 in Honolulu.
    // Both weeks run to Nov 8. In UTC, Nov 2 plus 7 is Nov 9.
    const { db } = calendarDb({ one: "America/Los_Angeles", two: "Pacific/Honolulu" }, [
      { id: "pacific-nov-8", workspace: "one", due: "2026-11-08" },
      { id: "pacific-nov-9", workspace: "one", due: "2026-11-09" },
      { id: "honolulu-nov-8", workspace: "two", due: "2026-11-08" },
      { id: "honolulu-nov-9", workspace: "two", due: "2026-11-09" },
    ]);
    await run(db, { now: new Date("2026-11-02T07:30:00Z") });
    expect(reminded(db)).toEqual(["honolulu-nov-8", "pacific-nov-8"]);
  });

  it("reads every calendar in one projection-checked read, to its last page", async () => {
    const { db } = calendarDb({ one: "Asia/Tokyo", two: null }, [
      { id: "a", workspace: "one", due: "2026-10-16" },
      { id: "b", workspace: "two", due: "2026-10-16" },
    ]);
    await run(db, { now: new Date("2026-10-14T20:00:00Z") });
    const calendarReads = db.reads.filter(
      (read) => read.table === "workspaces" && read.select === "id, time_zone, home_country_code"
    );
    // The second page is the empty one that ends the read.
    expect(calendarReads).toHaveLength(2);
    const inFilter = calendarReads[0].filters.find((filter) => filter.kind === "in");
    expect(inFilter && "values" in inFilter ? [...inFilter.values].sort() : null).toEqual(
      [WORKSPACE_ONE, WORKSPACE_TWO].sort()
    );
  });

  it("still reminds on UTC days when the calendars cannot be read, and says so", async () => {
    const { db } = calendarDb(
      { one: "Asia/Tokyo", two: null },
      [
        { id: "tokyo-oct-22", workspace: "one", due: "2026-10-22" },
        { id: "tokyo-oct-21", workspace: "one", due: "2026-10-21" },
      ],
      { workspaces: { message: "column workspaces.time_zone does not exist" } }
    );
    const result = await run(db, { now: new Date("2026-10-14T20:00:00Z") });
    expect(result.workspaceCalendarsUnavailable).toBe(true);
    expect(reminded(db)).toEqual(["tokyo-oct-21"]);
  });

  it("reports a missing calendar row while retaining UTC fallback and readable peer calendars", async () => {
    const { db, all } = calendarDb({ one: "Asia/Tokyo", two: "America/Los_Angeles" }, [
      { id: "missing-oct-21", workspace: "one", due: "2026-10-21" },
      { id: "missing-oct-22", workspace: "one", due: "2026-10-22" },
      { id: "peer-oct-21", workspace: "two", due: "2026-10-21" },
      { id: "peer-oct-22", workspace: "two", due: "2026-10-22" },
    ]);
    all.workspaces.splice(0, 1);

    const result = await run(db, { now: new Date("2026-10-15T01:00:00Z") });

    expect(result.workspaceCalendarsUnavailable).toBe(true);
    expect(reminded(db)).toEqual(["missing-oct-21", "missing-oct-22", "peer-oct-21"]);
    const calendarRead = db.reads.find(
      (read) => read.table === "workspaces" && read.select === "id, time_zone, home_country_code"
    );
    expect(calendarRead?.filters).toContainEqual({ kind: "in", column: "id", values: expect.arrayContaining([WORKSPACE_ONE, WORKSPACE_TWO]) });
  });

  it("reports empty calendar results while retaining reminders on UTC days", async () => {
    const { db, all } = calendarDb({ one: "Asia/Tokyo", two: null }, [
      { id: "missing-oct-21", workspace: "one", due: "2026-10-21" },
      { id: "missing-oct-22", workspace: "one", due: "2026-10-22" },
    ]);
    all.workspaces.splice(0);

    const result = await run(db, { now: new Date("2026-10-14T20:00:00Z") });

    expect(result.workspaceCalendarsUnavailable).toBe(true);
    expect(reminded(db)).toEqual(["missing-oct-21"]);
  });

  it("counts the days a measure claim has waited on its workspace's calendar", async () => {
    const { db, all } = calendarDb({ one: "Asia/Tokyo", two: "America/Los_Angeles" }, []);
    all.measure_claims = [
      {
        id: "claim-tokyo",
        workspace_id: WORKSPACE_ONE,
        measure_fund_id: "fund-1",
        fiscal_year_label: "FY 2027",
        amount: "1000.00",
        status: "submitted",
        submitted_on: "2026-10-14",
        created_by: ALICE,
      },
      {
        id: "claim-pacific",
        workspace_id: WORKSPACE_TWO,
        measure_fund_id: "fund-1",
        fiscal_year_label: "FY 2027",
        amount: "1000.00",
        status: "submitted",
        submitted_on: "2026-10-14",
        created_by: CAROL,
      },
    ];
    all.measure_funds = [{ id: "fund-1", currency_code: "USD" }];
    // 01:00 UTC Oct 15 is 10 a.m. Oct 15 in Tokyo and 6 p.m. Oct 14 in Los Angeles.
    await run(db, { now: new Date("2026-10-15T01:00:00Z") });
    const body = (id: string) => String(db.notifications.find((row) => row.subject_id === id)?.body);
    expect(body("claim-tokyo")).toContain("It has been waiting 1 day.");
    expect(body("claim-pacific")).toContain("It arrived today.");
  });

  /** One award made by Alice in workspace one, and nothing else due. */
  function awardDb(zone: string | null, award: Record<string, unknown>) {
    const { db, all } = calendarDb({ one: zone, two: null }, []);
    const row: Record<string, unknown> = {
      id: "fa-day",
      workspace_id: WORKSPACE_ONE,
      project_id: PROJECT_TWO,
      title: "Bridge award",
      obligation_due_at: null,
      expenditure_deadline_at: null,
      spending_status: "active",
      awarded_amount: 1000,
      match_amount: 0,
      match_posture: "not_required",
      created_by: ALICE,
      ...award,
    };
    all.legacy_calendar_funding_awards.push(row);
    return { db, all, row };
  }

  it.each([
    // 7 p.m. December 28 in Los Angeles, where UTC is already the 29th.
    ["America/Los_Angeles", "2026-12-29T03:00:00+00:00", "Dec 28, 2026", "2026-12-29"],
    // 1 a.m. December 29 in Tokyo, where UTC is still the 28th.
    ["Asia/Tokyo", "2026-12-28T16:00:00+00:00", "Dec 29, 2026", "2026-12-28"],
    [null, "2026-12-29T03:00:00+00:00", "Dec 29, 2026", "2026-12-29"],
  ])("names an award's obligation day on the workspace's calendar (%s)", async (zone, dueAt, day, storedKey) => {
    const { db, all, row } = awardDb(zone, { obligation_due_at: dueAt });
    const before = new Date(Date.parse(dueAt) - 60_000);
    await run(db, { now: before });
    expect(db.notifications).toHaveLength(1);
    expect(db.notifications[0].body).toContain(`, due ${day}.`);
    expect(String(db.outbox[0].body)).toContain(day);
    // The key that stops a second reminder is unchanged, so a deployment does not remind everyone again.
    expect(db.notifications[0].due_on).toBe(storedKey);

    // The inbox reads the same day, and says it has passed once the moment has.
    all.funding_awards = [row];
    all.work_notifications = [{ ...db.notifications[0], is_read: false, created_at: before.toISOString() }];
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(dueAt) });
    try {
      const inbox = await loadWorkNotifications(db, ALICE);
      if (!inbox.ok) throw new Error(inbox.message);
      expect(inbox.rows).toHaveLength(1);
      expect(inbox.rows[0]).toMatchObject({ dueOn: day === "Dec 28, 2026" ? "2026-12-28" : "2026-12-29" });
      expect(inbox.rows[0].body).toContain(`was due ${day} and is now overdue`);

      // A date since moved is no longer what this reminder is about.
      row.obligation_due_at = "2027-03-01T20:00:00+00:00";
      const moved = await loadWorkNotifications(db, ALICE);
      expect(moved.ok && moved.rows).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("puts a 7 p.m. Pacific obligation inside the week that holds its Pacific day", async () => {
    // December 21 in Los Angeles: the week runs to the 28th, and UTC's date for the deadline is the 29th.
    const { db } = awardDb("America/Los_Angeles", { obligation_due_at: "2026-12-29T03:00:00+00:00" });
    await run(db, { now: new Date("2026-12-21T20:00:00Z") });
    expect(reminded(db)).toEqual(["fa-day"]);
  });

  it.each([
    ["America/Los_Angeles", "2026-12-29T08:00:00.000Z"],
    ["Asia/Tokyo", "2026-12-28T15:00:00.000Z"],
    [null, "2026-12-29T12:00:00.000Z"],
  ])("keeps an award's spend-by day due until that day ends (%s)", async (zone, ends) => {
    const spendBy = "2026-12-28T00:00:00+00:00";
    const due = awardDb(zone, { expenditure_deadline_at: spendBy });
    await run(due.db, { now: new Date(Date.parse(ends) - 1) });
    const stored = due.db.notifications[0];
    expect(stored.body).toContain("The spend-by deadline is Dec 28, 2026.");
    const late = awardDb(zone, { expenditure_deadline_at: spendBy });
    await run(late.db, { now: new Date(ends) });
    expect(late.db.notifications[0].body).toContain("The spend-by deadline was Dec 28, 2026. It is overdue.");

    // The inbox checks the date and unclaimed balance again.
    due.all.funding_awards = [due.row];
    due.all.billing_invoice_records.push({
      id: "later", workspace_id: WORKSPACE_ONE, funding_award_id: due.row.id, request_receipts: [],
      amount: 250, status: "submitted", currency_code: "USD", due_date: null,
    });
    due.all.work_notifications = [{ ...stored, is_read: false, created_at: ends }];
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(ends) });
    try {
      const inbox = await loadWorkNotifications(due.db, ALICE);
      expect(inbox.ok && inbox.rows.map((row) => row.body)).toEqual([
        "The spend-by deadline was Dec 28, 2026. It is overdue. " +
        "USD\u00a0750.00 of this award remains unclaimed. You recorded this award; expenditure deadlines carry no assignee.",
      ]);

      // My Work leaves these awards out, so the inbox must not call them overdue.
      for (const done of [{ spending_status: "fully_spent" }, { current_handoff_revision_id: "notice-1" }]) {
        due.all.funding_awards = [{ ...due.row, ...done }];
        const after = await loadWorkNotifications(due.db, ALICE);
        expect(after.ok && after.rows).toEqual([]);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(invoicePageFailures)("omits balances for an invoice page with $problem at offset $from", async ({ from, data, error }) => {
    const now = new Date("2026-12-29T02:00:00Z");
    const { db, all, row } = awardDb("America/Los_Angeles", { expenditure_deadline_at: "2026-12-29T03:00:00Z", awarded_amount: 1200 });
    await run(db, { now });
    const stored = db.notifications[0];
    expect(stored.body).toContain("1,200.00 of this award remains unclaimed");
    Object.assign(stored, { is_read: false, created_at: now.toISOString() });
    all.funding_awards = [row];
    all.billing_invoice_records.push({ id: "paid", workspace_id: WORKSPACE_ONE, funding_award_id: row.id,
      status: "paid", amount: 1000, request_receipts: [settlement] });
    const open = db.from.bind(db);
    db.from = table => {
      const opened = open(table);
      if (table !== "billing_invoice_records") return opened;
      return { ...opened, select: (columns, options) => {
        const query = opened.select(columns, options);
        if (!columns.includes("funding_award_id")) return query;
        const range = query.range.bind(query);
        query.range = (start, end) => {
          if (start === from) query.then = resolve => Promise.resolve({ data, error }).then(resolve);
          return range(start, end);
        };
        return query;
      } };
    };
    const result = await run(db, { now });
    expect(result.perSource.award_expenditure_due.contextUnavailable).toBe(true);
    db.reads.length = 0;
    const inbox = await loadWorkNotifications(db, ALICE);
    expect(db.reads.find(read => read.table === "billing_invoice_records")?.select)
      .toContain("request_receipts:request_receipt_history");
    expect(inbox.ok && inbox.rows).toHaveLength(1);
    for (const body of [db.reminderWriteCalls.at(-1)?.rows[0].body, inbox.ok && inbox.rows[0].body]) {
      expect(body).toContain("Dec 28, 2026");
      expect(body).toContain("could not read this award's invoices");
      expect(body).not.toMatch(/USD|200\.00/);
    }
  });

  it.each(invalidHistories)("keeps the deadline without quoting a balance for $problem history", async ({ fields }) => {
    const now = new Date("2026-12-29T02:00:00Z");
    const { db, all, row } = awardDb("America/Los_Angeles", { expenditure_deadline_at: "2026-12-29T03:00:00Z", awarded_amount: 1200 });
    const claim = { workspace_id: WORKSPACE_ONE, funding_award_id: row.id, status: "paid", amount: 1000 };
    all.billing_invoice_records.push({ ...claim, id: "a", amount: 100, request_receipts: [] }, { ...claim, id: "b", ...fields });
    const result = await run(db, { now });
    expect(result.perSource.award_expenditure_due.contextUnavailable).toBe(true);
    expect(db.notifications[0].body).toContain("The spend-by deadline is Dec 28, 2026. OpenPlan could not read");
    expect(db.notifications[0].body).not.toContain("USD");
  });

  it("uses gross claims for the deadline and drops a stale figure if the inbox loses receipts", async () => {
    const now = new Date("2026-12-29T02:00:00Z");
    const { db, all, row } = awardDb("America/Los_Angeles", { expenditure_deadline_at: "2026-12-29T03:00:00Z", awarded_amount: 1200 });
    const claim = { workspace_id: WORKSPACE_ONE, funding_award_id: row.id, id: "b", status: "paid", amount: 1000 };
    all.billing_invoice_records.push({ ...claim, request_receipts: [settlement] });
    await run(db, { now });
    expect(db.notifications[0].body).toContain("200.00 of this award remains unclaimed");
    all.funding_awards = [row];
    all.billing_invoice_records[0] = claim;
    all.work_notifications = [{ ...db.notifications[0], is_read: false, created_at: now.toISOString() }];
    const inbox = await loadWorkNotifications(db, ALICE);
    expect(inbox.ok && inbox.rows[0].body).toContain("could not read this award's invoices");
    expect(inbox.ok && inbox.rows[0].body).not.toContain("200.00");
  });

  it("rechecks an unread lapse amount after a duplicate sweep without rewriting the original reminder", async () => {
    const now = new Date("2026-12-29T02:00:00Z");
    const { db, all, row } = awardDb("America/Los_Angeles", { expenditure_deadline_at: "2026-12-29T03:00:00Z" });
    const claim = { workspace_id: WORKSPACE_ONE, funding_award_id: row.id, request_receipts: [], status: "paid", due_date: null };
    all.billing_invoice_records.push(
      { ...claim, id: "a", amount: 980, currency_code: "USD" },
      { ...claim, id: "b", amount: 40, currency_code: "CAD" }
    );
    const original = {
      id: "old", workspace_id: WORKSPACE_ONE, recipient_user_id: ALICE, subject_id: row.id,
      subject_table: "funding_awards", kind: "award_expenditure_due", due_on: "2026-12-29",
      title: row.title, is_read: false, created_at: now.toISOString(),
      body: "Funds on Bridge award must be expended, due Dec 28, 2026. Claims against this award already exceed the recorded award ceiling by USD 20.00.",
    };
    db.notifications.push({ ...original });
    await run(db, { now });
    expect(db.reminderWriteCalls.at(-1)?.rows[0].body).toContain("Check the currency");
    expect(db.reminderWriteResponses.at(-1)).toMatchObject({ inserted_count: 0, duplicate_count: 1 });
    db.reads.length = 0;
    const inbox = await loadWorkNotifications(db, ALICE);
    expect(inbox.ok && inbox.rows).toMatchObject([{
      id: original.id, dueOn: "2026-12-28", body: expect.stringContaining("Check the currency and award conditions"),
    }]);
    expect(inbox.ok && inbox.rows[0].body).toContain("Dec 28, 2026");
    expect(inbox.ok && inbox.rows[0].body).not.toMatch(/USD|CAD|exceed|20\.00/);
    const fields = (table: string) => db.reads.find(read => read.table === table)?.select.split(/,\s*/);
    expect(fields("funding_awards")).toEqual(expect.arrayContaining([
      "workspace_id", "awarded_amount", "latest_handoff_revision_id", "current_handoff_revision_id", "currency_code",
    ]));
    expect(fields("billing_invoice_records")).toEqual(expect.arrayContaining([
      "id", "funding_award_id", "status", "amount", "currency_code", "award_handoff_revision_id", "handoff_applicable_revision_id",
    ]));
    const unread = new FakeWorkDb({
      tables: { ...all, work_notifications: [original] }, errors: { billing_invoice_records: { message: "Offline" } },
    });
    const unavailable = await loadWorkNotifications(unread, ALICE);
    expect(unavailable.ok && unavailable.rows[0].body).toContain("could not read this award's invoices");
    // A missing award still leaves the recorded deadline, never the stale excess.
    all.funding_awards = [];
    const missing = await loadWorkNotifications(db, ALICE);
    expect(missing.ok && missing.rows[0].dueOn).toBe("2026-12-29");
    expect(missing.ok && missing.rows[0].body).toContain("expenditure deadline");
    expect(missing.ok && missing.rows[0].body).not.toMatch(/USD|CAD|exceed|20\.00/);
    expect(db.notifications).toEqual([original]);
  });

  // 7 p.m. December 28 in Los Angeles is December 29 in UTC, the day the reminder is stored under.
  it.each([
    ["America/Los_Angeles", "UTC", "Dec 28, 2026", "Dec 29, 2026"],
    ["UTC", "America/Los_Angeles", "Dec 29, 2026", "Dec 28, 2026"],
    ["America/Los_Angeles", "America/Los_Angeles", "Dec 28, 2026", "Dec 28, 2026"],
  ])("says one spend-by date after the workspace moves from %s to %s", async (from, to, sent, now) => {
    const dueAt = "2026-12-29T03:00:00+00:00";
    const title = "Bridge, due diligence award. Phase 2";
    const first = awardDb(from, { title, expenditure_deadline_at: dueAt });
    await run(first.db, { now: new Date("2026-12-27T20:00:00Z") });
    const stored = first.db.notifications[0];
    const early = `The spend-by deadline is ${sent}.`;
    expect(stored.body).toContain(early);
    const kept = String(stored.body).slice(early.length);
    expect(kept).toMatch(/USD\s1,000\.00/);
    // Every wording the sweep has stored, on time and late.
    const sentences = [early, `Funds on ${title} must be expended, due ${sent}.`, `Funds on ${title} must be expended was due ${sent} and is now overdue.`,
      `Funds on ${title} must be expended \u2014 due ${sent}.`, `Funds on ${title} must be expended \u2014 was due ${sent} and is now overdue.`];
    for (const [time, says] of [["2026-12-29T02:59:00Z", `The spend-by deadline is ${now}.`], ["2026-12-29T03:00:00Z", `The spend-by deadline was ${now}. It is overdue.`]]) {
      const swept = awardDb(to, { title, expenditure_deadline_at: dueAt });
      await run(swept.db, { now: new Date(time) });
      const live = says + kept;
      expect(swept.db.notifications[0]).toMatchObject({ due_on: stored.due_on, body: live });
      vi.useFakeTimers({ toFake: ["Date"], now: new Date(time) });
      try {
        for (const sentence of sentences) {
          swept.db.notifications.splice(0, Infinity, { ...stored, body: sentence + kept, is_read: false, created_at: time });
          const inbox = await loadWorkNotifications(swept.db, ALICE);
          expect(inbox.ok && inbox.rows.map((row) => [row.dueOn, row.body])).toEqual([[now === "Dec 28, 2026" ? "2026-12-28" : "2026-12-29", live]]);
        }
      } finally {
        vi.useRealTimers();
      }
    }
  });

  it("keeps the earliest overdue work first across two separately stamped RPC writes", async () => {
    const now = new Date("2026-10-14T20:00:00Z");
    const { db, all } = calendarDb({ one: "America/Los_Angeles", two: null },
      Array.from({ length: 500 }, (_, index) => ({
        id: `d-${index}`, workspace: "one", due: index < 50 ? "2026-10-01" : "2026-10-08",
      })));
    for (let i = 0; i < 50; i++) {
      all.active_project_milestones.push({
        ...fixtures().active_project_milestones[0], id: `m-${i}`, project_id: PROJECT_ONE,
        assignee_user_id: ALICE, projects: projectOne(), target_date: "2026-10-16",
      });
    }
    vi.useFakeTimers({ toFake: ["Date"] }).setSystemTime(now);
    try {
      const write = db.rpc.bind(db);
      db.rpc = async (name, args) => {
        const start = db.notifications.length;
        const result = await write(name, args);
        for (const row of db.notifications.slice(start)) {
          row.created_at = new Date(+now + db.reminderWriteCalls.length * 1000).toISOString();
          row.is_read = false;
        }
        return result;
      };
      expect(await run(db, { now })).toMatchObject({ notificationsCreated: 550, writeError: null });
      expect(db.reminderWriteCalls.map(call => call.rows.length)).toEqual([500, 50]);
      const inbox = await loadWorkNotifications(db, ALICE, { limit: 50 });
      if (!inbox.ok) throw new Error(inbox.message);
      expect(inbox.truncated).toBe(true);
      expect(inbox.rows).toHaveLength(50);
      expect(new Set(inbox.rows.map(row => row.dueOn))).toEqual(new Set(["2026-10-01"]));
    } finally {
      vi.useRealTimers();
    }
  });

  it("reminds about today's work however long the overdue backlog is", async () => {
    // More than both the old 2,000 row limit and the server's 1,000 row page, all older than the live one.
    const backlog = Array.from({ length: 2100 }, (_, index) => ({
      id: `old-${String(index).padStart(4, "0")}`,
      workspace: "two" as const,
      due: "2025-01-15",
    }));
    const { db } = calendarDb({ one: "America/Los_Angeles", two: null }, [
      ...backlog,
      { id: "due-soon", workspace: "one", due: "2026-10-16" },
    ]);
    const result = await run(db, { now: new Date("2026-10-14T20:00:00Z") });

    expect(result.perSource.deliverable_due).toMatchObject({ scanned: 2101, failed: false });
    expect(result.writeError).toBeNull();
    expect(result.notificationsCreated).toBe(2101);
    expect(new Set(reminded(db))).toContain("due-soon");
    // Written in bounded pieces, so a backlog cannot grow past what one statement can finish.
    expect(db.reminderWriteCalls.map((call) => call.rows.length)).toEqual([500, 500, 500, 500, 101]);
  });

  it("reaches every record when the server returns two rows at a time, and mails each once", async () => {
    const items = Array.from({ length: 401 }, (_, index) => ({ id: `d-${index}`, workspace: "one" as const, due: "2026-10-01" }));
    const { all } = calendarDb({ one: "America/Los_Angeles", two: null }, items);
    const db = new FakeWorkDb({ tables: all, maxRows: 2 });
    db.emails.set(ALICE, "alice@agency.example.gov");
    const now = new Date("2026-10-14T20:00:00Z");
    const result = await run(db, { now });
    expect(result.perSource.deliverable_due).toMatchObject({ scanned: 401, failed: false });
    expect(new Set(reminded(db)).size).toBe(401);
    expect(result.workspaceCalendarsUnavailable).toBe(false);
    expect(db.outbox).toHaveLength(1);
    expect(await run(db, { now })).toMatchObject({ notificationsCreated: 0, notificationsAlreadyPresent: 401 });
    expect(db.outbox).toHaveLength(1);
  });

  it("still mails the reminders already stored when a later write fails", async () => {
    const { db } = calendarDb({ one: null, two: null },
      Array.from({ length: 600 }, (_, index) => ({ id: `d-${index}`, workspace: "one" as const, due: "2026-10-16" })));
    const write = db.rpc.bind(db);
    let writes = 0;
    db.rpc = (async (name: string, args?: never) => {
      if (name === "insert_work_notification_reminders" && ++writes === 2) return { data: null, error: { message: "connection reset" } };
      return write(name, args);
    }) as typeof db.rpc;
    const result = await run(db, { now: new Date("2026-10-14T20:00:00Z") });

    expect(result.writeError).toBe("connection reset");
    expect(result.notificationsCreated).toBe(500);
    expect(db.outbox).toHaveLength(1);
    expect(String(db.outbox[0].body)).toContain("(500):");
  });
});

describe("the reminder inbox read", () => {
  it("asks the database for the columns the panel renders", async () => {
    const db = new FakeWorkDb({
      tables: {
        work_notifications: [
          {
            id: "n-1",
            recipient_user_id: ALICE,
            is_read: false,
            kind: "deliverable_due",
            title: "Public review draft",
            body: "Deliverable on Corridor study was due Aug 1, 2026 and is now overdue.",
            due_on: "2026-08-01",
            project_id: PROJECT_ONE,
            created_at: "2026-08-11T13:00:00.000Z",
          },
          {
            id: "n-read",
            recipient_user_id: ALICE,
            is_read: true,
            kind: "milestone_due",
            title: "Already read",
            body: "",
            due_on: "2026-08-02",
            project_id: null,
            created_at: "2026-08-10T13:00:00.000Z",
          },
          {
            id: "n-someone-else",
            recipient_user_id: BOB,
            is_read: false,
            kind: "invoice_due",
            title: "Not Alice's",
            body: "",
            due_on: "2026-08-03",
            project_id: null,
            created_at: "2026-08-11T13:00:00.000Z",
          },
        ],
      },
    });

    const inbox = await loadWorkNotifications(db, ALICE);

    expect(inbox.ok).toBe(true);
    if (!inbox.ok) return;
    expect(inbox.rows.map((row) => row.id)).toEqual(["n-1"]);
    expect(inbox.rows[0].title).toBe("Public review draft");

    // THE PROJECTION ITSELF. A mocked client returns the fixture whatever was
    // asked for, so deleting a column from the select would leave every
    // assertion above green while the panel rendered `undefined`.
    const read = db.reads.find((entry) => entry.table === "work_notifications");
    expect(read?.select).toBe(WORK_NOTIFICATION_INBOX_COLUMNS);
    for (const column of ["id", "kind", "title", "body", "due_on", "project_id"]) {
      expect(read?.select).toContain(column);
    }
  });

  it("reports a failed read as unavailable, never as an empty inbox", async () => {
    const db = new FakeWorkDb({
      tables: { work_notifications: [] },
      errors: { work_notifications: { message: "connection reset" } },
    });

    const inbox = await loadWorkNotifications(db, ALICE);
    expect(inbox).toEqual({ ok: false, pending: false, message: "connection reset" });
  });

  it("names the missing migration when the deployment is behind", async () => {
    const db = new FakeWorkDb({
      tables: { work_notifications: [] },
      errors: {
        work_notifications: { message: 'relation "public.work_notifications" does not exist' },
      },
    });

    const inbox = await loadWorkNotifications(db, ALICE);
    expect(inbox.ok).toBe(false);
    if (inbox.ok) return;
    expect(inbox.pending).toBe(true);
  });
});

/**
 * THE FIVE THINGS THE LAPSE REMINDER CAN SAY ABOUT THE MONEY.
 *
 * `expenditureAtRiskSentence` had three branches no test ever reached — they
 * survived mutation, meaning the code could have been deleted or inverted and
 * the suite would have stayed green. Two of them are the honest ones: an
 * unreadable invoice register and an award with no recorded amount. Those are
 * exactly the branches that must never degrade into "$0 at risk", which reads
 * as a finding a planner would act on and is in fact "we could not tell".
 *
 * Called directly rather than driven through the sweep. Producing all five
 * through the sweep would need five databases, and four of them would be
 * fixtures describing the branch rather than exercising it.
 */
describe("what the lapse reminder says is at risk", () => {
  function ledgerWithRemaining(remaining: number | null): AwardDrawdownLedger {
    return { ...EMPTY_LEDGER, remainingAgainstCeiling: remaining };
  }

  it("states the amount still claimable, naming the currency", () => {
    expect(expenditureAtRiskSentence(ledgerWithRemaining(136666.67), false, "USD")).toBe(
      "USD 136,666.67 of this award remains unclaimed."
    );
  });

  it("names a non-US currency the reimbursement process declares", () => {
    // The figure is the whole reminder. Printing a euro award as US dollars
    // would be a plausible number under the wrong unit.
    expect(expenditureAtRiskSentence(ledgerWithRemaining(1000), false, "EUR")).toContain("EUR");
    expect(expenditureAtRiskSentence(ledgerWithRemaining(1000), false, "EUR")).not.toContain("USD");
  });

  it("falls back to USD when no process declared a currency, rather than dropping the figure", () => {
    expect(expenditureAtRiskSentence(ledgerWithRemaining(1000), false, null)).toContain("USD");
    expect(expenditureAtRiskSentence(ledgerWithRemaining(1000), false, undefined)).toContain("USD");
  });

  it("survives a currency code Intl does not know", () => {
    // A bad code in a registry entry must cost the label, never the warning.
    //
    // The fallback moved into `src/lib/money/format.ts` on 2026-08-12 when the
    // twenty-odd local currency formatters were consolidated, and the wording
    // changed with it: CODE first, then a grouped number — the same shape ICU
    // itself produces for a well-formed but unassigned code
    // ("USF 1,234.50"). One shape for both, rather than "1000.00 NOTACODE"
    // here and "USF 1,234.50" two screens away. The fact stated is unchanged:
    // the amount, and the unit it is in.
    const sentence = expenditureAtRiskSentence(ledgerWithRemaining(1000), false, "NOTACODE");
    expect(sentence.replace(/\s/g, " ")).toContain("NOTACODE 1,000.00");
    expect(sentence).toContain("remains unclaimed");
  });

  /** BRANCH 1 — the invoice register could not be read. */
  it("says the amount is UNKNOWN when the invoice read failed, and never says zero", () => {
    const sentence = expenditureAtRiskSentence(ledgerWithRemaining(500000), true);

    expect(sentence).toBe(
      "OpenPlan could not read this award's invoices, so the amount at risk is not stated here."
    );
    // The ledger handed in has half a million remaining; an unavailable context
    // must not quote it, and must not turn it into a zero either.
    expect(sentence).not.toMatch(/\d/);
  });

  it("says the same when there is no ledger at all for the award", () => {
    expect(expenditureAtRiskSentence(undefined, false)).toBe(
      "OpenPlan could not read this award's invoices, so the amount at risk is not stated here."
    );
  });

  /** BRANCH 2 — the award carries no recorded amount. */
  it("says the amount is UNKNOWN when no awarded amount was recorded", () => {
    const sentence = expenditureAtRiskSentence(ledgerWithRemaining(null), false);

    expect(sentence).toBe(
      "No awarded amount is recorded on this award, so OpenPlan cannot say how much is at risk."
    );
    // `awarded_amount` is NOT NULL DEFAULT 0, so a zero there is indistinguishable
    // from "nobody entered it". Reporting "$0.00 at risk" would state a fact the
    // database does not hold, in the reassuring direction.
    expect(sentence).not.toContain("0.00");
    expect(sentence).not.toMatch(/\$/);
  });

  /** BRANCH 3 — fully claimed. A real zero, and a different sentence. */
  it("distinguishes a genuine zero from an unknown one", () => {
    const claimedOut = expenditureAtRiskSentence(ledgerWithRemaining(0), false);

    expect(claimedOut).toBe("The full award amount has been claimed.");
    // The whole point of the branch: this is a FINDING, and it must not read
    // like either of the two "we could not tell" sentences above.
    expect(claimedOut).not.toContain("could not read");
    expect(claimedOut).not.toContain("cannot say");
    expect(claimedOut).not.toContain("0.00");
  });

  it("discloses an over-claim as an over-claim, not as a negative remainder", () => {
    expect(expenditureAtRiskSentence(ledgerWithRemaining(-2500), false, "USD")).toBe(
      "Claims against this award already exceed the recorded award ceiling by USD 2,500.00."
    );
  });

  it("gives all five branches five different sentences", () => {
    const sentences = [
      expenditureAtRiskSentence(ledgerWithRemaining(1000), false, "USD"),
      expenditureAtRiskSentence(ledgerWithRemaining(null), false),
      expenditureAtRiskSentence(ledgerWithRemaining(0), false),
      expenditureAtRiskSentence(ledgerWithRemaining(-1000), false, "USD"),
      expenditureAtRiskSentence(undefined, true),
    ];

    expect(new Set(sentences).size).toBe(5);
  });
});
