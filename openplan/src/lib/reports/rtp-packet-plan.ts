/** The renderer supplies the ordered fragments. Only their fingerprints and short labels leave the server. */
import { z } from "zod";
import { comparableFundingText, readComparableFunding } from "@/lib/grants/award-handoff";
import { roundCurrencyAmount } from "@/lib/invoicing/invoice-records";
import { hashFrozenRecord as digest } from "@/lib/land-use-plans/versioning";
import { formatMoney } from "@/lib/money/format";
import { amountsLeftOut, type PortfolioFundingSnapshot } from "@/lib/projects/funding";
import type { getRtpPacketPresetAlignment } from "@/lib/reports/catalog";
import { currentRtpSavedLabel, type RtpCycleReadinessSummary, type RtpCycleWorkflowSummary, type RtpPublicReviewSummary } from "@/lib/rtp/catalog";
import {
  buildRtpExportParts, packetCountMarkup, packetHeader, resolveEnabledSectionKeys, resolvePrintedSections,
  type RtpExportHtmlInput,
} from "@/lib/rtp/export";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const fact = z.object({ label: z.string(), digest: hash });
const schema = z.object({
  schema: z.literal("openplan.rtp-packet-plan.v2"),
  groups: z.record(z.string(), fact.extend({ rows: z.array(fact) })),
  chapters: z.record(z.string(), z.object({ revision: z.string().nullable(), digest: hash })),
  commentRevision: hash.nullable(),
  commentText: hash.nullable(),
  unavailable: z.array(z.string()),
});
type PacketRecord = z.infer<typeof schema>;
type Fact = z.infer<typeof fact>;
type Groups = PacketRecord["groups"];
type ChapterText = PacketRecord["chapters"];
export type PacketKey = keyof typeof labels;
const labels = {
  header: "Plan details", counts: "Plan counts", sections: "Sections",
  cycle_overview: "Plan summary and dates", chapter_digest: "Chapters", project_lists: "Project lists",
  portfolio_posture: "Project priorities and funding", engagement_posture: "Engagement campaigns",
  financial_element: "Financial lines and totals", comment_response: "Public comments and responses",
  adoption_readiness: "Adoption checklist", appendix_references: "Plan update date", traffic_modeling: "Traffic modeling",
};

export function readPacketRecord(source: Record<string, unknown> | null) {
  return schema.safeParse(source?.planRecord).data ?? null;
}

export function savedSections(source: Record<string, unknown> | null) {
  const keys = source?.enabledSectionKeys;
  return Array.isArray(keys) && keys.every((k) => typeof k === "string" && k.trim()) ? keys as string[] : null;
}

function group(key: PacketKey, value: unknown, rows: Fact[] = []) {
  return { label: labels[key], digest: digest(value), rows };
}

function layout(keys: string[]) {
  return group("sections", resolvePrintedSections(resolveEnabledSectionKeys(keys)));
}

/** Once per cycle, even when several reports print different subsets of this plan. */
export function buildRtpPacketPlanRecord(
  input: RtpExportHtmlInput, cached?: ChapterText, unavailable: string[] = []
): PacketRecord {
  const { cycle, chapters, linkedProjects, campaigns } = input;
  const rows = new Map<string, Fact[]>();
  const text: ChapterText = Object.create(null);
  const revisions: Array<[string, string | null]> = [];
  const bodies: string[] = [];
  const parts = buildRtpExportParts(input, {
    chapterText(chapter, html) {
      const revision = chapter.updated_at ?? null;
      const prior = cached?.[chapter.id];
      const value = revision && prior?.revision === revision ? prior : { revision, digest: digest(html) };
      text[chapter.id] = value;
      return value.digest;
    },
    commentText(id, revision, html) {
      revisions.push([id, revision]);
      bodies.push(html);
      // The public text and the response are checked independently. A moderation
      // edit can invalidate the text witness without hiding a newly published reply.
      return "";
    },
    row(key, label, html) {
      if (!rows.has(key)) rows.set(key, []);
      rows.get(key)!.push({ label: label.slice(0, 140), digest: digest(html) });
    },
  });
  const groups: Groups = {
    header: group("header", packetHeader(cycle, parts.documentTitle)),
    counts: group("counts", packetCountMarkup(parts.stats, chapters, linkedProjects, campaigns)),
    sections: layout(parts.enabledSectionKeys),
  };
  for (const { key } of parts.printedSections) groups[key] = group(key, parts.bodies[key], rows.get(key));
  return {
    schema: "openplan.rtp-packet-plan.v2", groups, chapters: text, unavailable,
    commentRevision: revisions.every(([, stamp]) => stamp && Number.isFinite(Date.parse(stamp))) ? digest(revisions) : null,
    commentText: cached ? null : digest(bodies),
  };
}

export function reportFacts(
  base: PacketRecord, cycle: RtpExportHtmlInput["cycle"], title: string | null,
  keys: string[], modeling: string | null, unavailable: string[]
): PacketRecord {
  return { ...base, unavailable, groups: {
    ...base.groups, header: group("header", packetHeader(cycle, title?.trim() || cycle.title)),
    sections: layout(keys), ...(modeling === null ? {} : { traffic_modeling: group("traffic_modeling", modeling) }),
  } };
}

