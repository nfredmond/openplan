import { cleanup, render, screen, within } from "@testing-library/react";
import type { ComponentPropsWithoutRef } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// This suite invokes server pages in jsdom; retain their real data loaders.
// Only the open tab is rendered, so each test must open the tab that holds what it checks.
vi.mock("@/components/ui/page-tab-panel", () => import("@/test/helpers/open-tab-only"));

vi.mock("server-only", () => ({}));

const createClientMock = vi.fn();
const notFoundMock = vi.fn(() => {
  throw new Error("notFound");
});
const redirectMock = vi.fn((..._args: unknown[]) => {
  throw new Error("redirect");
});

const authGetUserMock = vi.fn();

const scenarioSetMaybeSingleMock = vi.fn();
const scenarioSetEqMock = vi.fn(() => ({ maybeSingle: scenarioSetMaybeSingleMock }));
const scenarioSetSelectMock = vi.fn(() => ({ eq: scenarioSetEqMock }));

const projectMaybeSingleMock = vi.fn();
const projectEqMock = vi.fn(() => ({ maybeSingle: projectMaybeSingleMock }));
const projectSelectMock = vi.fn(() => ({ eq: projectEqMock }));

/**
 * A read that applies its own filters to the rows a test registers, so dropping
 * a filter from the page changes what comes back. A row without the column
 * passes an `eq`; `in` always needs it.
 */
type Row = Record<string, unknown>;
const filterMock = vi.fn();
function filteredRead(result: () => Promise<{ data: Row[] | null; error: unknown }>) {
  let start = 0, end = 1000;
  const filters: Array<(row: Row) => boolean> = [];
  const read = {
    eq: (column: string, value: unknown) => {
      filterMock(column, value);
      filters.push((row) => !(column in row) || row[column] === value);
      return read;
    },
    in: (column: string, values: unknown[]) => {
      filterMock(column, values);
      filters.push((row) => values.includes(row[column]));
      return read;
    },
    order: () => read,
    range: (from: number, to: number) => { start = from; end = to + 1; return read; },
    limit: (size: number) => { end = size; return read; },
    then: (done: (value: unknown) => unknown, failed: (reason: unknown) => unknown) =>
      result()
        .then(({ data, error }) => {
          const rows = data?.filter((row) => filters.every((keep) => keep(row)));
          return { error, data: rows?.slice(start, end) ?? null, count: rows?.length };
        })
        .then(done, failed),
  };
  return read;
}

const entriesOrderCreatedMock = vi.fn();
const entriesSelectMock = vi.fn(() => filteredRead(() => entriesOrderCreatedMock()));

const runsLimitMock = vi.fn();
const runsInMock = vi.fn();
const runsSelectMock = vi.fn((columns: string) =>
  filteredRead(() => (columns.includes("metrics") ? runsInMock() : runsLimitMock()))
);

const modelsOrderMock = vi.fn();
const modelsEqScenarioSetMock = vi.fn(() => ({ order: modelsOrderMock }));
const modelsEqWorkspaceMock = vi.fn(() => ({ eq: modelsEqScenarioSetMock }));
const modelsSelectMock = vi.fn(() => ({ eq: modelsEqWorkspaceMock }));

const reportsOrderMock = vi.fn();
const reportsEqProjectMock = vi.fn(() => ({ order: reportsOrderMock }));
const reportsSelectMock = vi.fn(() => ({ eq: reportsEqProjectMock }));

const reportRunsInMock = vi.fn();
const reportRunsSelectMock = vi.fn(() => ({ in: reportRunsInMock }));

const reportArtifactsInMock = vi.fn();
const reportArtifactsSelectMock = vi.fn(() => ({ in: reportArtifactsInMock }));

const comparisonSnapshotsOrderMock = vi.fn();
const comparisonSnapshotsEqMock = vi.fn(() => ({ order: comparisonSnapshotsOrderMock }));
const comparisonSnapshotsSelectMock = vi.fn(() => ({ eq: comparisonSnapshotsEqMock }));

const comparisonIndicatorDeltasInMock = vi.fn();
const comparisonIndicatorDeltasSelectMock = vi.fn(() => ({ in: comparisonIndicatorDeltasInMock }));

// The trip-gen comparison save affordance's model_runs lookup.
const modelRunsOrderMock = vi.fn();

// The page makes THREE distinct model_runs reads, and they must be answered
// separately or a test cannot say which one failed. Before this they all fell
// through one builder, so two of the three threw a TypeError mid-chain and were
// swallowed by the page's try/catch — the reads never happened, and no
// assertion could tell.
//
// The projections are disjoint, so the projection string is the router:
//   attached entry evidence -> "…, result_summary_json"
//   trip-gen affordance     -> "…, model_id, …"
//   attach-picker options   -> neither
const attachedModelRunsInMock = vi.fn();
const modelRunOptionsLimitMock = vi.fn();
const modelRunsSelectMock = vi.fn((columns: string) =>
  filteredRead(() => {
    if (columns.includes("result_summary_json")) return attachedModelRunsInMock();
    if (columns.includes("model_id")) return modelRunsOrderMock();
    return modelRunOptionsLimitMock();
  })
);

const worksheetMock = vi.fn();
const outcomesMock = vi.fn();
const buildScenarioComparisonBoardMock = vi.fn();

const memberRoleMock = vi.fn();

const fromMock = vi.fn((table: string) => {
  if (table === "workspace_members") {
    return { select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: memberRoleMock }) }) }) };
  }
  if (table === "scenario_sets") {
    return { select: scenarioSetSelectMock };
  }
  if (table === "projects") {
    return { select: projectSelectMock };
  }
  if (table === "scenario_entries") {
    return { select: entriesSelectMock };
  }
  if (table === "runs") {
    return { select: runsSelectMock };
  }
  if (table === "models") {
    return { select: modelsSelectMock };
  }
  if (table === "reports") {
    return { select: reportsSelectMock };
  }
  if (table === "report_runs") {
    return { select: reportRunsSelectMock };
  }
  if (table === "report_artifacts") {
    return { select: reportArtifactsSelectMock };
  }
  if (table === "scenario_comparison_snapshots") {
    return { select: comparisonSnapshotsSelectMock };
  }
  if (table === "scenario_comparison_indicator_deltas") {
    return { select: comparisonIndicatorDeltasSelectMock };
  }
  if (table === "model_run_kpis") {
    return { select: () => filteredRead(() => worksheetMock()) };
  }
  if (table === "modeling_claim_decisions") {
    return { select: () => filteredRead(() => outcomesMock()) };
  }
  if (table === "model_runs") {
    return { select: modelRunsSelectMock };
  }

  throw new Error(`Unexpected table: ${table}`);
});

