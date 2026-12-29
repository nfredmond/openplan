import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { EngagementPublicLinkCompact } from "@/components/engagement/engagement-public-link-compact";

function campaign(overrides: Record<string, unknown> = {}) {
  return {
    status: "active",
    share_token: "abcdef0123456789abcdef01",
    public_description: "Tell us about downtown.",
    allow_public_submissions: true,
    submissions_closed_at: null,
    ...overrides,
  };
}

describe("EngagementPublicLinkCompact", () => {
  it("shows the live portal URL with copy and open actions", () => {
    render(<EngagementPublicLinkCompact canManage campaign={campaign()} />);

    expect(screen.getByText("Public link")).toBeInTheDocument();
    expect(screen.getByText(/Portal · Live/)).toBeInTheDocument();
    expect(screen.getByText(/\/engage\/abcdef0123456789abcdef01/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Copy/ })).toBeInTheDocument();
    const openLink = screen.getByRole("link", { name: /Open/ });
    expect(openLink).toHaveAttribute("href", "/engage/abcdef0123456789abcdef01");
    expect(openLink).toHaveAttribute("target", "_blank");
  });

  it("gives the address its own wrapping line on a phone", () => {
    render(<EngagementPublicLinkCompact canManage campaign={campaign()} />);
    const address = screen.getByText(/\/engage\/abcdef0123456789abcdef01/);
    expect(address).toHaveClass("[overflow-wrap:anywhere]", "sm:truncate");
    expect(address).not.toHaveClass("truncate");
    expect(address.parentElement).toHaveClass("basis-full", "sm:flex-1");
  });

  it("names a past participation end date in the workspace calendar on the status chip", () => {
    for (const [timeZone, named] of [
      ["America/Los_Angeles", "October 10, 2026 at 19:30 (America/Los_Angeles)"],
      ["Pacific/Auckland", "October 11, 2026 at 15:30 (Pacific/Auckland)"],
    ] as const) {
      const { unmount } = render(
        <EngagementPublicLinkCompact canManage
          campaign={campaign({ participation_ends_at: "2026-10-11T02:30:00+00:00" })}
          timeZone={timeZone}
        />
      );
      expect(screen.getByText(/Portal · Live/).closest("[title]")).toHaveAttribute(
        "title",
        `Comments are closed because the participation period ended on ${named}.`
      );
      unmount();
    }
  });

  it("shows Private with no URL when no share token exists", () => {
    render(<EngagementPublicLinkCompact canManage campaign={campaign({ share_token: null })} />);

    expect(screen.getByText(/Portal · Private/)).toBeInTheDocument();
    expect(screen.queryByText(/\/engage\//)).toBeNull();
    expect(screen.queryByRole("button", { name: /Copy/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /Open/ })).toBeNull();
    expect(screen.getByText("No public link yet.")).toBeInTheDocument();
  });

  it("never renders a copyable URL for a staged link and says why it is not live", () => {
    render(<EngagementPublicLinkCompact canManage campaign={campaign({ status: "draft" })} />);

    expect(screen.getByText(/Portal · Staged/)).toBeInTheDocument();
    expect(screen.queryByText(/\/engage\//)).toBeNull();
    expect(screen.queryByRole("button", { name: /Copy/ })).toBeNull();
    expect(screen.getByText(/opens when the campaign status is Active/)).toBeInTheDocument();
  });

  it("links down to the full share controls for detail work", () => {
    render(<EngagementPublicLinkCompact canManage campaign={campaign()} />);

    expect(screen.getByRole("link", { name: /Manage sharing/ })).toHaveAttribute("href", "#public-share-controls");
  });
});
