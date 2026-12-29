import { GAP_LEAVES_OUT } from "@/lib/projects/funding";
import { reportReviewCountLabel, reportReviewScope, reportReviewSuffix } from "@/lib/projects/report-review-scope";
import { counted } from "@/lib/text/words";
import {
  DRAWN_PLACE_SOURCE,
  UPLOADED_PLACE_SOURCE,
  placeHasResolvableIdentity,
  type PlaceOfRecord,
} from "@/lib/geographies/place-of-record";
import { formatMoney } from "@/lib/money/format";

export type ProjectSpineCrosslinkReadiness = "ready" | "attention" | "missing";
export type ProjectSpineCrosslinkSourceState = "linked" | "empty" | "schema_pending" | "unreadable";
export type ProjectSpineCrosslinkBoardState = "active" | "empty" | "schema_pending" | "unreadable";

export type ProjectSpineCrosslinkRowId =
  // First, because it is upstream of the other seven: a study area is what
  // model runs, county onboarding, safety acquisitions and grant eligibility
  // all start from. A project without one makes every other lane ask again.
  | "geography"
  | "rtp_packets"
  | "scenario_sets"
  | "funding_profile"
  | "engagement_evidence"
  | "analysis_modeling"
  | "safety_evidence"
  | "aerial_evidence";

export type ProjectSpineCrosslinkRow = {
  id: ProjectSpineCrosslinkRowId;
  lane: string;
  readiness: ProjectSpineCrosslinkReadiness;
  sourceState: ProjectSpineCrosslinkSourceState;
  sourceLabel: string;
  sourceDetail: string;
  statusLabel: string;
  headline: string;
  detail: string;
  evidence: string;
  nextAction: string;
  caveat: string;
  href: string;
  actionLabel: string;
};

export type ProjectSpineCrosslinkSummary = {
  boardState: ProjectSpineCrosslinkBoardState;
  stateHeadline: string;
  stateDetail: string;
  stateNextAction: string;
  readyCount: number;
  attentionCount: number;
  missingCount: number;
  emptyCount: number;
  schemaPendingCount: number;
  schemaPendingLanes: string[];
  unreadableCount: number;
  unreadableLanes: string[];
  leadAction: ProjectSpineCrosslinkRow;
  rows: ProjectSpineCrosslinkRow[];
};

export type ProjectSpineCrosslinkInput = {
  projectId: string;
  /**
   * The project's place of record, and the workspace fallback if it has none.
   *
   * `place` is the identity only — this crosses an RSC boundary and a county
   * boundary polygon can be megabytes.
   */
  geography: {
    label: string | null;
    /** True when the area was hand-drawn, so it carries no resolvable identity. */
    isDrawn: boolean;
    /** A file supplies an extent without resolving an authority or place identity. */
    isUploaded?: boolean;
    /** Set when the place resolves to something downstream lanes can re-derive. */
    hasResolvableIdentity: boolean;
    /** The workspace home geography's name, when this project has no area of its own. */
    workspaceFallbackLabel: string | null;
  };
  linkedRtpCycleCount: number;
  reportRecordCount: number;
  reportAttentionCount: number;
  unassessedReportCount?: number;
  reviewedReportCount?: number;
  evidenceBackedReportCount: number;
  comparisonBackedReportCount: number;
  rtpLinks: {
    constrainedCount: number;
    illustrativeCount: number;
    candidateCount: number;
  };
  scenarios: {
    scenarioSetCount: number;
    activeScenarioSetCount: number;
    baselineCount: number;
    readyAlternativeCount: number;
    attachedRunCount: number;
  };
  funding: {
    hasTargetNeed: boolean;
    label: string;
    reason: string;
    awardCount: number;
    opportunityCount: number;
    reimbursementPacketCount: number;
    unfundedAfterLikelyAmount: number;
    pursuedWithoutAmountCount?: number;
    gapAtMost?: boolean;
    awardRiskCount: number;
  };
  engagement: {
    /** Recent coverage list, bounded by its reader, distinct from report contributions. */
    campaignCount: number;
    label: string;
    itemCount: number;
    handoffReadyCount: number;
  };
  analysis: {
    recentRunCount: number;
    comparisonBackedReportCount: number;
  };
  safety: {
    /** A request in progress or without usable coverage cannot establish a zero. */
    latestIssue?: string | null;
    /** Crash acquisitions linked to this project. */
    ingestCount: number;
    /** Reported crashes on the LATEST linked acquisition — including ungeocoded ones. */
    crashCount: number;
    /** Of those, how many carried coordinates and are mappable. */
    geocodedCount: number;
    /** Humanized coverage copy of the latest acquisition, when known. */
    coverageLabel: string | null;
    /** Source label of the latest acquisition, when known. */
    sourceLabel: string | null;
  };
  aerial: {
    missionCount: number;
    activeMissionCount: number;
    readyPackageCount: number;
    verificationReadiness: "none" | "pending" | "partial" | "ready";
  };
  pendingSchema?: Partial<Record<ProjectSpineCrosslinkRowId, boolean>>;
  /**
   * Lanes whose feeding read FAILED for a reason that is not a pending
   * migration — a revoked grant, a changed policy, a dropped connection.
   *
   * Parallel to `pendingSchema`, and deliberately separate from it: a pending
   * schema is a known state with a known operator move, while this one means
   * the board cannot say what exists. The page that builds this input already
   * discloses the same failures in its own banner; this is what stops the row
   * from contradicting that banner with "Not linked".
   *
   * The `geography` key is legal but the project detail page never produces it:
   * the study area is read with the project row itself, and a failed project
   * read renders `ProjectUnreadableNotice` before this board is ever built.
   */
  unreadable?: Partial<Record<ProjectSpineCrosslinkRowId, boolean>>;
};

