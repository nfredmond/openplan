import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ role: { data: null, error: null } as { data: { role: string } | null; error: { message: string } | null } }));

const rows: Record<string, unknown> = {
  funding_opportunities: { data: { id: "op-1", workspace_id: "ws-1", project_id: "p-1", program_id: null, title: "Synthetic grant", pursuit_kind: "grant", expected_award_amount: null }, error: null },
  funding_awards: { data: [{ id: "award-1", title: "Synthetic award", funding_opportunity_id: "op-1" }], count: 1, error: null },
};
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) },
    from: (table: string) => {
      const result = () => (table === "workspace_members" ? state.role : rows[table]);
      const chain = { select: () => chain, eq: () => chain, order: async () => result(), maybeSingle: async () => result() };
      return chain;
    },
  }),
}));
vi.mock("@/components/projects/project-funding-award-creator", () => ({ ProjectFundingAwardCreator: () => <div data-testid="award-creator" /> }));
vi.mock("@/components/grants/award-condition-handoff", () => ({
  AwardConditionHandoff: ({ canWrite }: { canWrite: boolean }) => <div data-testid="handoff" data-can-write={String(canWrite)} />,
}));

import AwardConditionsPage from "@/app/(app)/grants/award-conditions/page";
import { ReaderWorkspacesProvider } from "@/components/workspaces/record-workspace-gate";

const open = async () => render(await AwardConditionsPage({ searchParams: Promise.resolve({ opportunityId: "op-1" }) }));

describe("award conditions, by role", () => {
  beforeEach(() => { state.role = { data: null, error: null }; });

  it.each([["member", true], ["viewer", false]] as const)("offers a %s the award form: %s", async (role, offered) => {
    state.role = { data: { role }, error: null };
    await open();
    expect(screen.getByTestId("handoff")).toHaveAttribute("data-can-write", String(offered));
    expect(screen.queryAllByTestId("award-creator")).toHaveLength(offered ? 1 : 0);
    expect(screen.queryAllByText("Your role has read-only access.")).toHaveLength(offered ? 0 : 1);
  });

  it("says so when the role cannot be read, and offers no form", async () => {
    state.role = { data: null, error: { message: "timeout" } };
    await open();
    expect(screen.getByText(/could not read your role in this workspace/)).toBeInTheDocument();
    expect(screen.queryByTestId("award-creator")).toBeNull();
    expect(screen.queryByText("Your role has read-only access.")).toBeNull();
  });

  it("waits behind the switch when the grant is in the reader's other workspace", async () => {
    state.role = { data: { role: "member" }, error: null };
    render(
      <ReaderWorkspacesProvider currentWorkspaceId="ws-2" workspaces={[{ id: "ws-1", name: "County" }, { id: "ws-2", name: "City" }]}>
        {await AwardConditionsPage({ searchParams: Promise.resolve({ opportunityId: "op-1" }) })}
      </ReaderWorkspacesProvider>,
    );
    expect(screen.getByRole("button", { name: "Open County" })).toBeInTheDocument();
    expect(screen.queryByTestId("award-creator")).toBeNull();
  });
});
