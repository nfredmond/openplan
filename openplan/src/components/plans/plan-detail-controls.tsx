"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Save, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import { useRefreshedForm } from "@/components/ui/use-refreshed-form";
import { changedFields } from "@/lib/api/changed-fields";
import { changedLinks, LINK_OWNERS } from "@/lib/api/link-changes";
import { describeRequestFailure } from "@/lib/http/request-failure";
import {
  formatPlanLinkTypeLabel,
  PLAN_LINK_TYPE_OPTIONS,
  PLAN_STATUS_OPTIONS,
  PLAN_TYPE_OPTIONS,
  type PlanLinkType,
} from "@/lib/plans/catalog";

type ProjectOption = {
  id: string;
  name: string;
};

type PlanDetailControlsProps = {
  plan: {
    id: string;
    title: string;
    summary: string | null;
    status: string;
    plan_type: string;
    project_id: string | null;
    geography_label: string | null;
    horizon_year: number | null;
  };
  projects: ProjectOption[];
};

/**
 * The shape `GET /api/plans/[planId]?view=links` answers with.
 *
 * Declared here rather than imported from the route so a client component does
 * not depend on a route module. The two are held together by
 * `src/test/plan-links-editor-reaches-a-planner.test.tsx`, which drives the REAL
 * route handler into this REAL component — a shape change fails there rather
 * than silently rendering an empty picker.
 */
type PlanLinkOptionRecord = { id: string; label: string };
type PlanLinkOptionSet = { records: PlanLinkOptionRecord[]; unreadable: boolean; truncated: boolean };
type PlanLinkOptionsByType = Record<string, PlanLinkOptionSet | undefined>;
type StoredPlanLink = { link_type: string; linked_id: string };

type LinkEditorState =
  | { status: "loading" }
  /** The read FAILED. Never rendered as "this plan has no links". */
  | { status: "failed" }
  | { status: "ready"; options: PlanLinkOptionsByType; storedLinks: StoredPlanLink[] };

/**
 * Editor headings, keyed by the catalog's own link types. The list is iterated
 * from `PLAN_LINK_TYPE_OPTIONS`, so a link type added to the catalog still gets
 * a picker here — with the catalog's own label — instead of quietly becoming
 * uneditable.
 */
const LINK_FIELD_LABELS: Record<string, string> = {
  scenario_set: "Linked scenario sets",
  engagement_campaign: "Linked engagement campaigns",
  report: "Linked reports",
  project_record: "Related project records",
};

const LINK_SELECT_CLASS =
  "min-h-32 w-full rounded-xl border border-input bg-background px-3.5 py-3 text-sm shadow-xs outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35";

function readSelectedIds(event: React.ChangeEvent<HTMLSelectElement>) {
  return Array.from(event.target.selectedOptions).map((option) => option.value);
}

/** The details as the inputs hold them, keyed as the route names them. */
function detailsOf(plan: PlanDetailControlsProps["plan"]) {
  return {
    title: plan.title,
    summary: plan.summary ?? "",
    status: plan.status,
    planType: plan.plan_type,
    projectId: plan.project_id ?? "",
    geographyLabel: plan.geography_label ?? "",
    horizonYear: plan.horizon_year ? String(plan.horizon_year) : "",
  };
}
type Details = ReturnType<typeof detailsOf>;
const DETAIL_KINDS = { horizonYear: "number" } as const;

/** What the plan stores for one input. An empty input clears the field. */
function storedValue(field: keyof Details, value: string): string | number | null {
  const text = value.trim();
  if (!text) return null;
  return field === "horizonYear" ? Number(text) : text;
}

const LINK_TYPES = PLAN_LINK_TYPE_OPTIONS.map((option) => option.value as PlanLinkType);

/** The most linked records one plan can hold, which the route enforces too. */
const PLAN_LINKS_MAX = LINK_OWNERS.plan.max;

function linkFieldLabel(linkType: string): string {
  return LINK_FIELD_LABELS[linkType] ?? `${formatPlanLinkTypeLabel(linkType)} links`;
}

