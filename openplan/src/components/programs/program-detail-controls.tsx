"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Save, Settings2 } from "lucide-react";
import { ProgramProjectPicker } from "@/components/programs/program-project-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { PROGRAM_STATUS_OPTIONS, PROGRAM_TYPE_OPTIONS } from "@/lib/programs/catalog";

type ProjectOption = {
  id: string;
  name: string;
};

type RecordOption = {
  id: string;
  title: string;
};

type ProgramDetailControlsProps = {
  program: {
    id: string;
    title: string;
    summary: string | null;
    status: string;
    program_type: string;
    cycle_name: string;
    project_id: string | null;
    sponsor_agency: string | null;
    fiscal_year_start: number | null;
    fiscal_year_end: number | null;
    nomination_due_at: string | null;
    adoption_target_at: string | null;
  };
  projects: ProjectOption[];
  projectsUnreadable: boolean;
  plans: RecordOption[];
  reports: RecordOption[];
  engagementCampaigns: RecordOption[];
  selectedLinks: {
    plans: string[];
    reports: string[];
    engagementCampaigns: string[];
    relatedProjects: string[];
  };
  /** The program's links could not be read, so `selectedLinks` is empty rather than true. */
  linksUnreadable: boolean;
};

function toLocalDateTimeValue(value: string | null | undefined): string {
  if (!value) return "";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "";

  const year = parsed.getFullYear();
  const month = String(parsed.getMonth() + 1).padStart(2, "0");
  const day = String(parsed.getDate()).padStart(2, "0");
  const hour = String(parsed.getHours()).padStart(2, "0");
  const minute = String(parsed.getMinutes()).padStart(2, "0");
  return `${year}-${month}-${day}T${hour}:${minute}`;
}

function fromLocalDateTimeValue(value: string): string | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

/** The kinds of link this form edits. The picker saves projects on its own. */
const LINK_KINDS = ["plan", "report", "engagement_campaign"] as const;
type LinkKind = (typeof LINK_KINDS)[number];

const sameIds = (left: string[], right: string[]) =>
  left.length === right.length && left.every((id) => right.includes(id));

function readSelectedIds(event: React.ChangeEvent<HTMLSelectElement>) {
  return Array.from(event.target.selectedOptions).map((option) => option.value);
}

