import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { EngagementCloseLoopBuilder } from "@/components/engagement/close-loop-builder";
import { EngagementPublicLinkCompact } from "@/components/engagement/engagement-public-link-compact";
import { RepresentativenessPanel } from "@/components/engagement/representativeness-panel";
import type { CloseLoopEntryRow } from "@/lib/engagement/close-loop";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const ENTRY: CloseLoopEntryRow = {
  id: "20000000-0000-4000-8000-000000000001",
  campaign_id: "10000000-0000-4000-8000-000000000001",
  category_id: null,
  theme_title: "Safer crossings",
  you_said: "Add a crosswalk.",
  we_did: "",
  status: "draft",
  ai_assisted: false,
  source_item_ids: [],
  sort_order: 0,
  published_at: null,
  created_at: "2026-07-22T00:00:00Z",
  updated_at: "2026-07-22T00:00:00Z",
};

function builder(canWrite: boolean, entries: CloseLoopEntryRow[]) {
  return (
    <EngagementCloseLoopBuilder calendar={null}
      canWrite={canWrite}
      workspaceId="50000000-0000-4000-8000-000000000005"
      userId="staff-1"
      campaignId="10000000-0000-4000-8000-000000000001"
      categories={[]}
      initialEntries={entries}
    />
  );
}

/**
 * The campaign routes refuse a read-only member's write with 403. These are the
 * controls inside shared campaign components that the page cannot simply leave
 * out, because the same component also shows what was recorded.
 */
describe("campaign controls for a read-only member", () => {
  it("shows staff responses without a way to add, draft or change one", () => {
    render(builder(false, [ENTRY]));

    expect(screen.getByLabelText("Reason for this change")).toBeDisabled();
    expect(screen.queryByRole("button", { name: /add entry/i })).toBeNull();
    expect(screen.queryByText("Draft from community input")).toBeNull();
  });

  it("keeps the same controls for a member who can write", () => {
    render(builder(true, [ENTRY]));

    expect(screen.getByLabelText("Reason for this change")).toBeEnabled();
    expect(screen.getByRole("button", { name: /add entry/i })).toBeInTheDocument();
    expect(screen.getByText("Draft from community input")).toBeInTheDocument();
  });

  it("does not tell a read-only member to add a response below", () => {
    render(builder(false, []));

    expect(screen.getByText("No entries yet.")).toBeInTheDocument();
  });

  it.each([
    [false, 0],
    [true, 1],
  ])("offers the screening button when canWrite is %s: %i", (canWrite, count) => {
    render(<RepresentativenessPanel calendar={null} campaignId="10000000-0000-4000-8000-000000000001" initialResult={null} canWrite={canWrite} />);

    expect(screen.queryAllByRole("button", { name: "Compute" })).toHaveLength(count);
    expect(screen.getByText(/No screening yet/)).toBeInTheDocument();
  });

  it.each([
    [false, 0],
    [true, 1],
  ])("links to the sharing settings when canManage is %s: %i", (canManage, count) => {
    render(
      <EngagementPublicLinkCompact
        canManage={canManage}
        campaign={{
          status: "active",
          share_token: "abcdef0123456789abcdef01",
          public_description: "Tell us about downtown.",
          allow_public_submissions: true,
          submissions_closed_at: null,
        }}
      />
    );

    expect(screen.queryAllByRole("link", { name: /Manage sharing/ })).toHaveLength(count);
  });
});