vi.mock("next/navigation", () => ({
  notFound: () => notFoundMock(),
  redirect: (...args: unknown[]) => redirectMock(...args),
  // Needed by the real TripGenComparisonSaveButton client component the page renders.
  useRouter: () => ({ refresh: vi.fn() }),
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

vi.mock("@/components/scenarios/scenario-entry-composer", () => ({
  ScenarioEntryComposer: () => <div data-testid="scenario-entry-composer" />,
}));

vi.mock("@/components/scenarios/scenario-entry-registry", () => ({
  ScenarioEntryRegistry: ({ modelRunOptions = [] }: { modelRunOptions?: Array<{ title: string }> }) => (
    <div data-testid="scenario-entry-registry">{modelRunOptions.map(({ title }) => title)}</div>
  ),
}));

vi.mock("@/components/scenarios/scenario-set-controls", () => ({
  ScenarioSetControls: () => <div data-testid="scenario-set-controls" />,
}));

vi.mock("@/lib/scenarios/comparison-board", () => ({
  buildScenarioComparisonBoard: (...args: unknown[]) => buildScenarioComparisonBoardMock(...args),
}));

import ScenarioSetDetailPage from "@/app/(app)/scenarios/[scenarioSetId]/page";

/**
 * The page is a record hub with URL tabs, and a closed tab is not rendered at
 * all. Every assertion therefore names the tab that holds the content it is
 * about: "overview" (the default), "alternatives", "comparisons" or "edit". The
 * header and the failed-read notice sit above the tab strip and render on every
 * tab.
 */
type ScenarioTabKey = "overview" | "alternatives" | "comparisons" | "edit";

async function renderPage(tab?: ScenarioTabKey) {
  render(
    await ScenarioSetDetailPage({
      params: Promise.resolve({ scenarioSetId: "75000000-0000-4000-8000-000000000001" }),
      searchParams: Promise.resolve(tab ? { tab } : {}),
    })
  );
}

describe("ScenarioSetDetailPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    memberRoleMock.mockResolvedValue({ data: { role: "member" }, error: null });

    authGetUserMock.mockResolvedValue({
      data: {
        user: {
          id: "user-1",
        },
      },
    });

    scenarioSetMaybeSingleMock.mockResolvedValue({
      data: {
        id: "75000000-0000-4000-8000-000000000001",
        workspace_id: "workspace-1",
        project_id: "project-1",
        title: "Downtown alternatives",
        summary: "Compare protected bike and signal timing options.",
        planning_question: "Which package improves safety without unacceptable delay?",
        status: "active",
        baseline_entry_id: "entry-baseline",
        created_at: "2026-03-28T18:00:00.000Z",
        updated_at: "2026-03-28T21:00:00.000Z",
      },
      error: null,
    });

    projectMaybeSingleMock.mockResolvedValue({
      data: {
        id: "project-1",
        workspace_id: "workspace-1",
        name: "Downtown Mobility Plan",
        summary: "Planning effort focused on corridor safety and access.",
        status: "active",
        plan_type: "corridor_plan",
        delivery_phase: "analysis",
        updated_at: "2026-03-28T21:00:00.000Z",
      },
      error: null,
    });

    entriesOrderCreatedMock.mockResolvedValue({
      data: [
        {
          id: "entry-baseline",
          scenario_set_id: "75000000-0000-4000-8000-000000000001",
          entry_type: "baseline",
          label: "Existing conditions",
          slug: "existing-conditions",
          summary: null,
          assumptions_json: {},
          attached_run_id: "run-baseline",
          status: "ready",
          sort_order: 0,
          created_at: "2026-03-28T18:00:00.000Z",
          updated_at: "2026-03-28T18:00:00.000Z",
        },
        {
          id: "entry-alt-1",
          scenario_set_id: "75000000-0000-4000-8000-000000000001",
          entry_type: "alternative",
          label: "Protected bike package",
          slug: "protected-bike-package",
          summary: null,
          assumptions_json: {},
          attached_run_id: "run-alt-1",
          status: "ready",
          sort_order: 1,
          created_at: "2026-03-28T18:05:00.000Z",
          updated_at: "2026-03-28T18:05:00.000Z",
        },
      ],
      error: null,
    });

    runsLimitMock.mockResolvedValue({
      data: [
        { id: "run-alt-1", title: "Protected bike run", created_at: "2026-03-28T18:05:00.000Z" },
        { id: "run-baseline", title: "Existing conditions run", created_at: "2026-03-28T18:00:00.000Z" },
      ],
      error: null,
    });

    runsInMock.mockResolvedValue({
      data: [
        {
          id: "run-baseline",
          title: "Existing conditions run",
          summary_text: "Baseline run summary",
          metrics: {},
          created_at: "2026-03-28T18:00:00.000Z",
        },
        {
          id: "run-alt-1",
          title: "Protected bike run",
          summary_text: "Alternative run summary",
          metrics: {},
          created_at: "2026-03-28T18:05:00.000Z",
        },
      ],
      error: null,
    });

    modelsOrderMock.mockResolvedValue({ data: [], error: null });

    reportsOrderMock.mockResolvedValue({
      data: [
        {
          id: "report-1",
          title: "Protected Bike Packet",
          status: "generated",
          report_type: "analysis_summary",
          generated_at: "2026-03-28T20:00:00.000Z",
          updated_at: "2026-03-28T21:00:00.000Z",
          latest_artifact_kind: "html",
        },
        {
          id: "report-2",
          title: "Signal Timing Packet",
          status: "generated",
          report_type: "analysis_summary",
          generated_at: "2026-03-28T19:00:00.000Z",
          updated_at: "2026-03-28T19:00:00.000Z",
          latest_artifact_kind: "html",
        },
      ],
      error: null,
    });

    reportRunsInMock.mockResolvedValue({
      data: [
        { report_id: "report-1", run_id: "run-baseline" },
        { report_id: "report-1", run_id: "run-alt-1" },
        { report_id: "report-2", run_id: "run-baseline" },
        { report_id: "report-2", run_id: "run-alt-1" },
      ],
      error: null,
    });

    reportArtifactsInMock.mockResolvedValue({
      data: [
        { report_id: "report-1", generated_at: "2026-03-28T20:00:00.000Z" },
        { report_id: "report-2", generated_at: "2026-03-28T19:00:00.000Z" },
      ],
      error: null,
    });

    comparisonSnapshotsOrderMock.mockResolvedValue({ data: [], error: null });
    comparisonIndicatorDeltasInMock.mockResolvedValue({ data: [], error: null });
    // Default: no succeeded trip-gen model runs, so the save affordance stays hidden
    // and every pre-existing test keeps its exact behavior.
    modelRunsOrderMock.mockResolvedValue({ data: [], error: null });
    attachedModelRunsInMock.mockResolvedValue({ data: [], error: null });
    worksheetMock.mockResolvedValue({ data: [], error: null });
    outcomesMock.mockResolvedValue({ data: [], error: null });
    modelRunOptionsLimitMock.mockResolvedValue({ data: [], error: null });

    buildScenarioComparisonBoardMock.mockReturnValue([]);

    createClientMock.mockResolvedValue({
      auth: { getUser: authGetUserMock },
      from: fromMock,
    });
  });

  describe("changed inputs", () => {
    const entry = (id: string, assumptions: Row, attached: Row = { attached_model_run_id: `${id}-run` }) => ({
      id, label: id, entry_type: id === "baseline" ? "baseline" : "alternative", updated_at: "2026-12-01T00:00:00Z",
      attached_run_id: null, attached_model_run_id: null, assumptions_json: assumptions, ...attached,
    });
    const modelRun = (id: string, engine: string, extra: Row = {}) => ({
      id: `${id}-run`, scenario_entry_id: id, source_analysis_run_id: null, workspace_id: "workspace-1",
      run_title: `${id} model run`, engine_key: engine, status: "succeeded", assumption_snapshot_json: {},
      // A worker run never writes a summary, so the column keeps its default.
      result_summary_json: {}, adjustment: null, config_version: null, completed_at: null, ...extra,
    });
    const setEntries = (...entries: Row[]) => entriesOrderCreatedMock.mockResolvedValue({ data: entries, error: null });
    const setRuns = (...runs: Row[]) => attachedModelRunsInMock.mockResolvedValue({ data: runs, error: null });
    const panel = () => screen.getByRole("region", { name: "Changed inputs" });
    const saved = () => within(panel()).getByRole("region", { name: "Saved run inputs" });

    it("offers older launches from the last entry batch beyond the first page", async () => {
      const ids = ["baseline", ...Array.from({ length: 100 }, (_, index) => "alt-" + index)];
      setEntries(...ids.map(id => entry(id, {}, {})));
      const last = modelRun("alt-99", "aequilibrae", { run_title: "Last selectable launch" });
      modelRunOptionsLimitMock.mockResolvedValue({ error: null, data: [
        ...Array.from({ length: 1000 }, (_, index) => ({ ...last, id: String(index), run_title: "Earlier" })),
        { ...last, id: "failed", status: "failed", run_title: "Failed selection" }, last,
      ] });
      await renderPage("alternatives");
      const options = screen.getByTestId("scenario-entry-registry");
      expect(options).toHaveTextContent("Last selectable launch");
      expect(options).not.toHaveTextContent("Failed selection");
      expect(filterMock).toHaveBeenCalledWith("scenario_entry_id", ["alt-99"]);
      expect(modelRunsSelectMock).toHaveBeenCalledWith("id, run_title, engine_key, status, scenario_entry_id", { count: "exact" });
    });

    it("rejects a partial picker page without losing the independent recent options", async () => {
      setEntries(entry("baseline", {}, {}));
      const launches = Array.from({ length: 501 }, (_, index) => ({
        ...modelRun("baseline", "aequilibrae"), id: String(index), run_title: "Partial results",
      }));
      modelRunOptionsLimitMock
        .mockResolvedValueOnce({ data: launches, error: null })
        .mockResolvedValueOnce({ data: [{ ...launches[0], run_title: "Recent" }], error: null })
        .mockResolvedValueOnce({ data: null, error: { message: "second page failed" } });
      await renderPage("alternatives");
      expect(screen.getByTestId("scenario-entry-registry")).toHaveTextContent(/^Recent$/);
      expect(screen.getByText(/model runs offered by the attach picker/i)).toBeInTheDocument();
    });

    it("attributes a shared analysis only to the entry that launched it", async () => {
      setEntries(...["baseline", "B", "C"].map(id => entry(id, {}, { attached_run_id: "run-baseline" })));
      setRuns(modelRun("baseline", "deterministic_corridor_v1", {
        source_analysis_run_id: "run-baseline", assumption_snapshot_json: { baseYear: 2018 },
      }));
      await renderPage("comparisons");
      for (const id of ["baseline", "B", "C"]) {
        const group = within(saved()).getByRole("heading", { name: id }).parentElement!;
        expect(group).toHaveTextContent("Base year 2018");
        expect(group.textContent?.includes("Launched from another scenario")).toBe(id !== "baseline");
      }
    });

    it("counts a baseline beyond the first thousand results", async () => {
      setEntries(entry("baseline", {}), entry("alternative", {}));
      const baseline = { ...modelRun("baseline", "ite_trip_generation"), model_id: "m" };
      const alternative = { ...modelRun("alternative", "ite_trip_generation"), model_id: "m" };
      setRuns(baseline, alternative);
      modelRunsOrderMock.mockResolvedValue({ error: null, data: [
        ...Array.from({ length: 1000 }, (_, index) => ({ ...alternative, id: String(index) })), baseline,
      ] });
      await renderPage("overview");
      expect(screen.getByText("1/1 alternative ready")).toBeInTheDocument();
      expect(modelRunsSelectMock).toHaveBeenCalledWith("id, model_id, scenario_entry_id, status, engine_key", { count: "exact" });
    });

    it("withholds readiness when the trip generation read fails", async () => {
      modelRunsOrderMock.mockResolvedValue({ data: null, error: { message: "read denied" } });
      await renderPage("overview");
      expect(screen.getByText(/Alternative readiness is unavailable/)).toBeInTheDocument();
      expect(screen.queryByText(/0\/1 alternative ready/)).toBeNull();
    });

    it("lists current changes apart from each saved run, with the outcome where the worker records it", async () => {
      const house = { rateKey: "single_family_detached", quantity: 10 };
      setEntries(
        entry("baseline", { horizonYear: 2030, transitService: { serviceHours: 0 },
          tripGenProgram: { lineItems: [house, { rateKey: "hotel", quantity: 0 }] } }),
        entry("alternative", { horizonYear: 2050,
          tripGenProgram: { lineItems: [{ rateKey: "hotel", quantity: 12 }, house, { rateKey: "supermarket", quantity: 0 }] } }),
      );
      setRuns(
        modelRun("baseline", "aequilibrae", { assumption_snapshot_json: { horizonYear: 2029 }, config_version: "7" }),
        modelRun("alternative", "behavioral_demand"),
      );
      outcomesMock.mockResolvedValue({ error: null, data: [
        { model_run_id: "baseline-run", track: "assignment", outcome: "inconclusive", evidence_write: "recorded" },
        // The other method's outcome, and a pass whose evidence was never stored.
        { model_run_id: "alternative-run", track: "assignment", outcome: "fail", evidence_write: "recorded" },
        { model_run_id: "alternative-run", track: "behavioral_demand", outcome: "pass", evidence_write: null },
      ] });
      await renderPage("comparisons");
      expect(panel()).toHaveTextContent(/Horizon year · Changed.*2030.*2050/);
      expect(panel()).toHaveTextContent(/Service hours · Removed.*0.*Not recorded/);
      expect(panel()).toHaveTextContent(/Hotel · Quantity · Changed.*0 rooms.*12 rooms/);
      expect(panel()).toHaveTextContent(/Supermarket · Quantity · Added.*Not recorded.*0 × 1,000 sq ft/);
      expect(panel()).not.toHaveTextContent(/detached/);
      expect(saved()).toHaveTextContent(/Fast Screening · baseline model run.*Validation inconclusive.*Model version 7.*2029/);
      expect(saved()).toHaveTextContent(/Behavioral Demand · alternative model run.*No confirmed validation result.*No saved planning inputs/);
      expect(saved()).not.toHaveTextContent(/2030|2050|12 rooms|Validation failed|passed|ActivitySim/);
    });

    it("counts fields it does not list and never reports no differences when one of them differs", async () => {
      setEntries(
        entry("baseline", { baseYear: 2020, toll_per_mile: 0, solverKey: "same" }, {}),
        entry("alternative", { baseYear: 2020, toll_per_mile: 0.25, solverKey: "same" }, {}),
      );
      await renderPage("comparisons");
      expect(panel()).toHaveTextContent("2 other fields are not listed here. 1 differs.");
      expect(panel()).not.toHaveTextContent(/No differences|No assumptions|toll|solver|0\.25/);
      cleanup();
      setEntries(entry("baseline", { solverKey: "same" }, {}), entry("alternative", { solverKey: "same" }, {}));
      await renderPage("comparisons");
      expect(panel()).toHaveTextContent(/No differences in recorded assumptions\.\s*1 other field is not listed here\. It matches\./);
      expect(saved()).toHaveTextContent("Attach a run under Alternatives.");
      cleanup();
      memberRoleMock.mockResolvedValue({ data: { role: "viewer" }, error: null });
      await renderPage("comparisons");
      expect(saved()).toHaveTextContent("No run attached.");
      expect(panel()).not.toHaveTextContent(/Add |Attach a run/);
    });

    it("shows what a trip run used apart from the scenario saved at launch", async () => {
      setEntries(entry("baseline", {}), entry("alternative", {}));
      setRuns(modelRun("baseline", "ite_trip_generation", {
        assumption_snapshot_json: { tripGenProgram: { avgTripLengthMiles: 9 } },
        result_summary_json: { program_source: "inline", avg_trip_length_miles: 4 },
      }));
      worksheetMock.mockResolvedValue({ error: null, data: [{ run_id: "baseline-run", kpi_name: "project_daily_trip_ends", line_items: [
        { landUse: "Medical / dental office", unitBasis: "ksf", quantity: 14, dailyTripsPerUnit: 50, netDailyTrips: 700 },
      ] }] });
      await renderPage("comparisons");
      expect(saved()).toHaveTextContent(/Run used.*4 miles.*Medical \/ dental office · Quantity 14 × 1,000 sq ft.*Scenario at launch.*9 miles/);
      expect(saved()).toHaveTextContent(/Attached run unavailable/);
      expect(saved()).not.toHaveTextContent(/Could not read|not listed/);
      cleanup();
      worksheetMock.mockResolvedValue({ data: null, error: { message: "read failed" } });
      await renderPage("comparisons");
      expect(saved()).toHaveTextContent("Could not read land use quantities.");
    });

    it("finds the launch assumptions of an attached analysis run on the model run that produced it", async () => {
      setEntries(
        entry("baseline", { baseYear: 2020 }, { attached_run_id: "run-baseline" }),
        entry("alternative", { baseYear: 2020 }, { attached_run_id: "run-alt-1" }),
      );
      setRuns(modelRun("baseline", "deterministic_corridor_v1", {
        source_analysis_run_id: "run-baseline", assumption_snapshot_json: { baseYear: 2018 },
      }));
      await renderPage("comparisons");
      expect.soft(runsSelectMock).toHaveBeenCalledWith(expect.stringMatching(/metrics, corridor_geojson/), { count: "exact" });
      expect.soft(modelRunsSelectMock).toHaveBeenCalledWith(expect.stringMatching(/result_summary_json, corridor_geojson/), { count: "exact" });
      expect(saved()).toHaveTextContent(/Corridor analysis · Existing conditions run.*Base year 2018/);
      expect(saved()).toHaveTextContent("Protected bike run · No assumptions saved with this analysis run.");
      expect(saved()).not.toHaveTextContent(/another scenario|validation/i);
    });

    it("says when the attached run was launched from another scenario", async () => {
      setEntries(entry("baseline", {}), entry("alternative", {}));
      setRuns(
        modelRun("baseline", "aequilibrae", { scenario_entry_id: "elsewhere", assumption_snapshot_json: { baseYear: 2018 } }),
        // Launched from the model page: no scenario, so nothing to name.
        modelRun("alternative", "aequilibrae", { scenario_entry_id: null, assumption_snapshot_json: { baseYear: 2000 } }),
      );
      await renderPage("comparisons");
      expect(within(saved()).getAllByText("Launched from another scenario")).toHaveLength(1);
    });

    it("never shows a run from another workspace, even when an entry points at it", async () => {
      setEntries(
        entry("baseline", {}),
        entry("alternative", {}, { attached_run_id: "run-alt-1" }),
      );
      setRuns(
        modelRun("baseline", "aequilibrae", { workspace_id: "workspace-2", assumption_snapshot_json: { baseYear: 1999 } }),
        modelRun("alternative", "deterministic_corridor_v1", {
          workspace_id: "workspace-2", source_analysis_run_id: "run-alt-1", assumption_snapshot_json: { baseYear: 1998 },
        }),
      );
      runsInMock.mockResolvedValue({ error: null, data: [
        { id: "run-alt-1", workspace_id: "workspace-2", title: "Other agency run", metrics: {} },
      ] });
      modelRunsOrderMock.mockResolvedValue({ error: null, data: ["baseline", "alternative"].map((id) => ({
        id: `${id}-trips`, model_id: "model-2", workspace_id: "workspace-2", scenario_entry_id: id,
        status: "succeeded", engine_key: "ite_trip_generation",
      })) });
      await renderPage("comparisons");
      expect(within(saved()).getAllByText("Attached run unavailable.")).toHaveLength(2);
      expect(panel()).not.toHaveTextContent(/199|Other agency/);
      expect(screen.queryByRole("button", { name: /save trip-gen comparison/i })).toBeNull();
      cleanup();
      modelRunOptionsLimitMock.mockResolvedValue({ error: null, data: [
        { id: "own", workspace_id: "workspace-1", run_title: "Own run", scenario_entry_id: "baseline", status: "succeeded" },
        { id: "other", workspace_id: "workspace-2", run_title: "Other run", scenario_entry_id: "baseline", status: "succeeded" },
      ] });
      await renderPage("alternatives");
      expect(screen.getByTestId("scenario-entry-registry")).toHaveTextContent(/^Own run$/);
    });

    it("keeps a failed read distinct from missing run inputs", async () => {
      setEntries(entry("baseline", {}), entry("alternative", {}));
      attachedModelRunsInMock.mockResolvedValue({ data: null, error: { message: "read failed" } });
      await renderPage("comparisons");
      expect(saved()).toHaveTextContent("Could not read the assumptions saved with these runs.");
      expect(saved()).not.toHaveTextContent(/No saved planning inputs|unavailable/);
    });
  });

  it("surfaces packet freshness guidance for linked scenario reports", async () => {
    await renderPage("comparisons");

    expect(screen.getByText(/Scenario-linked report records/i)).toBeInTheDocument();
    expect(screen.getByText(/Protected Bike Packet: packet review/i)).toBeInTheDocument();
    expect(
      screen.getAllByText(/Next action: open this report and regenerate the packet\./i)
    ).toHaveLength(2);
    expect(screen.getByText(/Refresh recommended/i)).toBeInTheDocument();
    expect(screen.queryByText(/No generated packet is attached to this report yet\./i)).not.toBeInTheDocument();
  });

  it("keeps scenario-linked packet guidance current when the latest artifact is fresher than the report row", async () => {
    reportsOrderMock.mockResolvedValueOnce({
      data: [
        {
          id: "report-1",
          title: "Protected Bike Packet",
          status: "generated",
          report_type: "analysis_summary",
          generated_at: null,
          updated_at: "2026-03-28T20:00:00.000Z",
          latest_artifact_kind: "html",
        },
      ],
      error: null,
    });
    reportRunsInMock.mockResolvedValueOnce({
      data: [
        { report_id: "report-1", run_id: "run-baseline" },
        { report_id: "report-1", run_id: "run-alt-1" },
      ],
      error: null,
    });
    reportArtifactsInMock.mockResolvedValueOnce({
      data: [
        { report_id: "report-1", generated_at: "2026-03-28T20:30:00.000Z" },
      ],
      error: null,
    });

    await renderPage("comparisons");

    expect(screen.getAllByText(/Packet current/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Refresh recommended/i)).not.toBeInTheDocument();
    expect(
      screen.getAllByText(/run release review on the current packet/i).length
    ).toBeGreaterThan(0);
  });

  it("shows an empty linked-report state when no scenario reports are matched", async () => {
    reportsOrderMock.mockResolvedValueOnce({ data: [], error: null });
    comparisonSnapshotsOrderMock.mockResolvedValueOnce({ data: [], error: null });
    // Persistent, NOT `...Once`. With no reports and no snapshots to look up,
    // the page never runs these three queries, so a queued one-shot value is
    // never consumed — and `vi.clearAllMocks()` clears call history without
    // draining the queue. The stranded values were then handed to whichever
    // test ran next, which under `--sequence.shuffle` was the packet-freshness
    // test: it read an empty report-runs result and rendered no guidance.
    // `beforeEach` re-establishes each of these defaults, so setting them
    // persistently here cannot outlive this test.
    reportRunsInMock.mockResolvedValue({ data: [], error: null });
    reportArtifactsInMock.mockResolvedValue({ data: [], error: null });
    comparisonIndicatorDeltasInMock.mockResolvedValue({ data: [], error: null });

    await renderPage("comparisons");

    expect(
      screen.getByText(/No linked reports yet\./i)
    ).toBeInTheDocument();
  });

  it("displays persisted source context on saved comparison snapshot rows", async () => {
    comparisonSnapshotsOrderMock.mockResolvedValueOnce({
      data: [
        {
          id: "snapshot-1",
          baseline_entry_id: "entry-baseline",
          candidate_entry_id: "entry-alt-1",
          label: "Protected bike package comparison",
          summary: "Saved comparison narrative for packet reuse.",
          status: "ready",
          updated_at: "2026-03-28T21:30:00.000Z",
          metadata_json: {
            sourceContext: {
              kind: "scenario_comparison_snapshot_source_context",
              pairingLabel: "Protected bike package compared against Existing conditions",
              pairing: {
                baselineEntryId: "entry-baseline",
                baselineEntryLabel: "Existing conditions",
                baselineRunId: "run-baseline",
                candidateEntryId: "entry-alt-1",
                candidateEntryLabel: "Protected bike package",
                candidateRunId: "run-alt-1",
              },
              sourceSummary:
                "Source context: attached run scorecards from “Protected bike run” and “Existing conditions run” using 4 planner-readable scorecard indicators. No behavioral-onramp KPI rows are read by this board or snapshot helper.",
              baselineAssumptions: "Baseline: Horizon year: 2045",
              alternativeAssumptions: "Alternative: Project package: Protected bike network",
              caveatSummary:
                "Caveat posture: planning analysis and evidence triage only; not a validated behavioral forecast or certified model calibration.",
              caveats: [
                "Planning analysis and evidence triage only; not a validated behavioral forecast or certified model calibration.",
              ],
              exportReadiness:
                "Export readiness: ready for a draft comparison packet when the report also carries these run links, assumptions, and caveats.",
              exportReady: true,
              evidenceLabels: ["Overall Score", "Safety Score"],
            },
            internalSolverKey: "do not render",
          },
        },
      ],
      error: null,
    });
    comparisonIndicatorDeltasInMock.mockResolvedValueOnce({
      data: [
        { id: "delta-1", comparison_snapshot_id: "snapshot-1" },
        { id: "delta-2", comparison_snapshot_id: "snapshot-1" },
      ],
      error: null,
    });

    await renderPage("comparisons");

    expect(comparisonSnapshotsSelectMock).toHaveBeenCalledWith(
      expect.stringContaining("metadata_json")
    );
    expect(screen.getByText(/1 export-ready/i)).toBeInTheDocument();
    expect(screen.queryByText(/needs source review/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Protected bike package comparison/i)).toBeInTheDocument();
    expect(screen.getByText(/Saved source context/i)).toBeInTheDocument();
    expect(screen.getByText(/Protected bike package compared against Existing conditions/i)).toBeInTheDocument();
    // Saved before the wording was shortened, and still read in the shorter form.
    expect(screen.getByText("Runs: “Protected bike run” and “Existing conditions run”.")).toBeInTheDocument();
    expect(screen.getByText(/^planning analysis and evidence triage only; not a validated behavioral forecast/i)).toBeInTheDocument();
    expect(screen.getByText(/ready for a draft comparison packet/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Export-ready/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/internalSolverKey/i)).not.toBeInTheDocument();
  });

  it("flags saved comparison snapshots that are missing structured source context", async () => {
    comparisonSnapshotsOrderMock.mockResolvedValueOnce({
      data: [
        {
          id: "snapshot-legacy",
          baseline_entry_id: "entry-baseline",
          candidate_entry_id: "entry-alt-1",
          label: "Legacy protected bike comparison",
          summary: "Older saved comparison without structured metadata.",
          status: "ready",
          updated_at: "2026-03-28T21:30:00.000Z",
          metadata_json: null,
        },
      ],
      error: null,
    });
    comparisonIndicatorDeltasInMock.mockResolvedValueOnce({
      data: [{ id: "delta-legacy", comparison_snapshot_id: "snapshot-legacy" }],
      error: null,
    });

    await renderPage("comparisons");

    expect(screen.getByText(/Legacy protected bike comparison/i)).toBeInTheDocument();
    expect(screen.getByText(/0 export-ready/i)).toBeInTheDocument();
    expect(screen.getByText(/1 needs source review/i)).toBeInTheDocument();
    expect(screen.getByText(/Source context review/i)).toBeInTheDocument();
    expect(screen.getByText(/Source context not recorded/i)).toBeInTheDocument();
    expect(screen.getByText("Check its runs, assumptions and caveats before using it in a report.")).toBeInTheDocument();
    expect(screen.getByText(/^Protected bike package vs Existing conditions · Updated/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/onramp|lightweight linkage/i);
    expect(screen.getByText(/Review before export/i)).toBeInTheDocument();
    expect(screen.queryByText(/Saved source context/i)).not.toBeInTheDocument();
  });

  it("keeps export-ready and legacy comparison snapshots visually separated", async () => {
    comparisonSnapshotsOrderMock.mockResolvedValueOnce({
      data: [
        {
          id: "snapshot-export-ready",
          baseline_entry_id: "entry-baseline",
          candidate_entry_id: "entry-alt-1",
          label: "Export-ready protected bike comparison",
          summary: "Current saved comparison with planner-readable source context.",
          status: "ready",
          updated_at: "2026-03-28T22:00:00.000Z",
          metadata_json: {
            sourceContext: {
              kind: "scenario_comparison_snapshot_source_context",
              pairingLabel: "Protected bike package compared against Existing conditions",
              pairing: {
                baselineEntryId: "entry-baseline",
                baselineEntryLabel: "Existing conditions",
                baselineRunId: "run-baseline",
                candidateEntryId: "entry-alt-1",
                candidateEntryLabel: "Protected bike package",
                candidateRunId: "run-alt-1",
              },
              sourceSummary:
                "Source context: attached run scorecards from “Protected bike run” and “Existing conditions run” using 4 planner-readable scorecard indicators. No behavioral-onramp KPI rows are read by this board or snapshot helper.",
              baselineAssumptions: "Baseline: Horizon year: 2045",
              alternativeAssumptions: "Alternative: Project package: Protected bike network",
              caveatSummary:
                "Caveat posture: planning analysis and evidence triage only; not a validated behavioral forecast or certified model calibration.",
              caveats: [
                "Planning analysis and evidence triage only; not a validated behavioral forecast or certified model calibration.",
              ],
              exportReadiness:
                "Export readiness: ready for a draft comparison packet when the report also carries these run links, assumptions, and caveats.",
              exportReady: true,
              evidenceLabels: ["Overall Score"],
            },
            rawBehavioralOnrampKpiReader: "must not render",
          },
        },
        {
          id: "snapshot-old",
          baseline_entry_id: "entry-baseline",
          candidate_entry_id: "entry-alt-1",
          label: "Old protected bike comparison",
          summary: "Legacy saved comparison without source-context metadata.",
          status: "ready",
          updated_at: "2026-03-28T21:30:00.000Z",
          metadata_json: null,
        },
      ],
      error: null,
    });
    comparisonIndicatorDeltasInMock.mockResolvedValueOnce({
      data: [
        { id: "delta-ready", comparison_snapshot_id: "snapshot-export-ready" },
        { id: "delta-old", comparison_snapshot_id: "snapshot-old" },
      ],
      error: null,
    });

    await renderPage("comparisons");

    expect(screen.getByText(/1 export-ready/i)).toBeInTheDocument();
    expect(screen.getByText(/1 needs source review/i)).toBeInTheDocument();
    expect(screen.getByText(/Export-ready protected bike comparison/i)).toBeInTheDocument();
    expect(screen.getByText(/Old protected bike comparison/i)).toBeInTheDocument();
    expect(screen.getByText(/Saved source context/i)).toBeInTheDocument();
    expect(screen.getByText(/Source context not recorded/i)).toBeInTheDocument();
    expect(screen.getByText(/ready for a draft comparison packet/i)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/onramp KPI/i);
    expect(screen.queryByText(/rawBehavioralOnrampKpiReader/i)).not.toBeInTheDocument();
  });

  it("renders caveat and source-context guidance on comparison cards", async () => {
    buildScenarioComparisonBoardMock.mockReturnValueOnce([
      {
        entryId: "entry-alt-1",
        candidateLabel: "Protected bike package",
        candidateRunId: "run-alt-1",
        candidateRunTitle: "Protected bike run",
        baselineLabel: "Existing conditions",
        baselineRunId: "run-baseline",
        baselineRunTitle: "Existing conditions run",
        changedMetricCount: 4,
        comparedMetricCount: 8,
        movementLabel: "4 of 8 figures changed",
        analysisHref: "/explore?runId=run-alt-1&baselineRunId=run-baseline",
        headlineMetrics: [
          {
            key: "overallScore",
            label: "Overall Score",
            current: 61,
            baseline: 50,
            delta: 11,
            deltaLabel: "+11",
            tone: "success",
          },
        ],
        sourceContext: {
          pairingLabel: "Protected bike package compared against Existing conditions",
          sourceSummary: "Runs: “Protected bike run” and “Existing conditions run”.",
          baselineAssumptions: "Baseline: Horizon year: 2045",
          alternativeAssumptions: "Alternative: Project package: Protected bike network",
          caveatSummary:
            "Planning analysis and evidence triage only; not a validated behavioral forecast or certified model calibration.",
          exportReadiness:
            "Export readiness: ready for a draft comparison packet when the report also carries these run links, assumptions, and caveats.",
          evidenceLabels: ["Overall Score"],
        },
      },
    ]);

    await renderPage("comparisons");

    expect(screen.getByText("4 of 8 figures changed")).toBeInTheDocument();
    expect(screen.getByText(/Caveat and source context/i)).toBeInTheDocument();
    expect(screen.getByText(/Protected bike package compared against Existing conditions/i)).toBeInTheDocument();
    // The card already names both runs, above this note.
    expect(screen.queryByText(/^Runs: /)).toBeNull();
    expect(screen.getByText(/not a validated behavioral forecast/i)).toBeInTheDocument();
    expect(screen.getByText(/ready for a draft comparison packet/i)).toBeInTheDocument();
    expect(screen.queryByText(/overallScore/)).not.toBeInTheDocument();
  });

  it("does not call a pair ready to compare when nothing in it could be compared", async () => {
    buildScenarioComparisonBoardMock.mockReturnValueOnce([
      {
        entryId: "entry-alt-1",
        candidateLabel: "Protected bike package",
        baselineLabel: "Existing conditions",
        changedMetricCount: 0,
        comparedMetricCount: 0,
        movementLabel: "Nothing could be compared",
        analysisHref: "/explore",
        headlineMetrics: [],
        sourceContext: {},
      },
    ]);

    await renderPage("comparisons");

    expect(screen.getByText("Nothing could be compared")).toBeInTheDocument();
    expect(screen.queryByText("Ready to compare")).toBeNull();
  });

  /**
   * WHY A REFUSAL NEEDS A SENTENCE, AND WHY THE ASSERTION IS HERE.
   *
   * `buildMetricDeltas` has always produced `incomparableReason`, the board type
   * had no field for it, and the card rendered a bare "Not comparable" badge — so
   * the explanation existed in the code and reached no screen. A planner sees two
   * numbers, a badge refusing to subtract them, and nothing anywhere saying why;
   * the first thing anyone does with an unexplained refusal is work around it.
   *
   * The builder is doubled here on purpose: this asserts the RENDER, and the
   * builder's own half is pinned in `scenario-comparison-board.test.ts` against
   * the real function.
   */
  it("prints why a metric could not be subtracted, beside the two values", async () => {
    const reason =
      "Measured differently: this run counted stops and service frequency from a transit agency feed, and the " +
      "baseline counted the stops mapped in OpenStreetMap. A difference between them is a change in how transit was measured, not a change in " +
      "the corridor, so no delta is shown.";

    buildScenarioComparisonBoardMock.mockReturnValueOnce([
      {
        entryId: "entry-alt-1",
        candidateLabel: "Protected bike package",
        candidateRunId: "run-alt-1",
        candidateRunTitle: "Protected bike run",
        baselineLabel: "Existing conditions",
        baselineRunId: "run-baseline",
        baselineRunTitle: "Existing conditions run",
        changedMetricCount: 1,
        comparedMetricCount: 2,
        movementLabel: "1 of 2 compared figures changed",
        analysisHref: "/explore?runId=run-alt-1&baselineRunId=run-baseline",
        headlineMetrics: [
          {
            key: "accessibilityScore",
            label: "Accessibility Score",
            current: 58,
            baseline: 45,
            currentLabel: "58",
            baselineLabel: "45",
            delta: null,
            deltaLabel: "Not comparable",
            tone: "neutral",
            incomparable: true,
            incomparableReason: reason,
          },
          {
            key: "safetyScore",
            label: "Safety Score",
            current: 64,
            baseline: 60,
            delta: 4,
            deltaLabel: "+4",
            tone: "success",
            incomparable: false,
            incomparableReason: null,
          },
        ],
        sourceContext: {
          pairingLabel: "Protected bike package compared against Existing conditions",
          sourceSummary: "Source context: attached run scorecards.",
          baselineAssumptions: "Baseline: Horizon year: 2045",
          alternativeAssumptions: "Alternative: Project package: Protected bike network",
          caveatSummary: "Caveat posture: planning analysis and evidence triage only.",
          exportReadiness: "Export readiness: ready for a draft comparison packet.",
          evidenceLabels: ["Accessibility Score", "Safety Score"],
        },
      },
    ]);

    await renderPage("comparisons");

    expect(screen.getByText("Not comparable")).toBeInTheDocument();
    expect(screen.getByText("1 of 2 compared figures changed")).toBeInTheDocument();
    expect(screen.getByText(/change in how transit was measured/i)).toBeInTheDocument();
    // Both values still shown: it is the SUBTRACTION that is refused.
    expect(screen.getByText("58")).toBeInTheDocument();
    expect(screen.getByText(/Baseline 45/)).toBeInTheDocument();
    // And a comparable metric carries no sentence, so it cannot become decoration
    // that appears on every tile and stops being read.
    expect(screen.getAllByText(/change in how transit was measured/i)).toHaveLength(1);
  });

  it("says nothing could be compared instead of counting no movement", async () => {
    buildScenarioComparisonBoardMock.mockReturnValueOnce([{
      entryId: "entry-alt-1", candidateLabel: "Bike package", candidateRunTitle: "Bike run", baselineLabel: "Existing", baselineRunTitle: "Existing run",
      changedMetricCount: 0, comparedMetricCount: 0, movementLabel: "Nothing could be compared", notComparedReason: "Measured differently.", analysisHref: "/explore",
      headlineMetrics: [{ key: "overallScore", label: "Overall Score", currentLabel: "58", baselineLabel: "45", deltaLabel: "Not comparable",
        tone: "neutral", incomparable: true, incomparableReason: "Measured differently." }],
      sourceContext: { pairingLabel: "Pair", sourceSummary: "", caveatSummary: "", exportReadiness: "" },
    }]);
    await renderPage("comparisons");
    expect(screen.getByText("Nothing could be compared")).toBeInTheDocument();
    expect(screen.getAllByText("Measured differently.")).toHaveLength(1);
    expect(screen.queryByText(/figures? changed|No change/)).not.toBeInTheDocument();
  });

  it("renders the trip-gen comparison save affordance only when baseline and an alternative both have succeeded runs", async () => {
    modelRunsOrderMock.mockResolvedValueOnce({
      data: [
        {
          id: "model-run-alt-1",
          model_id: "model-1",
          scenario_entry_id: "entry-alt-1",
          status: "succeeded",
          engine_key: "ite_trip_generation",
        },
        {
          id: "model-run-baseline",
          model_id: "model-1",
          scenario_entry_id: "entry-baseline",
          status: "succeeded",
          engine_key: "ite_trip_generation",
        },
      ],
      error: null,
    });

    await renderPage("comparisons");

    expect(fromMock).toHaveBeenCalledWith("model_runs");
    expect(filterMock).toHaveBeenCalledWith("scenario_entry_id", ["entry-baseline", "entry-alt-1"]);
    expect(filterMock).toHaveBeenCalledWith("engine_key", "ite_trip_generation");
    expect(filterMock).toHaveBeenCalledWith("status", "succeeded");
    expect(screen.getByText(/Trip-generation comparison ready/i)).toBeInTheDocument();
    expect(
      screen.getByText(/Existing conditions and Protected bike package both have a completed screening/i)
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Save trip-gen comparison/i })).toBeInTheDocument();

    cleanup();

    // Existing-shape case: a succeeded run on only one entry must NOT light the affordance.
    modelRunsOrderMock.mockResolvedValueOnce({
      data: [
        {
          id: "model-run-baseline",
          model_id: "model-1",
          scenario_entry_id: "entry-baseline",
          status: "succeeded",
          engine_key: "ite_trip_generation",
        },
      ],
      error: null,
    });

    await renderPage("comparisons");

    expect(screen.queryByText(/Trip-generation comparison ready/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Save trip-gen comparison/i })).not.toBeInTheDocument();
  });

  /**
   * A READ THAT FAILED MAY NOT BE RENDERED AS AN ANSWER.
   *
   * `const { data } = await supabase…` hands back `null` for both "there is
   * nothing here" and "this query failed", and every empty-state sentence on
   * this page was written for the first case. On a scenario set that matters
   * more than usual: a comparison IS a provenance claim — which entries, which
   * attached runs, which saved snapshots — so a silently-empty render does not
   * merely look thin, it quietly withdraws the evidence while still presenting
   * the comparison surface as complete.
   *
   * The third test in this block is the one that makes the other two mean
   * anything: without it, a page that ALWAYS shouted a warning would pass.
   */
  describe("a failed read is disclosed, never rendered as an absence", () => {
    it("does not tell a planner the scenario set does not exist when the read failed", async () => {
      scenarioSetMaybeSingleMock.mockResolvedValueOnce({
        data: null,
        error: { message: "permission denied for table scenario_sets" },
      });

      // `notFound()` is a claim: this record is not there. A 400 or a policy
      // failure is not evidence of that, so the page raises instead and the
      // route's error boundary says something a retry can act on.
      await expect(renderPage()).rejects.toThrow(/Could not read this scenario set/i);
      expect(notFoundMock).not.toHaveBeenCalled();
    });

    it("discloses an unreadable entries read instead of reporting no alternatives", async () => {
      // Persistent, not `...Once`: the page is rendered twice, once per tab, and
      // both renders must see the failed read. `beforeEach` restores the default.
      entriesOrderCreatedMock.mockResolvedValue({
        data: null,
        error: { message: "permission denied for table scenario_entries" },
      });

      // The notice and the header sit above the tab strip, so both tabs carry
      // them; each tab is then checked for the sentence it would otherwise lie
      // with.
      for (const tab of ["overview", "comparisons"] as const) {
        await renderPage(tab);

        expect(screen.getByText(/Some scenario records unavailable/i)).toBeInTheDocument();
        expect(screen.getByText(/could not read this scenario set's entries/i)).toBeInTheDocument();
        // Internal page — the operator detail is shown, because whoever reads it
        // can act on it.
        expect(screen.getByText(/permission denied for table scenario_entries/i)).toBeInTheDocument();
        // The header's baseline chip.
        expect(screen.queryByText(/^Missing$/)).not.toBeInTheDocument();

        if (tab === "overview") {
          // The Corridor comparisons lists alternatives on the overview.
          expect(screen.queryByText(/No alternatives registered yet\./i)).not.toBeInTheDocument();
          expect(
            screen.getByText(/entries could not be read, so its alternatives cannot be listed/i)
          ).toBeInTheDocument();
        } else {
          // The comparison board lives on the comparisons tab.
          expect(screen.queryByText(/No comparison cards yet\./i)).not.toBeInTheDocument();
          expect(
            screen.getByText(/an absent card here does not mean the alternative is unready/i)
          ).toBeInTheDocument();
        }

        cleanup();
      }
    });

    it("discloses unreadable reports instead of reporting no linked reports", async () => {
      reportsOrderMock.mockResolvedValueOnce({
        data: null,
        error: { message: "permission denied for table reports" },
      });

      await renderPage("comparisons");

      expect(screen.getByText(/Some scenario records unavailable/i)).toBeInTheDocument();
      expect(screen.getByText(/could not read this project's reports/i)).toBeInTheDocument();
      expect(screen.queryByText(/No linked reports yet\./i)).not.toBeInTheDocument();
      expect(
        screen.getByText(/not a statement that no report uses this scenario set's runs/i)
      ).toBeInTheDocument();
    });

    it("discloses unreadable saved comparisons instead of reporting none saved", async () => {
      comparisonSnapshotsOrderMock.mockResolvedValueOnce({
        data: null,
        error: { message: "permission denied for table scenario_comparison_snapshots" },
      });

      await renderPage("comparisons");

      expect(screen.getByText(/could not read saved comparison snapshots/i)).toBeInTheDocument();
      expect(screen.queryByText(/No saved comparison snapshots yet\./i)).not.toBeInTheDocument();
      expect(
        screen.getByText(/that is not a statement that none have been saved/i)
      ).toBeInTheDocument();
    });

    /**
     * THE CONTROL. Every read succeeds and there is genuinely nothing, so the
     * ordinary empty states must appear and NO disclosure may. Without this
     * assertion the three above cannot distinguish an honest disclosure from a
     * page that warns unconditionally.
     */
    it("keeps the ordinary empty states when every read succeeds and there is genuinely nothing", async () => {
      // Persistent, not `...Once`: rendered once per tab. `beforeEach` restores
      // the defaults.
      entriesOrderCreatedMock.mockResolvedValue({ data: [], error: null });
      reportsOrderMock.mockResolvedValue({ data: [], error: null });
      comparisonSnapshotsOrderMock.mockResolvedValue({ data: [], error: null });

      await renderPage("overview");

      expect(screen.queryByText(/Some scenario records unavailable/i)).not.toBeInTheDocument();
      expect(screen.getByText(/No alternatives registered yet\./i)).toBeInTheDocument();

      cleanup();
      await renderPage("comparisons");

      expect(screen.queryByText(/Some scenario records unavailable/i)).not.toBeInTheDocument();
      expect(screen.getByText(/No comparison cards yet\./i)).toBeInTheDocument();
      expect(screen.getByText(/No linked reports yet\./i)).toBeInTheDocument();
      expect(screen.getByText(/No saved comparison snapshots yet\./i)).toBeInTheDocument();
      expect(screen.queryByText(/Save one from a ready alternative/)).toBeNull();
    });
  });
});
