"use client";
import { useEffect, useState, type SelectHTMLAttributes } from "react";
import type { GuidedComparisonOption } from "@/lib/reports/guided-comparison";

type GuidedComparisonPickerProps = {
  projectId: string | null; value: string | null; onChange: (snapshotId: string | null) => void;
  fieldProps?: Pick<SelectHTMLAttributes<HTMLSelectElement>, "id" | "aria-invalid" | "aria-describedby">;
};

/** A project change starts a fresh discovery lifetime. */
export function GuidedComparisonPicker(props: GuidedComparisonPickerProps) {
  return <ProjectGuidedComparisonPicker key={props.projectId ?? ""} {...props} />;
}

/** Discovery offers names only. Saving verifies the exact selected evidence. */
function ProjectGuidedComparisonPicker({ projectId, value, onChange, fieldProps }: GuidedComparisonPickerProps) {
  const [state, setState] = useState<{ options: GuidedComparisonOption[]; error: string | null; loading: boolean }>(
    { options: [], error: null, loading: Boolean(projectId) });
  useEffect(() => {
    if (!projectId) return;
    const controller = new AbortController();
    void fetch(`/api/reports/guided-comparisons?projectId=${encodeURIComponent(projectId)}`, { signal: controller.signal })
      .then(async (response) => {
        const payload = await response.json() as { options?: GuidedComparisonOption[]; error?: string };
        if (!response.ok) throw new Error(payload.error ?? "Saved comparisons could not be read.");
        if (!controller.signal.aborted) setState({ options: payload.options ?? [], error: null, loading: false });
      }).catch((error: unknown) => {
        if (!controller.signal.aborted) setState({ options: [], error: error instanceof Error ? error.message : "Saved comparisons could not be read.", loading: false });
      });
    return () => controller.abort();
  }, [projectId]);
  if (!projectId) return null;
  const options = state.options.filter((option) => option.projectId === projectId);
  const isListed = options.some((option) => option.id === value);
  // The id is shown only when two comparisons were saved under one name.
  const nameOf = (option: GuidedComparisonOption) =>
    options.filter((other) => other.label === option.label).length > 1 ? `${option.label} (${option.id.slice(0, 8)})` : option.label;
  return <div className="space-y-2">
    {/* A saved choice keeps the control whatever the list says, so it can be taken out. */}
    {options.length > 0 || value ? <>
      <label className="block text-sm font-medium">Saved baseline and build comparison
        <select {...fieldProps} className="mt-2 block w-full rounded border p-2" value={value ?? ""} onChange={(event) => onChange(event.target.value || null)}>
          <option value="">Do not include a comparison</option>
          {value && !isListed ? <option value={value}>Saved comparison, not in the current list</option> : null}
          {options.map((option) => <option key={option.id} value={option.id}>{nameOf(option)}</option>)}
        </select>
      </label>
      <p className="text-sm text-muted-foreground">Prints each model&apos;s results separately, with its limits.</p>
    </> : null}
    {state.loading ? <p role="status" className="text-sm text-muted-foreground">Reading saved comparisons...</p> : null}
    {state.error ? <p role="alert">{state.error}</p> : !state.loading && options.length === 0 ? <p className="text-sm text-muted-foreground">This project has no saved baseline and build comparison to include.</p> : null}
  </div>;
}
