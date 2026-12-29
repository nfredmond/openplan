import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EngagementNotificationsInbox } from "@/components/engagement/notifications-inbox";
import { renderToStaticMarkup } from "react-dom/server";
import type { EngagementNotificationRow } from "@/lib/notifications/engagement";

function notif(overrides: Partial<EngagementNotificationRow> = {}): EngagementNotificationRow {
  return {
    id: "n1",
    workspace_id: "w1",
    campaign_id: "c1",
    type: "comment_submitted",
    title: "New public submission on “Downtown”",
    body: "Add a crosswalk",
    payload_json: {},
    is_read: false,
    read_at: null,
    created_at: "2026-07-22T00:00:00Z",
    ...overrides,
  };
}

/**
 * The inbox now also loads the campaign's email delivery status on mount (the
 * outbox is service-role-only, so it comes back from the same campaign-scoped
 * GET). That means the mark-read assertions below must look at the PATCH calls
 * rather than at `mock.calls[0]`, which is now the mount read.
 */
function markCalls(spy: { mock: { calls: unknown[][] } }): [unknown, RequestInit][] {
  return spy.mock.calls.filter((call) => (call[1] as RequestInit | undefined)?.method === "PATCH") as [
    unknown,
    RequestInit,
  ][];
}

describe("EngagementNotificationsInbox", () => {
  afterEach(() => vi.restoreAllMocks());

  it("renders initial notification timestamps identically across server and browser zones", () => {
    const original = process.env.TZ;
    try {
      const markups = ["UTC", "America/Los_Angeles", "Pacific/Honolulu"].map((zone) => {
        process.env.TZ = zone;
        return renderToStaticMarkup(<EngagementNotificationsInbox canWrite calendar={{ timeZone: "America/Los_Angeles", source: "workspace_setting" }} campaignId="c1" initialNotifications={[notif()]} />);
      });
      expect(markups[0]).toContain("July 21, 2026 at 17:00 (America/Los_Angeles)");
      expect(markups[1]).toBe(markups[0]);
      expect(markups[2]).toBe(markups[0]);
    } finally {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    }
  });

  it("says a time is UTC when the workspace calendar could not be read", () => {
    render(<EngagementNotificationsInbox canWrite calendar={null} campaignId="c1" initialNotifications={[notif()]} />);
    expect(screen.getByText("July 22, 2026 at 00:00 (UTC, workspace calendar unavailable)")).toBeTruthy();
  });

  it("shows an empty state when there is no activity", () => {
    render(<EngagementNotificationsInbox canWrite calendar={null} campaignId="c1" initialNotifications={[]} />);
    expect(screen.getByText("No activity yet.")).toBeTruthy();
  });

  it("renders notifications with an unread count and marks one read", async () => {
    const fetchSpy = vi.spyOn(global, "fetch").mockResolvedValue({ ok: true, json: async () => ({ ok: true }) } as unknown as Response);
    render(<EngagementNotificationsInbox canWrite calendar={null} campaignId="c1" initialNotifications={[notif()]} />);

    expect(screen.getByText(/1 unread/i)).toBeTruthy();
    expect(screen.getByText("New public submission on “Downtown”")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /^mark read$/i }));
    await waitFor(() => expect(markCalls(fetchSpy)).toHaveLength(1));
    const [url, init] = markCalls(fetchSpy)[0];
    expect(url).toBe("/api/engagement/campaigns/c1/notifications");
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({ notificationId: "n1" });
  });

  it("mark-all-read posts markAllRead and clears the unread count", async () => {
    const fetchSpy = vi.spyOn(global, "fetch").mockResolvedValue({ ok: true, json: async () => ({ ok: true }) } as unknown as Response);
    render(<EngagementNotificationsInbox canWrite calendar={null} campaignId="c1" initialNotifications={[notif(), notif({ id: "n2" })]} />);

    fireEvent.click(screen.getByRole("button", { name: /mark all read/i }));
    await waitFor(() => expect(markCalls(fetchSpy)).toHaveLength(1));
    expect(JSON.parse((markCalls(fetchSpy)[0][1] as RequestInit).body as string)).toEqual({ markAllRead: true });
    await screen.findByText(/All caught up/i);
  });

  it("leaves a viewer the activity, with nothing to change and no delivery record", () => {
    const fetchSpy = vi.spyOn(global, "fetch");
    render(<EngagementNotificationsInbox canWrite={false} calendar={null} campaignId="c1" initialNotifications={[notif()]} />);
    expect(screen.getByText("New public submission on “Downtown”")).toBeTruthy();
    expect(screen.queryAllByRole("button")).toEqual([]);
    expect(screen.queryByTestId("email-delivery-panel")).toBeNull();
    // The delivery read refuses this role, so it is not asked.
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
