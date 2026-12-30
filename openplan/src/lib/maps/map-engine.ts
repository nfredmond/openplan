import type mapboxgl from "mapbox-gl";

import { resolveOpenMapStyleUrl } from "@/lib/cartographic/open-map-style";
import { hasInvalidPublicMapboxToken, resolvePublicMapboxToken } from "@/lib/mapbox/public-token";

/**
 * WHICH LIBRARY DRAWS A MAP ON THIS DEPLOYMENT.
 *
 * Taken from the public engagement map (`public-map-stage.tsx`), which was the
 * only map that could draw without a Mapbox key. Shared here so the staff maps
 * make the same choice in the same order:
 *
 *   1. Mapbox, when a public `pk.` token is set. A secret `sk.` token is never
 *      sent to the browser.
 *   2. MapLibre, when the operator names a style in
 *      `NEXT_PUBLIC_OPENPLAN_MAP_STYLE_URL` (see `open-map-style.ts` and
 *      docs/SELF_HOSTING.md).
 *   3. No engine. The caller shows `MapUnavailableNotice` instead of a blank box.
 */
export type MapEngine =
  | { kind: "mapbox"; token: string }
  | { kind: "maplibre"; styleUrl: string }
  | { kind: "none"; unusableToken: boolean };

export type MapEngineSettings = {
  mapboxAccessToken?: string | null;
  legacyMapboxToken?: string | null;
  openStyleUrl?: string | null;
};

/**
 * The library both engines are called through. MapLibre is typed as Mapbox's
 * module: callers use only the API the two share (Map, controls, Popup, Marker,
 * LngLatBounds, sources and layers).
 */
export type MapLibrary = typeof mapboxgl;

export function chooseMapEngine(settings: MapEngineSettings): MapEngine {
  const token = resolvePublicMapboxToken(settings.mapboxAccessToken, settings.legacyMapboxToken);
  if (token) return { kind: "mapbox", token };
  const styleUrl = resolveOpenMapStyleUrl(settings.openStyleUrl);
  if (styleUrl) return { kind: "maplibre", styleUrl };
  return {
    kind: "none",
    unusableToken: hasInvalidPublicMapboxToken(settings.mapboxAccessToken, settings.legacyMapboxToken),
  };
}

/**
 * This build's engine. Each `NEXT_PUBLIC_*` name is spelled out in full because
 * Next.js inlines them at build time, so the answer cannot change while a page
 * is open. Components read it once, at module scope.
 */
export function deploymentMapEngine(): MapEngine {
  return chooseMapEngine({
    mapboxAccessToken: process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN,
    legacyMapboxToken: process.env.NEXT_PUBLIC_MAPBOX_TOKEN,
    openStyleUrl: process.env.NEXT_PUBLIC_OPENPLAN_MAP_STYLE_URL,
  });
}

/**
 * The style to hand the engine. Mapbox gets the caller's `mapbox://` style;
 * MapLibre cannot load those and always gets the operator's style.
 */
export function styleForEngine(engine: MapEngine, mapboxStyleUrl: string): string | null {
  if (engine.kind === "maplibre") return engine.styleUrl;
  if (engine.kind === "mapbox") return mapboxStyleUrl || null;
  return null;
}

/**
 * Mapbox, fetched when the first map starts. A page that has a map in a closed
 * tab, or a form with an optional map, does not download the library before then.
 */
let mapboxLoad: Promise<MapLibrary> | null = null;
export function loadMapbox(): Promise<MapLibrary> {
  mapboxLoad ??= import("mapbox-gl").then((mapbox) => mapbox.default);
  // As below: a failed chunk load must not stick.
  mapboxLoad.catch(() => {
    mapboxLoad = null;
  });
  return mapboxLoad;
}

/**
 * MapLibre, loaded only on a deployment that uses it, with the `pmtiles://`
 * protocol registered once so a style can point at a local `.pmtiles` file.
 */
let mapLibreLoad: Promise<MapLibrary> | null = null;
export function loadMapLibre(): Promise<MapLibrary> {
  mapLibreLoad ??= Promise.all([import("maplibre-gl"), import("pmtiles")]).then(([maplibre, pmtiles]) => {
    // The bundler may hand the module over as its namespace or under `default`.
    const loaded = maplibre as unknown as { default?: unknown };
    const gl = (loaded.default ?? maplibre) as unknown as MapLibrary & {
      addProtocol: (name: string, load: unknown) => void;
      setWorkerUrl: (url: string) => void;
    };
    // MapLibre finds its tile worker beside its own file, which a bundle moves.
    // The bundler emits the worker as a file and hands back where it put it.
    gl.setWorkerUrl(new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).href);
    gl.addProtocol("pmtiles", new pmtiles.Protocol().tile);
    return gl;
  });
  // A failed chunk load must not stick: the next map on the page may try again.
  mapLibreLoad.catch(() => {
    mapLibreLoad = null;
  });
  return mapLibreLoad;
}

type BuildMap = (gl: MapLibrary, drawn: () => void) => () => void;
type OnCannotStart = (cannotStart: boolean) => void;
type MapStartup = OnCannotStart | {
  onCannotStart: OnCannotStart;
  onDelayed: (delayed: boolean) => void;
};

