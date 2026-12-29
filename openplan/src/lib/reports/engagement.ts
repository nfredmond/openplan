import { hasPrivateEngagementMetadata } from "@/lib/engagement/comment-matrix";
import { summarizeEngagementItems } from "@/lib/engagement/summary";
import type { HotspotAnalysis } from "@/lib/engagement/hotspots";
import type { ReportEngagementTrace } from "@/lib/reports/engagement-trace";
import type { CampaignRepresentativeness } from "@/lib/engagement/representativeness";
import {
  DEMOGRAPHICS_SCREENING_CAVEAT,
  type DemographicsSummary,
  type SelfReportedDemographicsSource,
} from "@/lib/engagement/demographics";
import {
  buildJointRepresentativeness,
  jointReadingIsPresentable,
  type JointRepresentativeness,
} from "@/lib/engagement/joint-representativeness";
import {
  ENGAGEMENT_NARRATIVE_CAVEAT,
  parseStoredEngagementSynthesis,
  type EngagementSynthesisEvidence,
} from "@/lib/grants/engagement-evidence";
import {
  isNarrativeExportable,
  parseStoredNarrativeGrounding,
  stripFactCitationTokens,
} from "@/lib/grants/narrative-grounding";

export type ReportEngagementCampaignRecord = {
  id: string;
  title: string;
  summary: string | null;
  status: string;
  engagement_type: string;
  share_token: string | null;
  updated_at: string;
};

export type ReportEngagementCategoryRecord = {
  id: string;
  label: string;
  slug: string | null;
  description: string | null;
  sort_order: number | null;
  created_at: string | null;
  updated_at: string | null;
};

export type ReportEngagementItemRecord = {
  id: string;
  campaign_id: string;
  category_id: string | null;
  /** Read so the comment-to-decision trace can name an approved contribution a response answers. */
  title?: string | null;
  /** The comment's words. Only an approved comment's are ever carried into a report. */
  body?: string | null;
  status: string | null;
  source_type: string | null;
  /** Set on a reply. A reply is printed only when the comment it answers may be. */
  parent_item_id?: string | null;
  /** Carries staff's private marking. Approval is not consent to print a private item. */
  metadata_json?: Record<string, unknown> | null;
  latitude: number | null;
  longitude: number | null;
  moderation_notes: string | null;
  created_at: string | null;
  updated_at: string | null;
};

/** The most approved comments one report prints. The count of all of them is always printed. */
export const REPORT_APPROVED_COMMENT_LIMIT = 100;

type ReportApprovedComments = {
  /** Counts only. Never carry the text of an internal note. */
  staffNoteCount?: number;
  /** Every approved comment from a resident that has words. Private items and staff notes are not counted. */
  total: number;
  /** How many of them are in `groups`: the newest, up to the limit. */
  printed: number;
  /**
   * In category order, uncategorized last. Newest first inside a group. `total`
   * is every comment in the category, so a heading never passes the printed
   * few off as all of them. A category whose comments are all older than the
   * newest printed stays, with none listed.
   */
  groups: Array<{ label: string; total: number; comments: Array<{ id: string; title: string | null; body: string }> }>;
};

export type ReportEngagementSummary = {
  campaign: ReportEngagementCampaignRecord;
  counts: ReturnType<typeof summarizeEngagementItems>;
  categories: ReportEngagementCategoryRecord[];
  /**
   * What people said, in their words: approved comments only. Absent when the
   * caller did not read comment text, so a report prints nothing rather than
   * "no approved comments".
   */
  approvedComments?: ReportApprovedComments;
  /** Screening-grade spatial hotspots (E3), when computed by the caller. */
  hotspots: HotspotAnalysis | null;
  /** Cached spatial representativeness screening (E5b), when present. */
  representativeness: CampaignRepresentativeness | null;
  /**
   * k-anonymized self-reported respondent demographics (E5a), when the caller
   * actually loaded them. Null whenever the caller did not read them, the
   * campaign never collected them, the read failed, or nobody answered — a
   * report may not assert "no demographics were collected" on any of those.
   */
  selfReported: ReportEngagementSelfReported | null;
  /**
   * The joint reading across E5a and E5b (E5c), present only when there is
   * something honest to say. Null when the caller never loaded the self-reported
   * side, so an unwired report path stays silent instead of half-claiming.
   */
  joint: JointRepresentativeness | null;
  /** Cached E1 comment synthesis (themes/sentiment + export-gated narrative). */
  synthesis: ReportEngagementSynthesis | null;
  /**
   * Published responses, the contributions they answer, their staff review
   * theme and linked decisions. `not_loaded` renders nothing: a caller that did
   * not read them may not say there are none.
   */
  trace: ReportEngagementTrace;
};

