import { readSafetyArtifactSnapshot } from "./safety-comparison-snapshot";
import { readAcquisitionEvidenceRevision, safetyProjectPlaceHash } from "./safety-plan-snapshot";
import { readReportSafetyIngestSelections } from "./safety-evidence-selection";

export type PacketSafetyStanding = { changed: string[]; unassessed: string[] };

/** Compare only the retained selection. Unrelated acquisitions do not revise a packet. */
export function packetSafetyStanding(input: {
  report: { id: string; workspace_id: string; project_id: string | null; metadata_json?: Record<string, unknown> | null };
  artifact: { id?: string; metadata_json: Record<string, unknown> | null } | null;
  project: Record<string, unknown> | undefined;
  acquisitions: readonly Record<string, unknown>[];
  readFailed: boolean;
}): PacketSafetyStanding {
  const changed: string[] = [];
  const unassessed: string[] = [];
  const recognized = readSafetyArtifactSnapshot(input.artifact?.metadata_json);
  const selected = readReportSafetyIngestSelections(input.report.metadata_json);
  const context = input.artifact?.metadata_json?.sourceContext as Record<string, unknown> | undefined;
  const chain = context?.evidenceChainSummary as Record<string, unknown> | undefined;
  const hasSafety = selected.length > 0 || Number(chain?.safetyAcquisitionCount ?? 0) > 0 || recognized.kind !== "absent";
  if (!hasSafety) return { changed, unassessed };
  if (input.readFailed) return { changed, unassessed: ["Selected crash evidence unavailable"] };
  if (recognized.kind !== "v1" || !recognized.snapshot.evidenceFence) {
    return { changed, unassessed: ["Selected crash evidence revision historically untracked or unreadable"] };
  }
  const snapshot = recognized.snapshot;
  if (snapshot.reportId !== input.report.id || snapshot.workspaceId !== input.report.workspace_id ||
      snapshot.projectId !== input.report.project_id || snapshot.artifactId !== input.artifact?.id) {
    return { changed, unassessed: ["Retained Safety snapshot ownership unavailable"] };
  }
  if (selected.length && selected[0].ingestId !== snapshot.acquisition.id) changed.push("Selected crash acquisition");
  const acquisition = input.acquisitions.find((row) => row.id === snapshot.acquisition.id && row.project_id === input.report.project_id);
  const revision = readAcquisitionEvidenceRevision(acquisition?.evidence_revision);
  if (!revision) unassessed.push("Selected crash acquisition revision unavailable");
  else if (revision !== snapshot.evidenceFence!.acquisitionEvidenceRevision) changed.push("Selected crash records");
  const placeHash = input.project ? safetyProjectPlaceHash(input.project) : null;
  if (!placeHash) unassessed.push("Safety project place unavailable");
  else if (placeHash !== snapshot.evidenceFence!.projectPlaceHash) changed.push("Safety project place");
  return { changed, unassessed };
}