export function ProgramDetailControls({
  program,
  projects,
  projectsUnreadable,
  plans,
  reports,
  engagementCampaigns,
  selectedLinks,
  linksUnreadable,
}: ProgramDetailControlsProps) {
  const router = useRouter();
  const [title, setTitle] = useState(program.title);
  const [summary, setSummary] = useState(program.summary ?? "");
  const [status, setStatus] = useState(program.status);
  const [programType, setProgramType] = useState(program.program_type);
  const [cycleName, setCycleName] = useState(program.cycle_name);
  const [projectId, setProjectId] = useState(program.project_id ?? "");
  const [sponsorAgency, setSponsorAgency] = useState(program.sponsor_agency ?? "");
  const [fiscalYearStart, setFiscalYearStart] = useState(
    program.fiscal_year_start ? String(program.fiscal_year_start) : ""
  );
  const [fiscalYearEnd, setFiscalYearEnd] = useState(program.fiscal_year_end ? String(program.fiscal_year_end) : "");
  const [nominationDueAt, setNominationDueAt] = useState(toLocalDateTimeValue(program.nomination_due_at));
  const [adoptionTargetAt, setAdoptionTargetAt] = useState(toLocalDateTimeValue(program.adoption_target_at));
  const [links, setLinks] = useState<Record<LinkKind, string[]>>({
    plan: selectedLinks.plans,
    report: selectedLinks.reports,
    engagement_campaign: selectedLinks.engagementCampaigns,
  });
  const [savedLinks, setSavedLinks] = useState(links);
  const [isSaving, setIsSaving] = useState(false);
  const [isRefreshing, startRefresh] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function chooseLinks(kind: LinkKind, event: React.ChangeEvent<HTMLSelectElement>) {
    const ids = readSelectedIds(event);
    setLinks((current) => ({ ...current, [kind]: ids }));
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Only the kinds changed here are sent, so links another person saved since
    // this page loaded stay in the program.
    const changedKinds = LINK_KINDS.filter((kind) => !sameIds(links[kind], savedLinks[kind]));
    setError(null);
    setIsSaving(true);

    try {
      const response = await fetch(`/api/programs/${program.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title,
          summary: summary.trim() ? summary.trim() : null,
          status,
          programType,
          cycleName,
          projectId: projectId || null,
          sponsorAgency: sponsorAgency.trim() ? sponsorAgency.trim() : null,
          fiscalYearStart: fiscalYearStart ? Number(fiscalYearStart) : null,
          fiscalYearEnd: fiscalYearEnd ? Number(fiscalYearEnd) : null,
          nominationDueAt: fromLocalDateTimeValue(nominationDueAt),
          adoptionTargetAt: fromLocalDateTimeValue(adoptionTargetAt),
          ...(changedKinds.length > 0
            ? {
                replaceLinkTypes: changedKinds,
                links: changedKinds.flatMap((kind) => links[kind].map((linkedId) => ({ linkType: kind, linkedId }))),
              }
            : {}),
        }),
      });

      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(payload.error || "Failed to update program");
      }

      setSavedLinks(links);
      startRefresh(() => router.refresh());
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Failed to update program");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <ProgramProjectPicker
        programId={program.id}
        primaryProjectId={program.project_id}
        projects={projects}
        linkedProjectIds={selectedLinks.relatedProjects}
        unreadable={projectsUnreadable || linksUnreadable}
        busy={isSaving || isRefreshing}
        onSaved={() => startRefresh(() => router.refresh())}
      />

      <article className="module-section-surface">
        <div className="module-section-header">
          <div className="module-section-heading">
            <h2 className="module-section-title">Program details and links</h2>
            <p className="module-section-description">
              Update cycle details and linked records for program readiness.
            </p>
          </div>
          <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-sky-500/12 text-sky-700 dark:text-sky-300">
            <Settings2 className="h-5 w-5" />
          </span>
        </div>

        <form className="mt-5 space-y-4" onSubmit={handleSubmit}>
          <div className="space-y-1.5">
            <label htmlFor="program-control-title" className="text-compact font-semibold">
              Title
            </label>
            <Input id="program-control-title" value={title} onChange={(event) => setTitle(event.target.value)} required />
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="program-control-cycle" className="text-compact font-semibold">
                Cycle label
              </label>
              <Input id="program-control-cycle" value={cycleName} onChange={(event) => setCycleName(event.target.value)} required />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="program-control-sponsor" className="text-compact font-semibold">
                Sponsor agency
              </label>
              <Input
                id="program-control-sponsor"
                value={sponsorAgency}
                onChange={(event) => setSponsorAgency(event.target.value)}
                placeholder="Agency or MPO lead"
              />
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="program-control-status" className="text-compact font-semibold">
                Status
              </label>
              <select
                id="program-control-status"
                className="flex h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
                value={status}
                onChange={(event) => setStatus(event.target.value)}
              >
                {PROGRAM_STATUS_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="program-control-type" className="text-compact font-semibold">
                Program type
              </label>
              <select
                id="program-control-type"
                className="flex h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
                value={programType}
                onChange={(event) => setProgramType(event.target.value)}
              >
                {PROGRAM_TYPE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="program-control-project" className="text-compact font-semibold">
              Primary project
            </label>
            <select
              id="program-control-project"
              className="flex h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
              value={projectId}
              onChange={(event) => setProjectId(event.target.value)}
            >
              <option value="">No primary project</option>
              {projects.map((projectOption) => (
                <option key={projectOption.id} value={projectOption.id}>
                  {projectOption.name}
                </option>
              ))}
            </select>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="program-control-fy-start" className="text-compact font-semibold">
                Fiscal year start
              </label>
              <Input
                id="program-control-fy-start"
                type="number"
                min={2000}
                max={2300}
                value={fiscalYearStart}
                onChange={(event) => setFiscalYearStart(event.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="program-control-fy-end" className="text-compact font-semibold">
                Fiscal year end
              </label>
              <Input
                id="program-control-fy-end"
                type="number"
                min={2000}
                max={2300}
                value={fiscalYearEnd}
                onChange={(event) => setFiscalYearEnd(event.target.value)}
              />
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="program-control-nomination" className="text-compact font-semibold">
                Nomination due
              </label>
              <Input
                id="program-control-nomination"
                type="datetime-local"
                value={nominationDueAt}
                onChange={(event) => setNominationDueAt(event.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="program-control-adoption" className="text-compact font-semibold">
                Adoption target
              </label>
              <Input
                id="program-control-adoption"
                type="datetime-local"
                value={adoptionTargetAt}
                onChange={(event) => setAdoptionTargetAt(event.target.value)}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="program-control-summary" className="text-compact font-semibold">
              Summary
            </label>
            <Textarea
              id="program-control-summary"
              rows={4}
              value={summary}
              onChange={(event) => setSummary(event.target.value)}
              placeholder="Capture the package intent, cycle posture, and missing evidence plainly."
            />
          </div>

          {linksUnreadable ? (
            <p className="text-sm text-muted-foreground">
              The linked items could not be read. Saving leaves them as they are.
            </p>
          ) : (
            <>
              <div className="grid gap-4 lg:grid-cols-2">
                <div className="space-y-1.5">
                  <label htmlFor="program-control-plans" className="text-compact font-semibold">
                    Linked plans
                  </label>
                  <select
                    id="program-control-plans"
                    multiple
                    value={links.plan}
                    onChange={(event) => chooseLinks("plan", event)}
                    className="min-h-32 w-full rounded-xl border border-input bg-background px-3.5 py-3 text-sm shadow-xs outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
                  >
                    {plans.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.title}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="program-control-reports" className="text-compact font-semibold">
                    Linked reports
                  </label>
                  <select
                    id="program-control-reports"
                    multiple
                    value={links.report}
                    onChange={(event) => chooseLinks("report", event)}
                    className="min-h-32 w-full rounded-xl border border-input bg-background px-3.5 py-3 text-sm shadow-xs outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
                  >
                    {reports.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                <div className="space-y-1.5">
                  <label htmlFor="program-control-campaigns" className="text-compact font-semibold">
                    Linked engagement campaigns
                  </label>
                  <select
                    id="program-control-campaigns"
                    multiple
                    value={links.engagement_campaign}
                    onChange={(event) => chooseLinks("engagement_campaign", event)}
                    className="min-h-32 w-full rounded-xl border border-input bg-background px-3.5 py-3 text-sm shadow-xs outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
                  >
                    {engagementCampaigns.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <p className="text-xs text-muted-foreground">
                Hold Command or Ctrl to select more than one.
              </p>
            </>
          )}

          {error ? (
            <p role="alert" className="rounded-[0.5rem] border border-red-300/80 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
              {error}
            </p>
          ) : null}

          <Button type="submit" disabled={isSaving}>
            {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            Save program record
          </Button>
        </form>
      </article>
    </div>
  );
}
