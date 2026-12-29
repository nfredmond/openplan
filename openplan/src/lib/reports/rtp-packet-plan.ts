/**
 * What a regional plan's board packet printed, set beside the plan as it is now.
 *
 * The plan's own row does not move when a chapter, a cost line or a project
 * link is saved, so one timestamp cannot say whether a packet is out of date.
 * The generator stores `planRecord` with each packet, and every page judges the
 * packet through `compareRtpPacketWithPlan`. A packet made before that record
 * existed is compared by the counts it saved and by when each row last changed.
 */
import { comparableFundingText, readComparableFunding } from "@/lib/grants/award-handoff";
import { roundCurrencyAmount } from "@/lib/invoicing/invoice-records";
import { hashFrozenRecord } from "@/lib/land-use-plans/versioning";
import { formatMoney } from "@/lib/money/format";
import { amountsLeftOut, GAP_LEAVES_OUT, type PortfolioFundingSnapshot } from "@/lib/projects/funding";
import { rtpSectionTitle, titleize, type getRtpPacketPresetAlignment } from "@/lib/reports/catalog";
import {
  currentRtpSavedLabel,
  formatRtpChapterStatusLabel,
  formatRtpCycleStatusLabel,
  formatRtpDate,
  formatRtpPortfolioRoleLabel,
  type RtpCycleReadinessSummary,
  type RtpCycleWorkflowSummary,
  type RtpPublicReviewSummary,
} from "@/lib/rtp/catalog";
import type {
  RtpExportCampaign,
  RtpExportChapter,
  RtpExportCycle,
  RtpExportNormalizedLinkedProject,
  RtpExportSectionKey,
} from "@/lib/rtp/export";
import type { RtpFinancialLineInput, RtpHorizonBandInput } from "@/lib/rtp/fiscal-constraint";

const PLAN_RECORD_SCHEMA = "openplan.rtp-packet-plan.v1";

/** One record as the packet printed it. Long text is kept as a fingerprint. */
type PlanRow = { id: string; name: string; values: Record<string, string | null>; changedAt?: string | null };

export const RTP_PLAN_GROUPS = ["plan", "chapters", "periods", "financialLines", "projects", "campaigns"] as const;
export type RtpPlanGroup = (typeof RTP_PLAN_GROUPS)[number];

/** Null for a group that could not be read. */
export type RtpPlanRows = Record<RtpPlanGroup, PlanRow[] | null>;

type Changed = { updated_at?: string | null; updatedAt?: string | null };

