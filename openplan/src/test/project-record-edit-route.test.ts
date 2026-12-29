import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * EDITING A SAVED RECORD: wording and dates through the record PATCH route.
 *
 * The route accepted a status, an assignee and a few outcome fields. A slipped
 * target date or a typo in a title had no way in. These pin what the new
 * fields write, and the four refusals that keep the write as strong as its
 * neighbours: a viewer, an assistant request, an award-managed row's title and
 * dates, and a value that is not a title or not a day.
 */

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const RECORD_ID = "aaaa1111-3333-4333-8333-333333333333";
const WORKSPACE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

let role = "member";
let timeZone: string | null = "America/Los_Angeles";
let managedOrigin: string | null = null;
let updates: Array<{ table: string; values: Record<string, unknown> }> = [];

/** Every filter returns the chain; only the terminal calls answer. */
function chain(answer: () => unknown) {
  const self: Record<string, unknown> = {};
  for (const method of ["eq", "is", "select"]) self[method] = () => self;
  self.single = async () => answer();
  self.maybeSingle = async () => answer();
  return self;
}

const fromMock = vi.fn((table: string) => {
  if (table === "projects") {
    return { select: () => chain(() => ({ data: { id: PROJECT_ID, workspace_id: WORKSPACE_ID, name: "Corridor Study" }, error: null })) };
  }
  if (table === "workspace_members") {
    return { select: () => chain(() => ({ data: { role }, error: null })) };
  }
  if (table === "workspaces") {
    return { select: () => chain(() => ({ data: { time_zone: timeZone, home_country_code: null }, error: null })) };
  }
  return {
    // The origin read the route makes before touching a milestone or submittal.
    select: () =>
      chain(() => ({
        data: { id: RECORD_ID, project_id: PROJECT_ID, funding_award_id: null, handoff_origin_revision_id: managedOrigin, milestone_type: "schedule", actual_date: null },
        error: null,
      })),
    update: (values: Record<string, unknown>) => {
      updates.push({ table, values });
      return chain(() => ({ data: { id: RECORD_ID, milestone_type: "schedule", ...values }, error: null }));
    },
  };
});

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "22222222-2222-4222-8222-222222222222" } } }) },
    from: fromMock,
  }),
  createServiceRoleClient: () => {
    throw new Error("An edit names no assignee, so it must not read the roster.");
  },
}));

vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

import { PATCH } from "@/app/api/projects/[projectId]/records/[recordId]/route";
import { calendarDayOf } from "@/lib/time/workspace-calendar";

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

/** What was written, without the timestamp every update carries. */
function written() {
  return updates.map(({ table, values }) => {
    const { updated_at: _updatedAt, ...rest } = values;
    return { table, values: rest };
  });
}