type HistoricalRow = { name: string; changedAt?: string | null; status?: string };
type RtpPlanRows = Record<"plan" | "chapters" | "projects" | "campaigns" | "periods" | "financialLines", HistoricalRow[] | null>;

/** The plan and packet setup as they are now. Null means that read failed. */
export type RtpLivePlan = {
  rows: RtpPlanRows;
  facts?: PacketRecord;
  cycleUpdatedAt: string | null;
  sectionKeys: string[] | null;
  preset: ReturnType<typeof getRtpPacketPresetAlignment> | null;
  readiness: RtpCycleReadinessSummary | null;
  workflow: RtpCycleWorkflowSummary | null;
  publicReview: RtpPublicReviewSummary | null;
  campaignCounts: { wholePlan: number; oneChapter: number } | null;
  comments: { pending: number; approved: number; ready: number } | null;
  funding: PortfolioFundingSnapshot | null;
};

export type RtpPacketChange = { label: string; status: "unchanged" | "updated" | "count_changed"; detail: string };

export type RtpPacketComparison = {
  items: RtpPacketChange[];
  /** What changed, in the words a planner uses for it. */
  changedLabels: string[];
  /** Part of the plan could not be read, so "no changes" cannot be said. */
  unread: boolean;
  unchecked: string[];
  /** The packet kept no plan record, so rows were compared by when they last changed. */
  byDate: boolean;
};

function changedRows(before: Fact[], after: Fact[]) {
  const unmatched = (a: Fact[], b: Fact[]) => {
    const left = new Map<string, number>();
    for (const item of b) left.set(item.digest, (left.get(item.digest) ?? 0) + 1);
    return a.filter((item) => {
      const count = left.get(item.digest) ?? 0;
      left.set(item.digest, count - 1);
      return count < 1;
    }).map((item) => item.label);
  };
  const removed = unmatched(before, after);
  const added = unmatched(after, before);
  const both = new Set(removed.filter((name) => added.includes(name)));
  const describe = (verb: string, names: string[]) => names.length
    ? verb + ": " + names.slice(0, 6).join(", ") + (names.length > 6 ? " and " + (names.length - 6) + " more" : "") + "." : "";
  return [
    describe("Changed", [...both]), describe("Removed", removed.filter((name) => !both.has(name))),
    describe("Added", added.filter((name) => !both.has(name))),
  ].filter(Boolean).join(" ");
}

