"use client";
import { useEffect, useState } from "react";
import type { GuidedComparisonOption } from "@/lib/reports/guided-comparison";

/** Discovery offers identities only. Saving verifies the exact selected evidence. */
export function GuidedComparisonPicker({ projectId, value, onChange }: {
  projectId: string; value: string | null; onChange: (snapshotId: string | null) => void;
}) {
  const [state, setState] = useState<{ projectId: string; options: GuidedComparisonOption[]; error: string | null; loading: boolean }>(
    { projectId: "", options: [], error: null, loading: true });
  useEffect(() => {
    const controller = new AbortController();
    setState({ projectId, options: [], error: null, loading: true });
    void fetch(`/api/reports/guided-comparisons?projectId=${encodeURIComponent(projectId)}`, { signal: controller.signal })
      .then(async (response) => {
        const payload = await response.json() as { options?: GuidedComparisonOption[]; error?: string };
        if (!response.ok) throw new Error(payload.error ?? "Saved comparisons could not be read.");
        if (!controller.signal.aborted) setState({ projectId, options: payload.options ?? [], error: null, loading: false });
      }).catch((error: unknown) => {
        if (!controller.signal.aborted) setState({ projectId, options: [], error: error instanceof Error ? error.message : "Saved comparisons could not be read.", loading: false });
      });
    return () => controller.abort();
  }, [projectId]);
  const options = state.projectId === projectId ? state.options.filter((option) => option.projectId === projectId) : [];
  return <div className="space-y-2">
    <label className="block text-sm font-medium">Saved baseline and build comparison
      <select className="mt-2 block w-full rounded border p-2" value={value ?? ""} onChange={(event) => onChange(event.target.value || null)}>
        <option value="">No saved comparison selected</option>
        {value && !options.some((option) => option.id === value) ? <option value={value}>Saved selection {value} (not in current list)</option> : null}
        {options.map((option) => <option key={option.id} value={option.id}>{option.label} ({option.id})</option>)}
      </select>
    </label>
    <p className="text-sm text-muted-foreground">Choose an exact saved snapshot. It includes four separate model outputs. Save verifies its files and custody. Prototype and inconclusive findings remain limited.</p>
    {state.loading ? <p role="status">Reading saved comparisons...</p> : null}
    {state.error ? <p role="alert">{state.error}</p> : !state.loading && options.length === 0 ? <p>No ready guided snapshots are available for this project.</p> : null}
  </div>;
}
