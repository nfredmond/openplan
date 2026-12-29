import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The single-contribution review form wired to the real PATCH route, with a
// fake Supabase client behind it. The route refuses a moderation change
// without a reason and says "Record a review reason"; the form must ask for
// the reason under that name and send it. Blind category: the database
// trigger that copies review_reason into history is not exercised here.

const CAMPAIGN_ID = "11111111-1111-4111-8111-111111111111";
const ITEM_ID = "66666666-6666-4666-8666-666666666666";
const UPDATED_AT = "2026-10-18T00:00:00+00:00";

const updateCalls: Array<Record<string, unknown>> = [];

function result(data: unknown) {
  return { data, error: null };
}

function fakeQuery(table: string) {
  let pendingUpdate: Record<string, unknown> | null = null;
  const builder = {
    select: () => builder,
    eq: () => builder,
    update: (values: Record<string, unknown>) => {
      pendingUpdate = values;
      updateCalls.push(values);
      return builder;
    },
    maybeSingle: async () => {
      if (table === "engagement_campaigns") return result({ id: CAMPAIGN_ID, workspace_id: "33333333-3333-4333-8333-333333333333", project_id: null, title: "Countywide safety comments", status: "active" });
      if (table === "workspace_members") return result({ workspace_id: "33333333-3333-4333-8333-333333333333", role: "member" });
      if (table === "engagement_items" && pendingUpdate) return result({ id: ITEM_ID, updated_at: "2026-10-18T00:05:00+00:00" });
      if (table === "engagement_items") return result({ id: ITEM_ID, campaign_id: CAMPAIGN_ID, category_id: null, updated_at: UPDATED_AT, status: "pending", source_type: "public", title: "Crossing", body: "Cars pass the school crossing too fast.", submitted_by: null, photo_path: null, geometry: null, latitude: null, longitude: null });
      throw new Error(`Unexpected table ${table}`);
    },
  };
  return builder;
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "22222222-2222-4222-8222-222222222222" } } }) },
    from: (table: string) => fakeQuery(table),
  }),
}));
vi.mock("@/lib/observability/audit", () => ({ createApiAuditLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/components/engagement/location-display-map", () => ({ LocationDisplayMap: () => null }));
vi.mock("@/components/engagement/survey-review-attachments", () => ({ SurveyReviewAttachments: () => null, SurveyHistoricalAttachments: () => null }));

import { PATCH as patchItem } from "@/app/api/engagement/campaigns/[campaignId]/items/[itemId]/route";
import { formatWorkspaceRecordTime } from "@/lib/time/workspace-calendar";
import { EngagementItemRegistry, type ItemRecord } from "@/components/engagement/engagement-item-registry";

const item: ItemRecord = {
  id: ITEM_ID, campaign_id: CAMPAIGN_ID, category_id: null, title: "Crossing",
  body: "Cars pass the school crossing too fast.", submitted_by: null, status: "pending",
  source_type: "public", moderation_notes: null, updated_at: UPDATED_AT,
};
const counts = { totalItems: 1, uncategorizedItems: 1, geographyCoverage: { geolocatedItems: 0 }, moderationQueue: { actionableCount: 1, pendingCount: 1, flaggedCount: 0 } };

beforeEach(() => {
  updateCalls.length = 0;
  vi.stubGlobal("fetch", (url: string, init: RequestInit) =>
    patchItem(new NextRequest(`http://localhost${url}`, init as ConstructorParameters<typeof NextRequest>[1]), {
      params: Promise.resolve({ campaignId: CAMPAIGN_ID, itemId: ITEM_ID }),
    }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("a read-only reader", () => {
  it.each(["pending", "approved"])("only requests an approved photo for a viewer (%s)", (status) => {
    render(<EngagementItemRegistry canWrite={false} items={[{ ...item, status, photo_url: "/photo" }]} categories={[]} counts={counts} />);
    expect(Boolean(screen.queryByAltText("Photo attached to this submission"))).toBe(status === "approved");
    expect(Boolean(screen.queryByText("Only editors can open this photo."))).toBe(status !== "approved");
  });
  it("reads the response without the review form or a control the server refuses", () => {
    render(<EngagementItemRegistry canWrite={false} items={[{ ...item, submitted_by: "Resident", latitude: 39.1, longitude: -121.2 }]} categories={[]} counts={counts} />);
    expect(screen.getAllByText(item.body).length).toBeGreaterThan(0);
    expect(screen.getByText("Submitter Resident")).toBeInTheDocument();
    expect(screen.getByText("Location 39.1, -121.2")).toBeInTheDocument();
    for (const name of ["Approve", "Flag", "Return to pending", "Save item", "Show the original and earlier copies"]) {
      expect(screen.queryByRole("button", { name }), name).toBeNull();
    }
    expect(screen.queryByLabelText("Review reason")).toBeNull();
    expect(screen.queryByLabelText("Body")).toBeNull();
    // The list still opens and filters.
    expect(screen.getByRole("button", { name: /Crossing/ })).toBeEnabled();
  });
});

describe("record details", () => {
  const history = {
    definition: { id: "version-1", campaign: { instructions: "Mark a crossing." }, categories: [] },
    history: [{ id: "h1", event: "updated", recorded_at: "2026-10-18T01:00:00Z", reason: "Removed a phone number", record: { title: null, body: "Call me at home.", status: "pending" } }],
  };
  const inDetails = (element: HTMLElement) => element.closest("details:not([open])") !== null;

  it("keeps ids, checks and earlier copies behind one closed control", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => history }));
    render(<EngagementItemRegistry items={[{ ...item, body: "Too fast\u200B here." }]} categories={[]} counts={counts} />);
    // The comment reads in the open, and hidden characters are announced there too.
    expect(screen.getAllByText("Too fast\u200B here.").some((element) => element.tagName === "P" && !inDetails(element))).toBe(true);
    expect(screen.getByText("Record details, 1 hidden character").tagName).toBe("SUMMARY");
    expect(inDetails(screen.getByText(`Comment ${ITEM_ID}`))).toBe(true);
    expect(inDetails(screen.getByText(/^Inspect hidden characters in Saved comment body/))).toBe(true);

    fireEvent.click(screen.getByText("Show the original and earlier copies"));
    expect(inDetails(await screen.findByText("Removed a phone number"))).toBe(true);
    expect(screen.getByLabelText("Earlier comment, readable text").textContent).toBe("Call me at home.");
    // The category's name then, or that it was not a choice then.
    expect(screen.getByText("Category name when it arrived: Not in the list then")).toBeTruthy();
    expect(screen.getByText("Instructions when it arrived: Mark a crossing.")).toBeTruthy();
  });

  it("dates the comment and its earlier copies in the workspace's zone", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => history }));
    const calendar = { timeZone: "America/Los_Angeles", source: "workspace_setting" as const };
    render(<EngagementItemRegistry items={[item]} categories={[]} counts={counts} calendar={calendar} />);
    expect(screen.getByText(`Updated ${formatWorkspaceRecordTime(UPDATED_AT, calendar)}`)).toBeTruthy();
    expect(formatWorkspaceRecordTime(UPDATED_AT, calendar)).toContain("17");
    fireEvent.click(screen.getByText("Show the original and earlier copies"));
    const copy = formatWorkspaceRecordTime(history.history[0].recorded_at, calendar);
    expect(await screen.findByText((text) => text.includes(copy))).toBeTruthy();
  });

  const historyButton = () => screen.getByRole("button", { name: "Show the original and earlier copies", hidden: true }) as HTMLButtonElement;

  it.each([
    ["no answer", () => Promise.reject(new TypeError("Failed to fetch")), "History could not be loaded. Try again."],
    ["a page that is not ours", async () => new Response("<html>", { status: 502 }), "History could not be loaded. Try again."],
    ["a refusal from the server", async () => Response.json({ error: "Staff access unavailable" }, { status: 403 }), "Staff access unavailable"],
  ])("says the earlier copies could not be loaded after %s", async (_case, answer, message) => {
    vi.stubGlobal("fetch", vi.fn(answer));
    render(<EngagementItemRegistry items={[item]} categories={[]} counts={counts} />);
    fireEvent.click(historyButton());
    expect((await screen.findByRole("alert")).textContent).toBe(message);
    expect(screen.queryByText(/Earlier copies/)).toBeNull();
  });

  it("reads the copies once per press, and keeps the keyboard there", async () => {
    const releases: Array<(answer: Response) => void> = [];
    const fetchMock = vi.fn(() => new Promise<Response>((resolve) => releases.push(resolve)));
    vi.stubGlobal("fetch", fetchMock);
    render(<EngagementItemRegistry items={[item]} categories={[]} counts={counts} />);
    screen.getByText(/^Record details/).closest("details")!.open = true;

    historyButton().focus();
    fireEvent.click(historyButton());
    expect(historyButton().disabled).toBe(true);
    fireEvent.click(historyButton());
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // A browser drops focus from a button that is turned off. jsdom does not.
    const elsewhere = document.body.appendChild(document.createElement("button"));
    elsewhere.focus();
    elsewhere.remove();
    releases[0](Response.json({ error: "Contribution could not be read" }, { status: 503 }));
    await screen.findByRole("alert");
    expect(document.activeElement).toBe(historyButton());

    fireEvent.click(historyButton());
    releases[1](Response.json(history));
    const copies = await screen.findByText("Earlier copies: 1");
    expect(document.activeElement?.contains(copies)).toBe(true);
    expect(document.activeElement).not.toBe(document.body);
  });
});

