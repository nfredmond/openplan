import Link from "next/link";

import type { useWorkspaceGisMapBinding } from "./use-workspace-gis-map-binding";

export type LayerCatalog = ReturnType<typeof useWorkspaceGisMapBinding>["catalog"];

/** The list can be read even when the site has no map to draw it on. */
export function WorkspaceLayerNotice({ catalog, empty }: { catalog: LayerCatalog; empty: boolean }) {
  if (catalog.status === "loading") return <p role="status">Loading map layers…</p>;
  if (catalog.status === "failed") {
    return (
      <div role="alert">
        Could not load the map layers.
        <button type="button" className="block min-h-11 underline" onClick={catalog.retry}>
          Try again
        </button>
      </div>
    );
  }
  return (
    <>
      {!catalog.mapReady && (
        <p>{catalog.noMap ? "Layers appear on a map. This site has no map set up." : "Layer switches work when the map is ready."}</p>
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
