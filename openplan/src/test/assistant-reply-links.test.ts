import { describe, expect, it } from "vitest";
import { replyLink, splitReplyLinks } from "@/lib/assistant/reply-links";

describe("links inside a reply", () => {
  it("turns a named link into its name and address", () => {
    expect(splitReplyLinks(`Open ${replyLink("Main Street [phase 2]", "/projects/p1#project-risks")}.`)).toEqual([
      { text: "Open " },
      { text: "Main Street phase 2", href: "/projects/p1#project-risks" },
      { text: "." },
    ]);
  });

  it("names a bare address instead of showing it", () => {
    expect(splitReplyLinks("Open /reports/r1 to check it, then /grants.")).toEqual([
      { text: "Open " },
      { text: "the report", href: "/reports/r1" },
      { text: " to check it, then " },
      { text: "Grants", href: "/grants" },
      { text: "." },
    ]);
  });

  it("never links outside OpenPlan, and leaves dates and fractions alone", () => {
    for (const text of ["[pay here](https://example.com)", "[pay here](//example.com/x)", "Due 12/24/2026, 3/4 done", "https://example.com/reports/1"]) {
      expect(splitReplyLinks(text)).toEqual([{ text }]);
    }
  });
});
