import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * POST /api/funding-awards needs programs.write. This page read the member's
 * role for the closure option only, so a viewer filled in "Record another
 * award" and was refused on submit, under a hint telling them to add one.
 */
type Result = { data: unknown; error: { message: string } | null; count?: number };
let tables: Record<string, Result> = {};

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) },
    from: (table: string) => {
      const result = tables[table] ?? { data: null, error: null };
      const query: Record<string, unknown> = {};
      for (const method of ["select", "eq", "order"]) query[method] = () => query;
      query.maybeSingle = async () => result;
      query.then = (resolve: (value: Result) => unknown) => Promise.resolve(result).then(resolve);
      return query;
    },
  }),
}));
vi.mock("@/components/grants/award-condition-handoff", () => ({
  AwardConditionHandoff: ({ title, canRecord }: { title: string; canRecord: boolean }) => <div data-testid="conditions">{title}: {canRecord ? "form" : "read only"}</div>,
}));
vi.mock("@/components/projects/project-funding-award-creator", () => ({
  ProjectFundingAwardCreator: () => <div data-testid="award-form" />,
}));

import AwardConditionsPage from "@/app/(app)/grants/award-conditions/page";

const opportunity = {
  id: "opportunity-1", workspace_id: "workspace-1", project_id: "project-1", program_id: null,
  title: "Safe Routes 2027", pursuit_kind: "grant", expected_award_amount: null,
};

beforeEach(() => {
  tables = {
    funding_opportunities: { data: opportunity, error: null },
    funding_awards: { data: [], count: 0, error: null },
    workspaces: { data: { time_zone: null, home_country_code: "US" }, error: null },
  };
});

async function renderFor(member: Result) {
  tables.workspace_members = member;
  render(await AwardConditionsPage({ searchParams: Promise.resolve({ opportunityId: opportunity.id }) }));
}

describe("the award conditions page offers the award form only to roles that can save one", () => {
  it("shows a member the form and where to add the missing award", async () => {
    await renderFor({ data: { role: "member" }, error: null });
    expect(screen.getByTestId("award-form")).toBeInTheDocument();
    expect(screen.getByText("No matching award exists yet. Add it below, then select the returned award here.")).toBeInTheDocument();
  });

  it.each([
    ["a viewer", { data: { role: "viewer" }, error: null }],
    ["a role that could not be read", { data: null, error: { message: "permission denied for table workspace_members" } }],
    ["a role the app does not know", { data: { role: "auditor" }, error: null }],
  ])("shows %s neither the form nor the hint to add one", async (_who, member) => {
    await renderFor(member);
    expect(screen.queryByTestId("award-form")).toBeNull();
    expect(screen.getByText("No matching award exists yet.")).toBeInTheDocument();
    expect(screen.queryByText(/Add it below/)).toBeNull();
    // The page itself still reads.
    expect(screen.getByText("Safe Routes 2027")).toBeInTheDocument();
  });

  // Walk defect 239: the conditions form was shown to every role.
  it.each([
    ["owner", "form"], ["admin", "form"], ["member", "form"], ["viewer", "read only"], ["auditor", "read only"],
  ])("gives a %s the saved award's conditions as %s", async (role, mode) => {
    tables.funding_awards = { data: [{ id: "award-1", title: "Crossing award", funding_opportunity_id: opportunity.id }], count: 1, error: null };
    await renderFor({ data: { role }, error: null });
    expect(screen.getByTestId("conditions")).toHaveTextContent(`Crossing award: ${mode}`);
  });

  it("gives a role that could not be read the conditions read only", async () => {
    tables.funding_awards = { data: [{ id: "award-1", title: "Crossing award", funding_opportunity_id: opportunity.id }], count: 1, error: null };
    await renderFor({ data: null, error: { message: "permission denied for table workspace_members" } });
    expect(screen.getByTestId("conditions")).toHaveTextContent("Crossing award: read only");
  });
});