/** The same words for one plan at two times, whichever read supplied the rows. */
export function buildRtpPlanRows(input: {
  cycle: (RtpExportCycle & { financial_basis_year?: number | null; annual_inflation_rate?: number | string | null }) | null;
  chapters: Array<RtpExportChapter & Changed> | null;
  horizonBands: Array<RtpHorizonBandInput & Changed> | null;
  financialLines: Array<RtpFinancialLineInput & Changed> | null;
  linkedProjects: Array<RtpExportNormalizedLinkedProject & Changed> | null;
  campaigns: Array<RtpExportCampaign & Changed> | null;
}): RtpPlanRows {
  const { cycle } = input;
  return {
    plan: cycle && [row(cycle.id, cycle.title, cycle, {
      title: cycle.title,
      status: cycle.status,
      area: cycle.geography_label,
      firstYear: cycle.horizon_start_year,
      lastYear: cycle.horizon_end_year,
      summary: fingerprint(cycle.summary),
      adoptionDate: cycle.adoption_target_date,
      reviewOpens: cycle.public_review_open_at,
      reviewCloses: cycle.public_review_close_at,
      basisYear: cycle.financial_basis_year,
      inflation: number(cycle.annual_inflation_rate),
    })],
    chapters: input.chapters && input.chapters.map((chapter) => row(chapter.id, chapter.title, chapter, {
      title: chapter.title,
      status: chapter.status,
      order: chapter.sort_order,
      text: fingerprint(chapter.summary, chapter.content_markdown),
    })),
    periods: input.horizonBands && input.horizonBands.map((band) => row(band.id, band.label, band, {
      name: band.label,
      firstYear: band.startYear,
      lastYear: band.endYear,
      escalation: band.escalationTargetYear,
      basis: band.costEstimateBasis,
    })),
    financialLines: input.financialLines && input.financialLines.map((line) => row(line.id, line.sourceName, line, {
      name: line.sourceName,
      kind: line.entryKind,
      amount: number(line.amount),
      basisYear: line.amountBasisYear,
      period: line.horizonBandId,
    })),
    projects: input.linkedProjects && input.linkedProjects.map((link) => row(link.id, link.project?.name ?? "Unnamed project", link, {
      name: link.project?.name,
      role: link.portfolio_role,
      amount: number(link.estimated_cost),
      basisYear: link.cost_basis_year,
      period: link.horizon_band_id,
      status: link.project?.status,
      notes: fingerprint(link.priority_rationale, link.priority_scores, link.project?.summary),
    })),
    campaigns: input.campaigns && input.campaigns.map((campaign) => row(campaign.id, campaign.title, campaign, {
      title: campaign.title,
      status: campaign.status,
      kind: campaign.engagement_type,
      summary: fingerprint(campaign.summary),
      chapter: campaign.rtp_cycle_chapter_id,
    })),
  };
}

/** What the generator stores, so a later page can say what changed. */
export function buildRtpPacketPlanRecord(input: Parameters<typeof buildRtpPlanRows>[0]) {
  return { schema: PLAN_RECORD_SCHEMA, ...buildRtpPlanRows(input) };
}

function row(id: string, name: string, source: Changed, values: Record<string, string | number | null | undefined>): PlanRow {
  const changedAt = source.updated_at ?? source.updatedAt;
  return {
    id,
    name: name.trim() || "Untitled",
    ...(changedAt ? { changedAt } : {}),
    // An empty field and a missing one print the same.
    values: Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value === undefined || value === null || value === "" ? null : String(value)])),
  };
}

function number(value: number | string | null | undefined): number | null {
  return value === null || value === undefined || value === "" || !Number.isFinite(Number(value)) ? null : Number(value);
}

/** Null when there is nothing to print, so an empty text and a missing one agree. */
function fingerprint(...parts: unknown[]): string | null {
  const filled = parts.map((part) => (typeof part === "string" ? part.trim() || null : part ?? null));
  return filled.some((part) => part !== null) ? hashFrozenRecord(filled) : null;
}

/** The plan and packet setup as they are now. Null means that read failed. */
export type RtpLivePlan = {
  rows: RtpPlanRows;
  cycleUpdatedAt: string | null;
  sectionKeys: string[] | null;
  preset: ReturnType<typeof getRtpPacketPresetAlignment> | null;
  readiness: RtpCycleReadinessSummary | null;
  workflow: RtpCycleWorkflowSummary | null;
  publicReview: RtpPublicReviewSummary | null;
  campaignCounts: { wholePlan: number; oneChapter: number } | null;
  comments: { pending: number; flagged: number; approved: number; ready: number } | null;
  funding: PortfolioFundingSnapshot | null;
};

export type RtpPacketChange = { label: string; status: "unchanged" | "updated" | "count_changed"; detail: string };

export type RtpPacketComparison = {
  items: RtpPacketChange[];
  /** What changed, in the words a planner uses for it. */
  changedLabels: string[];
  /** Part of the plan could not be read, so "no changes" cannot be said. */
  unread: boolean;
  /** The packet kept no plan record, so rows were compared by when they last changed. */
  byDate: boolean;
};

type Field = {
  key: string;
  label: string;
  /** Absent for values a planner would not recognise. The change is then named without them. */
  show?: (value: string) => string;
  /** The packet sections that print it. Absent when every packet does. */
  sections?: RtpExportSectionKey[];
};

