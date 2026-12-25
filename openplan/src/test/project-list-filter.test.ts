import { describe, expect, it } from "vitest";

import {
  compareProjectNames,
  pageOfProjects,
  parseProjectListQuery,
  projectListHref,
  projectMatchesSearch,
} from "@/lib/projects/project-list-filter";
import { ID_FILTER_BATCH_SIZE, inBatches } from "@/lib/supabase/paged-read";

describe("the project list's URL", () => {
  it("reads search, status, sort and page, and falls back on anything it does not know", () => {
    expect(parseProjectListQuery({ q: "  Main St ", status: "active", sort: "name", page: "3" })).toEqual({
      q: "Main St", status: "active", sort: "name", page: 3,
    });
    expect(parseProjectListQuery({ sort: "price", page: "-2", q: ["trail", "bridge"] })).toEqual({
      q: "trail", status: null, sort: "attention", page: 1,
    });
    expect(parseProjectListQuery({})).toEqual({ q: "", status: null, sort: "attention", page: 1 });
  });

  it("writes a link that reads back as the same view, and leaves defaults out", () => {
    expect(projectListHref({})).toBe("/projects#project-list");
    expect(projectListHref({ sort: "attention", page: 1, q: "", status: null })).toBe("/projects#project-list");
    const href = projectListHref({ q: "Main St & 5th", status: "on_hold", sort: "due", page: 2 });
    expect(href).toBe("/projects?status=on_hold&q=Main+St+%26+5th&sort=due&page=2#project-list");
    expect(parseProjectListQuery(Object.fromEntries(new URL(href, "http://x").searchParams))).toEqual({
      q: "Main St & 5th", status: "on_hold", sort: "due", page: 2,
    });
    expect(projectListHref({ page: 2 }, "project-results")).toBe("/projects?page=2#project-results");
  });
});

describe("searching by name", () => {
  const project = { name: "Main Street Safety Study", summary: "Crossings near the SCHOOL." };

  it("matches part of the name or the summary, ignoring case, with every word required", () => {
    expect(projectMatchesSearch(project, "main st")).toBe(true);
    expect(projectMatchesSearch(project, "school safety")).toBe(true);
    expect(projectMatchesSearch(project, "main bridge")).toBe(false);
    expect(projectMatchesSearch({ name: "Trail", summary: null }, "trail")).toBe(true);
    expect(projectMatchesSearch(project, "   ")).toBe(true);
  });
});

describe("ordering and paging", () => {
  it("orders names the way a person reads them", () => {
    const names = ["Route 10", "route 9", "Alder Trail", "Route 9"].map((name, index) => ({ id: `p${index}`, name }));
    expect([...names].sort(compareProjectNames).map((row) => row.name)).toEqual([
      "Alder Trail", "route 9", "Route 9", "Route 10",
    ]);
  });

  it("cuts 25 to a page and says which rows are shown", () => {
    const rows = Array.from({ length: 312 }, (_, index) => index);
    expect(pageOfProjects(rows, 2)).toMatchObject({ page: 2, pageCount: 13, from: 26, to: 50, total: 312 });
    expect(pageOfProjects(rows, 2).rows).toEqual(rows.slice(25, 50));
    // A page past the end is the last page, never an empty list.
    expect(pageOfProjects(rows, 99)).toMatchObject({ page: 13, from: 301, to: 312 });
    expect(pageOfProjects([], 1)).toMatchObject({ page: 1, pageCount: 1, from: 0, to: 0, total: 0, rows: [] });
  });

  it("splits ids so no one filter carries more than the batch size, and loses none", () => {
    const ids = Array.from({ length: 250 }, (_, index) => `id-${index}`);
    const batches = inBatches(ids);
    expect(batches.map((batch) => batch.length)).toEqual([ID_FILTER_BATCH_SIZE, ID_FILTER_BATCH_SIZE, 50]);
    expect(batches.flat()).toEqual(ids);
    expect(inBatches([])).toEqual([]);
  });
});
