/**
 * The "Safety action plan" draft section of a report.
 *
 * Built from three things only: the crash summary of the report's selected
 * acquisition, the high-injury network ranked from it, and the countermeasures
 * a planner attached to its segments. Code writes every number; no model is
 * involved. Every figure carries its source line, and the section lists the
 * action plan components it does not cover so nothing reads as complete.
 *
 * Storage is the report's own metadata, beside the acquisition selection it
 * depends on. No table or column is added.
 */

import type { SafetyCrashEvidence } from "@/lib/safety/crash-evidence";
import { counted } from "@/lib/text/words";
import {
  describeHighInjuryNetworkCoverage,
  describeHighInjuryNetworkMethod,
  describeHighInjuryNetworkUnavailable,
  describeHighInjuryNetworkYears,
  highInjuryNetworkMeasureLabel,
  type HighInjuryNetwork,
} from "@/lib/safety/high-injury-network";
import {
  COUNTERMEASURE_CRASH_TYPE_LABELS,
  countermeasureLabel,
  countermeasureListStatusDetail,
  describeCountermeasureSource,
  getSafetyCountermeasure,
} from "@/lib/safety/countermeasures";
import { buildPacketSafetyEvidence, type PacketSafetyFigure } from "./safety-evidence-section";

export const REPORT_SAFETY_ACTION_PLAN_VERSION = "openplan.report_safety_action_plan.v1";
export const SAFETY_ACTION_PLAN_SECTION_TITLE = "Safety action plan (draft)";
export const SAFETY_ACTION_PLAN_MAX_ATTACHMENTS = 50;
export const SAFETY_ACTION_PLAN_MAX_COUNTERMEASURES_PER_SEGMENT = 10;

const SEGMENT_ID_PATTERN = /^(?:road:[A-Za-z0-9_.:-]{1,200}|grid:-?\d{1,9}:-?\d{1,9})$/;

export type SafetyActionPlanAttachment = {
  segmentId: string;
  /** The segment's label when it was attached, kept so a stale id still reads. */
  segmentLabel: string;
  countermeasureIds: string[];
};

export type ReportSafetyActionPlan = {
  ingestId: string;
  attachments: SafetyActionPlanAttachment[];
};

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Keep only well-formed attachments to known countermeasures. */
export function normalizeSafetyActionPlanAttachments(value: unknown): SafetyActionPlanAttachment[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.flatMap((candidate) => {
    const row = record(candidate);
    const segmentId = typeof row?.segmentId === "string" ? row.segmentId : "";
    const segmentLabel = typeof row?.segmentLabel === "string" ? row.segmentLabel.trim().slice(0, 200) : "";
    if (!SEGMENT_ID_PATTERN.test(segmentId) || !segmentLabel || seen.has(segmentId)) return [];
    const ids = Array.isArray(row?.countermeasureIds) ? row.countermeasureIds : [];
    const countermeasureIds = Array.from(new Set(
      ids.filter((id): id is string => typeof id === "string" && getSafetyCountermeasure(id) !== null),
    )).slice(0, SAFETY_ACTION_PLAN_MAX_COUNTERMEASURES_PER_SEGMENT);
    if (countermeasureIds.length === 0) return [];
    seen.add(segmentId);
    return [{ segmentId, segmentLabel, countermeasureIds }];
  }).slice(0, SAFETY_ACTION_PLAN_MAX_ATTACHMENTS);
}

/** Read the plan a planner saved into this report, or null when none was saved. */
export function readReportSafetyActionPlan(metadata: unknown): ReportSafetyActionPlan | null {
  const plan = record(record(metadata)?.safetyActionPlan);
  if (!plan || typeof plan.ingestId !== "string" || !plan.ingestId) return null;
  return { ingestId: plan.ingestId, attachments: normalizeSafetyActionPlanAttachments(plan.attachments) };
}

