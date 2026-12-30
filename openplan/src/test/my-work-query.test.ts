// My Work reads report-packet freshness through a server-only module.
vi.mock("server-only", () => ({}));
import { describe, expect, it, vi } from "vitest";

import {
  cappedSourceLabels,
  EDITOR_REVIEW_SOURCES,
  loadMyWork,
  loadOtherWorkspaceDecisionPackageWork,
  MY_WORK_DEFAULT_LIMIT_PER_SOURCE,
  MY_WORK_MAX_LIMIT_PER_SOURCE,
  MY_WORK_SOURCES_BY_ID,
} from "@/lib/my-work/query";
import { FAILED_RUN_QUEUE_WINDOW_DAYS, MY_WORK_SOURCES } from "@/lib/my-work/sources";
import { describeMyWorkOrdering, MY_WORK_SOURCE_IDS, groupMyWorkItemsByBlock } from "@/lib/my-work/types";
import {
  buildDb,
  createFakeSupabase,
  AWARD_MIRRORED,
  AWARD_PLAIN,
  CAMPAIGN_A,
  CAMPAIGN_UNLINKED,
  columnsRead,
  DEPARTED,
  idsOf,
  loadSeededMyWork as load,
  ME,
  NOW,
  P1,
  P2,
  MODEL_A,
  P_B,
  REPORT_A,
  ROSTER,
  RTP_CHAPTER_A,
  WS_A,
  WS_B,
} from "./helpers/fake-my-work-tables";
import { NO_ZONE } from "./helpers/workspace-calendar";

/**
 * The personal work queue's reader, over a fake that MODELS POSTGREST'S JOIN
 * SEMANTICS rather than replaying fixtures (see
 * `helpers/fake-my-work-tables.ts` for why that distinction decides whether any
 * of this proves anything).
 *
 * MUTATION-VERIFIED (2026-08-11), each reverted after: dropping `!inner` from
 * the deliverables select (4 failures, incl. another workspace's deliverable
 * appearing on this planner's list), hardcoding the scope predicate to
 * "assigned" (4), dropping the departed clause from the unassigned filter (1),
 * disabling the award/milestone de-duplication (2), taking every HOLD row
 * instead of the latest decision per gate (1), and swallowing a read error
 * instead of collecting it (2).
 */

// ── The tests ───────────────────────────────────────────────────────────────

describe("my work — decision packages in another workspace", () => {
  function clientWithRows(rowsByWorkspace: Record<string, unknown[]>, failingWorkspace?: string) {
    return {
      from(table: string) {
        expect(table).toBe("project_decision_package_my_work");
        return {
          select(columns: string) {
            expect(columns).toBe("id");
            return {
              eq(column: string, workspaceId: string) {
                expect(column).toBe("workspace_id");
                return {
                  limit(count: number) {
                    expect(count).toBe(1);
                    return Promise.resolve({
                      data: rowsByWorkspace[workspaceId]?.slice(0, count) ?? [],
                      error: workspaceId === failingWorkspace ? { message: "permission denied" } : null,
                    });
                  },
                };
              },
            };
          },
        };
      },
    };
  }

  it("reports only other workspaces where the caller-specific view has work", async () => {
    const result = await loadOtherWorkspaceDecisionPackageWork(
      clientWithRows({
        current: [{ id: "current-submission-must-not-be-probed" }],
        other: [{ id: "submission-1" }],
        empty: [],
      }),
      {
        currentWorkspaceId: "current",
        workspaces: [
          { id: "current", name: "Current" },
          { id: "other", name: "Review workspace" },
          { id: "empty", name: "Empty workspace" },
        ],
      },
    );

    expect(result.workspaces).toEqual([{ workspaceId: "other", workspaceName: "Review workspace" }]);
    expect(result.reads.describe()).toBeNull();
  });

  it("discloses a failed cross-workspace read instead of claiming there is no work", async () => {
    const result = await loadOtherWorkspaceDecisionPackageWork(
      clientWithRows({}, "other"),
      {
        currentWorkspaceId: "current",
        workspaces: [
          { id: "current", name: "Current" },
          { id: "other", name: "Review workspace" },
        ],
      },
    );

    expect(result.workspaces).toEqual([]);
    expect(result.reads.describe()).toContain("decision packages in Review workspace");
  });
});

