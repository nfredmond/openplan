import { compareMatchFacts, readAwardMatches, type MatchFacts } from "@/lib/projects/match-coverage";
/** The renderer supplies the ordered fragments. Only their fingerprints and short labels leave the server. */
import { z } from "zod";
import { comparableFundingChanges } from "@/lib/grants/award-currency";
import { readComparableFunding, releasedAtCloseoutAside } from "@/lib/grants/award-handoff";
import { roundCurrencyAmount } from "@/lib/invoicing/invoice-records";
import { hashFrozenRecord as digest } from "@/lib/land-use-plans/versioning";
import { formatMoney } from "@/lib/money/format";
import { amountsLeftOut, fundingWords, GAP_LEAVES_OUT, portfolioGapNotKnown, type PortfolioFundingSnapshot } from "@/lib/projects/funding";
import type { getRtpPacketPresetAlignment } from "@/lib/reports/catalog";
import { currentRtpSavedLabel, type RtpCycleReadinessSummary, type RtpCycleWorkflowSummary, type RtpPublicReviewSummary } from "@/lib/rtp/catalog";
import {
  buildRtpExportParts, packetCountMarkup, packetHeader, resolveEnabledSectionKeys, resolvePrintedSections,
  type RtpExportHtmlInput,
} from "@/lib/rtp/export";
import type { RtpCommentResponseSummary } from "@/lib/rtp/comment-response";

/**
 * Identifies how a packet words and formats its facts. A file made with other
 * words cannot be compared digest by digest: the words changed, not the plan.
 * `rtp-packet-words.test.ts` fails, and gives the new value, when a packet reads differently.
 */
export const PACKET_WORDS = "fde0ab54c4170f25e0af74423fede3de77e18d42ecdb610b9572bf338596abe1";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const fact = z.object({ label: z.string(), digest: hash });
const schema = z.object({
  schema: z.literal("openplan.rtp-packet-plan.v2"),
  words: z.literal(PACKET_WORDS),
  groups: z.record(z.string(), z.object({ digest: hash, rows: z.array(fact) })),
  chapters: z.record(z.string(), z.object({ revision: z.string().nullable(), digest: hash })),
  /** Which comments were printed, and when each was last saved. A vote moves this and leaves the text alone. */
  commentRevision: hash.nullable(),
  commentText: hash.nullable(),
  unavailable: z.array(z.string()),
});
type PacketRecord = z.infer<typeof schema>;
type Fact = z.infer<typeof fact>;
type Groups = PacketRecord["groups"];
export type PacketKey = keyof typeof labels;
const labels = {
  header: "Plan details", counts: "Plan counts",
  cycle_overview: "Plan summary and dates", chapter_digest: "Chapters", project_lists: "Project lists",
  portfolio_posture: "Project priorities and funding", engagement_posture: "Engagement campaigns",
  financial_element: "Financial lines, totals and performance results", comment_response: "Public comments and responses",
  adoption_readiness: "Adoption checklist", appendix_references: "Plan update date", traffic_modeling: "Traffic modeling",
};

/** Null for a file with no full record, and for one made with other words. */
export function readPacketRecord(source: Record<string, unknown> | null) {
  return schema.safeParse(source?.planRecord).data ?? null;
}

export function savedSections(source: Record<string, unknown> | null) {
  const keys = source?.enabledSectionKeys;
  return Array.isArray(keys) && keys.every((k) => typeof k === "string" && k.trim()) ? keys as string[] : null;
}

/** What a reader sees. Tags and spacing are left out, so a restyle is not a change to the plan. */
function printedText(html: string) {
  return html.split(/<[^>]*>/).map((part) => part.replace(/\s+/g, " ").trim()).filter(Boolean);
}

function group(html: string, rows: Fact[] = []) {
  return { digest: digest(printedText(html)), rows };
}

export function commentRevision(entries: RtpCommentResponseSummary["entries"]) {
  const revisions = entries.map(({ comment }) => [comment.id, comment.updatedAt ?? null]);
  return revisions.every(([, stamp]) => Number.isFinite(Date.parse(stamp ?? ""))) ? digest(revisions) : null;
}

