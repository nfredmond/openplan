import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// My Work reads report-packet freshness through a server-only module.
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

import { ComingUpRail } from "@/components/dashboard/coming-up-rail";
import { GrantsOpportunityRegistryCard } from "@/components/grants/grants-opportunity-registry-card";
import { comingUpFromMyWork } from "@/lib/dashboard/coming-up";
import { GRANT_DEADLINE_FIELDS } from "@/lib/grants/deadline-edit";
import { DECISION_FILTERS, formatFilterLabel, normalizeDecisionFilter, opportunityDecisionTiming } from "@/lib/grants/page-helpers";
import { isFundingDecisionDueSoon } from "@/lib/operations/funding-decision-status";
import { describeDeadlineChange } from "@/lib/notifications/deadline-change-notice";
import { loadWorkNotifications, sweepWorkDeadlines, type WorkSweepClient } from "@/lib/notifications/work";
import { FUNDING_OPPORTUNITY_DECISION_OPTIONS } from "@/lib/programs/catalog";
import { buildDb, loadSeededMyWork, ME, NOW, P1, WS_A } from "./helpers/fake-my-work-tables";
import { FakeWorkDb } from "./helpers/fake-work-notification-tables";

const ZONE = "America/Los_Angeles";
const DAY = 86_400_000;
const inDays = (days: number) => new Date(NOW.getTime() + days * DAY).toISOString();

const grant = (decision: string, status: string, dueAt: string) => ({
  id: "g-1", workspace_id: WS_A, project_id: P1, created_by: ME, title: "Safe streets", agency_name: null,
  opportunity_status: status, decision_state: decision, closes_at: inDays(-30), decision_due_at: dueAt,
  created_at: inDays(-90), updated_at: inDays(-1),
});

/** What each surface says about one grant's decision date. */
async function surfaces(row: ReturnType<typeof grant>, recorded = false) {
  const db = buildDb();
  db.funding_opportunities = [row];
  const awards = recorded ? [{ id: "award", workspace_id: WS_A, project_id: P1, funding_opportunity_id: row.id }] : [];
  db.funding_awards = awards;
  const { result } = await loadSeededMyWork({ db, scope: "all_projects", timeZone: ZONE });
  const items = result.items.filter((item) => item.sourceId === "grant_decisions");

  const sweepDb = new FakeWorkDb({ tables: { funding_opportunities: [{ ...row, funding_awards: awards }], workspaces: [{ id: WS_A, time_zone: ZONE }] } });
  await sweepWorkDeadlines(sweepDb as unknown as WorkSweepClient, {
    now: NOW,
    loadRoster: async () => ({ ok: true as const, members: [{ userId: ME, email: "me@agency.gov", role: "member" }] }),
  });

  const { container, unmount } = render(
    <GrantsOpportunityRegistryCard
      opportunity={{ ...row, awardRecorded: recorded, program: null, project: null } as never}
      activeFocusedOpportunityId={null}
      projectGrantModelingEvidence={null}
      calendar={{ timeZone: ZONE, source: "workspace_setting" }}
    />
  );
  const grants = container.textContent ?? "";
  unmount();
  const comingUp = comingUpFromMyWork(items, ZONE);
  const rail = render(
    <ComingUpRail today={NOW.toISOString().slice(0, 10)} overdue={[]} overdueTotal={0} upcoming={comingUp} windowDays={30} incompleteSentence={null} failedSentence={null} moreHref="/my-work" />
  );
  const railRows = [...rail.container.querySelectorAll(".dashboard-rail-meta")].map((row) => [...row.querySelectorAll("span")].map((part) => part.textContent));
  rail.unmount();
  return {
    myWork: items.map((item) => item.badge.label),
    details: items.map((item) => item.detail),
    dashboard: comingUp.map((item) => item.dueOn),
    railRows,
    // A pursued call also gets a reminder of its closing, which is not a decision.
    reminders: sweepDb.notifications.filter((item) => item.kind === "grant_decision_due").map((item) => String(item.body)),
    emails: sweepDb.outbox.map((item) => String(item.body)),
    grantsSoon: grants.includes("Decision due soon"),
    grantsOverdue: grants.includes("Decision overdue"),
    grants,
  };
}

