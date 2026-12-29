import { getManagedRunModeDefinition, isWorkerExecutedRunMode } from "@/lib/models/run-modes";
import { formatDateTime } from "@/lib/reports/catalog";
import type { ScenarioComparisonBoardModelRun } from "@/lib/scenarios/comparison-board";
import { comparePlanningFields, planningFields, planningValue, type PlanningFields } from "@/lib/scenarios/comparison-source-context";
import type { SavedRunEvidence } from "@/lib/scenarios/saved-run-evidence-server";
import { titleize } from "@/lib/ui/value-label";

export type SavedInputRun = ScenarioComparisonBoardModelRun & {
  scenario_entry_id: string | null;
  source_analysis_run_id: string | null;
  assumption_snapshot_json: Record<string, unknown> | null;
  adjustment: unknown;
  config_version: string | null;
  completed_at: string | null;
};

type Entry = {
  id: string;
  label: string;
  assumptions_json: Record<string, unknown>;
  attached_run_id: string | null;
  attached_model_run_id: string | null;
  attachedRun: { title: string } | null;
};

const VALIDATION_OUTCOMES: Record<string, string> = {
  inconclusive: "Validation inconclusive",
  fail: "Validation failed",
  pass: "Validation passed for its recorded use",
};

function RecordedFields({ title, fields: { listed, other } }: { title: string; fields: PlanningFields }) {
  const count = listed.size + other.size;
  if (!count) return null;
  return (
    <details open={count <= 6}>
      <summary className="cursor-pointer font-medium">{title} ({count})</summary>
      <dl>
        {Array.from(listed, ([key, { label, value }]) => (
          <div key={key}>
            <dt className="inline text-muted-foreground">{label} </dt>
            <dd className="inline">{value}</dd>
          </div>
        ))}
      </dl>
      {other.size ? <p>{other.size} not listed</p> : null}
    </details>
  );
}

function SavedRun({ entry, runs, evidence, canWrite }: {
  entry: Entry;
  runs: Map<string, SavedInputRun>;
  evidence: SavedRunEvidence;
  canWrite: boolean;
}) {
  const run = runs.get(entry.attached_model_run_id ?? entry.attached_run_id ?? "");
  if (!run) {
    if (entry.attached_model_run_id || (entry.attached_run_id && !entry.attachedRun)) return <p>Attached run unavailable.</p>;
    return entry.attachedRun
      ? <p>{entry.attachedRun.title} · No assumptions saved with this analysis run.</p>
      : <p>No run attached.{canWrite ? " Attach a run under Alternatives." : ""}</p>;
  }

  const version = planningValue(run.config_version);
  const launch = planningFields(run.assumption_snapshot_json);
  const launched = launch.listed.size + launch.other.size > 0;
  const sent = planningFields({ guidedProjectChange: run.adjustment });
  // A trip program supplied at launch can override the scenario. Only the
  // finished result tells us which program won and what distance it used.
  const trip = run.engine_key === "ite_trip_generation" && run.status === "succeeded" ? run.result_summary_json : null;
  // The worksheet also holds results. Only its inputs belong here, so nothing is counted as left out.
  const used: PlanningFields = { other: new Map(), listed: planningFields(trip ? { tripGenProgram: {
    avgTripLengthMiles: trip.avg_trip_length_miles,
    comparisonBasis: trip.comparison_basis,
    lineItems: evidence.lineItems?.get(run.id),
  } } : null).listed };

  return (
    <>
      <p>{getManagedRunModeDefinition(run.engine_key).engineLabel} · {entry.attachedRun?.title ?? run.run_title} · {titleize(run.status)}</p>
      {isWorkerExecutedRunMode(run.engine_key) ? (
        <p>{evidence.outcomes
          ? VALIDATION_OUTCOMES[evidence.outcomes.get(run.id) ?? ""] ?? "No confirmed validation result"
          : "Could not read the validation result. Reload to try again."}</p>
      ) : null}
      {version ? <p>Model version {version}</p> : null}
      {run.completed_at ? <p>Finished <time dateTime={run.completed_at}>{formatDateTime(run.completed_at)}</time></p> : null}
      {run.scenario_entry_id !== entry.id && (run.scenario_entry_id || launched) ? <p>Launched from another scenario</p> : null}
      {trip && !evidence.lineItems?.has(run.id) ? <p>Could not read land use quantities. Reload to try again.</p> : null}
      <RecordedFields title="Run used" fields={used} />
      <RecordedFields title="Sent to the model" fields={sent} />
      {!used.listed.size && !sent.listed.size && !trip ? (
        <p>{launched ? "The run does not confirm which assumptions it used." : "No saved planning inputs for this run."}</p>
      ) : null}
      <RecordedFields title="Scenario at launch" fields={launch} />
    </>
  );
}

