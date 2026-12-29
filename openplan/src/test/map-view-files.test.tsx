import "@testing-library/jest-dom";
import { useEffect } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CartographicProvider, useWorkspaceMapLayers, useCartographicLayers, LAYER_KEYS,
} from "@/components/cartographic/cartographic-context";
import { MapViewFiles } from "@/components/cartographic/map-view-files";
import { checkMapView, mapViewCamera, readMapView, saveMapView } from "@/lib/cartographic/map-view";
import { mapLayerRow } from "@/lib/workspace-gis/store";
import { downloadText } from "@/lib/export/download";
import type { WorkspaceGisLayerListing } from "@/lib/workspace-gis/types";
import type { Wgs84Bbox } from "@/lib/geo/wgs84-bounds";

vi.mock("@/lib/export/download", () => ({ downloadText: vi.fn() }));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const workspaceId = id(1);
const bounds: Wgs84Bbox = [-121, 38, -120, 39];

function listing(index: number, upload = index + 10): WorkspaceGisLayerListing {
  return { layer: mapLayerRow({
    id: id(index), workspace_id: workspaceId, name: "Road " + index, sort_order: -index,
    display_color: "#222333", display_line_width: 3, display_opacity: 0.6, default_visible: true,
    label_field: "private attribute", description: "https://private.example.org",
    current_version: { id: id(upload), layer_id: id(index), version_number: upload, ingest_status: "ready",
      source_filename: "private-file.geojson" },
  }), notes: ["private notes"] };
}
const originals = [listing(2), listing(3)];
const saved = saveMapView(workspaceId, "safety", bounds, [], originals, { [id(2)]: true, [id(3)]: true });
const asFile = (text: string, type = "application/json") =>
  Object.assign(new File([text], "openplan-view.json", { type }), { text: vi.fn(async () => text) });
const camera = { bounds: () => bounds, restore: vi.fn() };