/** Once per cycle, even when several reports print different subsets of this plan. */
export function buildRtpPacketPlanRecord(input: RtpExportHtmlInput, unavailable: string[] = [], known: {
  chapters?: PacketRecord["chapters"];
  /** The digest of the comments' text, or null when it could not be read. Left out, the bodies given are digested. */
  commentText?: string | null;
} = {}): PacketRecord {
  const { cycle, chapters, linkedProjects, campaigns } = input;
  const rows = new Map<string, Fact[]>();
  const text: PacketRecord["chapters"] = Object.create(null);
  const bodies: string[] = [];
  const parts = buildRtpExportParts(input, {
    // A link's address is part of a chapter, so its markup is kept.
    chapterText(chapter, html) {
      const revision = chapter.updated_at ?? null;
      const prior = known.chapters?.[chapter.id];
      text[chapter.id] = revision && prior?.revision === revision ? prior : { revision, digest: digest(html) };
      return text[chapter.id].digest;
    },
    // Compared apart from the responses, so an unread comment cannot hide a new reply.
    commentText(html) {
      bodies.push(printedText(html).join());
      return "";
    },
    row(key, label, html) {
      if (!rows.has(key)) rows.set(key, []);
      rows.get(key)!.push({ label: label.slice(0, 140), digest: digest(printedText(html)) });
    },
  });
  const groups: Groups = {
    header: group(packetHeader(cycle, parts.documentTitle)),
    counts: group(packetCountMarkup(parts.stats, chapters, linkedProjects, campaigns)),
  };
  for (const { key } of parts.printedSections) groups[key] = group(parts.bodies[key]!, rows.get(key));
  return {
    schema: "openplan.rtp-packet-plan.v2", words: PACKET_WORDS, groups, chapters: text, unavailable,
    commentRevision: commentRevision(input.options?.commentResponse?.entries ?? []),
    commentText: known.commentText === undefined ? digest(bodies) : known.commentText,
  };
}

export function reportFacts(
  base: PacketRecord, cycle: RtpExportHtmlInput["cycle"], title: string | null, modeling: string | null, unavailable: string[]
): PacketRecord {
  return { ...base, unavailable, groups: {
    ...base.groups, header: group(packetHeader(cycle, title?.trim() || cycle.title)),
    ...(modeling === null ? {} : { traffic_modeling: group(modeling) }),
  } };
}

type HistoricalRow = { name: string; changedAt?: string | null; status?: string };
type RtpPlanRows = Record<"plan" | "chapters" | "projects" | "campaigns" | "periods" | "financialLines", HistoricalRow[] | null>;

/** The plan and packet setup as they are now. Null means that read failed. */
export type RtpLivePlan = {
  rows: RtpPlanRows;
  facts?: PacketRecord;
  /** What a new file would print. Empty when every section is turned off. */
  sectionKeys: string[] | null;
  preset: ReturnType<typeof getRtpPacketPresetAlignment> | null;
  readiness: RtpCycleReadinessSummary | null;
  workflow: RtpCycleWorkflowSummary | null;
  /** Where public review stands today. Never compared: only the clock moves it. */
  reviewNow: RtpPublicReviewSummary | null;
  publicReview: RtpPublicReviewSummary | null;
  campaignCounts: { wholePlan: number; oneChapter: number } | null;
  comments: { pending: number; flagged: number; approved: number; ready: number; held?: number } | null;
  funding: PortfolioFundingSnapshot | null;
  matchByProject?: Map<string, MatchFacts>;
  /** The same records counted as files without a plan record could: a pursued call beside its award, and reimbursement by its totals alone. */
  fundingAsFirstCounted?: PortfolioFundingSnapshot | null;
};

export type RtpPacketChange = { label: string; status: "unchanged" | "updated" | "count_changed"; detail: string };

