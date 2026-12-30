import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let pathname = "/help";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));
vi.mock("@/components/theme-controls", () => ({ ThemeControls: () => null }));
vi.mock("@/components/theme-toggle", () => ({ ThemeToggle: () => null }));

import { CartographicRail } from "@/components/cartographic/cartographic-rail";

/**
 * At 1280 by 720 the menu holds more than its box, and Help sat below it with
 * nothing to say so. jsdom has no box model, so the sizes are given here. What
 * the marks look like is in `cartographic.css` and the browser walk.
 */
const groups = [
  {
    title: "Work",
    items: [
      { href: "/dashboard", label: "Overview", icon: "overview" as const },
      { href: "/help", label: "Help", icon: "help" as const },
    ],
  },
];

let contentHeight = 633;
const scrolledTo: string[] = [];

beforeEach(() => {
  pathname = "/help";
  contentHeight = 633;
  scrolledTo.length = 0;
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(612);
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(() => contentHeight);
  HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
    scrolledTo.push(this.getAttribute("href") ?? "");
  };
});
afterEach(() => {
  vi.restoreAllMocks();
  delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
});

describe("a menu too tall for its window", () => {
  it("marks the edge that hides entries, and moves the mark as it scrolls", () => {
    render(<CartographicRail groups={groups} />);
    const nav = screen.getByRole("navigation", { name: "Workspace navigation" });
    expect(nav).toHaveAttribute("data-more-below");
    expect(nav).not.toHaveAttribute("data-more-above");

    nav.scrollTop = 21;
    fireEvent.scroll(nav);
    expect(nav).not.toHaveAttribute("data-more-below");
    expect(nav).toHaveAttribute("data-more-above");
  });

  it("marks nothing when every entry fits", () => {
    contentHeight = 612;
    render(<CartographicRail groups={groups} />);
    const nav = screen.getByRole("navigation", { name: "Workspace navigation" });
    expect(nav).not.toHaveAttribute("data-more-below");
    expect(nav).not.toHaveAttribute("data-more-above");
  });

  it("brings the current page's entry into view on each new page, and not on a scroll", () => {
    const { rerender } = render(<CartographicRail groups={groups} />);
    expect(scrolledTo).toEqual(["/help"]);
    fireEvent.scroll(screen.getByRole("navigation", { name: "Workspace navigation" }));
    expect(scrolledTo).toEqual(["/help"]);

    pathname = "/dashboard";
    rerender(<CartographicRail groups={groups} />);
    expect(scrolledTo).toEqual(["/help", "/dashboard"]);
  });
});
