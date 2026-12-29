"use client";

import { useMapStartup } from "@/lib/maps/use-map-startup";

import { useEffect, useId, useRef, useState } from "react";
import type mapboxgl from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import "maplibre-gl/dist/maplibre-gl.css";
import { MAP_LOADING_SENTENCE, MapRetryButton, MapUnavailableNotice } from "@/components/ui/map-unavailable-notice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StateBlock } from "@/components/ui/state-block";
import {
  bufferCorridorLineToRing,
  DEFAULT_CORRIDOR_BUFFER_METERS,
  type AoiSeedSource,
} from "@/lib/aerial/aoi-seed";
import { CONTINENTAL_US_CENTER } from "@/lib/models/study-area";
import { deploymentMapEngine, startMap, styleForEngine } from "@/lib/maps/map-engine";
import { keepMapSizedToContainer } from "@/lib/mapbox/keep-map-sized";
import { whenStyleAccepts } from "@/lib/maps/when-style-accepts";
import { counted } from "@/lib/text/words";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";

/** Mapbox with a public key, else MapLibre with the operator's open style. */
const MAP_ENGINE = deploymentMapEngine();

/** Zoom for an existing AOI's first paint, before fitBounds frames its ring. */
const EXISTING_AOI_ZOOM = 10;
// A mission with no AOI yet has no geography to show. Opening wide and neutral
// says "pick your area"; opening on a specific town would have told every
// operator, anywhere, that they were somewhere they are not.
const NEUTRAL_ZOOM = 3.4;

export type AoiPolygon = {
  type: "Polygon";
  coordinates: [number, number][][];
};

type EditorStatus = "idle" | "drawing" | "closed";

const KEYBOARD_PAN_STEP_PX = 64;

/**
 * Mission AOI polygon editor. Keyboard support follows the house pattern from
 * src/components/engagement/geometry-picker-map.tsx (E7, WCAG 2.1.1): the map
 * container is the single focusable widget (Mapbox's own keyboard handling
 * disabled, canvas out of the tab order); arrow keys pan, +/− zoom, Enter or
 * Space adds a vertex at the center crosshair, Backspace removes the last,
 * C closes the polygon, Escape clears. Changes announce via a live region.
 *
 * Pointer path is unchanged: click adds vertices, double-click closes,
 * right-click removes the last vertex.
 */
