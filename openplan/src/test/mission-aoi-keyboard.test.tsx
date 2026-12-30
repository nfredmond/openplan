import { mapLibraryLoaded } from "@/test/helpers/map-library";
import { act, render, fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AoiPolygon } from "@/components/aerial/mission-aoi-editor";

type MockMap = { keyboard: { disable: ReturnType<typeof vi.fn> }; [k: string]: unknown };

const mapboxMocks = vi.hoisted(() => {
  const instances: MockMap[] = [];
  const Map = vi.fn(function MockMap() {
    const instance = {
      keyboard: { disable: vi.fn() },
      addControl: vi.fn(),
      on: vi.fn(),
      // A real map can take a listener off; the style wait does on unmount.
      off: vi.fn(),
      getCanvas: vi.fn(() => ({ setAttribute: vi.fn() })),
      getCenter: vi.fn(() => ({ lng: -121.5, lat: 39.25 })),
      panBy: vi.fn(),
      zoomIn: vi.fn(),
      zoomOut: vi.fn(),
      isStyleLoaded: vi.fn(() => false),
      getSource: vi.fn(() => null),
      fitBounds: vi.fn(),
      addSource: vi.fn(),
      addLayer: vi.fn(),
      remove: vi.fn(),
    };
    instances.push(instance);
    return instance;
  });
  return { Map, NavigationControl: vi.fn(), instances };
});

vi.mock("mapbox-gl", () => ({
  default: { AttributionControl: class {},
    Map: mapboxMocks.Map,
    NavigationControl: mapboxMocks.NavigationControl,
    accessToken: "",
  },
  Map: mapboxMocks.Map,
  NavigationControl: mapboxMocks.NavigationControl,
}));

const refresh = vi.fn();
const router = { refresh };
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/aerial",
  useSearchParams: () => new URLSearchParams(),
}));

const ORIGINAL_TOKEN = process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN;

const CLOSED_TRIANGLE: AoiPolygon = {
  type: "Polygon",
  coordinates: [
    [
      [-121.0, 39.0],
      [-121.1, 39.0],
      [-121.05, 39.1],
      [-121.0, 39.0],
    ],
  ],
};

async function renderEditor(initialPolygon: AoiPolygon | null = null, loaded = true) {
  vi.resetModules();
  const { MissionAoiEditor } = await import("@/components/aerial/mission-aoi-editor");
  const view = render(<MissionAoiEditor missionId="mission-1" initialPolygon={initialPolygon} />);
  await mapLibraryLoaded();
  if (loaded) act(() => mapHandler("load")({}));
  return view;
}

/** The registered map event handler (handlers are bound once at mount). */
function mapHandler(event: string): (payload: unknown) => void {
  const instance = mapboxMocks.instances[0];
  const call = (instance.on as ReturnType<typeof vi.fn>).mock.calls.find(
    ([name]) => name === event
  );
  if (!call) throw new Error(`No ${event} handler registered`);
  return call[1] as (payload: unknown) => void;
}

function liveRegion(): HTMLElement {
  const region = document.querySelector('[aria-live="polite"]');
  if (!region) throw new Error("No polite live region rendered");
  return region as HTMLElement;
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN = "pk.test-token";
  mapboxMocks.instances.length = 0;
  mapboxMocks.Map.mockClear();
});

afterEach(() => {
  process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN = ORIGINAL_TOKEN;
});

