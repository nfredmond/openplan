"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { GuidedFlow, GuidedFlowRow, useGuidedFlow } from "@/components/ui/guided-flow";
import { Input } from "@/components/ui/input";
import { RTP_PORTFOLIO_ROLE_OPTIONS, titleizeRtpValue, type RtpPortfolioRole } from "@/lib/rtp/catalog";

export type RtpAddProjectsOption = { id: string; name: string; status: string | null };
export type RtpAddProjectsBand = { id: string; label: string; startYear: number; endYear: number };

type Failure = { id: string; name: string; reason: string };
type AddProjectsValues = { role: RtpPortfolioRole; bandId: string };

/** How many link requests run at once. */
const CONCURRENCY = 3;

const SELECT_CLASS =
  "flex h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35";

function projectCount(count: number) {
  return `${count} project${count === 1 ? "" : "s"}`;
}

/** What one press did, besides the projects that failed. */
type Outcome = { added: number; already: number };

/**
 * A project someone added first is in the plan, on the list and period that
 * person chose. Counting it as added would say this press set them.
 */
function OutcomeLines({ outcome }: { outcome: Outcome }) {
  return (
    <>
      {outcome.added > 0 ? (
        <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">
          Added {projectCount(outcome.added)}.
        </p>
      ) : null}
      {outcome.already > 0 ? (
        <p role="status" className="text-sm text-muted-foreground">
          {outcome.already === 1
            ? "1 was already in this plan. Its list and period did not change."
            : `${outcome.already} were already in this plan. Their lists and periods did not change.`}
        </p>
      ) : null}
    </>
  );
}

/**
 * Add several projects to this plan in one go, all on one list and one period.
 *
 * Each project is one request to the route a project's own page uses, so the
 * role check, the same-workspace check and the period check are that route's.
 * A project that could not be added is named and stays ticked, so a second
 * press sends only those. No cost is entered here: each project shows "No cost
 * recorded" until someone records one.
 */