describe("PATCH a project record's wording and dates", () => {
  beforeEach(() => {
    role = "member";
    timeZone = "America/Los_Angeles";
    managedOrigin = null;
    updates = [];
  });

  it("moves a milestone's target date and writes nothing else", async () => {
    const response = await patch({ recordType: "milestone", targetDate: "2027-01-15" });

    expect(response.status).toBe(200);
    expect(written()).toEqual([{ table: "project_milestones", values: { target_date: "2027-01-15" } }]);
  });

  it("writes each lane's own fields to its own columns", async () => {
    await patch({ recordType: "milestone", title: " Final design ", summary: "", ownerLabel: "District", targetDate: null });
    await patch({ recordType: "submittal", title: "E-76 packet", dueDate: "2027-02-01", agencyLabel: "State DOT", referenceNumber: "" });
    await patch({ recordType: "deliverable", title: "Memo", summary: "Draft two", dueDate: null, ownerLabel: "" });
    await patch({ recordType: "risk", title: "Right of way", description: "", severity: "high", mitigation: "Early appraisal" });
    await patch({ recordType: "issue", title: "Survey late", description: "Crew delayed", severity: "low", ownerLabel: "Consultant" });

    expect(written()).toEqual([
      // A title is trimmed; a blank text field and a null date clear the column.
      { table: "project_milestones", values: { title: "Final design", summary: null, target_date: null, owner_label: "District" } },
      { table: "project_submittals", values: { title: "E-76 packet", due_date: "2027-02-01", agency_label: "State DOT", reference_number: null } },
      { table: "project_deliverables", values: { title: "Memo", summary: "Draft two", due_date: null, owner_label: null } },
      { table: "project_risks", values: { title: "Right of way", description: null, severity: "high", mitigation: "Early appraisal" } },
      { table: "project_issues", values: { title: "Survey late", description: "Crew delayed", severity: "low", owner_label: "Consultant" } },
    ]);
  });

  it("refuses an empty title, a day that does not exist and a date in another shape", async () => {
    for (const payload of [
      { recordType: "milestone", title: "   " },
      { recordType: "risk", title: "" },
      { recordType: "milestone", targetDate: "2027-02-31" },
      { recordType: "submittal", dueDate: "02/01/2027" },
      { recordType: "deliverable", dueDate: "2027-13-01" },
      { recordType: "issue", severity: "urgent" },
    ]) {
      const response = await patch(payload);
      expect(response.status, JSON.stringify(payload)).toBe(400);
    }
    expect(updates).toEqual([]);
  });

  it("refuses a viewer and writes nothing", async () => {
    role = "viewer";

    const response = await patch({ recordType: "milestone", title: "Renamed by a viewer" });

    expect(response.status).toBe(403);
    expect(updates).toEqual([]);
  });

  it("refuses an assistant request that names wording or dates", async () => {
    const response = await patch(
      { recordType: "deliverable", dueDate: "2027-03-01" },
      { "x-openplan-assistant-execution-source": "planner_agent_quick_link" }
    );

    expect(response.status).toBe(403);
    expect((await response.json()).error).toMatch(/requires manual entry/);
    expect(updates).toEqual([]);
  });

  it("refuses the title and dates of a record made from award terms, in words a planner can read", async () => {
    managedOrigin = "11111111-2222-4333-8444-555555555555";

    for (const payload of [
      { recordType: "milestone", targetDate: "2027-06-30" },
      { recordType: "milestone", title: "Obligation deadline, renamed" },
      { recordType: "submittal", dueDate: "2027-06-30" },
      { recordType: "submittal", referenceNumber: "X-1" },
    ]) {
      const response = await patch(payload);
      expect(response.status, JSON.stringify(payload)).toBe(409);
      expect((await response.json()).error).toBe(
        "This record comes from the award terms, so its title, dates and award cannot be edited here."
      );
    }
    expect(updates).toEqual([]);
  });

  it("still lets the owner of an award-managed milestone be corrected", async () => {
    managedOrigin = "11111111-2222-4333-8444-555555555555";

    const response = await patch({ recordType: "milestone", ownerLabel: "Finance" });

    expect(response.status).toBe(200);
    expect(written()).toEqual([{ table: "project_milestones", values: { owner_label: "Finance" } }]);
  });

  // The Edit form on a row that has gone out or finished sends these on their
  // own, with no status. The award's terms do not own either date.
  it("adds, corrects and clears a completion date and a sent date, on an award-made row too", async () => {
    managedOrigin = "99999999-9999-4999-8999-999999999999";

    expect((await patch({ recordType: "milestone", actualDate: "2026-12-18" })).status).toBe(200);
    expect((await patch({ recordType: "milestone", actualDate: null })).status).toBe(200);
    expect((await patch({ recordType: "submittal", submittedOn: "2026-12-18" })).status).toBe(200);
    expect((await patch({ recordType: "submittal", submittedAt: null })).status).toBe(200);

    expect(written()).toEqual([
      { table: "project_milestones", values: { actual_date: "2026-12-18" } },
      { table: "project_milestones", values: { actual_date: null } },
      // Noon on December 18 in Los Angeles.
      { table: "project_submittals", values: { submitted_at: "2026-12-18T20:00:00.000Z" } },
      { table: "project_submittals", values: { submitted_at: null } },
    ]);
  });

  /** 2031 was accepted as the day a milestone was completed. */
  describe("a completion or sent date the workspace has not reached", () => {
    // 6 p.m. on December 24 in Los Angeles, already December 25 in UTC.
    beforeEach(() => { vi.useFakeTimers({ now: new Date("2026-12-25T02:00:00Z"), toFake: ["Date"] }); });
    afterEach(() => { vi.useRealTimers(); });

    it("is refused in plain words and nothing is written", async () => {
      for (const [payload, message] of [
        [{ recordType: "milestone", status: "complete", actualDate: "2031-01-01" }, "The completion date cannot be in the future."],
        [{ recordType: "milestone", actualDate: "2026-12-25" }, "The completion date cannot be in the future."],
        [{ recordType: "submittal", status: "submitted", submittedOn: "2026-12-25" }, "The sent date cannot be in the future."],
        [{ recordType: "submittal", submittedAt: "2026-12-25T12:00:00-08:00" }, "The sent date cannot be in the future."],
      ] as const) {
        const response = await patch(payload);
        expect(response.status, JSON.stringify(payload)).toBe(400);
        expect(await response.json()).toEqual({ error: message });
      }
      expect(updates).toEqual([]);
    });

    it("is not today or earlier on the workspace calendar, and a target date may be ahead", async () => {
      for (const payload of [
        { recordType: "milestone", status: "complete", actualDate: "2026-12-24" },
        { recordType: "submittal", status: "submitted", submittedOn: "2026-12-24" },
        { recordType: "milestone", targetDate: "2031-01-01" },
      ]) {
        expect((await patch(payload)).status, JSON.stringify(payload)).toBe(200);
      }
    });

    it("allows a day already begun somewhere when the workspace has no zone of its own", async () => {
      timeZone = null;
      vi.setSystemTime(new Date("2026-12-24T22:00:00Z"));
      expect((await patch({ recordType: "milestone", actualDate: "2026-12-25" })).status).toBe(200);
      expect((await patch({ recordType: "milestone", actualDate: "2026-12-26" })).status).toBe(400);
    });

    it("refuses a completion day that does not exist", async () => {
      expect((await patch({ recordType: "milestone", actualDate: "2026-02-31" })).status).toBe(400);
      expect(updates).toEqual([]);
    });
  });

  it("still refuses a risk update that names nothing", async () => {
    expect((await patch({ recordType: "risk" })).status).toBe(400);
    expect(updates).toEqual([]);
  });

  /**
   * "Mark submitted" saved a status and no date. The control now sends the day
   * it was sent, and `submitted_at` is a timestamp, so the day has to become an
   * instant on the WORKSPACE's calendar: midnight UTC of December 23 is still
   * December 22 in Honolulu.
   */
  describe("the day a submittal was sent", () => {
    it.each([
      ["Pacific/Honolulu", "2026-12-23T22:00:00.000Z"],
      ["America/New_York", "2026-12-23T17:00:00.000Z"],
      // No saved zone and no home country: UTC, as everywhere else.
      [null, "2026-12-23T12:00:00.000Z"],
    ])("stores noon of that day in %s, which reads back as the same day there", async (zone, instant) => {
      timeZone = zone;

      const response = await patch({ recordType: "submittal", status: "submitted", submittedOn: "2026-12-23" });

      expect(response.status).toBe(200);
      expect(written()).toEqual([{ table: "project_submittals", values: { status: "submitted", submitted_at: instant } }]);
      expect(calendarDayOf(instant, zone ?? "UTC")).toBe("2026-12-23");
    });

    it("writes the review cycle a resubmission names", async () => {
      await patch({ recordType: "submittal", status: "submitted", submittedOn: "2026-12-23", reviewCycle: 2 });

      expect(written()[0].values).toMatchObject({ status: "submitted", review_cycle: 2 });
    });

    it("refuses a day that does not exist, a cycle below one, and a day sent beside an exact time", async () => {
      for (const payload of [
        { recordType: "submittal", submittedOn: "2026-02-30" },
        { recordType: "submittal", reviewCycle: 0 },
        { recordType: "submittal", submittedOn: "2026-12-23", submittedAt: "2026-12-23T12:00:00Z" },
      ]) {
        expect((await patch(payload)).status, JSON.stringify(payload)).toBe(400);
      }
      expect(updates).toEqual([]);
    });

    it("refuses the sent day and the review cycle from an assistant request", async () => {
      for (const payload of [
        { recordType: "submittal", status: "submitted", submittedOn: "2026-12-23" },
        { recordType: "submittal", reviewCycle: 3 },
      ]) {
        const response = await patch(payload, { "x-openplan-assistant-execution-source": "planner_agent_quick_link" });
        expect(response.status, JSON.stringify(payload)).toBe(403);
      }
      expect(updates).toEqual([]);
    });

    it("leaves an assistant's plain status move alone", async () => {
      const response = await patch(
        { recordType: "submittal", status: "internal_review" },
        { "x-openplan-assistant-execution-source": "planner_agent_quick_link" }
      );

      expect(response.status).toBe(200);
      expect(written()).toEqual([{ table: "project_submittals", values: { status: "internal_review" } }]);
    });
  });
});
