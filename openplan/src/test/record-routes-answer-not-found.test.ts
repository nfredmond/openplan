/**
 * KI-2026-11-14-280: every record route answers a real 404 for a record the
 * reader cannot see.
 *
 * A `loading.tsx` starts the response stream with status 200 and wraps every
 * page and nested layout below it, but not the layout in its own folder
 * (Next.js 16.4.2, node_modules/next/dist/docs/01-app/03-api-reference/
 * 03-file-conventions/loading.md, "Status codes"). A page's `notFound()` under
 * such a boundary renders the not-found screen with HTTP 200. So this guard
 * walks every dynamic route folder under `src/app` except `api` (route
 * handlers set their own status) and holds each one to one of two shapes:
 *
 *   1. A loading boundary covers its pages, and a layout at or below the
 *      record folder, and at or above every such `loading.tsx`, makes the
 *      record check (`requireRecordRow(` or its own `notFound(`).
 *   2. No loading boundary covers its pages, the route is listed below with
 *      the reason, and every page under it calls `notFound(` itself.
 *
 * Either way, no `loading.tsx` may sit above the record folder: a layout in the
 * record folder would be inside that boundary and could not set the status.
 *
 * BLIND CATEGORY: this reads file layout and source text. It does not prove
 * the HTTP status on a running server (the lane's before and after tables do),
 * that the check reads the right row (the per-family layout tests do), or that
 * a page with no loading boundary calls `notFound()` on the right branch.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { stripSourceComments } from "@/test/helpers/source-text";

const APP_DIR = path.join(process.cwd(), "src", "app");
/**
 * Every top-level folder that can hold pages: the route groups `(app)`,
 * `(portal)`, `(published)`, `(embed)`, `(auth)` and `(public)`, plus `auth`.
 * Read from disk, so a new group is walked without an edit here.
 */
const ROUTE_GROUPS = readdirSync(APP_DIR).filter(
  (name) => name !== "api" && statSync(path.join(APP_DIR, name)).isDirectory()
);

/**
 * Record routes whose pages no loading boundary covers, so each page's own
 * `notFound()` keeps its 404. Adding a `loading.tsx` to one of these moves it
 * to shape 1 and fails this guard until its layout makes the record check.
 */
const PAGES_ANSWER_THEMSELVES: Record<string, string> = {
  "(app)/aerial/missions/[missionId]": "Mission and edit pages read the mission and call notFound() for no row.",
  "(app)/county-runs/[countyRunId]": "The page reads the run through the reader's client and calls notFound() for no row.",
  "(app)/grants/bca/[projectId]": "The page reads the project and the reader's role and calls notFound() for either refusal.",
  "(app)/invoicing/engagements/[engagementId]": "The contract read raises one refusal for a missing contract and a reader with no role on it, which the page turns into notFound().",
  "(app)/land-use-plans/[planId]": "The page reads the plan's id through the reader's client and calls notFound() for no row.",
  "(app)/maps/[packageId]": "The page reads the map package and calls notFound() for no row.",
  "(app)/models/[modelId]": "The page reads the model and calls notFound() for no row.",
  "(app)/scenarios/[scenarioSetId]": "The page reads the scenario set and calls notFound() for no row.",
  "(embed)/embed/[shareToken]": "The page reads the embeddable bundle for the token and calls notFound() for no bundle.",
  "(portal)/engage/[shareToken]": "Both the map and project details call notFound() for an absent campaign.",
  "(published)/measure/[shareToken]": "The page refuses a short token and reads the published fund, calling notFound() for either.",
  "(published)/plan/[shareToken]": "The plan and document pages refuse a short token and read the shared cycle, calling notFound() for no row.",
  "(published)/published-plans/[planId]": "The page refuses a malformed id and calls notFound() when the published packet read says not_found.",
  "(published)/review/land-use-plans/[shareToken]": "The page calls notFound() when the review packet read says not_found.",
};

/**
 * Dynamic folders held to neither shape, each with the reason. A future entry
 * needs one too, such as a folder whose value is a filter rather than an id.
 */
const NOT_RECORD_ROUTES: Record<string, string> = {
  "(auth)/invitations/[token]":
    "An emailed invitation link, not a record page. The token is matched by hash, so an unknown token and a used one cannot be told apart, and the page answers every state with a refusal that tells the invitee what to do (no longer open, expired, sent to another address). It has no loading boundary.",
};

function isDir(target: string): boolean {
  return existsSync(target) && statSync(target).isDirectory();
}

function subdirs(dir: string): string[] {
  return readdirSync(dir)
    .map((name) => path.join(dir, name))
    .filter(isDir);
}

