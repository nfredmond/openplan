/**
 * ONLY A MAP-FIRST PAGE MAY CARRY MAPBOX IN ITS OWN CODE.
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
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { posixRelative } from "./helpers/posix-path";
import { stripSourceComments } from "./helpers/source-text";

const SRC = path.join(process.cwd(), "src");

/** Pages whose first screen is a map. Take one off when its map stops importing the library. */
const MAP_FIRST_PAGES = [
  "app/(app)/aerial/missions/[missionId]/edit/page.tsx",
  "app/(app)/aerial/missions/[missionId]/page.tsx",
  "app/(app)/engagement/[campaignId]/preview/page.tsx",
  "app/(app)/explore/page.tsx",
  "app/(app)/safety/page.tsx",
  "app/(embed)/embed/[shareToken]/page.tsx",
  "app/(portal)/engage/[shareToken]/page.tsx",
];

function resolve(importer: string, specifier: string): string | null {
  const base = specifier.startsWith("@/")
    ? path.join(SRC, specifier.slice(2))
    : specifier.startsWith(".")
      ? path.resolve(path.dirname(importer), specifier)
      : null;
  if (!base) return null;
  return ["", ".tsx", ".ts", "/index.tsx", "/index.ts"]
    .map((suffix) => base + suffix)
    .find((file) => existsSync(file) && statSync(file).isFile()) ?? null;
}

/** Modules a file imports or re-exports at run time. Type-only imports are erased by the build. */
function staticImports(file: string): string[] {
  const source = stripSourceComments(readFileSync(file, "utf8"));
  const found: string[] = [];
  for (const [, clause, specifier] of source.matchAll(/^\s*(?:import|export)\s+(?!type\s)([^;'"]*?)\s*from\s*["']([^"']+)["']/gm)) {
    const names = clause.startsWith("{") ? clause.replace(/[{}]/g, "").split(",").map((name) => name.trim()).filter(Boolean) : [];
    if (names.length > 0 && names.every((name) => name.startsWith("type "))) continue;
    found.push(specifier);
  }
  // `import "module";` runs the module without naming anything from it.
  for (const [, specifier] of source.matchAll(/^\s*import\s*["']([^"']+)["']/gm)) found.push(specifier);
  return found;
}

const importCache = new Map<string, string[]>();
function reachesMapbox(entry: string): boolean {
  const seen = new Set([entry]);
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop() as string;
    const imports = importCache.get(file) ?? staticImports(file);
    importCache.set(file, imports);
    if (imports.includes("mapbox-gl")) return true;
    for (const specifier of imports) {
      const target = resolve(file, specifier);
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

describe("the map library stays out of pages that do not open on a map", () => {
  it("is imported directly only by the map-first pages", { timeout: 60_000 }, () => {
    const carrying = routeFiles(path.join(SRC, "app"))
      .filter(reachesMapbox)
      .map((file) => posixRelative(SRC, file))
      .sort();
    expect(carrying).toEqual(MAP_FIRST_PAGES);
  });
});
