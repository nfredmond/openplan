import { rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import PublicLandingPage from "@/app/(public)/page";
import LegalPage from "@/app/(public)/legal/page";
import { NEVADA_COUNTY_MAX_APE_PERCENT } from "@/lib/examples/nevada-county-2026-03-24";
import { formatResult, runPreflight as check } from "../../scripts/ops/check-public-demo-preflight.mjs";
import { mockPublicDemoFetch } from "./fixtures/public-demo-preflight-mock-fetch.mjs";

const home = renderToStaticMarkup(createElement(PublicLandingPage));
const legal = renderToStaticMarkup(createElement(LegalPage));
const tempFiles: string[] = [];

type PublicDemoPreflightOptions = {
  args?: string[];
  env?: Record<string, string>;
  home?: string;
  legal?: string;
  status?: number;
  location?: string;
};

async function runPreflight(options: PublicDemoPreflightOptions = {}) {
  const calls: string[] = [];
  vi.stubEnv("OPENPLAN_PUBLIC_DEMO_ORIGIN", "https://openplan.example");
  vi.stubEnv("NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN", "pk.test-public-token");
  vi.stubEnv("NEXT_PUBLIC_MAPBOX_TOKEN", "");
  for (const [key, value] of Object.entries(options.env ?? {})) {
    vi.stubEnv(key, value);
  }
  vi.stubGlobal("fetch", mockPublicDemoFetch({ home, legal, ...options, calls }));

  try {
    const result = await check(options.args ?? []);
    return { stdout: formatResult(result), stderr: "", status: 0, calls };
  } catch (caught) {
    const stderr = caught instanceof Error ? caught.message : String(caught);
    throw Object.assign(new Error(stderr), { stdout: "", stderr, status: 1, calls });
  }
}

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await Promise.all(tempFiles.splice(0).map((file) => rm(file, { force: true })));
});