describe("my work — the union read", () => {
  it("defaults to what is assigned to the caller, overdue first then soonest", async () => {
    const { result } = await load();
    const blocks = groupMyWorkItemsByBlock(result.items);

    expect(idsOf(blocks.deadlines)).toEqual([
      "d-mine-overdue", // 2026-08-01, past NOW
      "s-mine", // 2026-08-12
      "m-mine", // 2026-08-15
      "d-mine-upcoming", // 2026-09-01
      "m-obligation", // 2026-09-10
    ]);
    expect(blocks.deadlines[0].isOverdue).toBe(true);
    expect(blocks.deadlines[0].badge.label).toBe("Deliverable overdue");
    expect(blocks.deadlines.slice(1).every((item) => item.isOverdue === false)).toBe(true);
    expect(result.scope).toBe("assigned");
  });

  it("never lists another workspace's records, even when they are assigned to the same person", async () => {
    // The `!inner` embed is the only thing scoping four of these tables. Every
    // decoy below belongs to workspace B and is assigned to THIS caller.
    const { result } = await load({ scope: "all_projects" });
    const ids = idsOf(result.items);

    for (const decoy of [
      "d-decoy",
      "m-decoy",
      "s-decoy",
      "i-decoy",
      "g-decoy",
      "f-decoy",
      "a-decoy",
      "inv-decoy",
      // `c-decoy` is the sharpest of these: `engagement_items` has no
      // workspace_id at all, so another agency's RESIDENT would land in this
      // moderation queue if the two-level `!inner` were dropped.
      "c-decoy",
      "r-decoy",
      "n-decoy",
    ]) {
      expect(ids, `${decoy} leaked across workspaces`).not.toContain(decoy);
    }
    expect(result.items.every((item) => item.projectId !== P_B)).toBe(true);
  });

  it("keeps every join-scoped source's workspace filter behind an !inner embed", async () => {
    // A descriptor-level assertion to sit beside the behavioural one: the two
    // fail together on the same mutation, and this one names the file to fix.
    for (const source of MY_WORK_SOURCES) {
      if (!source.workspaceFilterColumn.includes(".")) continue;
      const embed = source.workspaceFilterColumn.split(".")[0];
      expect(source.select, `${source.id} filters through ${embed} without !inner`).toContain(
        `${embed}!inner(`
      );
    }
  });

  it("counts a departed member's work as unassigned, and says nothing was narrowed", async () => {
    const { result } = await load({ scope: "unassigned" });
    const blocks = groupMyWorkItemsByBlock(result.items);

    expect(idsOf(blocks.deadlines)).toEqual(["d-departed", "d-unassigned"]);
    expect(result.departedIncludedInUnassigned).toBe(true);
    // The record still carries the id; the surface is what renders the
    // departed sentence, and it can only do that if the id survives the read.
    expect(blocks.deadlines[0].assigneeUserId).toBe(DEPARTED);
    expect(blocks.deadlines[1].assigneeUserId).toBe(null);
  });

  it("narrows the unassigned scope honestly when the roster could not be read", async () => {
    const { result } = await load({ scope: "unassigned", roster: { ok: false } });

    // Strictly-null assignees only: without the roster there is no way to know
    // who has left, and guessing would either hide work or invent departures.
    expect(idsOf(result.items).filter((id) => id.startsWith("d-"))).toEqual(["d-unassigned"]);
    expect(result.departedIncludedInUnassigned).toBe(false);
  });

  it("shows everyone's dated work under the all-projects scope", async () => {
    const { result } = await load({ scope: "all_projects" });
    const blocks = groupMyWorkItemsByBlock(result.items);

    expect(idsOf(blocks.deadlines)).toContain("d-teammate");
    expect(idsOf(blocks.deadlines)).toContain("d-mine-overdue");
    expect(idsOf(blocks.deadlines)).toContain("d-departed");
    // Still only open work: a completed deliverable and an accepted submittal
    // are not somebody's outstanding item.
    expect(idsOf(blocks.deadlines)).not.toContain("d-complete");
    expect(idsOf(blocks.deadlines)).not.toContain("s-accepted");
  });

  it("names the award a submittal goes out under, and says nothing when it names none", async () => {
    const detail = async (db = buildDb()) => (await load({ db })).result.items.find((item) => item.id === "s-mine")?.detail;
    expect(await detail()).not.toMatch(/award/i);
    const db = buildDb();
    const submittal = db.project_submittals.find((row) => row.id === "s-mine")!;
    submittal.funding_award_id = db.funding_awards.find((row) => row.title === "Construction award")!.id;
    expect(await detail(db)).toContain("award Construction award");
  });

  it("leaves out a submittal that has been sent, and lists it again when it comes back", async () => {
    // `s-sent` was due August 3 and NOW is August 11. It is with the reviewer.
    expect(idsOf((await load({ scope: "all_projects" })).result.items)).not.toContain("s-sent");

    const db = buildDb();
    const packet = db.project_submittals.find((row) => row.id === "s-sent")!;
    Object.assign(packet, { status: "revise_and_resubmit", submitted_at: "2026-08-03T19:00:00.000Z" });
    const read = async () => (await load({ db })).result.items.filter((item) => item.id === "s-sent");
    expect(await read()).toEqual([expect.objectContaining({
      block: "undated", dueOn: null, isOverdue: false, badge: { label: "Returned for revision", tone: "warning" },
    })]);

    // Sent before its due date, it met that date: open work, never overdue. The
    // row says what the packet is, for whom and under which award.
    Object.assign(packet, {
      due_date: "2026-08-09", submittal_type: "ps_e", agency_label: "State DOT",
      funding_award_id: db.funding_awards.find((row) => row.title === "Construction award")!.id,
    });
    expect(await read()).toEqual([expect.objectContaining({
      block: "undated", dueOn: null, isOverdue: false, badge: { label: "Returned for revision", tone: "warning" },
      detail: "PS&E · for State DOT · award Construction award · due date Aug 9, 2026",
    })]);
  });

  it("does not let a sent submittal take a place under the per-source cap", async () => {
    // `s-sent` (August 3) is dated before `s-mine` (August 12). Read one row deep,
    // a filter applied after the read would return the sent packet and show nothing.
    const submittals = (await load({ limitPerSource: 1 })).result.items.filter((item) => item.sourceId === "submittals");
    expect(idsOf(submittals)).toEqual(["s-mine"]);
  });

  it("keeps undated issues out of the deadline queue", async () => {
    const { result } = await load();
    const blocks = groupMyWorkItemsByBlock(result.items);

    expect(idsOf(blocks.undated)).toEqual(["i-mine"]);
    expect(blocks.undated[0].dueOn).toBeNull();
    expect(blocks.undated[0].isOverdue).toBe(false);
    expect(idsOf(blocks.deadlines)).not.toContain("i-mine");
    expect(idsOf(blocks.undated)).not.toContain("i-resolved");
  });

  it("blocks a project on its LATEST gate decision, not on any hold ever recorded", async () => {
    const { result, selects } = await load();
    const blocks = groupMyWorkItemsByBlock(result.items);

    // Both project foreign keys exist after the restore correction. The fake
    // does not resolve schema ambiguity, so assert the actual query projection.
    expect(selects.stage_gate_decisions).toBe(
      "id, workspace_id, project_id, template_id, gate_id, decision, rationale, decided_at, projects!stage_gate_decisions_project_id_fkey!inner(id, name)"
    );
    expect(idsOf(blocks.blocked_projects)).toEqual(["g-hold-p1"]);
    expect(blocks.blocked_projects[0].title).toBe("Corridor Rehabilitation");
    // P2's programming gate was held in July and passed in August.
    expect(blocks.blocked_projects.some((item) => item.projectId === P2)).toBe(false);
    // An unattributed decision is not evidence about any project.
    expect(idsOf(blocks.blocked_projects)).not.toContain("g-orphan");
  });

  it("the blocked-projects and workspace blocks do not move with the scope", async () => {
    const assigned = groupMyWorkItemsByBlock((await load()).result.items);
    const unassigned = groupMyWorkItemsByBlock((await load({ scope: "unassigned" })).result.items);

    expect(idsOf(unassigned.blocked_projects)).toEqual(idsOf(assigned.blocked_projects));
    expect(idsOf(unassigned.workspace_deadlines)).toContain("f-pending");
    expect(idsOf(unassigned.workspace_deadlines)).toContain("inv-open");
  });

  it("uses the shared funding predicates rather than a second definition of 'awaiting a decision'", async () => {
    const { result } = await load();
    const workspace = groupMyWorkItemsByBlock(result.items).workspace_deadlines;
    const decision = workspace.find((item) => item.sourceId === "grant_decisions");

    expect(decision?.id).toBe("f-pending");
    expect(decision?.isOverdue).toBe(true);
    expect(decision?.badge.label).toBe("Decision overdue");
    // decision_state 'pursue' is a decision already made; only 'monitor' on an
    // open/upcoming opportunity is awaiting one. (A pursued call still appears,
    // as an application due date from its own source; see
    // my-work-grant-application-due.test.ts.)
    expect(idsOf(workspace.filter((item) => item.sourceId === "grant_decisions"))).not.toContain("f-decided");
    // Nothing in this block claims an assignee — these tables have no such column.
    expect(workspace.every((item) => item.assigneeUserId === undefined)).toBe(true);
  });

  it("de-duplicates an award obligation against the milestone mirroring it", async () => {
    const assigned = groupMyWorkItemsByBlock((await load()).result.items);

    // The obligation milestone is on the caller's list, so the award row that
    // mirrors it is dropped — one deadline, once.
    expect(idsOf(assigned.deadlines)).toContain("m-obligation");
    expect(idsOf(assigned.workspace_deadlines)).not.toContain(AWARD_MIRRORED);
    expect(idsOf(assigned.workspace_deadlines)).toContain(AWARD_PLAIN);
    // Spending status does not establish obligation timing.
    expect(idsOf(assigned.workspace_deadlines)).toContain("a-spent");

    // VARY THE BINDING: under the unassigned scope the mirroring milestone is
    // filtered out, so the workspace still has to show the obligation. A
    // de-duplication that dropped the award unconditionally passes the first
    // half of this test and fails here.
    const unassigned = groupMyWorkItemsByBlock((await load({ scope: "unassigned" })).result.items);
    expect(idsOf(unassigned.deadlines)).not.toContain("m-obligation");
    expect(idsOf(unassigned.workspace_deadlines)).toContain(AWARD_MIRRORED);
  });

  it.each([
    ["earned_coverage", "Closed out on invoice coverage"],
    ["recorded_on_import", "Recorded as already closed"],
    ["unrecorded_legacy", "Closure basis not recorded"],
    [null, "Closure basis not loaded"],
  ])("keeps %s past closure review without repeating a mirrored milestone", async (basis, label) => {
    const db = buildDb();
    const award = db.funding_awards.find(row => row.id === AWARD_MIRRORED)!;
    award.spending_status = "fully_spent";
    award.closure_basis = basis;
    award.obligation_due_at = "2026-08-09T00:00:00Z";
    const { result, reads } = await load({ db });
    const item = result.items.find(row => row.id === AWARD_MIRRORED)!;
    expect(item).toBeDefined();
    expect(item.badge).toEqual({ label: "Obligation date passed", tone: "warning" });
    expect(item.detail).toContain(label);
    expect(item.detail).toContain("Obligation timing is not established");
    expect(item.detail).not.toContain("Funds must be obligated");
    expect(item.dueOn).toBe(award.obligation_due_at);
    expect(idsOf(result.items)).not.toContain("m-obligation");
    expect(columnsRead(reads, "funding_awards", "obligation_due_at")).toContain("closure_basis");
  });

  describe("a closed award's obligation date (KI-2026-10-12-015)", () => {
    // `a-spent` is fully spent with an obligation date of Aug 9, two days
    // before NOW. Only its recorded closure time varies between these cases.
    async function closedAward(closedAt: string | null, due?: string) {
      const db = buildDb();
      const award = db.funding_awards.find(row => row.id === "a-spent")!;
      award.closure_basis = "earned_coverage";
      award.closed_at = closedAt;
      if (due) award.obligation_due_at = due;
      const { result, reads } = await load({ db, scope: "all_projects" });
      return { item: result.items.find(row => row.id === "a-spent"), reads };
    }

    it("is not work when the award was recorded closed before the date", async () => {
      const { item, reads } = await closedAward("2026-08-08T23:59:00Z");
      expect(item).toBeUndefined();
      expect(columnsRead(reads, "funding_awards", "obligation_due_at")).toContain("closed_at");
    });

    it("stays a past-due record when the award was recorded closed after the date", async () => {
      const { item } = await closedAward("2026-08-10T00:00:00Z");
      expect(item).toMatchObject({ isOverdue: true, dueOn: "2026-08-09T00:00:00Z", badge: { label: "Obligation date passed", tone: "warning" } });
      expect(item?.detail).toContain("Recorded closed on or after the obligation date");
    });

    it("leaves a closed award with no closure date out of upcoming obligations", async () => {
      expect((await closedAward(null, "2026-08-13T00:00:00Z")).item).toBeUndefined();
    });

    it("stays a past-due record when no closure date is recorded", async () => {
      const { item } = await closedAward(null);
      expect(item).toMatchObject({ isOverdue: true, badge: { label: "Obligation date passed", tone: "warning" } });
      expect(item?.detail).toContain("No closure date is recorded");
    });
  });

  it("reports each source's own count after de-duplication", async () => {
    const { result } = await load();

    expect(result.perSource.deliverables).toEqual({ count: 2, pending: false, failed: false });
    expect(result.perSource.award_obligations?.count).toBe(2);
    expect(Object.keys(result.perSource).sort()).toEqual([...MY_WORK_SOURCE_IDS].sort());
  });

  it("uses the invoice lane's own overdue definition", async () => {
    const { result } = await load();
    const invoice = result.items.find((item) => item.sourceId === "invoice_windows");

    expect(invoice?.id).toBe("inv-open");
    expect(invoice?.isOverdue).toBe(true);
    expect(invoice?.href).toBe(`/projects/${P1}#project-invoice-inv-open`);
    // Settled invoices are not open work.
    expect(idsOf(result.items)).not.toContain("inv-paid");
  });

  it("lists a draft invoice as open work for its agency, not a late payment", async () => {
    const db = buildDb();
    const invoice = db.billing_invoice_records.find((row) => row.id === "inv-open")!;
    const read = async () => (await load({ db })).result.items.find((item) => item.id === "inv-open");

    expect(await read()).toMatchObject({ isOverdue: true, detail: "Submitted to Grant administrator · Submitted · due Aug 8, 2026" });
    invoice.status = "draft";
    expect(await read()).toMatchObject({
      block: "workspace_deadlines", dueOn: "2026-08-08", isOverdue: false,
      badge: { label: "Due date passed, still a draft", tone: "neutral" },
      detail: "For Grant administrator · due date Aug 8, 2026",
    });
    invoice.due_date = "2026-08-20";
    expect(await read()).toMatchObject({
      block: "workspace_deadlines", dueOn: "2026-08-20", isOverdue: false,
      detail: "For Grant administrator · Draft · due Aug 20, 2026",
    });
  });

  it("renders the columns it asks the database for", async () => {
    const { result, selects } = await load();
    const blocks = groupMyWorkItemsByBlock(result.items);

    // The fake projects ONLY selected columns, so a column dropped from a
    // descriptor's select surfaces here as a placeholder rather than as
    // `undefined` in production.
    expect(blocks.deadlines[0].projectName).toBe("Corridor Rehabilitation");
    expect(blocks.deadlines[0].title).toBe("Existing conditions memo");
    expect(blocks.deadlines[0].href).toBe(`/projects/${P1}#project-deliverables`);
    expect(result.items.find((item) => item.id === "d-unassigned")).toBeUndefined();
    expect(selects.project_deliverables).toContain("owner_label");
    expect(selects.active_project_milestones).toContain("funding_award_id");
  });
});

