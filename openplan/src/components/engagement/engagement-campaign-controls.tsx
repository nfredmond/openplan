"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, MapPin, Settings2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { StateBlock } from "@/components/ui/state-block";
import { StatusBadge } from "@/components/ui/status-badge";
import { ENGAGEMENT_CAMPAIGN_STATUSES, ENGAGEMENT_TYPES, titleizeEngagementValue } from "@/lib/engagement/catalog";
import { StudyAreaPicker } from "@/components/models/study-area-picker";
import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import { changedFields } from "@/lib/api/changed-fields";
import { participationWindowProblem } from "@/lib/engagement/public-portal";
import { campaignPlaceFromPicker } from "@/lib/engagement/campaign-place-request";
import type { PlaceBoundaryResponse } from "@/lib/api/place-geographies";
// Type-only: the resolver is server-side, and an `import type` is erased before
// this component reaches the browser.
import type { PortalMapFraming } from "@/lib/engagement/public-portal-data";
import {
  dateTimeInputOf,
  instantFromWallClock,
  timeZoneInputLabel,
  UTC_TIME_ZONE,
  type WorkspaceCalendar,
} from "@/lib/time/workspace-calendar";

/**
 * The location check as the API reports it (20260730000002).
 *
 * `enabled` is deliberately NULLABLE: null means the read failed, and it must
 * never be rendered as "off". Telling an operator that their consultation
 * accepts pins from anywhere, on the strength of a query that broke, is a claim
 * about the world nobody established.
 */
type SubmissionGeofence = {
  enabled: boolean | null;
  canEnable: boolean;
  areaState: "set" | "unset" | "unreadable";
  areaLabel: string | null;
};

type ProjectOption = {
  id: string;
  name: string;
};

/**
 * The workspace's RTP cycles and chapters, read back from the same GET as the
 * map framing. Until this existed the attachment was set only by the RTP-side
 * creator and was invisible and uneditable from the campaign console — comments
 * collected for a plan had to be re-associated by hand.
 *
 * Three states, deliberately: `"loading"`, `"ready"` with the real list, and
 * `"unavailable"` when the read failed. An unavailable list must never render
 * as "this workspace has no RTP cycles" — that is a claim about the agency's
 * plans made out of a broken query — and while it is unavailable the form does
 * not send the attachment fields at all, so a failed read can never silently
 * detach a campaign from its plan.
 */
type RtpCycleOption = {
  id: string;
  title: string;
  chapters: Array<{ id: string; title: string }>;
};

/**
 * The full set of projects this campaign covers (20260810000003), lead
 * included, read from the same GET as the map framing. Same three states and
 * the same honesty rule as the RTP attachment above: while the set is loading
 * or unreadable the checkboxes are not on screen and the form does not send
 * `projectIds` at all, so a failed read can never silently unlink a campaign
 * from the projects it covers.
 */
type LinkedProjects =
  | { state: "loading" }
  | { state: "unavailable" }
  | { state: "ready"; ids: string[] };

type Campaign = {
  participation_starts_at?: string | null;
  participation_ends_at?: string | null;
  id: string;
  title: string;
  summary: string | null;
  status: string;
  engagement_type: string;
  project_id: string | null;
  rtp_cycle_id: string | null;
  rtp_cycle_chapter_id: string | null;
};