export const MAP_ARRIVAL_LIMIT_MS = 15_000;

/**
 * A map with an onDelayed handler keeps its canvas mounted through a slow
 * library or background. Call drawn() when the first usable view is ready.
 * Legacy callers manage their own style wait and only time the library here.
 */
export function startMap(engine: MapEngine, build: BuildMap, startup: MapStartup): () => void;
export function startMap(engine: MapEngine, mapbox: MapLibrary, build: BuildMap, startup: MapStartup): () => void;
export function startMap(
  engine: MapEngine,
  ...rest: [BuildMap, MapStartup] | [MapLibrary, BuildMap, MapStartup]
): () => void {
  const [mapbox, build, startup] = rest.length === 3 ? rest : ([null, ...rest] as const);
  if (engine.kind === "none") return () => undefined;
  const onCannotStart = typeof startup === "function" ? startup : startup.onCannotStart;
  const onDelayed = typeof startup === "function" ? null : startup.onDelayed;
  let cancelled = false;
  let late = false;
  let stop: (() => void) | undefined;
  const limit = setTimeout(() => {
    late = true;
    if (onDelayed) onDelayed(true);
    else onCannotStart(true);
  }, MAP_ARRIVAL_LIMIT_MS);

  const drawn = () => {
    clearTimeout(limit);
    if (!cancelled) onDelayed?.(false);
    late = false;
  };
  const fail = (error: unknown) => {
    clearTimeout(limit);
    if (cancelled) return;
    console.error("[map] the map could not start", error);
    onCannotStart(true);
  };
  const attempt = (gl: MapLibrary) => {
    if (!onDelayed) {
      clearTimeout(limit);
      // Legacy notices unmount the container on timeout. Restore it first.
      if (late) return onCannotStart(false);
    }
    if (cancelled) return;
    try {
      if (engine.kind === "mapbox") gl.accessToken = engine.token;
      stop = build(gl, drawn);
    } catch (error) {
      fail(error);
    }
  };
  if (engine.kind === "mapbox" && mapbox) attempt(mapbox);
  else (engine.kind === "mapbox" ? loadMapbox() : loadMapLibre()).then(attempt, fail);

  return () => {
    cancelled = true;
    clearTimeout(limit);
    stop?.();
  };
}

export type MapViewState = "loading" | "switching" | "loaded" | "failed" | "switchFailed";

/**
 * Install layers on style.load, but wait for the map's first frame and sources
 * before allowing interaction. load fires once per map. On later backgrounds
 * wait for idle after the new style has installed, even if the old map was idle.
 * startMap owns the initial deadline. A failed switch can still arrive late.
 */
export function trackMapView(map: mapboxgl.Map, firstDraw: () => void, report: (state: MapViewState) => void) {
  let installed = false;
  let loadedOnce = false;
  let ready = false;
  let disposed = false;
  let deadline: ReturnType<typeof setTimeout> | undefined;

  const fail = () => {
    if (disposed || ready) return;
    clearTimeout(deadline);
    report(loadedOnce ? "switchFailed" : "failed");
  };
  const finish = () => {
    if (disposed || !installed || ready) return;
    clearTimeout(deadline);
    if (!loadedOnce) firstDraw();
    loadedOnce = true;
    ready = true;
    report("loaded");
  };
  map.on("style.load", () => { installed = true; });
  map.on("load", () => { if (!loadedOnce) finish(); });
  map.on("idle", () => { if (loadedOnce) finish(); });
  map.on("error", fail);

  return {
    get ready() { return ready && !disposed; },
    get installed() { return installed && !disposed; },
    switchStyle(url: string) {
      ready = false;
      installed = false;
      clearTimeout(deadline);
      report(loadedOnce ? "switching" : "loading");
      if (loadedOnce) deadline = setTimeout(fail, MAP_ARRIVAL_LIMIT_MS);
      try {
        // A diff can finish without style.load. Mapbox types require font keys,
        // but passing undefined overrides the map's fonts. Both engines accept their omission.
        map.setStyle(url, { diff: false } as Parameters<typeof map.setStyle>[1]);
      } catch {
        fail();
      }
    },
    dispose() {
      disposed = true;
      clearTimeout(deadline);
    },
  };
}

/**
 * Fonts for a text layer drawn on top of the basemap.
 *
 * Mapbox serves its own. An operator's style serves only the fonts its own
 * labels use, so borrow those; a style with no glyphs at all gets null, and the
 * caller leaves the text layer off rather than adding one that fails.
 */
export function labelFontsFor(
  engine: MapEngine,
  map: Pick<mapboxgl.Map, "getStyle">,
  mapboxFonts: string[],
): string[] | null {
  // Only MapLibre draws an operator's style; a map that exists otherwise is Mapbox.
  if (engine.kind !== "maplibre") return mapboxFonts;
  const style = map.getStyle() as { glyphs?: string; layers?: Array<{ layout?: Record<string, unknown> }> } | undefined;
  if (!style?.glyphs) return null;
  for (const layer of style.layers ?? []) {
    const font = layer.layout?.["text-font"];
    if (Array.isArray(font) && font.length > 0 && font.every((name) => typeof name === "string")) return font;
  }
  return ["Noto Sans Regular"];
}
