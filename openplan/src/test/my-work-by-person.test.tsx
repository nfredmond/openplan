// My Work reads report-packet freshness through a server-only module.
vi.mock("server-only", () => ({}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));
import type React from "react";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { MyWorkByPerson } from "@/components/my-work/my-work-by-person";
import { loadTeamWork, MY_WORK_DEFAULT_LIMIT_PER_SOURCE } from "@/lib/my-work/query";
import { MY_WORK_SOURCES } from "@/lib/my-work/sources";
import { groupTeamWorkByPerson, normalizeTeamWorkInterval, type TeamWorkBucket, type TeamWorkLine } from "@/lib/my-work/types";
import { loadProjectAssigneeRoster, type ProjectAssigneeRoster } from "@/lib/projects/assignee-roster";
import { ReadFailureLog } from "@/lib/ui/read-failures";
import { WORKSPACE_ROSTER_LIMIT } from "@/lib/workspaces/roster";
import {
  AWARD_PLAIN,
  buildDb,
  createFakeSupabase,
  FAKE_POSTGREST_MAX_ROWS,
  idsOf,
  loadSeededMyWork,
  ME,
  NOW,
  P1,
  P_B,
  ROSTER,
  TEAMMATE,
  WS_A,
  WS_B,
  type Db,
} from "./helpers/fake-my-work-tables";
import { calendarIn } from "./helpers/workspace-calendar";

/**
 * The by-person count, read over the same fake that models PostgREST's joins
 * and its 1,000-row response cap.
 *
 * Each assertion was seen to fail without the line it protects: reading once
 * with a limit instead of paging (25 became 20, and 1,205 became 1,000),
 * dropping the workspace filter, counting a failed source as zero, counting a
 * record with no assignee column as unassigned, and merging departed people
 * into the unassigned line. Likewise the December 28 review fixes: keeping
 * the "has a date" filter on deliverables, milestones and submittals, sending
 * a contract task with no linked account to the unassigned line, keeping an
 * award obligation when milestones are unread, and trusting the database's
 * day bound for a spend-by date west of Greenwich.
 */

const THROUGH = "2026-08-25"; // 14 days from NOW (2026-08-11)

function milestone(index: number, overrides: Record<string, unknown> = {}) {
  return {
    id: `m-team-${String(index).padStart(4, "0")}`,
    project_id: P1,
    title: `Team milestone ${index}`,
    status: "in_progress",
    target_date: "2026-08-20",
    owner_label: null,
    assignee_user_id: TEAMMATE,
    milestone_type: "schedule",
    phase_code: "design",
    funding_award_id: null,
    ...overrides,
  };
}

function dbWith(milestones: Array<Record<string, unknown>>): Db {
  const db = buildDb();
  return { ...db, project_milestones: [...db.project_milestones, ...milestones] };
}

async function load(
  db: Db = buildDb(),
  failures: Record<string, string> = {},
  intercept?: Parameters<typeof createFakeSupabase>[2],
  timeZone = "UTC"
) {
  const fake = createFakeSupabase(db, failures, intercept);
  const work = await loadTeamWork(fake.client, { workspaceId: WS_A, calendar: calendarIn(timeZone), dueOnOrBefore: THROUGH, now: NOW });
  const lines = groupTeamWorkByPerson(work.items, ROSTER.ok ? ROSTER.members : []);
  const line = (key: string) => lines.find((candidate) => candidate.key === key) as TeamWorkLine;
  return { work, lines, line, queries: fake.queries };
}

const ids = (line: TeamWorkLine, bucket: TeamWorkBucket) => line.items[bucket].map((item) => item.id).sort();

