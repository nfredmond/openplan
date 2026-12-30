"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import { Loader2, Save, Settings2 } from "lucide-react";
import { ProgramProjectPicker } from "@/components/programs/program-project-picker";
import { changedFields } from "@/lib/api/changed-fields";
import { changedLinks } from "@/lib/api/link-changes";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useRefreshedForm } from "@/components/ui/use-refreshed-form";
import { describeRequestFailure } from "@/lib/http/request-failure";
import {
  PROGRAM_FUNDING_CLASSIFICATION_OPTIONS,
  PROGRAM_STATUS_OPTIONS,
  PROGRAM_TYPE_OPTIONS,
} from "@/lib/programs/catalog";
import {
  dateTimeInputOf,
  typedInstant,
  UTC_TIME_ZONE,
  workspaceZoneLabel,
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
    funding_classification: string | null;
    sponsor_agency: string | null;
    owner_label: string | null;
    cadence_label: string | null;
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
  /** Dates are shown and entered on the workspace calendar. Null when it could not be read; the dates are then UTC. */
  calendar: WorkspaceCalendar | null;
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
    fundingClassification: program.funding_classification ?? "",
    sponsorAgency: program.sponsor_agency ?? "",
    ownerLabel: program.owner_label ?? "",
    cadenceLabel: program.cadence_label ?? "",
    fiscalYearStart: program.fiscal_year_start ? String(program.fiscal_year_start) : "",
    fiscalYearEnd: program.fiscal_year_end ? String(program.fiscal_year_end) : "",
    nominationDueAt: dateTimeInputOf(program.nomination_due_at, timeZone),
    adoptionTargetAt: dateTimeInputOf(program.adoption_target_at, timeZone),
  };
}
type Details = ReturnType<typeof detailsOf>;

const DATE_FIELDS: Partial<Record<keyof Details, string>> = {
  nominationDueAt: "the nomination deadline",
  adoptionTargetAt: "the adoption target",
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
  return dateLabel ? typedInstant(text, timeZone, dateLabel) : text;
}

/** The kinds of link this form edits. The picker saves projects on its own. */
type LinkKind = "plan" | "report" | "engagement_campaign";

type Links = Record<LinkKind, string[]>;

const DETAIL_KINDS = { fiscalYearStart: "number", fiscalYearEnd: "number" } as const;

function linksOf(selected: ProgramDetailControlsProps["selectedLinks"]): Links {
  return { plan: selected.plans, report: selected.reports, engagement_campaign: selected.engagementCampaigns };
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
  calendar: pageCalendar,
}: ProgramDetailControlsProps) {
  const router = useRouter();
  // The clock the dates were first shown on, which is the one a typed date is read on.
  const [calendar] = useState(pageCalendar);
  const timeZone = calendar?.timeZone ?? UTC_TIME_ZONE;
  const zoneLabel = workspaceZoneLabel(calendar);
  const [details, setDetails] = useState(() => detailsOf(program, timeZone));
  const [savedDetails, setSavedDetails] = useState(details);
  useRefreshedForm({
    stored: detailsOf(program, timeZone), form: details, opened: savedDetails, kinds: DETAIL_KINDS,
    apply: (form, opened) => { setDetails(form); setSavedDetails(opened); },
  });
  const [links, setLinks] = useState(() => linksOf(selectedLinks));
  const [savedLinks, setSavedLinks] = useState(links);
  useRefreshedForm({
    // Links that could not be read are not the same as no links.
    stored: linksUnreadable ? savedLinks : linksOf(selectedLinks), form: links, opened: savedLinks,
    apply: (form, opened) => { setLinks(form); setSavedLinks(opened); },
  });
  const [isSaving, setIsSaving] = useState(false);
  const [isRefreshing, startRefresh] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // Only what was changed here is sent. Anything another person saved since
  // this page loaded stays, and so does a date's stored time to the second.
  const changedDetails = changedFields(savedDetails, details, DETAIL_KINDS);
  const linkChanges = changedLinks(savedLinks, links);
  useLeaveWarning(Object.keys({ ...changedDetails, ...linkChanges }).length > 0);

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
      const changed = Object.keys(changedDetails) as Array<keyof Details>;
      if (changed.length === 0 && Object.keys(linkChanges).length === 0) {
        setMessage("No changes to save.");
        return;
      }

      const valuesOf = (from: Details) =>
        Object.fromEntries(changed.map((field) => [field, storedValue(field, from[field], timeZone)]));
      const response = await fetch(`/api/programs/${program.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        // Each detail goes with what it showed before, so an older page cannot undo a colleague's edit.
        body: JSON.stringify({
          ...valuesOf(details),
          ...(changed.length ? { replaces: valuesOf(savedDetails) } : {}),
          ...linkChanges,
        }),
      });

      const payload = (await response.json().catch(() => ({}))) as { error?: string; details?: string };
      if (!response.ok) {
        throw new Error(payload.details || payload.error || "The program was not saved. Try again.");
      }

      setSavedDetails((current) => ({ ...current, ...changedDetails }));
      setSavedLinks(links);
      setMessage("Saved.");
      startRefresh(() => router.refresh());
    } catch (submitError) {
      setError(describeRequestFailure(submitError, "save the program"));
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

        <form className="mt-5" onSubmit={handleSubmit}><fieldset disabled={isSaving} className="min-w-0 space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="program-control-title" className="text-compact font-semibold">
              Title
            </label>
            <Input id="program-control-title" value={details.title} onChange={(event) => setDetail("title", event.target.value)} maxLength={160} required />
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="program-control-cycle" className="text-compact font-semibold">
                Cycle label
              </label>
              <Input id="program-control-cycle" value={details.cycleName} onChange={(event) => setDetail("cycleName", event.target.value)} maxLength={160} required />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="program-control-sponsor" className="text-compact font-semibold">
                Sponsor agency
              </label>
              <Input
                id="program-control-sponsor"
                value={details.sponsorAgency}
                onChange={(event) => setDetail("sponsorAgency", event.target.value)}
                maxLength={160}
                placeholder="Agency or MPO lead"
              />
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="program-control-lead" className="text-compact font-semibold">
                Program lead
              </label>
              <Input
                id="program-control-lead"
                value={details.ownerLabel}
                onChange={(event) => setDetail("ownerLabel", event.target.value)}
                maxLength={160}
                placeholder="Regional funding lead"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="program-control-frequency" className="text-compact font-semibold">
                Program frequency
              </label>
              <Input
                id="program-control-frequency"
                value={details.cadenceLabel}
                onChange={(event) => setDetail("cadenceLabel", event.target.value)}
                maxLength={160}
                placeholder="Biennial statewide cycle"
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

          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="program-control-funding" className="text-compact font-semibold">
                Funding type
              </label>
              <select
                id="program-control-funding"
                className="flex h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
                value={details.fundingClassification}
                onChange={(event) => setDetail("fundingClassification", event.target.value)}
              >
                {savedDetails.fundingClassification ? null : <option value="">Not set</option>}
                {PROGRAM_FUNDING_CLASSIFICATION_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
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
              placeholder="What this program is for and what it still needs"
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
        </fieldset></form>
      </article>
    </div>
  );
}