describe("single contribution review reason", () => {
  it("focuses the next contribution from the bottom of an open review", async () => {
    render(<EngagementItemRegistry items={[item, { ...item, id: "next", title: "Next crossing" }]} categories={[]} counts={counts} />);
    const next = screen.getByRole("button", { name: "Review next contribution" });
    next.focus();
    fireEvent.click(next);
    await waitFor(() => expect(document.activeElement?.id).toBe("contribution-next"));
  });

  it("approves one comment when the planner fills the field the refusal names", async () => {
    render(<EngagementItemRegistry items={[item, { ...item, id: "next", title: "Next crossing" }]} categories={[]} counts={counts} />);
    fireEvent.change(screen.getByLabelText("Review reason"), { target: { value: "Checked against the crossing site visit." } });
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(updateCalls).toHaveLength(1));
    const result = await screen.findByText("Comment approved.");
    expect(result).toHaveFocus();
    const next = screen.getByRole("button", { name: "Review next waiting comment" });
    expect(result.nextElementSibling).toBe(next);
    fireEvent.click(next);
    await waitFor(() => expect(document.activeElement?.id).toBe("contribution-next"));
    expect(updateCalls[0]).toMatchObject({ status: "approved", review_reason: "Checked against the crossing site visit.", moderation_notes: "Checked against the crossing site visit." });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says approved only when the save approved it, and takes the line away with the comment", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
    render(<EngagementItemRegistry items={[{ ...item, status: "approved" }, { ...item, id: "next", title: "Next crossing" }]} categories={[]} counts={counts} />);
    const choose = (name: RegExp) => fireEvent.click(screen.getByRole("button", { name }));
    choose(/^Save item/);
    expect(await screen.findByText("Comment saved.")).toHaveFocus();
    expect(screen.queryByText("Comment approved.")).toBeNull();
    choose(/^Next crossing/);
    expect(screen.queryByText("Comment saved.")).toBeNull();
    choose(/^Approve/);
    expect(await screen.findByText("Comment approved.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "crossing" } });
    expect(screen.queryByText("Comment approved.")).toBeNull();
  });

  it("does not report a slow save above a comment opened since", async () => {
    let finish!: (response: Response) => void;
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { finish = resolve; })));
    render(<EngagementItemRegistry items={[item, { ...item, id: "next", title: "Next crossing" }]} categories={[]} counts={counts} />);
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    fireEvent.click(screen.getByRole("button", { name: /^Next crossing/ }));
    await act(async () => finish(Response.json({})));
    expect(screen.queryByText("Comment approved.")).toBeNull();
  });

  it("still refuses an approval with no reason and names the same field", async () => {
    render(<EngagementItemRegistry items={[item]} categories={[]} counts={counts} />);
    expect(screen.getByLabelText("Review reason")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Record a review reason before changing the public copy or moderation state.");
    expect(updateCalls).toHaveLength(0);
  });

  // KI-2026-11-14-114: the status control read "Approved" after the refusal.
  it("puts the status control back to the saved status when the approval is refused", async () => {
    render(<EngagementItemRegistry items={[item]} categories={[]} counts={counts} />);
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await screen.findByRole("alert");
    expect((document.getElementById(`engagement-item-status-${ITEM_ID}`) as HTMLSelectElement).value).toBe("pending");
  });
});