describe("my work — a read that failed is not an empty queue", () => {
  it("discloses one source's failure without emptying the others", async () => {
    const { result } = await load({
      failures: { project_deliverables: "permission denied for table project_deliverables" },
    });

    expect(result.perSource.deliverables).toEqual({ count: 0, pending: false, failed: true });
    expect(result.reads.describe()).toContain("project deliverables");
    // The other sources are untouched.
    expect(idsOf(result.items)).toContain("m-mine");
    expect(idsOf(result.items)).toContain("i-mine");
  });

  it("calls a missing column a pending migration, not an outage", async () => {
    const { result } = await load({
      failures: {
        project_deliverables:
          "column project_deliverables.assignee_user_id does not exist",
      },
    });

    expect(result.perSource.deliverables).toEqual({ count: 0, pending: true, failed: false });
    // A pending migration has its own, truer sentence; it is not collected as
    // a generic read failure.
    expect(result.reads.describe()).toBeNull();
  });

  it("treats a thrown read as a failed read", async () => {
    const client = {
      from() {
        throw new Error("socket hang up");
      },
    };
    const result = await loadMyWork(client, {
      workspaceId: WS_A,
      userId: ME,
      roster: ROSTER,
      now: NOW,
      calendar: NO_ZONE,
    });

    expect(result.items).toEqual([]);
    expect(result.reads.any).toBe(true);
    expect(Object.values(result.perSource).every((outcome) => outcome.failed)).toBe(true);
  });
});

