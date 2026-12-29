import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { navLabel } from "@/components/nav/nav-registry";
import { describeCrashLayerCoverage } from "@/lib/cartographic/crash-layer-coverage";
import { describeCoverageLoadOutcome } from "@/lib/geographies/census-tract-coverage";
import { describeCensusTractCoverage, MAP_FEATURE_LAYER_LIMIT } from "@/lib/geographies/census-tract-scope";
import { stripSourceComments } from "@/test/helpers/source-text";

/**
 * A REMEDY THAT NAMES THE WRONG PAGE IS WORSE THAN NO REMEDY.
 *
 * The geography and key panels moved from the dashboard to the workspace page,
 * and seven sentences and two links went on sending planners to the dashboard.
 * One of the sentences was split across two string literals, so a plain search
 * for the phrase missed it. This reads the code the way a planner reads the
 * screen: comments out, adjacent literals joined, markup dropped.
 */

const SRC = path.join(process.cwd(), "src");
const SETUP_PAGE = navLabel("/workspace");

/** Source as one run of screen text, close enough to match a sentence across lines. */
function asScreenText(source: string): string {
  return stripSourceComments(source)
    // "a " + "b", `a ` + "b", "a " +\n `b`
    .replace(/["'`]\s*\+\s*["'`]/g, "")
    // {" "} between JSX text and an element
    .replace(/\{\s*["'`]\s*["'`]\s*\}/g, " ")
    // tags, so "on the <Link ...>dashboard</Link>" reads as it renders
    .replace(/<\/?[A-Za-z][^<>]*>/g, " ")
    .replace(/\s+/g, " ");
}

/** A sentence that places a panel, a key or the home geography on the dashboard. */
const WRONG_PAGE =
  /\b(?:panel|keys?|geography|configure it|set one)\b[^.!?]{0,120}?\bon the dashboard\b/i;

function sourceFiles(): string[] {
  const found: string[] = [];
  const walk = (current: string) => {
    for (const entry of readdirSync(current)) {
      const full = path.join(current, entry);
      if (statSync(full).isDirectory()) {
        if (entry !== "test" && entry !== "__tests__") walk(full);
      } else if (/\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry)) {
        found.push(full);
      }
    }
  };
  walk(SRC);
  return found;
}

describe("setup pointers name a page that holds the panel", () => {
  it("catches the phrase when it is split across literals or wrapped in a link", () => {
    const split = `message: "Load it from the Workspace geography panel on the " +\n  "dashboard, then run this again.",`;
    const linked = `can set one on the{" "}\n<Link className="x" href="/dashboard">\n  dashboard\n</Link>`;
    const template = "`add one under Integration keys on the dashboard, or `";
    for (const sample of [split, linked, template]) {
      expect(asScreenText(sample)).toMatch(WRONG_PAGE);
    }
    // A comment that quotes the old sentence is not a sentence on screen.
    expect(asScreenText(`// the panel lives on the dashboard\nconst a = 1;`)).not.toMatch(WRONG_PAGE);
    // The dashboard may still be named for what it does hold.
    expect(asScreenText(`"Your projects are listed on the dashboard."`)).not.toMatch(WRONG_PAGE);
  });

  it("finds no sentence in the product that puts a panel, key or geography on the dashboard", () => {
    const offenders = sourceFiles()
      .filter((file) => WRONG_PAGE.test(asScreenText(readFileSync(file, "utf8"))))
      .map((file) => path.relative(SRC, file).replaceAll("\\", "/"));
    expect(offenders).toEqual([]);
  });

  it("gives every link into the workspace page a panel to land on", () => {
    const anchorHosts = [
      "app/(app)/workspace/page.tsx",
      "components/workspaces/workspace-geography-panel.tsx",
      "components/workspaces/workspace-team-panel.tsx",
      "components/workspaces/workspace-time-zone-panel.tsx",
    ].map((file) => stripSourceComments(readFileSync(path.join(SRC, file), "utf8")));

    const fragments = new Set<string>();
    for (const file of sourceFiles()) {
      const code = stripSourceComments(readFileSync(file, "utf8"));
      for (const match of code.matchAll(/\/workspace#([A-Za-z0-9_-]+)/g)) fragments.add(match[1]);
      // No link may carry a setup fragment to the dashboard, where no panel has it.
      expect(code, path.relative(SRC, file)).not.toMatch(/\/dashboard#workspace-/);
    }

    expect([...fragments].sort()).toContain("workspace-geography");
    for (const fragment of fragments) {
      const landed = anchorHosts.some((host) => host.includes(`"${fragment}"`));
      expect(landed, `/workspace#${fragment}`).toBe(true);
    }
  });

  it("names the workspace page in the sentences a planner is shown", () => {
    const tractNotes = describeCensusTractCoverage({
      scopeState: "geography_not_set",
      scopeLabel: null,
      matchedCount: 0,
      returnedCount: 0,
      droppedCount: 0,
      limit: MAP_FEATURE_LAYER_LIMIT,
    });
    const loadNotes = describeCoverageLoadOutcome(
      { status: "ingested", tractsUpserted: 0, unmatched: 3, error: null },
      { label: null, storedTractCount: 0 }
    );
    const crashNotes = describeCrashLayerCoverage({
      scopeState: "coverage_unknown",
      scopeLabel: null,
      checkedSourceLabels: [],
      acquisitionState: "none",
      acquiredAreas: { areaCount: 0, outsideHomeCount: 0, uncomparableCount: 0 },
      anyUngeocoded: false,
      anySeverityIncomplete: false,
      unclassifiedCount: 0,
      returnedCount: 0,
      matchedCount: 0,
      droppedCount: 0,
      limit: MAP_FEATURE_LAYER_LIMIT,
    });

    for (const notes of [tractNotes, loadNotes, crashNotes]) {
      const text = notes.join(" ");
      expect(text).toContain(SETUP_PAGE);
      expect(text).not.toMatch(/on the dashboard/i);
    }
  });
});
