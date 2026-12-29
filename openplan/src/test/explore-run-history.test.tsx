import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Run } from "@/components/runs/RunHistory";
import { ExploreRunHistoryPanel } from "@/app/(app)/explore/_components/explore-run-history-panel";
import { useExploreRunHistory } from "@/app/(app)/explore/_components/use-explore-run-history";
import type { AnalysisResult, CorridorGeometry } from "@/app/(app)/explore/_components/_types";

const navigationMocks = vi.hoisted(() => ({
  replace: vi.fn(),
  searchParams: new URLSearchParams(),
}));

const runHistoryRenderMock = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  usePathname: () => "/explore",
  useRouter: () => ({ replace: navigationMocks.replace }),
  useSearchParams: () => navigationMocks.searchParams,
}));

vi.mock("@/components/runs/RunHistory", () => ({
  RunHistory: (props: Record<string, unknown>) => {
    runHistoryRenderMock(props);

    return <div data-testid="run-history">{String(props.currentRunTitle ?? "")}</div>;
  },
}));

const resultGeojson: GeoJSON.FeatureCollection = {
  type: "FeatureCollection",
  features: [],
};

const corridorGeojson: CorridorGeometry = {
  type: "Polygon",
  coordinates: [
    [
      [-121.1, 39.1],
      [-121.0, 39.1],
      [-121.0, 39.2],
      [-121.1, 39.2],
      [-121.1, 39.1],
    ],
  ],
};

function buildAnalysisResult(overrides: Partial<AnalysisResult> = {}): AnalysisResult {
  return {
    runId: "run-current",
    title: "Current access check",
    createdAt: "2026-04-20T10:00:00.000Z",
    summary: "Current summary",
    aiInterpretation: "Current interpretation",
    aiInterpretationSource: "ai",
    geojson: resultGeojson,
    metrics: {
      accessibilityScore: 80,
      safetyScore: 70,
      equityScore: 75,
      overallScore: 76,
      dataQuality: {
        aiInterpretationSource: "ai",
      },
    },
    ...overrides,
  };
}

function buildRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-baseline",
    title: "Baseline access check",
    query_text: "Baseline query",
    created_at: "2026-04-19T10:00:00.000Z",
    corridor_geojson: corridorGeojson,
    summary_text: "Baseline summary",
    ai_interpretation: null,
    result_geojson: resultGeojson,
    metrics: {
      accessibilityScore: 70,
      safetyScore: 68,
      equityScore: 72,
      overallScore: 70,
      mapViewState: {
        tractMetric: "poverty",
        showTracts: true,
        showCrashes: false,
        crashSeverityFilter: "fatal",
        crashUserFilter: "pedestrian",
        activeDatasetOverlayId: null,
      },
      dataQuality: {
        aiInterpretationSource: "fallback",
      },
    },
    ...overrides,
  };
}

function buildHookProps(overrides: Partial<Parameters<typeof useExploreRunHistory>[0]> = {}) {
  return {
    workspaceId: "workspace-1",
    analysisResult: buildAnalysisResult(),
    setAnalysisResult: vi.fn(),
    setQueryText: vi.fn(),
    setSelectedProjectId: vi.fn(),
    setCorridorGeojson: vi.fn(),
    setError: vi.fn(),
    setTractMetric: vi.fn(),
    setShowTracts: vi.fn(),
    setShowCrashes: vi.fn(),
    setCrashSeverityFilter: vi.fn(),
    setCrashUserFilter: vi.fn(),
    setActiveDatasetOverlayId: vi.fn(),
    ...overrides,
  };
}