const same = (value: string) => value;
const money = (value: string) => formatMoney(value, { precision: "auto" });
const DATED: RtpExportSectionKey[] = ["cycle_overview", "adoption_readiness"];
const COSTED: RtpExportSectionKey[] = ["financial_element", "project_lists"];
const LISTED: RtpExportSectionKey[] = ["project_lists", "portfolio_posture"];
const CONSULTED: RtpExportSectionKey[] = ["engagement_posture"];

const GROUPS: Record<RtpPlanGroup, { label: string; sections?: RtpExportSectionKey[]; fields: Field[] }> = {
  plan: {
    label: "Plan details",
    fields: [
      { key: "title", label: "title", show: same },
      { key: "status", label: "status", show: formatRtpCycleStatusLabel },
      { key: "area", label: "area", show: same },
      { key: "firstYear", label: "first year", show: same },
      { key: "lastYear", label: "last year", show: same },
      { key: "summary", label: "summary", sections: ["cycle_overview"] },
      { key: "adoptionDate", label: "adoption date", show: formatRtpDate, sections: DATED },
      { key: "reviewOpens", label: "public review opening", sections: DATED },
      { key: "reviewCloses", label: "public review closing", sections: DATED },
      { key: "basisYear", label: "cost basis year", show: same, sections: ["financial_element"] },
      { key: "inflation", label: "inflation rate", sections: ["financial_element"] },
    ],
  },
  chapters: {
    label: "Chapters",
    fields: [
      { key: "title", label: "title", show: same, sections: ["chapter_digest", "adoption_readiness"] },
      { key: "status", label: "status", show: formatRtpChapterStatusLabel },
      { key: "text", label: "text", sections: ["chapter_digest"] },
      { key: "order", label: "order", sections: ["chapter_digest"] },
    ],
  },
  periods: {
    label: "Plan periods",
    sections: COSTED,
    fields: [
      { key: "name", label: "name", show: same },
      { key: "firstYear", label: "first year", show: same },
      { key: "lastYear", label: "last year", show: same },
      { key: "escalation", label: "cost escalation year", show: same, sections: ["financial_element"] },
      { key: "basis", label: "cost method", sections: ["financial_element"] },
    ],
  },
  financialLines: {
    label: "Financial lines",
    sections: ["financial_element"],
    fields: [
      { key: "name", label: "name", show: same },
      { key: "kind", label: "type" },
      { key: "amount", label: "amount", show: money },
      { key: "basisYear", label: "basis year", show: same },
      { key: "period", label: "period" },
    ],
  },
  projects: {
    label: "Linked projects",
    fields: [
      { key: "name", label: "name", show: same, sections: [...LISTED, "financial_element"] },
      { key: "role", label: "role", show: formatRtpPortfolioRoleLabel, sections: [...LISTED, "financial_element"] },
      { key: "amount", label: "cost", show: money, sections: COSTED },
      { key: "basisYear", label: "basis year", show: same, sections: COSTED },
      { key: "period", label: "period", sections: COSTED },
      { key: "status", label: "status", show: titleize, sections: ["portfolio_posture"] },
      { key: "notes", label: "description or priority notes", sections: ["portfolio_posture"] },
    ],
  },
  campaigns: {
    label: "Engagement campaigns",
    fields: [
      { key: "title", label: "title", show: same, sections: CONSULTED },
      { key: "status", label: "status", show: titleize, sections: CONSULTED },
      { key: "kind", label: "type", sections: CONSULTED },
      { key: "summary", label: "summary", sections: CONSULTED },
      { key: "chapter", label: "chapter", sections: [...CONSULTED, "chapter_digest"] },
    ],
  },
};

type Printed = (sections: RtpExportSectionKey[] | undefined) => boolean;