/**
 * The self-reported aggregate as it travels into a report artifact.
 *
 * WHY A SEPARATE TYPE RATHER THAN THE `DemographicsSummary` ITSELF. A report is
 * an export path, and from there the counts get quoted into narrative prose. A
 * k-anonymized aggregate that arrives somewhere without its suppression note
 * reads as a complete census of respondents, which is exactly the laundering
 * this repo forbids — the note is part of the number, not a UI decoration around
 * it. Both string fields are REQUIRED here and are written by
 * `buildReportEngagementSelfReported` from the shared constants, never taken
 * from the caller, so there is no shape of this record that carries counts
 * without carrying why they are incomplete.
 */
export type ReportEngagementSelfReported = {
  /** Respondents who shared any demographics — the only published denominator. */
  respondentsWithDemographics: number;
  dimensions: DemographicsSummary["dimensions"];
  /** True when at least one cell was collapsed into the `suppressed` bucket. */
  hasSuppressed: boolean;
  /** Always present: what suppression did to these counts. */
  suppressionNote: string;
  /** Always present: DEMOGRAPHICS_SCREENING_CAVEAT, verbatim. */
  caveat: string;
};

const SUPPRESSION_NOTE_APPLIED =
  "k-anonymized: categories with fewer than five respondents are collapsed into a suppressed bucket, and a residual under five is dropped entirely. These counts therefore do not sum to the respondent total, and the number behind any one question is not published.";

const SUPPRESSION_NOTE_NONE_APPLIED =
  "k-anonymized: any category with fewer than five respondents would have been suppressed. None were on this campaign, but the counts still describe only the respondents who chose to answer.";

/**
 * Shape the k-anon aggregate for report carriage, or return null when there is
 * nothing publishable. Returns null for every non-`loaded` state as well, so a
 * report path that has not been wired to read demographics carries silence
 * rather than a claim that none exist.
 */
export function buildReportEngagementSelfReported(
  source: SelfReportedDemographicsSource
): ReportEngagementSelfReported | null {
  if (source.state !== "loaded" || !source.summary.hasAny) {
    return null;
  }

  return {
    respondentsWithDemographics: source.summary.respondentsWithDemographics,
    dimensions: source.summary.dimensions,
    hasSuppressed: source.summary.hasSuppressed,
    suppressionNote: source.summary.hasSuppressed ? SUPPRESSION_NOTE_APPLIED : SUPPRESSION_NOTE_NONE_APPLIED,
    caveat: DEMOGRAPHICS_SCREENING_CAVEAT,
  };
}

export type ReportEngagementSynthesis = EngagementSynthesisEvidence & {
  /**
   * Token-stripped narrative prose, present ONLY when the stored grounding
   * passes `isNarrativeExportable` (every sentence grounded AND the
   * faithfulness belt ran). A report artifact is an export path, so a
   * narrative with flagged sentences — or a pre-belt legacy row — is withheld
   * here and left to operator review on the campaign page.
   */
  narrative: string | null;
  /** True when a narrative exists in the cache but the export gate refused it. */
  narrativeWithheld: boolean;
  caveat: string;
};

/**
 * Parse a stored `ai_synthesis_json` for report rendering: headline fields via
 * the shared defensive parser, plus the export-gated narrative.
 */
export function buildReportEngagementSynthesis(value: unknown): ReportEngagementSynthesis | null {
  const headline = parseStoredEngagementSynthesis(value);
  if (!headline) {
    return null;
  }

  const record = value as Record<string, unknown>;
  const rawNarrative = typeof record.narrative === "string" ? record.narrative.trim() : "";
  const grounding = parseStoredNarrativeGrounding(record.grounding);
  const exportable = Boolean(rawNarrative) && grounding !== null && isNarrativeExportable(grounding);
  const strippedNarrative = exportable ? stripFactCitationTokens(rawNarrative) : "";

  return {
    ...headline,
    narrative: strippedNarrative || null,
    narrativeWithheld: Boolean(rawNarrative) && !strippedNarrative,
    caveat:
      typeof record.caveat === "string" && record.caveat.trim()
        ? record.caveat
        : ENGAGEMENT_NARRATIVE_CAVEAT,
  };
}

export type ReportEngagementHandoffCountsSnapshot = {
  totalItems: number;
  readyForHandoffCount: number;
  actionableCount: number;
  uncategorizedItems: number;
};

