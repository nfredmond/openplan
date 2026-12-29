import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/components/programs/funding-opportunity-decision-controls", () => ({ FundingOpportunityDecisionControls: () => null }));
vi.mock("@/components/grants/funding-opportunity-application-workspace", () => ({ FundingOpportunityApplicationWorkspace: () => null }));
vi.mock("@/components/grants/funding-opportunity-narrative-draft-panel", () => ({ FundingOpportunityNarrativeDraftPanel: () => null }));

import { GrantsOpportunityRegistryCard } from "@/components/grants/grants-opportunity-registry-card";
import { getOpportunityPriority, isOpportunityClosingSoon, type FundingOpportunityRow } from "@/lib/grants/page-helpers";
import { buildProjectFundingSnapshot } from "@/lib/projects/funding";

/**
 * A planner recorded an award. The call kept its "Closing soon" badge, stayed
 * first in the list above the open calls, and was the only call in the
 * "Closing in 14 days" figure. Only the closing date was read. Closing soon is
 * a prompt to apply in time, so it asks whether anyone could still apply.
 */

const NOW = new Date("2027-01-10T12:00:00Z");
const inDays = (days: number) => new Date(NOW.getTime() + days * 86400000).toISOString();

type Facts = Pick<FundingOpportunityRow, "opportunity_status" | "decision_state" | "closes_at" | "has_source_backed_issuance">;
const call = (facts: Partial<Facts> = {}): Facts => ({
  opportunity_status: "open",
  decision_state: "pursue",
  closes_at: inDays(5),
  has_source_backed_issuance: false,
  ...facts,
});

describe("closing soon", () => {
  it("is a call still watched or pursued that closes within 14 days", () => {
    expect(isOpportunityClosingSoon(call(), NOW)).toBe(true);
    expect(isOpportunityClosingSoon(call({ decision_state: "monitor" }), NOW)).toBe(true);
    expect(isOpportunityClosingSoon(call({ opportunity_status: "upcoming", decision_state: "monitor" }), NOW)).toBe(true);
    expect(isOpportunityClosingSoon(call({ closes_at: inDays(14) }), NOW)).toBe(true);
    // A database that predates the award notice flag still counts its calls.
    expect(isOpportunityClosingSoon(call({ has_source_backed_issuance: undefined }), NOW)).toBe(true);
  });

  it("is not a call that has been awarded, by decision, status or stored notice", () => {
    expect(isOpportunityClosingSoon(call({ decision_state: "awarded" }), NOW)).toBe(false);
    expect(isOpportunityClosingSoon(call({ opportunity_status: "awarded" }), NOW)).toBe(false);
    expect(isOpportunityClosingSoon(call({ opportunity_status: "awarded", decision_state: "awarded" }), NOW)).toBe(false);
    expect(isOpportunityClosingSoon(call({ has_source_backed_issuance: true }), NOW)).toBe(false);
  });

  it("stops prompting for a recorded award without claiming that a notice was filed", () => {
    const opportunity = { ...call(), awardRecorded: true, decision_due_at: null, expected_award_amount: 500 };
    expect(isOpportunityClosingSoon(opportunity, NOW)).toBe(false);
    const snapshot = buildProjectFundingSnapshot({ profile: null, opportunities: [opportunity], awards: [] });
    expect(snapshot.likelyFundingAmount).toBe(0);
    expect(snapshot.closingSoonOpportunityCount).toBe(0);
  });

  it("is not a call with nothing left to send in", () => {
    for (const decision_state of ["under_review", "denied", "skip"] as const) {
      expect(isOpportunityClosingSoon(call({ decision_state }), NOW), decision_state).toBe(false);
    }
    for (const opportunity_status of ["closed", "archived"] as const) {
      expect(isOpportunityClosingSoon(call({ opportunity_status }), NOW), opportunity_status).toBe(false);
    }
  });

  it("still reads the date", () => {
    expect(isOpportunityClosingSoon(call({ closes_at: inDays(15) }), NOW)).toBe(false);
    expect(isOpportunityClosingSoon(call({ closes_at: inDays(-1) }), NOW)).toBe(false);
    expect(isOpportunityClosingSoon(call({ closes_at: null }), NOW)).toBe(false);
    expect(isOpportunityClosingSoon(call({ closes_at: "not a date" }), NOW)).toBe(false);
  });
});

