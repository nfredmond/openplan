import { buildScenarioComparisonSummary, comparisonRefusalFor } from "@/lib/scenarios/catalog";
import { buildScenarioComparisonBoard, type ScenarioComparisonBoardEntry } from "@/lib/scenarios/comparison-board";

/** Use the same pair and the same comparable figures on the project and the set. */
export function scenarioComparisons<Entry extends ScenarioComparisonBoardEntry>(
  scenarioSetId: string,
  baselineEntryId: string | null,
  entries: Entry[],
  tripGenEntries: { has(id: string): boolean }
) {
  const baselineEntry =
    entries.find((entry) => entry.id === baselineEntryId) ??
    entries.find((entry) => entry.entry_type === "baseline") ??
    null;
  const alternativeEntries = entries.filter((entry) => entry.entry_type === "alternative");
  const comparisonBoard = buildScenarioComparisonBoard({
    scenarioSetId,
    baselineEntry,
    alternativeEntries,
  });
  // The spine route only accepts a baseline-typed baselineEntryId and a
  // non-baseline candidateEntryId, so the affordance follows the same pairing:
  // the set's baseline entry vs the first non-baseline entry with a succeeded
  // trip-generation run.
  const tripGenCandidateEntry = baselineEntry && tripGenEntries.has(baselineEntry.id)
    ? entries.find(
        (entry) =>
          entry.id !== baselineEntry?.id &&
          entry.entry_type !== "baseline" &&
          tripGenEntries.has(entry.id)
      ) ?? null
    : null;
  const isTripGenPair = (entry: Entry) =>
    entry.id === tripGenCandidateEntry?.id &&
    [entry, baselineEntry].every((side) => side?.attachedModelRun?.engine_key === "ite_trip_generation");
  const corridorRefusal = comparisonRefusalFor(comparisonBoard);
  const refusalFor = (entry: Entry) => isTripGenPair(entry) ? null : corridorRefusal(entry);
  const comparisonSummary = buildScenarioComparisonSummary({
    baselineEntryId: baselineEntry?.id,
    baselineRunId: baselineEntry?.attached_run_id ?? baselineEntry?.attached_model_run_id ?? null,
    refusals: alternativeEntries.map(refusalFor),
    candidateRunIds: alternativeEntries.map((entry) => entry.attached_run_id ?? entry.attached_model_run_id ?? null),
  });
  return { baselineEntry, alternativeEntries, comparisonBoard, tripGenCandidateEntry, isTripGenPair, refusalFor, comparisonSummary };
}