export function MissionAoiEditor({
  missionId,
  onApply,
  initialPolygon,
  seedSources = [],
  onSaved,
}: {
  initialPolygon: AoiPolygon | null;
  /**
   * Shapes the mission's project already holds (study-area boundary,
   * corridors), offered as starting rings. Empty means the affordance does
   * not render at all and the editor behaves exactly as before — drawing
   * from scratch stays the default path either way.
   */
  seedSources?: AoiSeedSource[];
  onSaved?: (polygon: AoiPolygon | null) => void;
} & (
  | { missionId: string; onApply?: never }
  | { missionId?: never; onApply: (polygon: AoiPolygon) => void }
)) {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  // The browser could not start the map library (no WebGL), or MapLibre never arrived.
  const { attempt, cannotStart, delayed, retry, startup } = useMapStartup();
  const readyMap = useRef<mapboxgl.Map | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [vertices, setVertices] = useState<[number, number][]>(() =>
    initialPolygon && initialPolygon.coordinates[0]
      ? dropClosingVertex(initialPolygon.coordinates[0])
      : []
  );
  // The boundary as it was opened or last saved.
  const [keptVertices, setKeptVertices] = useState(vertices);
  useLeaveWarning(JSON.stringify(vertices) !== JSON.stringify(keptVertices));
  const [status, setStatus] = useState<EditorStatus>(() =>
    initialPolygon && initialPolygon.coordinates[0] ? "closed" : "idle"
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [isFocused, setIsFocused] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [selectedSeedKey, setSelectedSeedKey] = useState("");
  const [bufferMetersText, setBufferMetersText] = useState(
    String(DEFAULT_CORRIDOR_BUFFER_METERS)
  );
  const [seedNotes, setSeedNotes] = useState<string[]>([]);
  const instructionsId = useId();

  // Map handlers are registered once at mount; they read current state via
  // refs. (The previous closure-over-state version froze `status` at its
  // mount value — editing an existing AOI left clicks dead even after Clear.)
  const verticesRef = useRef(vertices);
  const statusRef = useRef(status);
  useEffect(() => {
    verticesRef.current = vertices;
    statusRef.current = status;
  }, [vertices, status]);

  const announceSeqRef = useRef(0);
  const ZERO_WIDTH_SPACE = String.fromCharCode(0x200b);
  // Zero-width-space nonce: identical repeat messages still mutate the DOM so
  // the live region re-announces them. U+200B is invisible and not spoken.
  const announce = (message: string) => {
    announceSeqRef.current += 1;
    setAnnouncement(message + ZERO_WIDTH_SPACE.repeat(announceSeqRef.current % 2));
  };

  // Shared by map click and keyboard Enter at the crosshair.
  const commitVertex = (coord: [number, number]) => {
    if (statusRef.current === "closed") {
      setError("The shape is closed. Clear it (or press Escape) to draw a different area.");
      announce("The shape is already closed. Clear it to draw a different area.");
      return;
    }
    const nextCount = verticesRef.current.length + 1;
    setVertices((prev) => [...prev, coord]);
    setStatus("drawing");
    setError(null);
    setSavedMessage(null);
    announce(`Point ${nextCount} added.`);
  };

  const closePolygon = () => {
    if (statusRef.current === "closed") return;
    if (verticesRef.current.length < 3) {
      setError("Add at least 3 points before closing the shape.");
      announce("Add at least 3 points before closing the shape.");
      return;
    }
    setStatus("closed");
    setError(null);
    announce(`Shape closed with ${verticesRef.current.length} points.`);
  };

  const undo = () => {
    if (verticesRef.current.length === 0) return;
    const remaining = verticesRef.current.length - 1;
    setVertices((prev) => prev.slice(0, -1));
    setStatus(remaining > 0 ? "drawing" : "idle");
    setError(null);
    setSavedMessage(null);
    announce(remaining > 0 ? "Last point removed." : "Last point removed. No points left.");
  };

  const clear = () => {
    setVertices([]);
    setStatus("idle");
    setError(null);
    setSavedMessage(null);
    setSeedNotes([]);
    if (verticesRef.current.length > 0) {
      announce("Shape cleared.");
    }
  };

  const selectedSeed = seedSources.find((source) => source.key === selectedSeedKey) ?? null;

  /**
   * Replace the current vertices with a shape the project already holds.
   * Boundary rings arrive prepared (reduced + disclosed) from the server;
   * corridor lines are widened here with the planner's own buffer distance.
   */
  const loadSeed = () => {
    if (!selectedSeed) return;

    let ring: [number, number][];
    let notes: string[];
    if (selectedSeed.kind === "corridor") {
      const meters = Number(bufferMetersText);
      if (!Number.isFinite(meters) || meters <= 0) {
        setError("Enter a corridor width in meters greater than zero.");
        return;
      }
      const buffered = bufferCorridorLineToRing(selectedSeed.line, meters);
      if (!buffered) {
        setError("This corridor's line could not be widened into an area.");
        return;
      }
      ring = buffered.ring;
      notes = buffered.notes;
    } else {
      ring = selectedSeed.ring;
      notes = selectedSeed.notes;
    }

    if (ring.length < 3) {
      setError("This shape has too few points to form an area.");
      return;
    }

    setVertices(ring);
    setStatus("closed");
    setError(null);
    setSavedMessage(null);
    setSeedNotes(notes);
    announce(`Loaded ${selectedSeed.label} as the mission area (${ring.length} points).`);

    const map = mapRef.current;
    const bbox = polygonBbox(ring);
    if (map && bbox) {
      map.fitBounds(bbox, { padding: 48 });
    }
  };

  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container || mapRef.current || MAP_ENGINE.kind === "none") return;

    return startMap(MAP_ENGINE, (gl, firstDraw) => {
      // Start at the saved shape. The load handler fits its full extent.
      const center = polygonCenter(verticesRef.current);
      const map = new gl.Map({
        container,
        style: styleForEngine(MAP_ENGINE, "mapbox://styles/mapbox/dark-v11") as string,
        center: center ?? CONTINENTAL_US_CENTER,
        zoom: center ? EXISTING_AOI_ZOOM : NEUTRAL_ZOOM,
        attributionControl: false,
      });

      const stopSizing = keepMapSizedToContainer(map, container);

      // The wrapping <div> is the single keyboard widget; pan/zoom comes from
      // our handler so there is no duplicate tab stop or double-handled key.
      map.keyboard.disable();
      map.addControl(new gl.NavigationControl({ showCompass: false }), "top-right");
      // Mapbox, OpenStreetMap and any open style's sources require visible attribution.
      map.addControl(new gl.AttributionControl({ compact: true }), "bottom-right");

      map.on("load", () => {
        if (mapRef.current !== map) return;
        const canvas = map.getCanvas();
        canvas.setAttribute("tabindex", "-1");
        canvas.setAttribute("aria-hidden", "true");

        // The shape as it stands NOW, through the refs. An existing AOI is in
        // state from the first render, and the update effect below cannot draw it
        // before this source exists; drawing an empty preview here left a saved
        // area off the map until the planner changed it.
        map.addSource("aoi-preview", {
          type: "geojson",
          data: buildPreviewFeatureCollection(verticesRef.current, statusRef.current),
        });
        map.addLayer({
          id: "aoi-preview-fill",
          type: "fill",
          source: "aoi-preview",
          paint: { "fill-color": "#38bdf8", "fill-opacity": 0.2 },
          filter: ["==", ["geometry-type"], "Polygon"],
        });
        map.addLayer({
          id: "aoi-preview-outline",
          type: "line",
          source: "aoi-preview",
          paint: { "line-color": "#38bdf8", "line-width": 2 },
        });
        map.addLayer({
          id: "aoi-preview-points",
          type: "circle",
          source: "aoi-preview",
          paint: {
            "circle-radius": 4,
            "circle-color": "#38bdf8",
            "circle-stroke-color": "#0f172a",
            "circle-stroke-width": 1.5,
          },
          filter: ["==", ["geometry-type"], "Point"],
        });

        // Not a shape still being drawn: that would move the map mid-drawing.
        const bbox = statusRef.current === "closed" ? polygonBbox(verticesRef.current) : null;
        if (bbox) map.fitBounds(bbox, { padding: 48, duration: 0 });
        readyMap.current = map;
        firstDraw();
        setMapReady(true);
      });

      map.on("click", (event) => {
        if (readyMap.current !== map) return;
        commitVertex([
          Number(event.lngLat.lng.toFixed(6)),
          Number(event.lngLat.lat.toFixed(6)),
        ]);
      });

      map.on("dblclick", (event) => {
        if (readyMap.current !== map) return;
        event.preventDefault();
        closePolygon();
      });

      map.on("contextmenu", (event) => {
        if (readyMap.current !== map) return;
        event.preventDefault();
        undo();
      });

      mapRef.current = map;

      return () => {
        readyMap.current = null;
        stopSizing();
        map.remove();
        mapRef.current = null;
        setMapReady(false);
      };
    }, startup);
    // Handlers read state via refs, so a single registration is safe.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cannotStart, attempt, startup]);

  // Waits for the style rather than bailing: a vertex added while tiles still
  // streamed used to stay off the preview until the next change. Before `load`
  // there is no source, and the load handler draws from the refs instead.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    return whenStyleAccepts(map, () => {
      const source = map.getSource("aoi-preview") as mapboxgl.GeoJSONSource | undefined;
      source?.setData(buildPreviewFeatureCollection(vertices, status));
    });
  }, [vertices, status]);

  const handleMapKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    // Mapbox inserts the zoom controls (real <button>s) into this container;
    // without this guard a keydown on a focused zoom button bubbles here and
    // would commit a stray vertex while cancelling the button's activation.
    if (event.target !== event.currentTarget) return;
    const map = mapRef.current;
    if (!map || readyMap.current !== map) {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        announce(MAP_LOADING_SENTENCE);
      }
      return;
    }
    switch (event.key) {
      case "ArrowUp":
        map.panBy([0, -KEYBOARD_PAN_STEP_PX]);
        event.preventDefault();
        break;
      case "ArrowDown":
        map.panBy([0, KEYBOARD_PAN_STEP_PX]);
        event.preventDefault();
        break;
      case "ArrowLeft":
        map.panBy([-KEYBOARD_PAN_STEP_PX, 0]);
        event.preventDefault();
        break;
      case "ArrowRight":
        map.panBy([KEYBOARD_PAN_STEP_PX, 0]);
        event.preventDefault();
        break;
      case "+":
      case "=":
        map.zoomIn();
        event.preventDefault();
        break;
      case "-":
      case "_":
        map.zoomOut();
        event.preventDefault();
        break;
      case "Enter":
      case " ": {
        event.preventDefault();
        const c = map.getCenter();
        commitVertex([Number(c.lng.toFixed(6)), Number(c.lat.toFixed(6))]);
        break;
      }
      case "Backspace":
      case "Delete":
        event.preventDefault();
        undo();
        break;
      case "c":
      case "C":
        event.preventDefault();
        closePolygon();
        break;
      case "Escape":
        if (verticesRef.current.length > 0) {
          event.preventDefault();
          clear();
        }
        break;
      default:
        break;
    }
  };

  const save = async () => {
    setError(null);
    setSavedMessage(null);

    const polygon =
      status === "closed" && vertices.length >= 3
        ? ({
            type: "Polygon",
            coordinates: [[...vertices, vertices[0]]],
          } as AoiPolygon)
        : null;

    if (status === "drawing") {
      setError("Double-click the map (or press C) to close the shape before saving.");
      return;
    }

    if (onApply) {
      if (polygon) onApply(polygon);
      else setError("Draw and close the new boundary first.");
      return;
    }
    setSaving(true);
    try {
      const response = await fetch(`/api/aerial/missions/${missionId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ aoiGeojson: polygon }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body?.error ?? `Save failed (${response.status})`);
      }
      setKeptVertices(vertices);
      setSavedMessage(polygon ? "Area saved." : "Area cleared.");
      onSaved?.(polygon);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unknown error while saving the area.");
    } finally {
      setSaving(false);
    }
  };

  if (MAP_ENGINE.kind === "none") {
    return <MapUnavailableNotice title="Mission area editor unavailable" unusableToken={MAP_ENGINE.unusableToken} />;
  }

  const shapeStatus =
    status === "closed"
      ? `Shape closed (${counted(vertices.length, "point")})`
      : status === "drawing"
        ? counted(vertices.length, "point")
        : "No points yet";

  return (
    <div className="space-y-3">
      {seedSources.length > 0 ? (
        <div className="space-y-2 rounded-lg border border-border/70 bg-muted/20 p-3">
          <p className="text-sm font-medium text-foreground">Start from the project&apos;s area</p>
          <p className="text-xs text-muted-foreground">
            Load the project&apos;s boundary or one of its corridors, or draw the area yourself.
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Shape
              <select
                className="module-select"
                value={selectedSeedKey}
                onChange={(event) => setSelectedSeedKey(event.target.value)}
              >
                <option value="">Choose a shape…</option>
                {seedSources.map((source) => (
                  <option key={source.key} value={source.key}>
                    {source.kind === "project_boundary"
                      ? `Project boundary: ${source.label}`
                      : `Corridor: ${source.label}`}
                  </option>
                ))}
              </select>
            </label>
            {selectedSeed?.kind === "corridor" ? (
              <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                Corridor width (meters each side)
                <Input
                  type="number"
                  min={1}
                  className="w-36"
                  value={bufferMetersText}
                  onChange={(event) => setBufferMetersText(event.target.value)}
                />
              </label>
            ) : null}
            <Button
              type="button"
              variant="outline"
              onClick={loadSeed}
              disabled={!mapReady || !selectedSeed || saving}
            >
              Load shape
            </Button>
          </div>
          {selectedSeed?.kind === "corridor" ? (
            <p className="text-label text-muted-foreground">
              The corridor line is widened into a shape covering this distance on each side of
              it. Starts at {DEFAULT_CORRIDOR_BUFFER_METERS} m; change it to match the flight.
            </p>
          ) : null}
          {seedNotes.length > 0 ? (
            <StateBlock title="Loaded shape" description={seedNotes.join(" ")} tone="info" compact />
          ) : null}
        </div>
      ) : null}
      {cannotStart ? (
        <MapUnavailableNotice cause="cannot_start">
          <p className="mt-1.5">{shapeStatus}</p>
          <MapRetryButton mapRef={mapContainerRef} onRetry={retry} />
        </MapUnavailableNotice>
      ) : (
        <>
          <div className="relative overflow-hidden rounded-xl border border-border">
            <div
              ref={mapContainerRef}
              role="application"
              tabIndex={0}
              aria-roledescription="Interactive area drawing map"
              aria-label="Mission area-of-interest drawing map"
              aria-describedby={mapReady ? instructionsId : undefined}
              onKeyDown={handleMapKeyDown}
              onFocus={() => setIsFocused(true)}
              onBlur={() => setIsFocused(false)}
              className="h-[420px] w-full bg-muted/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            />
            {mapReady ? null : delayed ? (
              <MapUnavailableNotice cause="cannot_start" className="absolute inset-0 overflow-auto bg-background">
                <MapRetryButton mapRef={mapContainerRef} onRetry={retry} />
              </MapUnavailableNotice>
            ) : <MapUnavailableNotice cause="loading" />}
            {mapReady && isFocused ? (
              <div aria-hidden className="pointer-events-none absolute left-1/2 top-1/2 z-10 h-6 w-6 -translate-x-1/2 -translate-y-1/2">
                <span className="absolute left-1/2 top-1/2 h-6 w-6 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-primary/80 shadow" />
                <span className="absolute left-1/2 top-1/2 h-4 w-px -translate-x-1/2 -translate-y-1/2 bg-primary/80" />
                <span className="absolute left-1/2 top-1/2 h-px w-4 -translate-x-1/2 -translate-y-1/2 bg-primary/80" />
              </div>
            ) : null}
            {mapReady || vertices.length > 0 ? (
              <div className="absolute bottom-3 left-3 max-w-[85%] rounded-lg border border-border/60 bg-background/90 px-3 py-1.5 text-xs shadow-sm backdrop-blur-sm">
                {shapeStatus}
              </div>
            ) : null}
          </div>

          {mapReady ? (
            <p id={instructionsId} className="text-xs text-muted-foreground">
              Mouse: click to add a point, double-click to close the shape, right-click to remove the last
              point. Keyboard: focus the map, use arrow keys to pan and +/− to zoom, Enter to add a point at
              the center crosshair, Backspace to remove the last, C to close the shape, Escape to clear.
            </p>
          ) : null}
        </>
      )}

      {error ? (
        <StateBlock title="Editor error" description={error} tone="danger" compact />
      ) : null}
      {savedMessage ? (
        <StateBlock title="Saved" description={savedMessage} tone="info" compact />
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" onClick={save} disabled={!mapReady || saving}>
          {onApply ? "Use this boundary" : saving ? "Saving…" : "Save area"}
        </Button>
        <Button type="button" variant="outline" onClick={clear} disabled={!mapReady || saving}>
          Clear
        </Button>
      </div>

      <div aria-live="polite" role="status" className="sr-only">
        {announcement}
      </div>
    </div>
  );
}

function dropClosingVertex(ring: [number, number][]): [number, number][] {
  if (ring.length < 2) return ring;
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] === last[0] && first[1] === last[1]) {
    return ring.slice(0, -1);
  }
  return ring;
}

function buildPreviewFeatureCollection(
  vertices: [number, number][],
  status: EditorStatus
): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = vertices.map((position, index) => ({
    type: "Feature",
    geometry: { type: "Point", coordinates: position },
    properties: { index },
  }));

  if (status === "closed" && vertices.length >= 3) {
    features.push({
      type: "Feature",
      geometry: {
        type: "Polygon",
        coordinates: [[...vertices, vertices[0]]],
      },
      properties: {},
    });
  } else if (status === "drawing" && vertices.length >= 2) {
    features.push({
      type: "Feature",
      geometry: { type: "LineString", coordinates: vertices },
      properties: {},
    });
  }

  return { type: "FeatureCollection", features };
}

// Returns null for an empty ring: an AOI with no vertices has no center, and
// inventing one would put the operator somewhere they never drew.
function polygonCenter(ring: [number, number][]): [number, number] | null {
  if (ring.length === 0) return null;
  let sumLng = 0;
  let sumLat = 0;
  const positions = ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]
    ? ring.slice(0, -1)
    : ring;
  for (const [lng, lat] of positions) {
    sumLng += lng;
    sumLat += lat;
  }
  return [sumLng / positions.length, sumLat / positions.length];
}

function polygonBbox(
  ring: [number, number][]
): [[number, number], [number, number]] | null {
  if (ring.length === 0) return null;
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  for (const [lng, lat] of ring) {
    if (lng < minLng) minLng = lng;
    if (lat < minLat) minLat = lat;
    if (lng > maxLng) maxLng = lng;
    if (lat > maxLat) maxLat = lat;
  }
  if (!Number.isFinite(minLng)) return null;
  return [
    [minLng, minLat],
    [maxLng, maxLat],
  ];
}
