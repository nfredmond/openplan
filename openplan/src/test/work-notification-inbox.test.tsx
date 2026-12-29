import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refreshMock = vi.fn();
const pushMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: refreshMock, push: pushMock }),
}));

import { WorkNotificationInboxPanel } from "@/components/my-work/notification-inbox";
import { isMovingTo } from "@/lib/workspaces/page-workspace";
import {
  loadWorkNotifications,
  WORK_NOTIFICATION_KINDS,
  type WorkNotificationInbox,
} from "@/lib/notifications/work";

import { FakeWorkDb } from "./helpers/fake-work-notification-tables";

/**
 * THE REMINDER PANEL, rendered from what the REAL loader produced.
 *
 * The props are never hand-written: a described fixture proves the renderer
 * against an inbox the product may not be able to produce, which is the
 * recorded reason a stage-gate offer shipped with a condition no board could
 * satisfy. Every case below goes through `loadWorkNotifications` over a fake
 * table.
 *
 * MUTATION-VERIFIED (each reverted after): rendering a failed read as an empty
 * panel, dropping the "reminders are switched off" notice when no CRON_SECRET
 * is configured, and reporting a refused mark-read as success.
 */

const ALICE = "aaaaaaaa-0000-4000-8000-00000000000a";

function rows() {
  return [
    {
      id: "n-overdue",
      recipient_user_id: ALICE,
      is_read: false,
      kind: "deliverable_due",
      title: "Public review draft",
      body: "Deliverable on Corridor study — was due Aug 1, 2026 and is now overdue.",
      due_on: "2026-08-01",
      project_id: null,
      created_at: "2026-08-11T13:00:00.000Z",
    },
    {
      id: "n-grant",
      recipient_user_id: ALICE,
      is_read: false,
      kind: "grant_decision_due",
      title: "Active transportation program",
      body: "Pursue-or-skip decision — due Aug 13, 2026. You recorded this opportunity; grant deadlines carry no assignee.",
      due_on: "2026-08-13",
      project_id: null,
      created_at: "2026-08-11T13:00:00.000Z",
    },
  ];
}

async function inboxFrom(tableRows: Array<Record<string, unknown>>, error?: { message: string }) {
  const db = new FakeWorkDb({
    tables: { work_notifications: tableRows },
    errors: error ? { work_notifications: error } : {},
  });
  return loadWorkNotifications(db, ALICE);
}

async function renderPanel(
  inbox: WorkNotificationInbox,
  sweepFreshness: "healthy" | "stale" | "never" = "healthy"
) {
  render(<WorkNotificationInboxPanel inbox={inbox} sweepFreshness={sweepFreshness} />);
}