export function compareRtpPacketWithPlan(input: {
  metadata: Record<string, unknown> | null | undefined;
  generatedAt: string | null | undefined;
  live: RtpLivePlan;
}): RtpPacketComparison {
  const { live } = input;
  const source = record(input.metadata?.sourceContext) ?? {};
  const saved = readPacketRecord(source);
  const keys = savedSections(source);
  const items: RtpPacketChange[] = [];
  const missing = new Set<string>();
  const changed = (label: string, detail: string) => items.push({ label, status: "updated", detail });
  if (!keys || !live.sectionKeys) missing.add("Sections");
  if (keys && live.sectionKeys && layout(keys).digest !== layout(live.sectionKeys).digest) {
    changed("Sections", "The sections or their order changed.");
  } else if (!saved && keys && live.sectionKeys) {
    items.push({ label: "Sections", status: "unchanged", detail: "Same sections as the saved file." });
  }
  if (saved && keys && live.facts) {
    const now = live.facts;
    const printed = resolvePrintedSections(resolveEnabledSectionKeys(keys));
    const required: PacketKey[] = ["header", "counts", "sections", ...printed.map(({ key }) => key)];
    for (const key of required) {
      const a = saved.groups[key], b = now.groups[key];
      if (!a || !b || saved.unavailable.includes(key) || now.unavailable.includes(key)) {
        missing.add(labels[key]);
        continue;
      }
      if (key === "sections") {
        if (a.digest !== layout(keys).digest) missing.add(labels[key]);
        continue;
      }
      if (key === "comment_response" && (!saved.commentText || !saved.commentRevision ||
        saved.commentRevision !== now.commentRevision)) missing.add("Public comment text");
      if (a.digest !== b.digest) {
        const detail = changedRows(a.rows, b.rows);
        changed(labels[key], detail || "The printed content or order changed.");
      } else if (key !== "comment_response" || !missing.has("Public comment text")) {
        items.push({ label: labels[key], status: "unchanged", detail: "No change found." });
      }
    }
  } else if (source.planRecord !== undefined) {
    missing.add("Saved packet details");
  } else {
    missing.add("The older file has no complete record of the plan");
    const printed = new Set(keys ? resolveEnabledSectionKeys(keys) : []);
    const { chapters, projects, campaigns } = live.rows;
    const count = (label: string, field: string, value?: number) => {
      const check = compareCount(label, savedNumber(source[field]), value);
      if (check) items.push(check);
    };
    count("Chapters in scope", "chapterCount", chapters?.length);
    count("Linked projects", "linkedProjectCount", projects?.length);
    count("Engagement targets", "engagementCampaignCount", campaigns?.length);
    if (printed.has("chapter_digest")) {
      count("Review-ready chapters", "chapterReadyForReviewCount", chapters?.filter((c) => c.status === "ready_for_review").length);
      count("Complete chapters", "chapterCompleteCount", chapters?.filter((c) => c.status === "complete").length);
    } else {
      const complete = savedNumber(source.chapterCompleteCount);
      const ready = savedNumber(source.chapterReadyForReviewCount);
      const combined = compareCount("Chapters complete or ready",
        complete === null || ready === null ? null : complete + ready,
        chapters?.filter((c) => c.status === "complete" || c.status === "ready_for_review").length);
      if (combined) items.push(combined);
    }
    if (printed.has("engagement_posture")) {
      const verdict = compareLabel("Public review", source.publicReviewSummary, live.publicReview?.label);
      if (verdict) items.push(verdict);
      count("Pending comments", "engagementPendingCommentCount", live.comments?.pending);
      count("Ready comments", "engagementReadyCommentCount", live.comments?.ready);
      count("Cycle review targets", "cycleLevelCampaignCount", live.campaignCounts?.wholePlan);
      count("Chapter review targets", "chapterLevelCampaignCount", live.campaignCounts?.oneChapter);
    }
    // The old approved count included private and staff items, so it cannot prove a public response changed.
    if (printed.has("cycle_overview") || printed.has("adoption_readiness")) {
      for (const check of [compareLabel("Readiness", source.readiness, live.readiness?.label),
        compareLabel("Workflow", source.workflow, live.workflow?.label)]) if (check) items.push(check);
    }
    if (printed.has("portfolio_posture")) {
      const check = compareFunding(record(source.rtpFundingSnapshot), live.funding);
      if (check) items.push(check);
    }
    const later = (label: string, rows: HistoricalRow[] | null) => {
      const names = rows?.filter((entry) => Date.parse(entry.changedAt ?? "") > Date.parse(input.generatedAt ?? ""))
        .map((entry) => entry.name);
      if (names?.length) missing.add(label + " saved later (" + names.slice(0, 4).join(", ") + ")");
    };
    later("Plan", live.rows.plan);
    if (printed.has("chapter_digest") || printed.has("adoption_readiness")) later("Chapters", chapters);
    if (printed.has("project_lists") || printed.has("portfolio_posture") || printed.has("financial_element")) later("Projects", projects);
    if (printed.has("engagement_posture") || printed.has("chapter_digest")) later("Campaigns", campaigns);
    if (printed.has("financial_element") || printed.has("project_lists")) later("Periods", live.rows.periods);
    if (printed.has("financial_element")) later("Financial lines", live.rows.financialLines);
  }
  return {
    items, changedLabels: items.filter((item) => item.status !== "unchanged").map((item) => item.label),
    unread: missing.size > 0, unchecked: [...missing], byDate: source.planRecord === undefined,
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

/** Old packets only support a comparison of amounts actually recorded on both sides. */
function compareFunding(stored: Record<string, unknown> | null, live: PortfolioFundingSnapshot | null): RtpPacketChange | null {
  const saved = readSavedPortfolioFunding(stored);
  if (!saved || !stored || !live) return null;
  const changes: string[] = [];
  const amount = (label: string, key: "unfundedAfterLikelyAmount" | "committedFundingAmount") => {
    if (saved[key] == null || live[key] == null) return;
    const show = (v: PortfolioFundingSnapshot) =>
      (key === "unfundedAfterLikelyAmount" && v.gapAtMost ? "at most " : "") + formatMoney(v[key]!, { precision: "auto" });
    if (show(saved) !== show(live)) changes.push(label + ": " + show(saved) + " to " + show(live) + ".");
  };
  amount("Uncovered", "unfundedAfterLikelyAmount");
  amount("Awarded", "committedFundingAmount");
  if (saved.comparableFunding && live.comparableFunding) {
    for (const field of ["ceiling", "match"] as const) {
      const before = comparableFundingText(saved.comparableFunding, field);
      const after = comparableFundingText(live.comparableFunding, field);
      if (before !== after) changes.push((field === "ceiling" ? "Recorded award ceilings: " : "Recorded match: ") + before + " to " + after + ".");
    }
  }
  if (savedNumber(stored.gapProjectCount) !== null && (saved.gapProjectCount !== live.gapProjectCount || !!saved.gapAtMost !== !!live.gapAtMost)) {
    const describe = (v: PortfolioFundingSnapshot) =>
      v.label + " with " + (v.gapAtMost ? "at most " : "") + v.gapProjectCount + " gap project" + (v.gapProjectCount === 1 ? "" : "s");
    changes.push("Generated as " + describe(saved) + ". The current source is " + describe(live) + ".");
  }
  return changes.length ? { label: "Project funding", status: "updated", detail: changes.join(" ") } : null;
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
