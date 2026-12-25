import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { CartographicSelectionLink } from "@/components/cartographic/cartographic-selection-link";
import { EmptyState } from "@/components/ui/state-block";
import { StatusBadge } from "@/components/ui/status-badge";
import { WorkspaceTimeZoneNote } from "@/components/workspaces/workspace-time-zone-note";
import { RtpBoardPacketsUpdate } from "@/components/rtp/rtp-board-packets-update";
import { RtpRegistryPacketRowAction } from "@/components/rtp/rtp-registry-packet-row-action";
import {
  formatRtpCycleStatusLabel,
  formatRtpDate,
  formatRtpReviewWindow,
  rtpCycleStatusTone,
} from "@/lib/rtp/catalog";
import { formatWorkspaceTime, UTC_TIME_ZONE, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { cn } from "@/lib/utils";
import {
  BOARD_PACKET_FILTERS,
  boardPacketState,
  buildRtpListHref,
  formatUsdWholeAmount,
  PLAN_STAGE_FILTERS,
} from "./_helpers";
import type { BoardPacketFilter, PacketAttention, PlanStageFilter, RtpRegistryCycle } from "./_types";

type Props = {
  /** The plans to show, after every filter. */
  typedCycles: RtpRegistryCycle[];
  /** Every plan before the stage and board packet filters. */
  listedCycles: RtpRegistryCycle[];
  /** Every plan at the chosen stage, before the board packet filter. */
  stageCycles: RtpRegistryCycle[];
  stage: PlanStageFilter | null;
  packetFilter: BoardPacketFilter | null;
  /** Whether previous (archived) plans are being shown. Off by default. */
  showArchived: boolean;
  /** How many archived plans this workspace has, whether or not they are shown. */
  archivedCycleCount: number;
  /** The board packets could not be read, so nothing here may say one is missing. */
  packetsUnavailable: boolean;
  /** Whether this person's role may make or update a board packet. */
  canMakePackets: boolean;
  /** The clock for the times on each row. Null when it could not be read. */
  calendar: WorkspaceCalendar | null;
  /** Whether this person's role may set the workspace time zone. */
  canSetTimeZone: boolean;
  /** The staged-transcription counts could not be read; rows must not show zeroes. */
  transcriptionCountsUnavailable: boolean;
  /** The scan hit its ceiling, so the per-cycle counts are a floor. */
  transcriptionCountsTruncated: boolean;
};

function plans(count: number, kind = "") {
  return `${count} ${kind}plan${count === 1 ? "" : "s"}`;
}

function FilterRow({
  label,
  options,
}: {
  label: string;
  options: Array<{ label: string; count: number; href: string; active: boolean }>;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-1">
      <span className="mr-1 text-muted-foreground">{label}</span>
      {options.map((option) => (
        <Link
          key={option.label}
          href={option.href}
          aria-current={option.active ? "true" : undefined}
          className={cn(
            "openplan-inline-label min-h-9 rounded px-2",
            option.active
              ? "bg-emerald-500/10 text-emerald-700 no-underline dark:text-emerald-300"
              : "openplan-inline-label-muted"
          )}
        >
          {option.label} ({option.count})
        </Link>
      ))}
    </div>
  );
}

function boardPacketFact(cycle: RtpRegistryCycle, calendar: WorkspaceCalendar | null): string {
  const state = boardPacketState(cycle.packetAttention);
  if (state === "none") return "Not made yet";
  const made = `Made ${formatWorkspaceTime(cycle.packetReport?.generated_at, calendar)}`;
  return state === "outdated" ? `Out of date. ${made}` : made;
}

export function RtpCycleRegistryTable({
  typedCycles,
  listedCycles,
  stageCycles,
  stage,
  packetFilter,
  showArchived,
  archivedCycleCount,
  packetsUnavailable,
  canMakePackets,
  calendar,
  canSetTimeZone,
  transcriptionCountsUnavailable,
  transcriptionCountsTruncated,
}: Props) {
  /** A link names only the filter it changes, so no link can drop the others. */
  const listHref = (change: Partial<Parameters<typeof buildRtpListHref>[0]>) =>
    buildRtpListHref({ stage, packet: packetFilter, archived: showArchived, ...change });
  const isFiltered = stage !== null || packetFilter !== null;
  const offerPacketButtons = canMakePackets && !packetsUnavailable;
  // Archived plans are left as they were adopted. Their own row can still make a packet.
  const withAttention = (...states: PacketAttention[]) =>
    typedCycles.filter((cycle) => cycle.status !== "archived" && states.includes(cycle.packetAttention));
  const reportIds = (cycles: RtpRegistryCycle[]) =>
    cycles.map((cycle) => cycle.packetReport?.id).filter((id): id is string => Boolean(id));

  return (
    <article className="module-section-surface mt-6 space-y-4">
      <div className="space-y-3">
        <h2 className="module-section-title">Your plans</h2>

        {/* One plan needs no filters. Previous plans have their own link below. */}
        {listedCycles.length > 1 || isFiltered ? (
          <div className="space-y-2 text-compact">
            <FilterRow
              label="Stage"
              options={[
                { label: "All", count: listedCycles.length, href: listHref({ stage: null }), active: stage === null },
                ...PLAN_STAGE_FILTERS.filter((option) => option.value !== "archived" || showArchived).map((option) => ({
                  label: option.label,
                  count: listedCycles.filter((cycle) => cycle.status === option.value).length,
                  href: listHref({ stage: option.value }),
                  active: stage === option.value,
                })),
              ]}
            />
            {packetsUnavailable ? null : (
              <FilterRow
                label="Board packet"
                options={[
                  { label: "All", count: stageCycles.length, href: listHref({ packet: null }), active: packetFilter === null },
                  ...BOARD_PACKET_FILTERS.map((option) => ({
                    label: option.label,
                    count: stageCycles.filter((cycle) => boardPacketState(cycle.packetAttention) === option.value).length,
                    href: listHref({ packet: option.value }),
                    active: packetFilter === option.value,
                  })),
                ]}
              />
            )}
          </div>
        ) : null}

        <p className="text-sm text-muted-foreground">
          Showing {plans(typedCycles.length)}
          {archivedCycleCount === 0
            ? "."
            : showArchived
              ? typedCycles.some((cycle) => cycle.status === "archived")
                ? ", including archived plans."
                : "."
              : `. ${plans(archivedCycleCount, "archived ")} hidden.`}
          {/*
            PREVIOUS PLANS, ONE CLICK AWAY AND NOT IN THE WAY. An agency that
            loads its last three adopted plans archives each one; without this
            the plan it is writing is the fourth row down.
          */}
          {archivedCycleCount > 0 ? (
            <>
              {" "}
              <Link
                href={listHref({ archived: !showArchived, stage: stage === "archived" ? null : stage })}
                className="module-inline-action"
              >
                {showArchived ? "Hide archived plans" : "Show archived plans"}
              </Link>
            </>
          ) : null}
        </p>
        {typedCycles.length > 0 ? <WorkspaceTimeZoneNote calendar={calendar} canSet={canSetTimeZone} /> : null}
      </div>

      {offerPacketButtons ? (
        <RtpBoardPacketsUpdate
          missingCycleIds={withAttention("missing").map((cycle) => cycle.id)}
          resetCycleIds={withAttention("reset").map((cycle) => cycle.id)}
          makeReportIds={reportIds(withAttention("generate"))}
          updateReportIds={reportIds(withAttention("refresh", "reset"))}
          modelingCountyRunId={typedCycles[0]?.modelingCountyRunId ?? null}
        />
      ) : null}

      {typedCycles.length === 0 ? (
        <EmptyState
          title={isFiltered ? "No plans match these filters" : "No current plans"}
          action={
            isFiltered ? (
              <Link href={listHref({ stage: null, packet: null })} className="module-inline-action">
                Clear filters
              </Link>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-3">
          {typedCycles.map((cycle) => (
            <article key={cycle.id} className="module-row-card gap-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="min-w-0 break-words [overflow-wrap:anywhere] text-base font-semibold tracking-tight">
                      <CartographicSelectionLink
                        href={`/rtp/${cycle.id}`}
                        className="text-base font-semibold tracking-tight transition hover:text-foreground/80"
                        selection={{
                          kind: "project",
                          title: cycle.title,
                          kicker: `RTP · ${formatRtpCycleStatusLabel(cycle.status)}`,
                          avatarChar: cycle.title[0],
                          meta: [
                            { label: "readiness", value: cycle.readiness.label },
                          ],
                        }}
                      >
                        {cycle.title}
                      </CartographicSelectionLink>
                    </h3>
                    <StatusBadge tone={rtpCycleStatusTone(cycle.status)}>{formatRtpCycleStatusLabel(cycle.status)}</StatusBadge>
                    <StatusBadge tone={cycle.readiness.tone}>{cycle.readiness.label}</StatusBadge>
                    {/*
                      READ FROM A DOCUMENT — the label that tells a planner
                      which of these cycles was built by transcribing a plan
                      PDF rather than typed in. It is a count of records, not
                      a quality mark, and a cycle whose counts could not be
                      read says so instead of showing nothing.
                    */}
                    {transcriptionCountsUnavailable ? (
                      <StatusBadge tone="warning">Copied text unknown</StatusBadge>
                    ) : cycle.transcription &&
                      cycle.transcription.acceptedCount + cycle.transcription.waitingCount > 0 ? (
                      <StatusBadge tone="info">
                        {`Read from a document · ${cycle.transcription.acceptedCount} saved`}
                        {cycle.transcription.waitingCount > 0
                          ? `, ${cycle.transcription.waitingCount} waiting`
                          : ""}
                        {transcriptionCountsTruncated ? " (at least)" : ""}
                      </StatusBadge>
                    ) : null}
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {cycle.summary?.trim() || "No summary yet."}
                  </p>
                </div>
                <div className="text-right text-xs text-muted-foreground">
                  <div>Updated {formatWorkspaceTime(cycle.updated_at, calendar)}</div>
                  <div>Created {formatWorkspaceTime(cycle.created_at, calendar)}</div>
                </div>
              </div>

              {/* Facts as one quiet list (October 10, 2026): they were thirteen
                  boxed tiles per cycle, each holding a single value. */}
              <dl className="rtp-cycle-facts">
                <div>
                  <dt>Geography</dt>
                  <dd>{cycle.geography_label?.trim() || "Not set"}</dd>
                </div>
                <div>
                  <dt>Horizon</dt>
                  <dd>
                    {typeof cycle.horizon_start_year === "number" && typeof cycle.horizon_end_year === "number"
                      ? `${cycle.horizon_start_year}–${cycle.horizon_end_year}`
                      : "Not set"}
                  </dd>
                </div>
                <div>
                  <dt>Adoption target</dt>
                  <dd>{formatRtpDate(cycle.adoption_target_date)}</dd>
                </div>
                <div>
                  <dt>Public review</dt>
                  <dd>
                    {formatRtpReviewWindow(
                      cycle.public_review_open_at,
                      cycle.public_review_close_at,
                      calendar?.timeZone ?? UTC_TIME_ZONE
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Projects</dt>
                  <dd>{cycle.linkedProjectSummary}</dd>
                </div>
                <div>
                  <dt>Funding</dt>
                  <dd>
                    {cycle.fundedProjectCount} funded, {cycle.likelyCoveredProjectCount} likely,{" "}
                    {cycle.unfundedProjectCount} with a gap
                  </dd>
                </div>
                <div>
                  <dt>Reimbursement</dt>
                  <dd>
                    {[cycle.paidReimbursementAmount, cycle.outstandingReimbursementAmount, cycle.uninvoicedAwardAmount].every(
                      Number.isFinite
                    ) ? (
                      <>
                        {formatUsdWholeAmount(cycle.paidReimbursementAmount)} paid,{" "}
                        {formatUsdWholeAmount(cycle.outstandingReimbursementAmount)} outstanding,{" "}
                        {formatUsdWholeAmount(cycle.uninvoicedAwardAmount)} not invoiced
                      </>
                    ) : (
                      // Amounts in different currencies or terms have no honest total.
                      "Cannot be totaled. Check award currency and terms."
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Board packet</dt>
                  <dd>{packetsUnavailable ? "Could not be loaded" : boardPacketFact(cycle, calendar)}</dd>
                </div>
              </dl>

              {cycle.comparisonBackedProjectCount > 0 ? (
                <div className="module-note text-sm">
                  <p className="font-medium text-foreground">Model comparisons</p>
                  <p className="mt-1">
                    {cycle.comparisonBackedProjectCount} linked project{cycle.comparisonBackedProjectCount === 1 ? " has" : "s have"} a saved comparison.
                    {cycle.staleModelingProjectCount > 0
                      ? ` ${cycle.staleModelingProjectCount} should be updated before you cite ${cycle.staleModelingProjectCount === 1 ? "it" : "them"}.`
                      : ""}
                    {" "}For planning support only.
                  </p>
                </div>
              ) : null}

              <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_18rem]">
                <div className="rounded-[0.5rem] border border-border/70 bg-muted/25 px-4 py-3">
                  <p className="text-label font-semibold text-muted-foreground">
                    Where it is
                  </p>
                  <p className="mt-2 text-sm font-medium">{cycle.workflow.label}</p>
                  <p className="mt-1 text-sm text-muted-foreground">{cycle.workflow.detail}</p>
                </div>

                {cycle.workflow.actionItems.length > 0 ? (
                  <div className="rounded-[0.5rem] border border-border/70 bg-background px-4 py-3">
                    <p className="text-label font-semibold text-muted-foreground">
                      Next actions
                    </p>
                    <ul className="mt-2 space-y-2 text-sm text-muted-foreground">
                      {cycle.workflow.actionItems.map((item) => <li key={item}>• {item}</li>)}
                    </ul>
                  </div>
                ) : null}
              </div>

              <div className="flex flex-wrap gap-3">
                <Link href={`/rtp/${cycle.id}`} className="module-inline-action w-fit">
                  Open plan
                  <ArrowRight className="h-4 w-4" />
                </Link>
                {cycle.transcription && cycle.transcription.waitingCount > 0 ? (
                  <Link href={`/rtp/${cycle.id}/extraction`} className="module-inline-action w-fit">
                    Review {cycle.transcription.waitingCount} copied from a document
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                ) : null}
                {cycle.packetReport ? (
                  <Link href={cycle.packetNavigationHref} className="module-inline-action w-fit">
                    Open board packet
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                ) : null}
                {cycle.grantsFollowThrough ? (
                  <Link href={cycle.grantsFollowThrough.href} className="module-inline-action w-fit">
                    {cycle.grantsFollowThrough.actionLabel}
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                ) : null}
                {offerPacketButtons ? (
                  <RtpRegistryPacketRowAction
                    cycleId={cycle.id}
                    reportId={cycle.packetReport?.id ?? null}
                    packetAttention={cycle.packetAttention}
                    modelingCountyRunId={cycle.modelingCountyRunId}
                  />
                ) : null}
              </div>
            </article>
          ))}
        </div>
      )}
    </article>
  );
}
