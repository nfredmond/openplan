"use client";

import Link from "next/link";

import { useAerialOrthoLayers } from "./aerial-ortho-layer-context";

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(value: string | null): string | null {
  const date = value?.slice(0, 10);
  return date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;
}

function shortHash(checksum: string): string {
  return `${checksum.slice(0, 12)}...`;
}

export function AerialOrthoLayersPanel({
  compact = false,
  mapReady = true,
}: {
  compact?: boolean;
  /** Without a map the previews are listed and their controls are off. */
  mapReady?: boolean;
}) {
  const { loading, catalogState, layers, notes, selected, failures, toggleSelected, requestFocus } = useAerialOrthoLayers();
  const onCount = layers.filter((layer) => selected[layer.custodyId] === true).length;

  return (
    <section aria-label="Aerial imagery layers" data-testid="aerial-ortho-layers-panel">
      <div className={compact ? "mb-2 flex items-center justify-between gap-2" : "op-cart-layers__hd op-cart-layers__hd--sub"}>
        <h3>Aerial imagery</h3>
        {compact && !loading && (mapReady || layers.length === 0) ? (
          <span className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground">
            {layers.length === 0 ? "None ready" : `${onCount} of ${layers.length} on`}
          </span>
        ) : null}
      </div>

      {loading ? (
        <p className={compact ? "text-xs text-muted-foreground" : "op-cart-layer-item__note"} role="status">
          Loading aerial imagery…
        </p>
      ) : catalogState === "unreadable" ? (
        <p className={compact ? "text-xs text-destructive" : "op-cart-layer-item__note"} role="alert">
          {notes[0]}
        </p>
      ) : layers.length === 0 ? (
        <p className={compact ? "text-xs text-muted-foreground" : "px-3.5 pb-3 text-xs text-muted-foreground"}>
          {catalogState === "unavailable"
            ? "Processed previews exist, but none has been checked and placed on the map yet."
            : "No finished imagery to show on the map yet."}
          {compact && <> <Link href="/aerial" className="underline underline-offset-2">Open Aerial</Link></>}
        </p>
      ) : (
        <ul className={compact ? "flex flex-col gap-2" : "op-cart-layers__list"} role="list">
          {layers.map((layer) => (
            <li key={layer.custodyId}>
              <label className={compact ? "flex items-start gap-2 text-sm" : "op-cart-layer-item"}>
                <input
                  data-nothing-to-save
                  type="checkbox"
                  disabled={!mapReady}
                  checked={mapReady && selected[layer.custodyId] === true}
                  onChange={() => toggleSelected(layer.custodyId)}
                />
                <span className="min-w-0 flex-1">
                  <span className={compact ? "block truncate" : "op-cart-layer-item__label"}>
                    {layer.missionTitle}
                  </span>
                  <span className={compact ? "block text-xs text-muted-foreground" : "op-cart-layer-item__note"}>
                    {layer.projectName ? `${layer.projectName} · ` : ""}{formatBytes(layer.byteSize)} preview
                  </span>
                  {failures[layer.custodyId] ? (
                    <span className="block text-xs text-destructive" role="alert">
                      Could not load this preview: {failures[layer.custodyId]}
                    </span>
                  ) : null}
                  <details className="mt-1 text-xs text-muted-foreground">
                    <summary className="cursor-pointer">Storage and placement</summary>
                    <span className="block">SHA-256 {shortHash(layer.checksumSha256)}</span>
                    {formatDate(layer.collectedAt) ? (
                      <span className="block">Collected {formatDate(layer.collectedAt)}</span>
                    ) : null}
                    {formatDate(layer.heldAt) ? (
                      <span className="block">Held {formatDate(layer.heldAt)}</span>
                    ) : null}
                    {layer.pixelSizeM !== null ? (
                      <span className="block">Ground sample distance {layer.pixelSizeM} m</span>
                    ) : null}
                    {layer.nativeCrs ? <span className="block">Native CRS {layer.nativeCrs}</span> : null}
                  </details>
                </span>
              </label>
              {mapReady && selected[layer.custodyId] === true ? (
                <button
                  type="button"
                  className="ml-6 mt-1 text-xs underline underline-offset-2"
                  onClick={() => requestFocus(layer.custodyId)}
                >
                  Zoom to preview
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {notes.length > 0 && catalogState !== "unreadable" ? (
        <details className={compact ? "mt-3" : "op-cart-layers__ft"}>
          <summary className="cursor-pointer text-xs text-muted-foreground">
            {notes.length === 1 ? "1 imagery note" : `${notes.length} imagery notes`}
          </summary>
          {notes.map((note) => (
            <p key={note} className="mt-1 text-xs text-muted-foreground">{note}</p>
          ))}
        </details>
      ) : null}
    </section>
  );
}