/** Preserve unrelated report metadata while replacing the saved plan. */
export function writeReportSafetyActionPlan(
  metadata: unknown,
  plan: ReportSafetyActionPlan,
): Record<string, unknown> {
  return {
    ...(record(metadata) ?? {}),
    safetyActionPlanVersion: REPORT_SAFETY_ACTION_PLAN_VERSION,
    safetyActionPlan: {
      ingestId: plan.ingestId,
      attachments: normalizeSafetyActionPlanAttachments(plan.attachments),
    },
  };
}

/** Where the component list below comes from. */
export const SS4A_ACTION_PLAN_COMPONENT_SOURCE = {
  label: "U.S. DOT, Safe Streets and Roads for All, Comprehensive Safety Action Plans",
  url: "https://www.transportation.gov/grants/ss4a/comprehensive-safety-action-plans",
  retrievedOn: "2026-10-13",
  note: "Component names follow the FY25 and FY26 notices as summarized by search results on the retrieval date. [VERIFY] against the current notice of funding opportunity.",
} as const;

export type ActionPlanComponentCoverage = {
  component: string;
  status: "not_covered" | "partial";
  gap: string;
};

/**
 * What this draft does and does not cover. No component is marked covered:
 * the partial ones are partial on purpose, and saying more would overstate
 * the draft.
 */
export const SAFETY_ACTION_PLAN_COMPONENT_COVERAGE: readonly ActionPlanComponentCoverage[] = [
  {
    component: "Leadership commitment and goal setting",
    status: "not_covered",
    gap: "No public commitment, target date, or reduction goal is recorded here.",
  },
  {
    component: "Planning structure",
    status: "not_covered",
    gap: "No committee or oversight body is recorded here.",
  },
  {
    component: "Safety analysis",
    status: "partial",
    gap: "Has the crash summary and high-injury network. Lacks a systemic risk analysis, trends over time, and crash factor review.",
  },
  {
    component: "Engagement and collaboration",
    status: "not_covered",
    gap: "No public or partner engagement is drawn into this draft.",
  },
  {
    component: "Equity analysis",
    status: "not_covered",
    gap: "Earlier SS4A notices named equity as its own component [VERIFY]. The burden screen in this report is screening context, not an equity analysis.",
  },
  {
    component: "Policy and process changes",
    status: "not_covered",
    gap: "No review of current policies or standards is included.",
  },
  {
    component: "Strategy and project selections",
    status: "partial",
    gap: "Has countermeasures attached to ranked segments. Lacks a prioritized project list, costs, and time ranges.",
  },
  {
    component: "Progress and transparency",
    status: "not_covered",
    gap: "No progress measures or public reporting method is set.",
  },
];

/**
 * The component list for one saved plan.
 *
 * The constant above describes a plan that has a crash summary, a ranked
 * network and attached countermeasures. A plan with no attachments (common
 * where no fatal or serious-injury crash fell in the window) must not claim it
 * "has countermeasures attached", and a plan whose crash summary and network
 * both failed to read must not claim it "has the crash summary". Engagement
 * is partly covered only when the project's lead campaign has approved
 * comments or an approved staff review; it is never covered.
 */
function safetyActionPlanComponentCoverage(input: {
  hasCrashSummary: boolean;
  hasNetwork: boolean;
  hasTreatments: boolean;
  engagement: SafetyActionPlanEngagementInput | null;
}): ActionPlanComponentCoverage[] {
  return SAFETY_ACTION_PLAN_COMPONENT_COVERAGE.map((entry) => {
    if (entry.component === "Engagement and collaboration" && input.engagement) {
      const { campaignTitle, approvedComments, approvedStaffReview } = input.engagement;
      const received = [
        ...(approvedComments !== null && approvedComments > 0 ? [counted(approvedComments, "approved public comment")] : []),
        ...(approvedStaffReview ? ["an approved staff review of public input"] : []),
      ];
      if (received.length > 0) {
        return {
          component: entry.component,
          status: "partial",
          gap: `Has ${received.join(" and ")} from "${campaignTitle}". Lacks partner and agency collaboration records and a documented engagement process.`,
        };
      }
    }
    if (entry.component === "Strategy and project selections" && !input.hasTreatments) {
      return {
        component: entry.component,
        status: "not_covered",
        gap: "No countermeasure is attached to a ranked segment. Lacks a prioritized project list, costs, and time ranges.",
      };
    }
    if (entry.component === "Safety analysis" && !input.hasCrashSummary && !input.hasNetwork) {
      return {
        component: entry.component,
        status: "not_covered",
        gap: "Neither the crash summary nor the high-injury network could be read for this plan. Also lacks a systemic risk analysis, trends over time, and crash factor review.",
      };
    }
    return { ...entry };
  });
}

