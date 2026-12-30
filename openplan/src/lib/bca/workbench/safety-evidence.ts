import type { BcaCountedSegment, BcaSafetyEvidenceRead, BcaSafetyPlanOffer, BcaSeriousInjuryCoverage } from "@/lib/safety/bca-evidence";
import { formatWorkspaceRecordTime, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import type { BcaDocument, BcaEvidence, BcaFlow } from "./schema";
import { newBcaFlow } from "./document";
import { safetyQuantity } from "./quantities";

type ReadyPlan = Extract<BcaSafetyPlanOffer, { status: "ready" }>;
export type BcaSafetyOutcome = "fatality" | "serious-injury";

export const BCA_FATAL_ONLY_SOURCE_NOTE =
  "This source records fatal crashes only. Injury crashes are not in it, so they are unavailable here, not zero.";
export const BCA_INJURY_NOT_SEPARATED_NOTE =
  "This source records injury crashes but does not separate the serious ones, so serious-injury crashes are unavailable here, not zero.";
/** The sentence for a source that does not count serious injuries, or null when it does. */
export function bcaSeriousInjuryNote(coverage: BcaSeriousInjuryCoverage): string | null {
  if (coverage === "counted") return null;
  return coverage === "not_in_source" ? BCA_FATAL_ONLY_SOURCE_NOTE : BCA_INJURY_NOT_SEPARATED_NOTE;
}
/** The table cell for a serious-injury count the source does not give. */
export function bcaSeriousInjuryCell(coverage: BcaSeriousInjuryCoverage): string {
  return coverage === "not_separated" ? "Not separated" : "Not in source";
}
export const BCA_RECORDED_COUNTS_NOTE =
  "Recorded crashes in the requested years. They are not crashes avoided, and a year with no recorded crash does not show a safe road.";
/** Why the stream counts persons. Keep in step with the USDOT values in profiles.ts. */
export const BCA_PERSONS_NOTE =
  "The USDOT values in this workbench are per person, so the stream counts people, not crashes. Stored records give people killed but not people seriously injured; enter serious injuries from the crash reports. OpenPlan has no confirmed USDOT value for a fatal or injury crash, so it offers none.";
const EARLIER_PERSONS_NOTE = "[VERIFY] A USDOT per-crash value for fatal or injury crashes was not confirmed against the current guidance.";
/** A stream's explanation as a reader sees it. Streams saved with the earlier note keep it; it prints in today's words. */
export function bcaExplanation(rationale: string): string {
  return rationale.replace(EARLIER_PERSONS_NOTE, "OpenPlan has no confirmed USDOT value for a fatal or injury crash, so it offers none.");
}

function cmfClearinghouseUrl(cmfId: number): string {
  return `https://cmfclearinghouse.fhwa.dot.gov/detail.php?facid=${cmfId}`;
}

/** The id of a stream's crash source. The stream and its factor source add to it. */
function bcaSafetySourceId(reportId: string, segmentId: string, outcome: BcaSafetyOutcome): string {
  return `safety-${reportId.slice(0, 8)}-${segmentId}-${outcome}`;
}

function sourceOutcome(id: string): BcaSafetyOutcome | undefined {
  return /^safety-.+-(fatality|serious-injury)$/.exec(id)?.[1] as BcaSafetyOutcome | undefined;
}

/** A renamed import keeps its quantity evidence. A removed source leaves the original stream ID. */
export function importedSafetyOutcome(flow: BcaFlow): BcaSafetyOutcome | "mixed" | undefined {
  let outcome = flow.id.endsWith("-stream") ? sourceOutcome(flow.id.slice(0, -7)) : undefined;
  for (const id of flow.sourceIds) {
    const linked = sourceOutcome(id);
    if (linked && outcome && linked !== outcome) return "mixed";
    outcome ??= linked;
  }
  return outcome;
}

function usesCount(flow: BcaFlow, sourceId: string) {
  return flow.id === `${sourceId}-stream` || flow.sourceIds.includes(sourceId);
}

/** A crash source left from a removed stream does not count as a stream. */
export function hasBcaSafetyStream(doc: BcaDocument, reportId: string, segmentId: string, outcome: BcaSafetyOutcome): boolean {
  const id = bcaSafetySourceId(reportId, segmentId, outcome);
  return doc.flows.some((flow) => usesCount(flow, id));
}

const planRevisionText = (plan: BcaSafetyPlanOffer) => `acquisition ${plan.ingestId}, plan revision ${plan.planRevision}`;

/** What a count says, in the words its source keeps. A source without all of these was made from another count. */
function countText(plan: ReadyPlan, segment: BcaCountedSegment) {
  const yearRows = segment.years
    .map((row) => `${row.year}: ${row.fatalCrashes} fatal${row.seriousInjuryCrashes === null ? "" : `, ${row.seriousInjuryCrashes} serious-injury`}`)
    .join("; ");
  return {
    origin: `${planRevisionText(plan)}, road edition ${plan.roadEdition ?? "none"}, source ${plan.sourceId ?? "not recorded"}`,
    crashes: `${plan.sourceLabel}, years ${plan.years.join(", ")}. Crashes by year: ${yearRows}. Crashes with roads not looked up: ${plan.crashesNotLookedUp}.`,
    killed: segment.fatalities === null ? "" : `${segment.fatalities} fatalities recorded in ${segment.fatalCrashes} fatal crashes.`,
  };
}

/** The analysis's crash sources that came from a safety plan, each with why it no longer matches, or null when nothing shows that. */
export function reviewBcaSafetySources(doc: BcaDocument, safety: BcaSafetyEvidenceRead): Array<{ source: BcaEvidence; changed: string | null }> {
  if (safety.status !== "read") return [];
  return doc.evidence.flatMap((source) => {
    const outcome = sourceOutcome(source.id);
    if (!outcome) return [];
    const plan = safety.plans.find((entry) => source.reference === `/reports/${entry.reportId}`);
    const change = () => {
      if (!plan) return safety.plansNotShown > 0 ? null : "Its safety plan is no longer on this project.";
      if (!source.locator.includes("plan revision")) return "It does not say which plan and roads were counted.";
      if (!source.locator.includes(planRevisionText(plan))) return "Its safety plan changed after this count.";
      if (plan.status !== "ready") return null;
      const segment = plan.segments.find((entry) => bcaSafetySourceId(plan.reportId, entry.segmentId, outcome) === source.id);
      if (segment?.status !== "counted") return "Its segment can no longer be counted.";
      const now = countText(plan, segment);
      // The two sentences are matched as one text, so 1 killed is not found inside 11 killed.
      return source.locator.includes(now.origin) && source.method.includes(outcome === "fatality" ? `${now.crashes} ${now.killed}` : now.crashes)
        ? null : "The new count is different.";
    };
    return [{ source, changed: change() }];
  });
}

/**
 * Add one annual safety stream from a treated segment's recorded crashes.
 * The planner supplies the crash modification factor and its CMF Clearinghouse
 * ID, and serious-injury persons. Recorded fatalities come from the stored
 * crashes. Throws in plain words when an input is missing; blank is not zero.
 *
 * With `replace`, a stream already there takes this count and factor and keeps
 * the planner's other entries. Without it, that stream is never touched.
 */
export function addBcaSafetyStream(
  doc: BcaDocument,
  plan: ReadyPlan,
  segment: BcaCountedSegment,
  input: { outcome: BcaSafetyOutcome; persons: number | null; cmf: number | null; cmfId: number | null; replace?: boolean; calendar?: WorkspaceCalendar | null },
): BcaDocument {
  // A caller outside the type system must not turn an uncounted segment into a stream.
  if ((segment as { status?: unknown }).status !== "counted")
    throw new Error("This segment's crashes are not counted, so no stream can be added. That is not zero crashes.");
  const seriousInjuryNote = bcaSeriousInjuryNote(plan.seriousInjury);
  if (input.outcome === "serious-injury" && seriousInjuryNote) throw new Error(seriousInjuryNote);
  if (input.cmf === null) throw new Error("Enter the crash modification factor; blank is not zero.");
  if (input.cmfId === null || !Number.isInteger(input.cmfId) || input.cmfId <= 0)
    throw new Error("Enter the CMF Clearinghouse ID for this factor.");
  const recordedPersons = input.outcome === "fatality" ? segment.fatalities : null;
  const persons = recordedPersons ?? input.persons;
  if (persons === null)
    throw new Error(input.outcome === "fatality"
      ? "Some fatal crashes here have no count of people killed. Enter fatalities from the crash reports; blank is not zero."
      : "Enter serious injuries, in persons, from the crash reports; blank is not zero.");
  const id = bcaSafetySourceId(plan.reportId, segment.segmentId, input.outcome);
  const matches = doc.flows.filter((flow) => usesCount(flow, id));
  if (!input.replace && matches.length)
    throw new Error("This segment and outcome are already in the analysis. Review the existing stream.");
  const [held] = matches;
  if (matches.length > 1 || (held && importedSafetyOutcome(held) !== input.outcome))
    throw new Error("Check the quantity evidence under Benefits and costs. Link this count to one matching stream before replacing it.");
  if (held && held.unit !== input.outcome)
    throw new Error("Correct the quantity unit under Benefits and costs before replacing this count.");
  if (held?.annualOverrides.length)
    throw new Error("This stream has values for single years, which a new count would not change. Clear them under Benefits and costs first.");
  const result = safetyQuantity({ events: persons, years: plan.years.length, cmf: input.cmf });
  const outcomeWord = input.outcome === "fatality" ? "fatalities" : "serious injuries";
  const crashes = input.outcome === "fatality" ? segment.fatalCrashes : segment.seriousInjuryCrashes;
  const count = countText(plan, segment);
  const personsBasis = recordedPersons !== null
    ? count.killed
    : `${persons} ${outcomeWord} entered by the planner; the source records ${crashes ?? "no"} ${input.outcome === "fatality" ? "fatal" : "serious-injury"} crashes here.`;
  const crashSource = {
    id,
    title: `${segment.segmentLabel}: recorded ${outcomeWord}`,
    reference: `/reports/${plan.reportId}`,
    locator: `Safety plan "${plan.reportTitle}", segment ${segment.segmentId}, ${count.origin}`,
    observedYear: plan.years.at(-1) ?? null,
    // A count that can still grow is not a documented one.
    status: plan.crashesNotLookedUp > 0 ? "assumption" as const : "documented" as const,
    method: `${count.crashes} ${personsBasis} Counted ${formatWorkspaceRecordTime(plan.countedAt, input.calendar ?? null)}.`,
    limitation: [plan.coverage, BCA_RECORDED_COUNTS_NOTE, ...(seriousInjuryNote ? [seriousInjuryNote] : []), ...plan.caveats].join(" "),
    owner: "",
    dueDate: "",
  };
  const cmfSource = {
    id: `${id}-cmf`,
    title: `CMF Clearinghouse ID ${input.cmfId}`,
    reference: cmfClearinghouseUrl(input.cmfId),
    locator: `Applied to ${segment.segmentLabel}`,
    observedYear: null,
    status: "documented" as const,
    method: `Planner-entered crash modification factor ${input.cmf}.`,
    limitation: "The planner chose this factor. Confirm it fits the treatment, road type, crash types and severities on this segment.",
    owner: "",
    dueDate: "",
  };
  const flow = {
    ...newBcaFlow(doc, "benefit", held?.id ?? `${id}-stream`),
    label: `${segment.segmentLabel.slice(0, 150)}: ${outcomeWord}`,
    category: "safety" as const,
    unit: input.outcome,
    noBuild: result.noBuild,
    build: result.build,
    sourceIds: [crashSource.id, cmfSource.id],
    overlapGroup: `safety-segment-${segment.segmentId}-${input.outcome}`,
    rationale: `${result.method} ${BCA_PERSONS_NOTE}`,
  };
  const put = <Row extends { id: string }>(rows: Row[], row: Row, kept: (old: Row) => Partial<Row>) =>
    rows.some((old) => old.id === row.id) ? rows.map((old) => (old.id === row.id ? { ...row, ...kept(old) } : old)) : [...rows, row];
  const contact = ({ owner, dueDate }: BcaEvidence) => ({ owner, dueDate });
  return {
    ...doc,
    evidence: put(put(doc.evidence, crashSource, contact), cmfSource, contact),
    flows: put(doc.flows, flow, (old) => ({ ...old, noBuild: flow.noBuild, build: flow.build, rationale: flow.rationale })),
  };
}
