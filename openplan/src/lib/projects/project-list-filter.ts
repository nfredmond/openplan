/**
 * The Projects list's search, sort and paging, kept in the URL so a view can be
 * bookmarked and survives a reload.
 *
 * Pure functions only. The page reads every project first (the header figures
 * are whole-workspace claims), then narrows, orders and pages here.
 */

/** Projects on one page of the list. */
export const PROJECT_LIST_PAGE_SIZE = 25;

export const PROJECT_LIST_SORTS = ["attention", "due", "name", "updated"] as const;
export type ProjectListSort = (typeof PROJECT_LIST_SORTS)[number];

export const PROJECT_LIST_SORT_LABELS: Record<ProjectListSort, string> = {
  attention: "Needs attention",
  due: "Next delivery date",
  name: "Name",
  updated: "Recently updated",
};

export type ProjectListQuery = {
  status: string | null;
  q: string;
  sort: ProjectListSort;
  page: number;
};

type RawParam = string | string[] | undefined;

function firstValue(value: RawParam): string {
  return (Array.isArray(value) ? value[0] : value)?.trim() ?? "";
}

export function parseProjectListQuery(params: Record<string, RawParam>): ProjectListQuery {
  const sort = firstValue(params.sort);
  const page = Number.parseInt(firstValue(params.page), 10);
  return {
    status: firstValue(params.status) || null,
    q: firstValue(params.q).slice(0, 120),
    sort: (PROJECT_LIST_SORTS as readonly string[]).includes(sort) ? (sort as ProjectListSort) : "attention",
    page: Number.isSafeInteger(page) && page > 1 ? page : 1,
  };
}

/** Where a search or a filter lands: the list's heading and search box, results under them. */
export const PROJECT_LIST_ANCHOR = "project-list";
/** Where a page turn lands: the first project on the new page. */
export const PROJECT_RESULTS_ANCHOR = "project-results";

/**
 * The list URL for a view. Defaults are left out of the query. The anchor keeps
 * the reader at the list instead of the top of the page.
 */
export function projectListHref(
  query: Partial<ProjectListQuery>,
  anchor: string = PROJECT_LIST_ANCHOR
): string {
  const params = new URLSearchParams();
  if (query.status) params.set("status", query.status);
  if (query.q) params.set("q", query.q);
  if (query.sort && query.sort !== "attention") params.set("sort", query.sort);
  if (query.page && query.page > 1) params.set("page", String(query.page));
  const search = params.toString();
  return `/projects${search ? `?${search}` : ""}#${anchor}`;
}

/** Every word typed must appear in the name or the summary, ignoring case. */
export function projectMatchesSearch(
  project: { name: string; summary: string | null },
  q: string
): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const text = `${project.name} ${project.summary ?? ""}`.toLowerCase();
  return words.every((word) => text.includes(word));
}

export function compareProjectNames(
  left: { id: string; name: string },
  right: { id: string; name: string }
): number {
  return (
    left.name.localeCompare(right.name, "en", { numeric: true, sensitivity: "base" }) ||
    left.id.localeCompare(right.id)
  );
}

export type ProjectListPage<Row> = {
  rows: Row[];
  /** The page shown. A page past the end falls back to the last one. */
  page: number;
  pageCount: number;
  /** 1-based position of the first and last row shown; both 0 when there are none. */
  from: number;
  to: number;
  total: number;
};

export function pageOfProjects<Row>(
  rows: readonly Row[],
  page: number,
  pageSize: number = PROJECT_LIST_PAGE_SIZE
): ProjectListPage<Row> {
  const total = rows.length;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const shown = Math.min(Math.max(page, 1), pageCount);
  const start = (shown - 1) * pageSize;
  const slice = rows.slice(start, start + pageSize);
  return {
    rows: slice,
    page: shown,
    pageCount,
    from: slice.length ? start + 1 : 0,
    to: start + slice.length,
    total,
  };
}