/** The first dynamic folder on every branch: the folder that names the record. */
function recordRouteDirs(): string[] {
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const child of subdirs(dir)) {
      if (path.basename(child).startsWith("[")) found.push(child);
      else walk(child);
    }
  };
  for (const group of ROUTE_GROUPS) walk(path.join(APP_DIR, group));
  return found.sort();
}

function routeName(dir: string): string {
  return path.relative(APP_DIR, dir).split(path.sep).join("/");
}

function allDirsUnder(dir: string): string[] {
  return [dir, ...subdirs(dir).flatMap(allDirsUnder)];
}

/** Folders from `src/app` down to, but not including, `dir`. */
function ancestorsOf(dir: string): string[] {
  const out: string[] = [];
  let current = path.dirname(dir);
  while (current.startsWith(APP_DIR)) {
    out.unshift(current);
    if (current === APP_DIR) break;
    current = path.dirname(current);
  }
  return out;
}

function code(file: string): string {
  return stripSourceComments(readFileSync(file, "utf8"));
}

function layoutMakesRecordCheck(dir: string): boolean {
  const layout = path.join(dir, "layout.tsx");
  if (!existsSync(layout)) return false;
  const source = code(layout);
  return source.includes("requireRecordRow(") || source.includes("notFound(");
}

/** Every reason this record route can answer 200 for a record the reader cannot see. */
function recordRouteProblems(dir: string): string[] {
  const name = routeName(dir);
  if (NOT_RECORD_ROUTES[name]) return [];
  const problems: string[] = [];

  for (const ancestor of ancestorsOf(dir)) {
    if (existsSync(path.join(ancestor, "loading.tsx"))) {
      problems.push(
        `${name}: ${routeName(ancestor) || "src/app"}/loading.tsx sits above the record folder, so no layout in it can set the status`
      );
    }
  }

  const loadingDirs = allDirsUnder(dir).filter((d) => existsSync(path.join(d, "loading.tsx")));
  if (name === "(portal)/engage/[shareToken]" || name === "(embed)/embed/[shareToken]") {
    // A streamed fallback hides the completed HTML until JavaScript runs,
    // including the language links and the agency's accessibility contact.
    for (const d of loadingDirs) problems.push(`${routeName(d)}/loading.tsx blocks the script-free portal`);
  }
  if (loadingDirs.length > 0) {
    for (const loadingDir of loadingDirs) {
      // A layout counts when it sits between the record folder and this boundary, inclusive.
      const between: string[] = [];
      for (let d = loadingDir; d.startsWith(dir); d = path.dirname(d)) {
        between.push(d);
        if (d === dir) break;
      }
      if (!between.some(layoutMakesRecordCheck)) {
        problems.push(`${name}: ${routeName(loadingDir)}/loading.tsx covers its pages but no layout above it makes the record check`);
      }
    }
    return problems;
  }

  if (!PAGES_ANSWER_THEMSELVES[name]) {
    problems.push(`${name}: no loading boundary and not listed in PAGES_ANSWER_THEMSELVES with a reason`);
    return problems;
  }
  for (const page of allDirsUnder(dir).map((d) => path.join(d, "page.tsx")).filter(existsSync)) {
    if (!code(page).includes("notFound(")) {
      problems.push(`${name}: ${path.relative(dir, page)} never calls notFound()`);
    }
  }
  return problems;
}

describe("every record route answers a real 404 for a record the reader cannot see", () => {
  const routes = recordRouteDirs();

  it("finds the record routes it is meant to guard", () => {
    const names = routes.map(routeName);
    // A walk that found nothing would pass every check below.
    expect(names.length).toBeGreaterThanOrEqual(15);
    for (const name of [
      "(app)/engagement/[campaignId]",
      "(app)/plans/[planId]",
      "(app)/programs/[programId]",
      "(app)/projects/[projectId]",
      "(app)/reports/[reportId]",
      "(app)/rtp/[rtpCycleId]",
      "(app)/grants/bca/[projectId]",
      "(portal)/engage/[shareToken]",
    ]) {
      expect(names).toContain(name);
    }
  });

  it("lists only routes that exist", () => {
    const names = new Set(routes.map(routeName));
    for (const name of [...Object.keys(PAGES_ANSWER_THEMSELVES), ...Object.keys(NOT_RECORD_ROUTES)]) {
      expect(names.has(name), `${name} is listed but no such route folder exists`).toBe(true);
    }
  });

  it.each(recordRouteDirs().map((dir) => [routeName(dir), dir]))("%s", (_name, dir) => {
    expect(recordRouteProblems(dir)).toEqual([]);
  });
});
