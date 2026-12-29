/**
 * WHICH VERSION OF AN AGENCY LAYER A MAP DRAWS, AND WHEN A TICK TAKES EFFECT.
 *
 * Two rules share one hook. Ordinary map use draws whatever version is current,
 * so a layer a colleague replaces mid-session keeps drawing. An opened view file
 * pins the versions the planner approved, and a later one is refused rather
 * than swapped in. The real provider, client and painter run here. Only the
 * map and the network are stood in for, and the network answers 409 by the
 * feature route's own rule: a version was named and it is not the current one.
 */
import "@testing-library/jest-dom";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCallback, useRef } from "react";

import { CartographicProvider, useWorkspaceMapLayers } from "@/components/cartographic/cartographic-context";
import { useWorkspaceGisMapBinding } from "@/components/cartographic/use-workspace-gis-map-binding";
import { workspaceGisDrawingLayerIds, workspaceGisSourceId } from "@/lib/cartographic/workspace-gis-map-layers";
import type { WorkspaceGisLayerListing } from "@/lib/workspace-gis/types";

const WORKSPACE = "ws-1";
const LAYER_ID = "11111111-1111-4111-8111-111111111111";
const DRAWN = workspaceGisDrawingLayerIds(LAYER_ID).filter((id) => !id.endsWith("-label"));

function listing(versionId: string) {
  return {
    layer: {
      id: LAYER_ID, workspaceId: WORKSPACE, projectId: null, name: "Parcels", description: null,
      style: { color: "#c1440e", opacity: 0.8, lineWidth: 1.5, labelField: null },
      defaultVisible: true, sortOrder: 0, archivedAt: null, createdAt: "2026-08-12T00:00:00.000Z",
      currentVersion: { id: versionId, layerId: LAYER_ID, versionNumber: 1 },
    },
    notes: [],
  } as unknown as WorkspaceGisLayerListing;
}

function makeMap() {
  const handlers = new Map<string, Set<() => void>>();
  const visibility = new Map<string, string>();
  const sources = new Map<string, Array<{ properties: { versionId: string } }>>();
  let west = -121.1;
  const state = { styleLoaded: true, redraws: 0 };
  const write = (id: string, data: { features: Array<{ properties: { versionId: string } }> }) => {
    state.redraws += 1;
    sources.set(id, data.features);
  };
  const map = {
    isStyleLoaded: () => state.styleLoaded,
    on: (event: string, handler: () => void) => {
      handlers.set(event, (handlers.get(event) ?? new Set()).add(handler));
    },
    off: (event: string, handler: () => void) => handlers.get(event)?.delete(handler),
    getBounds: () => ({ getWest: () => west, getSouth: () => 39.1, getEast: () => west + 0.2, getNorth: () => 39.3 }),
    getSource: (id: string) => (sources.has(id) ? { setData: (data: never) => write(id, data) } : undefined),
    addSource: (id: string, spec: { data: never }) => write(id, spec.data),
    getLayer: (id: string) => (visibility.has(id) ? { id } : undefined),
    addLayer: (spec: { id: string }) => visibility.set(spec.id, "visible"),
    removeLayer: (id: string) => visibility.delete(id),
    moveLayer: () => undefined,
    setPaintProperty: () => { state.redraws += 1; },
    setLayoutProperty: (id: string, name: string, value: string) => {
      if (name === "visibility") visibility.set(id, value);
    },
  };
  return {
    map,
    state,
    pan() {
      west += 0.5;
      for (const handler of [...(handlers.get("moveend") ?? [])]) handler();
    },
    shown: () => DRAWN.map((id) => visibility.get(id)),
    drawnVersions: () => (sources.get(workspaceGisSourceId(LAYER_ID)) ?? []).map((f) => f.properties.versionId),
  };
}

/** The version the server holds as current, and a gate on the next shape read. */
let current = "v1";
let hold: Promise<void> | null = null;
const shapeReads: Array<string | null> = [];