/**
 * The geography lane's input, derived from a place of record.
 *
 * Lives beside the lane that consumes it rather than in the page, so that what
 * counts as "resolvable" and what counts as "drawn" is decided once. The place
 * is expected to be identity-only — a county boundary polygon is megabytes and
 * this crosses an RSC boundary.
 */
export function geographyLaneInput(
  place: PlaceOfRecord,
  workspaceFallbackLabel: string | null
): ProjectSpineCrosslinkInput["geography"] {
  return {
    label: place.label,
    isDrawn: place.source === DRAWN_PLACE_SOURCE,
    isUploaded: place.source === UPLOADED_PLACE_SOURCE,
    hasResolvableIdentity: placeHasResolvableIdentity(place),
    workspaceFallbackLabel,
  };
}

/**
 * A lane href that tells the destination which project it was opened for.
 *
 * THE DEFECT. Six of the eight lanes linked to a bare module path. The board
 * would say "2 missions tied to this project" or "1,180 crashes on the latest
 * linked acquisition" and then hand the planner a workspace-wide catalog with no
 * indication of which rows it had just counted — and in Safety's case, a crash
 * retrieval pre-aimed at the workspace's home geography rather than this
 * project's study area. The parameter was not missing because the destinations
 * ignored it: `/models`, `/scenarios`, `/engagement` and `/aerial` all filter on
 * it and `/safety` seeds its study area from it. The board was simply throwing
 * away something its own targets already honour.
 *
 * WHY THE PARAMETER NAME IS AN ARGUMENT. Grants does not filter — it focuses a
 * queue that still shows the rest of the portfolio — so it reads
 * `focusProjectId`. Every other destination narrows its list, and reads
 * `projectId`. Naming them the same would have meant lying about one of them.
 *
 * Built through `URLSearchParams` rather than interpolated, matching
 * `src/lib/operations/grants-links.ts`. Project ids are database-issued today,
 * so nothing needs escaping yet; a board that hand-concatenates query strings is
 * one that eventually emits a broken one.
 *
 * Adding a lane here obliges you to check the destination honours the parameter
 * first. A link that carries an id the target discards is worse than a bare
 * link, because it looks connected and is not.
 */
function laneHrefForProject(path: string, projectId: string, paramName = "projectId") {
  return `${path}?${new URLSearchParams({ [paramName]: projectId }).toString()}`;
}

function formatBoardMoney(value: number) {
  if (!Number.isFinite(value) || value <= 0) return "$0";
  return formatMoney(value, { precision: "auto" });
}

function byPriority(row: ProjectSpineCrosslinkRow): number {
  // Ahead of schema_pending: a lane nobody can read is the one thing on this
  // board that has to be resolved before any other row's number means anything.
  if (row.sourceState === "unreadable") return -2;
  if (row.sourceState === "schema_pending") return -1;
  if (row.readiness === "attention") return 0;
  if (row.readiness === "missing") return 1;
  return 2;
}

const schemaSetupNextAction: Record<ProjectSpineCrosslinkRowId, string> = {
  geography: "Ask an administrator to finish study-area setup, then reload. Until then, this project's study area cannot be read. This does not mean it is unset.",
  rtp_packets: "Ask an administrator to check RTP link and report packet setup, then reload before treating portfolio placement as missing.",
  scenario_sets: "Ask an administrator to finish scenario setup, then reload and create the baseline-versus-alternative set this project is allowed to cite.",
  funding_profile: "Ask an administrator to finish funding profile, award, opportunity, and invoice setup before deciding whether this project lacks a funding target.",
  engagement_evidence: "Ask an administrator to restore access to campaign coverage and report evidence, then confirm which reviewed contributions belong in the report.",
  analysis_modeling: "Ask an administrator to restore access to model runs and report evidence, then link the usable model run or comparison-backed packet to this project.",
  safety_evidence: "Ask an administrator to finish crash record setup, then attach the crash acquisition this project's safety evidence should cite.",
  aerial_evidence: "Ask an administrator to finish aerial mission and evidence package setup, then attach only aerial context that is material to this project.",
};