describe("my work — the per-source cap", () => {
  it("clamps the requested cap and applies it to every source", async () => {
    const { result, limits } = await load({ limitPerSource: 5 });

    expect(result.limitPerSource).toBe(5);
    expect(limits.project_deliverables).toBe(5);
    // The stage-gate source reads DEEPER on purpose: it needs the decision
    // history to find the latest decision per gate.
    expect(limits.stage_gate_decisions).toBeGreaterThan(5);
  });

  it("falls back to the default and never exceeds the maximum", async () => {
    expect((await load({ limitPerSource: 0 })).result.limitPerSource).toBe(
      MY_WORK_DEFAULT_LIMIT_PER_SOURCE
    );
    expect((await load({ limitPerSource: 10_000 })).result.limitPerSource).toBe(
      MY_WORK_MAX_LIMIT_PER_SOURCE
    );
  });
});

describe("my work — finished work takes no place on the list", () => {
  const milestone = (id: string, extra: Record<string, unknown> = {}) => ({
    ...buildDb().project_milestones[0], id, title: id, target_date: "2026-08-12", ...extra,
  });

  it("lists the open milestones behind obligations already met, and says when there may be more", async () => {
    const db = buildDb();
    db.funding_awards.find((row) => row.id === AWARD_MIRRORED)!.obligated_on = "2026-08-01";
    const ended = Array.from({ length: 25 }, (_, index) =>
      milestone(`ended-${index}`, { target_date: "2026-08-01", milestone_type: "obligation", funding_award_id: AWARD_MIRRORED }));
    const open = (count: number) => Array.from({ length: count }, (_, index) => milestone(`open-${index}`));
    const listed = async (count: number, failures?: Record<string, string>) => {
      const { result } = await load({ db: { ...db, project_milestones: [...ended, ...open(count)] }, failures });
      return { result, ids: result.items.filter((item) => item.sourceId === "milestones").map((item) => item.id).sort() };
    };

    const few = await listed(3);
    expect(few.ids).toEqual(["open-0", "open-1", "open-2"]);
    expect(cappedSourceLabels(few.result)).toEqual([]);

    const many = await listed(30);
    expect(many.ids).toHaveLength(20);
    expect(many.ids.every((id) => id.startsWith("open-"))).toBe(true);
    expect(cappedSourceLabels(many.result)).toEqual(["milestones"]);
    expect(describeMyWorkOrdering(20, cappedSourceLabels(many.result))).toBe(
      "Showing up to the 20 soonest items from each source, overdue first, then by date. There may be more milestones."
    );
  });

  it("keeps reading after a server cap shorter than the first request", async () => {
    const db = buildDb();
    const { client } = createFakeSupabase({ ...db, project_milestones: [milestone("one"), milestone("two")] }, {},
      (result, { table }) => table === "active_project_milestones" && Array.isArray(result.data)
        ? { ...result, data: result.data.slice(0, 1) } : result);
    const result = await loadMyWork(client, { workspaceId: WS_A, userId: ME, roster: ROSTER, now: NOW, calendar: NO_ZONE });
    expect(result.items.filter((row) => row.sourceId === "milestones").map(row => row.id).sort()).toEqual(["one", "two"]);
  });

  it("counts only in-window Guam closings before the calendar export cap", async () => {
    const db = buildDb();
    const call = db.funding_opportunities.find(row => row.id === "f-decided")!;
    const closings = [
      ["first", "2026-08-11T14:00:00.000Z"],
      ["last", "2026-08-12T13:59:59.000Z"],
      ["outside", "2026-08-12T14:00:00.000Z"],
      ["plain", "2026-08-12T23:59:59.000Z"],
      ["tomorrow", "2026-08-13T23:59:59.000Z"],
    ];
    db.funding_opportunities = closings.map(([id, closes_at]) => ({ ...call, id, closes_at }));
    const { client } = createFakeSupabase(db);
    const read = async (bounds: { dueOnOrBefore?: string; dueBefore?: string }) => {
      const result = await loadMyWork(client, {
        calendar: { timeZone: "Pacific/Guam", source: "workspace_setting" }, now: NOW,
        workspaceId: WS_A, userId: ME, roster: ROSTER, limitPerSource: 3, datedOnly: true,
        dueOnOrAfter: "2026-08-12", ...bounds,
      });
      return result.items.filter(item => item.sourceId === "grant_application_due").map(item => item.id).sort();
    };
    expect(await read({ dueOnOrBefore: "2026-08-12" })).toEqual(["first", "last", "plain"]);
    expect(await read({ dueBefore: "2026-08-13" })).toEqual(["first", "last", "plain"]);
  });

  it("lists a pursued call behind calls that already have an award", async () => {
    const db = buildDb();
    const call = db.funding_opportunities.find((row) => row.id === "f-decided")!;
    const won = Array.from({ length: 21 }, (_, index) => ({ ...call, id: `won-${index}`, closes_at: "2026-08-12T00:00:00Z" }));
    const { result } = await load({
      db: {
        ...db,
        funding_opportunities: [...won, call],
        funding_awards: [...db.funding_awards, ...won.map((row) => ({ ...db.funding_awards[1], id: `award-${row.id}`, funding_opportunity_id: row.id, obligation_due_at: null }))],
      },
    });
    expect(result.items.filter((item) => item.sourceId === "grant_application_due").map((item) => item.id)).toEqual(["f-decided"]);
  });
});