describe("MissionAoiEditor keyboard accessibility (WCAG 2.1.1)", () => {
  it("applies a redrawn boundary to a repeat draft without writing the source mission", async () => {
    vi.resetModules();
    const { MissionAoiEditor } = await import("@/components/aerial/mission-aoi-editor");
    const apply = vi.fn();
    const original = structuredClone(CLOSED_TRIANGLE);
    vi.stubGlobal("fetch", vi.fn());
    try {
      const { getByRole } = render(<MissionAoiEditor initialPolygon={original} onApply={apply} />);
      await mapLibraryLoaded();
      act(() => mapHandler("load")({}));
      const map = getByRole("application");
      fireEvent.keyDown(map, { key: "Escape" });
      const points = [[-118, 36], [-118.01, 36], [-118, 36.01]];
      for (const [lng, lat] of points) {
        act(() => mapHandler("click")({ lngLat: { lng, lat } }));
      }
      fireEvent.keyDown(map, { key: "c" });
      fireEvent.click(getByRole("button", { name: "Use this boundary" }));
      expect(apply).toHaveBeenCalledWith({ type: "Polygon", coordinates: [[...points, points[0]]] });
      expect(original).toEqual(CLOSED_TRIANGLE);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps a drawn boundary and asks when another tab switches workspace, until it is saved", async () => {
    vi.resetModules();
    const { MissionAoiEditor } = await import("@/components/aerial/mission-aoi-editor");
    const { WorkspaceFollower } = await import("@/components/workspaces/workspace-follower");
    const [cedar, willow] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
    const choose = (id: string) => { document.cookie = `openplan_active_workspace=${id}; path=/`; };
    const showTab = () => act(() => { window.dispatchEvent(new Event("focus")); });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
    refresh.mockClear();
    choose(cedar);
    try {
      const { getByRole, queryByRole, findByText } = render(
        <WorkspaceFollower currentWorkspaceId={cedar} workspaces={[{ id: cedar, name: "Cedar Bend" }, { id: willow, name: "Willow Prairie" }]}>
          <MissionAoiEditor missionId="mission-1" initialPolygon={null} />
        </WorkspaceFollower>,
      );
      await mapLibraryLoaded();
      act(() => mapHandler("load")({}));
      const map = getByRole("application");
      for (const key of ["Enter", "Enter", "Enter", "c"]) fireEvent.keyDown(map, { key });
      choose(willow);
      showTab();
      expect(getByRole("alertdialog", { name: "You switched to Willow Prairie in another tab" })).toBeInTheDocument();
      expect(refresh).not.toHaveBeenCalled();

      choose(cedar);
      showTab();
      expect(queryByRole("alertdialog")).toBeNull();
      fireEvent.click(getByRole("button", { name: "Save area" }));
      await findByText("Area saved.");
      choose(willow);
      showTab();
      expect(refresh).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps a saved area intact until load and then accepts pointer edits", async () => {
    const view = await renderEditor(CLOSED_TRIANGLE, false);
    const undo = () => act(() => mapHandler("contextmenu")({ preventDefault: vi.fn() }));
    undo();
    expect(view.getByText("Shape closed (3 points)")).toBeInTheDocument();
    expect(view.getByRole("button", { name: "Clear" })).toBeDisabled();
    act(() => mapHandler("load")({}));
    undo();
    expect(view.getByText("2 points")).toBeInTheDocument();
    act(() => mapHandler("click")({ lngLat: { lng: -121, lat: 38 } }));
    act(() => mapHandler("dblclick")({ preventDefault: vi.fn() }));
    expect(view.getByText("Shape closed (3 points)")).toBeInTheDocument();
  });

  it("ignores early clicks and offers retry until a late first draw", async () => {
    vi.useFakeTimers();
    try {
      const view = await renderEditor(null, false);
      act(() => mapHandler("click")({ lngLat: { lng: -121, lat: 38 } }));
      act(() => mapHandler("dblclick")({ preventDefault: vi.fn() }));
      expect(liveRegion()).toBeEmptyDOMElement();
      act(() => { vi.advanceTimersByTime(15_000); });
      const retry = view.getByRole("button", { name: "Try again" });
      retry.focus();
      act(() => mapHandler("load")({}));
      act(() => { vi.advanceTimersByTime(1); });
      expect(view.getByText("No points yet")).toBeInTheDocument();
      expect(view.getByRole("application")).toHaveFocus();
      expect(mapboxMocks.instances).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("announces the wait on Enter and withholds drawing instructions until load", async () => {
    const view = await renderEditor(null, false);
    const map = view.getByRole("application");
    expect(map).not.toHaveAttribute("aria-describedby");
    fireEvent.keyDown(map, { key: "Enter" });
    expect(view.container.querySelector("[aria-live]")).toHaveTextContent("Loading the map");
    expect(mapboxMocks.instances[0].getCenter).not.toHaveBeenCalled();
    act(() => mapHandler("load")({}));
    expect(map).toHaveAttribute("aria-describedby");
  });

  it("exposes the map as a single focusable application widget with instructions", async () => {
    const { getByRole } = await renderEditor();
    const app = getByRole("application");
    expect(app).toHaveAttribute("tabindex", "0");
    expect(app).toHaveAttribute("aria-roledescription", "Interactive area drawing map");
    expect(app).toHaveAttribute("aria-describedby");
    expect(mapboxMocks.instances[0].keyboard.disable).toHaveBeenCalled();
  });

  it("adds points at the map center on Enter and closes the shape with C", async () => {
    const { getByRole, getByText } = await renderEditor();
    const app = getByRole("application");

    fireEvent.keyDown(app, { key: "Enter" });
    expect(getByText("1 point")).toBeInTheDocument();

    fireEvent.keyDown(app, { key: "Enter" });
    fireEvent.keyDown(app, { key: "Enter" });
    fireEvent.keyDown(app, { key: "c" });
    expect(getByText("Shape closed (3 points)")).toBeInTheDocument();
    expect(liveRegion().textContent).toMatch(/closed with 3 points/i);
  });

  it("speaks of points and shapes in every state, and gives the instructions once", async () => {
    const { container, getByRole } = await renderEditor();
    const app = getByRole("application");
    const plain = () => expect(container.textContent).not.toMatch(/vert(?:ex|ices)|polygon/i);
    const press = (...keys: string[]) => keys.forEach((key) => { fireEvent.keyDown(app, { key }); plain(); });
    plain();
    expect(container.textContent?.match(/double-click/gi)).toHaveLength(1);
    // Too few, a save before closing, closed, a stray point, undo, clear, then the last point undone.
    press("Enter", "c");
    fireEvent.click(getByRole("button", { name: "Save area" }));
    plain();
    press("Enter", "Enter", "c", "Enter", "Backspace", "Escape", "Enter", "Backspace");
  });

  it("refuses to close with fewer than 3 points and announces why", async () => {
    const { getByRole } = await renderEditor();
    const app = getByRole("application");
    fireEvent.keyDown(app, { key: "Enter" });
    fireEvent.keyDown(app, { key: "C" });
    expect(getByRole("alert")).toHaveTextContent("Add at least 3 points before closing the shape.");
    expect(liveRegion().textContent).toMatch(/at least 3 points/i);
  });

  it("pans with arrow keys, zooms with +/-, undoes with Backspace, clears with Escape", async () => {
    const { getByRole, getByText } = await renderEditor();
    const app = getByRole("application");
    const map = mapboxMocks.instances[0];

    fireEvent.keyDown(app, { key: "ArrowDown" });
    fireEvent.keyDown(app, { key: "ArrowLeft" });
    fireEvent.keyDown(app, { key: "-" });
    expect(map.panBy).toHaveBeenCalledWith([0, 64]);
    expect(map.panBy).toHaveBeenCalledWith([-64, 0]);
    expect(map.zoomOut).toHaveBeenCalled();

    fireEvent.keyDown(app, { key: "Enter" });
    fireEvent.keyDown(app, { key: "Enter" });
    fireEvent.keyDown(app, { key: "Backspace" });
    expect(getByText("1 point")).toBeInTheDocument();

    fireEvent.keyDown(app, { key: "Escape" });
    expect(getByText("No points yet")).toBeInTheDocument();
    expect(liveRegion().textContent).toMatch(/cleared/i);
  });

  it("locks a closed shape against stray commits until cleared", async () => {
    const { getByRole, getByText } = await renderEditor();
    const app = getByRole("application");
    fireEvent.keyDown(app, { key: "Enter" });
    fireEvent.keyDown(app, { key: "Enter" });
    fireEvent.keyDown(app, { key: "Enter" });
    fireEvent.keyDown(app, { key: "c" });

    fireEvent.keyDown(app, { key: "Enter" });
    expect(getByText(/shape is closed\. Clear it/)).toBeInTheDocument();
    expect(getByText("Shape closed (3 points)")).toBeInTheDocument();
  });

  it("ignores keydowns bubbling from nested controls (e.g. Mapbox zoom buttons)", async () => {
    const { getByRole, getByText } = await renderEditor();
    const app = getByRole("application");
    const nestedButton = document.createElement("button");
    app.appendChild(nestedButton);
    fireEvent.keyDown(nestedButton, { key: "Enter", bubbles: true });
    expect(getByText("No points yet")).toBeInTheDocument();
  });

  // Regression: the pre-a11y version registered pointer handlers that closed
  // over `status` from the FIRST render. Editing an existing AOI mounted as
  // "closed", so the stale guard swallowed every later click — even after
  // Clear, the editor was dead to pointer input.
  it("accepts pointer clicks again after clearing an initial polygon (stale-closure regression)", async () => {
    const { getByRole, getByText } = await renderEditor(CLOSED_TRIANGLE);
    expect(getByText("Shape closed (3 points)")).toBeInTheDocument();

    const click = mapHandler("click");

    // Closed lock applies to pointer commits too, with an explanation.
    act(() => click({ lngLat: { lng: -121.2, lat: 39.2 } }));
    expect(getByText(/shape is closed\. Clear it/)).toBeInTheDocument();

    fireEvent.click(getByRole("button", { name: "Clear" }));
    act(() => click({ lngLat: { lng: -121.2, lat: 39.2 } }));
    expect(getByText("1 point")).toBeInTheDocument();
  });
});