export function RtpAddProjects({
  rtpCycleId,
  projects,
  workspaceProjectCount,
  bands,
  bandsLoadFailed = false,
  loadFailed,
  adopted = false,
}: {
  rtpCycleId: string;
  /** Projects in this plan's workspace that the plan does not list yet. */
  projects: readonly RtpAddProjectsOption[];
  /** Every project in the workspace. Zero is "none exist", not "all are in the plan". */
  workspaceProjectCount: number;
  bands: readonly RtpAddProjectsBand[];
  /** True when the plan's periods could not be read. Not the same as a plan with none. */
  bandsLoadFailed?: boolean;
  /** True when the project list could not be read. Not the same as nothing left to add. */
  loadFailed: boolean;
  adopted?: boolean;
}) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [, startRefresh] = useTransition();
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [failures, setFailures] = useState<Failure[]>([]);

  const needle = search.trim().toLowerCase();
  const shown = useMemo(
    () => (needle ? projects.filter((project) => project.name.toLowerCase().includes(needle)) : projects),
    [projects, needle]
  );
  // Only projects still on offer count: one added a moment ago has left the list.
  const chosen = projects.filter((project) => selected.has(project.id));
  const allShownChosen = shown.length > 0 && shown.every((project) => selected.has(project.id));
  const busy = progress !== null;

  function toggle(id: string, checked: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function toggleShown() {
    setSelected((current) => {
      const next = new Set(current);
      for (const project of shown) {
        if (allShownChosen) next.delete(project.id);
        else next.add(project.id);
      }
      return next;
    });
  }

  async function addOne(
    project: RtpAddProjectsOption,
    values: AddProjectsValues
  ): Promise<"added" | "already" | Failure> {
    try {
      const response = await fetch(`/api/projects/${project.id}/rtp-links`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          rtpCycleId,
          portfolioRole: values.role,
          horizonBandId: values.bandId || undefined,
        }),
      });
      if (response.ok) return "added";
      // 409: someone added it first. It is in the plan, so nothing to try again.
      if (response.status === 409) return "already";
      const payload = (await response.json().catch(() => null)) as { error?: string } | null;
      return { id: project.id, name: project.name, reason: payload?.error || "It could not be added." };
    } catch {
      return { id: project.id, name: project.name, reason: "The request did not reach the server." };
    }
  }

  const flow = useGuidedFlow<AddProjectsValues>({
    id: "rtp-add-projects",
    title: "Add projects",
    submitLabel: chosen.length > 0 ? `Add ${projectCount(chosen.length)}` : "Add selected projects",
    initialValues: { role: "candidate", bandId: "" },
    // Ticks are work too, and they are not among the flow's own values.
    alwaysConfirmClose: chosen.length > 0,
    steps: [
      {
        id: "projects",
        title: "Add projects to this plan",
        hint: adopted ? "This plan is adopted. Adding projects changes its lists." : undefined,
        fields: [
          { name: "role", label: "List", required: true },
          { name: "bandId", label: "Period" },
        ],
        check: () => (chosen.length === 0 ? { message: "Select at least one project." } : null),
        render: (flowState) => (
          <>
            <div className="space-y-1.5">
              <label htmlFor={"rtp-add-projects-search"} className="text-compact font-semibold">
                Search projects
              </label>
              <Input
                id={"rtp-add-projects-search"}
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                disabled={busy}
              />
            </div>

            <fieldset className="space-y-2" disabled={busy}>
              <legend className="text-compact font-semibold">Projects not in this plan</legend>
              {shown.length === 0 ? (
                <p className="text-sm text-muted-foreground">No project name matches the search.</p>
              ) : (
                <>
                  <button type="button" className="module-inline-action w-fit" onClick={toggleShown}>
                    {allShownChosen ? "Clear these" : `Select all ${shown.length} shown`}
                  </button>
                  <ul className="max-h-72 divide-y divide-border/40 overflow-y-auto rounded-[0.5rem] border border-border/60 bg-background">
                    {shown.map((project) => (
                      <li key={project.id}>
                        <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 text-sm">
                          <input
                            type="checkbox"
                            className="h-4 w-4 shrink-0"
                            checked={selected.has(project.id)}
                            onChange={(event) => toggle(project.id, event.target.checked)}
                          />
                          <span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">{project.name}</span>
                          {project.status ? (
                            <span className="shrink-0 text-xs text-muted-foreground">
                              {titleizeRtpValue(project.status)}
                            </span>
                          ) : null}
                        </label>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </fieldset>

            <div className="grid gap-4 sm:grid-cols-2">
              <GuidedFlowRow flow={flowState} name="role" label="List">
                <select {...flowState.text("role")} className={SELECT_CLASS} disabled={busy}>
                  {RTP_PORTFOLIO_ROLE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </GuidedFlowRow>
              <GuidedFlowRow flow={flowState} name="bandId" label="Period">
                {/* With no periods to pick, the one choice is shown and held, and says which case this is. */}
                <select {...flowState.text("bandId")} className={SELECT_CLASS} disabled={busy || bands.length === 0}>
                  <option value="">
                    {bandsLoadFailed && bands.length === 0 ? "Periods could not be loaded" : "No period yet"}
                  </option>
                  {bands.map((band) => (
                    <option key={band.id} value={band.id}>
                      {band.label} ({band.startYear}–{band.endYear})
                    </option>
                  ))}
                </select>
              </GuidedFlowRow>
            </div>

            {progress ? (
              <p role="status" className="text-sm text-muted-foreground">
                Adding {Math.min(progress.done + 1, progress.total)} of {progress.total}
              </p>
            ) : null}
            {!progress && outcome && failures.length > 0 ? <OutcomeLines outcome={outcome} /> : null}
            {!progress && failures.length > 0 ? (
              <ul className="list-disc pl-5 text-sm text-muted-foreground">
                {failures.map((failure) => (
                  <li key={failure.id}>
                    {failure.name}: {failure.reason}
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        ),
      },
    ],
    onSubmit: async (values) => {
      const queue = [...chosen];
      const failed: Failure[] = [];
      let already = 0;
      let done = 0;
      let next = 0;
      setOutcome(null);
      setFailures([]);
      setProgress({ done: 0, total: queue.length });

      async function worker() {
        while (next < queue.length) {
          const project = queue[next];
          next += 1;
          const result = await addOne(project, values);
          if (result === "already") already += 1;
          else if (result !== "added") failed.push(result);
          done += 1;
          setProgress({ done, total: queue.length });
        }
      }
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));

      // In the order they are listed, whichever request finished first.
      setFailures(queue.flatMap((project) => failed.filter((failure) => failure.id === project.id)));
      setOutcome({ added: queue.length - failed.length - already, already });
      // Only the ones that failed stay selected, so a second press sends only those.
      setSelected(new Set(failed.map((failure) => failure.id)));
      setProgress(null);
      // Once, at the end, and also after a failure so the lists show what was added.
      startRefresh(() => router.refresh());

      // A message keeps the sheet open with the failed projects still selected.
      return failed.length > 0
        ? `${projectCount(failed.length)} could not be added. ${failed.length === 1 ? "It is" : "They are"} still selected, so you can try again.`
        : undefined;
    },
  });

  if (loadFailed) {
    return (
      <p role="alert" className="text-sm text-destructive">
        The list of projects to add could not be loaded. Reload the page to try again.
      </p>
    );
  }

  const justAdded = !flow.isOpen && outcome !== null && outcome.added + outcome.already > 0;

  // A fresh sheet each time: the list and period start over, so the ticks, the
  // search and the last press's results do too.
  function openFresh() {
    setSearch("");
    setSelected(new Set());
    setFailures([]);
    setOutcome(null);
    flow.open();
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      {projects.length > 0 ? (
        <Button type="button" variant="outline" onClick={openFresh}>
          <Plus className="h-4 w-4" />
          Add projects
        </Button>
      ) : justAdded ? null : workspaceProjectCount === 0 ? (
        <p className="text-sm text-muted-foreground">
          This workspace has no projects yet.{" "}
          <Link href="/projects" className="module-inline-action">
            Open Projects
          </Link>
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">Every project is already in this plan.</p>
      )}
      {justAdded ? <OutcomeLines outcome={outcome} /> : null}
      <GuidedFlow flow={flow} />
    </div>
  );
}
