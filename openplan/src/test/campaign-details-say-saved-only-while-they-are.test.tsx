import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EngagementCampaignControls } from "@/components/engagement/engagement-campaign-controls";
import { resolvePortalMapFraming } from "@/lib/engagement/public-portal-data";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

/** "Saved." is a claim about what is on screen, so it goes when the form changes. */

const LEAD = "aaaa1111-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "bbbb2222-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CAMPAIGN = {
  id: "11111111-1111-4111-8111-111111111111", title: "Listening", summary: null, status: "active", engagement_type: "comment_collection",
  project_id: LEAD, rtp_cycle_id: null, rtp_cycle_chapter_id: null,
};

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => new Response(
    JSON.stringify(init?.method === "PATCH" ? { success: true } : {
      mapFraming: resolvePortalMapFraming({}),
      submissionGeofence: { enabled: false, canEnable: false, areaState: "unset", areaLabel: null },
      rtpTargets: { cycles: [] },
      linkedProjectIds: [LEAD],
    }),
    { status: 200 }
  )));
});
afterEach(() => vi.unstubAllGlobals());

const title = () => screen.getByLabelText("Title");
const type = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });
const save = () => fireEvent.click(screen.getByRole("button", { name: /^save campaign$/i }));

async function saveTitle(value: string) {
  render(<EngagementCampaignControls campaign={CAMPAIGN} projects={[{ id: LEAD, name: "Main Street" }, { id: OTHER, name: "River trail" }]} />);
  await screen.findByRole("checkbox", { name: /River trail/ });
  type(title(), value);
  save();
  await screen.findByText("Saved.");
}

it("stops saying Saved. when the title changes, and says it again after the next save", async () => {
  await saveTitle("A");
  type(title(), "B");
  expect(screen.queryByText("Saved.")).toBeNull();
  save();
  await screen.findByText("Saved.");
  expect(title()).toHaveValue("B");
});

it("explains the effect of Closed before staff save the status", async () => {
  await saveTitle("A");
  const status = screen.getByLabelText("Status");
  type(status, "closed");
  expect(screen.queryByText("Saved.")).toBeNull();
  expect(status).toHaveAccessibleDescription(/closed.*notice.*active.*close comments.*approved comments and published responses/i);
});

it("stops saying Saved. when another project is covered", async () => {
  await saveTitle("A");
  fireEvent.click(screen.getByRole("checkbox", { name: /River trail/ }));
  expect(screen.queryByText("Saved.")).toBeNull();
});

it("does not say Saved. again when a refused save is undone", async () => {
  await saveTitle("A");
  const opens = screen.getByLabelText(/^Participation opens/);
  // A year typed with five digits is not a date the form accepts.
  type(opens, "12026-03-08T02:30");
  save();
  await screen.findByText("Enter participation dates as a date and a time.");
  expect(screen.queryByText("Saved.")).toBeNull();
  type(opens, "");
  expect(screen.queryByText("Saved.")).toBeNull();
});
