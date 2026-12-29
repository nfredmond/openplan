import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refreshMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    refresh: refreshMock,
  }),
}));

import { FundingOpportunityDecisionControls } from "@/components/programs/funding-opportunity-decision-controls";

describe("FundingOpportunityDecisionControls", () => {
  beforeEach(() => {
    refreshMock.mockReset();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("surfaces modeling-backed guidance and inserts support into editable decision fields", () => {
    render(
      <FundingOpportunityDecisionControls
        opportunityId="opp-1"
        initialDecisionState="monitor"
        initialReadinessNotes="Need local match confirmation."
        initialDecisionRationale=""
        modelingSupport={{
          title: "Mobility Grant Packet",
          summary:
            "Mobility Grant Packet carries current comparison-backed planning support with ready saved comparisons and visible indicator deltas. 3 indicator deltas are already summarized. Treat it as planning support only, not proof of award likelihood or a replacement for funding-source review.",
          readinessNoteSuggestion:
            "Recommended next action: advance this opportunity to pursue now because the modeling support in Mobility Grant Packet appears decision-ready. 1 saved comparison · 1 ready. Treat it as planning support only, not proof of award likelihood or a replacement for funding-source review.",
          decisionRationaleSuggestion:
            "Advance this opportunity to pursue now because Mobility Grant Packet appears decision-ready as planning support for prioritization. 1 saved comparison · 1 ready. Treat it as planning support only, not proof of award likelihood or a replacement for funding-source review.",
          recommendedNextActionTitle: "Advance to pursue now",
          recommendedNextActionSummary:
            "Mobility Grant Packet appears decision-ready, so staff can advance this opportunity to pursue now while the packet is current. Treat it as planning support only, not proof of award likelihood or a replacement for funding-source review.",
          recommendedDecisionState: "pursue",
        }}
      />
    );

    expect(screen.getByText("Modeling-aware decision support")).toBeInTheDocument();
    expect(screen.getByText("Recommended next action")).toBeInTheDocument();
    expect(screen.getByText("Advance to pursue now")).toBeInTheDocument();
    expect(
      screen.getAllByText(/planning support only, not proof of award likelihood/i).length
    ).toBeGreaterThan(0);

    const applyRecommendationButton = screen.getByRole("button", {
      name: /Set decision to Pursue/i,
    });
    fireEvent.click(applyRecommendationButton);
    expect(screen.getByLabelText("Decision state")).toHaveValue("pursue");
    expect(
      screen.getByRole("button", { name: /Decision already set to Pursue/i })
    ).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: /Use in readiness notes/i }));
    fireEvent.click(screen.getByRole("button", { name: /Use in rationale/i }));

    expect(screen.getByLabelText("Readiness notes")).toHaveValue(
      "Need local match confirmation.\n\nRecommended next action: advance this opportunity to pursue now because the modeling support in Mobility Grant Packet appears decision-ready. 1 saved comparison · 1 ready. Treat it as planning support only, not proof of award likelihood or a replacement for funding-source review."
    );
    expect(screen.getByLabelText("Decision rationale")).toHaveValue(
      "Advance this opportunity to pursue now because Mobility Grant Packet appears decision-ready as planning support for prioritization. 1 saved comparison · 1 ready. Treat it as planning support only, not proof of award likelihood or a replacement for funding-source review."
    );

    fireEvent.click(screen.getByRole("button", { name: /Use in rationale/i }));
    expect(screen.getByLabelText("Decision rationale")).toHaveValue(
      "Advance this opportunity to pursue now because Mobility Grant Packet appears decision-ready as planning support for prioritization. 1 saved comparison · 1 ready. Treat it as planning support only, not proof of award likelihood or a replacement for funding-source review."
    );
  });

  // With Awarded saved, the panel still said "Keep monitoring or add support
  // first" and offered "Set decision to Monitor".
  describe("modeling advice once the pursue-or-skip call is behind", () => {
    const support = {
      title: "Modeling posture",
      summary: "No visible modeling-backed packet is linked yet.",
      readinessNoteSuggestion: "Keep this opportunity in monitor posture.",
      decisionRationaleSuggestion: "Stay in monitor posture.",
      recommendedNextActionTitle: "Keep monitoring or add support first",
      recommendedNextActionSummary: "Add support before relying on modeling language.",
      recommendedDecisionState: "monitor" as const,
    };
    const mount = (state: "monitor" | "pursue" | "under_review" | "awarded" | "denied" | "skip") =>
      render(<FundingOpportunityDecisionControls opportunityId="opp-1" initialDecisionState={state} modelingSupport={support} />);
    const advice = () => screen.queryByText("Keep monitoring or add support first");

    it.each(["under_review", "awarded", "denied"] as const)("gives none for a decision saved as %s", (state) => {
      mount(state);
      expect(advice()).toBeNull();
      expect(screen.queryByText("Modeling-aware decision support")).toBeNull();
      expect(screen.queryByRole("button", { name: /Set decision to/ })).toBeNull();
      expect(screen.queryByRole("button", { name: /Use in/ })).toBeNull();
      // The decision itself can still be changed and saved.
      expect(screen.getByLabelText("Decision state")).toHaveValue(state);
      expect(screen.getByRole("button", { name: "Save decision" })).toBeEnabled();
    });

    it.each(["monitor", "pursue", "skip"] as const)("still gives it while the decision is %s", (state) => {
      mount(state);
      expect(advice()).toBeInTheDocument();
    });

    it("follows the decision as the planner changes it", () => {
      mount("awarded");
      fireEvent.change(screen.getByLabelText("Decision state"), { target: { value: "pursue" } });
      expect(screen.getByRole("button", { name: "Set decision to Monitor" })).toBeEnabled();
      fireEvent.change(screen.getByLabelText("Decision state"), { target: { value: "awarded" } });
      expect(advice()).toBeNull();
    });
  });

  const AWARD_HREF = "/grants?focusOpportunityId=opp-1#grants-award-conversion-composer";

  function mountWithSaves(...statuses: string[]) {
    const transport = vi.fn();
    for (const status of statuses) {
      transport.mockResolvedValueOnce({ ok: true, json: async () => ({ opportunity: { opportunity_status: status } }) });
    }
    vi.stubGlobal("fetch", transport);
    return { transport, body: (call: number) => JSON.parse(transport.mock.calls[call][1].body) };
  }
  async function saveDecision(value: string) {
    fireEvent.change(screen.getByLabelText("Decision state"), { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: "Save decision" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save decision" })).toBeEnabled());
  }

  it("marks the call awarded once, then links to recording the award", async () => {
    const { body } = mountWithSaves("awarded", "closed", "awarded");
    render(<FundingOpportunityDecisionControls opportunityId="opp-1" initialDecisionState="pursue" awardHref={AWARD_HREF} />);
    expect(screen.queryByRole("link", { name: "Record the award" })).toBeNull();

    await saveDecision("awarded");
    expect(body(0)).toMatchObject({ decisionState: "awarded", status: "awarded" });
    expect(screen.getByRole("link", { name: "Record the award" })).toHaveAttribute("href", AWARD_HREF);

    // The planner has since closed the call. Saving notes must not mark it awarded again.
    fireEvent.change(screen.getByLabelText("Fit notes"), { target: { value: "Award letter filed." } });
    await saveDecision("awarded");
    expect(body(1)).toEqual({ fitNotes: "Award letter filed." });

    // Undoing the decision leaves the status alone and says where to change it.
    await saveDecision("denied");
    expect(body(2)).not.toHaveProperty("status");
    expect(screen.getByRole("status")).toHaveTextContent("The status is still Awarded.");
    expect(screen.queryByRole("link", { name: "Record the award" })).toBeNull();
  });

  it("sends no status for any other decision", async () => {
    const { body } = mountWithSaves("upcoming");
    render(<FundingOpportunityDecisionControls opportunityId="opp-1" initialDecisionState="monitor" awardHref={AWARD_HREF} />);
    await saveDecision("pursue");
    expect(body(0)).not.toHaveProperty("status");
    expect(screen.getByRole("status")).toHaveTextContent(/^Funding decision saved\.$/);
  });

  it("keeps the award link for a decision already saved, unless an award record exists", () => {
    const { rerender } = render(
      <FundingOpportunityDecisionControls opportunityId="opp-1" initialDecisionState="awarded" awardHref={AWARD_HREF} />
    );
    expect(screen.getByRole("link", { name: "Record the award" })).toBeInTheDocument();
    rerender(<FundingOpportunityDecisionControls opportunityId="opp-1" initialDecisionState="awarded" awardHref={null} />);
    expect(screen.queryByRole("link", { name: "Record the award" })).toBeNull();
  });
});
