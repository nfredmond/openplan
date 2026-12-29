import { act, render, fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mapLibraryLoaded } from "@/test/helpers/map-library";

type MockMap = { keyboard: { disable: ReturnType<typeof vi.fn> }; [k: string]: unknown };

const mapboxMocks = vi.hoisted(() => {
  const instances: MockMap[] = [];
  const Map = vi.fn(function MockMap() {
    let center={lng:-121.5,lat:39.25};
    const instance = {
      keyboard: { disable: vi.fn() },
      addControl: vi.fn(),
      on: vi.fn(),
      // A real map can take a listener off; the style wait does on unmount.
      off: vi.fn(),
      getCanvas: vi.fn(() => ({ setAttribute: vi.fn() })),
      getCenter: vi.fn(() => center),
      panBy: vi.fn((offset:number[],options?:{duration:number})=>{if(options?.duration===0)center={lng:center.lng+offset[0]/1000,lat:center.lat-offset[1]/1000};}),
      zoomIn: vi.fn(),
      zoomOut: vi.fn(),
      isStyleLoaded: vi.fn(() => false),
      getSource: vi.fn(() => null),
      project: vi.fn(() => ({ x: 0, y: 0 })),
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

const ORIGINAL_TOKEN = process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN;

async function renderPicker(onChange: (g: unknown) => void) {
  vi.resetModules();
  const { GeometryPickerMap } = await import("@/components/engagement/geometry-picker-map");
  const utils = render(<GeometryPickerMap onGeometryChange={onChange} />);
  await mapLibraryLoaded();
  const events = mapboxMocks.instances[0].on as ReturnType<typeof vi.fn>;
  const load = events.mock.calls.find(([event]) => event === "load")?.[1];
  act(() => { load(); });
  return utils;
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN = "pk.test-token";
  mapboxMocks.instances.length = 0;
  mapboxMocks.Map.mockClear();
});

afterEach(() => {
  process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN = ORIGINAL_TOKEN;
});

describe("GeometryPickerMap keyboard accessibility (WCAG 2.1.1)", () => {
  it("protects the saved point from pointer, keyboard and mode changes before load", async () => {
    vi.resetModules();
    const { GeometryPickerMap } = await import("@/components/engagement/geometry-picker-map");
    const change = vi.fn();
    const view = render(<GeometryPickerMap geometry={{ type: "Point", coordinates: [-120, 40] }} onGeometryChange={change} />);
    await mapLibraryLoaded();
    const events = mapboxMocks.instances[0].on as ReturnType<typeof vi.fn>;
    const emit = (name: string) => act(() => {
      const handler = events.mock.calls.find(([event]) => event === name)![1];
      handler({ lngLat: { lng: -121, lat: 38 }, preventDefault: vi.fn() });
    });
    const box = view.getByRole("application");
    emit("click");
    emit("contextmenu");
    fireEvent.keyDown(box, { key: "Enter" });
    fireEvent.click(view.getByRole("button", { name: "A street or path" }));
    expect(change).not.toHaveBeenCalled();
    emit("load");
    emit("click");
    expect(change).toHaveBeenLastCalledWith({ type: "Point", coordinates: [-121, 38] });
    emit("contextmenu");
    expect(change).toHaveBeenLastCalledWith(null);
  });

  it("exposes the map as a single focusable application widget with instructions", async () => {
    const { getByRole } = await renderPicker(() => {});
    const app = getByRole("application");
    expect(app).toHaveAttribute("tabindex", "0");
    // Reworded 2026-08-13 with the rest of this map's copy: "Interactive
    // drawing map" and "Drawing map, point mode" were English literals in a
    // component two PUBLIC pages mount, and the second named the mode in words
    // ("point mode") that only mean something to whoever wrote them.
    expect(app).toHaveAttribute("aria-roledescription", "Map you can draw on");
    expect(app.getAttribute("aria-label")).toMatch(/mark the place you mean/i);
    expect(app).toHaveAttribute("aria-describedby");
    // Mapbox's own keyboard handler is disabled so the widget owns key handling.
    expect(mapboxMocks.instances[0].keyboard.disable).toHaveBeenCalled();
  });

  it("places a point at the map center on Enter", async () => {
    const onChange = vi.fn();
    const { getByRole } = await renderPicker(onChange);
    fireEvent.keyDown(getByRole("application"), { key: "Enter" });
    expect(mapboxMocks.instances[0].getCenter).toHaveBeenCalled();
    expect(onChange).toHaveBeenLastCalledWith({ type: "Point", coordinates: [-121.5, 39.25] });
  });

  it("pans with arrow keys and zooms with +/-", async () => {
    const { getByRole } = await renderPicker(() => {});
    const app = getByRole("application");
    const map = mapboxMocks.instances[0];
    fireEvent.keyDown(app, { key: "ArrowUp" });
    fireEvent.keyDown(app, { key: "ArrowRight" });
    fireEvent.keyDown(app, { key: "+" });
    expect(map.panBy).toHaveBeenCalledWith([0, -64], {duration:0});
    expect(map.panBy).toHaveBeenCalledWith([64, 0], {duration:0});
    expect(map.zoomIn).toHaveBeenCalled();
  });

  it("builds a line over successive Enters and removes the last vertex on Backspace", async () => {
    const onChange = vi.fn();
    const { getByRole } = await renderPicker(onChange);
    fireEvent.click(getByRole("button", { name: "A street or path" }));
    const app = getByRole("application");
    fireEvent.keyDown(app, { key: "Enter" });
    fireEvent.keyDown(app, { key: "ArrowRight" });
    fireEvent.keyDown(app, { key: "Enter" });
    expect(onChange).toHaveBeenLastCalledWith({
      type: "LineString",
      coordinates: [
        [-121.5, 39.25],
        [-121.436, 39.25],
      ],
    });
    fireEvent.keyDown(app, { key: "Backspace" });
    // one vertex left → not a valid line → null geometry
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("announces changes through a polite live region", async () => {
    const { getByRole } = await renderPicker(() => {});
    fireEvent.keyDown(getByRole("application"), { key: "Enter" });
    const status = getByRole("status");
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(status.textContent).toMatch(/marked/i);
  });

  it("re-announces repeat actions with identical wording (live region still mutates)", async () => {
    const { getByRole } = await renderPicker(() => {});
    const app = getByRole("application");
    const status = getByRole("status");
    fireEvent.keyDown(app, { key: "Enter" });
    const first = status.textContent;
    fireEvent.keyDown(app, { key: "Enter" }); // same "Point placed" wording
    const second = status.textContent;
    expect(first).toMatch(/marked/i);
    expect(second).toMatch(/marked/i);
    expect(second).not.toBe(first); // zero-width nonce toggles → DOM changes → SR re-reads
  });

  it("ignores keydowns bubbling from nested controls (e.g. Mapbox zoom buttons)", async () => {
    const onChange = vi.fn();
    const { getByRole } = await renderPicker(onChange);
    const app = getByRole("application");
    const nestedButton = document.createElement("button");
    app.appendChild(nestedButton);
    fireEvent.keyDown(nestedButton, { key: "Enter", bubbles: true });
    // guard: target !== currentTarget → no stray vertex committed
    expect(onChange).not.toHaveBeenCalled();
  });
});
