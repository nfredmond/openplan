import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { RtpPublicShareControls } from "@/components/rtp/rtp-public-share-controls";

describe("the public plan link for a member who cannot publish", () => {
  it("keeps the link to a published plan and leaves the publish button out", () => {
    render(<RtpPublicShareControls rtpCycleId="cycle-1" initialEnabled initialToken="token-1" canWrite={false} />);

    expect(screen.getByRole("link", { name: /\/plan\/token-1$/ })).toHaveAttribute("href", "/plan/token-1");
    expect(screen.queryByRole("button", { name: "Unpublish" })).toBeNull();
  });

  it("shows nothing when the plan is not published", () => {
    const { container } = render(<RtpPublicShareControls rtpCycleId="cycle-1" initialEnabled={false} initialToken={null} canWrite={false} />);

    expect(container).toBeEmptyDOMElement();
  });

  it("keeps both buttons for a member who can publish", () => {
    const { unmount } = render(<RtpPublicShareControls rtpCycleId="cycle-1" initialEnabled initialToken="token-1" canWrite />);
    const address = screen.getByRole("link", { name: /token-1$/ });
    expect(address).toHaveClass("[overflow-wrap:anywhere]");
    expect(address).not.toHaveClass("truncate");
    expect(screen.getByRole("button", { name: "Unpublish" })).toBeInTheDocument();
    unmount();

    render(<RtpPublicShareControls rtpCycleId="cycle-1" initialEnabled={false} initialToken={null} canWrite />);
    expect(screen.getByRole("button", { name: "Publish public view" })).toBeInTheDocument();
  });
});
