import { matchDescription } from "@/lib/projects/match-coverage";
import { comparableFundingDisclosure, releasedAtCloseoutAside } from "@/lib/grants/award-handoff";
/**
 * Document narrative drafts — the storage/typing layer for AI-drafted,
 * operator-ACCEPTED narrative blocks (document_narrative_drafts, migration
 * 20260727000013).
 *
 * The reports module stays 100% deterministic at generate time: a generated
 * packet includes only rows an operator explicitly accepted, and everything an
 * accepted draft may claim traces to the numbered fact list built HERE, by the
 * same deterministic assembly the packet renderer uses. `factsHash` fingerprints
 * that fact list so generation can detect — and disclose — that the underlying
 * data changed after acceptance.
 *
 * Server-side only where `factsHash` is concerned (node:crypto); client
 * components must import types from this module with `import type`.
 */

import { createHash } from "node:crypto";
import { getManagedRunModeDefinition } from "@/lib/models/run-modes";
import { countyRunStageLabelFor } from "@/lib/models/county-onramp";
import { fundingGapText, type ProjectFundingSnapshot } from "@/lib/projects/funding";
import { formatFactDateTime, titleize } from "@/lib/reports/catalog";
import {
  compactModelRunKpiLine,
  type ReportCitedCountyRun,
  type ReportCitedModelRun,
} from "@/lib/reports/html";
import { accessibilityLeftOutNote } from "@/lib/analysis/census-score-inputs";
import { presentedSummaryText } from "@/lib/analysis/run-summary-presentation";
import { scoreValueForPresentation } from "@/lib/analysis/score-presentation";
import {
  buildNarrativeFactList,
  stripFactCitationTokens,
  type NarrativeFact,
} from "@/lib/grants/narrative-grounding";
import { formatMoney } from "@/lib/money/format";

export type DocumentNarrativeTargetKind = "report_section" | "rtp_chapter";
export type DocumentNarrativeDraftStatus = "draft" | "accepted" | "dismissed";

export const DOCUMENT_NARRATIVE_TARGET_KINDS: readonly DocumentNarrativeTargetKind[] = [
  "report_section",
  "rtp_chapter",
];

export const DOCUMENT_NARRATIVE_DRAFT_STATUSES: readonly DocumentNarrativeDraftStatus[] = [
  "draft",
  "accepted",
  "dismissed",
];

/** One stored draft row, as read back from document_narrative_drafts. */
export type DocumentNarrativeDraft = {
  id: string;
  workspace_id: string | null;
  target_kind: DocumentNarrativeTargetKind;
  target_id: string;
  section_key: string | null;
  draft_markdown: string;
  model: string | null;
  /** Raw grounding_json; parse with `parseStoredNarrativeGrounding`. */
  grounding_json: unknown;
  grounded_sentence_count: number;
  total_sentence_count: number;
  facts_hash: string;
  status: DocumentNarrativeDraftStatus;
  accepted_markdown: string | null;
  accepted_by: string | null;
  accepted_at: string | null;
  created_by: string | null;
  created_at: string | null;
};

function asStringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/**
 * Defensively parse a stored document_narrative_drafts row. Returns null for
 * anything that does not carry the NOT NULL contract of the migration, so one
 * malformed row can never break a panel or a generation pass.
 */
export function parseStoredDraft(value: unknown): DocumentNarrativeDraft | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;

  if (typeof record.id !== "string") return null;
  if (
    typeof record.target_kind !== "string" ||
    !(DOCUMENT_NARRATIVE_TARGET_KINDS as readonly string[]).includes(record.target_kind)
  ) {
    return null;
  }
  if (typeof record.target_id !== "string") return null;
  if (typeof record.draft_markdown !== "string") return null;
  const grounding = record.grounding_json && typeof record.grounding_json === "object"
    ? record.grounding_json as Record<string, unknown> : null;
  const manualCopy = record.target_kind === "rtp_chapter" && grounding?.mode === "transcription"
    && grounding.source_method === "manual_retained_page" && grounding.chunk_recheck === "retained_page_matched";
  if (typeof record.model !== "string" && !(record.model === null && manualCopy)) return null;
  if (typeof record.facts_hash !== "string") return null;
  if (
    typeof record.status !== "string" ||
    !(DOCUMENT_NARRATIVE_DRAFT_STATUSES as readonly string[]).includes(record.status)
  ) {
    return null;
  }
  if (typeof record.grounded_sentence_count !== "number") return null;
  if (typeof record.total_sentence_count !== "number") return null;

  return {
    id: record.id,
    workspace_id: asStringOrNull(record.workspace_id),
    target_kind: record.target_kind as DocumentNarrativeTargetKind,
    target_id: record.target_id,
    section_key: asStringOrNull(record.section_key),
    draft_markdown: record.draft_markdown,
    model: record.model as string | null,
    grounding_json: record.grounding_json ?? null,
    grounded_sentence_count: record.grounded_sentence_count,
    total_sentence_count: record.total_sentence_count,
    facts_hash: record.facts_hash,
    status: record.status as DocumentNarrativeDraftStatus,
    accepted_markdown: asStringOrNull(record.accepted_markdown),
    accepted_by: asStringOrNull(record.accepted_by),
    accepted_at: asStringOrNull(record.accepted_at),
    created_by: asStringOrNull(record.created_by),
    created_at: asStringOrNull(record.created_at),
  };
}

