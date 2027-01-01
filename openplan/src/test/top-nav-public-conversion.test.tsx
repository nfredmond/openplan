import { render, screen } from "@testing-library/react";
import type { ComponentPropsWithoutRef } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: ComponentPropsWithoutRef<"a"> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
  usePathname: () => "/",
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: null } }),
      signOut: async () => ({ error: null }),
    },
  }),
}));

import { TopNav } from "@/components/top-nav";

describe("TopNav public conversion posture", () => {
  it("lets the public header scroll out of the way of the next heading", async () => {
    render(await TopNav());
    const header = screen.getByRole("banner");
    expect(header.className).not.toMatch(/(?:^|[:\s])(?:sticky|fixed)(?:\s|$)/);
    expect(header.style.position).not.toMatch(/^(?:sticky|fixed)$/);
  });

  it("uses free sign-up as the public primary action and does not link gated previews from the unauthenticated nav", async () => {
    render(await TopNav());

    expect(screen.getByRole("link", { name: /Create free workspace/i })).toHaveAttribute("href", "/sign-up");
    expect(screen.getByRole("link", { name: /Create free workspace/i })).toHaveClass("top-nav-primary-link");
    expect(screen.getByRole("link", { name: /Sign in/i })).toHaveAttribute("href", "/sign-in");
    for (const [label, id] of [["How it works", "project"], ["Modules", "modules"], ["Planner Agent", "planner-agent"]]) {
      expect(screen.getByRole("link", { name: label })).toHaveAttribute("href", "/#" + id);
    }
    expect(screen.queryByRole("link", { name: /evidence catalog/i })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "OpenPlan" })).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: "Contact" })).toHaveAttribute("href", "/contact");
    expect(screen.queryByText(/Planning operating system/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/operator shell/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /App Preview/i })).not.toBeInTheDocument();
    // Desktop and compact labels share one link and one focus stop.
    expect(screen.getByText("Sign up").closest("a")).toBe(screen.getByText("Create free workspace").closest("a"));
  });
});
