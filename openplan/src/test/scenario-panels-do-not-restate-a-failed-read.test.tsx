import { cleanup, render, screen } from "@testing-library/react";
import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// This suite invokes server pages in jsdom; retain their real data loaders.
// Only the open tab is rendered, so each test must open the tab that holds what it checks.
vi.mock("@/components/ui/page-tab-panel", () => import("@/test/helpers/open-tab-only"));

vi.mock("server-only", () => ({}));

/**
 * THE PANELS THE SCENARIO PAGES RENDER MAY NOT RESTATE A FAILED READ AS AN ABSENCE.
 *
 * THE DEFECT THIS EXISTS FOR — a seam defect, invisible from inside either half.
 * The scenario detail page was taught to disclose its failed reads instead of
 * rendering them as findings, and its own copy was fixed: "No alternatives
 * registered yet" became "this set's entries could not be read". But the SAME
 * entries array is handed to `ScenarioEntryRegistry`, which renders in the same
 * page's right-hand column and kept saying "No baseline registered yet. Add one
 * before expecting alternative comparisons to become decision-ready." and "No
 * alternatives yet. Register one to start comparison tracking." The page
 * contradicted itself, and the half carrying the instruction was the wrong one.
 *
 * WHY NOTHING CAUGHT IT. `scenario-detail-page.test.tsx` mocks
 * `ScenarioEntryRegistry`, so every assertion that the sentence was gone was
 * true of the page and false of the screen — the CLAUDE.md corollary that a test
 * which stubs the thing it is named for cannot prove that thing.
 *
 * So this file mocks everything EXCEPT the panel under test, and drives the real
 * page. The seam — page reads, page classifies, panel renders — is the whole
 * subject, and stubbing either end would leave it untested again.
 */

type TableResult = { data: unknown[] | null; error: { message: string } | null };

const tableResults = new Map<string, TableResult>();

function setTable(table: string, result: TableResult) {
  tableResults.set(table, result);
}

function setMemberRole(role: string) {
  tableResults.set("workspace_members", { data: { role } as never, error: null });
}

function resultFor(table: string): TableResult {
  return tableResults.get(table) ?? { data: [], error: null };
}

/**
 * A thenable builder answering whatever `setTable` registered for its table.
 * Every chainable method returns the builder, so the SHAPE of the chain does not
 * matter — only which table was asked. That is deliberate: a hand-shaped mock
 * chain is how two of this page's three `model_runs` reads went unexercised for
 * months while looking covered.
 */
function builderFor(table: string) {
  const builder: Record<string, unknown> = {};
  const chain = () => builder;
  for (const method of ["select", "order", "in", "eq", "limit", "or", "not", "range"]) {
    builder[method] = vi.fn(chain);
  }
  builder.range = (from: number, to: number) => {
    const result = resultFor(table);
    return Array.isArray(result.data) ? { ...result, data: result.data.slice(from, to + 1), count: result.data.length } : result;
  };
  builder.maybeSingle = vi.fn(() => Promise.resolve(resultFor(table)));
  builder.single = vi.fn(() => Promise.resolve(resultFor(table)));
  builder.then = (onFulfilled: unknown, onRejected: unknown) =>
    Promise.resolve(resultFor(table)).then(onFulfilled as never, onRejected as never);
  return builder;
}

const fromMock = vi.fn((table: string) => builderFor(table));
const authGetUserMock = vi.fn();
const createClientMock = vi.fn();
const loadCurrentWorkspaceMembershipMock = vi.fn();