describe("team work by person, the complete read", () => {
  it("finds all 25 milestones of one assignee, past the list's cap of 20", async () => {
    expect(MY_WORK_DEFAULT_LIMIT_PER_SOURCE).toBeLessThan(25);
    const { line, work } = await load(dbWith(Array.from({ length: 25 }, (_, index) => milestone(index + 1))));

    expect(work.unread).toEqual([]);
    const due = line(TEAMMATE).items.due.filter((item) => item.id.startsWith("m-team-"));
    expect(due).toHaveLength(25);
    // The last one opens its own record.
    expect(due.at(-1)).toMatchObject({ id: "m-team-0025", href: `/projects/${P1}#project-milestone-m-team-0025` });
  });

  it("reads past the 1,000 rows one response can carry", async () => {
    const { line, work } = await load(dbWith(Array.from({ length: FAKE_POSTGREST_MAX_ROWS + 205 }, (_, index) => milestone(index + 1))));

    expect(work.unread).toEqual([]);
    expect(line(TEAMMATE).items.due.filter((item) => item.id.startsWith("m-team-"))).toHaveLength(FAKE_POSTGREST_MAX_ROWS + 205);
  });

  it("keeps a member, a person who left, a vacant record and a shared deadline on four lines", async () => {
    const { line, lines } = await load();

    expect(lines.map((candidate) => candidate.owner.kind)).toEqual(["member", "member", "departed", "vacant", "shared"]);
    expect(ids(line(TEAMMATE), "overdue")).toContain("d-teammate");
    expect(ids(line("departed"), "overdue")).toEqual(["d-departed"]);
    expect(ids(line("vacant"), "due")).toContain("d-unassigned");
    // A grant has no assignee column, so it is on nobody's line and is not called unassigned.
    const grant = line("shared").items.overdue.find((item) => item.sourceId === "grant_decisions");
    expect(grant).toMatchObject({ id: "f-pending" });
    expect(grant).not.toHaveProperty("assigneeUserId");
    const personal = lines.filter((candidate) => candidate.key !== "shared").flatMap((candidate) => Object.values(candidate.items).flat());
    expect(personal.some((item) => item.assigneeUserId === undefined)).toBe(false);
  });

  it("puts an undated issue under no date, and leaves out work due after the last day", async () => {
    const { work, line } = await load();

    expect(line(ME).items.undated.map((item) => item.sourceId)).toContain("issues");
    // d-mine-upcoming is due 2026-09-01, a week past the last day.
    expect(work.items.map((item) => item.id)).not.toContain("d-mine-upcoming");
    expect(work.items.every((item) => !item.dueOn || item.dueOn.slice(0, 10) <= THROUGH)).toBe(true);
  });

  it("counts an assigned deliverable, milestone and submittal that have no date, which the list leaves out", async () => {
    const seeded = buildDb();
    const db: Db = {
      ...seeded,
      project_deliverables: [
        ...seeded.project_deliverables,
        { id: "d-undated", project_id: P1, title: "Undated memo", summary: null, status: "in_progress", due_date: null, owner_label: null, assignee_user_id: TEAMMATE },
      ],
      project_milestones: [...seeded.project_milestones, milestone(1, { id: "m-undated", target_date: null })],
      project_submittals: [
        ...seeded.project_submittals,
        { id: "s-undated", project_id: P1, title: "Undated packet", status: "internal_review", due_date: null, agency_label: null, submittal_type: "authorization_packet", assignee_user_id: TEAMMATE },
      ],
    };
    const { line, work } = await load(db);

    expect(work.unread).toEqual([]);
    const undated = line(TEAMMATE).items.undated.filter((item) => /-undated$/.test(item.id));
    expect(undated.map((item) => item.id).sort()).toEqual(["d-undated", "m-undated", "s-undated"]);
    for (const item of undated) expect(item).toMatchObject({ dueOn: null, isOverdue: false, block: "undated" });
    // Neither due nor overdue is claimed for a record with no date.
    expect(undated.map((item) => `${item.badge.label} (${item.badge.tone}): ${item.detail}`).sort()).toEqual([
      "Deliverable (neutral): In progress · no due date",
      "Milestone (neutral): Design phase checkpoint · no target date",
      "Submittal (neutral): Authorization packet · no due date",
    ]);
    // The dated rows beside them are still bounded by the last day.
    expect(work.items.map((item) => item.id)).not.toContain("d-mine-upcoming");

    // My Work's own list is unchanged: it still reads dated records only.
    const { result } = await loadSeededMyWork({ scope: "all_projects", db });
    expect(idsOf(result.items).filter((id) => /-undated$/.test(id))).toEqual([]);
  });

  it("keeps a contract task held by staff with no account off the unassigned line", async () => {
    const task = (id: string, assignee: string | null) => ({
      id, engagement_id: "e-1", workspace_id: WS_A, assignee_user_id: assignee, project_id: P1, title: `Task ${id}`, deadline: "2026-08-20",
    });
    const { line, lines } = await load({
      ...buildDb(),
      contract_active_tasks_my_work: [task("ct-linked", TEAMMATE), task("ct-unlinked-1", null), task("ct-unlinked-2", null)],
    });

    expect(lines.map((candidate) => candidate.owner.kind)).toEqual(["member", "member", "departed", "unlinked_staff", "vacant", "shared"]);
    expect(ids(line("unlinked_staff"), "due")).toEqual(["ct-unlinked-1", "ct-unlinked-2"]);
    expect(ids(line(TEAMMATE), "due")).toContain("ct-linked");
    const vacant = Object.values(line("vacant").items).flat();
    expect(vacant.some((item) => item.sourceId === "contract_tasks")).toBe(false);
    // A record of another kind with nobody on it is still vacant.
    expect(ids(line("vacant"), "due")).toContain("d-unassigned");
  });

  it("leaves out a spend-by date the day after the last day, in a zone west of Greenwich", async () => {
    const award = (id: string, spendBy: string) => ({
      id, workspace_id: WS_A, project_id: P1, title: `Award ${id}`, obligation_due_at: null, expenditure_deadline_at: spendBy, spending_status: "active", risk_flag: "none",
    });
    const seeded = buildDb();
    const { line } = await load(
      {
        ...seeded,
        funding_awards: [
          ...seeded.funding_awards,
          // Typed as a day, stored as midnight UTC: August 25 and August 26.
          award("a-spend-last-day", "2026-08-25T00:00:00Z"),
          award("a-spend-day-after", "2026-08-26T00:00:00Z"),
          // A recorded instant: 10 p.m. Pacific on August 25, the last day.
          award("a-spend-late-evening", "2026-08-26T05:00:00Z"),
        ],
      },
      {},
      undefined,
      "America/Los_Angeles"
    );

    const spendBy = line("shared").items.due.filter((item) => item.sourceId === "award_expenditures");
    expect(spendBy.map((item) => item.id).sort()).toEqual(["a-spend-last-day", "a-spend-late-evening"]);
    expect(spendBy.find((item) => item.id === "a-spend-last-day")?.dueOn).toBe("2026-08-25");
  });

  it("counts nothing from another workspace, and asks every source for this one", async () => {
    const { work, queries } = await load(dbWith([milestone(1, { project_id: P_B })]));

    expect(work.items.map((item) => item.id)).not.toContain("m-team-0001");
    expect(work.items.some((item) => /decoy/.test(item.id) || item.projectId === P_B)).toBe(false);
    const sources = MY_WORK_SOURCES.filter((source) => ["deadlines", "undated", "workspace_deadlines"].includes(source.block));
    expect(queries.length).toBeGreaterThanOrEqual(sources.length);
    for (const query of queries) {
      const column = sources.find((source) => source.table === query.table)?.workspaceFilterColumn;
      expect(query.ops.some((op) => op.verb === "eq" && op.args[0] === column && op.args[1] === WS_A), query.table).toBe(true);
      expect(JSON.stringify(query.ops)).not.toContain(WS_B);
      // A stable total order before every range.
      const verbs = query.ops.map((op) => op.verb);
      expect(verbs.indexOf("order")).toBeLessThan(verbs.indexOf("range"));
      expect(query.ops.find((op) => op.verb === "order")?.args[0]).toBe("id");
    }
  });

  it("never reads holds or review queues, which are nobody's assignment", async () => {
    const { queries } = await load();
    const tables = new Set(queries.map((query) => query.table));
    for (const table of ["stage_gate_decisions", "engagement_items", "model_runs", "document_narrative_drafts"]) {
      expect(tables.has(table), table).toBe(false);
    }
  });

  it("names a source that failed and counts none of it", async () => {
    const { work } = await load(dbWith([milestone(1)]), { active_project_milestones: "permission denied" });

    expect(work.unread).toEqual(["project milestones"]);
    expect(work.items.some((item) => item.sourceId === "milestones")).toBe(false);
    expect(work.reads.messages()).toEqual(["project milestones: permission denied"]);
    // The other sources still arrive.
    expect(work.items.some((item) => item.sourceId === "deliverables")).toBe(true);
  });

  it("leaves award obligations out when milestones are unread, so no count can be too high", async () => {
    const obligations = (work: Awaited<ReturnType<typeof load>>["work"]) =>
      work.items.filter((item) => item.sourceId === "award_obligations").map((item) => item.id);

    // Read whole, the award with no milestone of its own is a shared deadline.
    expect(obligations((await load()).work).sort()).toEqual([AWARD_PLAIN, "a-spent"].sort());
    // A milestone might already count it. Unread, that cannot be told.
    const { work } = await load(buildDb(), { active_project_milestones: "permission denied" });
    // The award whose closure needs review is never counted on a milestone, so it stays.
    expect(obligations(work)).toEqual(["a-spent"]);
    expect(work.items.some((item) => item.sourceId === "grant_decisions")).toBe(true);
  });

  it("drops the pages already read when a later page fails", async () => {
    const many = dbWith(Array.from({ length: 600 }, (_, index) => milestone(index + 1)));
    const { work } = await load(many, {}, (result, query) =>
      query.table === "active_project_milestones" && (query.range?.from ?? 0) > 0
        ? { data: null, error: { message: "connection reset" } }
        : result
    );

    expect(work.unread).toEqual(["project milestones"]);
    expect(work.items.some((item) => item.sourceId === "milestones")).toBe(false);
  });

  it("offers only the listed intervals", () => {
    expect(normalizeTeamWorkInterval("30")).toBe(30);
    expect(normalizeTeamWorkInterval(["7", "90"])).toBe(7);
    for (const value of [undefined, "", "15", "-7", "9999", "7; drop"]) expect(normalizeTeamWorkInterval(value)).toBe(14);
  });
});

