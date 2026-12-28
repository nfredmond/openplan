"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  PROJECT_LIST_ANCHOR,
  PROJECT_LIST_SORTS,
  PROJECT_LIST_SORT_LABELS,
  projectListHref,
  type ProjectListQuery,
} from "@/lib/projects/project-list-filter";

/**
 * Search and sort for the Projects list. A plain GET form, so the view lives in
 * the URL, works without scripts and by keyboard, and survives a reload. The
 * status filter rides along as a hidden field.
 */
export function ProjectListSearch({ query }: { query: ProjectListQuery }) {
  return (
    <form
      action={`/projects#${PROJECT_LIST_ANCHOR}`}
      method="get"
      role="search"
      aria-label="Projects"
      className="mt-4 flex flex-wrap items-end gap-3"
    >
      {query.status ? <input type="hidden" name="status" value={query.status} /> : null}
      <label className="min-w-0 flex-1 basis-56 text-sm font-medium text-foreground">
        Search projects
        <Input
          type="search"
          name="q"
          defaultValue={query.q}
          maxLength={120}
          placeholder="Name or summary"
          className="mt-1"
        />
      </label>
      <label className="min-w-0 basis-44 text-sm font-medium text-foreground">
        Sort by
        <select
          name="sort"
          defaultValue={query.sort}
          onChange={(event) => event.currentTarget.form?.requestSubmit()}
          className="module-select mt-1 h-11 rounded-xl px-3.5 text-base md:text-sm"
        >
          {PROJECT_LIST_SORTS.map((sort) => (
            <option key={sort} value={sort}>
              {PROJECT_LIST_SORT_LABELS[sort]}
            </option>
          ))}
        </select>
      </label>
      <Button type="submit" variant="outline" className="h-11 px-5 text-base md:text-sm">
        Apply
      </Button>
      {query.q ? (
        <Link
          href={projectListHref({ status: query.status, sort: query.sort })}
          className="inline-flex min-h-11 items-center text-sm text-emerald-700 underline-offset-2 hover:underline dark:text-emerald-300"
        >
          Clear search
        </Link>
      ) : null}
    </form>
  );
}