export type ReportEngagementHandoffCampaignSnapshot = {
  id: string;
  projectId: string | null;
  title: string;
  summary: string | null;
  status: string | null;
  engagementType: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

export type ReportEngagementHandoffProvenance = {
  origin: "engagement_campaign_handoff";
  reason: string;
  capturedAt: string;
  campaign: ReportEngagementHandoffCampaignSnapshot;
  counts: ReportEngagementHandoffCountsSnapshot;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asNullableString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function buildEngagementHandoffProvenance(input: {
  capturedAt: string;
  campaign: ReportEngagementHandoffCampaignSnapshot;
  counts: ReportEngagementHandoffCountsSnapshot;
}): ReportEngagementHandoffProvenance {
  return {
    origin: "engagement_campaign_handoff",
    reason:
      "Created from an engagement campaign to preserve handoff-ready public input context for project reporting.",
    capturedAt: input.capturedAt,
    campaign: input.campaign,
    counts: input.counts,
  };
}

export function extractEngagementCampaignId(
  sections: Array<{ section_key: string; enabled: boolean; config_json: Record<string, unknown> | null }>
) {
  const provenance = extractEngagementHandoffProvenance(sections);
  if (provenance) {
    return provenance.campaign.id;
  }

  const engagementSection = sections.find(
    (section) => section.enabled && section.section_key === "engagement_summary"
  );
  const campaignId = engagementSection?.config_json?.campaignId;
  return typeof campaignId === "string" ? campaignId : null;
}

export function extractEngagementHandoffProvenance(
  sections: Array<{ section_key: string; enabled: boolean; config_json: Record<string, unknown> | null }>
): ReportEngagementHandoffProvenance | null {
  const sourceSection = sections.find((section) => {
    if (!section.enabled) {
      return false;
    }

    const provenance = asRecord(section.config_json?.provenance);
    return (
      (section.section_key === "engagement_summary" || section.section_key === "status_snapshot") &&
      provenance?.origin === "engagement_campaign_handoff"
    );
  });

  const provenance = asRecord(sourceSection?.config_json?.provenance);
  const campaign = asRecord(provenance?.campaign);
  const counts = asRecord(provenance?.counts);
  const totalItems = asNumber(counts?.totalItems);
  const readyForHandoffCount = asNumber(counts?.readyForHandoffCount);
  const actionableCount = asNumber(counts?.actionableCount);
  const uncategorizedItems = asNumber(counts?.uncategorizedItems);

  if (
    !provenance ||
    provenance.origin !== "engagement_campaign_handoff" ||
    !campaign ||
    typeof campaign.id !== "string" ||
    typeof campaign.title !== "string" ||
    !counts ||
    totalItems === null ||
    readyForHandoffCount === null ||
    actionableCount === null ||
    uncategorizedItems === null
  ) {
    return null;
  }

  return {
    origin: "engagement_campaign_handoff",
    reason:
      asNullableString(provenance.reason) ??
      "Created from an engagement campaign to preserve handoff-ready public input context for project reporting.",
    capturedAt: asNullableString(provenance.capturedAt) ?? "",
    campaign: {
      id: campaign.id,
      projectId: asNullableString(campaign.projectId),
      title: campaign.title,
      summary: asNullableString(campaign.summary),
      status: asNullableString(campaign.status),
      engagementType: asNullableString(campaign.engagementType),
      createdAt: asNullableString(campaign.createdAt),
      updatedAt: asNullableString(campaign.updatedAt),
    },
    counts: {
      totalItems,
      readyForHandoffCount,
      actionableCount,
      uncategorizedItems,
    },
  };
}

const UNCATEGORIZED_COMMENTS_LABEL = "No category";

/** Approved, and not marked private. The rule the public page uses for a comment and for the comment a reply answers. */
function isApprovedForRelease(item: ReportEngagementItemRecord): boolean {
  return item.status === "approved" && !hasPrivateEngagementMetadata(item.metadata_json);
}

/**
 * Whether an approved item is something a resident said that a report may
 * print. Staff approve their own records too, so approval alone is not enough:
 *
 * - an item marked private stays out, whatever its status;
 * - an item with the staff source, or none, is a staff note. "Internal" is the
 *   entry form's default, and printing it under what residents said puts
 *   staff's words in a resident's mouth. A comment taken at a meeting or sent
 *   by email is a resident's and stays;
 * - a reply stays out unless the comment it answers is itself approved, not
 *   private and not a reply.
 */
function isReportableComment(
  item: ReportEngagementItemRecord,
  itemById: ReadonlyMap<string, ReportEngagementItemRecord>
): boolean {
  if (!isApprovedForRelease(item)) return false;
  const source = (item.source_type ?? "").trim();
  if (source === "" || source === "internal") return false;
  if (!item.parent_item_id) return true;
  const parent = itemById.get(item.parent_item_id);
  return (
    parent !== undefined &&
    parent.campaign_id === item.campaign_id &&
    !parent.parent_item_id &&
    isApprovedForRelease(parent)
  );
}

/**
 * The approved comments a report prints. Pending, flagged and rejected
 * comments, private items and staff notes never leave this function, so no
 * later step can print their words.
 * Undefined when any approved item came without its text, its private marking
 * or its parent: the caller did not read them, and a list built without them
 * could be partial or could print a private note.
 */
function buildReportApprovedComments(
  categories: ReadonlyArray<Pick<ReportEngagementCategoryRecord, "id" | "label">>,
  items: ReadonlyArray<ReportEngagementItemRecord>
): ReportApprovedComments | undefined {
  const approved = items.filter((item) => item.status === "approved");
  if (
    approved.some(
      (item) => typeof item.body !== "string" || item.metadata_json === undefined || item.parent_item_id === undefined
    )
  ) {
    return undefined;
  }

  const itemById = new Map(items.map((item) => [item.id, item]));
  const withWords = approved
    .filter((item) => isReportableComment(item, itemById) && (item.body as string).trim())
    .sort(
      (left, right) =>
        (right.created_at ?? "").localeCompare(left.created_at ?? "") || left.id.localeCompare(right.id)
    );
  const newest = withWords.slice(0, REPORT_APPROVED_COMMENT_LIMIT);
  const known = new Set(categories.map((category) => category.id));
  const groupOf = (item: ReportEngagementItemRecord) =>
    item.category_id && known.has(item.category_id) ? item.category_id : null;
  const groups = [...categories.map((category) => ({ id: category.id as string | null, label: category.label })), { id: null, label: UNCATEGORIZED_COMMENTS_LABEL }]
    .map((group) => ({
      label: group.label,
      total: withWords.filter((item) => groupOf(item) === group.id).length,
      comments: newest
        .filter((item) => groupOf(item) === group.id)
        .map((item) => ({ id: item.id, title: item.title?.trim() || null, body: (item.body as string).trim() })),
    }))
    .filter((group) => group.total > 0);

  const staffNoteCount = approved.filter(item => item.source_type?.trim() === "internal").length;
  return { total: withWords.length, printed: newest.length, groups, staffNoteCount };
}

export function buildReportEngagementSummary({
  campaign,
  categories,
  items,
  hotspots = null,
  representativeness = null,
  selfReported = { state: "not_loaded" },
  synthesis = null,
  trace = { state: "not_loaded" },
}: {
  campaign: ReportEngagementCampaignRecord | null;
  categories: ReportEngagementCategoryRecord[];
  items: ReportEngagementItemRecord[];
  hotspots?: HotspotAnalysis | null;
  representativeness?: CampaignRepresentativeness | null;
  /**
   * Defaults to `not_loaded` because a caller that has not been wired to read
   * the k-anon aggregate must produce silence, not the assertion that a campaign
   * collected nothing. Pass a real state to make the self-reported side travel.
   */
  selfReported?: SelfReportedDemographicsSource;
  synthesis?: ReportEngagementSynthesis | null;
  trace?: ReportEngagementTrace;
}): ReportEngagementSummary | null {
  if (!campaign) {
    return null;
  }

  // The joint reading is derived HERE rather than accepted from the caller, so
  // a report can never carry a self-reported figure that was compared against a
  // different baseline than the one printed beside it.
  const joint =
    selfReported.state === "not_loaded"
      ? null
      : buildJointRepresentativeness({ ecological: representativeness, selfReported });

  return {
    campaign,
    counts: summarizeEngagementItems(categories, items),
    categories,
    approvedComments: buildReportApprovedComments(categories, items),
    hotspots,
    representativeness,
    selfReported: buildReportEngagementSelfReported(selfReported),
    joint: joint && jointReadingIsPresentable(joint) ? joint : null,
    synthesis,
    trace,
  };
}

export function collectReportIdsLinkedToEngagementCampaign(
  sections: Array<{
    report_id: string;
    section_key: string;
    enabled: boolean;
    config_json: Record<string, unknown> | null;
  }>,
  campaignId: string
) {
  const sectionsByReport = new Map<
    string,
    Array<{ section_key: string; enabled: boolean; config_json: Record<string, unknown> | null }>
  >();

  for (const section of sections) {
    const existing = sectionsByReport.get(section.report_id) ?? [];
    existing.push({
      section_key: section.section_key,
      enabled: section.enabled,
      config_json: section.config_json,
    });
    sectionsByReport.set(section.report_id, existing);
  }

  return new Set(
    [...sectionsByReport.entries()]
      .filter(([, reportSections]) => extractEngagementCampaignId(reportSections) === campaignId)
      .map(([reportId]) => reportId)
  );
}