function respond(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

function Harness({ map }: { map: ReturnType<typeof makeMap>["map"] }) {
  const mapRef = useRef(map as never);
  const anchor = useCallback(() => undefined, []);
  useWorkspaceGisMapBinding({
    mapRef, ready: true, enabled: true, workspaceId: WORKSPACE, theme: "light", resolveAnchorLayerId: anchor,
  });
  const { registerWorkspaceLayers, toggleWorkspaceLayer, workspaceLayerStatus } = useWorkspaceMapLayers();
  return (
    <>
      <button onClick={() => registerWorkspaceLayers([listing("v2")], WORKSPACE, new Set([LAYER_ID]))}>Open view</button>
      <button onClick={() => toggleWorkspaceLayer(LAYER_ID)}>Toggle</button>
      <output data-testid="notes">{Object.values(workspaceLayerStatus).flatMap((status) => status.notes).join(" ")}</output>
    </>
  );
}

async function mountDrawn() {
  const fake = makeMap();
  render(<CartographicProvider><Harness map={fake.map} /></CartographicProvider>);
  await waitFor(() => expect(fake.drawnVersions()).toEqual(["v1"]));
  expect(fake.shown()).toEqual(DRAWN.map(() => "visible"));
  return fake;
}

describe("agency layer versions on a shared map", () => {
  beforeEach(() => {
    current = "v1";
    hold = null;
    shapeReads.length = 0;
    window.localStorage.clear();
    vi.stubGlobal("fetch", vi.fn(async (input: unknown) => {
      const url = new URL(String(input), "https://example.org");
      if (url.pathname === "/api/workspace-gis/layers") return respond({ workspaceId: WORKSPACE, layers: [listing("v1")] });
      const asked = url.searchParams.get("versionId");
      shapeReads.push(asked);
      await hold;
      if (asked !== null && asked !== current) return respond({ error: "The map layer changed. Reopen the view." }, 409);
      return respond({
        type: "FeatureCollection", coverageNotes: [],
        features: [{
          type: "Feature", geometry: { type: "Point", coordinates: [-121, 39.2] },
          properties: { kind: "workspace_gis_feature", layerId: LAYER_ID, versionId: current, featureIndex: 0, attributes: {} },
        }],
      });
    }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  it("keeps drawing a layer a colleague replaced when no view file is open", async () => {
    const fake = await mountDrawn();
    current = "v2";
    act(() => fake.pan());
    await waitFor(() => expect(fake.drawnVersions()).toEqual(["v2"]));
    expect(fake.shown()).toEqual(DRAWN.map(() => "visible"));
    // No version is named, so the route cannot refuse the current one.
    expect(shapeReads).toEqual([null, null]);
    expect(screen.getByTestId("notes")).toBeEmptyDOMElement();
  });

  it("applies a tick at once, without a redraw and while the style is still loading", async () => {
    const fake = await mountDrawn();
    const { redraws } = fake.state;
    fake.state.styleLoaded = false;
    fireEvent.click(screen.getByText("Toggle"));
    expect(fake.shown()).toEqual(DRAWN.map(() => "none"));
    fireEvent.click(screen.getByText("Toggle"));
    expect(fake.shown()).toEqual(DRAWN.map(() => "visible"));
    expect(fake.state.redraws).toBe(redraws);
    expect(shapeReads).toHaveLength(1);
  });

  it("hides an opened view's old shapes until the pinned version arrives, then refuses a later one", async () => {
    const fake = await mountDrawn();
    current = "v2";
    let release = () => {};
    hold = new Promise<void>((resolve) => { release = resolve; });
    fireEvent.click(screen.getByText("Open view"));
    await waitFor(() => expect(shapeReads).toEqual([null, "v2"]));
    // Version 1 is still in the source. It may not show as version 2.
    expect(fake.drawnVersions()).toEqual(["v1"]);
    expect(fake.shown()).toEqual(DRAWN.map(() => "none"));
    hold = null;
    release();
    await waitFor(() => expect(fake.drawnVersions()).toEqual(["v2"]));
    expect(fake.shown()).toEqual(DRAWN.map(() => "visible"));

    current = "v3";
    act(() => fake.pan());
    await waitFor(() => expect(screen.getByTestId("notes")).toHaveTextContent(
      "Parcels: version changed. Reopen the view or reload the map.",
    ));
    expect(shapeReads).toEqual([null, "v2", "v2"]);
    expect(fake.shown()).toEqual(DRAWN.map(() => "none"));
    expect(fake.drawnVersions()).not.toContain("v3");
  });
});
