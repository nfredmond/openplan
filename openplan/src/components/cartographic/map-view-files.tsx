"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { downloadText } from "@/lib/export/download";
import {
  checkMapView, readMapView, saveMapView, ViewError, type MapView, type ViewCamera,
} from "@/lib/cartographic/map-view";
import { LAYER_KEYS, useCartographicLayers, useWorkspaceMapLayers } from "./cartographic-context";

type Preview = { view: MapView; versions: string[]; changed: string[] };

export function MapViewFiles({ workspaceId, module, camera }: {
  workspaceId: string;
  module: MapView["module"];
  camera: ViewCamera;
}) {
  const { layers, setLayer } = useCartographicLayers();
  const {
    workspaceLayers, workspaceLayerVisibility, workspaceCatalogError,
    registerWorkspaceLayers, visibilityWorkspaceId,
  } = useWorkspaceMapLayers();
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const switches = module === "aerial" ? LAYER_KEYS.map(key => layers[key]) : [];
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  function save() {
    setPreview(null);
    setStatus("");
    setError("");
    try {
      const content = saveMapView(workspaceId, module, camera.bounds(), switches, workspaceLayers, workspaceLayerVisibility);
      downloadText(content, "openplan-view.json", "application/json");
      setStatus("View file ready. Keep it within your team.");
    } catch {
      setError("Could not save. Check the map extent and choose up to 128 layers with finished uploads.");
    }
  }

  async function check(source: File | Preview) {
    setBusy(true);
    setError("");
    setStatus("");
    setPreview(null);
    try {
      const applying = "view" in source;
      const view = applying ? source.view : await readMapView(source, workspaceId, module, switches.length);
      const { listings, versions, changed } = await checkMapView(view);
      if (!active.current) return;
      if (!applying || versions.some((id, index) => id !== source.versions[index])) {
        setPreview({ view, versions, changed });
        return;
      }
      camera.restore(view.bounds);
      registerWorkspaceLayers(listings, workspaceId, new Set(view.layers.map(layer => layer.id)));
      if (module === "aerial") LAYER_KEYS.forEach((key, index) => setLayer(key, view.switches[index]));
      setStatus(changed.length ? "View opened with current versions." : "View opened.");
    } catch (cause) {
      setError(cause instanceof ViewError ? cause.message : "Could not verify map access. Reload and try again.");
    } finally {
      setBusy(false);
    }
  }

  const loading = visibilityWorkspaceId !== workspaceId;
  return (
    <section aria-label="Map view files" className="space-y-2 p-2 text-xs [overflow-wrap:anywhere] print:hidden">
      <h3 className="font-semibold">Map view</h3>
      <p>Keep files private. Save the extent and agency layers{module === "aerial" ? " with map switches" : ""}.
        {" "}Imagery, filters and background stay as they are.</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="xs" variant="outline" onClick={save} disabled={busy || loading || !!workspaceCatalogError}>Save view</Button>
        <Button type="button" size="xs" variant="outline" onClick={() => input.current?.click()} disabled={busy || (loading && !workspaceCatalogError)}>Open view</Button>
        <input ref={input} hidden type="file" accept=".json,application/json" aria-label="View file" onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void check(file);
        }} />
      </div>
      {error && <p role="alert">{error}</p>}
      <p role="status">{busy ? "Checking access and versions…" : loading && !workspaceCatalogError ? "Loading layers…" : status}</p>
      {preview && (
        <div className="space-y-2">
          <p role="status">
            {preview.view.layers.length === 0 ? "Turn off all agency layers." :
              `Show ${preview.view.layers.length} agency ${preview.view.layers.length === 1 ? "layer" : "layers"} and turn off the rest.`}
            {preview.view.switches.some((on, index) => on !== switches[index]) && " Map switches change to match the file."}
          </p>
          {preview.changed.length > 0 && (
            <p role="alert">Versions changed. Use these current versions? {preview.changed.join(", ")}</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="xs" onClick={() => void check(preview)}>
              {preview.changed.length ? "Use current versions" : "Apply view"}
            </Button>
            <Button type="button" size="xs" variant="outline" onClick={() => setPreview(null)}>Cancel</Button>
          </div>
        </div>
      )}
    </section>
  );
}
