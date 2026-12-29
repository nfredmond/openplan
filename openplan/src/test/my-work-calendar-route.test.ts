// My Work reads report-packet freshness through a server-only module.
vi.mock("server-only", () => ({}));
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { buildDb, createFakeSupabase, ME, NOW, P1, WS_A, WS_B, type Db } from "./helpers/fake-my-work-tables";
import { readCalendarFile, readCalendarText } from "./helpers/read-calendar-file";

const state = vi.hoisted(() => ({ createClient: vi.fn(), membership: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: state.createClient }));
vi.mock("@/lib/workspaces/current", () => ({ loadCurrentWorkspaceMembership: state.membership }));
vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));
import { GET } from "@/app/api/my-work/calendar/route";

/**
 * THE CALENDAR FILE HOLDS THIS WORKSPACE'S COMING DATES, ALL OF THEM OR NONE.
 *
 * The route runs the real queue and workspace-date reads over the shared fake
 * tables, which hold a second workspace's rows assigned to the same person.
 * NOW is 5 a.m. on August 11, 2026 in Los Angeles.
 */

const LA = "America/Los_Angeles";

function seeded(): Db {
  const db = buildDb();
  db.workspaces = [
    { id: WS_A, time_zone: LA, home_country_code: "US" },
    { id: WS_B, time_zone: LA, home_country_code: "US" },
  ];
  db.funding_opportunities.push({
    id: "f-evening",
    workspace_id: WS_A,
    project_id: P1,
    title: "Evening call, phase 2; north",
    opportunity_status: "open",
    decision_state: "pursue",
    // 8 p.m. Pacific on October 14.
    closes_at: "2026-10-15T03:00:00+00:00",
    decision_due_at: null,
    agency_name: null,
  });
  db.rtp_cycles = [
    {
      id: "cycle-a",
      workspace_id: WS_A,
      title: "2027 regional plan",
      status: "draft",
      adoption_target_date: "2027-03-01",
      // 11:30 p.m. Pacific on November 1, the night daylight time ends.
      public_review_close_at: "2026-11-02T07:30:00+00:00",
    },
    { id: "cycle-b", workspace_id: WS_B, title: "Decoy plan", status: "draft", adoption_target_date: "2027-03-02", public_review_close_at: null },
  ];
  db.engagement_campaigns.push({
    id: "campaign-dated",
    workspace_id: WS_A,
    title: "Transit survey",
    status: "active",
    project_id: null,
    // 11:59 p.m. Pacific on September 19.
    participation_ends_at: "2026-09-20T06:59:00+00:00",
  });
  return db;
}

function serve(db: Db, options: { workspaceId?: string; anonymous?: boolean; failures?: Record<string, string> } = {}) {
  const { client } = createFakeSupabase(db, options.failures);
  state.createClient.mockResolvedValue({
    ...client,
    auth: { getUser: vi.fn(async () => ({ data: { user: options.anonymous ? null : { id: ME } } })) },
  });
  state.membership.mockResolvedValue({
    membership: { workspace_id: options.workspaceId ?? WS_A, role: "member" },
    workspace: { id: options.workspaceId ?? WS_A, name: "Agency" },
  });
}

/** What the reader sees as the event's name, without the kind before it or the project after it. */
const recordTitle = (name: string) => name.replace(/^[^:]*: /, "").replace(/ \([^()]*\)$/, "");

const request = (query = "") => new NextRequest(`https://plan.example.org/api/my-work/calendar${query}`);

async function eventsOf(response: Response) {
  expect(response.status).toBe(200);
  expect(response.headers.get("Content-Type")).toBe("text/calendar; charset=utf-8");
  expect(response.headers.get("Content-Disposition")).toBe('attachment; filename="openplan-deadlines.ics"');
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  return readCalendarFile(await response.text()).events.map((event) => ({
    name: readCalendarText(event.SUMMARY),
    title: recordTitle(readCalendarText(event.SUMMARY)),
    description: readCalendarText(event.DESCRIPTION),
    day: event["DTSTART;VALUE=DATE"],
    url: event.URL,
    uid: event.UID,
  }));
}