const fetchMock = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the reminder panel", () => {
  it("uses each reminder's workspace for the recorded day and identifies UTC fallbacks", async () => {
    const db = new FakeWorkDb({ tables: {
      workspaces: [{ id: "west", time_zone: "America/Chicago" }, { id: "unset", time_zone: null }, { id: "explicit", time_zone: "UTC" }],
      work_notifications: ["west", "unset", "explicit", "missing"].map(id => ({
        id, recipient_user_id: ALICE, workspace_id: id, is_read: false,
        kind: "grant_deadline_changed", due_on: null, deadline_change_id: id,
        created_at: "2026-12-25T00:27:00Z", title: id, body: "",
      })),
    } });
    await renderPanel(await loadWorkNotifications(db, ALICE));
    expect(db.reads.find(read => read.table === "workspaces")?.select).toBe("id, time_zone, home_country_code");
    expect(screen.getByText("Recorded Dec 24, 2026").closest(".module-record-head")).toHaveTextContent("west");
    // An explicit UTC zone is the workspace's own calendar, so it carries no stamp.
    expect(screen.getByText("Recorded Dec 25, 2026").closest(".module-record-head")).toHaveTextContent("explicit");
    const stamped = screen.getAllByText("Recorded Dec 25, 2026 (UTC)").map(stamp => stamp.closest(".module-record-head")?.textContent);
    expect(stamped).toHaveLength(2);
    expect(stamped.join(" ")).toMatch(/unset.*missing|missing.*unset/);
    // Each reason once, above the list and not inside a row.
    for (const reason of [/no workspace time zone is set/, /workspace calendar is unavailable/]) {
      expect(screen.getByText(reason).closest(".module-record-row")).toBeNull();
    }
  });

  it("explains a UTC fallback once however many reminders share it", async () => {
    const db = new FakeWorkDb({ tables: {
      workspaces: [{ id: "unset", time_zone: null }],
      work_notifications: ["first", "second"].map(id => ({
        id, recipient_user_id: ALICE, workspace_id: "unset", is_read: false,
        kind: "grant_deadline_changed", due_on: null, deadline_change_id: id,
        created_at: "2026-12-25T00:27:00Z", title: id, body: "",
      })),
    } });
    await renderPanel(await loadWorkNotifications(db, ALICE));
    expect(screen.getAllByText("Dates use UTC because no workspace time zone is set.")).toHaveLength(1);
    // Every row shares the one calendar, so no row needs a stamp.
    expect(screen.getAllByText("Recorded Dec 25, 2026")).toHaveLength(2);
    expect([...document.querySelectorAll(".module-record-stamp")].map(stamp => stamp.textContent)).toEqual(Array(2).fill("Recorded Dec 25, 2026"));
  });

  it("lists what the sweep flagged, with the deadline and a plain-language kind", async () => {
    await renderPanel(await inboxFrom(rows()));

    expect(screen.getByText("Public review draft")).toBeTruthy();
    expect(screen.getByText("Deliverable")).toBeTruthy();
    expect(screen.getByText("Grant decision")).toBeTruthy();
    // The shared date rendering — Aug 1, not 2026-08-01 and not 7/31 in a
    // reader's own zone.
    expect(screen.getByText("Aug 1, 2026")).toBeTruthy();
    expect(screen.getByRole("heading", { name: /Reminders \(2\)/ })).toBeTruthy();
  });

  it("has a plain-language badge for every kind the sweep can write", async () => {
    /**
     * The panel falls back to the generic word "Reminder" for a kind it does
     * not know, so a seventh kind shipping without a label degrades silently on
     * the one surface a planner glances at rather than reads. Driven off
     * `WORK_NOTIFICATION_KINDS` — the vocabulary the migration's CHECK is
     * pinned to — so adding a kind and forgetting the label fails here.
     *
     * MUTATION-VERIFIED: deleting `award_expenditure_due` from `REMINDER_KIND_LABELS`
     * fails this test with the badge reading "Reminder".
     */
    const everyKind = WORK_NOTIFICATION_KINDS.map((kind, index) => ({
      id: `n-${kind}`,
      recipient_user_id: ALICE,
      is_read: false,
      kind,
      title: `Reminder about ${kind}`,
      body: "",
      due_on: kind === "grant_deadline_changed" ? null : `2026-08-1${index}`,
      deadline_change_id: kind === "grant_deadline_changed" ? "event-badge" : null,
      project_id: null,
      created_at: "2026-08-11T13:00:00.000Z",
    }));

    await renderPanel(await inboxFrom(everyKind));

    expect(screen.queryAllByText("Reminder")).toEqual([]);
    // And the two award deadlines do not share a word: one is the date the
    // money must be committed, the other the date it goes back to the funder.
    expect(screen.getByText("Award obligation")).toBeTruthy();
    expect(screen.getByText("Award lapse")).toBeTruthy();
  });

  it("orders one run by deadline before the cap and keeps newer notices first", async () => {
    const older = { ...rows()[0], id: "older", created_at: "2026-08-10T13:00:00Z", due_on: "2026-07-30" };
    const db = new FakeWorkDb({ maxRows: 1, tables: { work_notifications: [
      older, { ...rows()[0], id: "a" }, { ...rows()[1], id: "z" }, { ...rows()[0], id: "b", due_on: "2026-08-05" },
    ] } });
    expect(await loadWorkNotifications(db, ALICE, { limit: 2 })).toMatchObject({ ok: true, truncated: true, rows: [{ id: "a" }, { id: "b" }] });
  });

  it("orders same-run notices on the days displayed, including a timed deadline already past today", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-05T02:00:00Z") });
    try {
      const common = { ...rows()[0], workspace_id: "west", due_on: "2027-01-04" };
      const db = new FakeWorkDb({ maxRows: 1, tables: {
        workspaces: [{ id: "west", time_zone: "America/Los_Angeles" }],
        work_notifications: [common, { ...common, id: "b" }, { ...common, id: "a", subject_table: "funding_opportunities", subject_id: "call",
          kind: "grant_application_due", due_on: "2027-01-05" }],
        funding_opportunities: [{ id: "call", decision_state: "pursue", opportunity_status: "open", closes_at: "2027-01-05T01:00:00Z" }],
      } });
      expect(await loadWorkNotifications(db, ALICE, { limit: 1 })).toMatchObject({ ok: true, truncated: true, rows: [{ id: "a", dueOn: "2027-01-04" }] });
      expect(await loadWorkNotifications(db, ALICE)).toMatchObject({ ok: true, rows: [{ id: "a", dueOn: "2027-01-04" }, { id: "n-overdue" }, { id: "b" }] });
    } finally {
      vi.useRealTimers();
    }
  });

  it("names each action and opens only records the caller can read in that workspace", async () => {
    const common = { ...rows()[0], workspace_id: "ws", project_id: "p" };
    const award = { ...common, id: "a", title: "Bridge", subject_table: "funding_awards", subject_id: "award",
      kind: "award_expenditure_due", body: "USD 50,000.00 of this award is authorized and not yet claimed." };
    const invoice = { ...common, id: "b", title: "Invoice 12", subject_table: "billing_invoice_records", subject_id: "bill", kind: "invoice_due" };
    const tables = {
      work_notifications: [award, invoice],
      funding_awards: [{ id: "award", title: "Bridge", workspace_id: "ws", project_id: "p", expenditure_deadline_at: "2026-08-01T00:00:00Z" }],
      billing_invoice_records: [{ id: "bill", workspace_id: "ws", status: "submitted", due_date: "2026-08-01" }],
    };
    const view = (db: FakeWorkDb) => loadWorkNotifications(db, ALICE);
    const reader = new FakeWorkDb({ tables });
    await renderPanel(await view(reader));
    expect(screen.getByRole("button", { name: "Mark read for Bridge, Award lapse" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Mark read for Invoice 12, Invoice" })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/50,000|authorized/);
    for (const [name, href] of [["award", "/projects/p?tab=funding#funding-award-award"], ["invoice", "/invoicing?workspaceId=ws&focusInvoiceId=bill#invoice-record-bill"]]) {
      fireEvent.click(screen.getByRole("button", { name: `Open ${name}` }));
      await waitFor(() => expect(pushMock).toHaveBeenCalledWith(href));
    }
    for (const db of [new FakeWorkDb({ tables, errors: { funding_awards: { message: "denied" }, billing_invoice_records: { message: "denied" } } }),
      new FakeWorkDb({ tables: { ...tables, work_notifications: [award, invoice].map(row => ({ ...row, workspace_id: "other" })) } })]) {
      const result = await view(db);
      expect(result.ok && result.rows).toHaveLength(2);
      expect(JSON.stringify(result)).not.toMatch(/50,000|authorized|focusInvoiceId|funding-award-award/);
    }
  });

  it("opens the exact changed opportunity in its workspace and labels a cleared date as recorded", async () => {
    const body = "Pursue-or-skip decision deadline recorded in OpenPlan. Previous: 2026-10-18T18:00:00.123456Z. New: not recorded (cleared). Actor unknown.";
    await renderPanel(await inboxFrom([{
      id: "event-notice", recipient_user_id: ALICE, workspace_id: "workspace-target",
      is_read: false, kind: "grant_deadline_changed", title: "A changed opportunity", body,
      subject_table: "funding_opportunities", subject_id: "opportunity-target",
      due_on: null, deadline_change_id: "event-original", created_at: "2026-10-18T20:00:00Z",
    }]));
    expect(screen.getByText("Recorded deadline change")).toBeTruthy();
    expect(screen.getByText("Recorded Oct 18, 2026")).toBeTruthy();
    expect(screen.getByText("Grant decision date removed. It was Oct 18, 2026, 6:00 PM UTC. Who made the change is not recorded.")).toBeTruthy();
    // The tab must already be on its way there, or the list is asked for as the old workspace.
    const moving: boolean[] = [];
    pushMock.mockImplementation(() => moving.push(isMovingTo("workspace-target")));
    fireEvent.click(screen.getByRole("button", { name: "Open opportunity" }));
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/grants?focusOpportunityId=opportunity-target#funding-opportunity-opportunity-target"));
    expect(fetchMock).toHaveBeenCalledWith("/api/workspaces/active", expect.objectContaining({ body: JSON.stringify({ workspaceId: "workspace-target" }) }));
    expect(moving).toEqual([true]);
    expect(fetchMock).not.toHaveBeenCalledWith("/api/work-notifications/read", expect.anything());
  });

  it("leaves a failed workspace switch visible and does not navigate", async () => {
    fetchMock.mockResolvedValue({ ok: false });
    await renderPanel({ ok: true, truncated: false, rows: [{
      id: "change", kind: "grant_deadline_changed", title: "Changed", body: "Recorded change", dueOn: null, eventId: "event-original",
      projectId: null, createdAt: null, opportunity: { id: "target", workspaceId: "other" },
    }] });
    fireEvent.click(screen.getByRole("button", { name: "Open opportunity" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("could not be opened"));
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("renders nothing at all when a HEALTHY sweep found nothing due", async () => {
    const { container } = render(
      <WorkNotificationInboxPanel inbox={await inboxFrom([])} sweepFreshness="healthy" />
    );
    // An empty panel above a page that already lists every deadline is
    // furniture, and furniture is what makes people stop reading a page. Only a
    // sweep known to be running earns this silence.
    expect(container.innerHTML).toBe("");
  });

  it("says reminders are NOT RUNNING rather than implying nothing is due", async () => {
    // The 2026-08-17 fix: this state used to be inferred from CRON_SECRET being
    // absent, so a self-hoster who set the secret for another cron saw a silent
    // panel that implied reminders worked. Now it is the sweep's own heartbeat.
    await renderPanel(await inboxFrom([]), "never");

    const text = document.body.textContent ?? "";
    expect(text).toContain("not running");
    expect(text).toContain("work list above");
    expect(text).toContain("Ask whoever runs OpenPlan");
    expect(screen.getByText(/Ask whoever runs OpenPlan/)).not.toHaveTextContent(/deployment/i);
  });

  it("warns when the sweep has gone STALE, not silent and not 'never'", async () => {
    await renderPanel(await inboxFrom([]), "stale");

    const text = document.body.textContent ?? "";
    // A stopped scheduler must not read as either healthy (silent) or
    // never-configured; it is its own honest state.
    expect(text).toContain("not run recently");
    expect(text).toContain("work list above");
    expect(text).toContain("Ask whoever runs OpenPlan");
    expect(screen.getByText(/Ask whoever runs OpenPlan/)).not.toHaveTextContent(/deployment/i);
  });

  it.each(["never", "stale"] as const)("gives a next step with existing reminders when the check is %s", async (state) => {
    await renderPanel(await inboxFrom(rows()), state);
    const warning = screen.getByTestId("scheduler-health-warning");
    expect(warning).toHaveTextContent(state === "never" ? "not running" : "not run recently");
    expect(warning).toHaveTextContent("Ask whoever runs OpenPlan to check the schedule.");
    expect(warning).toHaveTextContent("may be out of date");
    expect(warning).not.toHaveTextContent(/deployment/);
  });

  it("keeps stale scheduler health visible over old unread reminders and uses the configured window", async () => {
    render(
      <WorkNotificationInboxPanel
        inbox={await inboxFrom(rows())}
        sweepFreshness="stale"
        advanceDays={14}
      />
    );
    expect(screen.getByTestId("scheduler-health-warning").textContent).toContain("not run recently");
    expect(document.body.textContent).toContain("due within 14 days");
    expect(screen.getByText("Public review draft")).toBeTruthy();
  });

  it("says a failed read could not be read, never that the inbox is empty", async () => {
    await renderPanel(await inboxFrom([], { message: "connection reset" }));

    const text = document.body.textContent ?? "";
    expect(text).toContain("could not be read");
    expect(text).toContain("does not mean nothing is due");
    expect(text).toContain("connection reset");
  });

  it("names the migration when the deployment is behind it", async () => {
    await renderPanel(await inboxFrom([], { message: 'relation "public.work_notifications" does not exist' }));

    const text = document.body.textContent ?? "";
    expect(text).toContain("20260811000007");
    expect(text).toContain("pending migrations");
  });

  it("reaches current notices past 200 obsolete ones and stops after the first extra", async () => {
    const report = { ...rows()[0], kind: "submittal_due", subject_table: "project_submittals", subject_id: "sent" };
    const old = Array.from({ length: 200 }, (_, i) => ({ ...report, id: `z-${i}` }));
    const current = ["d", "c", "b", "a"].map(id => ({ ...rows()[0], id }));
    const db = new FakeWorkDb({ maxRows: 25, tables: {
      work_notifications: [...current.reverse(), ...old],
      active_project_submittals: [{ id: "sent", status: "accepted" }],
    } });
    const inbox = await loadWorkNotifications(db, ALICE, { limit: 2 });
    expect(inbox).toMatchObject({ ok: true, truncated: true, rows: [{ id: "d" }, { id: "c" }] });
    const pages = db.reads.filter(read => read.table === "work_notifications");
    expect(pages.map(read => read.range?.[0])).toEqual([0, 25, 50, 75, 100, 125, 150, 175, 200]);
    expect(pages[0].thenBy).toEqual([{ column: "due_on", ascending: true }, { column: "id", ascending: false }]);
    expect(db.reads.length).toBeLessThan(40);
  });

  it("reports a failed later page even after reading a notice", async () => {
    let page = 0;
    const db = new FakeWorkDb({ maxRows: 1, tables: {
      get work_notifications() {
        if (++page > 1) throw new Error("second page failed");
        return rows();
      },
    } });
    expect(await loadWorkNotifications(db, ALICE)).toMatchObject({ ok: false, message: "second page failed" });
  });

  it("starts again when a notice was marked read elsewhere between two pages", async () => {
    const stored = ["c", "b", "a"].map(id => ({ ...rows()[0], id }));
    let page = 0;
    const db = new FakeWorkDb({ maxRows: 1, tables: {
      get work_notifications() {
        if (++page === 2) stored[0].is_read = true;
        return stored;
      },
    } });
    expect(await loadWorkNotifications(db, ALICE)).toMatchObject({ ok: true, truncated: false, rows: [{ id: "b" }, { id: "a" }] });
  });

  it("keeps the notices it found when the scan reaches its page limit, and fails only with none", async () => {
    const old = Array.from({ length: 101 }, (_, i) => ({
      ...rows()[0], id: `a-${i}`, kind: "submittal_due", subject_table: "project_submittals", subject_id: "sent",
    }));
    const scan = (work_notifications: Array<Record<string, unknown>>) => loadWorkNotifications(new FakeWorkDb({ maxRows: 1, tables: {
      work_notifications, active_project_submittals: [{ id: "sent", status: "accepted" }],
    } }), ALICE);
    expect(await scan([{ ...rows()[0], id: "z" }, ...old])).toMatchObject({ ok: true, truncated: true, rows: [{ id: "z" }] });
    expect(await scan(old)).toMatchObject({ ok: false, pending: false });
  });

  it("moves focus to the next reminder, then to the heading when none remain", async () => {
    const panel = async (from: number) => <WorkNotificationInboxPanel inbox={await inboxFrom(rows().slice(from))} sweepFreshness="healthy" />;
    const view = render(await panel(0));
    const mark = () => screen.getAllByRole("button", { name: /^Mark read for / })[0];
    for (const from of [1, 2]) {
      fireEvent.click(mark());
      await waitFor(() => expect(refreshMock).toHaveBeenCalledTimes(from));
      view.rerender(await panel(from));
      expect(from === 1 ? mark() : screen.getByRole("heading", { name: /Reminders/ })).toHaveFocus();
    }
  });

  it("marks one read through the route, then re-reads the page", async () => {
    await renderPanel(await inboxFrom(rows()));

    fireEvent.click(screen.getAllByRole("button", { name: /^Mark read for / })[0]);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/work-notifications/read");
    expect(JSON.parse(String(init.body))).toEqual({ notificationId: "n-overdue" });
    await waitFor(() => expect(refreshMock).toHaveBeenCalled());
  });

  it("marks only the displayed notices with a single request", async () => {
    const db = new FakeWorkDb({ tables: { work_notifications: rows() } });
    await renderPanel(await loadWorkNotifications(db, ALICE, { limit: 1 }));

    fireEvent.click(screen.getByRole("button", { name: "Mark shown read" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ notificationIds: ["n-overdue"] });
  });

  it("says so when the route refuses, and leaves the reminder where it is", async () => {
    // The viewer case, and the gone case, and the policy case: all arrive here
    // as a non-ok response, and none of them may look like success.
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({ error: "The reminder was not saved" }),
    });
    await renderPanel(await inboxFrom(rows()));

    fireEvent.click(screen.getAllByRole("button", { name: /^Mark read for / })[0]);

    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("was not saved"));
    expect(refreshMock).not.toHaveBeenCalled();
    // Still on screen. A row that vanished on a refused write would be the
    // product lying about what it saved.
    expect(screen.getByText("Public review draft")).toBeTruthy();
  });
});
