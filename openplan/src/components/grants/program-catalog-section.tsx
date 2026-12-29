"use client";

import Link from "next/link";
import { useId, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { BookMarked, Check, ExternalLink, Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatRecordedMoment, UTC_TIME_ZONE } from "@/lib/time/workspace-calendar";
import { projectLinkAnchorId } from "@/lib/grants/opportunity-project-link";
import { filterGrantProgramCatalog } from "@/lib/grants/program-catalog-search";
import {
  describeGrantProgramCoverage,
  isGrantProgramTracked,
  type GrantProgramCatalogEntry,
  type GrantProgramJurisdictionQuery,
} from "@/lib/grants/program-catalog";

type ProjectChoice = { id: string; name: string };

export type TrackedCatalogOpportunity = { id: string; title: string; project: ProjectChoice | null };

export function GrantsProgramCatalogSection({
  trackedOpportunities,
  canTrack,
  projectOptions = [],
  workspaceJurisdiction,
  focusedProjectId = null,
}: {
  /** Every opportunity in the workspace, to show which projects already track a program. */
  trackedOpportunities: TrackedCatalogOpportunity[];
  /** May write grants (programs.write). A read-only member sees what is tracked and nothing to change it with. */
  canTrack: boolean;
  /** Projects a program can be tracked for. */
  projectOptions?: ProjectChoice[];
  /**
   * The project Grants was opened for, if any. A program tracked from here is
   * linked to it in one click; otherwise the card asks which project it is for.
   */
  focusedProjectId?: string | null;
  /**
   * Where this workspace works, as `resolveJurisdiction()` reports it from the
   * home geography. `null` means it has not said — which is disclosed above the
   * list, never resolved into a guess, and never a reason to hide a program.
   * Only the codes cross the boundary; the coverage answer is derived here from
   * the static registry the catalog is already built from.
   */
  workspaceJurisdiction: GrantProgramJurisdictionQuery | null;
}) {
  const coverage = describeGrantProgramCoverage(workspaceJurisdiction);
  const router = useRouter();
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  // Tracked in this visit, so a card is right before the page refreshes.
  const [locallyTracked, setLocallyTracked] = useState<ReadonlyArray<{ key: string; projectId: string | null }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const searchId = useId();
  const searchInput = useRef<HTMLInputElement>(null);
  const visiblePrograms = filterGrantProgramCatalog(coverage.programs, searchQuery);

  async function handleTrack(program: GrantProgramCatalogEntry, projectId: string | null): Promise<boolean> {
    setPendingKey(program.key);
    setError(null);

    try {
      const response = await fetch("/api/funding-opportunities", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: program.name,
          agencyName: program.administeringAgency,
          cadenceLabel: program.cycleNote,
          summary: program.summary,
          ...(projectId ? { projectId } : {}),
        }),
      });

      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(payload.error || "Failed to track this program as an opportunity");
      }

      setLocallyTracked((previous) => [...previous, { key: program.key, projectId }]);
      router.refresh();
      return true;
    } catch (trackError) {
      setError(
        trackError instanceof Error
          ? trackError.message
          : "Failed to track this program as an opportunity"
      );
      return false;
    } finally {
      setPendingKey(null);
    }
  }

  return (
    <article className="module-section-surface" id="grants-program-catalog">
      <div className="module-section-header">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[color:var(--pine)]/10 text-[color:var(--pine)]">
            <BookMarked className="h-5 w-5" />
          </span>
          <div className="module-section-heading">
            <h2 className="module-section-title">Program catalog for small and rural agencies</h2>
            <p className="module-section-description">
              Curated funding programs worth watching, each labeled with the jurisdiction it is
              registered for. Track one to create a shared opportunity record. Cycle timing is
              guidance only; always verify the current call with the administering agency.
            </p>
          </div>
        </div>
        <span className="module-inline-item">
          <strong>{coverage.programs.length}</strong> programs
          {coverage.coveredProgramCount !== null && coverage.coveredProgramCount < coverage.programs.length
            ? ` · ${coverage.coveredProgramCount} open to ${coverage.workspaceJurisdictionLabel}`
            : ""}
        </span>
      </div>

      {coverage.disclosure ? (
        <div
          data-testid="grants-program-coverage-disclosure"
          className="mt-4 rounded-2xl border-l-2 border-amber-300/80 bg-amber-50/80 px-4 py-3 text-sm text-amber-950 dark:border-amber-800/60 dark:bg-amber-950/25 dark:text-amber-100"
        >
          <p className="font-semibold tracking-tight">{coverage.disclosure.headline}</p>
          <p className="mt-1">{coverage.disclosure.detail}</p>
          {coverage.disclosure.action ? <p className="mt-1">{coverage.disclosure.action}</p> : null}
        </div>
      ) : null}

      <div className="mt-5 space-y-2">
        <label htmlFor={searchId} className="text-sm font-semibold text-foreground">
          Search program catalog
        </label>
        <div className="flex max-w-2xl flex-col gap-2 sm:flex-row sm:items-center">
          <Input
            ref={searchInput}
            id={searchId}
            type="search"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            aria-describedby={`${searchId}-help`}
            aria-controls={`${searchId}-results`}
          />
          <Button
            type="button"
            variant="outline"
            className="shrink-0"
            disabled={searchQuery.length === 0}
            onClick={() => {
              setSearchQuery("");
              searchInput.current?.focus();
            }}
          >
            Clear search
          </Button>
        </div>
        <p id={`${searchId}-help`} className="text-sm text-muted-foreground">
          Search program names, agencies, project types, and catalog details in any word order.
          Matches do not confirm eligibility or an open call.
        </p>
        <p role="status" aria-live="polite" aria-atomic="true" className="text-sm text-muted-foreground">
          Showing {visiblePrograms.length} of {coverage.programs.length} programs
        </p>
      </div>

      {error ? <p role="alert" className="mt-4 text-sm text-destructive">{error}</p> : null}

      <div id={`${searchId}-results`} className="mt-5 divide-y divide-border/60 rounded-2xl border border-border/60 bg-background/70">
        {visiblePrograms.length === 0 ? (
          <p className="px-4 py-3.5 text-sm text-muted-foreground">
            No catalog programs match your search. Try fewer words or clear the search.
          </p>
        ) : null}
        {visiblePrograms.map(({ program, bundle }) => {
          const tracked = trackedOpportunities.filter((opportunity) =>
            isGrantProgramTracked(program, [opportunity.title])
          );
          const justTracked = locallyTracked.filter((entry) => entry.key === program.key);

          return (
            <div key={program.key} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3.5">
              <div className="min-w-0 flex-1 basis-full space-y-1.5 sm:basis-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-semibold text-foreground">{program.name}</p>
                  <StatusBadge tone={program.level === "federal" ? "info" : "success"}>
                    {program.level === "federal" ? "Federal" : "State"}
                  </StatusBadge>
                  {/* The jurisdiction badge is unconditional: a program that IS
                      this workspace's still says whose it is, so the absence of a
                      caveat is never mistaken for the absence of a limit. */}
                  <StatusBadge
                    tone={
                      bundle.scope === "other_jurisdiction"
                        ? "warning"
                        : bundle.scope === "unknown_jurisdiction"
                          ? "neutral"
                          : "success"
                    }
                  >
                    {bundle.scopeLabel}
                  </StatusBadge>
                </div>
                <p className="text-sm text-muted-foreground">{program.summary}</p>
                {/* Who can apply, the match, the cycle and the official page, one
                    click away (October 10, 2026): printed for every program, they
                    made this catalog about 6,000 words long. */}
                <details className="rtp-cycle-more">
                  <summary>Applicants, match and cycle</summary>
                <dl className="mt-2 grid gap-y-1 text-compact text-muted-foreground">
                  <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2">
                    <dt className="shrink-0 font-semibold text-foreground/70">Agency</dt>
                    <dd>{program.administeringAgency}</dd>
                  </div>
                  <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2">
                    <dt className="shrink-0 font-semibold text-foreground/70">Applicants</dt>
                    <dd>{program.typicalApplicants}</dd>
                  </div>
                  <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2">
                    <dt className="shrink-0 font-semibold text-foreground/70">Eligible</dt>
                    <dd>{program.eligibleProjectTypes.join("; ")}</dd>
                  </div>
                  <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2">
                    <dt className="shrink-0 font-semibold text-foreground/70">Cycle</dt>
                    <dd>{program.cycleNote}</dd>
                  </div>
                  <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2">
                    <dt className="shrink-0 font-semibold text-foreground/70">Match</dt>
                    <dd>{program.matchRequirement}</dd>
                  </div>
                  {program.factsReadOn && program.factsSource ? (
                    <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2">
                      <dt className="shrink-0 font-semibold text-foreground/70">Source read</dt>
                      <dd>
                        {formatRecordedMoment(program.factsReadOn, UTC_TIME_ZONE)}
                        {program.factsSource.url !== program.url ? (
                          <a className="block underline" href={program.factsSource.url} target="_blank" rel="noreferrer">
                            {program.factsSource.title}
                          </a>
                        ) : null}
                      </dd>
                    </div>
                  ) : null}
                  {program.bcaNote ? (
                    <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2">
                      <dt className="shrink-0 font-semibold text-foreground/70">Benefit-cost</dt>
                      <dd>{program.bcaNote}</dd>
                    </div>
                  ) : null}
                </dl>
                <a
                  href={program.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 text-compact font-semibold text-[color:var(--pine)] transition hover:text-[color:var(--pine-deep)]"
                >
                  Official program page
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
                </details>
              </div>

              <ProgramTrackControl
                programName={program.name}
                tracked={tracked}
                justTracked={justTracked}
                canTrack={canTrack}
                projectOptions={projectOptions}
                focusedProjectId={focusedProjectId}
                isPending={pendingKey === program.key}
                onTrack={(projectId) => handleTrack(program, projectId)}
              />
            </div>
          );
        })}
      </div>
    </article>
  );
}

