import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * Knip reads tests as entry points, so a module only a test imports counts as
 * used. This walks imports from the pages, routes, scripts and config files and
 * names every module the app cannot reach. Connect it or delete it; see
 * docs/DEAD_CODE.md. A module listed here needs a reason.
 */
const KEPT_UNREACHED: Readonly<Record<string, string>> = {
  "src/lib/geo/crs/index.ts": "The public names of the coordinate system code. Callers import its files directly.",
  "src/lib/models/charts/published-vmt-shares.ts": "Unfinished: compares a model with published road class shares.",
  "src/lib/models/charts/road-class-bars.ts": "Unfinished: the figure for the comparison above.",
};

const CODE = /\.(?:tsx?|mts|cts|mjs|cjs|js)$/;
const APP_ENTRY =
  /^src\/app\/(?:.*\/)?(?:page|layout|route|error|loading|not-found|global-error|template|default|icon|apple-icon|opengraph-image|twitter-image|sitemap|robots|manifest)\.tsx?$/;
const isEntry = (file: string) => APP_ENTRY.test(file) || /^src\/[^/]+$/.test(file) || !file.startsWith("src/");
/** Stock interface parts are installed as a set. Knip exempts the same folder. */
const isExempt = (file: string) => file.startsWith("src/test/") || file.startsWith("src/components/ui/");

function importsOf(source: string): string[] {
  const imported = ts.preProcessFile(source, true, true).importedFiles.map((entry) => entry.fileName);
  // A web worker is started by address, not imported.
  const workers = [...source.matchAll(/new URL\(\s*["']([^"']+)["']\s*,\s*import\.meta\.url/g)].map((match) => match[1]);
  return [...imported, ...workers];
}

function resolve(from: string, name: string, files: ReadonlyMap<string, string>): string | null {
  const base = name.startsWith("@/") ? `src/${name.slice(2)}` : name.startsWith(".") ? path.posix.join(path.posix.dirname(from), name) : null;
  if (!base) return null;
  const candidates = [base, `${base}.ts`, `${base}.tsx`, `${base}.mts`, `${base}.mjs`, `${base}.js`, `${base}/index.ts`, `${base}/index.tsx`, base.replace(/\.js$/, ".ts")];
  return candidates.find((file) => files.has(file)) ?? null;
}

function unreached(files: ReadonlyMap<string, string>): string[] {
  const queue = [...files.keys()].filter((file) => isEntry(file) && !isExempt(file));
  const seen = new Set(queue);
  for (let file = queue.pop(); file; file = queue.pop()) {
    for (const name of importsOf(files.get(file)!)) {
      const target = resolve(file, name, files);
      if (target && !seen.has(target) && !target.startsWith("src/test/")) {
        seen.add(target);
        queue.push(target);
      }
    }
  }
  return [...files.keys()].filter((file) => !seen.has(file) && !isExempt(file)).sort();
}

function list(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : list(file);
    return CODE.test(entry.name) ? [file] : [];
  });
}

function repository(): Map<string, string> {
  const root = readdirSync(".").filter((name) => CODE.test(name));
  return new Map([...list("src"), ...list("scripts"), ...root].map((file) => [file, readFileSync(file, "utf8")]));
}

describe("app code is reachable from the app", () => {
  it("finds no module that only a test imports, beyond the ones kept for a reason", () => {
    const files = repository();
    expect(files.size).toBeGreaterThan(1500);
    expect(unreached(files)).toEqual(Object.keys(KEPT_UNREACHED).sort());

    const planted = "src/lib/planted-only-a-test-uses-this.ts";
    files.set(planted, "export const planted = 1;\n");
    files.set("src/test/planted.test.ts", `import { planted } from "@/lib/planted-only-a-test-uses-this";\n`);
    expect(unreached(files)).toContain(planted);

    const page = "src/app/layout.tsx";
    files.set(page, `${files.get(page)!}\nimport { planted } from "@/lib/planted-only-a-test-uses-this";\n`);
    expect(unreached(files)).not.toContain(planted);
  }, 60_000);

  it("follows re-exports, lazy imports and web workers, and ignores a commented import", () => {
    const files = new Map([
      ["src/app/page.tsx", `export { a } from "@/lib/a";\nconst b = import("../lib/b");\nnew Worker(new URL("../lib/c.worker.ts", import.meta.url));\n// import "@/lib/d";\n`],
      ["src/lib/a.ts", ""],
      ["src/lib/b/index.tsx", ""],
      ["src/lib/c.worker.ts", ""],
      ["src/lib/d.ts", ""],
    ]);
    expect(unreached(files)).toEqual(["src/lib/d.ts"]);
  });
});