/**
 * ONE constant rather than a per-lane map like `schemaSetupNextAction` above.
 * The pending-schema action differs per lane because each names its own
 * migration; the unreadable action does not, because until the read works
 * nobody can say what is missing — the move is the same in every lane.
 */
const unreadableNextAction =
  "Check the read failure disclosed at the top of this page, then reload before deciding what evidence exists.";

/**
 * `detail` IS A COUNT LINE, AND IT WAS THE ONE FIELD LEFT UNTOUCHED.
 *
 * Every lane's `detail` is built from the input numbers — "1 acquisition ·
 * latest: 1,180 ingested / 1,089 geocoded", "0 RTP cycles · 0 project reports".
 * The two refusal branches below rewrote the headline, the status, the evidence
 * line and the caveat, and then let that tally through: the board rendered
 * "0 acquisitions · latest: 0 ingested / 0 geocoded" directly ABOVE the sentence
 * "nothing shown here is a count of what exists". Those zeros are the input's
 * default, not a measurement, and printing them is the same false claim the rest
 * of the branch exists to refuse. Overriding `detail` is not cosmetic — the
 * component renders it as the row's own summary line (`row.detail`, immediately
 * above `sourceLabel`/`sourceDetail`), so it is what a scanning reader takes in
 * first.
 */
const NO_COUNTS_DETAIL = {
  unreadable: "Counts unavailable: records could not be read",
  schemaPending: "Counts unavailable: setup pending",
} as const;

function withSourceState(
  row: Omit<ProjectSpineCrosslinkRow, "sourceState" | "sourceLabel" | "sourceDetail">,
  pendingSchema: Partial<Record<ProjectSpineCrosslinkRowId, boolean>>,
  unreadable: Partial<Record<ProjectSpineCrosslinkRowId, boolean>>
): ProjectSpineCrosslinkRow {
  // UNREADABLE IS CHECKED FIRST, AND THE ORDER IS THE POINT. schema_pending is
  // a KNOWN state with one specific operator action — apply a migration. A
  // failed read is UNEXPECTED and names no action at all. Letting the known
  // state win would send an operator to run a migration that is not the
  // problem, and would hide the failure the page's own banner just disclosed.
  if (unreadable[row.id]) {
    return {
      ...row,
      readiness: "attention",
      sourceState: "unreadable",
      sourceLabel: "Read failed",
      sourceDetail: "These records could not be read, so nothing shown here is a count of what exists.",
      statusLabel: "Could not be read",
      headline: `${row.lane} could not be read, so the evidence available for this project is unknown.`,
      detail: NO_COUNTS_DETAIL.unreadable,
      evidence:
        "OpenPlan did not treat this as missing evidence. The read failed, and the available records remain unknown until it succeeds.",
      nextAction: unreadableNextAction,
      caveat:
        "Do not cite these records in any packet until they can be read. Unreadable records are not evidence of an empty result.",
    };
  }

  if (pendingSchema[row.id]) {
    return {
      ...row,
      readiness: "attention",
      sourceState: "schema_pending",
      sourceLabel: "Setup needed",
      sourceDetail: "These records are unavailable until setup or access is restored.",
      statusLabel: "Setup pending",
      headline: `${row.lane} setup is pending. Records cannot be checked yet.`,
      detail: NO_COUNTS_DETAIL.schemaPending,
      evidence:
        "OpenPlan did not treat this as missing evidence. Records are unavailable until setup is complete or access is restored.",
      nextAction: schemaSetupNextAction[row.id],
      caveat:
        "Do not describe these records as empty or complete until setup or access is restored and someone reloads the project.",
    };
  }

  const isEmpty = row.readiness === "missing";

  return {
    ...row,
    sourceState: isEmpty ? "empty" : "linked",
    sourceLabel: isEmpty ? "No evidence yet" : "Evidence visible",
    sourceDetail: isEmpty
      ? "No linked record was found; use the next action as the setup step."
      : "At least one source signal is visible; review caveats before reuse.",
  };
}

function buildBoardState(rows: ProjectSpineCrosslinkRow[]): Pick<
  ProjectSpineCrosslinkSummary,
  "boardState" | "stateHeadline" | "stateDetail" | "stateNextAction" | "schemaPendingLanes" | "unreadableLanes"