/**
 * What a catalog card offers: track the program, or, once tracked, show the
 * projects it is tracked for and track it again for one that is not. The same
 * project is never offered twice.
 */
function ProgramTrackControl({
  programName,
  tracked,
  justTracked,
  canTrack,
  projectOptions,
  focusedProjectId,
  isPending,
  onTrack,
}: {
  programName: string;
  tracked: TrackedCatalogOpportunity[];
  justTracked: ReadonlyArray<{ projectId: string | null }>;
  canTrack: boolean;
  projectOptions: ProjectChoice[];
  focusedProjectId: string | null;
  isPending: boolean;
  onTrack: (projectId: string | null) => Promise<boolean>;
}) {
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<string | null>(null);

  const isTracked = tracked.length > 0 || justTracked.length > 0;
  const trackedProjects = new Map<string, string>();
  for (const { project } of tracked) if (project) trackedProjects.set(project.id, project.name);
  for (const { projectId } of justTracked) {
    const project = projectOptions.find((option) => option.id === projectId);
    if (project) trackedProjects.set(project.id, project.name);
  }
  const available = projectOptions.filter((project) => !trackedProjects.has(project.id));
  const unlinked = tracked.find((opportunity) => !opportunity.project) ?? null;
  const defaultChoice = available.some((project) => project.id === focusedProjectId) ? focusedProjectId! : "";
  const selected = choice !== null && (choice === "" || available.some((project) => project.id === choice)) ? choice : defaultChoice;

  // A first track with a project already in focus, or no project to choose, is one click.
  const oneClick = !isTracked && (Boolean(focusedProjectId) || projectOptions.length === 0);
  const offersTrack = canTrack && (!isTracked || (trackedProjects.size > 0 && available.length > 0));

  if (!canTrack && !isTracked) return null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isPending || (isTracked && !selected)) return;
    if (await onTrack(selected || null)) {
      setOpen(false);
      setChoice(null);
    }
  }

  return (
    <div className="min-w-0 max-w-full space-y-2 pt-0.5 text-sm sm:max-w-64">
      {isTracked ? (
        // Tracked in this visit gets a status line, so the click is
        // confirmed where it happened (rehearsal D19).
        <p
          role={justTracked.length > 0 ? "status" : undefined}
          className="flex items-center gap-1.5 font-semibold text-[color:var(--pine)]"
        >
          <Check className="h-4 w-4 shrink-0" />
          {justTracked.length > 0 ? "Added to opportunities" : "Tracked"}
        </p>
      ) : null}
      {trackedProjects.size > 0 ? (
        <p className="break-words text-muted-foreground">For {[...trackedProjects.values()].join(", ")}</p>
      ) : null}
      {canTrack && unlinked && projectOptions.length > 0 ? (
        <Link
          href={`/grants?tab=opportunities&focusOpportunityId=${unlinked.id}#${projectLinkAnchorId(unlinked.id)}`}
          className="inline-block font-semibold underline"
        >
          Link a project
        </Link>
      ) : null}
      {offersTrack ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={isPending}
          aria-expanded={oneClick ? undefined : open}
          aria-controls={!oneClick && open ? formId : undefined}
          onClick={() => {
            if (oneClick) void onTrack(focusedProjectId);
            else setOpen(!open);
          }}
        >
          {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
          {isTracked ? "Track for another project" : "Track as opportunity"}
        </Button>
      ) : null}
      {open && !oneClick && offersTrack ? (
        <form id={formId} className="space-y-2" onSubmit={(event) => void submit(event)}>
          <label htmlFor={`${formId}-project`} className="font-semibold text-foreground">
            Project
          </label>
          <select
            id={`${formId}-project`}
            aria-label={`Project for ${programName}`}
            className="module-select"
            value={selected}
            disabled={isPending}
            onChange={(event) => setChoice(event.target.value)}
          >
            <option value="">{isTracked ? "Choose a project" : "No project yet"}</option>
            {available.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
          <Button type="submit" size="sm" disabled={isPending || (isTracked && !selected)}>
            {isPending ? "Tracking…" : "Track"}
          </Button>
        </form>
      ) : null}
    </div>
  );
}
