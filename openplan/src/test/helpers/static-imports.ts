/**
 * Reads static imports from source, for tests about what a page makes a
 * browser download. It reads text, so it measures nothing: a
 * `dynamic(() => import(…))` or `await import(…)` edge is not followed, because
 * the build puts that module in a separate file fetched later.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { stripSourceComments } from "./source-text";

export const SRC = path.join(process.cwd(), "src");

export function resolveImport(importer: string, specifier: string): string | null {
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

type SourceFacts = { imports: string[]; isClient: boolean };
const cache = new Map<string, SourceFacts>();

function facts(file: string): SourceFacts {
  const known = cache.get(file);
  if (known) return known;
  const source = stripSourceComments(readFileSync(file, "utf8"));
  const imports: string[] = [];
  // Type-only imports are erased by the build.
  for (const [, clause, specifier] of source.matchAll(/^\s*(?:import|export)\s+(?!type\s)([^;'"]*?)\s*from\s*["']([^"']+)["']/gm)) {
    const names = clause.startsWith("{") ? clause.replace(/[{}]/g, "").split(",").map((name) => name.trim()).filter(Boolean) : [];
    if (names.length > 0 && names.every((name) => name.startsWith("type "))) continue;
    imports.push(specifier);
  }
  // `import "module";` runs the module without naming anything from it.
  for (const [, specifier] of source.matchAll(/^\s*import\s*["']([^"']+)["']/gm)) imports.push(specifier);
  const result = { imports, isClient: /^\s*["']use client["']/.test(source) };
  cache.set(file, result);
  return result;
}

/** Modules a file imports or re-exports at run time, as written. */
export function staticImports(file: string): string[] {
  return facts(file).imports;
}

/**
 * Every specifier a browser must load for these route files: each
 * "use client" file the server code reaches, and everything those files import
 * statically. Project files come back as paths under `src`, packages as named.
 */
export function browserImports(routeFiles: string[]): Set<string> {
  const serverSeen = new Set(routeFiles);
  const serverQueue = [...routeFiles];
  const clientQueue: string[] = [];
  const clientSeen = new Set<string>();
  const found = new Set<string>();
  const enterClient = (file: string) => {
    if (clientSeen.has(file)) return;
    clientSeen.add(file);
    clientQueue.push(file);
    found.add(path.relative(SRC, file).split(path.sep).join("/"));
  };
  while (serverQueue.length > 0) {
    const file = serverQueue.pop() as string;
    if (facts(file).isClient) {
      enterClient(file);
      continue;
    }
    for (const specifier of facts(file).imports) {
      const target = resolveImport(file, specifier);
      if (target && !serverSeen.has(target)) {
        serverSeen.add(target);
        serverQueue.push(target);
      }
    }
  }
  while (clientQueue.length > 0) {
    const file = clientQueue.pop() as string;
    for (const specifier of facts(file).imports) {
      const target = resolveImport(file, specifier);
      if (target) enterClient(target);
      else if (!specifier.startsWith(".") && !specifier.startsWith("@/")) found.add(specifier);
    }
  }
  return found;
}