/** Every page asks this one question of a packet, so no two pages can disagree. */
export function compareRtpPacketWithPlan(input: {
  metadata: Record<string, unknown> | null | undefined;
  generatedAt: string | null | undefined;
  live: RtpLivePlan;
}): RtpPacketComparison {
  const { live } = input;
  const source = record(input.metadata?.sourceContext) ?? {};
  const saved = readPlanRecord(source.planRecord);
  const savedSectionKeys = Array.isArray(source.enabledSectionKeys)
    ? source.enabledSectionKeys.filter((key): key is string => typeof key === "string" && key.trim().length > 0)
    : [];
  // A packet with no section list printed every section.
  const printed: Printed = (sections) => !saved || !sections || savedSectionKeys.length === 0
    || sections.some((key) => savedSectionKeys.includes(key));

  const items: Array<RtpPacketChange | null> = saved
    ? RTP_PLAN_GROUPS.flatMap((group) => compareGroup(group, saved[group], live.rows[group], printed))
    : compareSavedCounts(source, live, input.generatedAt);
  if (printed(["engagement_posture"])) {
    items.push(
      compareCount("Pending comments", savedNumber(source.engagementPendingCommentCount), live.comments?.pending),
      compareCount("Ready comments", savedNumber(source.engagementReadyCommentCount), live.comments?.ready),
    );
  }
  if (printed(["comment_response"])) {
    items.push(compareCount("Approved comments", savedNumber(source.engagementApprovedCommentCount), live.comments?.approved));
  }
  items.push(compareSections(savedSectionKeys, live.sectionKeys));
  if (printed(["portfolio_posture"])) {
    items.push(compareFunding(readSavedPortfolioFunding(source.rtpFundingSnapshot), live.funding));
  }

  const shown = items.filter((item): item is RtpPacketChange => item !== null);
  return {
    items: shown,
    changedLabels: shown.filter((item) => item.status !== "unchanged").map((item) => item.label),
    unread: RTP_PLAN_GROUPS.some((group) => live.rows[group] === null && printed(GROUPS[group].sections))
      || live.sectionKeys === null
      || (live.comments === null && printed(["engagement_posture", "comment_response"]))
      || (live.funding === null && printed(["portfolio_posture"])),
    byDate: !saved,
  };
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

/** Older packets saved totals with floating-point remainders. To the cent they equal today's totals. */
function savedNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? roundCurrencyAmount(value) : null;
}

/** A record with a missing group is not one this rule can read, so the packet is compared by date. */
function readPlanRecord(value: unknown): Record<RtpPlanGroup, PlanRow[]> | null {
  const stored = record(value);
  return stored?.schema === PLAN_RECORD_SCHEMA && RTP_PLAN_GROUPS.every((group) => Array.isArray(stored[group]))
    ? (stored as Record<RtpPlanGroup, PlanRow[]>)
    : null;
}

