import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import nextConfig from "../../next.config";

const root = path.resolve(__dirname, "../..");
const config = readFileSync(path.join(root, "next.config.ts"), "utf8");
const scripts = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).scripts as Record<string, string>;
const ci = readFileSync(path.join(root, "../.github/workflows/ci.yml"), "utf8");

describe("type checking when the hosted builder skips it", () => {
  it("skips Next's type check only on Vercel's builder", () => {
    const setting = config.match(/ignoreBuildErrors:\s*([^,\n]+)/)?.[1]?.trim();
    expect(setting).toBe('process.env.VERCEL === "1"');
  });

  it("keeps the full type check in the CI gate that Vercel waits for", () => {
    // CI is not Vercel, so its build checks the app and `typecheck` checks the
    // tests as well. If a link breaks, a type error could reach production
    // unchecked.
    expect(scripts["qa:gate"]).toMatch(/npm run build && npm run typecheck$/);
    expect(scripts.build).toMatch(/next build/);
    expect(scripts.typecheck).toMatch(/ tsc --noEmit$/);
    // ci-runs-every-gate-step.test.ts holds this job to the gate Vercel reads.
    expect(ci).toMatch(/^ {6}- run: npm run build\r?$/m);
    expect(ci).toMatch(/^ {6}- run: npm run typecheck\r?$/m);
    expect(ci).not.toMatch(/^\s*VERCEL:\s*["']?1/m);
  });

  it("leaves only the tests out of the build's own type check", () => {
    const read = (file: string) => JSON.parse(readFileSync(path.join(root, file), "utf8"));
    expect(nextConfig.typescript?.tsconfigPath).toBe("tsconfig.build.json");
    expect(read("tsconfig.build.json")).toEqual({
      extends: "./tsconfig.json",
      exclude: [...read("tsconfig.json").exclude, "src/test"],
    });
  });
});

describe("webpack's persistent cache on the hosted builder", () => {
  afterEach(() => vi.unstubAllEnvs());
  const run = (dev: boolean) => {
    const config = { cache: { type: "filesystem" } } as Record<string, unknown>;
    const webpack = nextConfig.webpack as unknown as (c: Record<string, unknown>, o: { dev: boolean }) => Record<string, unknown>;
    return webpack(config, { dev }).cache;
  };

  it("compiles a Vercel production build without the restored cache", () => {
    vi.stubEnv("VERCEL", "1");
    expect(run(false)).toBe(false);
  });

  it("keeps the webpack build worker on, which a custom webpack hook would otherwise disable", () => {
    expect(nextConfig.experimental?.webpackBuildWorker).toBe(true);
  });

  it("keeps the cache for local, CI and development builds", () => {
    vi.stubEnv("VERCEL", "");
    expect(run(false)).toEqual({ type: "filesystem" });
    vi.stubEnv("VERCEL", "1");
    expect(run(true)).toEqual({ type: "filesystem" });
  });
});
