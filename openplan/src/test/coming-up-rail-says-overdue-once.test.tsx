import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { ComingUpRail } from "@/components/dashboard/coming-up-rail";
import type { ComingUpItem } from "@/lib/dashboard/coming-up";

const row = (title: string, dueOn: string, overdue: boolean): ComingUpItem => ({
  key: title, kind: "grant", title, dueOn, href: "/grants", projectName: null, overdue,
});

function show(overdue: ComingUpItem[], upcoming: ComingUpItem[]) {
  render(
    <ComingUpRail today="2026-12-29" overdue={overdue} overdueTotal={overdue.length} upcoming={upcoming} windowDays={30} incompleteSentence={null} failedSentence={null} moreHref="/my-work" />
  );
}

const said = (title: string) => screen.getByRole("link", { name: title }).closest("li")?.textContent;

afterEach(cleanup);

describe("the words beside a date on the dashboard", () => {
  it("says a deadline whose hour passed today is overdue, not due today", () => {
    show([row("Morning call", "2026-12-29", true), row("Old call", "2026-12-27", true)], [row("Evening call", "2026-12-29", false)]);
    expect(said("Morning call")).toContain("Overdue today");
    expect(said("Old call")).toContain("2 days overdue");
    expect(said("Evening call")).toMatch(/Today$/);
  });

  it("never says overdue of yesterday's date while a workspace with no time zone still counts it as due", () => {
    show([], [row("Still open", "2026-12-28", false)]);
    expect(said("Still open")).toMatch(/Today$/);
  });
});
