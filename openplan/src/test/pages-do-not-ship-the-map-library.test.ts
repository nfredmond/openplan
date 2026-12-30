/**
 * THE MAP LIBRARY LOADS ONLY WHEN A MAP STARTS.
 *
 * Mapbox is the largest library in the app. One static `import mapboxgl from
 * "mapbox-gl"` anywhere below a page makes every visitor to that page download
 * it, map or no map. A map that is one tab of a page, or an optional field in a
 * public form, uses `startMap(MAP_ENGINE, build, onCannotStart)`, which fetches
 * the library when that map starts.
 *
 * This walks static imports from every route file: page, layout, loading,
 * template, error, not-found and default. It reads source, so it does not
 * measure a download; a `dynamic(() => import(…))` edge is not followed because
 * it is a separate chunk.
 */
import { readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { posixRelative } from "./helpers/posix-path";
import { browserImports, resolveImport, SRC, staticImports } from "./helpers/static-imports";

function reachesMapLibrary(entry: string): boolean {
  const seen = new Set([entry]);
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop() as string;
    const imports = staticImports(file);
    if (imports.some((name) => /^(?:mapbox-gl|maplibre-gl|pmtiles)$|^@turf\//.test(name))) return true;
    for (const specifier of imports) {
      const target = resolveImport(file, specifier);
      if (target && !seen.has(target)) {
        seen.add(target);
        queue.push(target);
      }
    }
  }
  return false;
}

const ROUTE_FILE = /^(page|layout|loading|template|error|global-error|not-found|default)\.tsx$/;

function routeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return routeFiles(full);
    return ROUTE_FILE.test(entry.name) ? [full] : [];
  });
}

describe("map libraries load separately", () => {
  // Check both doors to each portal component, even if a route file moves.
  it.each([
    ["(portal)/engage/[shareToken]", "public-map-shell"],
    ["(embed)/embed/[shareToken]", "public-map-shell"],
    ["(app)/engagement/[campaignId]/preview", "public-map-shell"],
    ["(portal)/engage/[shareToken]/about", "public-engagement-portal"],
    ["(app)/engagement/[campaignId]/preview/about", "public-engagement-portal"],
  ])("%s opens the shared page without a map library", (route, component) => {
    const entry = path.join(SRC, "app", route, "page.tsx");
    expect(browserImports([entry])).toContain(`components/engagement/${component}.tsx`);
    expect(reachesMapLibrary(entry)).toBe(false);
  });

  it("distinguishes a static map import from the lazy workspace map", () => {
    expect(reachesMapLibrary(path.join(SRC, "test/fixtures/static-map-import.txt"))).toBe(true);
    expect(reachesMapLibrary(path.join(SRC, "components/cartographic/cartographic-map-backdrop.tsx"))).toBe(false);
  });

  it("no route has a static path to a map library", { timeout: 60_000 }, () => {
    const carrying = routeFiles(path.join(SRC, "app"))
      .filter(reachesMapLibrary)
      .map((file) => posixRelative(SRC, file))
      .sort();
    expect(carrying).toEqual([]);
  });
});