/** What the project's lead campaign holds, for the engagement component only. */
export type SafetyActionPlanEngagementInput = {
  campaignTitle: string;
  /** Null when the count could not be read. */
  approvedComments: number | null;
  approvedStaffReview: boolean;
};

export type SafetyActionPlanNetworkRow = {
  rank: number;
  tied: boolean;
  segmentId: string;
  label: string;
  lengthMiles: number | null;
  crashCount: number;
  fatalCrashCount: number;
  seriousInjuryCrashCount: number | null;
  crashesPerMile: number | null;
  countermeasureNames: string[];
};

export type SafetyActionPlanTreatment = {
  segmentId: string;
  segmentLabel: string;
  /** Null when the segment is no longer in the ranked list. */
  rank: number | null;
  countermeasures: Array<{
    name: string;
    addresses: string;
    crashTypes: string[];
    sourceUrl: string;
    cmfNote: string;
    /**
     * Present only for an item FHWA removed from its list. Absent in snapshots
     * frozen before this field existed, which keep their own text.
     */
    listStatus?: string;
  }>;
};

export type SafetyActionPlanSectionDraft = {
  title: string;
  crashSummary:
    | { kind: "present"; sourceLabel: string; years: string; figures: PacketSafetyFigure[]; caveats: string[]; sourceLine: string }
    | { kind: "absent"; reason: string };
  network:
    | {
        kind: "computed";
        measureLabel: string;
        method: string;
        coverage: string;
        years: string;
        sourceLine: string;
        rows: SafetyActionPlanNetworkRow[];
      }
    | { kind: "unavailable"; reason: string };
  treatments: SafetyActionPlanTreatment[];
  countermeasureSourceLine: string;
  components: readonly ActionPlanComponentCoverage[];
  componentSourceLine: string;
  draftNotice: string;
};

/**
 * Build the draft section. `evidence` null means the crash summary could not be
 * read; `network` undefined means it was not computed for this packet. Both
 * render as stated absences, never as zeros.
 */
