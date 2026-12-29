import type { ReportJurisdictionState } from "./catalog";

export function formatDriftLabelList(labels: string[]) {
  if (labels.length <= 1) {
    return labels[0] ?? "";
  }

  if (labels.length === 2) {
    return `${labels[0]} and ${labels[1]}`;
  }

  return `${labels.slice(0, -1).join(", ")}, and ${labels.at(-1)}`;
}

export type ReportDriftSummary = {
  changedCount: number;
  totalCount: number;
  labels: string[];
  unassessedLabels?: string[];
  reviewLabels?: string[];
  /** Sources this page never read, such as a campaign's comments. Not a failed read and not a finding. */
  uncomparedLabels?: string[];
  jurisdictionState?: ReportJurisdictionState;
};

/** Failed reads and sources never compared, as one list for a page that leaves both unassessed. */
export function unassessedSourceLabels(summary: ReportDriftSummary) {
  return [...(summary.unassessedLabels ?? []), ...(summary.uncomparedLabels ?? []).map((label) => `${label} not compared with this packet`)];
}

/** One sentence for a source nobody compared. It claims neither a change nor none. */
export function describeUncomparedSources(labels: string[]) {
  return `${formatDriftLabelList(labels)} were not compared with this packet, so a change cannot be ruled out.`;
}

/** Add separately assessed sources without turning missing evidence into drift. */
export function completeReportSourceReviewSummary(
  summary: ReportDriftSummary,
  input: { jurisdictionState?: ReportJurisdictionState; generationWritebackCurrent?: boolean; unassessedLabels?: string[] },
): ReportDriftSummary {
  const labels = [...summary.labels];
  const unassessedLabels = [...(summary.unassessedLabels ?? []), ...(input.unassessedLabels ?? [])];
  const reviewLabels = [...(summary.reviewLabels ?? [])];
  if (input.jurisdictionState === "changed") labels.push("Jurisdiction inputs");
  if (input.jurisdictionState === "unavailable") unassessedLabels.push("Jurisdiction inputs unavailable");
  if (input.jurisdictionState === "untracked") unassessedLabels.push("Jurisdiction baseline historically untracked");
  if (input.generationWritebackCurrent === false) reviewLabels.push("Generation writeback incomplete or report revision changed");
  return { ...summary, changedCount: labels.length, labels, unassessedLabels, reviewLabels,
    totalCount: summary.totalCount + labels.length - summary.labels.length + unassessedLabels.length - (summary.unassessedLabels?.length ?? 0) + reviewLabels.length - (summary.reviewLabels?.length ?? 0),
    jurisdictionState: input.jurisdictionState };
}

/**
 * Only a project packet records an evidence chain and a jurisdiction baseline.
 * A regional plan or campaign packet records its own sources instead, so a
 * missing chain there is not a packet that needs regenerating.
 */
export function reportRecordsProjectEvidence(report: { project_id: string | null; rtp_cycle_id?: string | null }) {
  return Boolean(report.project_id) && !report.rtp_cycle_id;
}

/**
 * The registry compares a project packet's evidence and a regional plan
 * packet's cycle. It reads nothing a campaign or land use plan packet was
 * made from, so those sources are named as not compared.
 */
export function reportUncomparedSourceLabel(report: {
  project_id: string | null; rtp_cycle_id?: string | null; engagement_campaign_id?: string | null;
}) {
  if (report.project_id) return null;
  if (report.engagement_campaign_id) return "Campaign comments";
  return report.rtp_cycle_id ? null : "This report's source records";
}

export type ReportEvidenceSummary = {
  headline: string;
  detail: string;
  blockedGateDetail?: string | null;
  hasEvidence?: boolean;
} | null;

export type ReportSourceReviewPosture = {
  state: "ready" | "needs-review" | "missing" | "unassessed";
  label: string;
  headline: string;
  detail: string;
  changedSourceText: string | null;
};

