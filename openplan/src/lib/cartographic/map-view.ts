import type mapboxgl from "mapbox-gl";
import { z } from "zod";
import { readWgs84Viewport, type Wgs84Bbox } from "@/lib/geo/wgs84-bounds";
import { fetchWorkspaceGisLayer, fetchWorkspaceGisLayers } from "@/lib/workspace-gis/client";
import type { WorkspaceGisLayerListing } from "@/lib/workspace-gis/types";

export type ViewCamera = {
  bounds: () => Wgs84Bbox | null;
  restore: (bounds: Wgs84Bbox) => void;
};

export function mapViewCamera(ref: { current: mapboxgl.Map | null }, onRestore?: () => void): ViewCamera {
  return {
    bounds() {
      const b = ref.current?.getBounds();
      return b ? readWgs84Viewport([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]) : null;
    },
    restore(bounds) {
      if (!ref.current) throw new Error("Map unavailable");
      ref.current.fitBounds(bounds, { padding: 0, duration: 0, bearing: 0, pitch: 0 });
      onRestore?.();
    },
  };
}

// Never serialize a listing. Even its metadata can contain source paths,
// attribute names, or free text. Labels always come from the current catalog.
const uuid = z.string().uuid().toLowerCase();
const savedLayer = z.object({
  id: uuid,
  versionId: uuid,
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  opacity: z.number().gt(0).max(1),
  lineWidth: z.number().gt(0).max(12),
}).strict();

const schema = z.object({
  format: z.literal("openplan.map-view.v1"),
  workspaceId: uuid,
  module: z.enum(["aerial", "safety", "explore"]),
  bounds: z.tuple([z.number(), z.number(), z.number(), z.number()])
    .refine((value) => readWgs84Viewport(value) !== null),
  // The shared map's fixed switches, in LAYER_KEYS order.
  switches: z.array(z.boolean()).max(32),
  layers: z.array(savedLayer).max(128),
}).strict().refine(({ layers }) => new Set(layers.map(layer => layer.id)).size === layers.length);

export type MapView = z.infer<typeof schema>;
const MAX_BYTES = 64 * 1024;

export function saveMapView(
  workspaceId: string, module: MapView["module"], bounds: Wgs84Bbox | null,
  switches: boolean[], listings: WorkspaceGisLayerListing[], visibility: Record<string, boolean>
): string {
  const layers = listings.filter(({ layer }) => visibility[layer.id])
    .sort((a, b) => a.layer.sortOrder - b.layer.sortOrder)
    .map(({ layer }) => {
      if (layer.workspaceId !== workspaceId || layer.archivedAt || !layer.currentVersion ||
          layer.currentVersion.layerId !== layer.id || layer.currentVersion.ingestStatus !== "ready") {
        throw new Error("Layer unavailable");
      }
      const { color, opacity, lineWidth } = layer.style;
      return { id: layer.id, versionId: layer.currentVersion.id, color, opacity, lineWidth };
    });
  return JSON.stringify(schema.parse({ format: "openplan.map-view.v1", workspaceId, module, bounds, switches, layers }));
}

export class ViewError extends Error {}

export async function readMapView(file: File, workspace: string, module: MapView["module"], switchCount: number) {
  if (!/\.json$/i.test(file.name) || (file.type && file.type !== "application/json") || !file.size || file.size > MAX_BYTES) {
    throw new ViewError("Choose an OpenPlan view file (.json) up to 64 KB.");
  }
  let view: MapView;
  try {
    view = schema.parse(JSON.parse(await file.text()));
    if (view.switches.length !== switchCount) throw new Error();
  } catch {
    throw new ViewError("Invalid view file. Save the view again.");
  }
  if (view.workspaceId !== workspace) throw new ViewError("Open this file in its original workspace.");
  if (view.module !== module) throw new ViewError("Open this file in the map where it was saved.");
  return view;
}

// Resolve from a fresh, permission-scoped list even for a view with zero uploads.
// No camera change, names or partial preview until all saved references pass.
export async function checkMapView(view: MapView) {
  const catalog = await fetchWorkspaceGisLayers({ expectedWorkspaceId: view.workspaceId });
  const byId = new Map(catalog.map(item => [item.layer.id, item]));
  if (catalog.some(({ layer }) => layer.workspaceId !== view.workspaceId || layer.archivedAt)
      || byId.size !== catalog.length) throw new Error("Unexpected catalog");
  const changed: string[] = [];
  const versions: string[] = [];
  const ordered: WorkspaceGisLayerListing[] = [];
  for (const [index, saved] of view.layers.entries()) {
    const item = byId.get(saved.id);
    const current = item?.layer.currentVersion;
    const unavailable = new ViewError(`Layer ${index + 1} or its version is unavailable. Check access or save a new view.`);
    if (!item || !current || current.layerId !== saved.id || current.ingestStatus !== "ready") throw unavailable;
    if (saved.versionId !== current.id) {
      // Only ask about a layer the opener can already see. An arbitrary ID
      // from another layer is not evidence of a replacement.
      const history = await fetchWorkspaceGisLayer(item.layer.id);
      if (history.layer.workspaceId !== view.workspaceId || history.layer.id !== saved.id ||
          history.layer.archivedAt || history.layer.currentVersion?.id !== current.id ||
          !history.versions.some(v => v.id === saved.versionId && v.layerId === saved.id && v.ingestStatus === "ready")) {
        throw unavailable;
      }
      changed.push(`${item.layer.name} (version ${current.versionNumber})`);
    }
    byId.delete(saved.id);
    versions.push(current.id);
    const { color, opacity, lineWidth } = saved;
    ordered.push({ ...item, layer: {
      ...item.layer, style: { ...item.layer.style, color, opacity, lineWidth },
    } });
  }
  // Keep unused layers available, switched off. No edit to the agency catalog.
  const listings = [...ordered, ...byId.values()].map((item, sortOrder) => ({
    ...item, layer: { ...item.layer, sortOrder },
  }));
  return { listings, versions, changed };
}
