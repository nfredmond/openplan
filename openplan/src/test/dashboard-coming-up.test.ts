import { describe, expect, it } from "vitest";

import {
  addDays,
  cappedSourcesSentence,
  comingUpFromMyWork,
  deadlinesByMonth,
  needsYouFromMyWork,
  nextDateByProject,
  sortComingUp,
  withCommandActions,
  withinWindow,
  type ComingUpItem,
} from "@/lib/dashboard/coming-up";
import type { MyWorkItem } from "@/lib/my-work/types";

function item(overrides: Partial<MyWorkItem>): MyWorkItem {
  return {
    sourceId: "deliverables",
    block: "deadlines",
    id: "d1",
    title: "Draft PS&E",
    projectId: "p1",
    projectName: "Main Street",
    dueOn: "2026-10-14",
    isOverdue: false,
    ownerLabel: null,
    badge: { label: "Deliverable", tone: "neutral" },
    detail: null,
    href: "/projects/p1?tab=delivery",
    dedupKey: null,
    ...overrides,
  };
}

describe("dashboard lists", () => {
  it("puts dated work in Coming up and undated work in Needs you, never both", () => {
    const items = [
      item({ id: "a", block: "deadlines" }),
      item({ id: "b", sourceId: "grant_decisions", block: "workspace_deadlines", dueOn: "2026-10-20T07:00:00+00:00" }),
      item({ id: "c", sourceId: "stage_gate_holds", block: "blocked_projects", dueOn: null, badge: { label: "Held at a gate", tone: "warning" } }),
      item({ id: "d", sourceId: "narrative_drafts", block: "needs_review", dueOn: null }),
    ];
    const coming = comingUpFromMyWork(items, "UTC");
    const needs = needsYouFromMyWork(items);

    expect(coming.map((entry) => entry.key)).toEqual(["deliverables:a", "grant_decisions:b"]);
    expect(coming[1].dueOn).toBe("2026-10-20");
    expect(coming[1].kind).toBe("grant");
    expect(needs.map((entry) => entry.key)).toEqual(["stage_gate_holds:c", "narrative_drafts:d"]);
    const overlap = coming.filter((entry) => needs.some((need) => need.key === entry.key));
    expect(overlap).toEqual([]);
  });

  it("lists blocked projects before reviews", () => {
    const needs = needsYouFromMyWork([
      item({ id: "r", sourceId: "narrative_drafts", block: "needs_review", dueOn: null }),
      item({ id: "g", sourceId: "stage_gate_holds", block: "blocked_projects", dueOn: null }),
    ]);
    expect(needs.map((entry) => entry.key)).toEqual(["stage_gate_holds:g", "narrative_drafts:r"]);
  });

  it("adds a workspace next step only when My Work does not already link to it", () => {
    const needs = needsYouFromMyWork([
      item({ id: "r", sourceId: "narrative_drafts", block: "needs_review", dueOn: null, href: "/reports/1" }),
    ]);
    const merged = withCommandActions(needs, [
      { key: "refresh", title: "Refresh report packets", href: "/reports/1" },
      { key: "grants", title: "Advance near-term funding windows", href: "/grants", moduleLabel: "Grants" },
    ]);
    expect(merged.map((entry) => entry.key)).toEqual(["narrative_drafts:r", "command:grants"]);
    expect(merged[1].label).toBe("Grants");
  });

  it("sorts soonest first, drops duplicate keys, and keeps a window", () => {
    const entries: ComingUpItem[] = [
      { key: "x", kind: "invoice", title: "B", dueOn: "2026-11-03", href: "/", projectName: null, overdue: false },
      { key: "y", kind: "grant", title: "A", dueOn: "2026-10-14", href: "/", projectName: null, overdue: false },
      { key: "y", kind: "grant", title: "A", dueOn: "2026-10-14", href: "/", projectName: null, overdue: false },
      { key: "z", kind: "adoption", title: "C", dueOn: "2027-02-01", href: "/", projectName: null, overdue: false },
    ];
    const sorted = sortComingUp(entries);
    expect(sorted.map((entry) => entry.key)).toEqual(["y", "x", "z"]);
    expect(withinWindow(sorted, "2026-12-31").map((entry) => entry.key)).toEqual(["y", "x"]);
  });

  it("adds days across a year end", () => {
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
  });

  it("says in words when a source returned its cap, and says nothing otherwise", () => {
    expect(cappedSourcesSentence([])).toBeNull();
    expect(cappedSourcesSentence([{ label: "deliverables", shown: 10 }])).toBe(
      "More deliverables may be due than are shown here. Check My Work for additional items."
    );
  });

  describe("a project's next date", () => {
    // The dashboard reads overdue work and coming work separately, then finds the next date in both.
    const items = [
      item({ id: "missed", dueOn: "2026-10-01", isOverdue: true }),
      item({ id: "today", title: "Due today", dueOn: "2026-10-14" }),
      item({ id: "later", sourceId: "milestones", dueOn: "2026-10-20" }),
      item({ id: "evening", sourceId: "grant_decisions", block: "workspace_deadlines", projectId: "p2", dueOn: "2026-10-15T03:00:00+00:00" }),
      item({ id: "p2-later", projectId: "p2", dueOn: "2026-10-15" }),
      item({ id: "only-missed", projectId: "p3", dueOn: "2026-10-01", isOverdue: true }),
      item({ id: "no-project", projectId: null, dueOn: "2026-10-14" }),
    ];

    it("is the soonest one that has not passed, in any order they were read", () => {
      for (const read of [items, [...items].reverse()]) {
        const next = nextDateByProject(read, "UTC");
        expect(next.get("p1")).toMatchObject({ title: "Due today", dueOn: "2026-10-14" });
        expect([...next.keys()].sort()).toEqual(["p1", "p2"]);
      }
    });

    it("goes by the workspace's calendar", () => {
      // 8 p.m. Pacific on the 14th comes before the 15th; in Tokyo it is noon on the 15th.
      expect(nextDateByProject(items, "America/Los_Angeles").get("p2")?.dueOn).toBe("2026-10-14");
      expect(nextDateByProject(items, "Asia/Tokyo").get("p2")?.dueOn).toBe("2026-10-15");
    });

    it("keeps yesterday's date while a workspace with no time zone still counts it as due", () => {
      const open = item({ id: "still-open", dueOn: "2026-10-13", isOverdue: false });
      expect(nextDateByProject([...items, open], "UTC").get("p1")?.dueOn).toBe("2026-10-13");
    });
  });

  it("counts deadlines into calendar months from the start month", () => {
    const counts = deadlinesByMonth(
      [
        { key: "past", kind: "grant", title: "Past", dueOn: "2026-10-09", href: "/", projectName: null, overdue: true },
        { key: "a", kind: "grant", title: "A", dueOn: "2026-10-10", href: "/", projectName: null, overdue: false },
        { key: "b", kind: "invoice", title: "B", dueOn: "2026-10-30", href: "/", projectName: null, overdue: false },
        { key: "c", kind: "invoice", title: "C", dueOn: "2026-12-01", href: "/", projectName: null, overdue: false },
        { key: "d", kind: "invoice", title: "D", dueOn: "2027-03-01", href: "/", projectName: null, overdue: false },
      ],
      "2026-10-10",
      3
    );
    expect(counts.map((bucket) => [bucket.label, bucket.count])).toEqual([
      ["Oct", 2],
      ["Nov", 0],
      ["Dec", 1],
    ]);
  });
});
