import Link from "next/link";
import { useLayoutEffect, useRef } from "react";

import type { useWorkspaceGisMapBinding } from "./use-workspace-gis-map-binding";

export type LayerCatalog = ReturnType<typeof useWorkspaceGisMapBinding>["catalog"];

/** A list that did not load. The button stays while it retries, so it keeps keyboard focus. */
export function LayerListRetry({ error, onRetry }: { error: string | null; onRetry: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const pressed = button.current;
    return () => {
      // The list arrived. Focus moves to its panel, not the top of the page.
      if (!pressed || document.activeElement !== pressed) return;
      const panel = pressed.closest<HTMLElement>("section, aside");
      if (!panel) return;
      panel.tabIndex = -1;
      panel.focus();
    };
  }, []);

  return (
    <div>
      {error ? <p role="alert">{error}</p> : <p role="status">Loading map layers…</p>}
      <button
        ref={button}
        type="button"
        className="block min-h-11 underline aria-disabled:opacity-60"
        aria-disabled={!error}
        onClick={() => {
          if (error) onRetry();
        }}
      >
        Try again
      </button>
    </div>
  );
}

/** The list can be read even when the site has no map to draw it on. */
export function WorkspaceLayerNotice({ catalog, empty }: { catalog: LayerCatalog; empty: boolean }) {
  if (catalog.status !== "ready") {
    return catalog.retry ? (
      <LayerListRetry error={catalog.status === "failed" ? catalog.error : null} onRetry={catalog.retry} />
    ) : (
      <p role="status">Loading map layers…</p>
    );
  }
  return (
    <>
      {!catalog.mapReady && (
        <p>
          {catalog.noMap
            ? "Layers appear on a map. This site has no map set up."
            : "Layer switches need the map, which is not showing."}
        </p>
      )}
      {empty && (
        <p>
          No layers uploaded yet. Add a shapefile, GeoJSON or KML in the{" "}
          <Link href="/data-hub" className="underline underline-offset-2">data hub</Link>.
        </p>
      )}
    </>
  );
}