export function EngagementCampaignControls({
  campaign,
  projects,
  calendar: pageCalendar,
}: {
  campaign: Campaign;
  projects: ProjectOption[];
  /**
   * The workspace calendar. The participation inputs show and accept its wall
   * clock, the same clock the staff sentences name. Absent means UTC, said so.
   */
  calendar?: WorkspaceCalendar | null;
}) {
  const router = useRouter();
  // The clock the dates were first shown on, which is the one a typed date is read on.
  const [calendar] = useState(pageCalendar);
  const timeZone = calendar?.timeZone ?? UTC_TIME_ZONE;
  const zoneLabel = timeZoneInputLabel(calendar);
  const [participationStartsAt, setParticipationStartsAt] = useState(() => dateTimeInputOf(campaign.participation_starts_at, timeZone));
  const [participationEndsAt, setParticipationEndsAt] = useState(() => dateTimeInputOf(campaign.participation_ends_at, timeZone));
  const [title, setTitle] = useState(campaign.title);
  const [summary, setSummary] = useState(campaign.summary ?? "");
  const [status, setStatus] = useState(campaign.status);
  const [engagementType, setEngagementType] = useState(campaign.engagement_type);
  const [projectId, setProjectId] = useState(campaign.project_id ?? "");
  const [linkedProjects, setLinkedProjects] = useState<LinkedProjects>({ state: "loading" });
  const [rtpCycleId, setRtpCycleId] = useState(campaign.rtp_cycle_id ?? "");
  const [rtpCycleChapterId, setRtpCycleChapterId] = useState(campaign.rtp_cycle_chapter_id ?? "");
  const [rtpTargets, setRtpTargets] = useState<{ state: "loading" } | { state: "unavailable" } | { state: "ready"; cycles: RtpCycleOption[] }>({ state: "loading" });
  const details = {
    title,
    summary: summary || null,
    status,
    engagementType,
    projectId: projectId || null,
    participationStartsAt,
    participationEndsAt,
    // A chapter belongs to one plan, so the two are saved together.
    rtpTarget: { rtpCycleId: rtpCycleId || null, rtpCycleChapterId: rtpCycleChapterId || null },
  };
  const [savedDetails, setSavedDetails] = useState(details);
  const [savedProjectIds, setSavedProjectIds] = useState<string[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const projectIds = linkedProjects.state === "ready" ? linkedProjects.ids : savedProjectIds;
  // Only what was changed here, so an older page does not undo a colleague's edit.
  const edits = {
    ...changedFields(savedDetails, details),
    // The full set, not a list of changes. The server always adds the lead project.
    ...changedFields({ projectIds: [...savedProjectIds].sort() }, { projectIds: [...projectIds].sort() }),
  };
  const hasEdits = Object.keys(edits).length > 0;

  // The public map's framing, read back from the API rather than passed in: it
  // is derived from four records (this campaign, its project, the workspace, and
  // the approved pins) and only the server can resolve it. `null` while loading;
  // `framingError` when the read FAILED, which must never render as "no area
  // set" — that is the confident-wrong-answer this codebase refuses.
  const [framing, setFraming] = useState<PortalMapFraming | null>(null);
  const [framingError, setFramingError] = useState<string | null>(null);
  const [editingArea, setEditingArea] = useState(false);
  const [areaText, setAreaText] = useState("");
  const [pickedPlace, setPickedPlace] = useState<PlaceBoundaryResponse | null>(null);
  const [savingArea, setSavingArea] = useState(false);
  const [areaError, setAreaError] = useState<string | null>(null);

  // The submission location check, read from the same GET as the framing above —
  // one request, so the control and the area it depends on can never describe
  // two different moments.
  const [geofence, setGeofence] = useState<SubmissionGeofence | null>(null);
  const [savingGeofence, setSavingGeofence] = useState(false);
  const [geofenceError, setGeofenceError] = useState<string | null>(null);

  useLeaveWarning(hasEdits || Boolean(areaText || pickedPlace));

  const loadFraming = useCallback(async (mapOnly = false) => {
    setFramingError(null);
    try {
      const response = await fetch(`/api/engagement/campaigns/${campaign.id}`);
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        setFramingError(body.error ?? "Could not read where the public map opens.");
        if (!mapOnly) {
          setRtpTargets({ state: "unavailable" });
          setLinkedProjects({ state: "unavailable" });
        }
        return;
      }
      const body = (await response.json()) as {
        mapFraming?: PortalMapFraming;
        submissionGeofence?: SubmissionGeofence;
        rtpTargets?: { cycles: RtpCycleOption[] } | null;
        linkedProjectIds?: string[] | null;
      };
      setGeofence(body.submissionGeofence ?? null);
      // A map save must not reset selections or their saved baseline.
      if (!mapOnly) {
        // `null` from the server means the cycle read FAILED there — the server
        // says so rather than sending an empty list, and this stays honest to it.
        setRtpTargets(body.rtpTargets ? { state: "ready", cycles: body.rtpTargets.cycles } : { state: "unavailable" });
        // Same contract: `null` means the covered-project read failed (or the
        // deployment has not run its migration yet), never "covers nothing".
        setSavedProjectIds(body.linkedProjectIds ?? []);
        setLinkedProjects(
          Array.isArray(body.linkedProjectIds)
            ? { state: "ready", ids: body.linkedProjectIds }
            : { state: "unavailable" }
        );
      }
      if (!body.mapFraming) {
        setFramingError("The campaign loaded, but it did not say where the public map opens.");
        return;
      }
      setFraming(body.mapFraming);
    } catch {
      setFramingError("Could not reach the server to read where the public map opens.");
      if (!mapOnly) {
        setRtpTargets({ state: "unavailable" });
        setLinkedProjects({ state: "unavailable" });
      }
    }
  }, [campaign.id]);

  useEffect(() => {
    void loadFraming();
  }, [loadFraming]);

  async function saveArea(place: unknown) {
    setAreaError(null);
    setSavingArea(true);
    try {
      const response = await fetch(`/api/engagement/campaigns/${campaign.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ place }),
      });

      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string; message?: string };
        setAreaError(body.message ?? body.error ?? "Could not save this area.");
        return;
      }

      setEditingArea(false);
      setAreaText("");
      setPickedPlace(null);
      await loadFraming(true);
      router.refresh();
    } catch {
      setAreaError("Could not reach the server to save this area.");
    } finally {
      setSavingArea(false);
    }
  }

  async function saveGeofence(nextEnabled: boolean) {
    setGeofenceError(null);
    setSavingGeofence(true);
    try {
      const response = await fetch(`/api/engagement/campaigns/${campaign.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ submissionGeofenceEnabled: nextEnabled }),
      });

      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string; message?: string };
        // The server's own sentence, not a generic one: it is the sentence that
        // says WHY — usually that there is no area to check a pin against.
        setGeofenceError(body.message ?? body.error ?? "Could not change the location check.");
        return;
      }

      await loadFraming(true);
      router.refresh();
    } catch {
      setGeofenceError("Could not reach the server to change the location check.");
    } finally {
      setSavingGeofence(false);
    }
  }

  async function handleSaveArea() {
    // A searched place is saved by REFERENCE so the server re-resolves the
    // boundary; a drawn one has no reference to send. The publish checklist
    // builds the same body through the same helper.
    const place = campaignPlaceFromPicker(pickedPlace, areaText);
    if (!place) {
      setAreaError("Search for a place or draw an area before saving.");
      return;
    }
    await saveArea(place);
  }

  const startsAt = participationStartsAt ? instantFromWallClock(participationStartsAt, timeZone) : null;
  const endsAt = participationEndsAt ? instantFromWallClock(participationEndsAt, timeZone) : null;
  const windowProblem = participationWindowProblem(startsAt, endsAt);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    const windowChanged = "participationStartsAt" in edits || "participationEndsAt" in edits;
    if (windowProblem && windowChanged) {
      document.getElementById("campaign-control-participation-ends")?.focus();
      return;
    }
    if ((participationStartsAt && !startsAt) || (participationEndsAt && !endsAt)) {
      setError("Enter participation dates as a date and a time.");
      return;
    }

    if (!hasEdits) {
      setMessage("No changes to save.");
      return;
    }
    const { participationStartsAt: opens, participationEndsAt: closes, rtpTarget, ...changed } = edits;
    const changes = {
      ...changed,
      ...(opens !== undefined ? { participationStartsAt: startsAt } : {}),
      ...(closes !== undefined ? { participationEndsAt: endsAt } : {}),
      ...rtpTarget,
    };
    setIsSubmitting(true);

    try {
      const response = await fetch(`/api/engagement/campaigns/${campaign.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(changes),
      });

      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        throw new Error(payload.error || "Failed to update engagement campaign");
      }

      setSavedDetails(details);
      // The projects may have loaded during a save that did not name them.
      if (edits.projectIds) setSavedProjectIds(projectIds);
      setMessage("Saved.");
      router.refresh();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Failed to update engagement campaign");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <article className="module-section-surface">
      <div className="module-section-header">
        <div className="module-section-heading">
          <p className="module-section-label">Controls</p>
          <h3 className="module-section-title">Campaign metadata</h3>
        </div>
        <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-sky-500/12 text-sky-700 dark:text-sky-300">
          <Settings2 className="h-5 w-5" />
        </span>
      </div>

      <form className="mt-5" onSubmit={handleSubmit}><fieldset disabled={isSubmitting} className="min-w-0 space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="campaign-control-title" className="text-compact font-semibold">
            Title
          </label>
          <Input id="campaign-control-title" value={title} onChange={(event) => setTitle(event.target.value)} required />
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="campaign-control-status" className="text-compact font-semibold">
              Status
            </label>
            <select
              id="campaign-control-status"
              aria-describedby="campaign-status-effect"
              className="flex h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
              value={status}
              onChange={(event) => setStatus(event.target.value)}
            >
              {ENGAGEMENT_CAMPAIGN_STATUSES.map((value) => (
                <option key={value} value={value}>
                  {titleizeEngagementValue(value)}
                </option>
              ))}
            </select>
            <p id="campaign-status-effect" className="text-xs text-muted-foreground">
              Closed shows only a notice at an existing public link. Keep the campaign Active and use
              Close comments to leave approved comments and published responses visible.
            </p>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="campaign-control-type" className="text-compact font-semibold">
              Engagement type
            </label>
            <select
              id="campaign-control-type"
              className="flex h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
              value={engagementType}
              onChange={(event) => setEngagementType(event.target.value)}
            >
              {ENGAGEMENT_TYPES.map((value) => (
                <option key={value} value={value}>
                  {titleizeEngagementValue(value)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="campaign-control-project" className="text-compact font-semibold">
            Lead project
          </label>
          <select
            id="campaign-control-project"
            className="flex h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
            value={projectId}
            onChange={(event) => {
              const nextLead = event.target.value;
              setProjectId(nextLead);
              // The lead is always part of the covered set, so choosing a new
              // lead checks its box. The old lead stays checked: the campaign
              // still covers it unless somebody unchecks it on purpose.
              if (nextLead) {
                setLinkedProjects((previous) =>
                  previous.state === "ready" && !previous.ids.includes(nextLead)
                    ? { state: "ready", ids: [...previous.ids, nextLead] }
                    : previous
                );
              }
            }}
          >
            <option value="">No lead project</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <p className="text-compact font-semibold">
            Projects this campaign covers
            <span className="ml-1.5 text-label font-normal text-muted-foreground">optional</span>
          </p>
          {linkedProjects.state === "ready" ? (
            projects.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                This workspace has no projects yet, so there is nothing to cover beyond the campaign
                itself.
              </p>
            ) : (
              <div className="space-y-2">
                <div className="max-h-56 space-y-1 overflow-y-auto rounded-xl border border-input bg-background p-3">
                  {projects.map((project) => {
                    const isLead = Boolean(projectId) && project.id === projectId;
                    const checked = isLead || linkedProjects.ids.includes(project.id);
                    return (
                      <label key={project.id} className="flex items-start gap-2.5 text-sm">
                        <input
                          type="checkbox"
                          className="mt-0.5 h-4 w-4"
                          checked={checked}
                          // The lead cannot be unchecked here: it is covered by
                          // definition. Change the lead above to move it.
                          disabled={isLead}
                          onChange={(event) => {
                            const on = event.target.checked;
                            setLinkedProjects((previous) => {
                              if (previous.state !== "ready") return previous;
                              const ids = on
                                ? [...new Set([...previous.ids, project.id])]
                                : previous.ids.filter((id) => id !== project.id);
                              return { state: "ready", ids };
                            });
                          }}
                        />
                        <span>
                          {project.name}
                          {isLead ? (
                            <span className="ml-1.5 text-label text-muted-foreground">lead, always covered</span>
                          ) : null}
                        </span>
                      </label>
                    );
                  })}
                </div>
                <p className="text-label text-muted-foreground">
                  A corridor-wide comment window is often about several projects at once. Every
                  checked project shows this campaign in its engagement section and in the project
                  filter on the engagement catalog. Reports and RTP comment records still follow the
                  lead project.
                </p>
              </div>
            )
          ) : linkedProjects.state === "loading" ? (
            <p className="text-sm text-muted-foreground">Reading which projects this campaign covers…</p>
          ) : (
            <p className="text-sm text-muted-foreground">
              The list of projects this campaign covers could not be read, so it cannot be changed
              right now. The stored list, if any, is unchanged. Saving this form will not touch it.
            </p>
          )}
        </div>

        <div className="space-y-1.5">
          <label htmlFor="campaign-control-rtp-cycle" className="text-compact font-semibold">
            RTP attachment
            <span className="ml-1.5 text-label font-normal text-muted-foreground">optional</span>
          </label>
          {rtpTargets.state === "ready" ? (
            <div className="space-y-2">
              <select
                id="campaign-control-rtp-cycle"
                className="flex h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
                value={rtpCycleId}
                onChange={(event) => {
                  setRtpCycleId(event.target.value);
                  // A chapter belongs to exactly one cycle, so changing the
                  // cycle always resets the chapter — carrying the old chapter
                  // across would pair it with a plan it is not part of, which
                  // the server refuses.
                  setRtpCycleChapterId("");
                }}
              >
                <option value="">Not attached to an RTP cycle</option>
                {rtpCycleId && !rtpTargets.cycles.some((cycle) => cycle.id === rtpCycleId) ? (
                  // The stored attachment points at a cycle the list does not
                  // contain (deleted between reads, or a read raced a change).
                  // Keeping it selectable means saving other fields does not
                  // silently detach the campaign.
                  <option value={rtpCycleId}>Currently attached plan (could not be listed)</option>
                ) : null}
                {rtpTargets.cycles.map((cycle) => (
                  <option key={cycle.id} value={cycle.id}>
                    {cycle.title}
                  </option>
                ))}
              </select>
              {rtpCycleId ? (
                <div className="space-y-1.5">
                  <label htmlFor="campaign-control-rtp-chapter" className="text-compact font-semibold">
                    Plan chapter
                    <span className="ml-1.5 text-label font-normal text-muted-foreground">optional</span>
                  </label>
                  <select
                    id="campaign-control-rtp-chapter"
                    className="flex h-11 w-full rounded-xl border border-input bg-background px-3.5 text-sm shadow-xs transition-[color,box-shadow,border-color] outline-none focus-visible:border-[color:var(--focus-ring-light)] focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
                    value={rtpCycleChapterId}
                    onChange={(event) => setRtpCycleChapterId(event.target.value)}
                  >
                    <option value="">Whole RTP cycle</option>
                    {rtpCycleChapterId &&
                    !(rtpTargets.cycles.find((cycle) => cycle.id === rtpCycleId)?.chapters ?? []).some(
                      (chapter) => chapter.id === rtpCycleChapterId
                    ) ? (
                      <option value={rtpCycleChapterId}>Currently targeted chapter (could not be listed)</option>
                    ) : null}
                    {(rtpTargets.cycles.find((cycle) => cycle.id === rtpCycleId)?.chapters ?? []).map((chapter) => (
                      <option key={chapter.id} value={chapter.id}>
                        {chapter.title}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
              <p className="text-label text-muted-foreground">
                Attaching this campaign to a Regional Transportation Plan cycle files its comments
                against that plan&apos;s record. Pointing at a chapter files them against that
                section; otherwise they land on the whole plan.
              </p>
            </div>
          ) : rtpTargets.state === "loading" ? (
            <p className="text-sm text-muted-foreground">Reading this workspace&apos;s RTP cycles…</p>
          ) : (
            <p className="text-sm text-muted-foreground">
              The RTP cycles in this workspace could not be read, so this attachment cannot be
              changed right now. The current attachment, if any, is unchanged. Saving this form
              will not touch it.
            </p>
          )}
        </div>

        <div className="space-y-1.5">
          <label htmlFor="campaign-control-summary" className="text-compact font-semibold">
            Summary
          </label>
          <Textarea
            id="campaign-control-summary"
            rows={4}
            value={summary}
            onChange={(event) => setSummary(event.target.value)}
          />
        </div>

        {error ? (
          <p className="rounded-[0.5rem] border border-red-300/80 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
            {error}
          </p>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm">Participation opens ({zoneLabel})
            <input className="block w-full rounded border p-2" type="datetime-local" aria-describedby="campaign-window-scope"
              value={participationStartsAt} onChange={(event) => setParticipationStartsAt(event.target.value)} />
          </label>
          <div className="text-sm">
            <label className="block" htmlFor="campaign-control-participation-ends">Participation closes ({zoneLabel})</label>
            <input id="campaign-control-participation-ends" className="block w-full rounded border p-2" type="datetime-local"
              aria-invalid={Boolean(windowProblem)} aria-describedby={windowProblem ? "campaign-window-error campaign-window-scope" : "campaign-window-scope"}
              value={participationEndsAt} onChange={(event) => setParticipationEndsAt(event.target.value)} />
            {windowProblem && <p id="campaign-window-error" role="alert" className="text-sm text-destructive">{windowProblem}</p>}
          </div>
          <p id="campaign-window-scope" className="text-xs text-muted-foreground sm:col-span-2">
            These dates apply to comments and survey responses. Support stays available on approved comments while the page is live.
          </p>
        </div>
        <p role="status" className="text-sm text-foreground empty:hidden">
          {hasEdits ? null : message}
        </p>

        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          Save campaign
        </Button>
      </fieldset></form>

      <div className="mt-6 border-t border-border pt-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-sm font-medium text-foreground">Public map framing</p>
            <p className="text-sm text-muted-foreground">
              Where the resident-facing map opens. A campaign area set here wins over the linked
              project&apos;s study area, this workspace&apos;s home geography, and the pins already on
              the map, in that order.
            </p>
          </div>
          {!editingArea ? (
            <Button variant="outline" onClick={() => setEditingArea(true)}>
              <MapPin className="h-4 w-4" />
              {framing?.origin === "campaign_place" ? "Change area" : "Set campaign area"}
            </Button>
          ) : null}
        </div>

        {/*
          Three distinct states, deliberately: what frames the map, "we could not
          find out", and "still reading". A failed read must never arrive as "no
          area set" — that is a claim about the world, made out of a broken query.
        */}
        <div className="mt-3">
          {framingError ? (
            <StateBlock
              title="Public map starting view unavailable"
              description={framingError}
              tone="danger"
              compact
            />
          ) : framing ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge tone={framing.origin === "none" ? "warning" : "success"}>
                  {framing.origin === "campaign_place"
                    ? "Campaign area"
                    : framing.origin === "project_place"
                      ? "Project study area"
                      : framing.origin === "workspace_home"
                        ? "Workspace home geography"
                        : framing.origin === "approved_pins"
                          ? "Approved submissions"
                          : "Nothing set"}
                </StatusBadge>
                <span className="text-sm text-muted-foreground">{framing.summary}</span>
              </div>
              {framing.unreadableNote ? (
                <p className="text-sm text-muted-foreground">{framing.unreadableNote}</p>
              ) : null}
              {framing.origin === "none" ? (
                <p className="text-sm text-muted-foreground">
                  Until an area is set, the first resident to open this campaign sees the whole
                  country and has to find their own neighborhood before they can say anything.
                </p>
              ) : null}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Reading where the public map opens…</p>
          )}
        </div>

        {editingArea ? (
          <div className="mt-3 space-y-3">
            <StudyAreaPicker
              corridorText={areaText}
              onCorridorChange={setAreaText}
              onPlaceResolved={setPickedPlace}
              // Setting a campaign's area launches no model run, so the
              // engine-routing hint would be advice about something that is not
              // going to happen.
              showRunEngineHint={false}
              externalLabel={framing?.originLabel ?? null}
            />
            <p className="text-sm text-muted-foreground">
              Searching gives the campaign a place identity; drawing sets the shape only. Either way
              only the bounding box reaches the public page: enough to frame the map, and no more.
            </p>
            {areaError ? (
              <StateBlock title="That did not save" description={areaError} tone="danger" compact />
            ) : null}
            <div className="flex flex-wrap items-center gap-3">
              <Button onClick={() => void handleSaveArea()} disabled={savingArea}>
                {savingArea ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                Save campaign area
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  setAreaText("");
                  setPickedPlace(null);
                  setAreaError(null);
                  setEditingArea(false);
                }}
                disabled={savingArea}
              >
                <X className="h-4 w-4" />
                Cancel
              </Button>
              {framing?.origin === "campaign_place" ? (
                <Button variant="outline" onClick={() => void saveArea(null)} disabled={savingArea}>
                  Clear campaign area
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>

      {/*
        THE LOCATION CHECK (20260730000002).

        Opt-in, and never offered where it cannot run: a campaign with no area of
        its own has nothing to test a dropped pin against, so the control is
        disabled and says which of the three states it is in — no area, an
        unreadable one, or a read that failed. Enabling a check that cannot run
        would leave an operator believing participation is being filtered when it
        is not, which is worse than not offering it at all.

        The area it uses is this CAMPAIGN's own, never the linked project's or
        the workspace's. The map above may well be framed by one of those; being
        refused against a boundary nobody chose for this consultation is a
        different thing entirely from opening the camera on it.
      */}
      <div className="mt-6 border-t border-border pt-4">
        <p className="text-sm font-medium text-foreground">Where residents may drop a pin</p>
        <p className="mt-1 text-sm text-muted-foreground">
          A public comment can carry a location. This decides whether a location outside the
          campaign&apos;s own area is accepted into the record.
        </p>

        {geofence === null ? (
          <p className="mt-3 text-sm text-muted-foreground">Reading the location check…</p>
        ) : geofence.enabled === null ? (
          <div className="mt-3">
            <StateBlock
              title="Location check status unknown"
              description="The campaign loaded but this setting did not. It is not known whether pins outside the campaign area are being refused, so nothing is claimed here either way. Reload the page; if it persists, whoever runs this deployment needs to look at it."
              tone="danger"
              compact
            />
          </div>
        ) : (
          <div className="mt-3 space-y-2">
            <label className="flex items-start gap-2.5 text-sm">
              <input
                data-nothing-to-save
                type="checkbox"
                className="mt-0.5 h-4 w-4"
                checked={geofence.enabled}
                disabled={savingGeofence || (!geofence.enabled && !geofence.canEnable)}
                onChange={(event) => void saveGeofence(event.target.checked)}
              />
              <span className="font-medium">
                Only accept comments pinned inside{" "}
                {geofence.areaLabel ? geofence.areaLabel : "this campaign's area"}
              </span>
            </label>

            {!geofence.canEnable ? (
              <p className="text-sm text-muted-foreground">
                {geofence.areaState === "unreadable"
                  ? "This campaign's area could not be read, so it is not known whether a location check could run here."
                  : "This campaign has no area of its own, so there is nothing to check a dropped pin against. Set the campaign area above first. The linked project's study area and the workspace home geography frame the map, but the check never runs against either."}
              </p>
            ) : null}

            <p className="text-sm text-muted-foreground">
              Comments sent without a pin are always accepted, whether this is on or off. A comment
              with no location is not outside the area, it has no location at all. A resident whose
              pin falls outside is told the comment is outside the area this consultation covers and
              asked to move it or send it without a location; they are never shown the boundary.
            </p>

            {savingGeofence ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                Saving…
              </p>
            ) : null}

            {geofenceError ? (
              <StateBlock
                title="That did not save"
                description={geofenceError}
                tone="danger"
                compact
              />
            ) : null}
          </div>
        )}
      </div>
    </article>
  );
}
