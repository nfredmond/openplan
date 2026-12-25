import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const awardMock = vi.fn();
const grantsMock = vi.fn();
const grantFilterMock = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) },
    from: (table: string) => {
      if (table === "funding_awards") {
        return { select: () => ({ eq: () => ({ maybeSingle: awardMock }) }) };
      }
      if (table !== "funding_opportunities") throw new Error(`Unexpected table: ${table}`);
      const chain = {
        select: () => chain,
        eq: (...args: unknown[]) => (grantFilterMock(...args), chain),
        order: () => grantsMock(),
      };
      return chain;
    },
  }),
}));
vi.mock("@/components/projects/project-funding-award-creator", () => ({ ProjectFundingAwardCreator: () => null }));
vi.mock("@/components/grants/award-condition-handoff", () => ({ AwardConditionHandoff: () => null }));

import AwardConditionsPage from "@/app/(app)/grants/award-conditions/page";

/** The page returns a server component for this state, so resolve it before rendering. */
async function renderUnlinkedAward() {
  const element = (await AwardConditionsPage({ searchParams: Promise.resolve({ awardId: "award-1" }) })) as unknown as {
    type: (props: unknown) => Promise<React.ReactElement>;
    props: unknown;
  };
  render(await element.type(element.props));
}

describe("award conditions for an award with no linked opportunity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    awardMock.mockResolvedValue({
      data: { id: "award-1", title: "Bridge award", project_id: "project-1", funding_opportunity_id: null },
      error: null,
    });
  });

  it("offers the project's own grants and keeps the award selected", async () => {
    grantsMock.mockResolvedValue({ data: [{ id: "grant-1", title: "Bridge program 2026" }], error: null });
    await renderUnlinkedAward();
    expect(screen.getByRole("link", { name: "Bridge program 2026" })).toHaveAttribute(
      "href",
      "/grants/award-conditions?opportunityId=grant-1&awardId=award-1"
    );
    expect(grantFilterMock.mock.calls).toEqual([
      ["project_id", "project-1"],
      ["pursuit_kind", "grant"],
    ]);
  });

  it("points to adding a grant when the project has none", async () => {
    grantsMock.mockResolvedValue({ data: [], error: null });
    await renderUnlinkedAward();
    expect(screen.getByRole("link", { name: "Add the grant opportunity first" })).toHaveAttribute(
      "href",
      "/grants?tab=gaps#grants-opportunity-creator"
    );
  });

  it("does not call a failed read an empty project", async () => {
    grantsMock.mockResolvedValue({ data: null, error: { message: "read denied" } });
    await renderUnlinkedAward();
    expect(screen.getByText(/could not be read/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Add the grant opportunity first" })).toBeNull();
  });
});
