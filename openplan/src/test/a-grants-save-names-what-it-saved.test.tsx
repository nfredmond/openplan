import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, replace }) }));

import { GRANTS_TABS } from "@/app/(app)/grants/_tabs";
import { GrantsAwardConversionSection } from "@/components/grants/grants-award-conversion-section";
import { GrantsFundingNeedEditorSection } from "@/components/grants/grants-funding-need-editor-section";
import { GrantsSavedNotice } from "@/components/grants/grants-saved-notice";
import { buildGrantsAwardSavedHref, buildGrantsFundingNeedSavedHref } from "@/lib/operations/grants-links";
import { pageTabForAnchor } from "@/lib/ui/page-tabs";

/*
  A saved item leaves its form's list in Grants, so the form went, its message
  went with it, and the page could pick another tab. The planner was left at
  the top of Grants with no word of what had been saved.
*/

type Opportunity = Parameters<typeof GrantsAwardConversionSection>[0]["awardedOpportunitiesMissingRecords"][number];

const opportunity = {
  id: "opportunity-1",
  title: "Safe Routes 2026",
  summary: null,
  expected_award_amount: 250000,
  updated_at: "2026-12-01T18:00:00Z",
  decision_state: "awarded",
  agency_name: "State DOT",
  program: null,
  project: { id: "project-1", name: "Main Street crossings" },
} as unknown as Opportunity;

const need = (id: string, name: string) => (
  <GrantsFundingNeedEditorSection
    fundingNeedEditorProject={{ project: { id, name }, opportunityCount: 1, localMatchNeedAmount: 0, notes: null }}
    fundingNeedAnchorProjectsCount={2}
    activeFocusedProjectId={null}
  />
);

function answer(body: unknown) {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => body }));
}

beforeEach(() => {
  refresh.mockReset();
  replace.mockReset();
});

describe("a Grants save names what it saved", () => {
  it("goes to the notice for the award it just recorded", async () => {
    answer({ awardId: "award-9" });
    render(
      <GrantsAwardConversionSection
        awardedOpportunitiesMissingRecords={[opportunity]}
        awardConversionOpportunity={opportunity}
        activeFocusedOpportunityId="opportunity-1"
        awardCommandCallout={null}
        canWriteGrants
        workspaceCalendar={null}
      />
    );
    fireEvent.click(screen.getByTestId("funding-award-creator-open"));
    for (let step = 0; step < 2; step += 1) fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save the award" }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/grants?tab=awards&savedAwardId=award-9#grants-award-saved"));
    // Grants is slow to load and the button is live again: say it now, or a second award gets recorded.
    expect(screen.getByTestId("funding-award-saved")).toHaveTextContent("Safe Routes 2026 award saved.");
  });

  it("goes to the notice for the funding need it just saved", async () => {
    answer({});
    render(need("project-1", "Main Street crossings"));
    fireEvent.change(screen.getByLabelText("Funding need"), { target: { value: "2500000" } });
    fireEvent.click(screen.getByRole("button", { name: /Save funding profile/ }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/grants?tab=gaps&savedNeedProjectId=project-1#grants-need-saved"));
    expect(screen.getByRole("status")).toHaveTextContent("Funding profile saved.");
  });

  it("does not carry one project's typed need into the next project's form", () => {
    const { rerender } = render(need("project-1", "Main Street crossings"));
    fireEvent.change(screen.getByLabelText("Funding need"), { target: { value: "2500000" } });
    rerender(need("project-2", "River Trail"));
    expect(screen.getByLabelText("Funding need")).toHaveValue("");
  });

  it("links to an anchor the named tab holds", () => {
    for (const href of [buildGrantsAwardSavedHref("a"), buildGrantsFundingNeedSavedHref("p")]) {
      const url = new URL(href, "https://example.test");
      expect(pageTabForAnchor(GRANTS_TABS, url.hash)).toBe(url.searchParams.get("tab"));
    }
  });

  it("takes the focus, again for a second save", () => {
    const notice = (savedId: string) => (
      <>
        <button type="button">Elsewhere</button>
        <GrantsSavedNotice id="grants-award-saved" savedId={savedId} title="Award saved." detail="$1.00." href="/grants" linkLabel="See the award" />
      </>
    );
    const { rerender } = render(notice("award-1"));
    expect(screen.getByRole("status")).toHaveFocus();
    screen.getByRole("button", { name: "Elsewhere" }).focus();
    rerender(notice("award-2"));
    expect(screen.getByRole("status")).toHaveFocus();
  });
});