function Device({ catalog }: { catalog: WorkspaceGisLayerListing[] }) {
  const { registerWorkspaceLayers, workspaceLayers, workspaceLayerVisibility } = useWorkspaceMapLayers();
  const { layers } = useCartographicLayers();
  useEffect(() => registerWorkspaceLayers(catalog, workspaceId), [catalog, registerWorkspaceLayers]);
  return <>
    <MapViewFiles workspaceId={workspaceId} module="aerial" camera={camera} />
    <output data-testid="drawing">{workspaceLayers.filter(({ layer }) => workspaceLayerVisibility[layer.id])
      .map(({ layer }) => layer.name + " " + layer.style.color).join(",")} {String(layers.projects)}</output>
  </>;
}
function mount(catalog = originals) {
  return render(<CartographicProvider><Device catalog={catalog} /></CartographicProvider>);
}
function choose(text: string) {
  fireEvent.change(screen.getByLabelText("View file"), { target: { files: [asFile(text)] } });
}
function respond(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}
function aerialFile() {
  return JSON.stringify({ ...JSON.parse(saved), module: "aerial", switches: LAYER_KEYS.map(() => false) });
}

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("private map views", () => {
  it("reopens the same extent and two ordered, styled layers on a second device", async () => {
    const first = mount();
    fireEvent.click(screen.getByText("Save view"));
    const content = String(vi.mocked(downloadText).mock.calls[0][0]);
    expect(content).not.toMatch(/private|Road|http|token|feature/i);
    const view = JSON.parse(content);
    expect(view.layers.map((layer: { id: string }) => layer.id)).toEqual([id(3), id(2)]);
    expect(view.layers[0]).toEqual({ id: id(3), versionId: id(13), color: "#222333", opacity: 0.6, lineWidth: 3 });
    first.unmount();
    const catalog = [listing(2), listing(3), listing(4)];
    catalog[0].layer.style.color = "#ffffff";
    vi.stubGlobal("fetch", vi.fn(async () => respond({ workspaceId, layers: catalog })));
    mount(catalog);
    choose(content);
    const apply = await screen.findByText("Apply view");
    // The saved switches are the ones already on screen, so nothing is announced.
    expect(screen.queryByText(/Map switches change/)).toBeNull();
    fireEvent.click(apply);
    await screen.findByText("View opened.");
    expect(camera.restore).toHaveBeenCalledWith(bounds);
    expect(screen.getByTestId("drawing")).toHaveTextContent("Road 3 #222333,Road 2 #222333 true");
    expect(catalog[0].layer.style.color).toBe("#ffffff");
  });

  it("checks changed versions before preview and again before applying", async () => {
    let upload = 21;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const next = listing(2, upload);
      return url.endsWith(id(2))
        ? respond({ layer: next.layer, versions: [originals[0].layer.currentVersion] })
        : respond({ workspaceId, layers: [next, listing(3)] });
    }));
    mount();
    choose(aerialFile());
    expect(await screen.findByRole("alert")).toHaveTextContent("Road 2 (version 21)");
    expect(screen.getByText(/turn off the rest\. Map switches change to match the file\./)).toBeInTheDocument();
    upload = 22;
    fireEvent.click(screen.getByText("Use current versions"));
    expect(await screen.findByRole("alert")).toHaveTextContent("version 22");
    expect(camera.restore).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Use current versions"));
    await screen.findByText("View opened with current versions.");
    expect(screen.getByTestId("drawing")).toHaveTextContent("false");
    expect(camera.restore).toHaveBeenCalledOnce();
  });

  it("refuses missing layers, changed access, failed reads and foreign versions without showing details", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(respond({ workspaceId, layers: originals }))
      .mockResolvedValueOnce(respond({ workspaceId, layers: [listing(2)] }))
      .mockResolvedValueOnce(respond({ workspaceId: id(9), layers: [] }))
      .mockResolvedValueOnce(respond({ error: "secret" }, 500))
      .mockResolvedValueOnce(respond({ workspaceId, layers: [listing(2, 99), listing(3)] }))
      .mockResolvedValueOnce(respond({ layer: listing(2, 99).layer, versions: [listing(8, 12).layer.currentVersion] }));
    vi.stubGlobal("fetch", fetchMock);
    mount([]);
    choose(aerialFile());
    fireEvent.click(await screen.findByText("Apply view"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Layer 1");
    for (const phrase of ["Could not verify", "Could not verify", "Layer 2"]) {
      choose(aerialFile());
      expect(await screen.findByRole("alert")).toHaveTextContent(phrase);
      expect(screen.getByRole("alert")).not.toHaveTextContent(/Road|secret|00000/);
      expect(screen.queryByText("Apply view")).toBeNull();
    }
    expect(camera.restore).not.toHaveBeenCalled();
  });

  it("rejects the wrong workspace, module, type, size and edited content before requesting a catalog", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const open = (file: File) => readMapView(file, workspaceId, "safety", 0);
    const huge = asFile(" ".repeat(65537));
    await expect(open(huge)).rejects.toThrow();
    expect(huge.text).not.toHaveBeenCalled();
    await expect(open(asFile(saved, "text/html"))).rejects.toThrow();
    const view = JSON.parse(saved);
    for (const patch of [
      { format: "GeoJSON" }, { workspaceId: id(7) }, { module: "explore" }, { token: "private" },
      { layers: [view.layers[0], view.layers[0]] }, { bounds: [1, 2, 1, 3] }, { bounds: [-200, 1, 2, 3] },
      { layers: [{ ...view.layers[0], id: "../other" }] }, { layers: [{ ...view.layers[0], opacity: 0 }] },
      { layers: [{ ...view.layers[0], geometry: {} }] }, { switches: ["true"] },
    ]) await expect(open(asFile(JSON.stringify({ ...view, ...patch })))).rejects.toThrow();
    await expect(open(asFile("{"))).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
    vi.stubGlobal("fetch", vi.fn(async () => respond({ layers: [], workspaceId: id(8) })));
    await expect(checkMapView({ ...view, layers: [] })).rejects.toThrow();
  });

  it("fits the saved bounds without a second padding inset", () => {
    const fitBounds = vi.fn();
    const map = { fitBounds, getBounds: () => ({ getWest: () => -121, getSouth: () => 38, getEast: () => -120, getNorth: () => 39 }) };
    const view = mapViewCamera({ current: map } as unknown as Parameters<typeof mapViewCamera>[0]);
    expect(view.bounds()).toEqual(bounds);
    view.restore(bounds);
    expect(fitBounds).toHaveBeenCalledWith(bounds, expect.objectContaining({ duration: 0, padding: 0 }));
  });
});