function compareGroup(group: RtpPlanGroup, saved: PlanRow[], live: PlanRow[] | null, printed: Printed): RtpPacketChange[] {
  const { label, sections, fields } = GROUPS[group];
  if (live === null || !printed(sections)) return [];
  const shownFields = fields.filter((field) => printed(field.sections));
  const savedById = new Map(saved.map((entry) => [entry.id, entry]));
  const liveIds = new Set(live.map((entry) => entry.id));

  const changed = live.flatMap((now) => {
    const before = savedById.get(now.id);
    const parts = before ? shownFields.flatMap((field) => describeField(field, before.values[field.key] ?? null, now.values[field.key] ?? null)) : [];
    return parts.length ? [{ name: now.name, detail: parts.join(", ") }] : [];
  });
  const named = (entry: PlanRow) => (entry.values.amount && shownFields.some((field) => field.key === "amount")
    ? `${entry.name}, ${money(entry.values.amount)}`
    : entry.name);
  const added = live.filter((entry) => !savedById.has(entry.id));
  const removed = saved.filter((entry) => !liveIds.has(entry.id));

  if (!changed.length && !added.length && !removed.length) {
    return [{ label, status: "unchanged", detail: group === "plan" ? "Nothing changed." : `Still ${live.length}. Nothing changed.` }];
  }
  if (group === "plan") return [{ label, status: "updated", detail: sentence(changed[0]?.detail ?? "A different plan") }];
  if (group === "chapters") {
    // A chapter is named on its own, because it is what the planner goes back to read.
    return [
      ...changed.map((entry) => ({ label: entry.name, status: "updated" as const, detail: sentence(entry.detail) })),
      ...added.map((entry) => ({ label: entry.name, status: "updated" as const, detail: "Added to the plan." })),
      ...removed.map((entry) => ({ label: entry.name, status: "updated" as const, detail: "Removed from the plan." })),
    ];
  }
  return [{ label, status: "updated", detail: [
    removed.length ? `Removed: ${listNames(removed.map(named))}.` : "",
    added.length ? `Added: ${listNames(added.map(named))}.` : "",
    changed.length ? `Changed: ${listNames(changed.map((entry) => `${entry.name} (${entry.detail})`))}.` : "",
  ].filter(Boolean).join(" ") }];
}

function describeField(field: Field, before: string | null, now: string | null): string[] {
  if (before === now) return [];
  if (!field.show) return [`${field.label} changed`];
  return [`${field.label} from ${before === null ? "not set" : field.show(before)} to ${now === null ? "not set" : field.show(now)}`];
}

function sentence(value: string) {
  return `${value.charAt(0).toUpperCase()}${value.slice(1)}.`;
}

const NAMES_LISTED = 8;
function listNames(names: string[]) {
  return names.length > NAMES_LISTED
    ? `${names.slice(0, NAMES_LISTED).join("; ")}; and ${names.length - NAMES_LISTED} more`
    : names.join("; ");
}

/** An older packet: the counts and verdicts it saved, then any row changed since. */
function compareSavedCounts(source: Record<string, unknown>, live: RtpLivePlan, generatedAt: string | null | undefined) {
  const { chapters, projects, campaigns } = live.rows;
  const count = (key: string) => savedNumber(source[key]);
  const withStatus = (status: string) => chapters?.filter((chapter) => chapter.values.status === status).length;
  const savedPreset = record(source.packetPresetAlignment);
  const presetText = (stage: unknown, aligned: unknown) =>
    text(stage) && typeof aligned === "boolean" ? `${stage}:${aligned}` : null;
  const savedPresetCode = presetText(savedPreset?.presetStage, savedPreset?.aligned);
  const presetChanged = savedPresetCode && live.preset && savedPresetCode !== presetText(live.preset.presetStage, live.preset.aligned);
  return [
    compareCount("Chapters in scope", count("chapterCount"), chapters?.length),
    compareCount("Review-ready chapters", count("chapterReadyForReviewCount"), withStatus("ready_for_review")),
    compareCount("Complete chapters", count("chapterCompleteCount"), withStatus("complete")),
    compareCount("Linked projects", count("linkedProjectCount"), projects?.length),
    compareCount("Engagement targets", count("engagementCampaignCount"), campaigns?.length),
    compareCount("Cycle review targets", count("cycleLevelCampaignCount"), live.campaignCounts?.wholePlan),
    compareCount("Chapter review targets", count("chapterLevelCampaignCount"), live.campaignCounts?.oneChapter),
    compareLabel("Readiness", source.readiness, live.readiness?.label),
    compareLabel("Workflow", source.workflow, live.workflow?.label),
    compareLabel("Public review", source.publicReviewSummary, live.publicReview?.label),
    presetChanged
      ? { label: "Packet layout", status: "updated" as const, detail: "The layout for this plan's stage is not the one this packet used." }
      : null,
    ...RTP_PLAN_GROUPS.flatMap((group) => rowsChangedSince(group, live.rows[group], generatedAt)),
  ];
}