describe("useExploreRunHistory", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    navigationMocks.searchParams = new URLSearchParams();
  });

  it("pins a valid comparison run and syncs the run pair into the URL", async () => {
    const props = buildHookProps();
    const { result } = renderHook(() => useExploreRunHistory(props));

    await waitFor(() => expect(navigationMocks.replace).toHaveBeenCalledWith("/explore?runId=run-current", { scroll: false }));
    navigationMocks.replace.mockClear();

    act(() => result.current.compareRun(buildRun()));

    expect(result.current.comparisonRun?.id).toBe("run-baseline");
    expect(props.setError).toHaveBeenLastCalledWith("");
    await waitFor(() =>
      expect(navigationMocks.replace).toHaveBeenCalledWith("/explore?runId=run-current&baselineRunId=run-baseline", {
        scroll: false,
      })
    );
  });

  it("clears the previous area when opening a saved run without one", () => {
    const props = buildHookProps();
    const { result } = renderHook(() => useExploreRunHistory(props));
    act(() => result.current.loadRun(buildRun({ corridor_geojson: null, project_id: "other" })));
    expect(props.setCorridorGeojson).toHaveBeenCalledWith(null);
  });

  it("loads a pinned baseline as current and clears the baseline state", () => {
    const props = buildHookProps();
    const baselineRun = buildRun({ project_id: "project-baseline" });
    const { result } = renderHook(() => useExploreRunHistory(props));

    act(() => result.current.compareRun(baselineRun));
    expect(result.current.comparisonRun?.id).toBe("run-baseline");

    act(() => result.current.loadRun(baselineRun));

    expect(result.current.comparisonRun).toBeNull();
    expect(props.setQueryText).toHaveBeenCalledWith("Baseline query");
    expect(props.setSelectedProjectId).toHaveBeenCalledWith("project-baseline");
    expect(props.setCorridorGeojson).toHaveBeenCalledWith(corridorGeojson);
    expect(props.setTractMetric).toHaveBeenCalledWith("poverty");
    expect(props.setShowCrashes).toHaveBeenCalledWith(false);
    expect(props.setCrashSeverityFilter).toHaveBeenCalledWith("fatal");
    expect(props.setCrashUserFilter).toHaveBeenCalledWith("pedestrian");
    expect(props.setActiveDatasetOverlayId).toHaveBeenCalledWith(null);
    expect(props.setAnalysisResult).toHaveBeenCalledWith(
      expect.objectContaining({
        runId: "run-baseline",
        projectId: "project-baseline",
        title: "Baseline access check",
        aiInterpretationSource: "fallback",
      })
    );
  });

  it("refuses to compare without a loaded current analysis", () => {
    const props = buildHookProps({ analysisResult: null });
    const { result } = renderHook(() => useExploreRunHistory(props));

    act(() => result.current.compareRun(buildRun()));

    expect(result.current.comparisonRun).toBeNull();
    expect(props.setError).toHaveBeenCalledWith("Load or run an analysis first, then choose a comparison run.");
  });

  it("strips stored [fact:N] provenance tokens when loading a run's interpretation", () => {
    const props = buildHookProps();
    const baselineRun = buildRun({
      ai_interpretation: "Stored narrative with 12,000 trips. [fact:m_totalTrips] More prose. [fact:s_1]",
    });
    const { result } = renderHook(() => useExploreRunHistory(props));

    act(() => result.current.loadRun(baselineRun));

    expect(props.setAnalysisResult).toHaveBeenCalledWith(
      expect.objectContaining({
        aiInterpretation: "Stored narrative with 12,000 trips. More prose.",
      })
    );
  });

  it("does not erase a deep-linked run while its history read is still in flight", async () => {
    navigationMocks.searchParams = new URLSearchParams("projectId=project-1&runId=run-baseline");
    let releaseFetch!: (value: unknown) => void;
    const pendingFetch = new Promise((resolve) => { releaseFetch = resolve; });
    vi.stubGlobal("fetch", vi.fn(() => pendingFetch));
    const props = buildHookProps({ analysisResult: null });

    renderHook(() => useExploreRunHistory(props));
    await act(async () => Promise.resolve());
    expect(navigationMocks.replace).not.toHaveBeenCalled();

    releaseFetch({ ok: true, json: async () => ({ run: buildRun() }) });
    await waitFor(() => expect(props.setAnalysisResult).toHaveBeenCalled());
    vi.unstubAllGlobals();
  });

  it("restores a deep-linked run's saved project into state and the URL", async () => {
    navigationMocks.searchParams = new URLSearchParams("runId=run-baseline");
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => ({ run: buildRun({ project_id: "project-saved" }) }),
    })));
    const setSelectedProjectId = vi.fn();
    const props = buildHookProps({ analysisResult: null, setSelectedProjectId });

    const { rerender } = renderHook((hookProps) => useExploreRunHistory(hookProps), {
      initialProps: props,
    });
    await waitFor(() => expect(setSelectedProjectId).toHaveBeenCalledWith("project-saved"));
    const restored = vi.mocked(props.setAnalysisResult).mock.calls.at(-1)?.[0] as AnalysisResult;
    navigationMocks.searchParams = new URLSearchParams("runId=run-baseline");
    rerender({ ...props, analysisResult: restored });

    await waitFor(() =>
      expect(navigationMocks.replace).toHaveBeenCalledWith(
        "/explore?runId=run-baseline&projectId=project-saved",
        { scroll: false },
      ),
    );
    vi.unstubAllGlobals();
  });

  it("keeps the name of the result card in the address, which the card reads once the run is on the page", async () => {
    window.history.replaceState(null, "", "/explore#analysis-run-result");
    renderHook(() => useExploreRunHistory(buildHookProps()));
    await waitFor(() => expect(navigationMocks.replace).toHaveBeenCalledWith("/explore?runId=run-current#analysis-run-result", { scroll: false }));
    window.history.replaceState(null, "", "/");
  });

  /** Answers each by-id read from `stored`; any other request fails the test. */
  function stubStoredRuns(stored: Record<string, Run>) {
    const fetchMock = vi.fn(async (url: string) => {
      const params = new URL(url, "http://localhost").searchParams;
      const id = params.get("id");
      if (!id) throw new Error(`Unexpected list read: ${url}`);
      return stored[id]
        ? { ok: true, status: 200, json: async () => ({ run: stored[id] }) }
        : { ok: false, status: 404, json: async () => ({ error: "Run not found" }) };
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  it("opens a linked pair by reading only those two runs", async () => {
    navigationMocks.searchParams = new URLSearchParams("runId=run-old&baselineRunId=run-baseline");
    const fetchMock = stubStoredRuns({ "run-old": buildRun({ id: "run-old" }), "run-baseline": buildRun() });
    const props = buildHookProps({ analysisResult: null });
    const { result } = renderHook(() => useExploreRunHistory(props));

    await waitFor(() => expect(result.current.comparisonRun?.id).toBe("run-baseline"));
    expect(props.setAnalysisResult).toHaveBeenCalledWith(expect.objectContaining({ runId: "run-old" }));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    vi.unstubAllGlobals();
  });

  it("opens the run and says so when the linked baseline is missing", async () => {
    navigationMocks.searchParams = new URLSearchParams("runId=run-old&baselineRunId=run-gone");
    stubStoredRuns({ "run-old": buildRun({ id: "run-old" }) });
    const props = buildHookProps({ analysisResult: null });
    const { result } = renderHook(() => useExploreRunHistory(props));

    await waitFor(() =>
      expect(props.setError).toHaveBeenLastCalledWith(
        "The baseline run in this link was not found. Choose another from the run history."
      )
    );
    expect(props.setAnalysisResult).toHaveBeenCalledWith(expect.objectContaining({ runId: "run-old" }));
    expect(result.current.comparisonRun).toBeNull();
    vi.unstubAllGlobals();
  });

  it("says a linked run was not found", async () => {
    navigationMocks.searchParams = new URLSearchParams("runId=run-gone");
    stubStoredRuns({});
    const props = buildHookProps({ analysisResult: null });
    renderHook(() => useExploreRunHistory(props));

    await waitFor(() =>
      expect(props.setError).toHaveBeenCalledWith("The run in this link was not found in this workspace.")
    );
    expect(props.setAnalysisResult).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe("ExploreRunHistoryPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("maps Explore run state into the shared RunHistory component", () => {
    const onLoadRun = vi.fn();
    const onCompareRun = vi.fn();
    const onClearComparison = vi.fn();

    render(
      <ExploreRunHistoryPanel canDelete
        workspaceId="workspace-1"
        analysisResult={buildAnalysisResult()}
        comparisonRun={buildRun()}
        queryText="Fallback query"
        onLoadRun={onLoadRun}
        onCompareRun={onCompareRun}
        onClearComparison={onClearComparison}
      />
    );

    expect(screen.getByTestId("run-history")).toHaveTextContent("Current access check");
    expect(runHistoryRenderMock).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "workspace-1",
        onLoadRun,
        onCompareRun,
        onClearComparison,
        currentRunId: "run-current",
        currentRunTitle: "Current access check",
        currentRunCreatedAt: "2026-04-20T10:00:00.000Z",
        comparisonRunId: "run-baseline",
        comparisonRunTitle: "Baseline access check",
        comparisonRunCreatedAt: "2026-04-19T10:00:00.000Z",
      })
    );
  });

  it("falls back to a generated current title before a run has a saved title", () => {
    render(
      <ExploreRunHistoryPanel canDelete
        workspaceId="workspace-1"
        analysisResult={null}
        comparisonRun={null}
        queryText="which neighborhoods lack transit"
        onLoadRun={vi.fn()}
        onCompareRun={vi.fn()}
        onClearComparison={vi.fn()}
      />
    );

    expect(runHistoryRenderMock).toHaveBeenCalledWith(
      expect.objectContaining({
        currentRunTitle: "which neighborhoods lack transit",
        currentRunId: undefined,
        comparisonRunId: undefined,
      })
    );
  });
});
