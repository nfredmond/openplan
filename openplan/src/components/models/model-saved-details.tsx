import { formatModelDateTime } from "@/lib/models/catalog";

type ModelSavedDetailsProps = {
  model: {
    config_version: string | null;
    owner_label: string | null;
    horizon_label: string | null;
    assumptions_summary: string | null;
    input_summary: string | null;
    output_summary: string | null;
    config_json: Record<string, unknown> | null;
    last_validated_at: string | null;
    last_run_recorded_at: string | null;
  };
};

/** The saved fields an editor reads in the Edit model form, as text for a member who has no form. */
export function ModelSavedDetails({ model }: ModelSavedDetailsProps) {
  const fields: Array<[label: string, value: string | null]> = [
    ["Assumptions", model.assumptions_summary],
    ["Inputs", model.input_summary],
    ["Outputs", model.output_summary],
    ["Config version", model.config_version],
    ["Operator", model.owner_label],
    ["Horizon / window", model.horizon_label],
    ["Last validated", model.last_validated_at && formatModelDateTime(model.last_validated_at)],
    ["Last run recorded", model.last_run_recorded_at && formatModelDateTime(model.last_run_recorded_at)],
  ];
  const hasConfig = Object.keys(model.config_json ?? {}).length > 0;

  return (
    <article className="module-section-surface">
      <h2 className="module-section-title">Model details</h2>
      <dl className="mt-5 grid gap-4 md:grid-cols-2">
        {fields.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-label font-semibold text-muted-foreground">{label}</dt>
            <dd className="mt-1 whitespace-pre-wrap break-words text-sm text-foreground">{value || "Not set"}</dd>
          </div>
        ))}
      </dl>
      {hasConfig ? (
        <details className="mt-4">
          <summary className="cursor-pointer text-sm font-semibold text-foreground">Configuration</summary>
          <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap break-words text-xs" tabIndex={0} aria-label="Configuration">
            {JSON.stringify(model.config_json, null, 2)}
          </pre>
        </details>
      ) : null}
    </article>
  );
}
