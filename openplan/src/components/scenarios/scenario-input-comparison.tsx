import { formatModelDateTime } from "@/lib/models/catalog";
import { getManagedRunModeDefinition } from "@/lib/models/run-modes";
import type { ScenarioComparisonBoardModelRun } from "@/lib/scenarios/comparison-board";
import { changedPlanningFields, planningFields, planningValue } from "@/lib/scenarios/comparison-source-context";
import { titleizeScenarioValue } from "@/lib/scenarios/catalog";

export type SavedInputRun = ScenarioComparisonBoardModelRun & {
  assumption_snapshot_json: Record<string, unknown> | null;
  adjustment: unknown;
  lineItems?: unknown;
  worksheetUnreadable?: boolean;
  config_version: string | null;
  completed_at: string | null;
};

type Entry = {
  id: string;
  label: string;
  updated_at: string;
  assumptions_json: Record<string, unknown>;
  attached_run_id: string | null;
  attached_model_run_id: string | null;
  attachedRun: { title: string } | null;
};

function RecordedFields({ title, fields }: { title: string; fields: ReturnType<typeof planningFields> }) {
  if (!fields.size) return null;
  return (
    <div>
      <p className="font-medium">{title}</p>
      <dl>
        {Array.from(fields.values(), ({ label, value }, index) => (
          <div key={index}>
            <dt className="inline text-muted-foreground">{label} </dt>
            <dd className="inline">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function SavedRun({ entry, runs }: { entry: Entry; runs: Map<string, SavedInputRun> }) {
  const run = entry.attached_model_run_id ? runs.get(entry.attached_model_run_id) : null;
  if (!run) {
    if (entry.attached_model_run_id || (entry.attached_run_id && !entry.attachedRun)) return <p>Attached run unavailable.</p>;
    return entry.attachedRun
      ? <p>{entry.attachedRun.title} · No assumptions saved with this analysis run.</p>
      : <p>No run attached. Attach a run under Alternatives.</p>;
  }

  const engine = run.engine_key === "aequilibrae" ? "AequilibraE"
    : run.engine_key === "behavioral_demand" || run.engine_key === "activitysim" ? "ActivitySim"
    : getManagedRunModeDefinition(run.engine_key).engineLabel;
  const version = planningValue(run.config_version);
  const result = run.result_summary_json;
  const launch = planningFields(run.assumption_snapshot_json);
  const sent = planningFields({ guidedProjectChange: run.adjustment });
  // A trip program supplied at launch can override the scenario. Only the
  // finished result tells us which program won and what distance it used.
  const trip = run.engine_key === "ite_trip_generation" && run.status === "succeeded" ? result : null;
  const used = planningFields(trip ? { tripGenProgram: {
    avgTripLengthMiles: trip.avg_trip_length_miles,
    comparisonBasis: trip.comparison_basis,
    lineItems: run.lineItems,
  } } : null);

  return (
    <>
      <p>{engine} · {run.run_title} · {titleizeScenarioValue(run.status)}</p>
      {result?.scientific_outcome === "inconclusive" || result?.claim_status === "inconclusive"
        ? <p>Inconclusive</p> : null}
      {version ? <p>Model version {version}</p> : null}
      {run.completed_at ? <p>Finished <time dateTime={run.completed_at}>{formatModelDateTime(run.completed_at)}</time></p> : null}
      {run.worksheetUnreadable ? <p>Could not read land use quantities. Reload to try again.</p> : null}
      {trip && !run.worksheetUnreadable && !Array.isArray(run.lineItems)
        ? <p>No saved land use quantities for this run.</p> : null}
      <RecordedFields title="Run used" fields={used} />
      <RecordedFields title="Sent to the model" fields={sent} />
      {!used.size && !sent.size && !run.worksheetUnreadable ? (
        <p>{launch.size ? "The run does not confirm which assumptions it used." : "No saved planning inputs for this run."}</p>
      ) : null}
      <RecordedFields title="Scenario at launch" fields={launch} />
    </>
  );
}

export function ScenarioInputComparison({ baseline, alternatives, runs, unreadable }: {
  baseline: Entry | null;
  alternatives: Entry[];
  runs: Map<string, SavedInputRun>;
  unreadable: boolean;
}) {
  const original = planningFields(baseline?.assumptions_json);
  return (
    <section aria-label="Changed inputs" className="mt-5 space-y-3 text-sm [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="module-record-title">Changed inputs</h3>
        <a className="underline" href="#scenario-sources">Assumptions and data sources</a>
      </div>
      {!baseline || !alternatives.length ? (
        <p className="module-empty-state">Add a baseline and an alternative under Alternatives to compare assumptions.</p>
      ) : alternatives.map((entry) => {
        const current = planningFields(entry.assumptions_json);
        const changes = changedPlanningFields(original, current);
        return (
          <article key={entry.id} className="module-record-row space-y-3">
            <h4 className="font-semibold">{entry.label} vs {baseline.label}</h4>
            <p className="font-medium">Current scenario assumptions</p>
            <div className="grid grid-cols-2 gap-3 text-muted-foreground">
              {[baseline, entry].map((side, index) => (
                <p key={side.id}>{index ? "Alternative" : "Baseline"} · {side.label}<br />
                  {planningValue(side.assumptions_json?.sourceVersion) ? <>Source version {planningValue(side.assumptions_json.sourceVersion)}<br /></> : null}
                  Updated <time dateTime={side.updated_at}>{formatModelDateTime(side.updated_at)}</time>
                </p>
              ))}
            </div>
            {changes.length ? (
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
            ) : <p>{original.size || current.size
              ? "No differences in recorded planning fields."
              : "No recognized planning fields. Add assumptions under Alternatives."}</p>}
            <section aria-label="Saved run inputs" className="module-note space-y-2">
              <h5 className="font-semibold">Saved run inputs</h5>
              {unreadable ? <p>Could not read the assumptions saved with these runs. Reload to try again.</p> : (
                <>
                  <p>A scenario saved at launch may include assumptions the model did not use.</p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {[baseline, entry].map((side, index) => (
                      <div key={side.id} className="min-w-0 space-y-2">
                        <h6 className="font-semibold">{index ? "Alternative" : "Baseline"}</h6>
                        <SavedRun entry={side} runs={runs} />
                      </div>
                    ))}
                  </div>
                </>
              )}
            </section>
          </article>
        );
      })}
    </section>
  );
}