export function PlanDetailControls({ plan, projects }: PlanDetailControlsProps) {
  const router = useRouter();
  const [details, setDetails] = useState(() => detailsOf(plan));
  const [savedDetails, setSavedDetails] = useState(details);
  useRefreshedForm({
    stored: detailsOf(plan), form: details, opened: savedDetails, kinds: DETAIL_KINDS,
    apply: (form, opened) => { setDetails(form); setSavedDetails(opened); },
  });
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [linkEditor, setLinkEditor] = useState<LinkEditorState>({ status: "loading" });
  const [selectedLinkIds, setSelectedLinkIds] = useState<Record<string, string[]>>({});

  function setDetail(field: keyof Details, value: string) {
    setMessage(null);
    setDetails((current) => ({ ...current, [field]: value }));
  }

  useEffect(() => {
    const controller = new AbortController();

    async function loadLinkEditor() {
      try {
        const response = await fetch(`/api/plans/${plan.id}?view=links`, { signal: controller.signal });
        if (!response.ok) throw new Error("link editor load failed");

        const payload = (await response.json()) as {
          planLinks?: StoredPlanLink[];
          linkOptions?: PlanLinkOptionsByType;
        };

        if (!payload.linkOptions || !Array.isArray(payload.planLinks)) {
          throw new Error("link editor payload incomplete");
        }

        const storedLinks = payload.planLinks;
        const options = payload.linkOptions;

        // Pre-select only links whose target is actually in the list this
        // picker can show. Everything else is handled explicitly below —
        // never dropped by accident.
        const selections: Record<string, string[]> = {};
        for (const linkType of LINK_TYPES) {
          const offered = new Set((options[linkType]?.records ?? []).map((record) => record.id));
          selections[linkType] = storedLinks
            .filter((link) => link.link_type === linkType && offered.has(link.linked_id))
            .map((link) => link.linked_id);
        }

        if (controller.signal.aborted) return;
        setSelectedLinkIds(selections);
        setLinkEditor({ status: "ready", options, storedLinks });
      } catch (loadError) {
        if (controller.signal.aborted || (loadError as Error)?.name === "AbortError") return;
        setLinkEditor({ status: "failed" });
      }
    }

    void loadLinkEditor();

    return () => controller.abort();
  }, [plan.id]);

  /**
   * The stored links this form speaks for, by type: every link in a list that
   * was read whole. One of these the planner leaves unselected is removed on
   * save, which includes a link to a record that is gone (`gone`, announced
   * below the pickers). A link in a list that failed to read or was cut short
   * is not here, so saving leaves it as stored.
   */
  const savedLinks = useMemo(() => {
    const byType: Record<string, string[]> = {};
    /** The ones the pickers can show, which is what they open with. */
    const shown: Record<string, string[]> = {};
    let gone = 0;
    if (linkEditor.status !== "ready") return { byType, shown, gone };

    for (const linkType of LINK_TYPES) {
      const optionSet = linkEditor.options[linkType];
      const offered = new Set((optionSet?.records ?? []).map((record) => record.id));
      const readWhole = Boolean(optionSet) && !optionSet?.unreadable && !optionSet?.truncated;
      const stored = linkEditor.storedLinks.filter((link) => link.link_type === linkType).map((link) => link.linked_id);
      byType[linkType] = stored.filter((id) => offered.has(id) || readWhole);
      shown[linkType] = stored.filter((id) => offered.has(id));
      gone += byType[linkType].length - shown[linkType].length;
    }

    return { byType, shown, gone };
  }, [linkEditor]);

  const changes = changedFields(savedDetails, details, DETAIL_KINDS);
  const changed = Object.keys(changes) as Array<keyof Details>;
  useLeaveWarning(
    changed.length > 0 ||
      (linkEditor.status === "ready" && Object.keys(changedLinks(savedLinks.shown, selectedLinkIds)).length > 0)
  );

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    setIsSaving(true);

    try {
      // Only the links changed here are sent, so one a colleague added or
      // removed since this page loaded stays as stored. Nothing is sent for
      // links the editor could not read.
      const linkChanges = linkEditor.status === "ready" ? changedLinks(savedLinks.byType, selectedLinkIds) : {};

      // Refuse here rather than save the details and have the route refuse the links.
      const linkCount =
        linkEditor.status === "ready"
          ? linkEditor.storedLinks.length + (linkChanges.addLinks?.length ?? 0) - (linkChanges.removeLinks?.length ?? 0)
          : 0;
      if (linkCount > PLAN_LINKS_MAX) {
        setError(
          `A plan can carry up to ${PLAN_LINKS_MAX} linked records, and saving would attach ${linkCount}. ` +
            `Deselect ${linkCount - PLAN_LINKS_MAX} to save. Nothing was changed.`
        );
        return;
      }

      // Only the details changed here are sent, each with what it showed before,
      // so an older window cannot put back what a colleague has since changed.
      const valuesOf = (from: Details) => Object.fromEntries(changed.map((field) => [field, storedValue(field, from[field])]));
      if (changed.length === 0 && Object.keys(linkChanges).length === 0) {
        setMessage("No changes to save.");
        return;
      }

      const response = await fetch(`/api/plans/${plan.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...valuesOf(details),
          ...(changed.length ? { replaces: valuesOf(savedDetails) } : {}),
          ...linkChanges,
        }),
      });

      const payload = (await response.json().catch(() => ({}))) as { error?: string; details?: string };
      if (!response.ok) {
        throw new Error(payload.details || payload.error || "The plan was not saved. Try again.");
      }

      // What was just saved is the new starting point, so a second save sends only what changes next.
      setSavedDetails((current) => ({ ...current, ...changes }));
      setMessage("Saved.");
      setLinkEditor((current) =>
        current.status === "ready"
          ? {
              ...current,
              storedLinks: [
                ...current.storedLinks.filter((link) => !savedLinks.byType[link.link_type]?.includes(link.linked_id)),
                ...LINK_TYPES.flatMap((linkType) =>
                  (selectedLinkIds[linkType] ?? []).map((linkedId) => ({ link_type: linkType, linked_id: linkedId }))
                ),
              ],
            }
          : current
      );
      router.refresh();
    } catch (submitError) {
      setError(describeRequestFailure(submitError, "save the plan"));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <article className="module-section-surface">
      <div className="module-section-header">
        <div className="module-section-heading">
          <h2 className="min-w-0 break-words [overflow-wrap:anywhere] module-section-title">Plan details</h2>
          <p className="module-section-description">
            Update the formal record and what it is linked to, in place.
          </p>
        </div>
        <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-sky-500/12 text-sky-700 dark:text-sky-300">
          <Settings2 className="h-5 w-5" />
        </span>
      </div>

      <form className="mt-5" onSubmit={handleSubmit}><fieldset disabled={isSaving} className="min-w-0 space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="plan-control-title" className="text-compact font-semibold">
            Title
          </label>
          <Input id="plan-control-title" value={details.title} onChange={(event) => setDetail("title", event.target.value)} required />
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="plan-control-status" className="text-compact font-semibold">
              Status
            </label>
            <select
              id="plan-control-status"
              className="flex h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
              value={details.status}
              onChange={(event) => setDetail("status", event.target.value)}
            >
              {PLAN_STATUS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="plan-control-type" className="text-compact font-semibold">
              Plan type
            </label>
            <select
              id="plan-control-type"
              className="flex h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
              value={details.planType}
              onChange={(event) => setDetail("planType", event.target.value)}
            >
              {PLAN_TYPE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="plan-control-project" className="text-compact font-semibold">
            Primary project
          </label>
          <select
            id="plan-control-project"
            className="flex h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
            value={details.projectId}
            onChange={(event) => setDetail("projectId", event.target.value)}
          >
            <option value="">No linked project</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="plan-control-geography" className="text-compact font-semibold">
              Geography label
            </label>
            <Input
              id="plan-control-geography"
              value={details.geographyLabel}
              onChange={(event) => setDetail("geographyLabel", event.target.value)}
              placeholder="Downtown core / corridor segment"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="plan-control-horizon" className="text-compact font-semibold">
              Horizon year
            </label>
            <Input
              id="plan-control-horizon"
              type="number"
              min={1900}
              max={2200}
              value={details.horizonYear}
              onChange={(event) => setDetail("horizonYear", event.target.value)}
              placeholder="2035"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="plan-control-summary" className="text-compact font-semibold">
            Summary
          </label>
          <Textarea
            id="plan-control-summary"
            rows={4}
            value={details.summary}
            onChange={(event) => setDetail("summary", event.target.value)}
            placeholder="Describe what planning record is being assembled and what decisions it should support."
          />
        </div>

        <div className="space-y-3 rounded-[0.5rem] border border-border/70 bg-background/40 p-4">
          <div className="space-y-1">
            <p className="text-compact font-semibold">Linked records</p>
            <p className="text-xs text-muted-foreground">
              Attach scenario sets, engagement campaigns, reports and other project records directly to this plan. These
              are separate from anything the plan already inherits through its primary project.
            </p>
          </div>

          {linkEditor.status === "loading" ? (
            <p className="text-sm text-muted-foreground" role="status">
              Loading the records this plan can link to…
            </p>
          ) : linkEditor.status === "failed" ? (
            <p className="rounded-[0.5rem] border border-red-300/80 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
              This plan&apos;s links could not be read on this page load, so they cannot be edited here right now. This is
              not a statement that this plan has no links. Saving the fields above will leave the plan&apos;s stored links
              exactly as they are.
            </p>
          ) : (
            <>
              <div className="grid gap-4 lg:grid-cols-2">
                {LINK_TYPES.map((linkType) => {
                  const optionSet = linkEditor.options[linkType];
                  const fieldId = `plan-control-links-${linkType}`;

                  if (!optionSet || optionSet.unreadable) {
                    return (
                      <div key={linkType} className="space-y-1.5">
                        <p className="text-compact font-semibold">{linkFieldLabel(linkType)}</p>
                        <p className="rounded-[0.5rem] border border-red-300/80 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
                          This list could not be read, so these links cannot be edited on this page load. It does not
                          mean there are none. Any {formatPlanLinkTypeLabel(linkType).toLowerCase()} links already stored
                          on this plan are kept as they are.
                        </p>
                      </div>
                    );
                  }

                  return (
                    <div key={linkType} className="space-y-1.5">
                      <label htmlFor={fieldId} className="text-compact font-semibold">
                        {linkFieldLabel(linkType)}
                      </label>
                      <select
                        id={fieldId}
                        multiple
                        className={LINK_SELECT_CLASS}
                        value={selectedLinkIds[linkType] ?? []}
                        onChange={(event) => {
                          setMessage(null);
                          setSelectedLinkIds((current) => ({ ...current, [linkType]: readSelectedIds(event) }));
                        }}
                      >
                        {optionSet.records.map((record) => (
                          <option key={record.id} value={record.id}>
                            {record.label}
                          </option>
                        ))}
                      </select>
                      {optionSet.records.length === 0 ? (
                        <p className="text-xs text-muted-foreground">
                          This workspace has no {formatPlanLinkTypeLabel(linkType).toLowerCase()} records to link yet.
                        </p>
                      ) : null}
                      {optionSet.truncated ? (
                        <p className="text-xs text-muted-foreground">
                          Showing the {optionSet.records.length} most recently updated. Links to records outside this
                          list stay attached to the plan.
                        </p>
                      ) : null}
                    </div>
                  );
                })}
              </div>

              <p className="text-xs text-muted-foreground">
                Hold Ctrl or Command to select several records. Deselect a record to unlink it when you save.
                Each plan can have up to {PLAN_LINKS_MAX} links.
              </p>

              {savedLinks.gone > 0 ? (
                <p className="rounded-[0.5rem] border border-amber-300/80 bg-amber-50 px-4 py-3 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
                  {savedLinks.gone} stored link
                  {savedLinks.gone === 1 ? "" : "s"} point to records that are no longer in this workspace,
                  so they cannot be shown above. Saving this form will remove them from the plan.
                </p>
              ) : null}
            </>
          )}
        </div>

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
          Save plan record
        </Button>
      </fieldset></form>
    </article>
  );
}