function rowsChangedSince(group: RtpPlanGroup, rows: PlanRow[] | null, generatedAt: string | null | undefined): RtpPacketChange[] {
  const madeAt = Date.parse(generatedAt ?? "");
  const later = (rows ?? []).filter((entry) => Date.parse(entry.changedAt ?? "") > madeAt);
  if (!later.length) return [];
  const byDate = "Saved after this packet was made. Compared by date.";
  if (group === "chapters") return later.map((entry) => ({ label: entry.name, status: "updated", detail: byDate }));
  return [{ label: GROUPS[group].label, status: "updated",
    detail: group === "plan" ? byDate : `${byDate} ${listNames(later.map((entry) => entry.name))}.` }];
}

/** A missing historical count or a failed live read cannot establish a change. */
function compareCount(label: string, saved: number | null, live: number | null | undefined): RtpPacketChange | null {
  if (saved === null || live === null || live === undefined) return null;
  return saved === live
    ? { label, status: "unchanged", detail: `Still ${live}.` }
    : { label, status: "count_changed", detail: `Generated with ${saved}, current source is ${live}.` };
}

/** These older packets kept a label and no code, so the label is read in today's words first. */
function compareLabel(label: string, savedVerdict: unknown, live: string | null | undefined): RtpPacketChange | null {
  const saved = currentRtpSavedLabel(text(record(savedVerdict)?.label));
  if (!saved || !live) return null;
  return saved === live
    ? { label, status: "unchanged", detail: `Still ${live}.` }
    : { label, status: "updated", detail: `Generated as ${saved}. Current source is ${live}.` };
}

function compareSections(saved: string[], live: string[] | null): RtpPacketChange | null {
  if (live === null || (!saved.length && !live.length)) return null;
  const names = (keys: string[]) => [...new Set(keys)].sort().map((key) => rtpSectionTitle(key)).join(", ") || "none";
  const [before, now] = [names(saved), names(live)];
  return before === now
    ? { label: "Sections", status: "unchanged", detail: "Same sections as the saved file." }
    : { label: "Sections", status: "updated", detail: `Generated with ${before}. Current sections: ${now}.` };
}

/** Amounts and counts decide. The wording that describes them is not a change to the plan. */
function compareFunding(saved: PortfolioFundingSnapshot | null, live: PortfolioFundingSnapshot | null): RtpPacketChange | null {
  if (!saved || !live) return null;
  const label = "Project funding";
  // Amounts print as money. An amount that is not assessed is the same unknown on both sides.
  const amount = (value: number | null | undefined) =>
    typeof value === "number" && Number.isFinite(value) ? formatMoney(value, { precision: "auto" }) : null;
  const gap = (snapshot: PortfolioFundingSnapshot) => {
    const uncovered = amount(snapshot.unfundedAfterLikelyAmount);
    return uncovered && snapshot.gapAtMost ? `at most ${uncovered}` : uncovered;
  };
  // Awards with managed terms carry their ceiling here and no assessed dollars above.
  const recorded = (snapshot: PortfolioFundingSnapshot, field: "ceiling" | "match") =>
    snapshot.comparableFunding ? comparableFundingText(snapshot.comparableFunding, field) : "none";
  const fields = [
    ["Linked projects", saved.linkedProjectCount, live.linkedProjectCount],
    ["Funded projects", saved.fundedProjectCount, live.fundedProjectCount],
    ["Likely covered", saved.likelyCoveredProjectCount, live.likelyCoveredProjectCount],
    ["Awarded", amount(saved.committedFundingAmount), amount(live.committedFundingAmount)],
    [`Uncovered, ${GAP_LEAVES_OUT}`, gap(saved), gap(live)],
    ["Outstanding reimbursement", amount(saved.outstandingReimbursementAmount), amount(live.outstandingReimbursementAmount)],
    // The packet says in words where reimbursement stands, and these two amounts decide the words.
    ["Reimbursement paid", amount(saved.paidReimbursementAmount), amount(live.paidReimbursementAmount)],
    ["Awarded and not invoiced", amount(saved.uninvoicedAwardAmount), amount(live.uninvoicedAwardAmount)],
    ["Recorded award ceilings", recorded(saved, "ceiling"), recorded(live, "ceiling")],
    ["Recorded match", recorded(saved, "match"), recorded(live, "match")],
  ] as const;
  const differences = fields.filter(([, before, after]) => before !== after)
    .map(([name, before, after]) => `${name}: ${before ?? "unknown"} to ${after ?? "unknown"}.`).join(" ");
  const gapsChanged = saved.gapProjectCount !== live.gapProjectCount;
  if (!differences && !gapsChanged) {
    return { label, status: "unchanged", detail: `Still ${live.label}. ${live.reimbursementLabel}.` };
  }
  const describe = (snapshot: PortfolioFundingSnapshot) =>
    `${snapshot.label} with ${snapshot.gapAtMost ? "at most " : ""}${snapshot.gapProjectCount} gap project${snapshot.gapProjectCount === 1 ? "" : "s"}`;
  return {
    label,
    status: "updated",
    detail: describe(saved) === describe(live)
      ? differences
      : `Generated as ${describe(saved)}. The current source is ${describe(live)}. ${differences}`.trim(),
  };
}

