import { cloneElement } from "react";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const awardMock = vi.fn();
const grantsMock = vi.fn();
const grantFilterMock = vi.fn();
const grantMock = vi.fn();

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
        maybeSingle: () => grantMock(),
      };
      return chain;
    },
  }),
}));
vi.mock("@/components/projects/project-funding-award-creator", () => ({ ProjectFundingAwardCreator: () => null }));
vi.mock("@/components/grants/award-condition-handoff", () => ({ AwardConditionHandoff: () => null }));

import AwardConditionsPage from "@/app/(app)/grants/award-conditions/page";

/** The page returns a server component inside the workspace gate for this state, so resolve it before rendering. */
async function renderUnlinkedAward() {
  const gate = (await AwardConditionsPage({ searchParams: Promise.resolve({ awardId: "award-1" }) })) as React.ReactElement<{
    children: React.ReactElement;
  }>;
  const inner = gate.props.children as unknown as { type: (props: unknown) => Promise<React.ReactElement>; props: unknown };
  render(cloneElement(gate, {}, await inner.type(inner.props)));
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

describe("award conditions when the record cannot be shown", () => {
  const open = async (params: { awardId?: string; opportunityId?: string }) =>
    render(await AwardConditionsPage({ searchParams: Promise.resolve(params) }));

  beforeEach(() => vi.clearAllMocks());

  it("says an award could not be read instead of asking which grant to open", async () => {
    awardMock.mockResolvedValue({ data: null, error: { message: "read denied" } });
    await open({ awardId: "award-1" });
    expect(screen.getByText(/This award could not be read/)).toBeInTheDocument();
  });

  it.each([
    ["a failed read", { data: null, error: { message: "read denied" } }, /This grant could not be read/],
    ["a missing grant", { data: null, error: null }, /This grant was not found/],
    ["a grant with no project", { data: { id: "grant-1", pursuit_kind: "grant", project_id: null }, error: null }, /Link this grant to a project first/],
  ])("tells %s apart", async (_name, result, text) => {
    grantMock.mockResolvedValue(result);
    await open({ opportunityId: "grant-1" });
    expect(screen.getByText(text)).toBeInTheDocument();
  });
});
