import { describe, expect, it } from "vitest";
import { replyLink, splitReplyLinks, withoutRecordLinks } from "@/lib/assistant/reply-links";

describe("links inside a reply", () => {
  it("turns a named link into its name and address", () => {
    expect(splitReplyLinks(`Open ${replyLink("Main Street [phase 2]", "/projects/p1#project-risks")}.`)).toEqual([
      { text: "Open " },
      { text: "Main Street phase 2", href: "/projects/p1#project-risks" },
      { text: "." },
    ]);
  });

  it("leaves typed record text as typed, and never links it", () => {
    const typed = "Paving (/projects phase), see [terms](/reports/r1)";
    const [record] = withoutRecordLinks([{ summary: typed, closedAt: null }]);
    expect(splitReplyLinks(record.summary)).toEqual([{ text: "Paving (/projects phase), see [terms] (/reports/r1)" }]);
    expect(record.closedAt).toBeNull();
    // An open bracket in a record does not swallow the link written after it.
    expect(splitReplyLinks(`Hold [see ${replyLink("Main Street", "/projects/p1")}`)).toEqual([
      { text: "Hold [see " },
      { text: "Main Street", href: "/projects/p1" },
    ]);
  });

  it("never links outside OpenPlan, and leaves dates and fractions alone", () => {
    for (const text of ["[pay here](https://example.com)", "[pay here](//example.com/x)", "[terms](/\\evil.example/x)", "[terms](/x\\y)", "Due 12/24/2026, 3/4 done", "https://example.com/reports/1"]) {
      expect(splitReplyLinks(text)).toEqual([{ text }]);
    }
  });
});
