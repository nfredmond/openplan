"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { FolderKanban, Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState, ErrorState } from "@/components/ui/state-block";
import { PROGRAM_PROJECTS_PER_REQUEST } from "@/lib/programs/catalog";

type ProjectOption = { id: string; name: string };

type ProgramProjectPickerProps = {
  programId: string;
  primaryProjectId: string | null;
  /** Every project in the workspace. */
  projects: ProjectOption[];
  /** Projects linked to the program besides its primary project. */
  linkedProjectIds: string[];
  /** Set when the projects or the program's links could not be read. */
  unreadable: boolean;
  /** Another save, or the reload after one, is under way. */
  busy: boolean;
  onSaved: () => void;
};

const byName = (left: ProjectOption, right: ProjectOption) =>
  left.name.localeCompare(right.name, "en-US", { numeric: true, sensitivity: "base" });

const countOf = (count: number) => `${count} project${count === 1 ? "" : "s"}`;

const LIST_CLASS = "max-h-80 divide-y divide-border/50 overflow-y-auto rounded-xl border border-border/70";

export function ProgramProjectPicker({
  programId,
  primaryProjectId,
  projects,
  linkedProjectIds,
  unreadable,
  busy,
  onSaved,
}: ProgramProjectPickerProps) {
  const [search, setSearch] = useState("");
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [pending, setPending] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const messageRef = useRef<HTMLParagraphElement>(null);

  // The pressed button can go away or be disabled, so keyboard focus moves to the result.
  useEffect(() => {
    if (message) messageRef.current?.focus();
  }, [message]);

  const { inProgram, available } = useMemo(() => {
    const linked = new Set(linkedProjectIds);
    const known = new Set(projects.map((project) => project.id));
    const sorted = [...projects].sort(byName);
    const isIn = (project: ProjectOption) => linked.has(project.id) || project.id === primaryProjectId;
    return {
      inProgram: [
        ...sorted.filter(isIn),
        // A link whose project is gone still has to be removable.
        ...linkedProjectIds.filter((id) => !known.has(id)).map((id) => ({ id, name: "Project not found" })),
      ],
      available: sorted.filter((project) => !isIn(project)),
    };
  }, [projects, linkedProjectIds, primaryProjectId]);

  const words = search.trim().toLocaleLowerCase("en-US").split(/\s+/).filter(Boolean);
  const shown = available.filter((project) => {
    const name = project.name.toLocaleLowerCase("en-US");
    return words.every((word) => name.includes(word));
  });
  // A project another person added meanwhile is no longer offered, so it is not sent either.
  const chosen = available.filter((project) => ticked.has(project.id)).map((project) => project.id);
  const allShownTicked = shown.length > 0 && shown.every((project) => ticked.has(project.id));
  const tooMany = chosen.length > PROGRAM_PROJECTS_PER_REQUEST;
  const locked = busy || pending !== null;

  function setTicks(ids: string[], on: boolean) {
    setTicked((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  async function send(method: "POST" | "DELETE", projectIds: string[], key: string, failure: string) {
    setPending(key);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch(`/api/programs/${programId}/projects`, {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectIds }),
      });
      const payload = (await response.json().catch(() => null)) as {
        error?: string;
        added?: number;
        alreadyPresent?: number;
        removed?: number;
      } | null;
      if (!response.ok || !payload) {
        setError(payload?.error ?? failure);
        // Part of a long removal may have gone through.
        if (payload?.removed) onSaved();
        return null;
      }
      onSaved();
      return payload;
    } catch {
      setError(failure);
      return null;
    } finally {
      setPending(null);
    }
  }

  async function addChosen() {
    if (chosen.length === 0 || tooMany || locked) return;
    const saved = await send(
      "POST",
      chosen,
      "add",
      "The projects were not added. Your choices are still selected. Check your connection and try again."
    );
    if (!saved) return;
    setTicked(new Set());
    const already = saved.alreadyPresent ? ` ${countOf(saved.alreadyPresent)} already in this program.` : "";
    setMessage(`${countOf(saved.added ?? 0)} added.${already}`);
  }

  async function remove(project: ProjectOption) {
    if (locked) return;
    const saved = await send(
      "DELETE",
      [project.id],
      project.id,
      `${project.name} was not removed. Check your connection and try again.`
    );
    if (!saved) return;
    setMessage(saved.removed ? `${project.name} removed.` : `${project.name} was already removed.`);
  }

  return (
    <article id="program-projects" className="module-section-surface scroll-mt-24">
      <div className="module-section-header">
        <div className="module-section-heading">
          <h2 className="module-section-title">Projects in this program</h2>
        </div>
        {unreadable ? null : (
          <span className="module-inline-item">
            <FolderKanban className="h-3.5 w-3.5" />
            <strong>{inProgram.length}</strong> {inProgram.length === 1 ? "project" : "projects"}
          </span>
        )}
      </div>

      {unreadable ? (
        <ErrorState
          className="mt-5"
          title="Projects unavailable"
          description="The project list could not be read. Reload the page to add or remove projects."
          compact
        />
      ) : (
        <div className="mt-5 space-y-5">
          <p ref={messageRef} role="status" tabIndex={-1} className="text-sm text-foreground outline-none empty:hidden">
            {message}
          </p>
          {error ? (
            <p role="alert" className="rounded-[0.5rem] border border-red-300/80 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
              {error}
            </p>
          ) : null}

          {inProgram.length === 0 ? (
            projects.length > 0 ? (
              <EmptyState title="No projects yet" description="Select projects below to add them." compact />
            ) : null
          ) : (
            <ul className={LIST_CLASS} aria-label="Projects in this program">
              {inProgram.map((project) => (
                <li key={project.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <span className="min-w-0 flex-1 break-words">{project.name}</span>
                  {project.id === primaryProjectId ? (
                    <span className="shrink-0 text-xs text-muted-foreground">Primary project</span>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={locked}
                      aria-label={`Remove ${project.name}`}
                      onClick={() => void remove(project)}
                    >
                      {pending === project.id ? <Loader2 className="animate-spin" /> : null}
                      {pending === project.id ? "Removing" : "Remove"}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}

          <div className="space-y-3">
            <h3 className="text-sm font-semibold">Add projects</h3>
            {projects.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                This workspace has no projects yet.{" "}
                <Link href="/projects" className="font-medium text-foreground underline underline-offset-2">
                  Open Projects
                </Link>
              </p>
            ) : available.length === 0 ? (
              <p className="text-sm text-muted-foreground">Every project is already here.</p>
            ) : (
              <>
                <label className="block text-compact font-semibold">
                  Search projects
                  <Input
                    type="search"
                    className="mt-1.5"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                </label>

                {shown.length === 0 ? (
                  <p role="status" className="text-sm text-muted-foreground">No matching projects.</p>
                ) : (
                  <>
                    <label className="flex min-h-9 cursor-pointer items-center gap-3 px-3 text-sm font-medium">
                      <input
                        type="checkbox"
                        className="h-4 w-4 shrink-0 rounded border-border"
                        checked={allShownTicked}
                        disabled={locked}
                        onChange={(event) => setTicks(shown.map((project) => project.id), event.target.checked)}
                      />
                      {words.length > 0 ? `All ${shown.length} matching` : `All ${shown.length}`}
                    </label>
                    <ul className={LIST_CLASS} aria-label="Projects to add">
                      {shown.map((project) => (
                        <li key={project.id}>
                          <label className="flex min-h-10 cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-accent/30">
                            <input
                              type="checkbox"
                              className="h-4 w-4 shrink-0 rounded border-border"
                              checked={ticked.has(project.id)}
                              disabled={locked}
                              onChange={(event) => setTicks([project.id], event.target.checked)}
                            />
                            <span className="min-w-0 break-words">{project.name}</span>
                          </label>
                        </li>
                      ))}
                    </ul>
                  </>
                )}

                <div className="flex flex-wrap items-center gap-3">
                  <Button type="button" disabled={locked || chosen.length === 0 || tooMany} onClick={() => void addChosen()}>
                    {pending === "add" ? <Loader2 className="animate-spin" /> : <Plus />}
                    {pending === "add"
                      ? `Adding ${countOf(chosen.length)}`
                      : chosen.length === 0
                        ? "Add projects"
                        : `Add ${countOf(chosen.length)}`}
                  </Button>
                  {chosen.length > 0 ? (
                    <Button type="button" variant="ghost" disabled={locked} onClick={() => setTicked(new Set())}>
                      Clear
                    </Button>
                  ) : null}
                </div>
                {tooMany ? (
                  <p role="alert" className="text-sm text-destructive">
                    Add up to {PROGRAM_PROJECTS_PER_REQUEST} projects at a time.
                  </p>
                ) : null}
              </>
            )}
          </div>
        </div>
      )}
    </article>
  );
}