describe("public demo preflight script", () => {
  it("checks the rendered homepage, archived study warning and redirect without printing token values", async () => {
    const result = await runPreflight();

    expect(result.stdout).toContain("OpenPlan public demo preflight passed");
    expect(result.stdout).toContain("GET/HEAD /api/health");
    expect(result.stdout).toContain("GET / ");
    expect(result.stdout).toContain("GET /legal");
    expect(result.stdout).toContain("GET /examples");
    expect(result.stdout).toContain("/#modules");
    expect(result.stdout).toContain("CSP includes Mapbox");
    expect(result.stdout).not.toContain("pk.test-public-token");
    expect(result.calls).toEqual([
      "GET /api/health",
      "HEAD /api/health",
      "GET /",
      "GET /legal",
      "GET /examples",
      "HEAD /",
    ]);
  });

  it.each([
    ['id="project"', "section#project"],
    ['id="modules"', "section#modules"],
    ['id="planner-agent"', "section#planner-agent"],
    ["Free, open-source planning software", "Free, open-source planning software"],
    ['href="/sign-up?source=landing"', "/sign-up?source=landing"],
    ['href="/sign-in"', "Sign in"],
    ["Sign in", "Sign in"],
    ['href="https://github.com/nfredmond/openplan"', "repository"],
    ['href="https://github.com/nfredmond/openplan/blob/main/LICENSE"', "license"],
  ])("rejects a homepage missing %s even if hydration data retains it", async (marker, reason) => {
    const changed = home.replaceAll(marker, "removed");
    expect(changed).not.toBe(home);
    await expect(runPreflight({ home: changed + `<script type="application/json">${JSON.stringify(home)}</script>` }))
      .rejects.toThrow(reason);
  });

  it.each([
    [`${NEVADA_COUNTY_MAX_APE_PERCENT}%`, "23.76%"],
    ["Nevada County", "another study"],
    ["internal prototype only", "approved for public use"],
    ["has not established nationwide accuracy", "has established nationwide accuracy"],
  ])("rejects a changed study warning on /legal (%s)", async (marker, replacement) => {
    const changed = legal.replaceAll(marker, replacement);
    expect(changed).not.toBe(legal);
    await expect(runPreflight({ legal: changed })).rejects.toThrow("GET /legal");
  });

  it("rejects a link back to the retired catalog", async () => {
    const changed = home + '<a href="/examples">Read the study</a>';
    await expect(runPreflight({ home: changed })).rejects.toThrow("retired evidence catalog");
  });

  it.each(["One live run, verbatim", "Production data seeded", "Instant customer activation"])(
    "rejects the unsupported claim %s",
    async (claim) => {
      await expect(runPreflight({ home: home + `<p>${claim}</p>` })).rejects.toThrow("unsupported claim");
    },
  );

  it.each(["Validated forecasts", "Validated <strong>traffic</strong> forecasts", "Our forecasts are validated", "Validated forecasting"])(
    "rejects unsupported homepage claims such as %s",
    async (claim) => {
      await expect(runPreflight({ home: home + `<p>${claim}</p>` })).rejects.toThrow("forecast");
    },
  );

  it.each([
    [200, ""],
    [307, "/#modules"],
    [308, ""],
    [308, "#modules"],
    [308, "https://["],
    [308, "/#project"],
    [308, "/examples#modules"],
    [308, "/?old=1#modules"],
    [308, "https://other.example/#modules"],
    [308, "//other.example/#modules"],
    [308, "http://openplan.example/#modules"],
  ])("rejects GET /examples returning %i with Location %s", async (status, location) => {
    await expect(runPreflight({ status, location })).rejects.toThrow("GET /examples");
  });

  it("allows new headline copy, ordinary forecasting caveats and an absolute same-origin redirect", async () => {
    const edited = home.replace(/(<h1\b[^>]*>)[\s\S]*?<\/h1>/, "$1Check assumptions. This is not a validated forecast.</h1>");
    expect(edited).not.toBe(home);
    const result = await runPreflight({ home: edited, location: "https://openplan.example/#modules" });
    expect(result.status).toBe(0);
  });

  it("passes with an explicit warning when no local Mapbox token value is visible", async () => {
    const result = await runPreflight({
      env: {
        NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN: "",
        NEXT_PUBLIC_MAPBOX_TOKEN: "",
      },
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("passed with warnings");
    expect(result.stdout).toContain("No NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN or NEXT_PUBLIC_MAPBOX_TOKEN value was visible locally");
  });

  it("fails without printing a secret-like public Mapbox token", async () => {
    await expect(
      runPreflight({
        args: ["--skip-network"],
        env: {
          NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN: "sk.secret-token-should-not-print",
        },
      }),
    ).rejects.toMatchObject({
      status: 1,
      stderr: expect.stringContaining("is not a public pk.* token"),
    });

    try {
      await runPreflight({
        args: ["--skip-network"],
        env: {
          NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN: "sk.secret-token-should-not-print",
        },
      });
    } catch (error) {
      const output = error as { stdout?: string; stderr?: string };
      expect(output.stderr ?? "").not.toContain("sk.secret-token-should-not-print");
      expect(output.stdout ?? "").not.toContain("sk.secret-token-should-not-print");
    }
  });

  it("fails when the public CSP drops Mapbox allowances", async () => {
    await expect(
      runPreflight({
        env: {
          OPENPLAN_PUBLIC_DEMO_MOCK_CSP: "default-src 'self'; connect-src 'self'; img-src 'self'",
        },
      }),
    ).rejects.toMatchObject({
      status: 1,
      stderr: expect.stringContaining("missing Mapbox allowances"),
      calls: expect.arrayContaining(["HEAD /"]),
    });
  });

  it("can inspect a selected env file without printing the Mapbox token value", async () => {
    const envFile = path.join(tmpdir(), `openplan-public-demo-preflight-env-${process.pid}-${Date.now()}`);
    tempFiles.push(envFile);
    await writeFile(envFile, "NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN=pk.file-public-token\n", "utf8");

    const result = await runPreflight({
      args: ["--skip-network", "--mapbox-env-file", envFile],
      env: {
        NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN: "",
        NEXT_PUBLIC_MAPBOX_TOKEN: "",
      },
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Mapbox public token format is pk.*");
    expect(result.stdout).not.toContain("pk.file-public-token");
  });
});