export function buildSafetyActionPlanSection(input: {
  plan: ReportSafetyActionPlan;
  evidence: SafetyCrashEvidence | null;
  network: HighInjuryNetwork | undefined;
  /** The lead campaign's approved input. Absent or null leaves engagement not covered. */
  engagement?: SafetyActionPlanEngagementInput | null;
}): SafetyActionPlanSectionDraft {
  const { plan, evidence, network } = input;
  const sourceLabel = evidence?.sourceLabel ?? "Crash source not recorded";

  const builtEvidence = evidence ? buildPacketSafetyEvidence([evidence]) : null;
  const acquisition = builtEvidence?.kind === "present" ? builtEvidence.acquisitions[0] : null;
  const crashSummary: SafetyActionPlanSectionDraft["crashSummary"] = acquisition && evidence
    ? {
        kind: "present",
        sourceLabel: acquisition.sourceLabel,
        years: acquisition.years,
        figures: acquisition.figures,
        caveats: acquisition.caveats,
        sourceLine: `Source: ${evidence.citationText}`,
      }
    : {
        kind: "absent",
        reason: "The crash summary for this plan's acquisition could not be read. That is a failed read, not a finding that no crashes occurred.",
      };

  const attachmentBySegment = new Map(plan.attachments.map((attachment) => [attachment.segmentId, attachment]));
  const countermeasureNames = (ids: readonly string[]) =>
    ids.flatMap((id) => {
      const entry = getSafetyCountermeasure(id);
      return entry ? [countermeasureLabel(entry)] : [];
    });

  let networkSection: SafetyActionPlanSectionDraft["network"];
  const rankBySegment = new Map<string, number>();
  if (!network) {
    networkSection = { kind: "unavailable", reason: "The high-injury network was not computed for this report." };
  } else if (network.status === "unavailable") {
    networkSection = { kind: "unavailable", reason: describeHighInjuryNetworkUnavailable(network.reason) };
  } else {
    for (const segment of network.segments) rankBySegment.set(segment.id, segment.rank);
    const roads = network.roadSources.length > 0 ? ` Road lines: ${network.roadSources.join("; ")}.` : "";
    networkSection = {
      kind: "computed",
      measureLabel: highInjuryNetworkMeasureLabel(network.basis, network.method),
      method: describeHighInjuryNetworkMethod(network.method, network.parameters),
      coverage: describeHighInjuryNetworkCoverage(network),
      years: describeHighInjuryNetworkYears(network.years),
      sourceLine: `Source: ${sourceLabel}. ${describeHighInjuryNetworkYears(network.years)}.${roads}`,
      rows: network.segments.map((segment) => ({
        rank: segment.rank,
        tied: segment.tied,
        segmentId: segment.id,
        label: segment.label,
        lengthMiles: segment.lengthMiles,
        crashCount: segment.crashCount,
        fatalCrashCount: segment.fatalCrashCount,
        seriousInjuryCrashCount: segment.seriousInjuryCrashCount,
        crashesPerMile: segment.crashesPerMile,
        countermeasureNames: countermeasureNames(attachmentBySegment.get(segment.id)?.countermeasureIds ?? []),
      })),
    };
  }

  const treatments: SafetyActionPlanTreatment[] = plan.attachments.map((attachment) => ({
    segmentId: attachment.segmentId,
    segmentLabel: attachment.segmentLabel,
    rank: rankBySegment.get(attachment.segmentId) ?? null,
    countermeasures: attachment.countermeasureIds.flatMap((id) => {
      const entry = getSafetyCountermeasure(id);
      if (!entry) return [];
      // Left out, not undefined, for an item on the list: the snapshot hash
      // refuses undefined values.
      const listStatus = countermeasureListStatusDetail(entry);
      return [{
        name: entry.name,
        addresses: entry.addresses,
        crashTypes: entry.crashTypes.map((type) => COUNTERMEASURE_CRASH_TYPE_LABELS[type]),
        sourceUrl: entry.sourceUrl,
        cmfNote: entry.cmf
          ? `CMF ${entry.cmf.value} for ${entry.cmf.appliesTo} (CMF Clearinghouse ID ${entry.cmf.cmfId}, ${entry.cmf.url})`
          : entry.cmfNote ?? "[VERIFY] No crash modification factor cited.",
        ...(listStatus ? { listStatus } : {}),
      }];
    }),
  }));

  return {
    title: SAFETY_ACTION_PLAN_SECTION_TITLE,
    crashSummary,
    network: networkSection,
    treatments,
    countermeasureSourceLine: describeCountermeasureSource({
      ids: plan.attachments.flatMap((attachment) => attachment.countermeasureIds),
    }),
    components: safetyActionPlanComponentCoverage({
      hasCrashSummary: crashSummary.kind === "present",
      hasNetwork: networkSection.kind === "computed",
      hasTreatments: treatments.some((treatment) => treatment.countermeasures.length > 0),
      engagement: input.engagement ?? null,
    }),
    componentSourceLine: `Source: ${SS4A_ACTION_PLAN_COMPONENT_SOURCE.label}, ${SS4A_ACTION_PLAN_COMPONENT_SOURCE.url}. Retrieved ${SS4A_ACTION_PLAN_COMPONENT_SOURCE.retrievedOn}. ${SS4A_ACTION_PLAN_COMPONENT_SOURCE.note}`,
    draftNotice: "This is a draft section for staff review. It is not an adopted safety action plan, and several required components are missing below.",
  };
}
