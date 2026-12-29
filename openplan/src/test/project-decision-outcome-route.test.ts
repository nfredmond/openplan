import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * A PROPOSED DECISION GETS ONE OUTCOME, RECORDED BY A PERSON.
 *
 * The fake applies the filters it is given to a stored row, because the point
 * of the write is its last filter: an update matched on "proposed" is what
 * stops a second person's save from replacing the first.
 */

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const RECORD_ID = "aaaa1111-3333-4333-8333-333333333333";
const WORKSPACE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

type Row = Record<string, unknown>;

let role = "member";
let timeZone: string | null = "America/Los_Angeles";
let row: Row;
/** Runs after the route has read the decision and before it writes. */
let betweenReadAndWrite: () => void = () => {};

function chain(source: () => Row, values?: Row) {
  const filters: Array<[string, unknown]> = [];
  const answer = async () => {
    const target = source();
    if (!filters.every(([column, value]) => target[column] === value)) return { data: null, error: null };
    if (values) Object.assign(target, values);
    const data = { ...target };
    if (!values && target === row) betweenReadAndWrite();
    return { data, error: null };
  };
  const self = {
    eq: (column: string, value: unknown) => {
      filters.push([column, value]);
      return self;
    },
    select: (columns: string) => {
      if (values?.decided_at) expect(columns).toBe("id, title, rationale, status, impact_summary, decided_at, created_at");
      return self;
    },
    single: answer,
    maybeSingle: answer,
  };
  return self;
}

const fromMock = vi.fn((table: string) => {
  const member = { workspace_id: WORKSPACE_ID, user_id: "22222222-2222-4222-8222-222222222222", role };
  const fixed: Record<string, Row> = {
    projects: { id: PROJECT_ID, workspace_id: WORKSPACE_ID, name: "Corridor Study" },
    workspace_members: member,
    workspaces: { id: WORKSPACE_ID, time_zone: timeZone, home_country_code: null },
  };
  return {
    select: (projection: string) => {
      if (table === "project_decisions") expect(projection).toBe("id, status, impact_summary, decided_at, updated_at");
      if (table === "project_meetings") expect(projection).toBe("id, notes, meeting_at, updated_at");
      return chain(() => fixed[table] ?? row);
    },
    update: (values: Row) => chain(() => row, values),
  };
});

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "22222222-2222-4222-8222-222222222222" } } }) },
    from: fromMock,
  }),
  createServiceRoleClient: () => {
    throw new Error("Neither edit names an assignee, so neither may read the roster.");
  },
}));

vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

import { PATCH } from "@/app/api/projects/[projectId]/records/[recordId]/route";