> {
  const schemaPendingLanes = rows
    .filter((row) => row.sourceState === "schema_pending")
    .map((row) => row.lane);
  const unreadableLanes = rows.filter((row) => row.sourceState === "unreadable").map((row) => row.lane);

  if (unreadableLanes.length > 0) {
    // Both states can be live at once, and the operator needs to hear both —
    // but the sentence still has to END on the promise the page banner makes,
    // because that promise is what stops an empty lane reading as an answer.
    const alsoPending =
      schemaPendingLanes.length > 0
        ? ` ${schemaPendingLanes.join(", ")} ${schemaPendingLanes.length === 1 ? "is" : "are"} separately waiting for setup.`
        : "";

    return {
      boardState: "unreadable",
      stateHeadline: "Some project records could not be read",
      stateDetail: `${unreadableLanes.join(", ")} ${unreadableLanes.length === 1 ? "is" : "are"} unavailable because the read failed.${alsoPending} Anything that depends on them is shown as unavailable rather than as empty. An empty result here would not mean the records are absent.`,
      stateNextAction:
        "Resolve the read failure named at the top of this page, then reload before deciding which evidence is genuinely absent.",
      schemaPendingLanes,
      unreadableLanes,
    };
  }

  if (schemaPendingLanes.length > 0) {
    return {
      boardState: "schema_pending",
      stateHeadline: "Some project records need setup",
      stateDetail: `${schemaPendingLanes.join(", ")} ${schemaPendingLanes.length === 1 ? "is" : "are"} unavailable right now. Setup is needed before these records can be described as empty.`,
      stateNextAction:
        "Ask an administrator to check setup and access, then reload the project before deciding which evidence is genuinely absent.",
      schemaPendingLanes,
      unreadableLanes,
    };
  }

  if (rows.every((row) => row.readiness === "missing")) {
    return {
      boardState: "empty",
      stateHeadline: "No project outputs are linked yet",
      stateDetail:
        "No outputs are linked yet. Each row names the first step to prepare packet, funding, scenario, engagement, analysis, or aerial evidence for reuse.",
      stateNextAction: rows[0]
        ? `${rows[0].nextAction}`
        : "Attach the first project output, then reload the project.",
      schemaPendingLanes,
      unreadableLanes,
    };
  }

  return {
    boardState: "active",
    stateHeadline: "Review project evidence",
    stateDetail:
      "Each row shows ready evidence, items to review, or setup gaps. Cite sources and retain human review when preparing packets.",
    stateNextAction: "Complete the first recommended action before reusing this project's evidence.",
    schemaPendingLanes,
    unreadableLanes,
  };
}