export function ScenarioInputComparison({ baseline, alternatives, runs, evidence, unreadable, canWrite }: {
  baseline: Entry | null;
  alternatives: Entry[];
  /** Model runs by their own id, and by the analysis run they produced. */
  runs: Map<string, SavedInputRun>;
  evidence: SavedRunEvidence;
  unreadable: boolean;
  canWrite: boolean;
}) {
  const original = planningFields(baseline?.assumptions_json);
  return (
    <section aria-label="Changed inputs" className="mt-5 space-y-3 text-sm [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="module-record-title">Changed inputs</h3>
        <a className="underline" href="#scenario-sources">Assumptions and data sources</a>
      </div>
      {!baseline || !alternatives.length ? (
        <p className="module-empty-state">
          {canWrite ? "Add a baseline and an alternative under Alternatives to compare assumptions." : "No baseline and alternative to compare yet."}
        </p>
      ) : (
        <>
          {alternatives.map((entry) => {
            const current = planningFields(entry.assumptions_json);
            const { changes, notListed, notListedDiffer } = comparePlanningFields(original, current);
            return (
              <article key={entry.id} className="module-record-row space-y-3">
                <h4 className="font-semibold">{entry.label} vs {baseline.label}</h4>
                <p className="font-medium">Current scenario assumptions</p>
                {changes.length ? (
                  <>
                    <div aria-hidden="true" className="grid grid-cols-2 gap-3 text-muted-foreground">
                      <span>Baseline</span><span>Alternative</span>
                    </div>
                    <dl className="divide-y divide-border">
                      {changes.map((field, index) => (
                        <div key={index} className="break-inside-avoid py-2">
                          <dt className="font-medium">{field.label} · {field.change}</dt>
                          <dd className="grid grid-cols-2 gap-3 tabular-nums">
                            <span><span className="sr-only">Baseline </span>{field.baseline}</span>
                            <span><span className="sr-only">Alternative </span>{field.alternative}</span>
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </>
                ) : notListedDiffer ? null : (
                  <p>{original.listed.size || current.listed.size || notListed
                    ? "No differences in recorded assumptions."
                    : `No assumptions recorded.${canWrite ? " Add them under Alternatives." : ""}`}</p>
                )}
                {notListed ? (
                  <p>
                    {notListed} other {notListed === 1 ? "field is" : "fields are"} not listed here.{" "}
                    {notListedDiffer
                      ? `${notListedDiffer} ${notListedDiffer === 1 ? "differs" : "differ"}. See Alternatives.`
                      : notListed === 1 ? "It matches." : "They match."}
                  </p>
                ) : null}
              </article>
            );
          })}
          <section aria-label="Saved run inputs" className="module-note space-y-2">
            <h4 className="font-semibold">Saved run inputs</h4>
            {unreadable ? <p>Could not read the assumptions saved with these runs. Reload to try again.</p> : (
              <>
                <p>A scenario saved at launch may include assumptions the model did not use.</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {[baseline, ...alternatives].map((entry) => (
                    <div key={entry.id} className="min-w-0 space-y-2">
                      <h5 className="font-semibold">{entry.label}</h5>
                      <SavedRun entry={entry} runs={runs} evidence={evidence} canWrite={canWrite} />
                    </div>
                  ))}
                </div>
              </>
            )}
          </section>
        </>
      )}
    </section>
  );
}
