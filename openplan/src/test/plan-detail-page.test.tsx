import { cleanup, render, screen } from "@testing-library/react";
import type { ComponentPropsWithoutRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { pagingFake } from "./helpers/paging-fake";

/**
 * A FAILED READ MAY NOT BE RENDERED AS AN ANSWER — plan detail page.
 *
 * A failed query can return the same null data as an empty result. Calling
 * that an absence could cause a planner to redo completed work.
 *
 * The tests below drive the REAL page component with the REAL loading code and
 * only the Supabase client doubled, because a test that stubs the loader tests
 * the renderer. Each failing-read case asserts three things: the false absence
 * sentence is GONE, the disclosure is PRESENT, and — the assertion that makes
 * the other two mean anything — the ordinary empty state still appears when the
 * read succeeds and there is genuinely nothing.
 */

const createClientMock = vi.fn();
const notFoundMock = vi.fn(() => {
  throw new Error("notFound");
});
const redirectMock = vi.fn((..._args: unknown[]) => {
  throw new Error("redirect");
});

const authGetUserMock = vi.fn();
const loadWorkspaceOperationsSummaryForWorkspaceMock = vi.fn();

const planMaybeSingleMock = vi.fn();
const planEqMock = vi.fn((column: string) => {
  if (column === "id") return { maybeSingle: planMaybeSingleMock };
  throw new Error(`Unexpected plans eq column: ${column}`);
});
const plansSelectMock = vi.fn(() => ({ eq: planEqMock }));

const projectsWorkspaceOrderMock = vi.fn();
const projectsMaybeSingleMock = vi.fn();
const projectsInMock = vi.fn();
const projectsEqMock = vi.fn((column: string) => {
  if (column === "workspace_id") return { order: projectsWorkspaceOrderMock };
  if (column === "id") return { maybeSingle: projectsMaybeSingleMock };
  throw new Error(`Unexpected projects eq column: ${column}`);
});
const projectsSelectMock = vi.fn(() => ({ eq: projectsEqMock, in: projectsInMock }));

const planLinksEqMock = vi.fn();
const planLinksSelectMock = vi.fn(() => ({ eq: planLinksEqMock }));

const scenariosProjectOrderMock = vi.fn();
const scenariosInMock = vi.fn();
const scenariosEqMock = vi.fn((column: string) => {
  if (column === "project_id") return { order: scenariosProjectOrderMock };
  throw new Error(`Unexpected scenario_sets eq column: ${column}`);
});
const scenariosSelectMock = vi.fn(() => ({ eq: scenariosEqMock, in: scenariosInMock }));

const campaignsProjectOrderMock = vi.fn();
const campaignsInMock = vi.fn();
const campaignsEqMock = vi.fn((column: string) => {
  if (column === "project_id") return { order: campaignsProjectOrderMock };
  throw new Error(`Unexpected engagement_campaigns eq column: ${column}`);
});
const campaignsSelectMock = vi.fn(() => ({ eq: campaignsEqMock, in: campaignsInMock }));

const reportsProjectOrderMock = vi.fn();
const reportsInMock = vi.fn();
const reportsEqMock = vi.fn((column: string) => {
  if (column === "project_id") return { order: reportsProjectOrderMock };
  throw new Error(`Unexpected reports eq column: ${column}`);
});
const reportsSelectMock = vi.fn(() => ({ eq: reportsEqMock, in: reportsInMock }));

const modelsProjectOrderMock = vi.fn();
const modelsInMock = vi.fn();
const modelsEqMock = vi.fn((column: string) => {
  if (column === "project_id") return { order: modelsProjectOrderMock };
  throw new Error(`Unexpected models eq column: ${column}`);
});
const modelsSelectMock = vi.fn(() => ({ eq: modelsEqMock, in: modelsInMock }));

/** `.eq("link_type", "plan").eq("linked_id", planId)` — two chained eq calls. */
const modelLinksLinkedIdEqMock = vi.fn();
const modelLinksInMock = vi.fn();
const modelLinksEqMock = vi.fn((column: string) => {
  if (column === "link_type") return { eq: modelLinksLinkedIdEqMock };
  throw new Error(`Unexpected model_links eq column: ${column}`);
});
const modelLinksSelectMock = vi.fn(() => ({ eq: modelLinksEqMock, in: modelLinksInMock }));

const scenarioEntriesInMock = vi.fn();
const scenarioEntriesSelectMock = vi.fn(() => ({ in: scenarioEntriesInMock }));
const engagementCategoriesInMock = vi.fn();
const engagementCategoriesSelectMock = vi.fn(() => ({ in: engagementCategoriesInMock }));
// Paged, through a fake that slices like PostgREST and holds its 1,000-row cap.
const engagementItemsInMock = vi.fn();
const engagementItemsPaging = pagingFake(() => engagementItemsInMock(), { serverCap: 1000 });
const engagementItemsSelectMock = vi.fn((...args: unknown[]) => {
  engagementItemsPaging.calls.push(["select", ...args]);
  return engagementItemsPaging.chain;
});
const reportRunsInMock = vi.fn();
const reportRunsSelectMock = vi.fn(() => ({ in: reportRunsInMock }));
const reportSectionsInMock = vi.fn();
const reportSectionsSelectMock = vi.fn(() => ({ in: reportSectionsInMock }));
const reportArtifactsInMock = vi.fn();
const reportArtifactsSelectMock = vi.fn(() => ({ in: reportArtifactsInMock }));

const memberRoleMock = vi.fn();
const memberSelectMock = vi.fn(() => ({ eq: () => ({ eq: () => ({ maybeSingle: memberRoleMock }) }) }));

const selectByTable: Record<string, ReturnType<typeof vi.fn>> = {
  workspace_members: memberSelectMock,
  plans: plansSelectMock,
  projects: projectsSelectMock,
  plan_links: planLinksSelectMock,
  scenario_sets: scenariosSelectMock,
  engagement_campaigns: campaignsSelectMock,
  reports: reportsSelectMock,
  models: modelsSelectMock,
  model_links: modelLinksSelectMock,
  scenario_entries: scenarioEntriesSelectMock,
  engagement_categories: engagementCategoriesSelectMock,
  engagement_items: engagementItemsSelectMock,
  report_runs: reportRunsSelectMock,
  report_sections: reportSectionsSelectMock,
  report_artifacts: reportArtifactsSelectMock,
};

const fromMock = vi.fn((table: string) => {
  const select = selectByTable[table];
  if (!select) throw new Error(`Unexpected table: ${table}`);
  return { select };
});

// Only the open tab is rendered, so each test must open the tab that holds what it checks.
vi.mock("@/components/ui/page-tab-panel", () => import("@/test/helpers/open-tab-only"));

vi.mock("next/navigation", () => ({
  notFound: () => notFoundMock(),
  redirect: (...args: unknown[]) => redirectMock(...args),
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: ComponentPropsWithoutRef<"a"> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: (...args: unknown[]) => createClientMock(...args),
}));

vi.mock("@/lib/operations/workspace-summary", async () => {
  const actual = await vi.importActual<typeof import("@/lib/operations/workspace-summary")>(
    "@/lib/operations/workspace-summary"
  );

  return {
    ...actual,
    loadWorkspaceOperationsSummaryForWorkspace: (...args: unknown[]) =>
      loadWorkspaceOperationsSummaryForWorkspaceMock(...args),
  };
});

vi.mock("@/components/plans/plan-detail-controls", () => ({
  PlanDetailControls: () => <div data-testid="plan-detail-controls" />,
}));

vi.mock("@/components/operations/workspace-runtime-cue", () => ({
  WorkspaceRuntimeCue: () => <div data-testid="workspace-runtime-cue" />,
}));

import PlanDetailPage from "@/app/(app)/plans/[planId]/page";

/**
 * The page is URL-tabbed and this file renders only the open tab (`helpers/open-tab-only`), so every
 * render names the tab whose content it asserts on. "linked" holds the linked
 * projects, scenarios, campaigns, reports, supporting models and explicit plan
 * links; "overview" holds the readiness basis and the linkage ledger. The
 * page-level disclosure sits above the tab strip and shows on every tab.
 */
type PlanTab = "overview" | "linked" | "edit";

async function renderPage(tab?: PlanTab) {
  render(
    await PlanDetailPage({
      params: Promise.resolve({ planId: "74000000-0000-4000-8000-000000000001" }),
      searchParams: Promise.resolve(tab ? { tab } : {}),
    })
  );
}

const EMPTY = { data: [], error: null };

describe("PlanDetailPage — a failed read may not be rendered as an answer", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    authGetUserMock.mockResolvedValue({ data: { user: { id: "user-1" } } });
    memberRoleMock.mockResolvedValue({ data: { role: "member" }, error: null });

    planMaybeSingleMock.mockResolvedValue({
      data: {
        id: "74000000-0000-4000-8000-000000000001",
        workspace_id: "workspace-1",
        project_id: "project-1",
        title: "Downtown Corridor Plan",
        plan_type: "corridor_plan",
        status: "active",
        geography_label: "Study area",
        horizon_year: 2045,
        summary: "Corridor access and safety.",
        created_at: "2026-03-28T18:00:00.000Z",
        updated_at: "2026-03-28T21:10:00.000Z",
      },
      error: null,
    });

    projectsWorkspaceOrderMock.mockResolvedValue({
      data: [{ id: "project-1", name: "Downtown Mobility" }],
      error: null,
    });
    projectsMaybeSingleMock.mockResolvedValue({
      data: {
        id: "project-1",
        workspace_id: "workspace-1",
        name: "Downtown Mobility",
        summary: "Corridor safety and access.",
        status: "active",
        plan_type: "corridor_plan",
        delivery_phase: "analysis",
        updated_at: "2026-03-28T20:00:00.000Z",
      },
      error: null,
    });
    projectsInMock.mockResolvedValue(EMPTY);

    planLinksEqMock.mockResolvedValue(EMPTY);
    scenariosProjectOrderMock.mockResolvedValue(EMPTY);
    scenariosInMock.mockResolvedValue(EMPTY);
    campaignsProjectOrderMock.mockResolvedValue(EMPTY);
    campaignsInMock.mockResolvedValue(EMPTY);
    reportsProjectOrderMock.mockResolvedValue(EMPTY);
    reportsInMock.mockResolvedValue(EMPTY);
    modelsProjectOrderMock.mockResolvedValue(EMPTY);
    modelsInMock.mockResolvedValue(EMPTY);
    modelLinksLinkedIdEqMock.mockResolvedValue(EMPTY);
    modelLinksInMock.mockResolvedValue(EMPTY);
    scenarioEntriesInMock.mockResolvedValue(EMPTY);
    engagementCategoriesInMock.mockResolvedValue(EMPTY);
    engagementItemsInMock.mockResolvedValue(EMPTY);
    engagementItemsPaging.reset();
    reportRunsInMock.mockResolvedValue(EMPTY);
    reportSectionsInMock.mockResolvedValue(EMPTY);
    reportArtifactsInMock.mockResolvedValue(EMPTY);

    loadWorkspaceOperationsSummaryForWorkspaceMock.mockResolvedValue({
      nextCommand: null,
      nextActions: [],
      commandQueue: [],
      fullCommandQueue: [],
    });

    createClientMock.mockResolvedValue({ auth: { getUser: authGetUserMock }, from: fromMock });
  });

  it("offers the edit tab to a member", async () => {
    await renderPage("edit");

    expect(screen.getByTestId("plan-detail-controls")).toBeInTheDocument();
    expect(screen.queryByText("Your role has read-only access.")).not.toBeInTheDocument();
  });

  it("leaves the edit tab out for a read-only member, even when the address asks for it", async () => {
    memberRoleMock.mockResolvedValue({ data: { role: "viewer" }, error: null });

    await renderPage("edit");

    expect(screen.queryByTestId("plan-detail-controls")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /edit/i })).not.toBeInTheDocument();
    expect(screen.getAllByText("Your role has read-only access.")).toHaveLength(1);
  });

  it("offers no edit tab and says why when the role could not be read", async () => {
    memberRoleMock.mockResolvedValue({ data: null, error: { message: "connection reset" } });

    await renderPage("edit");

    expect(screen.queryByTestId("plan-detail-controls")).not.toBeInTheDocument();
    expect(screen.getByText(/your role in this workspace/)).toBeInTheDocument();
    expect(screen.queryByText("Your role has read-only access.")).not.toBeInTheDocument();
  });

  /**
   * THE CONTROL. Without this the two tests below prove nothing — a page that
   * printed the disclosure unconditionally would pass them both.
   */
  it("still shows the ordinary empty states when every read SUCCEEDS and there is genuinely nothing", async () => {
    await renderPage("linked");

    expect(screen.getByText("No scenario sets linked")).toBeInTheDocument();
    expect(screen.getByText("No campaigns linked")).toBeInTheDocument();
    expect(screen.getByText("No reports linked")).toBeInTheDocument();
    expect(screen.getByText("No supporting models linked")).toBeInTheDocument();
    expect(screen.getByText("No explicit links yet")).toBeInTheDocument();

    expect(screen.queryByText("Partial plan data unavailable")).not.toBeInTheDocument();
    expect(screen.queryByText("Scenario links unavailable")).not.toBeInTheDocument();
  });

  /*
    PostgREST stops a response at 1,000 rows with no error. The campaign's
    comments were read in one request, so 1,234 approved comments showed as
    1,000 and the 7 flagged ones, which sort last, as none.
  */
  it("counts every comment on a linked campaign past the 1,000-row cap", async () => {
    campaignsProjectOrderMock.mockResolvedValue({
      data: [
        {
          id: "campaign-1",
          project_id: "project-1",
          title: "Corridor survey",
          summary: null,
          status: "active",
          engagement_type: "comment_collection",
          updated_at: "2026-03-28T20:00:00.000Z",
        },
      ],
      error: null,
    });
    engagementItemsInMock.mockResolvedValue({
      data: [
        ...Array.from({ length: 1234 }, () => ({ campaign_id: "campaign-1", status: "approved" })),
        ...Array.from({ length: 7 }, () => ({ campaign_id: "campaign-1", status: "flagged" })),
      ],
      error: null,
    });

    await renderPage("linked");

    expect(screen.getByText(/1241 items · 1234 approved · 0 pending · 7 flagged/)).toBeInTheDocument();
    expect(engagementItemsPaging.calls[0]).toEqual(["select", "campaign_id, status"]);
    expect(
      engagementItemsPaging.calls.filter(([method]) => method === "order").slice(0, 2).map(([, column]) => column)
    ).toEqual(["created_at", "id"]);
  });

  it("replaces the scenario empty state with a disclosure when the scenario read fails, and leaves the other sections alone", async () => {
    scenariosProjectOrderMock.mockResolvedValue({
      data: null,
      error: { message: 'column scenario_sets.planning_question does not exist' },
    });

    await renderPage("linked");

    // (a) the false absence sentence is gone
    expect(screen.queryByText("No scenario sets linked")).not.toBeInTheDocument();

    // (b) the disclosure is present, by name, with the operator detail an
    //     internal page is allowed to show
    expect(screen.getByText("Partial plan data unavailable")).toBeInTheDocument();
    expect(screen.getByText("Scenario links unavailable")).toBeInTheDocument();
    expect(
      screen.getByText(/scenario sets on the primary project: column scenario_sets\.planning_question does not exist/)
    ).toBeInTheDocument();

    // (c) the sections whose reads SUCCEEDED still say what is true about them —
    //     the page discloses, it does not blanket-warn
    expect(screen.getByText("No campaigns linked")).toBeInTheDocument();
    expect(screen.getByText("No reports linked")).toBeInTheDocument();
  });

  it("withholds the readiness verdict rather than reporting gaps that came from a failed read", async () => {
    campaignsProjectOrderMock.mockResolvedValue({
      data: null,
      error: { message: "permission denied for table engagement_campaigns" },
    });

    // The campaign section lives on the "linked" tab.
    await renderPage("linked");

    expect(screen.queryByText("No campaigns linked")).not.toBeInTheDocument();
    expect(screen.getByText("Campaign links unavailable")).toBeInTheDocument();

    // The readiness verdict lives on the "overview" tab.
    cleanup();
    await renderPage("overview");

    expect(screen.getByText("Readiness assessment unavailable")).toBeInTheDocument();
    expect(
      screen.getByText(/Readiness, coverage and workflow posture are withheld/)
    ).toBeInTheDocument();
  });

  it("loses the link set honestly: no 'No explicit links yet', and the ledger count is unknown rather than zero", async () => {
    planLinksEqMock.mockResolvedValue({
      data: null,
      error: { message: "relation plan_links does not exist" },
    });

    // The explicit plan-links section lives on the "linked" tab.
    await renderPage("linked");

    expect(screen.queryByText("No explicit links yet")).not.toBeInTheDocument();
    expect(screen.getByText("Direct record links unavailable")).toBeInTheDocument();

    // The linkage ledger count lives on the "overview" tab.
    cleanup();
    await renderPage("overview");

    expect(screen.queryByText("No explicit links stored on the plan yet.")).not.toBeInTheDocument();
    expect(
      screen.getByText("The plan's link set could not be read, so the number of stored links is unknown, not zero.")
    ).toBeInTheDocument();
  });

  /**
   * The 404-on-a-failed-read face of the same defect. `notFound()` tells the
   * planner this plan does not exist; a broken query is not evidence of that.
   */
  it("does not 404 when the plan itself could not be READ — it raises instead", async () => {
    planMaybeSingleMock.mockResolvedValue({
      data: null,
      error: { message: "permission denied for table plans" },
    });

    await expect(renderPage()).rejects.toThrow(/Could not read this plan: permission denied for table plans/);
    expect(notFoundMock).not.toHaveBeenCalled();
  });

  it("still 404s when the plan genuinely is not there", async () => {
    planMaybeSingleMock.mockResolvedValue({ data: null, error: null });

    await expect(renderPage()).rejects.toThrow("notFound");
    expect(notFoundMock).toHaveBeenCalled();
  });

  /**
   * THE SECOND-ORDER FACE OF THE DEFECT, one level below the section gates.
   *
   * The supporting-models section has its own gate, but it does not cover the
   * models' OWN link sets — a separate read. When that one fails the model
   * records still load, so the section renders; but `buildModelWorkspaceSummary`
   * is handed `modelLinksByModel.get(id) ?? []`, and an empty link set from a
   * failed read comes back out as "0 datasets · 0 runs · 0 reports" and a
   * per-model "Missing basis: …". That is a readiness verdict about records the
   * page never saw, and it is precisely what `ReadFailureLog.describe()` promises
   * the page will not do ("shown as unavailable rather than as zero").
   */
  const SUPPORTING_MODEL = {
    id: "model-1",
    project_id: "project-1",
    scenario_set_id: null,
    title: "Corridor screening model",
    model_family: "sketch_abm",
    status: "active",
    config_version: "v3",
    owner_label: "Modeling desk",
    summary: "Screening-grade corridor model.",
    last_validated_at: null,
    last_run_recorded_at: null,
    updated_at: "2026-03-28T19:00:00.000Z",
  };

  it("does not report a model's readiness or linkage counts when the model's link set could not be read", async () => {
    modelsProjectOrderMock.mockResolvedValue({ data: [SUPPORTING_MODEL], error: null });
    modelLinksInMock.mockResolvedValue({
      data: null,
      error: { message: "permission denied for table model_links" },
    });

    await renderPage("linked");

    // The model itself loaded, so it is still shown — the fix discloses, it
    // does not withhold records the planner is entitled to see.
    expect(screen.getByText("Corridor screening model")).toBeInTheDocument();

    // But no count and no verdict derived from the failed read.
    expect(screen.queryByText(/0 datasets/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Missing basis:/)).not.toBeInTheDocument();
    expect(screen.getByText(/linkage counts unavailable/)).toBeInTheDocument();
    expect(screen.getByText(/No readiness verdict is shown for this model/)).toBeInTheDocument();

    // And the aggregate built from the same verdicts is withheld too.
    expect(
      screen.getByText(/How many pass every readiness check is unknown/)
    ).toBeInTheDocument();
    expect(screen.getByText("Partial plan data unavailable")).toBeInTheDocument();
  });

  /** The control: with the link set readable, the counts and verdict come back. */
  it("still reports model linkage counts when the model's link set reads cleanly", async () => {
    modelsProjectOrderMock.mockResolvedValue({ data: [SUPPORTING_MODEL], error: null });
    modelLinksInMock.mockResolvedValue({ data: [], error: null });

    await renderPage("linked");

    expect(screen.getByText("Corridor screening model")).toBeInTheDocument();
    expect(screen.getByText(/0 datasets/)).toBeInTheDocument();
    expect(screen.queryByText(/linkage counts unavailable/)).not.toBeInTheDocument();
    expect(screen.queryByText(/No readiness verdict is shown for this model/)).not.toBeInTheDocument();
    expect(screen.queryByText("Partial plan data unavailable")).not.toBeInTheDocument();
    expect(screen.queryByTestId("page-tab-unreadable-linked")).not.toBeInTheDocument();
  });

  /**
   * The tab strip must point a reader on Overview at the tab that holds the
   * failure. It used to mark "Linked work" only for scenarios, campaigns and
   * reports, so a failed model read left the strip silent.
   */
  it("marks Linked work when the supporting models could not be read", async () => {
    modelsProjectOrderMock.mockResolvedValue({
      data: null,
      error: { message: "permission denied for table models" },
    });

    await renderPage("overview");

    expect(screen.getByTestId("page-tab-unreadable-linked")).toBeInTheDocument();
    expect(screen.queryByTestId("page-tab-unreadable-overview")).not.toBeInTheDocument();
    expect(screen.getByTestId("page-tabs-unreadable-notice")).toHaveTextContent(
      "Linked work: supporting models"
    );
  });

  it("marks Linked work when only the models' own link sets could not be read", async () => {
    modelsProjectOrderMock.mockResolvedValue({ data: [SUPPORTING_MODEL], error: null });
    modelLinksInMock.mockResolvedValue({
      data: null,
      error: { message: "permission denied for table model_links" },
    });

    await renderPage("overview");

    expect(screen.getByTestId("page-tab-unreadable-linked")).toBeInTheDocument();
    expect(screen.getByTestId("page-tabs-unreadable-notice")).toHaveTextContent(
      "supporting model link sets"
    );
  });
});