/** The funding summary a packet saved, with anything it did not save left unknown. */
export function readSavedPortfolioFunding(
  value: unknown
): PortfolioFundingSnapshot | null {
  const stored = record(value);
  if (!stored) {
    return null;
  }

  return {
    comparableFunding: readComparableFunding(stored.comparableFunding),
    capturedAt: text(stored.capturedAt),
    latestSourceUpdatedAt: text(stored.latestSourceUpdatedAt),
    linkedProjectCount: savedNumber(stored.linkedProjectCount) ?? 0,
    trackedProjectCount: savedNumber(stored.trackedProjectCount) ?? 0,
    fundedProjectCount: savedNumber(stored.fundedProjectCount) ?? 0,
    likelyCoveredProjectCount:
      savedNumber(stored.likelyCoveredProjectCount) ?? 0,
    gapProjectCount: savedNumber(stored.gapProjectCount) ?? 0,
    committedFundingAmount:
      savedNumber(stored.committedFundingAmount),
    likelyFundingAmount: savedNumber(stored.likelyFundingAmount),
    totalPotentialFundingAmount:
      savedNumber(stored.totalPotentialFundingAmount),
    unfundedAfterLikelyAmount:
      savedNumber(stored.unfundedAfterLikelyAmount),
    ...amountsLeftOut({
      pursuedWithoutAmountCount: savedNumber(stored.pursuedWithoutAmountCount) ?? 0,
      gapAtMost: stored.gapAtMost === true,
      possibleGapProjectCount: savedNumber(stored.possibleGapProjectCount) ?? 0,
      gapWithoutAmountCount: savedNumber(stored.gapWithoutAmountCount) ?? 0,
    }),
    paidReimbursementAmount:
      savedNumber(stored.paidReimbursementAmount),
    outstandingReimbursementAmount:
      savedNumber(stored.outstandingReimbursementAmount),
    uninvoicedAwardAmount:
      savedNumber(stored.uninvoicedAwardAmount),
    awardRiskCount: savedNumber(stored.awardRiskCount) ?? 0,
    label: text(stored.label) ?? "Unknown funding posture",
    reason:
      text(stored.reason) ??
      "No RTP funding posture was captured on this packet artifact.",
    reimbursementLabel:
      text(stored.reimbursementLabel) ??
      "Unknown reimbursement posture",
    reimbursementReason:
      text(stored.reimbursementReason) ??
      "No RTP reimbursement posture was captured on this packet artifact.",
  };
}