vi.mock("next/navigation", () => ({
  redirect: vi.fn(() => {
    throw new Error("redirect");
  }),
  notFound: vi.fn(() => {
    throw new Error("notFound");
  }),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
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

vi.mock("@/lib/workspaces/current", () => ({
  loadCurrentWorkspaceMembership: (...args: unknown[]) => loadCurrentWorkspaceMembershipMock(...args),
}));

// Everything EXCEPT the panel under test. `ScenarioEntryRegistry` and
// `ScenarioSetCreator` are deliberately absent from this list.
vi.mock("@/components/scenarios/scenario-entry-composer", () => ({
  ScenarioEntryComposer: () => <div data-testid="scenario-entry-composer" />,
}));

vi.mock("@/components/scenarios/scenario-set-controls", () => ({
  ScenarioSetControls: () => <div data-testid="scenario-set-controls" />,
}));

vi.mock("@/components/scenarios/scenario-spine-panel", () => ({
  ScenarioSpinePanel: () => <div data-testid="scenario-spine-panel" />,
}));

vi.mock("@/components/cartographic/cartographic-surface-wide", () => ({
  CartographicSurfaceWide: () => <div data-testid="cartographic-surface-wide" />,
}));

vi.mock("@/components/cartographic/cartographic-selection-link", () => ({
  CartographicSelectionLink: ({
    href,
    children,
    className,
  }: {
    href: string;
    children: ReactNode;
    className?: string;
    selection?: unknown;
  }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

import ScenarioSetDetailPage from "@/app/(app)/scenarios/[scenarioSetId]/page";
import ScenariosPage from "@/app/(app)/scenarios/page";

const WORKSPACE_ID = "00000000-0000-4000-8000-0000000000aa";
const PROJECT_ID = "00000000-0000-4000-8000-0000000000c1";
const SCENARIO_SET_ID = "00000000-0000-4000-8000-0000000000b1";

const SCENARIO_SET_ROW = {
  id: SCENARIO_SET_ID,
  workspace_id: WORKSPACE_ID,
  project_id: PROJECT_ID,
  title: "Downtown alternatives",
  summary: "Compare protected bike and signal timing options.",
  planning_question: "Which package improves safety without unacceptable delay?",
  status: "active",
  baseline_entry_id: null,
  created_at: "2026-03-28T18:00:00.000Z",
  updated_at: "2026-03-28T21:00:00.000Z",
};

const ALTERNATIVE_ENTRY_ROW = {
  id: "00000000-0000-4000-8000-0000000000d1",
  scenario_set_id: SCENARIO_SET_ID,
  entry_type: "alternative",
  label: "Protected bike lanes",
  slug: "protected-bike-lanes",
  summary: null,
  assumptions_json: {},
  attached_run_id: null,
  attached_model_run_id: null,
  status: "draft",
  sort_order: 1,
  created_at: "2026-03-28T18:05:00.000Z",
  updated_at: "2026-03-28T18:05:00.000Z",
};

/**
 * The detail page is tabbed, and this file renders only the open tab (`helpers/open-tab-only`). The
 * registry under test lives on the "alternatives" tab, so a negative assertion
 * made on any other tab would pass because the panel is absent, not because it
 * behaved. Each test names its tab.
 */
async function renderDetailPage(tab: "overview" | "alternatives" | "comparisons" | "edit") {
  render(
    await ScenarioSetDetailPage({
      params: Promise.resolve({ scenarioSetId: SCENARIO_SET_ID }),
      searchParams: Promise.resolve({ tab }),
    }),
  );
}

async function renderCatalogPage() {
  render(await ScenariosPage({ searchParams: Promise.resolve({}) }));
}

describe("the scenario entry registry, rendered for real, never restates a failed read as an absence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tableResults.clear();

    authGetUserMock.mockResolvedValue({ data: { user: { id: "user-1" } } });
    createClientMock.mockResolvedValue({ auth: { getUser: authGetUserMock }, from: fromMock });
    loadCurrentWorkspaceMembershipMock.mockResolvedValue({
      membership: { workspace_id: WORKSPACE_ID, role: "owner", workspaces: { name: "Test Agency" } },
      workspace: { name: "Test Agency" },
    });

    setMemberRole("member");
    setTable("scenario_sets", { data: [SCENARIO_SET_ROW], error: null });
    setTable("projects", { data: [{ id: PROJECT_ID, workspace_id: WORKSPACE_ID, name: "Downtown Mobility Plan" }], error: null });
  });

  afterEach(() => {
    cleanup();
  });

  it("does not count distinct attachments without a comparable figure as ready", async () => {
    setTable("scenario_entries", { data: [
      { ...ALTERNATIVE_ENTRY_ROW, id: "base", entry_type: "baseline", attached_run_id: "a" },
      { ...ALTERNATIVE_ENTRY_ROW, attached_run_id: "b" },
    ], error: null });
    setTable("runs", { data: ["a", "b"].map(id => ({ id, title: id, metrics: { equityScore: 5 } })), error: null });
    await renderDetailPage("alternatives");
    expect(screen.queryAllByText(/Ready to compare|from this ready comparison/i)).toHaveLength(0);
    expect(screen.getAllByText(/Cannot tell whether the study areas match/).length).toBeGreaterThan(0);
  });

  const attachedPair = (column: "attached_run_id" | "attached_model_run_id") => [
    { ...ALTERNATIVE_ENTRY_ROW, id: "base", label: "Existing", entry_type: "baseline", [column]: "a" },
    { ...ALTERNATIVE_ENTRY_ROW, id: "alt", [column]: "b" },
  ];

  it.each([
    ["runs", "attached_run_id"],
    ["model_runs", "attached_model_run_id"],
  ] as const)("does not report a failed %s read as runs without results", async (table, column) => {
    setTable("scenario_entries", { data: attachedPair(column), error: null });
    setTable(table, { data: null, error: { message: `permission denied for table ${table}` } });
    await renderDetailPage("alternatives");
    expect(screen.queryByText(/do not both have Corridor analysis scores|No comparison|0 of 1 alternative/)).not.toBeInTheDocument();
    expect(screen.queryByText(/No run attached|Run Not attached|run: Missing/, { selector: "p, span" })).not.toBeInTheDocument();
    expect(screen.getAllByText("The attached runs could not be read. Reload to try again.")).toHaveLength(2);
    expect(screen.getByText("Some attached runs could not be read, so readiness is unknown.")).toBeInTheDocument();
    expect(screen.getByText("Some attached runs could not be read, so blockers are unknown.")).toBeInTheDocument();
    expect(screen.getAllByText("—")).toHaveLength(2);
    cleanup();
    await renderDetailPage("overview");
    expect(screen.getByText(/some attached runs could not be read/)).toBeInTheDocument();
    expect(screen.queryByText(/0\/1 alternative/)).not.toBeInTheDocument();
  });

  it("agrees with the Comparisons tab when both sides have trip generation runs", async () => {
    const modelRun = (id: string, entry: string | null, engine_key = "ite_trip_generation") => ({
      id, scenario_entry_id: entry, model_id: "m", run_title: `Run ${id}`, engine_key, status: "succeeded",
      result_summary_json: { project_daily_trip_ends: 10 },
    });
    setTable("scenario_entries", { data: attachedPair("attached_model_run_id"), error: null });
    setTable("model_runs", { data: [modelRun("a", "base"), modelRun("b", "alt")], error: null });
    await renderDetailPage("comparisons");
    expect(screen.getByText("Trip-generation comparison ready")).toBeInTheDocument();
    cleanup();
    await renderDetailPage("alternatives");
    expect(screen.getAllByText("Both have a completed trip generation run. Compare them under Comparisons and reports.")).toHaveLength(2);
    expect(screen.getByText("1 of 1 alternative can be compared.")).toBeInTheDocument();
    expect(screen.getByText("Baseline run: Run a · Alternative run: Run b")).toBeInTheDocument();
    expect(screen.queryByText(/No comparison|do not both have|from this ready comparison/)).not.toBeInTheDocument();
    cleanup();

    // Launched outside this set: the other tab offers nothing, so neither does this one.
    setTable("model_runs", { data: [modelRun("a", null), modelRun("b", null)], error: null });
    await renderDetailPage("alternatives");
    expect(screen.getAllByText(/These runs do not both have Corridor analysis scores to compare\.$/)).toHaveLength(3);
    expect(screen.getByText("0 of 1 alternative can be compared.")).toBeInTheDocument();
  });

  it("points assignment model runs to the four-run comparison when the set has one", async () => {
    setTable("scenario_entries", { data: attachedPair("attached_model_run_id"), error: null });
    setTable("model_runs", { data: ["a", "b"].map((id) => ({
      id, scenario_entry_id: null, run_title: id, engine_key: "aequilibrae", status: "succeeded", result_summary_json: {},
    })), error: null });
    setTable("models", { data: [{ id: "m", title: "Model", config_json: { guidedProjectComparison: {} } }], error: null });
    await renderDetailPage("alternatives");
    expect(screen.getAllByText(/do not both have Corridor analysis scores to compare\. Use the four-run comparison under Comparisons and reports\.$/).length).toBeGreaterThan(0);
  });

  it("lists named assumptions on the entry card and counts the rest without printing them", async () => {
    setTable("scenario_entries", { data: [{ ...ALTERNATIVE_ENTRY_ROW,
      assumptions_json: { solver: "private", baseYear: 2020, costYear: 2025, horizonYear: 2045, transitService: "Hourly" },
    }], error: null });
    await renderDetailPage("alternatives");
    expect(screen.getByText("Recorded (5)").parentElement)
      .toHaveTextContent("Recorded (5)Base year 2020Cost year 2025Horizon year 2045Transit service Hourly1 not listed");
  });

  it("does not tell the planner to register a baseline when the entries could not be read", async () => {
    setTable("scenario_entries", {
      data: null,
      error: { message: "permission denied for table scenario_entries" },
    });

    await renderDetailPage("alternatives");

    // The sentences a failed entries read cannot support — each one both a
    // finding and an instruction the planner would act on.
    expect(screen.queryByText(/No baseline registered yet/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/No alternatives yet\. Register one/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/No alternatives are registered yet/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Missing baseline$/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Register a baseline entry before alternatives can compare/i)).not.toBeInTheDocument();

    // And what replaces them, inside the panel itself.
    // Matched on the clause only this PANEL carries — the page's own summary
    // tile shares the first half of the sentence, so a looser matcher would be
    // satisfied by the half that was already fixed.
    expect(screen.getByText(/Nothing\s+shown here means one is missing/i)).toBeInTheDocument();
    expect(screen.getByText(/An empty registry here\s+is a failed read/i)).toBeInTheDocument();
    expect(screen.getByText(/readiness cannot be counted\.\s+This is not a count of zero/i)).toBeInTheDocument();
    expect(screen.getByText(/cannot say whether it has a baseline/i)).toBeInTheDocument();
  });

  it("keeps the registry readable for a read-only member and leaves every control out", async () => {
    const summary = "Adds separated lanes on the full corridor.";
    const assumptions_json = { lanes: 2, speed: "25 mph", growth: 0.01, parking: { removed: 40 } };
    setTable("scenario_entries", { data: [{ ...ALTERNATIVE_ENTRY_ROW, summary, assumptions_json }], error: null });

    await renderDetailPage("alternatives");
    expect(screen.getByText("Manage entry")).toBeInTheDocument();
    const assumptions = screen.getByText("Recorded (4)").parentElement?.textContent;
    expect(assumptions).toBe("Recorded (4)Lanes 23 not listed");
    expect(screen.getByText("New model run")).toBeInTheDocument();
    cleanup();

    setMemberRole("viewer");
    await renderDetailPage("alternatives");
    expect(screen.getAllByText(ALTERNATIVE_ENTRY_ROW.label).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Your role has read-only access.")).toHaveLength(1);
    expect(screen.queryByText("Manage entry")).not.toBeInTheDocument();
    expect(screen.queryByText("New model run")).not.toBeInTheDocument();
    // The card shows the whole summary, and the same assumptions an editor's card does.
    expect(screen.getByText(summary)).not.toHaveClass("line-clamp-3");
    expect(screen.getByText("Recorded (4)").parentElement?.textContent).toBe(assumptions);
    // Opening the evidence is not a write.
    expect(screen.queryAllByRole("button").map((button) => button.textContent?.trim())).toEqual(["Open Corridor analysis"]);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Edit scenario set" })).not.toBeInTheDocument();
    cleanup();
    setTable("scenario_sets", { data: SCENARIO_SET_ROW as never, error: null });
    await renderDetailPage("overview");
    expect(screen.getByText(SCENARIO_SET_ROW.planning_question)).toBeInTheDocument();
  });

  it("does not say no model is anchored when the models read failed", async () => {
    setTable("scenario_entries", { data: [ALTERNATIVE_ENTRY_ROW], error: null });
    setTable("models", { data: null, error: { message: "permission denied for table models" } });

    await renderDetailPage("alternatives");

    expect(screen.queryByText(/No model uses this scenario set yet/i)).not.toBeInTheDocument();
    expect(
      screen.getByText(/models anchored to this scenario set could not be read/i)
    ).toBeInTheDocument();
  });

  it("does not say an entry has no linked reports when the reports read failed", async () => {
    setTable("scenario_entries", { data: [ALTERNATIVE_ENTRY_ROW], error: null });
    setTable("reports", { data: null, error: { message: "permission denied for table reports" } });

    await renderDetailPage("alternatives");

    expect(screen.queryByText(/^No linked reports yet$/)).not.toBeInTheDocument();
    expect(screen.getByText(/^Report linkage could not be read$/)).toBeInTheDocument();
  });

  /**
   * THE CONTROL. Every read succeeds and the scenario set is genuinely empty, so
   * the ordinary sentences must ALL come back and no disclosure may appear.
   * Without it, a panel that warned unconditionally would pass every test above.
   */
  it("keeps the ordinary empty states when every read succeeds and the set is genuinely empty", async () => {
    setTable("scenario_entries", { data: [], error: null });
    setTable("models", { data: [], error: null });
    setTable("reports", { data: [], error: null });

    await renderDetailPage("alternatives");

    expect(screen.queryByText(/Part of this scenario set could not be read/i)).not.toBeInTheDocument();
    expect(screen.getByText(/No baseline registered yet/i)).toBeInTheDocument();
    expect(screen.getByText(/No alternatives yet\. Register one/i)).toBeInTheDocument();
    expect(screen.getByText(/No alternatives are registered yet/i)).toBeInTheDocument();
    expect(screen.getByText(/Add a baseline and an alternative/)).toBeInTheDocument();
    expect(screen.getByText(/^Missing baseline$/)).toBeInTheDocument();
    expect(screen.queryByText(/whether a baseline is registered is unknown/i)).not.toBeInTheDocument();

    // The page's own overview tile carries the same disclosure sentence, so it
    // too must stay silent when the read succeeded.
    cleanup();
    await renderDetailPage("overview");

    expect(screen.queryByText(/Part of this scenario set could not be read/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/whether a baseline is registered is unknown/i)).not.toBeInTheDocument();
  });
});

describe("the scenario set creator, rendered for real, never restates a failed read as an absence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tableResults.clear();

    authGetUserMock.mockResolvedValue({ data: { user: { id: "user-1" } } });
    createClientMock.mockResolvedValue({ auth: { getUser: authGetUserMock }, from: fromMock });
    loadCurrentWorkspaceMembershipMock.mockResolvedValue({
      membership: { workspace_id: WORKSPACE_ID, role: "owner", workspaces: { name: "Test Agency" } },
      workspace: { name: "Test Agency" },
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("does not tell the planner to create a project when the project list could not be read", async () => {
    setTable("scenario_sets", { data: [], error: null });
    setTable("projects", { data: null, error: { message: "permission denied for table projects" } });

    await renderCatalogPage();

    // The instruction that would send a planner to duplicate a project they
    // already have.
    expect(screen.queryByText(/^No projects available$/)).not.toBeInTheDocument();
    expect(
      screen.queryByText(/Create a project before opening a scenario set/i)
    ).not.toBeInTheDocument();
    expect(screen.getByText(/^Projects could not be read$/)).toBeInTheDocument();
    expect(screen.getByText(/do not create a duplicate project on the strength of it/i)).toBeInTheDocument();
  });

  it("keeps the ordinary empty state when the project read succeeds and there are none", async () => {
    setTable("scenario_sets", { data: [], error: null });
    setTable("projects", { data: [], error: null });

    await renderCatalogPage();

    expect(screen.getByText(/^No projects available$/)).toBeInTheDocument();
    expect(screen.getByText(/Create a project before opening a scenario set/i)).toBeInTheDocument();
    expect(screen.queryByText(/^Projects could not be read$/)).not.toBeInTheDocument();
  });
});

describe("the catalog's counts are not restated as zero after a failed read", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tableResults.clear();

    authGetUserMock.mockResolvedValue({ data: { user: { id: "user-1" } } });
    createClientMock.mockResolvedValue({ auth: { getUser: authGetUserMock }, from: fromMock });
    loadCurrentWorkspaceMembershipMock.mockResolvedValue({
      membership: { workspace_id: WORKSPACE_ID, role: "owner", workspaces: { name: "Test Agency" } },
      workspace: { name: "Test Agency" },
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("shows no total and no per-status tab counts when the scenario-set list could not be read", async () => {
    setTable("scenario_sets", { data: null, error: { message: "permission denied for table scenario_sets" } });

    await renderCatalogPage();

    // "0 total" and "All (0) · Draft (0) · Active (0) · Archived (0)" are five
    // separate statements about the workspace, all of them produced by a query
    // that never returned.
    expect(screen.queryByText(/0 total/)).not.toBeInTheDocument();
    expect(screen.getByText(/Total unreadable/i)).toBeInTheDocument();
    expect(screen.queryByText(/All \(0\)/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Draft \(0\)/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Active \(0\)/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Archived \(0\)/)).not.toBeInTheDocument();
  });

  it("keeps the counts when the read succeeds and the workspace is genuinely empty", async () => {
    setTable("scenario_sets", { data: [], error: null });
    setTable("projects", { data: [], error: null });

    await renderCatalogPage();

    expect(screen.getByText(/0 total/)).toBeInTheDocument();
    expect(screen.getByText(/All \(0\)/)).toBeInTheDocument();
    expect(screen.queryByText(/Total unreadable/i)).not.toBeInTheDocument();
  });
});
