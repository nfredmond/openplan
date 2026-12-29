import { describe, expect, it } from "vitest";

import {
  KIND_FILTERS,
  PURSUIT_KIND_LABELS,
  buildGrantsFilterHref,
  getOpportunityPriority,
  normalizeKindFilter,
  resolveOpportunityPursuitKind,
} from "@/lib/grants/page-helpers";

describe("grants registry kind filter", () => {
  it("normalizes only the known kinds, defaulting to all", () => {
    expect(KIND_FILTERS).toEqual(["all", "grant", "proposal"]);
    expect(normalizeKindFilter("proposal")).toBe("proposal");
    expect(normalizeKindFilter("grant")).toBe("grant");
    expect(normalizeKindFilter("rfp")).toBe("all");
    expect(normalizeKindFilter(undefined)).toBe("all");
  });

  it("labels the two kinds as an operator names them", () => {
    expect(PURSUIT_KIND_LABELS.grant).toBe("Grant application");
    expect(PURSUIT_KIND_LABELS.proposal).toBe("Proposal");
  });

  it("carries the kind through filter hrefs, omitting the default", () => {
    expect(buildGrantsFilterHref({ status: "all", decision: "all", kind: "proposal" })).toBe(
      "/grants?kind=proposal"
    );
    expect(buildGrantsFilterHref({ status: "open", decision: "pursue", kind: "proposal" })).toBe(
      "/grants?status=open&decision=pursue&kind=proposal"
    );
    expect(buildGrantsFilterHref({ status: "open", decision: "all", kind: "all" })).toBe(
      "/grants?status=open"
    );
    // Callers that predate the kind filter keep their exact old hrefs.
    expect(buildGrantsFilterHref({ status: "open", decision: "all" })).toBe("/grants?status=open");
  });

  it("resolves rows predating the pursuit migration as grants", () => {
    expect(resolveOpportunityPursuitKind({ pursuit_kind: "proposal" })).toBe("proposal");
    expect(resolveOpportunityPursuitKind({ pursuit_kind: "grant" })).toBe("grant");
    expect(resolveOpportunityPursuitKind({ pursuit_kind: null })).toBe("grant");
    expect(resolveOpportunityPursuitKind({})).toBe("grant");
  });
});

describe("grants registry order", () => {
  it("puts an overdue decision before closing, upcoming and awarded calls", () => {
    const now = Date.now();
    const row = { opportunity_status: "open", decision_state: "monitor", closes_at: null, decision_due_at: new Date(now - 86400000).toISOString() } as const;
    const soon = new Date(now + 86400000).toISOString();
    for (const other of [{ ...row, closes_at: soon, decision_due_at: null }, { ...row, decision_due_at: soon }, { ...row, awardRecorded: true }]) {
      expect(getOpportunityPriority(row)).toBeLessThan(getOpportunityPriority(other));
    }
  });

  it("puts a call decided as awarded after the calls still in play, whatever its status says", () => {
    const priority = (opportunity_status: "open" | "upcoming" | "awarded", decision_state: "monitor" | "pursue" | "awarded") =>
      getOpportunityPriority({ opportunity_status, decision_state, closes_at: null, decision_due_at: null });
    const awarded = priority("awarded", "awarded");
    expect(priority("open", "awarded")).toBe(awarded);
    expect(priority("upcoming", "awarded")).toBe(awarded);
    for (const live of [priority("open", "pursue"), priority("open", "monitor"), priority("upcoming", "monitor")]) {
      expect(live).toBeLessThan(awarded);
    }
  });
});