function patch(payload: unknown, headers: Record<string, string> = {}) {
  return PATCH(
    new NextRequest(`http://localhost/api/projects/${PROJECT_ID}/records/${RECORD_ID}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(payload),
    }),
    { params: Promise.resolve({ projectId: PROJECT_ID, recordId: RECORD_ID }) }
  );
}

const APPROVED = { recordType: "decision", status: "approved", decidedOn: "2026-12-10" };
const AGENT = { "x-openplan-assistant-execution-source": "planner_agent_quick_link" };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  // 6 p.m. on December 24 in Los Angeles, already December 25 in UTC.
  vi.setSystemTime(new Date("2026-12-25T02:00:00Z"));
  role = "member";
  timeZone = "America/Los_Angeles";
  betweenReadAndWrite = () => {};
  row = {
    id: RECORD_ID, project_id: PROJECT_ID, title: "Preferred alternative", rationale: "Lowest cost", status: "proposed",
    impact_summary: null, decided_at: null, updated_at: "2026-11-01T12:00:00Z",
  };
});

afterEach(() => vi.useRealTimers());

describe("recording a proposed decision's outcome", () => {
  it("saves the outcome and the day on the workspace's calendar, and leaves the wording alone", async () => {
    const response = await patch(APPROVED);

    expect(response.status).toBe(200);
    expect((await response.json()).record).toMatchObject({ status: "approved", decided_at: "2026-12-10", rationale: "Lowest cost", impact_summary: null });
    expect(row.decided_at).toBe("2026-12-10T20:00:00.000Z");
    expect(row.impact_summary).toBe(`[OpenPlan decision v1 ${RECORD_ID} 2026-12-10 ${Date.parse(String(row.decided_at))}]\n`);
  });

  it("saves edited wording with the outcome", async () => {
    const response = await patch({ ...APPROVED, status: "rejected", rationale: "Cost doubled", impactSummary: "Study two other options" });
    expect((await response.json()).record).toMatchObject({ status: "rejected", rationale: "Cost doubled", impact_summary: "Study two other options" });
    expect(row.impact_summary).toMatch(/\nStudy two other options$/);
  });

  it("retains the proposed impact and protects another person's edit during an outcome", async () => {
    row.impact_summary = "Extend the route";
    betweenReadAndWrite = () => {
      row.impact_summary = "Add a stop";
      row.updated_at = "2026-12-20T12:00:00Z";
    };
    expect((await patch(APPROVED)).status).toBe(409);
    expect(row.impact_summary).toBe("Add a stop");
    betweenReadAndWrite = () => {};
    const response = await patch(APPROVED);
    expect((await response.json()).record).toMatchObject({ impact_summary: "Add a stop", decided_at: "2026-12-10" });
  });

  it("refuses a second outcome and keeps the first", async () => {
    await patch(APPROVED);
    const response = await patch({ ...APPROVED, status: "rejected" });

    expect(response.status).toBe(409);
    expect((await response.json()).error).toBe("This decision already has an outcome. Add a new decision to change it.");
    expect(row.status).toBe("approved");
  });

  it("refuses an outcome that lost the race to another one", async () => {
    betweenReadAndWrite = () => {
      row.status = "rejected";
    };

    const response = await patch(APPROVED);

    expect(response.status).toBe(409);
    expect(row.status).toBe("rejected");
  });

  it("refuses a missing date, a date still to come, a day that does not exist and a move back to proposed", async () => {
    for (const payload of [
      { recordType: "decision", status: "approved" },
      { ...APPROVED, decidedOn: "2026-12-25" },
      { ...APPROVED, decidedOn: "2026-02-31" },
      { ...APPROVED, status: "proposed" },
      { ...APPROVED, rationale: "  " },
    ]) {
      expect((await patch(payload)).status, JSON.stringify(payload)).toBe(400);
    }
    expect(row).toMatchObject({ status: "proposed", decided_at: null });
  });

  it("accepts today, on the workspace's calendar or anywhere when it has none", async () => {
    expect((await patch({ ...APPROVED, decidedOn: "2026-12-24" })).status).toBe(200);

    row.status = "proposed";
    timeZone = null;
    expect((await patch({ ...APPROVED, decidedOn: "2026-12-25" })).status).toBe(200);
  });

  it("refuses an assistant request and a viewer", async () => {
    expect((await patch(APPROVED, AGENT)).status).toBe(403);
    role = "viewer";
    expect((await patch(APPROVED)).status).toBe(403);
    expect(row.status).toBe("proposed");
  });

  it("does not reach a decision on another project", async () => {
    row.project_id = "99999999-9999-4999-8999-999999999999";

    expect((await patch(APPROVED)).status).toBe(404);
    expect(row.status).toBe("proposed");
  });
});

describe("correcting meeting notes", () => {
  beforeEach(() => {
    row = {
      id: RECORD_ID, project_id: PROJECT_ID, title: "Design sync", notes: "Short", meeting_at: "2026-12-10T22:00:00+00:00",
      attendees_summary: "City staff", updated_at: "2026-12-20T00:00:00Z",
    };
  });

  it("preserves a date-only meeting through a notes edit and a clock change until a time is supplied", async () => {
    row = { id: RECORD_ID, project_id: PROJECT_ID, updated_at: "2026-12-20T10:00:00Z", notes: "Text", meeting_at: null };
    timeZone = "UTC";
    const saved = await patch({ recordType: "meeting", meetingAt: "2026-12-02" });
    expect(saved.status).toBe(200);
    expect((await saved.json()).record).toMatchObject({ meeting_at: "2026-12-02", notes: "Text" });
    timeZone = "America/Chicago";
    const edited = await patch({ recordType: "meeting", notes: "Changed" });
    expect((await edited.json()).record).toMatchObject({ meeting_at: "2026-12-02", notes: "Changed" });
    const timed = await patch({ recordType: "meeting", meetingAt: "2026-12-02T00:00:00Z" });
    expect((await timed.json()).record).toMatchObject({ meeting_at: "2026-12-02T00:00:00Z", notes: "Changed" });
    expect(row.notes).toBe("Changed");
  });

  it("treats a matching day marker pasted as notes as literal text", async () => {
    const notes = "[OpenPlan meeting v1 " + RECORD_ID + " 2026-12-10 " + Date.parse(String(row.meeting_at)) + "]\nAgenda";
    const response = await patch({ recordType: "meeting", notes });
    expect((await response.json()).record).toMatchObject({ meeting_at: "2026-12-10T22:00:00+00:00", notes });
  });

  it("does not overwrite a concurrent notes correction while saving a day", async () => {
    row.updated_at = "2026-12-20T00:00:00Z";
    betweenReadAndWrite = () => { row.notes = "Other edit"; row.updated_at = "2026-12-21T00:00:00Z"; };
    const response = await patch({ recordType: "meeting", meetingAt: "2026-12-02" });
    expect(response.ok).toBe(false);
    expect(row.notes).toBe("Other edit");
    expect(row.meeting_at).toBe("2026-12-10T22:00:00+00:00");
  });

  it("writes only what was sent, and clears what was emptied", async () => {
    expect((await patch({ recordType: "meeting", notes: "Longer notes" })).status).toBe(200);
    expect(row).toMatchObject({ title: "Design sync", notes: "Longer notes", meeting_at: "2026-12-10T22:00:00+00:00", attendees_summary: "City staff" });

    expect((await patch({ recordType: "meeting", title: "Design review", meetingAt: null, attendeesSummary: "" })).status).toBe(200);
    expect(row).toMatchObject({ title: "Design review", notes: "Longer notes", meeting_at: null, attendees_summary: null });
  });

  it("refuses an empty title, an empty request, a time with no zone, an assistant and a viewer", async () => {
    for (const payload of [
      { recordType: "meeting", title: " " },
      { recordType: "meeting" },
      { recordType: "meeting", meetingAt: "2026-12-10T14:00" },
    ]) {
      expect((await patch(payload)).status, JSON.stringify(payload)).toBe(400);
    }
    expect((await patch({ recordType: "meeting", notes: "x" }, AGENT)).status).toBe(403);
    role = "viewer";
    expect((await patch({ recordType: "meeting", notes: "x" })).status).toBe(403);
    expect(row.notes).toBe("Short");
  });
});