async function refusal(response: Response, status: number) {
  expect(response.status).toBe(status);
  expect(response.headers.get("Content-Type")).toContain("application/json");
  return ((await response.json()) as { error: string }).error;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("GET /api/my-work/calendar", () => {
  it("answers 401 when signed out and reads nothing", async () => {
    serve(seeded(), { anonymous: true });
    expect(await refusal(await GET(request()), 401)).toBe("Unauthorized");
    expect(state.membership).not.toHaveBeenCalled();
  });

  it("holds my dated work and the workspace's dates, each on its Pacific day", async () => {
    serve(seeded());
    const events = await eventsOf(await GET(request()));
    const byTitle = (title: string) => events.filter((event) => event.title === title).map((event) => event.day);

    expect(byTitle("Environmental scoping complete")).toEqual(["20260815"]);
    expect(byTitle("Draft alternatives")).toEqual(["20260901"]);
    expect(byTitle("Evening call, phase 2; north")).toEqual(["20261014"]);
    expect(byTitle("Transit survey")).toEqual(["20260919"]);
    // Two dates on one cycle, told apart by name.
    expect(events.filter((event) => event.title === "2027 regional plan").map((event) => [event.name, event.day])).toEqual([
      ["Public review closes: 2027 regional plan", "20261101"],
      ["Adoption target: 2027 regional plan", "20270301"],
    ]);
    expect(events.map((event) => event.name)).toContain("Deliverable: Draft alternatives (Corridor Rehabilitation)");
    // The workspace has its own calendar, so nothing is said about which one was used.
    expect(events.filter((event) => event.description.includes("UTC"))).toEqual([]);

    expect(events.every((event) => event.url.startsWith("https://plan.example.org/"))).toBe(true);
    expect(events.find((event) => event.title === "Transit survey")?.url).toBe(
      "https://plan.example.org/engagement/campaign-dated"
    );
    expect(new Set(events.map((event) => event.uid)).size).toBe(events.length);
    // Soonest first.
    expect(events.map((event) => event.day)).toEqual(events.map((event) => event.day).sort());
  });

  it("leaves out work that is already overdue and every row of another workspace", async () => {
    serve(seeded());
    const titles = (await eventsOf(await GET(request("?scope=all_projects")))).map((event) => event.title);
    expect(titles).not.toContain("Existing conditions memo");
    expect(titles.filter((title) => title.includes("Decoy"))).toEqual([]);
    // All projects adds a teammate's upcoming work that the default view leaves out.
    expect(titles).toContain("Public meeting materials");
    serve(seeded());
    expect((await eventsOf(await GET(request()))).map((event) => event.title)).not.toContain("Public meeting materials");
  });

  it("follows the caller's workspace: the other workspace's file has its dates and none of this one's", async () => {
    serve(seeded(), { workspaceId: WS_B });
    const events = await eventsOf(await GET(request()));
    expect(events.map((event) => [event.title, event.day])).toEqual([["Decoy plan", "20270302"]]);
  });

  it("keeps an award that must be spent by today, and leaves out yesterday's and one past the year", async () => {
    const db = seeded();
    // A typed spend-by day is stored as midnight UTC: the evening before in Los Angeles.
    const award = (id: string, day: string) => ({
      id,
      workspace_id: WS_A,
      project_id: P1,
      title: `Spend by ${day}`,
      obligation_due_at: null,
      expenditure_deadline_at: `${day}T00:00:00+00:00`,
      spending_status: "active",
      risk_flag: null,
    });
    db.funding_awards = [
      award("a-yesterday", "2026-08-10"),
      award("a-today", "2026-08-11"),
      award("a-last", "2027-08-11"),
      award("a-after", "2027-08-12"),
    ];
    serve(db);
    const events = await eventsOf(await GET(request()));
    expect(events.filter((event) => event.title.startsWith("Spend by")).map((event) => [event.title, event.day])).toEqual([
      ["Spend by 2026-08-11", "20260811"],
      ["Spend by 2027-08-11", "20270811"],
    ]);
  });

  it("does not ask for another try when the installation lacks a record", async () => {
    serve(seeded(), { failures: { funding_opportunities: 'relation "funding_opportunities" does not exist' } });
    const error = await refusal(await GET(request()), 503);
    expect(error).toMatch(/^This installation does not yet include .*grant opportunities/);
    expect(error).toContain("No calendar file was made");
    expect(error).not.toContain("Try again");
  });

  it("makes no file when a source could not be read", async () => {
    serve(seeded(), { failures: { funding_opportunities: "connection reset" } });
    const error = await refusal(await GET(request()), 503);
    expect(error).toContain("Could not read");
    expect(error).toContain("grant opportunities");
    expect(error).toContain("No calendar file was made");
  });

  it("makes no file when a source returned its full cap, and names the smaller view", async () => {
    const db = seeded();
    // With the seeded "Draft alternatives", exactly 100 of my deliverables are due ahead.
    for (let index = 0; index < 99; index += 1) {
      db.project_deliverables.push({
        id: `d-many-${index}`,
        project_id: P1,
        title: `Report ${index}`,
        summary: null,
        status: "not_started",
        due_date: "2026-09-02",
        owner_label: null,
        assignee_user_id: ME,
      });
    }
    serve(db);
    const mine = await refusal(await GET(request()), 409);
    expect(mine).toBe("The next 12 months hold 100 or more deliverables. No calendar file was made, because it would be missing dates.");
    serve(db);
    expect(await refusal(await GET(request("?scope=all_projects")), 409)).toBe(`${mine} Try the Assigned to me view.`);

    // One fewer (99 rows) is a complete read, and the file is made.
    db.project_deliverables.pop();
    serve(db);
    expect((await eventsOf(await GET(request()))).filter((event) => event.title.startsWith("Report "))).toHaveLength(98);
  });

  it("does not name the smaller view when a full source is the same in every view", async () => {
    const db = seeded();
    for (let index = 0; index < 100; index += 1) {
      db.billing_invoice_records.push({
        id: `i-many-${index}`,
        workspace_id: WS_A,
        project_id: P1,
        invoice_number: `N-${index}`,
        status: "submitted",
        due_date: "2026-09-02",
        submitted_to: null,
      });
    }
    serve(db);
    const invoices = await refusal(await GET(request("?scope=all_projects")), 409);
    expect(invoices).toContain("invoices");
    expect(invoices).not.toContain("Assigned to me");

    const periods = seeded();
    for (let index = 0; index < 100; index += 1) {
      periods.engagement_campaigns.push({
        id: `campaign-many-${index}`,
        workspace_id: WS_A,
        title: `Survey ${index}`,
        status: "active",
        project_id: null,
        participation_ends_at: "2026-09-20T06:59:00+00:00",
      });
    }
    serve(periods);
    const comments = await refusal(await GET(request("?scope=all_projects")), 409);
    expect(comments).toContain("comment periods");
    expect(comments).not.toContain("Assigned to me");
  });

  it("says on each event that the days are UTC when the workspace has no time zone", async () => {
    const db = seeded();
    db.workspaces = [{ id: WS_A, time_zone: null, home_country_code: null }];
    serve(db);
    const survey = (await eventsOf(await GET(request()))).find((event) => event.title === "Transit survey");
    expect(survey?.day).toBe("20260920");
    expect(survey?.description).toBe(
      "Sep 20, 2026 (UTC, no workspace time zone set)\nhttps://plan.example.org/engagement/campaign-dated"
    );
  });

  it.each([
    [LA, "2026-08-12T07:00:00.000Z"],
    ["Asia/Tokyo", "2026-08-11T15:00:00.000Z"],
    [null, "2026-08-12T12:00:00.000Z"],
  ])("keeps a date in the file until its day ends (%s)", async (zone, ends) => {
    const db = seeded();
    db.workspaces = [{ id: WS_A, time_zone: zone, home_country_code: null }];
    db.project_deliverables.push({ id: "d-edge", project_id: P1, title: "Edge memo", summary: null, status: "not_started", due_date: "2026-08-11", owner_label: null, assignee_user_id: ME });
    db.rtp_cycles.push({ id: "cycle-edge", workspace_id: WS_A, title: "Edge plan", status: "draft", adoption_target_date: "2026-08-11", public_review_close_at: null });
    serve(db);
    const edges = async () => (await eventsOf(await GET(request()))).map((event) => event.title).filter((title) => title.startsWith("Edge")).sort();
    vi.setSystemTime(new Date(Date.parse(ends) - 1));
    expect(await edges()).toEqual(["Edge memo", "Edge plan"]);
    vi.setSystemTime(new Date(ends));
    expect(await edges()).toEqual([]);
  });

  it("makes no file when the workspace's time zone could not be read", async () => {
    const db = seeded();
    db.workspaces = [];
    serve(db);
    expect(await refusal(await GET(request()), 503)).toContain("time zone");
  });

  it("refuses the unassigned view, which needs the team roster", async () => {
    serve(seeded());
    await refusal(await GET(request("?scope=unassigned")), 400);
  });

  it("says so when nothing is due", async () => {
    const db = seeded();
    for (const table of Object.keys(db)) if (table !== "workspaces") db[table] = [];
    serve(db);
    expect(await refusal(await GET(request()), 404)).toBe("Nothing is due in the next 12 months.");
  });
});