/**
 * SHA-256 fingerprint of a numbered fact list.
 *
 * Canonical form: the trimmed claim texts, lexicographically SORTED and joined
 * on an unprintable separator. Sorting makes the hash independent of both fact
 * NUMBERING (fact ids are positional, so an unchanged evidence set assembled
 * in a different order still matches) and object key order; only the claims
 * themselves — the values a narrative could assert — move the hash.
 *
 * The WORDING of every claim built below is therefore stored data: accepted
 * drafts keep this hash, so rewording a claim (even "run(s)" to "runs") makes
 * every accepted narrative print "Underlying data changed since acceptance."
 * A report section's hash comes from `reportSectionFactsHash`, which reads each
 * run's summary as saved, so how a summary is shown may change.
 * `accepted-narratives-outlive-copy-edits.test.ts` holds the saved hashes.
 */
export function factsHash(facts: NarrativeFact[]): string {
  const canonical = facts
    .map((fact) => fact.claim_text.trim())
    .sort()
    .join("\u001e");
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

/** A legacy Analysis Studio run row, as the generate route loads it. */
export type ReportSectionFactsRun = {
  id: string;
  title: string | null;
  summary_text: string | null;
  metrics: Record<string, unknown> | null;
  created_at: string | null;
};

/**
 * The deterministic inputs `buildReportSectionFacts` reads — a narrow slice of
 * what the generate route already assembles for `buildReportHtml`, so the fact
 * list and the rendered packet can never disagree about a value.
 */
export type ReportSectionFactsInput = {
  report: {
    title: string;
    summary: string | null;
    report_type: string;
  };
  project: {
    name: string;
    summary: string | null;
    status: string;
    plan_type: string;
    delivery_phase: string;
    updated_at: string | null;
  };
  runs: ReportSectionFactsRun[];
  citedModelRuns: ReportCitedModelRun[];
  citedCountyRuns: ReportCitedCountyRun[];
  projectFundingSnapshot: ProjectFundingSnapshot | null;
};

type RunSummaryText = (run: ReportSectionFactsRun) => string | null;

/** Whole dollars is part of the stored wording (see factsHash). Printing cents here would flag accepted narratives as changed. */
function formatAmount(value: number | null): string {
  return formatMoney(value, { precision: "whole", absent: "Unassessed" });
}

function fundingSnapshotClaims(snapshot: ProjectFundingSnapshot, projectName: string): string[] {
  if (snapshot.comparableFunding) return [`${projectName}: ${comparableFundingDisclosure(snapshot.comparableFunding)}`];
  return [
    `${projectName} funding posture at this moment: ${snapshot.label} — ${snapshot.reason}`,
    `${projectName} funding pipeline posture: ${snapshot.pipelineLabel} — ${snapshot.pipelineReason}`,
    `${projectName} reimbursement posture: ${snapshot.reimbursementLabel} — ${snapshot.reimbursementReason}`,
    `${projectName} committed award dollars: ${formatAmount(snapshot.committedFundingAmount)}${releasedAtCloseoutAside(snapshot)} across ${snapshot.awardCount} award record(s).`,
    snapshot.fundingNeedAmount !== null && snapshot.fundingNeedAmount > 0
      ? `${projectName} recorded funding need: ${formatAmount(snapshot.fundingNeedAmount)}.`
      : null,
    snapshot.unfundedAfterLikelyAmount !== null && snapshot.unfundedAfterLikelyAmount > 0
      ? `${projectName} remaining gap after committed and pursued dollars: ${fundingGapText(formatAmount(snapshot.unfundedAfterLikelyAmount), snapshot)}.`
      : snapshot.remainingFundingGap !== null && snapshot.remainingFundingGap > 0
        ? `${projectName} current committed funding gap: ${formatAmount(snapshot.remainingFundingGap)}.`
        : null,
    // A verified empty register can contradict the award even without a dated entry.
    snapshot.latestContributionAt || snapshot.awardMatches?.some(row => row.posture) ? matchDescription(snapshot) : null,
    snapshot.latestSourceUpdatedAt
      ? `Funding source records are current through ${formatFactDateTime(snapshot.latestSourceUpdatedAt)}.`
      : null,
  ].filter((claim): claim is string => claim !== null);
}

function legacyRunClaims(runs: ReportSectionFactsRun[], summaryText: RunSummaryText): string[] {
  return runs.map((run) => {
    const metrics = run.metrics ?? {};
    const score =
      scoreValueForPresentation(metrics, "overallScore") === null
        ? "withheld because required source evidence is unavailable"
        : `${scoreValueForPresentation(metrics, "overallScore")}/100`;
    const confidence =
      typeof metrics.confidence === "string" ? titleize(metrics.confidence) : "not recorded";
    const savedSummary = summaryText(run);
    const summary = savedSummary
      ? ` Saved run summary: ${savedSummary}`
      : " No run summary is saved.";
    return `Analysis run "${run.title ?? "Untitled run"}"${
      run.created_at ? ` (created ${formatFactDateTime(run.created_at)})` : ""
    } has overall score ${score} and confidence ${confidence}.${summary}`;
  });
}

function citedModelRunClaims(citedModelRuns: ReportCitedModelRun[]): string[] {
  return citedModelRuns.map((run) => {
    const runMode = getManagedRunModeDefinition(run.engine_key);
    const kpiLine = compactModelRunKpiLine(run.result_summary_json);
    const leftOut = accessibilityLeftOutNote(run.result_summary_json);
    // Accepted narratives store a hash of this claim, so it keeps the engine's first name.
    const engine = runMode.key === "deterministic_corridor_v1" ? "Deterministic Corridor" : runMode.engineLabel;
    return `Worker model run "${run.run_title}" (${engine}) has status "${titleize(run.status)}"${
      kpiLine ? ` with KPIs: ${kpiLine}` : " and no recorded KPI summary"
    }. ${leftOut ? `${leftOut} ` : ""}${runMode.caveatSummary}`;
  });
}

function citedCountyRunClaims(citedCountyRuns: ReportCitedCountyRun[]): string[] {
  return citedCountyRuns.map((run) => {
    const validation =
      run.validation_summary_json && typeof run.validation_summary_json === "object"
        ? run.validation_summary_json
        : null;
    const parts = [
      typeof validation?.passed === "number" ? `${validation.passed} pass` : null,
      typeof validation?.warned === "number" ? `${validation.warned} warning` : null,
      typeof validation?.failed === "number" ? `${validation.failed} fail` : null,
    ].filter((part): part is string => Boolean(part));
    return `County validation run "${run.run_name?.trim() || "County run"}" is at stage "${
      countyRunStageLabelFor(run.stage) ?? titleize(run.stage || "unknown")
    }"${parts.length > 0 ? ` with validation checks: ${parts.join(", ")}` : " with no recorded validation summary"}.`;
  });
}

/**
 * The numbered fact list for one AI-draftable report section — extracted from
 * the generate route's deterministic assembly so every claim a draft may cite
 * is a value the packet itself renders.
 *
 * - `status_snapshot` / `executive_summary` speak to project posture, funding
 *   posture, and attachment COUNTS only — per-run figures belong to the run
 *   section so a summary can never smuggle modeling numbers past its caveats.
 * - `run_summaries` states each attached run with its own recorded values, and
 *   every worker model run fact carries its engine's standing screening caveat
 *   verbatim (the managed run-mode registry), so a sentence citing it inherits
 *   the honest framing.
 *
 * Unknown section keys return [] — callers whitelist first via
 * `sectionSupportsAiNarrative`.
 */
export function buildReportSectionFacts(
  data: ReportSectionFactsInput,
  sectionKey: string,
  summaryText: RunSummaryText = presentedSummaryText
): NarrativeFact[] {
  const projectName = `The ${data.project.name} project`;

  if (sectionKey === "status_snapshot" || sectionKey === "executive_summary") {
    return buildNarrativeFactList([
      `${projectName} is in status "${titleize(data.project.status)}", plan type "${titleize(
        data.project.plan_type
      )}", delivery phase "${titleize(data.project.delivery_phase)}".`,
      data.project.summary?.trim() ? `Project summary on record: ${data.project.summary.trim()}` : null,
      data.report.summary?.trim() ? `Report summary on record: ${data.report.summary.trim()}` : null,
      data.project.updated_at
        ? `The project record was last updated ${formatFactDateTime(data.project.updated_at)}.`
        : null,
      `${data.runs.length} analysis run(s), ${data.citedModelRuns.length} cited worker model run(s), and ${data.citedCountyRuns.length} cited county validation run(s) are attached to this report.`,
      ...(data.projectFundingSnapshot
        ? fundingSnapshotClaims(data.projectFundingSnapshot, projectName)
        : []),
    ]);
  }

  if (sectionKey === "run_summaries") {
    return buildNarrativeFactList([
      `${data.runs.length} analysis run(s), ${data.citedModelRuns.length} cited worker model run(s), and ${data.citedCountyRuns.length} cited county validation run(s) are attached to this report.`,
      ...legacyRunClaims(data.runs, summaryText),
      ...citedModelRunClaims(data.citedModelRuns),
      ...citedCountyRunClaims(data.citedCountyRuns),
    ]);
  }

  return [];
}

/** The hash an accepted narrative keeps. A run's summary counts as it was saved, not as it is shown today. */
export function reportSectionFactsHash(data: ReportSectionFactsInput, sectionKey: string): string {
  return factsHash(buildReportSectionFacts(data, sectionKey, (run) => run.summary_text?.trim() || null));
}

/**
 * One accepted narrative block, resolved for inclusion in a generated
 * document. `bodyMarkdown` is the accepted text with `[fact:N]` tokens
 * stripped (the stored row keeps them as provenance); `stale` means the fact
 * list recomputed at generation time no longer matches the one the draft was
 * grounded against — the block still renders, with a VISIBLE disclosure,
 * never a silent drop or a silent regeneration.
 */
export type AcceptedSectionNarrative = {
  draftId: string;
  sectionKey: string;
  bodyMarkdown: string;
  model: string;
  groundedSentenceCount: number;
  totalSentenceCount: number;
  acceptedAt: string | null;
  /** True when the operator's accepted text differs from the raw draft. */
  operatorEdited: boolean;
  /** True when the underlying fact list changed after acceptance. */
  stale: boolean;
};

/**
 * Resolve the accepted narrative per section from stored draft rows.
 *
 * Deterministic inclusion filter for the generate route: rows that are not
 * `status = 'accepted'` (drafts, dismissed) are ignored; when several accepted
 * rows exist for one section the LATEST acceptance wins; and staleness is
 * decided by recomputing the section's fact-list hash via
 * `computeCurrentFactsHash` and comparing it with the hash stored at draft
 * time.
 */
export function buildAcceptedSectionNarratives(
  rows: unknown[],
  computeCurrentFactsHash: (sectionKey: string) => string
): AcceptedSectionNarrative[] {
  const latestBySection = new Map<string, DocumentNarrativeDraft & { model: string }>();

  for (const row of rows) {
    const draft = parseStoredDraft(row);
    if (!draft) continue;
    if (draft.target_kind !== "report_section" || !draft.section_key) continue;
    if (draft.model === null) continue;
    if (draft.status !== "accepted") continue;

    const existing = latestBySection.get(draft.section_key);
    const draftAcceptedAt = draft.accepted_at ? new Date(draft.accepted_at).getTime() : 0;
    const existingAcceptedAt = existing?.accepted_at ? new Date(existing.accepted_at).getTime() : -1;
    if (!existing || draftAcceptedAt >= existingAcceptedAt) {
      latestBySection.set(draft.section_key, { ...draft, model: draft.model });
    }
  }

  const hashCache = new Map<string, string>();
  const currentHashFor = (sectionKey: string): string => {
    const cached = hashCache.get(sectionKey);
    if (cached !== undefined) return cached;
    const computed = computeCurrentFactsHash(sectionKey);
    hashCache.set(sectionKey, computed);
    return computed;
  };

  return Array.from(latestBySection.values()).map((draft) => {
    const sectionKey = draft.section_key as string;
    const acceptedText = draft.accepted_markdown ?? draft.draft_markdown;
    return {
      draftId: draft.id,
      sectionKey,
      bodyMarkdown: stripFactCitationTokens(acceptedText),
      model: draft.model,
      groundedSentenceCount: draft.grounded_sentence_count,
      totalSentenceCount: draft.total_sentence_count,
      acceptedAt: draft.accepted_at,
      operatorEdited:
        draft.accepted_markdown !== null &&
        draft.accepted_markdown.trim() !== draft.draft_markdown.trim() &&
        draft.accepted_markdown.trim() !== stripFactCitationTokens(draft.draft_markdown),
      stale: currentHashFor(sectionKey) !== draft.facts_hash,
    };
  });
}
