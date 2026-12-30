/**
 * CORRIDOR ANALYSIS CHOOSES THINGS BEFORE ITS MAP EXISTS.
 *
 * The map library downloads after the page opens, so the project's area, a
 * result or a crash filter can be set while there is no map, or while a failed
 * one waits for Try again. The map that then appears must show them. WebGL is a
 * double here: this proves the calls, not the picture.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CartographicProvider } from "@/components/cartographic/cartographic-context";
import { buildCrashLayerFilter } from "@/app/(app)/explore/_components/_helpers";
import { buildTractMetricPaintExpression } from "@/app/(app)/explore/_components/explore-tract-layer-state";
import {
  createMapboxGlModuleFake,
  failNextFakeMapConstruction,
  fakeMaps,
  lastFakeMap,
  resetFakeMaps,
} from "@/test/helpers/mapbox-gl-fake";

vi.mock("next/navigation", () => ({
  usePathname: () => "/explore",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const AREA = {
  type: "Polygon",
  coordinates: [[[-83.05, 39.92], [-82.95, 39.92], [-82.95, 39.98], [-83.05, 39.98], [-83.05, 39.92]]],
} as const;

beforeEach(() => {
  vi.resetModules();
  resetFakeMaps();
  vi.stubEnv("NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN", "pk.test-token-for-corridor-analysis");
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
});

afterEach(() => {
  cleanup();
  vi.doUnmock("mapbox-gl");
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function finishLoading() {
  act(() => {
    lastFakeMap().loadStyle();
    lastFakeMap().emit("load");
  });
}

describe("the Corridor Analysis map", () => {
  it("offers a retry for a stalled library and recovers when that library arrives late", async () => {
    const library = Promise.withResolvers<void>();
    vi.doMock("mapbox-gl", async () => {
      await library.promise;
      return createMapboxGlModuleFake();
    });
    const { ExploreWorkbench } = await import("@/app/(app)/explore/_components/explore-workbench");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.useFakeTimers();
    try {
      render(<CartographicProvider>
        <ExploreWorkbench projectPlace={null} openedForProject={null} projectAreaNotice={null} />
      </CartographicProvider>);
      expect(screen.getByText("Loading the map…")).toBeInTheDocument();
      act(() => { vi.advanceTimersByTime(15_000); });
      const button = screen.getByRole("button", { name: "Try again" });
      button.focus();
      expect(screen.queryByText("Loading the map…")).toBeNull();
      expect(fakeMaps()).toHaveLength(0);
    } finally {
      vi.useRealTimers();
      library.resolve();
    }
    await waitFor(() => expect(fakeMaps()).toHaveLength(1));
    finishLoading();
    expect(screen.queryByText("Loading the map…")).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it.each([true, false])("waits through first draw and retires stale maps (retry %s)", async (retry) => {
    vi.doMock("mapbox-gl", () => createMapboxGlModuleFake());
    const { ExploreWorkbench } = await import("@/app/(app)/explore/_components/explore-workbench");
    vi.useFakeTimers();
    try {
      const view = render(<CartographicProvider>
        <ExploreWorkbench projectPlace={null} openedForProject={null} projectAreaNotice={null} />
      </CartographicProvider>);
      await act(async () => { await vi.dynamicImportSettled(); });
      const first = lastFakeMap();
      act(() => { vi.advanceTimersByTime(15_000); });
      const button = screen.getByRole("button", { name: "Try again" });
      button.focus();
      expect(first.removed).toBe(false);
      if (retry) {
        fireEvent.click(button);
        await act(async () => { await vi.dynamicImportSettled(); });
        expect(first.removed).toBe(true);
        expect(screen.getByText("Loading the map…")).toBeInTheDocument();
        act(() => { first.emit("load"); vi.advanceTimersByTime(15_000); });
        expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
      }
      finishLoading();
      expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
      expect(fakeMaps().filter((item) => !item.removed)).toHaveLength(1);
      view.unmount();
      expect(lastFakeMap().removed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("draws and frames the project's area once the library arrives", async () => {
    const library = Promise.withResolvers<void>();
    vi.doMock("mapbox-gl", async () => {
      await library.promise;
      return createMapboxGlModuleFake();
    });
    const { ExploreWorkbench } = await import("@/app/(app)/explore/_components/explore-workbench");
    render(
      <CartographicProvider>
        <ExploreWorkbench
          projectPlace={{ label: "Columbus, Ohio", geometry: AREA } as never}
          openedForProject={{ id: "p-1", name: "Broad Street" }}
          projectAreaNotice={null}
        />
      </CartographicProvider>,
    );
    // The area is in use before there is any map to show it on.
    await waitFor(() => expect(screen.getAllByText(/Columbus, Ohio/).length).toBeGreaterThan(0));
    expect(fakeMaps()).toHaveLength(0);

    library.resolve();
    await waitFor(() => expect(fakeMaps()).toHaveLength(1));
    const map = lastFakeMap();
    // A later `easeTo` cancels a `fitBounds` under way, so the order matters.
    const moves: string[] = [];
    vi.spyOn(map, "easeTo").mockImplementation(() => void moves.push("turn"));
    vi.spyOn(map, "fitBounds").mockImplementation((bounds) => void moves.push(JSON.stringify(bounds)));
    finishLoading();

    expect(map.layer("analysis-outline-highlight")).toBeUndefined();
    for (const name of ["analysis-fill", "analysis-outline"]) {
      expect(map.layer(name)?.spec.filter).toContainEqual(["==", ["get", "kind"], "analysis_corridor"]);
    }
    expect(map.sourceData("analysis-result")).toMatchObject({ features: [{ geometry: AREA, properties: { kind: "analysis_corridor", preview: true } }] });
    expect(moves.at(-1)).toBe(JSON.stringify([[-83.05, 39.92], [-82.95, 39.98]]));
  });

  it("applies what was chosen before a retry to the map the retry builds", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.doMock("mapbox-gl", createMapboxGlModuleFake);
    failNextFakeMapConstruction("WebGL");
    const { useExploreMapInstance } = await import("@/app/(app)/explore/_components/use-explore-map-instance");
    const { useExploreMapLayerEffects } = await import("@/app/(app)/explore/_components/use-explore-map-layer-effects");
    const noop = () => undefined;
    function Probe({ chosen }: { chosen: boolean }) {
      const { mapContainerRef, mapRef, mapReady, mapUnavailableReason, retryMap } = useExploreMapInstance();
      useExploreMapLayerEffects({
        mapRef,
        mapReady,
        analysisContext: null,
        activeDatasetOverlayId: null,
        analysisResult: null,
        corridorGeojson: null,
        cameraMode: "regional",
        showPolygonFill: !chosen,
        showPoints: !chosen,
        showTracts: !chosen,
        showCrashes: !chosen,
        tractMetric: chosen ? "income" : "minority",
        crashSeverityFilter: chosen ? "fatal" : "all",
        crashUserFilter: "all",
        setHoveredTract: noop,
        setHoveredCrash: noop,
      });
      return (
        <>
          <div ref={mapContainerRef} />
          {mapUnavailableReason ? <button onClick={retryMap}>Try again</button> : null}
        </>
      );
    }
    const view = render(<Probe chosen={false} />);
    const retry = await screen.findByRole("button", { name: "Try again" });
    view.rerender(<Probe chosen />);
    fireEvent.click(retry);
    await waitFor(() => expect(fakeMaps()).toHaveLength(1));
    finishLoading();

    const map = lastFakeMap();
    expect(map.layer("crash-points-core")?.spec.filter).toEqual(buildCrashLayerFilter("fatal", "all"));
    for (const id of ["analysis-fill", "analysis-points", "tract-fill", "crash-points-core"]) {
      expect(map.layer(id)?.spec.layout, id).toEqual({ visibility: "none" });
    }
    expect(map.paintPropertyCalls).toContainEqual({
      layerId: "tract-fill",
      name: "fill-color",
      value: buildTractMetricPaintExpression("income"),
    });
  });
});
