"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Save, Settings2 } from "lucide-react";
import { ProgramProjectPicker } from "@/components/programs/program-project-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { PROGRAM_STATUS_OPTIONS, PROGRAM_TYPE_OPTIONS } from "@/lib/programs/catalog";
import {
  dateTimeInputOf,
  instantFromWallClock,
  timeZoneInputLabel,
  type WorkspaceCalendar,
} from "@/lib/time/workspace-calendar";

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
  /** The workspace's calendar. Dates here are shown and entered on its clock. */
  calendar: WorkspaceCalendar;
};

/** The details as the inputs hold them: text, with dates on the workspace's clock. */
function detailsOf(program: ProgramDetailControlsProps["program"], timeZone: string) {
  return {
    title: program.title,
    summary: program.summary ?? "",
    status: program.status,
    programType: program.program_type,
    cycleName: program.cycle_name,
    projectId: program.project_id ?? "",
    sponsorAgency: program.sponsor_agency ?? "",
    fiscalYearStart: program.fiscal_year_start ? String(program.fiscal_year_start) : "",
    fiscalYearEnd: program.fiscal_year_end ? String(program.fiscal_year_end) : "",
    nominationDueAt: dateTimeInputOf(program.nomination_due_at, timeZone),
    adoptionTargetAt: dateTimeInputOf(program.adoption_target_at, timeZone),
  };
}
type Details = ReturnType<typeof detailsOf>;

const DATE_FIELDS: Partial<Record<keyof Details, string>> = {
  nominationDueAt: "Nomination due",
  adoptionTargetAt: "Adoption target",
};

/**
 * What the program stores for one input. An empty input clears the field. A
 * date that cannot be read, or a time the clocks skip, throws instead.
 */
function storedValue(field: keyof Details, value: string, timeZone: string): string | number | null {
  const text = value.trim();
  if (!text) return null;
  if (field === "fiscalYearStart" || field === "fiscalYearEnd") return Number(text);
  const dateLabel = DATE_FIELDS[field];
  if (dateLabel) {
    const instant = instantFromWallClock(text, timeZone);
    if (!instant || dateTimeInputOf(instant, timeZone) !== text) {
      throw new Error(`${dateLabel} is not a valid date and time in ${timeZone}. Choose another.`);
    }
    return instant;
  }
  return text;
}

/** The kinds of link this form edits. The picker saves projects on its own. */
const LINK_KINDS = ["plan", "report", "engagement_campaign"] as const;
type LinkKind = (typeof LINK_KINDS)[number];

type Links = Record<LinkKind, string[]>;

/** The links in `left` that are not in `right`. */
const linksOnlyIn = (left: Links, right: Links) =>
  LINK_KINDS.flatMap((kind) =>
    left[kind].filter((id) => !right[kind].includes(id)).map((linkedId) => ({ linkType: kind, linkedId }))
  );

export function ProgramDetailControls({
  program,
  projects,
  projectsUnreadable,
  plans,
  reports,
  engagementCampaigns,
  selectedLinks,
  linksUnreadable,
  calendar,
}: ProgramDetailControlsProps) {
  const router = useRouter();
  const { timeZone } = calendar;
  const zoneLabel = timeZoneInputLabel(calendar);
  const [details, setDetails] = useState(() => detailsOf(program, timeZone));
  const [savedDetails, setSavedDetails] = useState(details);
  const [links, setLinks] = useState<Links>({
    plan: selectedLinks.plans,
    report: selectedLinks.reports,
    engagement_campaign: selectedLinks.engagementCampaigns,
  });
  const [savedLinks, setSavedLinks] = useState(links);
  const [isSaving, setIsSaving] = useState(false);
  const [isRefreshing, startRefresh] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  function setDetail(field: keyof Details, value: string) {
    setMessage(null);
    setDetails((current) => ({ ...current, [field]: value }));
  }

  function chooseLinks(kind: LinkKind, event: React.ChangeEvent<HTMLSelectElement>) {
    setMessage(null);
    const options = Array.from(event.target.options);
    const listed = new Set(options.map((option) => option.value));
    const selected = options.filter((option) => option.selected).map((option) => option.value);
    // A link whose record is not in the list was not unselected, so it stays.
    setLinks((current) => ({ ...current, [kind]: [...current[kind].filter((id) => !listed.has(id)), ...selected] }));
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    setIsSaving(true);

    try {
      // Only what was changed here is sent. Anything another person saved since
      // this page loaded stays, and so does a date's stored time to the second.
      const changes: Record<string, unknown> = {};
      for (const field of Object.keys(details) as Array<keyof Details>) {
        if (details[field] !== savedDetails[field]) changes[field] = storedValue(field, details[field], timeZone);
      }
      const addLinks = linksOnlyIn(links, savedLinks);
      const removeLinks = linksOnlyIn(savedLinks, links);
      if (addLinks.length > 0) changes.addLinks = addLinks;
      if (removeLinks.length > 0) changes.removeLinks = removeLinks;
      if (Object.keys(changes).length === 0) {
        setMessage("No changes to save.");
        return;
      }

      const response = await fetch(`/api/programs/${program.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(changes),
      });

      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(payload.error || "Failed to update program");
      }

      setSavedDetails(details);
      setSavedLinks(links);
      setMessage("Saved.");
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
            <Input id="program-control-title" value={details.title} onChange={(event) => setDetail("title", event.target.value)} required />
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="program-control-cycle" className="text-compact font-semibold">
                Cycle label
              </label>
              <Input id="program-control-cycle" value={details.cycleName} onChange={(event) => setDetail("cycleName", event.target.value)} required />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="program-control-sponsor" className="text-compact font-semibold">
                Sponsor agency
              </label>
              <Input
                id="program-control-sponsor"
                value={details.sponsorAgency}
                onChange={(event) => setDetail("sponsorAgency", event.target.value)}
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
                value={details.status}
                onChange={(event) => setDetail("status", event.target.value)}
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
                value={details.programType}
                onChange={(event) => setDetail("programType", event.target.value)}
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
              value={details.projectId}
              onChange={(event) => setDetail("projectId", event.target.value)}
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
                value={details.fiscalYearStart}
                onChange={(event) => setDetail("fiscalYearStart", event.target.value)}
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
                value={details.fiscalYearEnd}
                onChange={(event) => setDetail("fiscalYearEnd", event.target.value)}
              />
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="program-control-nomination" className="text-compact font-semibold">
                Nomination due ({zoneLabel})
              </label>
              <Input
                id="program-control-nomination"
                type="datetime-local"
                value={details.nominationDueAt}
                onChange={(event) => setDetail("nominationDueAt", event.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="program-control-adoption" className="text-compact font-semibold">
                Adoption target ({zoneLabel})
              </label>
              <Input
                id="program-control-adoption"
                type="datetime-local"
                value={details.adoptionTargetAt}
                onChange={(event) => setDetail("adoptionTargetAt", event.target.value)}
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
              value={details.summary}
              onChange={(event) => setDetail("summary", event.target.value)}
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

          <p role="status" className="text-sm text-foreground empty:hidden">
            {message}
          </p>

          <Button type="submit" disabled={isSaving}>
            {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            Save program record
          </Button>
        </form>
      </article>
    </div>
  );
}