export type RtpPacketComparison = {
  items: RtpPacketChange[];
  /** What changed, in the words a planner uses for it. */
  changedLabels: string[];
  /** Something was not checked in full, so "no changes" cannot be said. */
  unread: boolean;
  /** What could not be read, now or when the file was made. */
  unchecked: string[];
  /** The file has no record this copy of OpenPlan can compare in full, so only its saved counts were compared. */
  countsOnly: boolean;
  /** Records saved after such a file was made. They may not have changed anything it printed. */
  savedSince: string[];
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
  const printed = keys ? resolvePrintedSections(resolveEnabledSectionKeys(keys)).map(({ key }) => key) : [];
  const items: RtpPacketChange[] = [];
  const unchecked = new Set<string>();
  const savedSince: string[] = [];
  const compared = (label: string, detail: string | null, same = "No change found.") =>
    items.push(detail === null ? { label, status: "unchanged", detail: same } : { label, status: "updated", detail });

  if (!keys || !live.sectionKeys) unchecked.add("Sections");
  else if (!live.sectionKeys.length) compared("Sections", "Every section is turned off.");
  else {
    const now = resolvePrintedSections(resolveEnabledSectionKeys(live.sectionKeys)).map(({ key }) => key);
    compared("Sections", now.join() === printed.join() ? null : "The sections or their order changed.", "Same sections as the saved file.");
  }

  // The match scan is retained source evidence, separate from the printed section digest.
  if (printed.includes("portfolio_posture")) {
    const changes = new Map<string, string>();
    for (const entry of savedMatchScans(source)) {
      const current = live.matchByProject?.get(entry.projectId);
      if (!current) {
        unchecked.add("Match requirements");
        unchecked.add("Match contributions");
        continue;
      }
      const match = compareMatchFacts(entry.match, current);
      if (!match.contributionsChecked) unchecked.add("Match contributions");
      if (match.requirementsChanged) changes.set("Match requirements", "A linked project's target, award requirement or award match status changed.");
      if (match.contributionsChanged || match.historyChanged) changes.set("Match contributions", "A linked project's contributions or remaining match changed.");
      // A date later than the old combined timestamp establishes a change even
      // if that packet did not retain separate funding and contribution dates.
      const advanced = entry.match.latestFundingRecordAt === undefined && entry.latestSourceAt && current.latestFundingRecordAt
        && Date.parse(current.latestFundingRecordAt) > Date.parse(entry.latestSourceAt);
      if (match.timingChanged || advanced) changes.set("Funding records", "A linked project's funding record date changed.");
    }
    for (const [label, detail] of changes) compared(label, detail);
  }
  if (saved) {
    const required: PacketKey[] = keys ? ["header", "counts", ...printed] : [];
    for (const key of required) {
      const before = saved.groups[key], now = live.facts?.groups[key];
      if (!before || !now || saved.unavailable.includes(key) || live.facts?.unavailable.includes(key)) {
        unchecked.add(labels[key]);
        continue;
      }
      const text = key === "comment_response" ? [saved.commentText, live.facts?.commentText] : [];
      const textUnread = text.includes(null);
      if (textUnread) unchecked.add("Public comment text");
      if (before.digest !== now.digest) compared(labels[key], changedRows(before.rows, now.rows) || "The printed content or order changed.");
      else if (!textUnread) compared(labels[key], text[0] === text[1] ? null : "The text of a public comment changed.");
    }
  } else {
    const has = (...sections: typeof printed) => sections.some((key) => printed.includes(key));
    const { chapters, projects, campaigns } = live.rows;
    const add = (check: RtpPacketChange | null) => { if (check) items.push(check); };
    const count = (label: string, field: string, value?: number) => add(compareCount(label, savedNumber(source[field]), value));
    count("Chapters in scope", "chapterCount", chapters?.length);
    count("Linked projects", "linkedProjectCount", projects?.length);
    count("Engagement targets", "engagementCampaignCount", campaigns?.length);
    const complete = chapters?.filter((c) => c.status === "complete").length;
    const ready = chapters?.filter((c) => c.status === "ready_for_review").length;
    if (has("chapter_digest")) {
      count("Review-ready chapters", "chapterReadyForReviewCount", ready);
      count("Complete chapters", "chapterCompleteCount", complete);
    } else {
      const before = [savedNumber(source.chapterCompleteCount), savedNumber(source.chapterReadyForReviewCount)];
      add(compareCount("Chapters complete or ready", before.includes(null) ? null : before[0]! + before[1]!,
        complete === undefined || ready === undefined ? null : complete + ready));
    }
    if (has("engagement_posture")) {
      // The rule behind the saved label has since changed, so a different label is not a change to the plan. Its counts follow.
      const review = compareLabel("Public review", source.publicReviewSummary, live.publicReview?.label);
      if (review?.status === "unchanged") items.push(review);
      count("Pending comments", "engagementPendingCommentCount", live.comments?.pending);
      // Older packets counted sorted staff and private notes as ready. Only
      // a current full record (compared above) uses the publication rule.
      if (savedNumber(source.engagementReadyCommentCount) !== null) unchecked.add("Ready comments");
      count("Planwide campaigns", "cycleLevelCampaignCount", live.campaignCounts?.wholePlan);
      count("Chapter campaigns", "chapterLevelCampaignCount", live.campaignCounts?.oneChapter);
    }
    // The old approved count included private and staff items, so it cannot prove a public response changed.
    if (has("cycle_overview", "adoption_readiness")) {
      add(compareLabel("Readiness", source.readiness, live.readiness?.label));
      add(compareLabel("Workflow", source.workflow, live.workflow?.stageLabel));
    }
    if (has("portfolio_posture")) add(compareFunding(record(source.rtpFundingSnapshot), live, source.planRecord !== undefined));

    if (has("portfolio_posture") && !live.funding) unchecked.add("Project funding");
    if (has("engagement_posture") && !live.comments) unchecked.add("Comment counts");

    const savedAfter = (rows: HistoricalRow[] | null, since: string | null | undefined) =>
      rows?.filter((entry) => Date.parse(entry.changedAt ?? "") > Date.parse(since ?? "")).map((entry) => entry.name) ?? [];
    const later = (label: string, rows: HistoricalRow[] | null, since = input.generatedAt) => {
      if (!rows) unchecked.add(label);
      const names = savedAfter(rows, since);
      if (names.length) savedSince.push(label + " (" + names.slice(0, 4).join(", ") + (names.length > 4 ? " and " + (names.length - 4) + " more" : "") + ")");
    };
    const planDate = text(source.rtpCycleUpdatedAt) ?? input.generatedAt;
    // The appendix prints the date the plan was last saved, so a later save did change it.
    if (has("appendix_references") && savedAfter(live.rows.plan, planDate).length) compared(labels.appendix_references, "The plan was saved after this file was made.");
    else later("Plan", live.rows.plan, planDate);
    if (has("chapter_digest", "adoption_readiness")) later("Chapters", chapters);
    if (has("project_lists", "portfolio_posture", "financial_element")) later("Projects", projects);
    if (has("engagement_posture", "chapter_digest")) later("Campaigns", campaigns);
    if (has("financial_element", "project_lists")) later("Periods", live.rows.periods);
    if (has("financial_element")) later("Financial lines", live.rows.financialLines);
  }
  return {
    items, changedLabels: items.filter((item) => item.status !== "unchanged").map((item) => item.label),
    unread: !saved || unchecked.size > 0, unchecked: [...unchecked], countsOnly: !saved, savedSince,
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

/** These older packets kept a label and no code, so the label is read in today's words first. A later workflow keeps its stage apart from the words shown. */
function compareLabel(label: string, savedVerdict: unknown, live: string | null | undefined): RtpPacketChange | null {
  const saved = currentRtpSavedLabel(text(record(savedVerdict)?.stageLabel) ?? text(record(savedVerdict)?.label));
  if (!saved || !live) return null;
  return saved === live
    ? { label, status: "unchanged", detail: `Still ${live}.` }
    : { label, status: "updated", detail: `Generated as ${saved}. Current source is ${live}.` };
}

/**
 * Old packets only support a comparison of amounts actually recorded on both sides.
 * A file with no plan record can predate three rules: it did not mark a gap as "at
 * most", it counted a pursued call again after its award was recorded, and its
 * reimbursement status left out closeouts, retention and excess claims.
 */
function compareFunding(stored: Record<string, unknown> | null, plan: RtpLivePlan, sameRules: boolean): RtpPacketChange | null {
  const saved = readSavedPortfolioFunding(stored);
  const live = plan.funding;
  if (!saved || !stored || !live) return null;
  const knewLimit = sameRules || "gapAtMost" in stored;
  const first = sameRules ? null : plan.fundingAsFirstCounted;
  const sameGap = first && saved.gapProjectCount === first.gapProjectCount && saved.unfundedAfterLikelyAmount === savedNumber(first.unfundedAfterLikelyAmount);
  const limit = (v: PortfolioFundingSnapshot) => knewLimit && v.gapAtMost ? "at most " : "";
  const changes: string[] = [];
  const amount = (label: string, key: "unfundedAfterLikelyAmount" | "committedFundingAmount") => {
    if (saved[key] == null || live[key] == null) return;
    const show = (v: PortfolioFundingSnapshot) =>
      key === "unfundedAfterLikelyAmount" && portfolioGapNotKnown(v)
        ? "not known"
        : (key === "unfundedAfterLikelyAmount" ? limit(v) : "") + formatMoney(v[key]!, { precision: "auto" });
    if (show(saved) !== show(live)) changes.push(label + ": " + show(saved) + " to " + show(live) + (key === "committedFundingAmount" ? releasedAtCloseoutAside(live) : "") + ".");
  };
  if (!sameGap) amount("Uncovered, " + GAP_LEAVES_OUT, "unfundedAfterLikelyAmount");
  amount(saved.committedReleasedAmount || live.committedReleasedAmount ? "Committed" : "Awarded", "committedFundingAmount");
  if (saved.comparableFunding && live.comparableFunding) {
    changes.push(...comparableFundingChanges(saved.comparableFunding, live.comparableFunding));
  }
  const reimbursement = text(stored.reimbursementLabel);
  // The first rule still gives the saved status and totals. Only a closeout can hide behind that, and closing an award saves it.
  const sameReimbursement = first && reimbursement === first.reimbursementLabel
    && (["paidReimbursementAmount", "outstandingReimbursementAmount", "uninvoicedAwardAmount"] as const).every((key) => saved[key] === first[key])
    && (saved.latestSourceUpdatedAt === live.latestSourceUpdatedAt || ["Review reimbursement exceptions", "Reimbursement availability unassessed"].includes(live.reimbursementLabel));
  if (!sameReimbursement && reimbursement) {
    // Two saved labels can read the same in today's words.
    const [from, to] = [fundingWords(reimbursement), fundingWords(live.reimbursementLabel)];
    if (from !== to) changes.push("Reimbursement status: " + from + " to " + to + ".");
    else if (reimbursement !== live.reimbursementLabel || (text(stored.reimbursementReason) && stored.reimbursementReason !== live.reimbursementReason)) {
      changes.push("The reason for the reimbursement status changed.");
    }
  }
  if (!sameGap && savedNumber(stored.gapProjectCount) !== null && (saved.gapProjectCount !== live.gapProjectCount || limit(saved) !== limit(live))) {
    const describe = (v: PortfolioFundingSnapshot) =>
      fundingWords(v.label) + " with " + limit(v) + v.gapProjectCount + " gap project" + (v.gapProjectCount === 1 ? "" : "s");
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
      committedReleasedAmount: savedNumber(stored.committedReleasedAmount) ?? 0,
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

export function savedMatchScans(source: Record<string, unknown> | null) {
  const scans = source?.rtpFundingProfileScans;
  return Array.isArray(scans) ? scans.flatMap(scan => {
    const row = record(scan);
    const match = record(row?.match);
    const projectId = text(row?.projectId);
    if (!projectId || !match || !("recordedMatchRequirement" in match)) return [];
    const amount = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : null;
    return [{ projectId, latestSourceAt: text(row?.latestFundingSourceUpdatedAt), match: {
      recordedMatchRequirement: amount(match.recordedMatchRequirement),
      localMatchNeedAmount: amount(match.localMatchNeedAmount),
      committedMatchAmount: amount(match.committedMatchAmount),
      remainingMatchGap: amount(match.remainingMatchGap),
      latestContributionAt: text(match.latestContributionAt),
      latestFundingRecordAt: "latestFundingRecordAt" in match ? text(match.latestFundingRecordAt) : undefined,
      repeatedMatchCount: amount(match.repeatedMatchCount) ?? undefined,
      matchLeftOut: match.matchLeftOut === true,
      awardMatches: readAwardMatches(match.awardMatches),
    } }];
  }) : [];
}