describe("a grant decision date", () => {
  beforeEach(() => { vi.useFakeTimers({ now: NOW, toFake: ["Date"] }); });
  afterEach(() => { vi.useRealTimers(); });

  it.each(["monitor", "under_review"])("closes a %s decision on every list when an award is recorded", async (decision) => {
    const row = { ...grant(decision, "open", inDays(3)), closes_at: inDays(4) };
    const said = await surfaces(row, true);
    expect(said).toMatchObject({ myWork: [], dashboard: [], reminders: [], grantsSoon: false, grantsOverdue: false });
    expect(said.grants).not.toContain("Closing soon");
    expect(said.grants).toContain("Award linked");
    expect((await surfaces(row)).grantsSoon).toBe(true);
  });

  it("stops showing an unread decision or application reminder after an award is linked", async () => {
    const db = new FakeWorkDb({ tables: {
      workspaces: [{ id: WS_A, time_zone: ZONE }],
      funding_opportunities: [
        { ...grant("monitor", "open", inDays(3)), funding_awards: [{ id: "award" }] },
        { ...grant("monitor", "open", inDays(3)), id: "g-2", funding_awards: [] },
      ],
      work_notifications: ["grant_decision_due", "grant_application_due", "grant_decision_due"].map((kind, index) => ({
        id: "notice-" + index, recipient_user_id: ME, kind, workspace_id: WS_A, title: "Safe streets", body: "",
        subject_table: "funding_opportunities", subject_id: index === 2 ? "g-2" : "g-1",
        due_on: inDays(3).slice(0, 10), created_at: NOW.toISOString(), is_read: false,
      })),
    }});
    const inbox = await loadWorkNotifications(db, ME);
    expect(inbox.ok && inbox.rows.map((row) => row.id)).toEqual(["notice-2"]);
  });

  it("lists a grant under review on My Work, the dashboard, the reminders and Grants", async () => {
    // 11 p.m. Pacific on August 14 is already the 15th in UTC.
    const said = await surfaces(grant("under_review", "closed", "2026-08-15T06:00:00Z"));
    expect(said).toMatchObject({ myWork: ["Grant decision"], dashboard: ["2026-08-14"], grantsSoon: true, grantsOverdue: false });
    expect(said.reminders).toHaveLength(1);
    expect(said.reminders[0]).toContain("Grant decision, due Aug 14, 2026.");
    expect(said.grants).toContain("Decision due Aug 14, 2026, 11:00 PM PDT");
    // The application is in, so the closing it met is not named.
    expect(JSON.stringify([said.details, said.railRows, said.reminders, said.emails])).not.toMatch(/clos/i);
  });

  it("calls the same decision overdue on every one of them", async () => {
    const said = await surfaces(grant("under_review", "closed", inDays(-2)));
    expect(said).toMatchObject({ myWork: ["Decision overdue"], grantsSoon: false, grantsOverdue: true });
    expect(said.reminders[0]).toContain("is now overdue");
  });

  // "closing soon, decision due Aug 13" once left out the closing, so it read as the 13th's.
  // Both are 11 p.m. Pacific, which is the next day in UTC.
  it.each([
    ["ahead", "2026-08-17T06:00:00Z", "Call closes Aug 16, 2026"],
    ["past", "2026-08-10T06:00:00Z", "Call closed Aug 9, 2026"],
  ])("names a watched call's closing beside its decision date, with the closing %s", async (_when, closesAt, closing) => {
    const said = await surfaces({ ...grant("monitor", "open", "2026-08-14T06:00:00Z"), closes_at: closesAt });
    expect(said.details).toEqual([`Decision due Aug 13, 2026 · ${closing}`]);
    expect(said.railRows).toEqual([["Grant decision", "Corridor Rehabilitation", "In 2 days", closing]]);
    expect(said.reminders).toEqual([`Grant decision, due Aug 13, 2026. ${closing}. You recorded this opportunity; grant deadlines carry no assignee.`]);
    expect(said.emails[0]).toContain(`  - Grant decision, Aug 13, 2026: Safe streets. ${closing}\n`);
  });

  describe("whose reminder was already sent", () => {
    // 11 p.m. Pacific on August 13, stored under its UTC day.
    const watched = { ...grant("monitor", "open", "2026-08-14T06:00:00Z"), closes_at: "2026-08-17T06:00:00Z" };
    const loadRoster = async () => ({ ok: true as const, members: [{ userId: ME, email: "me@agency.gov", role: "member" }] });
    const stored = {
      id: "told", recipient_user_id: ME, workspace_id: WS_A, kind: "grant_decision_due", title: "Safe streets", due_on: "2026-08-14",
      body: "Grant decision, due Aug 14, 2026. You recorded this opportunity; grant deadlines carry no assignee.",
      subject_table: "funding_opportunities", subject_id: "g-1", created_at: NOW.toISOString(), is_read: false,
    };
    const inbox = async (row: Record<string, unknown>, errors = {}) => {
      const read = await loadWorkNotifications(
        new FakeWorkDb({ tables: { work_notifications: [stored], funding_opportunities: [row], workspaces: [{ id: WS_A, time_zone: ZONE }] }, errors }), ME);
      return read.ok ? read.rows.map((item) => [item.dueOn, item.body]) : read.message;
    };

    it("is not sent again, whichever calendar the workspace is on or if it cannot be read", async () => {
      for (const workspaces of [[{ id: WS_A, time_zone: ZONE }], [{ id: WS_A, time_zone: "Pacific/Auckland" }], []]) {
        const next = new FakeWorkDb({ tables: { funding_opportunities: [watched], workspaces } });
        next.notifications.push(stored);
        const result = await sweepWorkDeadlines(next as unknown as WorkSweepClient, { now: NOW, loadRoster });
        expect(result).toMatchObject({ notificationsCreated: 0, notificationsAlreadyPresent: 1, digestsComposed: 0, writeError: null });
        expect(next.outbox).toEqual([]);
      }
    });

    it("is shown on the workspace's day with the closing as it stands now", async () => {
      const said = (closing: string) => [["2026-08-13", `Grant decision, due Aug 13, 2026. ${closing}. You recorded this opportunity; grant deadlines carry no assignee.`]];
      expect(await inbox(watched)).toEqual(said("Call closes Aug 16, 2026"));
      expect(await inbox({ ...watched, closes_at: "2026-08-10T06:00:00Z" })).toEqual(said("Call closed Aug 9, 2026"));
      expect(await inbox(watched, { funding_opportunities: { message: "connection reset" } })).toEqual([[stored.due_on, stored.body]]);
    });

    it.each([["moved", "2026-08-20T19:00:00Z"], ["cleared", null]])("is left out once the decision date is %s", async (_what, dueAt) => {
      expect(await inbox({ ...watched, decision_due_at: dueAt })).toEqual([]);
    });
  });

  it("reads a decision on the last evening of the window west of UTC", async () => {
    // 1 a.m. Pacific on August 11, seven days before 11 p.m. on the 18th.
    const db = new FakeWorkDb({ tables: { funding_opportunities: [grant("monitor", "open", "2026-08-19T06:00:00Z")], workspaces: [{ id: WS_A, time_zone: ZONE }] } });
    const result = await sweepWorkDeadlines(db as unknown as WorkSweepClient, {
      now: new Date("2026-08-11T08:00:00Z"),
      loadRoster: async () => ({ ok: true as const, members: [{ userId: ME, email: null, role: "member" }] }),
    });
    expect(result.notificationsCreated).toBe(1);
  });

  it("says nothing of a closing that is not recorded", async () => {
    const said = await surfaces({ ...grant("monitor", "open", inDays(3)), closes_at: null as never });
    expect(said.details).toEqual(["Decision due Aug 14, 2026"]);
    expect(JSON.stringify([said.railRows, said.reminders, said.emails])).not.toMatch(/clos/i);
  });

  it("uses the same name for a call still being monitored", async () => {
    const said = await surfaces(grant("monitor", "open", inDays(3)));
    expect(said).toMatchObject({ myWork: ["Grant decision"], grantsSoon: true });
    expect(said.reminders[0]).toContain("Grant decision, due");
    // The date editor and the notice of a changed date say it too.
    expect(GRANT_DEADLINE_FIELDS.find((field) => field.name === "decisionDueAt")!.label).toBe("Grant decision deadline");
    expect(describeDeadlineChange({ field: "decision", previousAt: null, nextAt: inDays(3), actorUserId: ME }, ZONE, "you")).toMatch(/^Grant decision due /);
  });

  it.each([["pursue", "open"], ["skip", "open"], ["awarded", "closed"], ["denied", "closed"], ["under_review", "archived"], ["monitor", "closed"]])(
    "lists no decision as due once it is recorded or set aside: %s, %s",
    async (decision, status) => {
      for (const due of [inDays(3), inDays(-2)]) {
        expect(await surfaces(grant(decision, status, due))).toMatchObject({ myWork: [], dashboard: [], reminders: [], grantsSoon: false, grantsOverdue: false });
      }
    }
  );

  it("is not hidden by a long list of decisions already recorded", async () => {
    const db = buildDb();
    db.funding_opportunities = [
      ...Array.from({ length: 5 }, (_, index) => ({ ...grant("denied", "closed", inDays(-60 - index)), id: `old-${index}` })),
      grant("under_review", "closed", inDays(3)),
    ];
    const { result } = await loadSeededMyWork({ db, scope: "all_projects", limitPerSource: 5 });
    expect(result.items.filter((item) => item.sourceId === "grant_decisions").map((item) => item.id)).toEqual(["g-1"]);
  });
});

describe("the grants decision filter", () => {
  it.each([[14, true], [14.25, false], [0.1, true]])("calls a decision %s days ahead soon on the badge and in Planner Agent alike: %s", (days, soon) => {
    vi.useFakeTimers({ now: NOW });
    try {
      const row = { opportunity_status: "open", decision_state: "monitor", decision_due_at: inDays(days) } as const;
      expect(opportunityDecisionTiming(row)).toBe(soon ? "soon" : null);
      expect(isFundingDecisionDueSoon({ opportunityStatus: "open", decisionState: "monitor", decisionDueAt: row.decision_due_at }, NOW)).toBe(soon);
    } finally {
      vi.useRealTimers();
    }
  });

  it("offers every decision a grant can hold, by its own name", () => {
    expect(DECISION_FILTERS.slice(1).sort()).toEqual(FUNDING_OPPORTUNITY_DECISION_OPTIONS.map((option) => option.value).sort());
    expect(DECISION_FILTERS.map(formatFilterLabel)).toEqual(["All", "Monitor", "Pursue", "Under review", "Awarded", "Denied", "Skip"]);
    expect(normalizeDecisionFilter("under_review")).toBe("under_review");
    expect(normalizeDecisionFilter("nonsense")).toBe("all");
  });
});