describe("team work by person, on the page", () => {
  async function renderPage(
    options: { db?: Db; failures?: Record<string, string>; selected?: { who: string; bucket: string }; rosterOk?: boolean; roster?: ProjectAssigneeRoster } = {}
  ) {
    const { work } = await load(options.db, options.failures);
    return render(
      <MyWorkByPerson
        items={work.items}
        unread={work.unread}
        unreadDetail={work.reads.messages()}
        roster={options.roster ?? (options.rosterOk === false ? { ok: false } : ROSTER)}
        viewerId={ME}
        days={14}
        throughDay={THROUGH}
        timeZone="UTC"
        selected={options.selected ?? null}
      />
    );
  }

  const row = (name: RegExp | string) => screen.getByRole("row", { name });

  it("links each count to the records behind it, and lists all of them", async () => {
    const db = dbWith(Array.from({ length: 25 }, (_, index) => milestone(index + 1)));
    const view = await renderPage({ db });

    expect(screen.getByRole("heading", { level: 1, name: "Work by person" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Due through Aug 25, 2026" })).toBeInTheDocument();
    const due = within(row(/^colleague@example\.gov/)).getByRole("link", { name: /^25 due, colleague@example\.gov$/ });
    expect(due).toHaveAttribute("href", `/my-work/by-person?days=14&who=${TEAMMATE}&show=due#records`);
    expect(within(row(/^planner@example\.gov \(you\)/)).getAllByRole("cell")).toHaveLength(4);
    view.unmount();

    await renderPage({ db, selected: { who: TEAMMATE, bucket: "due" } });
    const records = screen.getByRole("heading", { level: 2, name: "colleague@example.gov: due (25)" }).closest("article")!;
    const titles = within(records).getAllByRole("link", { name: /^Team milestone \d+$/ });
    expect(titles).toHaveLength(25);
    expect(titles.at(-1)).toHaveAttribute("href", `/projects/${P1}#project-milestone-m-team-0025`);
  });

  it("keeps a draft request past its due date out of due and overdue, and shows that count only when there is one", async () => {
    const seeded = buildDb();
    const request = (id: string, status: string, due_date: string) => ({ ...seeded.billing_invoice_records[0], id, invoice_number: id, status, due_date });
    const db: Db = { ...seeded, billing_invoice_records: [request("i-past", "draft", "2026-08-01"), request("i-ahead", "draft", "2026-08-20"), request("i-late", "submitted", "2026-08-01")] };
    const { line } = await load(db);
    const requests = (bucket: TeamWorkBucket) => ids(line("shared"), bucket).filter((id) => id.startsWith("i-"));
    expect([requests("overdue"), requests("date_passed"), requests("due"), requests("undated")]).toEqual([["i-late"], ["i-past"], ["i-ahead"], []]);

    const view = await renderPage({ db, selected: { who: "shared", bucket: "date_passed" } });
    expect(within(row(/^Shared deadlines/)).getByRole("link", { name: "1 due date passed, still a draft, Shared deadlines" })).toHaveTextContent(/^1$/);
    const records = screen.getByRole("heading", { level: 2, name: "Shared deadlines: due date passed, still a draft (1)" }).closest("article")!;
    expect(within(records).getByRole("link", { name: "Invoice i-past" })).toBeInTheDocument();
    view.unmount();

    await renderPage({ db: { ...db, billing_invoice_records: [request("i-ahead", "draft", "2026-08-20")] } });
    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual(["Assigned to", "Overdue", "Due", "No date"]);
  });

  it("gives the grant deadline to no person", async () => {
    await renderPage({ selected: { who: "shared", bucket: "overdue" } });

    expect(within(row(/^Shared deadlines/)).getByRole("link", { name: /overdue, Shared deadlines$/ })).toBeInTheDocument();
    const records = screen.getByRole("heading", { level: 2, name: /^Shared deadlines: overdue/ }).closest("article")!;
    expect(within(records).getByRole("link", { name: "Active transportation program call" })).toBeInTheDocument();
    expect(within(records).queryByText(/example\.gov|Unassigned/)).toBeNull();
    expect(row(/^No longer on the team/)).toBeInTheDocument();
    expect(row(/^Unassigned/)).toBeInTheDocument();
  });

  it("says which source is missing and marks every count as a floor", async () => {
    await renderPage({ failures: { active_project_milestones: "permission denied" } });

    expect(screen.getByRole("status")).toHaveTextContent(
      "Could not read project milestones. Every count below leaves them out and may be short. Reload to try again."
    );
    expect(screen.getByRole("status")).toHaveTextContent("project milestones: permission denied");
    const cells = screen.getAllByRole("cell").filter((cell) => /\d/.test(cell.textContent ?? ""));
    expect(cells.length).toBeGreaterThan(0);
    const shown = (cell: HTMLElement) => (cell.querySelector("a, [aria-hidden='true']") ?? cell).textContent;
    for (const cell of cells) expect(shown(cell)).toMatch(/^\d+\+$/);
    // An unknown zero is read aloud as words, from text and not from a label a plain span cannot carry.
    const zeros = cells.filter((cell) => shown(cell) === "0+");
    expect(zeros.length).toBeGreaterThan(0);
    for (const zero of zeros) {
      expect(zero.querySelector("[aria-label]")).toBeNull();
      expect(within(zero).getByText("0 or more")).toHaveClass("sr-only");
    }
  });

  it("names contract staff with no account on a line of their own", async () => {
    const seeded = buildDb();
    await renderPage({
      db: {
        ...seeded,
        contract_active_tasks_my_work: [
          { id: "ct-unlinked", engagement_id: "e-1", workspace_id: WS_A, assignee_user_id: null, project_id: P1, title: "Traffic counts", deadline: "2026-08-20" },
        ],
      },
      selected: { who: "unlinked_staff", bucket: "due" },
    });

    expect(within(row(/^Contract staff without an account/)).getByRole("link", { name: "1 due, Contract staff without an account" })).toBeInTheDocument();
    const records = screen.getByRole("heading", { level: 2, name: "Contract staff without an account: due (1)" }).closest("article")!;
    expect(within(records).getByRole("link", { name: "Traffic counts" })).toBeInTheDocument();
    expect(within(records).queryByText("Unassigned")).toBeNull();
  });

  it("shows no table when the team list reached its limit, so nobody current is called gone", async () => {
    // 201 members. The roster read stops at its limit, and the colleague joined last.
    const memberIds = [ME, ...Array.from({ length: WORKSPACE_ROSTER_LIMIT - 1 }, (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`), TEAMMATE];
    expect(memberIds).toHaveLength(WORKSPACE_ROSTER_LIMIT + 1);
    const rosterQuery = {
      eq: () => rosterQuery,
      order: () => rosterQuery,
      maybeSingle: async () => ({ data: { user_id: ME }, error: null }),
      limit: async (count: number) => ({ data: memberIds.slice(0, count).map((user_id) => ({ user_id, role: "member" })), error: null }),
    };
    const service = {
      from: () => ({ select: () => rosterQuery }),
      auth: { admin: { getUserById: async (id: string) => ({ data: { user: { email: `${id}@example.gov` } } }) } },
    };
    const roster = await loadProjectAssigneeRoster(service, ME, WS_A, new ReadFailureLog());
    expect(roster.ok && roster.members.some((member) => member.userId === TEAMMATE)).toBe(false);

    await renderPage({ roster });

    expect(screen.getByText("This team is too large to count by person")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText("No longer on the team")).toBeNull();
  });

  it("still counts a team one short of the limit", async () => {
    const members = Array.from({ length: WORKSPACE_ROSTER_LIMIT - 1 }, (_, index) => ({
      userId: index === 0 ? TEAMMATE : `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      email: `person-${String(index).padStart(3, "0")}@example.gov`,
      role: "member",
    }));
    await renderPage({ roster: { ok: true, members } });

    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getAllByRole("row")).toHaveLength(1 + members.length + 3);
  });

  it("shows no counts when the team list could not be read", async () => {
    await renderPage({ rosterOk: false });

    expect(screen.getByText("The team list could not be read")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("ignores a count link that names no line or column, and says nothing of hours or capacity", async () => {
    const { container } = await renderPage({ selected: { who: "someone-else", bucket: "overdue; drop" } });

    expect(container.querySelector("#records")).toBeNull();
    expect(container.textContent).not.toMatch(/capacity|hours|workload|available|busy/i);
    // Reviews and holds are listed in My Work and not counted here, and the page says so.
    expect(screen.getByText("Only work you can open is counted. Reviews and holds are not.")).toBeInTheDocument();
    // A plain label wraps between words. Only a long address breaks inside one.
    expect(screen.getByText("No longer on the team")).toHaveClass("[overflow-wrap:anywhere]");
    expect(container.querySelector(".break-all")).toBeNull();
    expect(screen.getByRole("link", { name: "By person" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "14 days" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "30 days" })).toHaveAttribute("href", "/my-work/by-person?days=30");
  });
});