describe("where closing soon shows", () => {
  const soon = new Date(Date.now() + 5 * 86400000).toISOString();

  it("lists an awarded call after the open ones, however near its closing date", () => {
    const priority = (facts: Partial<Facts>) => getOpportunityPriority({ ...call({ closes_at: soon, ...facts }), decision_due_at: null });
    const awarded = priority({ opportunity_status: "awarded", decision_state: "awarded" });
    expect(priority({})).toBe(0);
    expect(awarded).toBeGreaterThan(priority({ closes_at: null }));
    expect(awarded).toBeGreaterThan(priority({ closes_at: null, decision_state: "monitor" }));
    expect(priority({ decision_state: "awarded" })).toBe(awarded);
  });

  function card(facts: Partial<Facts>) {
    const opportunity = {
      id: "op-1", workspace_id: "ws-1", program_id: null, project_id: null, title: "Carbon reduction call",
      agency_name: null, owner_label: null, cadence_label: null, expected_award_amount: null, opens_at: null,
      decision_due_at: null, fit_notes: null, readiness_notes: null, decision_rationale: null, decided_at: null,
      summary: null, updated_at: "2027-01-01T00:00:00Z", created_at: "2027-01-01T00:00:00Z", program: null, project: null,
      ...call({ closes_at: soon, ...facts }),
    } as unknown as Parameters<typeof GrantsOpportunityRegistryCard>[0]["opportunity"];
    return render(
      <GrantsOpportunityRegistryCard opportunity={opportunity} activeFocusedOpportunityId={null} projectGrantModelingEvidence={null} />
    );
  }

  it("badges a pursued call and not an awarded one", () => {
    const pursued = card({});
    expect(screen.getByText("Closing soon")).toBeInTheDocument();
    pursued.unmount();
    card({ opportunity_status: "awarded", decision_state: "awarded" });
    expect(screen.queryByText("Closing soon")).toBeNull();
  });

  it("counts the same calls in a project's funding snapshot", () => {
    const row = (id: string, facts: Partial<Facts>) => ({
      id, title: id, expected_award_amount: null, updated_at: null, ...call({ closes_at: soon, ...facts }),
    });
    const snapshot = buildProjectFundingSnapshot({
      profile: null,
      awards: [],
      opportunities: [
        row("pursued", {}),
        row("awarded", { opportunity_status: "awarded", decision_state: "awarded" }),
        row("denied", { decision_state: "denied" }),
      ] as never,
      invoices: [],
    });
    expect(snapshot.closingSoonOpportunityCount).toBe(1);
  });

  it("counts a report's calls by the awards it was given, and leaves archived calls out", () => {
    const row = (id: string, facts: Partial<Facts> = {}) => ({ id, expected_award_amount: 100, ...call({ closes_at: soon, ...facts }) });
    const opportunities = [row("won"), row("mine"), row("old", { opportunity_status: "archived" }), row("noticed", { has_source_backed_issuance: true })];
    const awards = [{ id: "award", funding_opportunity_id: "won", awarded_amount: 100 }];
    const counts = { openOpportunityCount: 1, pursuedOpportunityCount: 1, closingSoonOpportunityCount: 1, awardedOpportunityCount: 2, opportunityCount: 4 };
    expect(buildProjectFundingSnapshot({ profile: null, awards, opportunities })).toMatchObject({ ...counts, likelyFundingAmount: 100 });
    // An award with saved conditions takes its own path through the totals, and counts the same calls.
    const managed = [{ ...awards[0], latest_handoff_revision_id: "revision" }];
    expect(buildProjectFundingSnapshot({ profile: null, awards: managed, opportunities })).toMatchObject(counts);
  });
});