export function buildProjectSpineCrosslinkSummary(
  input: ProjectSpineCrosslinkInput
): ProjectSpineCrosslinkSummary {
  const reportScope = reportReviewScope(input.reviewedReportCount);
  const missedReview = input.reportRecordCount > 0 && input.reviewedReportCount === 0;
  const reportReviewNeeded = input.reportAttentionCount > 0 || missedReview;
  const rtpReadiness: ProjectSpineCrosslinkReadiness =
    reportReviewNeeded
      ? "attention"
      : input.reportRecordCount > 0 || input.linkedRtpCycleCount > 0
        ? "ready"
        : "missing";

  const scenarioReadiness: ProjectSpineCrosslinkReadiness =
    input.scenarios.scenarioSetCount === 0
      ? "missing"
      : input.scenarios.baselineCount === 0 || input.scenarios.readyAlternativeCount === 0
        ? "attention"
        : "ready";

  const fundingReadiness: ProjectSpineCrosslinkReadiness = !input.funding.hasTargetNeed
    ? "missing"
    : input.funding.unfundedAfterLikelyAmount > 0 || input.funding.awardRiskCount > 0
      ? "attention"
      : "ready";

  const engagementReadiness: ProjectSpineCrosslinkReadiness =
    input.engagement.itemCount === 0
      ? input.engagement.campaignCount > 0 ? "attention" : "missing"
      : input.engagement.handoffReadyCount < input.engagement.itemCount
        ? "attention"
        : "ready";

  const analysisReadiness: ProjectSpineCrosslinkReadiness =
    input.analysis.comparisonBackedReportCount > 0
      ? "ready"
      : input.analysis.recentRunCount > 0
        ? "attention"
        : "missing";

  const safetyReadiness: ProjectSpineCrosslinkReadiness =
    input.safety.ingestCount === 0
      ? "missing"
      : input.safety.latestIssue || input.safety.crashCount === 0
        ? "attention"
        : "ready";

  const aerialReadiness: ProjectSpineCrosslinkReadiness =
    input.aerial.missionCount === 0
      ? "missing"
      : input.aerial.readyPackageCount > 0 && ["partial", "ready"].includes(input.aerial.verificationReadiness)
        ? "ready"
        : "attention";

  /**
   * `attention`, not `ready`, for a drawn area. A hand-drawn shape has extent
   * but no identity: there is no boundary to re-resolve, so no county filter, no
   * jurisdiction rule and no eligibility check downstream can be derived from
   * it. That is a real limitation on what the other lanes can do, and calling it
   * "ready" would hide it.
   */
  const geographyReadiness: ProjectSpineCrosslinkReadiness = input.geography.hasResolvableIdentity
    ? "ready"
    : input.geography.isDrawn || input.geography.isUploaded
      ? "attention"
      : "missing";

  const geographyPlaceName = input.geography.label ?? "this project's study area";

  const pendingSchema = input.pendingSchema ?? {};
  const unreadable = input.unreadable ?? {};

  const baseRows: Array<Omit<ProjectSpineCrosslinkRow, "sourceState" | "sourceLabel" | "sourceDetail">> = [
    {
      id: "geography",
      lane: "Study area",
      readiness: geographyReadiness,
      statusLabel:
        geographyReadiness === "ready"
          ? "Area of record set"
          : geographyReadiness === "attention"
            ? input.geography.isUploaded ? "Uploaded study area" : "Drawn area only"
            : "No study area",
      headline:
        geographyReadiness === "ready"
          // No "below" and no "now": this sentence is also rendered on its own in
          // the "First operator move" aside beside the board, where there is
          // nothing below it, and a reader arriving today has not seen the
          // version of the board where safety did not carry the project — or the
          // version where model validation had to be opened for it by hand.
          ? `${geographyPlaceName} is this project's area of record. A model run opened from this project starts from it, the safety row opens crash retrieval for this project, and this row opens model validation for this project, so the study area does not have to be re-entered there.`
          : geographyReadiness === "attention"
            ? input.geography.isUploaded
              ? `${geographyPlaceName} is saved from an uploaded file. It has an extent but no resolved place identity.`
              : `${geographyPlaceName} was drawn by hand, so it has an extent but no place identity.`
            : input.geography.workspaceFallbackLabel
              ? `No study area is set, so anything that needs one falls back to the workspace's home geography, ${input.geography.workspaceFallbackLabel}.`
              : "No study area is set, and the workspace has no home geography either, so every module will ask for a place each time.",
      detail:
        geographyReadiness === "ready"
          ? "Resolved place: other project tools can retrieve its boundary, county filter and jurisdiction."
          : geographyReadiness === "attention"
            ? input.geography.isUploaded
              ? "Uploaded shape. Its geometry can scope work, but does not establish a county filter, jurisdiction or adopting authority."
              : "Drawn shape: no boundary to re-resolve, so other project tools cannot derive a county filter or jurisdiction rule."
            : "Unset: each module will ask for a place separately, and two of them may be answered differently.",
      evidence:
        "A study area identifies the project's location and scopes the data retrieved by other project tools. It does not establish findings about the place.",
      nextAction:
        geographyReadiness === "ready"
          ? "The area itself needs nothing. Change it only if the project's scope moves. Open model validation from this row to check a model of this study area against real traffic counts."
          : geographyReadiness === "attention"
            ? "Choose the area from search if other project tools need a county or place identity. You can keep the drawn shape if the extent is the point."
            : "Set the study area on the project record so other project tools can use it.",
      caveat:
        "Open the project record before describing its study area as unset or complete. A study area that cannot be read is not a study area that is unset.",
      // Once an area of record exists, the useful move from this row is no
      // longer the identity editor (which sits on this same page) but the one
      // destination that starts from the area and had no row of its own:
      // /county-runs reads `?projectId=` and inherits this study area. Until
      // then the row keeps pointing at the editor that can set one.
      href:
        geographyReadiness === "ready"
          ? laneHrefForProject("/county-runs", input.projectId)
          : "#project-identity",
      actionLabel: geographyReadiness === "ready" ? "Open model validation" : "Open project record",
    },
    {
      id: "rtp_packets",
      lane: "RTP / report packets",
      readiness: rtpReadiness,
      statusLabel:
        rtpReadiness === "attention"
          ? (input.unassessedReportCount ?? 0) > 0 ? "Evidence needs review" : "Packet review needed"
          : rtpReadiness === "ready"
            ? "Packet trail visible"
            : "Not linked yet",
      headline:
        (input.unassessedReportCount ?? 0) > 0
          ? `${reportScope}${counted(input.unassessedReportCount ?? 0, "report")} ${input.unassessedReportCount === 1 ? "has" : "have"} unassessed evidence. Review it before deciding whether to regenerate or reuse packets.`
          : input.reportAttentionCount > 0
          ? `${reportScope}${counted(input.reportAttentionCount, "packet")} ${input.reportAttentionCount === 1 ? "needs" : "need"} refresh, generation, or governance review before reuse.`
          : missedReview
            ? "Review the linked reports before relying on their packets."
            : input.reportRecordCount > 0
              ? "Report packets linked to this project are available."
            : input.linkedRtpCycleCount > 0
              ? "RTP placement exists, but no project-linked report packet is visible yet."
              : "Create or link the first RTP cycle and packet before board-ready reuse.",
      detail: `${counted(input.linkedRtpCycleCount, "RTP cycle")} · ${counted(input.reportRecordCount, "project report")}${input.reviewedReportCount === undefined ? "" : ` linked; ${reportReviewCountLabel(input.reviewedReportCount)}`} · roles ${input.rtpLinks.constrainedCount} constrained / ${input.rtpLinks.illustrativeCount} illustrative / ${input.rtpLinks.candidateCount} candidate`,
      evidence:
        input.reviewedReportCount === 0
          ? "No recent reports were checked for sources or comparisons."
          : input.comparisonBackedReportCount > 0
          ? `${reportScope}${counted(input.comparisonBackedReportCount, "comparison-backed report")} can inform packet review.`
          : input.evidenceBackedReportCount > 0
            ? `${reportScope}${counted(input.evidenceBackedReportCount, "evidence-backed packet")} ${input.evidenceBackedReportCount === 1 ? "carries" : "carry"} source context, but no saved scenario comparison is visible yet.`
            : `${reportScope}no evidence-backed or comparison-backed report packet is visible yet.`,
      nextAction:
        (input.unassessedReportCount ?? 0) > 0
          ? "Review the lead report’s unavailable evidence or missing baseline before deciding whether its packet needs regeneration or can be reused."
          : input.reportAttentionCount > 0
          ? "Refresh, generate, or clear the governance hold on the lead project report before citing it in board, RTP, or public materials."
          : input.reportRecordCount > 0
            ? "Open the lead report and confirm packet freshness, source context, and release review status."
            : input.linkedRtpCycleCount > 0
              ? "Create the first project-linked RTP packet from the visible RTP cycle anchor."
              : "Attach this project to the right RTP cycle, then create the first packet record.",
      caveat: "RTP links show portfolio placement and report reuse paths; they are not adopted policy or board-ready evidence until the packet trail is current and reviewed.",
      href: "#project-reporting",
      actionLabel: "Review packet queue",
    },
    {
      id: "scenario_sets",
      lane: "Scenario sets",
      readiness: scenarioReadiness,
      statusLabel:
        scenarioReadiness === "attention"
          ? "Scenario basis incomplete"
          : scenarioReadiness === "ready"
            ? "Scenario basis visible"
            : "No scenario set",
      headline:
        input.scenarios.scenarioSetCount === 0
          ? "No project-linked scenario set is attached yet."
          : scenarioReadiness === "attention"
            ? "Scenario sets exist, but the baseline/ready-alternative comparison basis is still thin."
            : "Project-linked scenario sets include baseline and ready alternative evidence.",
      detail: [
        input.scenarios.scenarioSetCount && counted(input.scenarios.scenarioSetCount, "scenario set"),
        input.scenarios.activeScenarioSetCount && `${input.scenarios.activeScenarioSetCount} active`,
        input.scenarios.baselineCount && counted(input.scenarios.baselineCount, "baseline"),
        input.scenarios.readyAlternativeCount && counted(input.scenarios.readyAlternativeCount, "ready alternative"),
      ].filter(Boolean).join(" · "),
      evidence:
        input.scenarios.attachedRunCount > 0
          ? `${counted(input.scenarios.attachedRunCount, "attached run")} keep scenario evidence traceable into reports.`
          : "No attached model runs are visible on scenario entries yet.",
      nextAction:
        input.scenarios.scenarioSetCount === 0
          ? "Create the scenario set that defines the baseline-versus-alternative question for this project."
          : scenarioReadiness === "attention"
            ? "Add or mark the baseline and at least one alternative as ready before citing the scenario comparison."
            : "Review the scenario set, then confirm report packets reference the same comparison basis.",
      caveat: "Scenario evidence is planning-support context only; do not treat it as a validated forecast, legal finding, or autonomous prioritization decision.",
      href: laneHrefForProject("/scenarios", input.projectId),
      actionLabel: "Review scenarios",
    },
    {
      id: "funding_profile",
      lane: "Grants / funding profile",
      readiness: fundingReadiness,
      statusLabel:
        fundingReadiness === "attention"
          ? "Funding scan needs review"
          : fundingReadiness === "ready"
            ? input.funding.label
            : "Funding target missing",
      headline: input.funding.hasTargetNeed
        ? input.funding.reason
        : "Add a funding need before treating the project as grant-ready.",
      detail: `${counted(input.funding.awardCount, "award")} · ${counted(input.funding.opportunityCount, "opportunity", "opportunities")} · ${counted(input.funding.reimbursementPacketCount, "reimbursement packet")}`,
      evidence:
        fundingReadiness === "attention"
          ? `${input.funding.gapAtMost ? "At most " : ""}${formatBoardMoney(input.funding.unfundedAfterLikelyAmount)} remains after likely funding, ${GAP_LEAVES_OUT}, with ${counted(input.funding.awardRiskCount, "award risk")}.`
          : "Funding information still requires staff review and does not establish the likelihood of an award.",
      nextAction:
        !input.funding.hasTargetNeed
          ? "Set the funding need and local match target before using this project in RTP or grant tables."
          : fundingReadiness === "attention"
            ? "Resolve the funding gap, award risk, or reimbursement follow-through before reusing the packet funding language."
            : "Confirm source documents and award status before moving funding language into external packets.",
      caveat: "Funding evidence provides current source context only. It is not an award commitment, eligibility opinion, or reimbursement approval.",
      href: laneHrefForProject("/grants", input.projectId, "focusProjectId"),
      actionLabel: "Open Grants",
    },
    {
      id: "engagement_evidence",
      lane: "Engagement evidence",
      readiness: engagementReadiness,
      statusLabel:
        input.engagement.itemCount === 0 && input.engagement.campaignCount > 0
          ? "Report evidence not retained"
          : engagementReadiness === "attention"
            ? "Moderation/handoff pending"
            : engagementReadiness === "ready"
              ? "Handoff evidence ready"
              : "No campaign or report evidence",
      headline:
        input.engagement.itemCount > 0
          ? `${input.engagement.label} engagement is represented in retained report context.`
          : input.engagement.campaignCount > 0
            ? "Campaigns are linked, but no contribution context is retained in a report yet."
            : "No linked campaign or retained report contribution context is available.",
      detail: `${input.engagement.campaignCount} recent linked ${input.engagement.campaignCount === 1 ? "campaign" : "campaigns"}; ${input.engagement.handoffReadyCount}/${input.engagement.itemCount} retained report items ready for handoff`,
      evidence: "Report counts describe retained contribution context, not current campaign intake or public release.",
      nextAction:
        engagementReadiness === "missing"
          ? "Create or attach the engagement campaign that should support this project."
          : input.engagement.itemCount === 0
            ? "Review the linked campaigns and prepare a report with the contributions appropriate for its audience."
            : engagementReadiness === "attention"
              ? "Review contribution status and report scope before preparing a new handoff."
              : "Confirm the retained engagement excerpts remain appropriate for the report that will use them.",
      caveat: "Linked campaigns and retained contributions do not establish representative participation and are not a substitute for adopted outreach findings or public agency response records.",
      href: laneHrefForProject("/engagement", input.projectId),
      actionLabel: "Open engagement",
    },
    {
      id: "analysis_modeling",
      lane: "Analysis / modeling",
      readiness: analysisReadiness,
      statusLabel:
        analysisReadiness === "ready"
          ? "Source context linked"
          : analysisReadiness === "attention"
            ? "Runs need packet linkage"
            : "No analysis link",
      headline:
        missedReview
          ? "Check the linked reports for a scenario comparison."
          : input.analysis.comparisonBackedReportCount > 0
          ? "Scenario comparison evidence is visible through linked report packets."
          : input.analysis.recentRunCount > 0
            ? "Runs exist, but no comparison-backed packet is visible yet."
            : "Add a model run or scenario comparison before citing analysis outputs.",
      detail: input.reviewedReportCount === 0
        ? `${counted(input.analysis.recentRunCount, "recent run")} · ${missedReview ? "no reports checked for comparisons" : "no linked reports"}`
        : `${counted(input.analysis.recentRunCount, "recent run")} · ${counted(input.analysis.comparisonBackedReportCount, "comparison-backed packet")}${reportReviewSuffix(input.reviewedReportCount)}`,
      evidence: "Screening and source context only. No validated behavioral forecast or autonomous model decision is implied.",
      nextAction:
        analysisReadiness === "missing"
          ? "Create the first run in Corridor Analysis (it opens scoped to this project's study area), or attach the model run and scenario comparison this project is allowed to cite."
          : analysisReadiness === "attention"
            ? "Bind the recent run to a scenario entry or comparison-backed report before citing the output."
            : "Open the comparison-backed packet and verify caveats before reusing analysis language.",
      caveat: "Modeling evidence must stay source-cited and supervised; this board does not certify travel behavior forecasts or prioritization outcomes.",
      // With no run yet, "/models?projectId=" lands on an empty catalog. The
      // surface that CREATES a project-linked run is Corridor Analysis, and
      // /explore reads `?projectId=` and inherits this project's study area —
      // so the missing state links the creation surface and the other states
      // link the catalog of what already exists.
      href:
        analysisReadiness === "missing"
          ? laneHrefForProject("/explore", input.projectId)
          : laneHrefForProject("/models", input.projectId),
      actionLabel: analysisReadiness === "missing" ? "Open Corridor Analysis" : "Open models",
    },
    {
      id: "safety_evidence",
      lane: "Safety evidence",
      readiness: safetyReadiness,
      statusLabel:
        safetyReadiness === "ready"
          ? "Crash evidence linked"
          : safetyReadiness === "attention"
            ? "Acquisition needs review"
            : "No crash acquisition",
      headline: input.safety.latestIssue ?? (
        safetyReadiness === "ready"
          ? `${input.safety.crashCount.toLocaleString("en-US")} crashes ingested, ${input.safety.geocodedCount.toLocaleString("en-US")} geocoded on the latest linked acquisition.`
          : safetyReadiness === "attention"
            ? "The latest linked acquisition returned no crash records. Check its coverage state before reading that as zero crashes."
            : "No crash acquisition is linked to this project yet."),
      detail: input.safety.latestIssue
        ? counted(input.safety.ingestCount, "crash data request")
        : `${counted(input.safety.ingestCount, "acquisition")}${
        input.safety.sourceLabel ? ` · ${input.safety.sourceLabel}` : ""
      } · latest: ${input.safety.crashCount.toLocaleString("en-US")} ingested / ${input.safety.geocodedCount.toLocaleString("en-US")} geocoded`,
      evidence: input.safety.latestIssue ? "This request cannot establish how many crashes occurred." :
        input.safety.ingestCount === 0
          ? "No linked acquisition is visible. An empty result is not evidence that no crashes occurred in the study area."
          : input.safety.coverageLabel ??
            "Coverage details for the latest acquisition are not available; open Safety to review the source before citing counts.",
      nextAction: input.safety.latestIssue ? "Open Safety to check request status and coverage before citing crash counts." :
        safetyReadiness === "missing"
          ? "Run a crash acquisition for this project's study area from the Safety module and attach it to this project."
          : safetyReadiness === "attention"
            ? "Open the acquisition and confirm whether the source covers this study area before citing the empty result."
            : "Review the acquisition's coverage and geocoding gap, then reuse the counts in BCA screening or grant evidence with their caveats.",
      caveat:
        "Crash records are reported collisions retrieved from the source agency for screening-level review; ungeocoded crashes are counted but cannot be mapped, and none of this is an adopted safety plan or an engineering study.",
      href: laneHrefForProject("/safety", input.projectId),
      actionLabel: "Open safety",
    },
    {
      id: "aerial_evidence",
      lane: "Aerial evidence",
      readiness: aerialReadiness,
      statusLabel:
        aerialReadiness === "ready"
          ? "Attachment path visible"
          : aerialReadiness === "attention"
            ? "Evidence QA needed"
            : "No aerial evidence",
      headline:
        input.aerial.missionCount > 0
          ? `${counted(input.aerial.missionCount, "mission")} tied to this project; ${counted(input.aerial.readyPackageCount, "package")} ready/shared.`
          : "No aerial mission or package is attached to this project yet.",
      detail: `${counted(input.aerial.activeMissionCount, "active mission")} · verification ${input.aerial.verificationReadiness}`,
      evidence: "Aerial outputs require staff assistance. Attach source context and human review before grant, report, or public use.",
      nextAction:
        aerialReadiness === "missing"
          ? "Attach a mission or evidence package only if aerial context is material to this project."
          : aerialReadiness === "attention"
            ? "Finish package QA and verification before citing aerial evidence."
            : "Confirm the ready package is linked to the report or grant evidence trail that needs it.",
      caveat: "Aerial evidence supports documentation and measurement review; it is not a stamped survey, final engineering record, or autonomous verification.",
      href: laneHrefForProject("/aerial", input.projectId),
      actionLabel: "Open aerial ops",
    },
  ];
  const rows = baseRows.map((row) => withSourceState(row, pendingSchema, unreadable));

  const readyCount = rows.filter((row) => row.readiness === "ready").length;
  const attentionCount = rows.filter((row) => row.readiness === "attention").length;
  const missingCount = rows.filter((row) => row.readiness === "missing").length;
  const emptyCount = rows.filter((row) => row.sourceState === "empty").length;
  const schemaPendingCount = rows.filter((row) => row.sourceState === "schema_pending").length;
  const unreadableCount = rows.filter((row) => row.sourceState === "unreadable").length;
  const leadAction = [...rows].sort((left, right) => byPriority(left) - byPriority(right))[0] ?? rows[0];
  const boardState = buildBoardState(rows);

  return {
    ...boardState,
    readyCount,
    attentionCount,
    missingCount,
    emptyCount,
    schemaPendingCount,
    unreadableCount,
    leadAction,
    rows,
  };
}