export function describeReportSourceReviewPosture({
  hasGeneratedArtifact,
  packetMetadataUnavailable = false,
  evidenceSummary,
  evidenceChainApplies = true,
  partialComparison = false,
  driftSummary,
  guidedComparison,
}: {
  hasGeneratedArtifact: boolean;
  packetMetadataUnavailable?: boolean;
  evidenceSummary?: ReportEvidenceSummary;
  /** False for a report type that records no project evidence chain. */
  evidenceChainApplies?: boolean;
  partialComparison?: boolean;
  driftSummary?: ReportDriftSummary;
  guidedComparison?: { liveEvidenceStatus?: "unassessed"; problem: string | null };
}): ReportSourceReviewPosture {
  const changedCount = driftSummary?.changedCount ?? 0;
  const changedSourceText =
    driftSummary && driftSummary.labels.length > 0
      ? formatDriftLabelList(driftSummary.labels)
      : null;

  if (packetMetadataUnavailable) {
    return { state: "unassessed", label: "Source evidence unassessed",
      headline: "Retained packet evidence is unavailable",
      detail: "The retained packet metadata could not be read. Retry the evidence read before deciding whether the packet needs regeneration or can support release review.",
      changedSourceText };
  }

  if (!hasGeneratedArtifact) {
    return {
      state: "missing",
      label: "Missing evidence",
      headline: "No generated packet yet",
      detail:
        "Generate the first packet before treating this report as release-review evidence. The generation step captures the compact source context that reviewers need.",
      changedSourceText,
    };
  }

  if (!evidenceSummary && evidenceChainApplies) {
    return {
      state: "missing",
      label: "Missing evidence",
      headline: "No evidence chain captured",
      detail:
        "This packet does not expose a structured evidence-chain snapshot yet. Regenerate it before citing the packet externally or using it for grant triage.",
      changedSourceText,
    };
  }

  if (evidenceSummary?.hasEvidence === false) {
    return {
      state: "missing",
      label: "Empty evidence chain",
      headline: "No evidence is linked yet",
      detail:
        "The packet captured an evidence-chain record, but every supported evidence count is zero. Link project, safety, engagement, scenario, or model evidence before calling it evidence-backed or release-ready.",
      changedSourceText,
    };
  }

  if (guidedComparison?.problem) {
    return {
      state: "needs-review",
      label: "Saved comparison binding is invalid",
      headline: "Selected comparison needs review",
      detail: `${guidedComparison.problem} Review and save the exact comparison again, or clear the selection. Historical artifacts retain their original evidence limits.`,
      changedSourceText,
    };
  }

  if (changedCount > 0) {
    return {
      state: "needs-review",
      label: "Changed source context",
      headline: partialComparison ? "Open the report for the full comparison." : `${changedCount} source ${changedCount === 1 ? "area needs" : "areas need"} review`,
      detail:
        "The packet still has linked evidence, but live source context has changed since generation. Review the changed source areas and regenerate before relying on this packet outside supervised draft review.",
      changedSourceText,
    };
  }

  if (driftSummary?.reviewLabels?.length) {
    return { state: "needs-review", label: "Packet completion needs review",
      headline: "Packet freshness needs review",
      detail: `${formatDriftLabelList(driftSummary.reviewLabels)}. Review the report revision and generation completion before using the retained packet. This does not establish that a source changed.`,
      changedSourceText: null };
  }

  // Stored integrity does not establish current worker bytes or custody.
  if (guidedComparison?.liveEvidenceStatus === "unassessed") {
    return {
      state: "unassessed",
      label: "Comparison evidence unassessed",
      headline: "Selected comparison live evidence is unassessed",
      detail:
        "The saved comparison binding is checked. Live artifact bytes and custody remain unassessed on this page. Save and generation verify them before accepting the comparison. Review the scientific caveats before release use.",
      changedSourceText: null,
    };
  }

  if (driftSummary?.unassessedLabels?.length) {
    return { state: "unassessed", label: "Source evidence unassessed",
      headline: "Source comparison is incomplete",
      detail: `${formatDriftLabelList(driftSummary.unassessedLabels)} cannot be fully compared with the retained packet. Review the unavailable inputs or historical baselines before release use. Missing evidence does not establish zero, a change or unchanged evidence.`,
      changedSourceText: null };
  }

  if (driftSummary?.uncomparedLabels?.length) {
    return { state: "unassessed", label: "Source evidence unassessed", headline: "Sources not compared here",
      detail: describeUncomparedSources(driftSummary.uncomparedLabels),
      changedSourceText: null };
  }

  if (!evidenceSummary) {
    return driftSummary
      ? { state: "ready", label: "Current / ready", headline: "No source changes found",
          detail: "No tracked source has changed since this packet was generated. This report type keeps no project evidence chain.",
          changedSourceText: null }
      : { state: "unassessed", label: "Source evidence unassessed", headline: "Sources not compared here",
          detail: "This report type keeps no project evidence chain, and its sources were not compared on this page.",
          changedSourceText: null };
  }

  return {
    state: "ready",
    label: "Current / ready",
    headline: "Evidence chain current",
    detail:
      "A structured evidence-chain snapshot is linked and no live source drift is currently visible. Keep normal human review and caveat checks in place before external use.",
    changedSourceText: null,
  };
}
