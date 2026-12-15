import { render, screen, within } from "@testing-library/react";
import type { ComponentPropsWithoutRef } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: ComponentPropsWithoutRef<"a"> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

import PublicLandingPage from "@/app/(public)/page";
import AuthLayout from "@/app/(auth)/layout";

/**
 * THE COPY CHANGED; THE POSTURE DID NOT.
 *
 * These assertions were written against the old engineering-voice headings
 * ("Open the map and scenario workspace", "Proof path for the Apache-2.0
 * claim"). They exist to hold the POSTURE — self-serve sign-up leads, sign-in
 * stays secondary, the licence claim is next to a link that proves it, and the
 * signed-in surfaces route to sign-up rather than pretending to be public
 * previews. Every one of those still holds; only the words a planner reads
 * changed. Matching on the exact old phrasing would have made the guard a
 * copy-freeze rather than a posture guard.
 */
describe("PublicLandingPage", () => {
  it.each([
    ["homepage", <PublicLandingPage key="homepage" />],
    ["account access", <AuthLayout key="account-access"><p>Account access</p></AuthLayout>],
  ])("%s does not claim established adoption without evidence", (_surface, content) => {
    // The September 2026 product direction records zero users.
    const { container } = render(content);
    const text = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    const parts: string[] = [];
    while (text.nextNode()) parts.push(text.currentNode.textContent ?? "");
    expect(parts.join(" ")).not.toMatch(/\b(?:used|trusted|adopted) by\b|\b(?:planners|teams) use it\b/i);
  });

  it("leads with self-serve sign-up, keeps sign-in secondary, and shows source/license proof near the Apache claim", () => {
    render(<PublicLandingPage />);

    expect(
      screen.getByRole("heading", {
        name: /Your maps, your public comments, and your report/i,
      }),
    ).toBeInTheDocument();

    // Posture flip: the primary CTA is a free self-serve sign-up, not a
    // founder access queue.
    const primary = screen.getByRole("link", { name: /Create your free workspace/i });
    expect(primary).toHaveAttribute("href", "/sign-up?source=landing");
    expect(primary).toHaveClass("public-primary-link");
    expect(screen.queryByRole("link", { name: /^Request access$/i })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Sign in to existing workspace/i })).toHaveClass("public-secondary-link");

    const proofPath = screen.getByRole("navigation", { name: "Source code and license" });
    expect(within(proofPath).getByText(/read the code/i)).toBeInTheDocument();
    expect(within(proofPath).getByRole("link", { name: /Source repository/i })).toHaveAttribute(
      "href",
      "https://github.com/nfredmond/openplan",
    );
    expect(within(proofPath).getByRole("link", { name: /Apache-2.0 license text/i })).toHaveAttribute(
      "href",
      "https://github.com/nfredmond/openplan/blob/main/LICENSE",
    );
    expect(screen.getByText(/Getting started/i)).toBeInTheDocument();
    expect(screen.queryByText(/Current motion/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/dashboard theater/i)).not.toBeInTheDocument();
  });

  it("does not expose gated app routes as public previews", () => {
    render(<PublicLandingPage />);

    expect(screen.queryByRole("link", { name: /^Analysis Studio preview$/i })).not.toBeInTheDocument();
    // The workspace surfaces now route to self-serve sign-up, not a request
    // queue, and carry the signed-in-workspace framing honestly.
    expect(screen.getByRole("link", { name: /Run your first corridor study/i })).toHaveAttribute(
      "href",
      "/sign-up?source=landing&intent=modeling",
    );
    expect(screen.getByRole("link", { name: /Collect public comments on a map/i })).toHaveAttribute(
      "href",
      "/sign-up?source=landing&intent=engagement",
    );
    expect(screen.queryByText(/operator surface/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/operator review/i)).not.toBeInTheDocument();
  });

  it("does not render a nested main landmark inside the public layout main", () => {
    const { container } = render(<PublicLandingPage />);

    expect(container.querySelector("main")).toBeNull();
  });
});