describe("my work — the cross-module review queue", () => {
  it("puts everything waiting on a person in one block, oldest comment first", async () => {
    const { result } = await load();
    const blocks = groupMyWorkItemsByBlock(result.items);

    expect(idsOf(blocks.needs_review)).toEqual([
      // Comments oldest-first: whoever has waited longest for an answer is at
      // the top. Reverse this and the resident from three weeks ago is last.
      "c-pending-oldest", // 2026-07-20
      "c-flagged", // 2026-08-02
      "c-pending-unlinked", // 2026-08-04
      // Then the other two lanes, newest-first within each.
      "r-failed-recent",
      "r-failed-no-cause",
      "n-draft-report",
    ]);
    // The block is undated by construction — a submission date is not a due date.
    expect(blocks.needs_review.every((item) => item.dueOn === null)).toBe(true);
    expect(blocks.needs_review.every((item) => item.isOverdue === false)).toBe(true);
  });

  it("reads the same for everyone, whichever scope is selected", async () => {
    // These tables have no assignee, so a scope toggle must not move them. If
    // it did, "Assigned to me" would hide a moderation backlog nobody owns.
    const assigned = groupMyWorkItemsByBlock((await load({ scope: "assigned" })).result.items);
    const unassigned = groupMyWorkItemsByBlock((await load({ scope: "unassigned" })).result.items);
    const all = groupMyWorkItemsByBlock((await load({ scope: "all_projects" })).result.items);

    expect(idsOf(unassigned.needs_review)).toEqual(idsOf(assigned.needs_review));
    expect(idsOf(all.needs_review)).toEqual(idsOf(assigned.needs_review));
    // And nothing here claims an owner.
    expect(assigned.needs_review.every((item) => item.assigneeUserId === undefined)).toBe(true);
  });

  it("reads none of the editor's reviews for someone who may only read", async () => {
    const { result, selects } = await load({ scope: "all_projects", readOnly: true });
    expect(groupMyWorkItemsByBlock(result.items).needs_review).toEqual([]);
    expect(selects.engagement_items).toBeUndefined();
    // Everything that is a fact rather than a task is still listed.
    const rest = (items: typeof result.items) => items.filter((item) => item.block !== "needs_review").map((item) => item.id);
    expect(rest(result.items)).toEqual(rest((await load({ scope: "all_projects" })).result.items));
  });

  it("decides for every review source whether a viewer can clear it", () => {
    const reviews = Object.values(MY_WORK_SOURCES_BY_ID).filter((source) => source.block === "needs_review").map((source) => source.id);
    // These views list only what the caller was named to decide.
    expect(reviews.filter((id) => !EDITOR_REVIEW_SOURCES.has(id)).sort())
      .toEqual(["contract_pending_reviews", "contract_work_reviews", "decision_package_reviews"]);
    expect([...EDITOR_REVIEW_SOURCES].every((id) => reviews.includes(id))).toBe(true);
  });

  it("queues only the comments that still need a human, and links straight to each one", async () => {
    const { result } = await load();
    const comments = result.items.filter((item) => item.sourceId === "engagement_moderation");

    // pending + flagged, from the shared list. Approved and rejected are done.
    expect(idsOf(comments)).toEqual(["c-pending-oldest", "c-flagged", "c-pending-unlinked"]);
    expect(comments.map((item) => item.badge.label)).toEqual([
      "Awaiting review",
      "Flagged",
      "Awaiting review",
    ]);
    // The href opens the Responses tab AND scrolls to the row, via that tab's
    // own `engagement-item-` anchor prefix.
    expect(comments[0].href).toBe(`/engagement/${CAMPAIGN_A}#engagement-item-c-pending-oldest`);
    expect(comments[2].href).toBe(
      `/engagement/${CAMPAIGN_UNLINKED}#engagement-item-c-pending-unlinked`
    );
    // A titleless comment is recognised by its own first words, not by a
    // manufactured title.
    expect(comments[0].title).toContain("The crossing at 4th and Main");
    expect(comments[0].title.endsWith("…")).toBe(true);
    // The campaign's project comes through two embed hops; an unlinked
    // campaign's comment is a workspace record and says so by carrying null.
    expect(comments[0].projectId).toBe(P1);
    expect(comments[0].projectName).toBe("Corridor Rehabilitation");
    expect(comments[2].projectId).toBe(null);
    expect(comments[0].detail).toContain("Downtown circulation study");
  });

  it("never invents a cause for a failed run, and drops failures older than the window", async () => {
    const { result } = await load();
    const runs = result.items.filter((item) => item.sourceId === "failed_model_runs");

    expect(idsOf(runs)).toEqual(["r-failed-recent", "r-failed-no-cause"]);
    expect(runs[0].detail).toContain("Worker exited before writing skims");
    // The run whose worker died without writing error_message says the cause is
    // absent. It must never read as though the run were fine, and must never
    // name a cause the row does not carry.
    expect(runs[1].detail).toContain("No cause recorded");
    expect(runs[1].badge).toEqual({ label: "Run failed", tone: "danger" });
    expect(runs[0].href).toBe(`/models/${MODEL_A}`);
    // r-failed-stale failed in June — outside the window, so it is history.
    // Without this the block could never be emptied.
    expect(idsOf(runs)).not.toContain("r-failed-stale");
    expect(FAILED_RUN_QUEUE_WINDOW_DAYS).toBeGreaterThan(0);
  });

  it("lists an unreviewed narrative draft with its grounding ratio, and skips the drafts it cannot link", async () => {
    const { result } = await load();
    const drafts = result.items.filter((item) => item.sourceId === "narrative_drafts");

    expect(idsOf(drafts)).toEqual(["n-draft-report"]);
    expect(drafts[0].href).toBe(`/reports/${REPORT_A}#report-narrative-draft-panel`);
    // How much of the draft is grounded is the fact that decides how hard it
    // needs reading, so it rides on the queue row itself.
    expect(drafts[0].detail).toContain("7 of 11 sentences grounded");
    expect(drafts[0].title).toBe("Draft narrative: Existing conditions");
    // Accepted and dismissed drafts are settled.
    expect(idsOf(drafts)).not.toContain("n-accepted");
    expect(idsOf(drafts)).not.toContain("n-dismissed");
    // The RTP CHAPTER draft is genuinely awaiting a human and is still absent:
    // this row cannot name a page a planner can open. An inbox item that goes
    // nowhere costs the same attention and returns nothing.
    expect(idsOf(drafts)).not.toContain("n-draft-chapter");
    expect(RTP_CHAPTER_A).toBeTruthy();
  });

  it("discloses one review lane's failure without emptying the other two", async () => {
    const { result } = await load({
      failures: { engagement_items: "permission denied for table engagement_items" },
    });
    const blocks = groupMyWorkItemsByBlock(result.items);

    expect(result.perSource.engagement_moderation).toEqual({
      count: 0,
      pending: false,
      failed: true,
    });
    expect(result.reads.describe()).toContain("engagement comments");
    // The failed lane must not take the block down with it.
    expect(idsOf(blocks.needs_review)).toEqual([
      "r-failed-recent",
      "r-failed-no-cause",
      "n-draft-report",
    ]);
  });
});


