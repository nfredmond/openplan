"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ExternalLink, Loader2, Plus, RadioTower, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";
import { isGrantProgramTracked } from "@/lib/grants/program-catalog";
import {
  GRANTS_GOV_SYNC_CAVEAT,
  describeGrantsGovWindow,
  toFundingOpportunityDraft,
  type GrantsGovFacetOption,
  type GrantsGovOpportunity,
} from "@/lib/grants/grants-gov";
import { formatWorkspaceRecordTime, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";

/**
 * Live federal opportunity discovery from grants.gov, lazy-loaded on demand
 * so /grants never blocks on (or breaks with) the external API. Tracking a
 * row creates a workspace funding_opportunities record through the same
 * route the curated catalog uses — with real open/close dates attached.
 */
type LoadState =
  | { phase: "idle" }
  | { phase: "loading" }
  | { phase: "offline" }
  | { phase: "error" }
  | {
      phase: "loaded";
      opportunities: GrantsGovOpportunity[];
      hitCount: number;
      fetchedAt: string;
      cached: boolean;
    };

interface FacetLists {
  agencies: GrantsGovFacetOption[];
  eligibilities: GrantsGovFacetOption[];
}

export function GrantsGovLiveSection({
  trackedTitles,
  canTrack,
  calendar = null,
}: {
  trackedTitles: string[];
  /** May write grants (programs.write). */
  canTrack: boolean;
  /** The workspace's calendar. The fetch time is shown on its clock with the zone named. */
  calendar?: WorkspaceCalendar | null;
}) {
  const router = useRouter();
  const [loadState, setLoadState] = useState<LoadState>({ phase: "idle" });
  const [keywordInput, setKeywordInput] = useState("");
  const [agencyFilter, setAgencyFilter] = useState("");
  const [eligibilityFilter, setEligibilityFilter] = useState("");
  // Facets from the most recent successful response. Kept outside loadState so
  // the selects survive a later offline/error load and can filter back out.
  const [lastFacets, setLastFacets] = useState<FacetLists | null>(null);
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(new Set());
  const [locallyTrackedIds, setLocallyTrackedIds] = useState<readonly string[]>([]);
  const [trackError, setTrackError] = useState<string | null>(null);

  async function loadOpportunities(overrides?: { agency?: string; eligibility?: string }) {
    setLoadState({ phase: "loading" });
    setTrackError(null);
    try {
      const params = new URLSearchParams();
      const keyword = keywordInput.trim().slice(0, 120);
      if (keyword) params.set("keyword", keyword);
      // Overrides carry a just-selected facet value, since the matching
      // setState has not re-rendered yet when the select's onChange fires.
      const agency = (overrides?.agency ?? agencyFilter).trim().slice(0, 200);
      if (agency) params.set("agency", agency);
      const eligibility = (overrides?.eligibility ?? eligibilityFilter).trim().slice(0, 200);
      if (eligibility) params.set("eligibility", eligibility);
      const query = params.toString();
      const response = await fetch(`/api/grants-gov/opportunities${query ? `?${query}` : ""}`, {
        credentials: "same-origin",
      });
      if (!response.ok) {
        // Only an upstream failure is grants.gov's fault; anything else
        // (session, validation) gets neutral local copy.
        setLoadState(response.status === 502 ? { phase: "offline" } : { phase: "error" });
        return;
      }
      const payload = (await response.json()) as {
        opportunities: GrantsGovOpportunity[];
        hitCount: number;
        fetchedAt: string;
        cached: boolean;
        agencyFacets?: GrantsGovFacetOption[];
        eligibilityFacets?: GrantsGovFacetOption[];
      };
      setLoadState({
        phase: "loaded",
        opportunities: payload.opportunities ?? [],
        hitCount: payload.hitCount ?? 0,
        fetchedAt: payload.fetchedAt,
        cached: Boolean(payload.cached),
      });
      const nextAgencies = Array.isArray(payload.agencyFacets) ? payload.agencyFacets : [];
      const nextEligibilities = Array.isArray(payload.eligibilityFacets) ? payload.eligibilityFacets : [];
      setLastFacets({ agencies: nextAgencies, eligibilities: nextEligibilities });
      // If a facet list comes back empty its select unmounts (e.g. a zero-hit
      // response). Drop the stored filter too, so it can't keep silently
      // constraining later searches with no visible way to clear it.
      if (nextAgencies.length === 0) setAgencyFilter("");
      if (nextEligibilities.length === 0) setEligibilityFilter("");
    } catch {
      setLoadState({ phase: "offline" });
    }
  }

  function handleAgencyFilterChange(value: string) {
    setAgencyFilter(value);
    // Re-query immediately only once a load has already happened; a change
    // mid-flight just updates the selection for the next explicit load.
    if (loadState.phase !== "idle" && loadState.phase !== "loading") {
      void loadOpportunities({ agency: value });
    }
  }

  function handleEligibilityFilterChange(value: string) {
    setEligibilityFilter(value);
    if (loadState.phase !== "idle" && loadState.phase !== "loading") {
      void loadOpportunities({ eligibility: value });
    }
  }

  async function handleTrack(opportunity: GrantsGovOpportunity) {
    setPendingIds((previous) => new Set(previous).add(opportunity.id));
    setTrackError(null);
    try {
      const response = await fetch("/api/funding-opportunities", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(toFundingOpportunityDraft(opportunity)),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        throw new Error(payload.error || "Failed to track this opportunity");
      }
      setLocallyTrackedIds((previous) => [...previous, opportunity.id]);
      router.refresh();
    } catch (error) {
      setTrackError(error instanceof Error ? error.message : "Failed to track this opportunity");
    } finally {
      setPendingIds((previous) => {
        const next = new Set(previous);
        next.delete(opportunity.id);
        return next;
      });
    }
  }

  const renderedNow = new Date();

  return (
    <article className="module-section-surface" id="grants-gov-live" data-testid="grants-gov-live">
      <div className="module-section-header">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-[color:var(--pine)]/10 text-[color:var(--pine)]">
            <RadioTower className="h-5 w-5" />
          </span>
          <div className="module-section-heading">
            <h2 className="module-section-title">Federal opportunities from Grants.gov</h2>
            <p className="module-section-description">
              Posted and forecasted transportation notices from Grants.gov. Track a notice to create an
              opportunity record with its published opening and closing dates.
            </p>
          </div>
        </div>
        <span className="module-inline-item">Synopsis-level: the NOFO is the record</span>
      </div>

      <div className="mt-5 flex flex-wrap items-end gap-3">
        <label className="block max-w-xs flex-1 text-xs font-medium text-muted-foreground">
          Keyword (optional)
          <Input
            className="mt-1"
            value={keywordInput}
            onChange={(event) => setKeywordInput(event.target.value)}
            placeholder="e.g. safety, transit, bridge"
            maxLength={120}
          />
        </label>
        {lastFacets && lastFacets.agencies.length > 0 ? (
          <label className="block min-w-[13rem] text-xs font-medium text-muted-foreground">
            Agency
            <select
              data-nothing-to-save
              className="module-select mt-1"
              value={agencyFilter}
              onChange={(event) => handleAgencyFilterChange(event.target.value)}
              aria-label="Agency filter"
              data-testid="grants-gov-agency-filter"
            >
              <option value="">All agencies</option>
              {lastFacets.agencies.map((facet) => (
                <option key={facet.value} value={facet.value}>
                  {facet.label} ({facet.count})
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {lastFacets && lastFacets.eligibilities.length > 0 ? (
          <label className="block min-w-[13rem] text-xs font-medium text-muted-foreground">
            Applicant eligibility
            <select
              data-nothing-to-save
              className="module-select mt-1"
              value={eligibilityFilter}
              onChange={(event) => handleEligibilityFilterChange(event.target.value)}
              aria-label="Applicant eligibility filter"
              data-testid="grants-gov-eligibility-filter"
            >
              <option value="">All eligibilities</option>
              {lastFacets.eligibilities.map((facet) => (
                <option key={facet.value} value={facet.value}>
                  {facet.label} ({facet.count})
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void loadOpportunities()}
          disabled={loadState.phase === "loading"}
          data-testid="grants-gov-load"
        >
          {loadState.phase === "loading" ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <RefreshCw className="h-4 w-4" />
          )}
          {loadState.phase === "idle" ? "Load live opportunities" : "Reload"}
        </Button>
      </div>

      <p className="mt-3 text-xs text-muted-foreground">{GRANTS_GOV_SYNC_CAVEAT}</p>

      {trackError ? <p className="mt-3 text-sm text-destructive">{trackError}</p> : null}

      {loadState.phase === "offline" ? (
        <div
          className="mt-4 rounded-[0.75rem] border border-dashed border-border/60 bg-background/60 px-5 py-4 text-sm text-muted-foreground"
          data-testid="grants-gov-offline"
        >
          grants.gov is unreachable from this environment right now. Grants keeps working
          from the curated program catalog and your tracked opportunities. Try loading again later.
        </div>
      ) : null}

      {loadState.phase === "error" ? (
        <div
          className="mt-4 rounded-[0.75rem] border border-dashed border-border/60 bg-background/60 px-5 py-4 text-sm text-muted-foreground"
          data-testid="grants-gov-error"
        >
          Couldn&apos;t load live opportunities. Check your session and search terms, then try
          again.
        </div>
      ) : null}

      {loadState.phase === "loaded" ? (
        loadState.opportunities.length === 0 ? (
          <div
            className="mt-4 rounded-[0.75rem] border border-dashed border-border/60 bg-background/60 px-5 py-4 text-sm text-muted-foreground"
            data-testid="grants-gov-empty"
          >
            grants.gov returned no posted or forecasted transportation-category notices for this
            search. Broaden the keyword or check back after the next federal posting cycle.
          </div>
        ) : (
          <>
            <p className="mt-4 text-xs text-muted-foreground">
              Showing {loadState.opportunities.length} of {loadState.hitCount} matches · fetched{" "}
              {formatWorkspaceRecordTime(loadState.fetchedAt, calendar)}{" "}
              {loadState.cached ? "(cached)" : "(live)"}
            </p>
            <div className="mt-2 divide-y divide-border/60 rounded-2xl border border-border/60 bg-background/70">
              {loadState.opportunities.map((opportunity) => {
                const window = describeGrantsGovWindow(opportunity, renderedNow, calendar?.timeZone);
                // Compare the same truncated title that actually gets stored,
                // so >160-char titles still read as tracked after a reload.
                const isTracked =
                  isGrantProgramTracked(
                    { name: toFundingOpportunityDraft(opportunity).title },
                    trackedTitles
                  ) || locallyTrackedIds.includes(opportunity.id);
                const isPending = pendingIds.has(opportunity.id);

                return (
                  <div
                    key={opportunity.id}
                    className="flex flex-wrap items-start justify-between gap-3 px-4 py-3.5"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold text-foreground">{opportunity.title}</p>
                        <StatusBadge tone={window.tone}>{window.label}</StatusBadge>
                      </div>
                      <p className="text-compact text-muted-foreground">
                        {opportunity.agencyName ?? "Agency not listed"} ·{" "}
                        {opportunity.number || `grants.gov #${opportunity.id}`}
                        {opportunity.cfdaList.length > 0
                          ? ` · Assistance listing ${opportunity.cfdaList.join(", ")}`
                          : ""}
                      </p>
                      <a
                        href={opportunity.detailUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 text-compact font-semibold text-[color:var(--pine)] transition hover:text-[color:var(--pine-deep)]"
                      >
                        Synopsis on grants.gov
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    </div>

                    <div className="shrink-0 pt-0.5">
                      {isTracked ? (
                        <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[color:var(--pine)]">
                          <Check className="h-4 w-4" />
                          Tracked
                        </span>
                      ) : canTrack ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={isPending}
                          onClick={() => handleTrack(opportunity)}
                        >
                          {isPending ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Plus className="h-4 w-4" />
                          )}
                          Track as opportunity
                        </Button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )
      ) : null}
    </article>
  );
}