describe("my work gate history paging", () => {
  function gate(id: string, fields: Record<string, unknown> = {}) {
    return {
      id, workspace_id: WS_A, project_id: P1, gate_id: "environmental_clearance",
      decision: "HOLD", rationale: "Recorded hold", decided_at: "2026-08-01T00:00:00Z",
      ...fields,
    };
  }

  function history(passCount = 200) {
    return {
      ...buildDb(),
      stage_gate_decisions: [
        ...Array.from({ length: passCount }, (_, index) => gate(`pass-${String(index).padStart(5, "0")}`, {
          project_id: P2, gate_id: "programming", decision: "PASS", decided_at: "2026-08-10T00:00:00Z",
        })),
        gate("old-current-hold"),
      ],
    };
  }

  async function read(
    db = history(),
    intercept?: Parameters<typeof createFakeSupabase>[2],
    limitPerSource = 20
  ) {
    const fake = createFakeSupabase(db, {}, intercept);
    const result = await loadMyWork(fake.client, {
      workspaceId: WS_A, userId: ME, roster: ROSTER, now: NOW,
      calendar: NO_ZONE, limitPerSource,
    });
    return { ...fake, result, holds: result.items.filter((item) => item.sourceId === "stage_gate_holds") };
  }

  it("finds an old hold after 200 newer passes on another project using scoped exact pages", async () => {
    const db = history();
    db.stage_gate_decisions.push(gate("foreign-hold", { workspace_id: WS_B, project_id: P_B }));
    db.stage_gate_decisions.push(gate("orphan-hold", { project_id: null }));
    const { result, holds, queries, countSelects, selects } = await read(db);
    expect(idsOf(holds)).toEqual(["old-current-hold"]);
    expect(result.perSource.stage_gate_holds).toEqual({ count: 1, pending: false, failed: false });
    expect(result.rowsRead.stage_gate_holds).toBe(201);
    expect(holds[0]).toMatchObject({ dueOn: null, isOverdue: false, projectId: P1 });
    expect(holds[0]).not.toHaveProperty("assigneeUserId");
    expect(selects.stage_gate_decisions).toBe(
      "id, workspace_id, project_id, template_id, gate_id, decision, rationale, decided_at, projects!stage_gate_decisions_project_id_fkey!inner(id, name)"
    );
    // The report freshness read counts too: it ends on the server's total, not on an empty page.
    expect(countSelects).toEqual({
      reports: "exact", stage_gate_decisions: "exact", active_project_milestones: "exact",
      funding_awards: "exact", funding_opportunities: "exact", model_runs: "exact",
    });
    const pages = queries.filter((query) => query.table === "stage_gate_decisions");
    expect(pages).toHaveLength(2);
    expect(pages.map((page) => page.ops.filter((op) => op.verb === "range"))).toEqual([
      [{ verb: "range", args: [0, 199] }], [{ verb: "range", args: [200, 399] }],
    ]);
    for (const page of pages) {
      expect(page.ops).toContainEqual({ verb: "eq", args: ["workspace_id", WS_A] });
      expect(page.ops.filter((op) => op.verb === "order")).toEqual([
        { verb: "order", args: ["decided_at", { ascending: false }] },
        { verb: "order", args: ["id", { ascending: false }] },
      ]);
      expect(page.ops).toContainEqual({ verb: "limit", args: [200, undefined] });
      expect(page.ops.some((op) => op.verb === "eq" && op.args[0] === "decision")).toBe(false);
    }
    // Report freshness and grant evidence have their own paged readers.
    // Of the ordinary queue descriptors, only the decision log needs a second page here.
    const ordinaryTables = new Set(MY_WORK_SOURCES.filter((source) => source.id !== "stage_gate_holds")
      .map((source) => source.table));
    const ordinary = queries.filter((query) => ordinaryTables.has(query.table));
    expect(ordinary.some((query) => query.table === "project_deliverables")).toBe(true);
    expect(ordinary.some((query) => query.ops.some((op) => op.verb === "range" && op.args[0] !== 0))).toBe(false);
    expect(queries.some((query) => query.table === "reports" &&
      query.ops.some((op) => op.verb === "range" && op.args[0] === 0 && op.args[1] === 99))).toBe(true);
  });

  it("names the recorded review and links each hold to project decisions without inventing a missing name", async () => {
    const db = history(0);
    const gateId = "G02_AGREEMENTS_PROCUREMENT_CIVIL_RIGHTS";
    db.stage_gate_decisions.push(
      gate("known", { template_id: "ca_stage_gates_v0_1", gate_id: gateId }),
      gate("other-template", { project_id: P2, template_id: "not_registered", gate_id: gateId }),
    );
    const { holds } = await read(db);
    expect(holds).toHaveLength(3);
    expect(holds.find((item) => item.id === "known")?.detail).toContain("Agreements, Procurement, and Civil Rights Setup");
    for (const item of holds) {
      expect(item.href).toBe(`/projects/${item.projectId}#project-governance`);
      expect(item.detail).toContain("Recorded hold");
      expect(item.detail).not.toMatch(/G02_|not_registered|environmental_clearance/);
      if (item.id !== "known") expect(item.detail).toContain("Review name unavailable");
    }
  });

  it("reads beyond the server row cap and keeps a newer pass ahead of an old hold", async () => {
    const db = history(1200);
    db.stage_gate_decisions.push(gate("cleared-hold", { gate_id: "programming", decided_at: "2026-07-01T00:00:00Z" }));
    db.stage_gate_decisions.push(gate("clearing-pass", {
      gate_id: "programming", decision: "PASS", decided_at: "2026-08-09T00:00:00Z",
    }));
    const { result, holds, queries } = await read(db);
    expect(idsOf(holds)).toEqual(["old-current-hold"]);
    expect(result.rowsRead.stage_gate_holds).toBe(1203);
    expect(queries.filter((query) => query.table === "stage_gate_decisions")).toHaveLength(7);
    expect(result.perSource.stage_gate_holds?.failed).toBe(false);
  });

  it("keeps a superseded old hold absent after scanning complete history", async () => {
    const db = history();
    db.stage_gate_decisions.push(gate("latest-pass", { decision: "PASS", decided_at: "2026-08-11T00:00:00Z" }));
    const { result, holds } = await read(db);
    expect(holds).toEqual([]);
    expect(result.rowsRead.stage_gate_holds).toBe(202);
    expect(result.perSource.stage_gate_holds).toEqual({ count: 0, pending: false, failed: false });
  });

  it("uses the descending id to decide equal-time history before filtering holds", async () => {
    const db = history(0);
    db.stage_gate_decisions = [
      gate("a-old-hold"), gate("z-new-pass", { decision: "PASS" }),
      gate("b-other-hold", { gate_id: "programming" }),
    ];
    const { result, holds } = await read(db);
    expect(idsOf(holds)).toEqual(["b-other-hold"]);
    expect(result.perSource.stage_gate_holds?.failed).toBe(false);
  });

  it("keeps current holds separate by both project and gate", async () => {
    const db = history(0);
    db.stage_gate_decisions = [
      gate("project-one-hold"),
      gate("project-two-pass", { project_id: P2, decision: "PASS", decided_at: "2026-08-10T00:00:00Z" }),
      gate("project-one-other-pass", { gate_id: "programming", decision: "PASS", decided_at: "2026-08-10T00:00:00Z" }),
    ];
    const { holds } = await read(db);
    expect(idsOf(holds)).toEqual(["project-one-hold"]);
  });

  it("retains database submillisecond ordering before the id tie breaker", async () => {
    const db = history(0);
    db.stage_gate_decisions = [
      gate("a-micro-pass", { decision: "PASS", decided_at: "2026-08-01T00:00:00.000002Z" }),
      gate("z-micro-hold", { decided_at: "2026-08-01T00:00:00.000001Z" }),
    ];
    const { result, holds } = await read(db);
    expect(holds).toEqual([]);
    expect(result.perSource.stage_gate_holds?.failed).toBe(false);
  });

  it("stops at enough distinct current holds while preserving the normal item cap", async () => {
    const db = history(400);
    db.stage_gate_decisions.push(
      gate("current-a", { gate_id: "gate-a", decided_at: "2026-08-12T00:00:00Z" }),
      gate("current-b", { gate_id: "gate-b", decided_at: "2026-08-11T00:00:00Z" }),
      gate("current-c", { gate_id: "gate-c", decided_at: "2026-08-10T12:00:00Z" }),
    );
    const { holds, queries } = await read(db, undefined, 2);
    expect(idsOf(holds)).toEqual(["current-a", "current-b"]);
    expect(queries.filter((query) => query.table === "stage_gate_decisions")).toHaveLength(1);
    const repeated = history(400);
    repeated.stage_gate_decisions.push(...Array.from({ length: 40 }, (_, index) => gate(`same-gate-${index}`, {
      decided_at: "2026-08-12T00:00:00Z",
    })));
    const deeper = await read(repeated, undefined, 2);
    expect(deeper.holds).toHaveLength(1);
    expect(deeper.queries.filter((query) => query.table === "stage_gate_decisions")).toHaveLength(3);
  });

  it("recognizes a counted empty history without changing other source reads", async () => {
    const db = history(0);
    db.stage_gate_decisions = [];
    const { result, holds, queries } = await read(db);
    expect(holds).toEqual([]);
    expect(result.perSource.stage_gate_holds).toEqual({ count: 0, pending: false, failed: false });
    expect(result.rowsRead.stage_gate_holds).toBe(0);
    expect(idsOf(result.items)).toContain("m-mine");
    expect(queries.filter((query) => query.table === "stage_gate_decisions")).toHaveLength(1);
  });

  it.each([
    ["unknown count", (response: GateResponse) => ({ ...response, count: null })],
    ["missing count", (response: GateResponse) => ({ ...response, count: undefined })],
    ["negative count", (response: GateResponse) => ({ ...response, count: -1 })],
    ["fractional count", (response: GateResponse) => ({ ...response, count: 1.5 })],
    ["unsafe count", (response: GateResponse) => ({ ...response, count: Number.MAX_SAFE_INTEGER + 1 })],
    ["non-array data", (response: GateResponse) => ({ ...response, data: null })],
    ["truncated page", (response: GateResponse) => ({ ...response, data: (response.data as GateRows).slice(0, 1) })],
    ["empty page with positive count", (response: GateResponse) => ({ ...response, data: [] })],
    ["excess rows", (response: GateResponse) => ({ ...response, count: 0 })],
    ["duplicate rows", (response: GateResponse) => {
      const rows = [...response.data as GateRows];
      rows[rows.length - 1] = { ...rows[rows.length - 1], id: rows[0].id, decided_at: "2026-08-09T00:00:00Z" };
      return { ...response, data: rows };
    }],
    ["reversed order", (response: GateResponse) => ({ ...response, data: [...response.data as GateRows].reverse() })],
  ] as const)("rejects an unreliable gate page: %s", async (_name, corrupt) => {
    const { result, holds } = await read(history(), (response, query) =>
      query.table === "stage_gate_decisions" ? corrupt(response) : response);
    expect(holds).toEqual([]);
    expect(result.perSource.stage_gate_holds).toEqual({ count: 0, pending: false, failed: true });
    expect(result.reads.describe()).toContain("stage-gate decisions");
    expect(idsOf(result.items)).toContain("m-mine");
  });

  type GateResponse = Parameters<NonNullable<Parameters<typeof createFakeSupabase>[2]>>[0];
  type GateRows = Array<Record<string, unknown>>;

  it.each([
    ["missing id", { id: undefined }], ["blank id", { id: " " }],
    ["missing project id", { project_id: undefined }], ["missing gate id", { gate_id: undefined }],
    ["outside workspace", { workspace_id: WS_B }], ["missing workspace", { workspace_id: undefined }],
    ["missing embed", { projects: null }], ["mismatched embed", { projects: { id: P_B } }],
    ["invalid decision date", { decided_at: "unknown" }], ["invalid decision", { decision: "UNKNOWN" }],
  ] as const)("rejects ineligible gate history rows: %s", async (_name, fields) => {
    const { result, holds } = await read(history(0), (response, query) =>
      query.table === "stage_gate_decisions"
        ? { ...response, data: (response.data as GateRows).map((row) => ({ ...row, ...fields })) }
        : response);
    expect(holds).toEqual([]);
    expect(result.perSource.stage_gate_holds).toEqual({ count: 0, pending: false, failed: true });
    expect(result.reads.describe()).toContain("stage-gate decisions");
  });

  it.each([null, [], "unreadable"])("rejects malformed gate row values: %j", async (value) => {
    const { result } = await read(history(0), (response, query) =>
      query.table === "stage_gate_decisions" ? { ...response, data: [value] } : response);
    expect(result.perSource.stage_gate_holds).toEqual({ count: 0, pending: false, failed: true });
    expect(result.reads.describe()).toContain("stage-gate decisions");
  });

  it.each(["unknown", "changed", "overlap", "truncated", "throw", "error", "pending"])(
    "discloses a later gate page failure and discards accumulated holds: %s", async (failure) => {
      const db = history();
      // One current hold is already known on page one, but twenty have not
      // been found. A failure on page two must not turn this partial scan clear.
      db.stage_gate_decisions.push(gate("known-hold", {
        gate_id: "programming", decided_at: "2026-08-12T00:00:00Z",
      }));
      let firstRow: Record<string, unknown> | undefined;
      const { result, holds } = await read(db, (response, query) => {
        if (query.table !== "stage_gate_decisions") return response;
        const rows = response.data as GateRows;
        if (query.range?.from === 0) { firstRow = rows[0]; return response; }
        if (failure === "unknown") return { ...response, count: null };
        if (failure === "changed") return { ...response, count: (response.count ?? 0) + 1 };
        if (failure === "overlap") return { ...response, data: [firstRow, ...rows.slice(1)] };
        if (failure === "truncated") return { ...response, data: [] };
        if (failure === "throw") throw new Error("gate page connection lost");
        return { data: null, error: { message: failure === "pending"
          ? "column stage_gate_decisions.workspace_id does not exist" : "gate page permission denied" } };
      });
      expect(holds).toEqual([]);
      expect(result.rowsRead.stage_gate_holds).toBe(0);
      expect(result.perSource.stage_gate_holds).toEqual({ count: 0, pending: failure === "pending", failed: failure !== "pending" });
      if (failure !== "pending") expect(result.reads.describe()).toContain("stage-gate decisions");
      expect(idsOf(result.items)).toContain("m-mine");
    }
  );

  it("the shared fake counts scoped history before range and the server cap", async () => {
    const db = history(1200);
    db.stage_gate_decisions.push(gate("foreign-count-decoy", { workspace_id: WS_B, project_id: P_B }));
    db.stage_gate_decisions.push(gate("orphan-count-decoy", { project_id: null }));
    const fake = createFakeSupabase(db);
    const source = MY_WORK_SOURCES.find((candidate) => candidate.id === "stage_gate_holds")!;
    const response = await fake.client.from(source.table).select(source.select, { count: "exact" })
      .eq("workspace_id", WS_A).order("decided_at", { ascending: false }).order("id", { ascending: false })
      .range(1200, 1399).limit(200);
    expect(response.count).toBe(1201);
    expect((response.data as GateRows).map((row) => row.id)).toEqual(["old-current-hold"]);
    const ordinary = await fake.client.from(source.table).select(source.select).eq("workspace_id", WS_A).limit(1);
    expect(ordinary).not.toHaveProperty("count");
  });
});
