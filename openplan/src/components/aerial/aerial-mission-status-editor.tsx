"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { formatAerialMissionStatusLabel, type AerialMissionStatus } from "@/lib/aerial/catalog";
import { StatusBadge } from "@/components/ui/status-badge";
import { aerialMissionStatusTone } from "@/lib/aerial/catalog";

const STATUSES: AerialMissionStatus[] = ["planned", "active", "complete", "cancelled"];

export function AerialMissionStatusEditor({
  missionId,
  currentStatus,
}: {
  missionId: string;
  currentStatus: AerialMissionStatus;
}) {
  const router = useRouter();
  const [status, setStatus] = useState<AerialMissionStatus>(currentStatus);
  const [isPending, startTransition] = useTransition();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleChange(next: AerialMissionStatus) {
    // Native disabled selects lose keyboard focus while the request runs.
    // Keep this control in the tab order and ignore changes until it settles.
    if (saving || isPending || next === status) return;
    setError(null);

    const previous = status;
    setStatus(next);
    setSaving(true);

    try {
      const response = await fetch(`/api/aerial/missions/${missionId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: next }),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        setStatus(previous);
        setError(payload.error ? `Status not changed: ${payload.error}` : "Status not changed. Try again.");
        return;
      }
      startTransition(() => router.refresh());
    } catch {
      setStatus(previous);
      setError("Status not changed. Could not reach the server. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <StatusBadge tone={saving || isPending ? "neutral" : aerialMissionStatusTone(status)}>
          {formatAerialMissionStatusLabel(status)}
        </StatusBadge>
        <select
          data-nothing-to-save
          className="h-6 rounded-[0.25rem] border border-border/60 bg-background px-1.5 text-label text-muted-foreground outline-none focus-visible:border-primary/50 focus-visible:ring-2 focus-visible:ring-primary/20"
          value={status}
          aria-disabled={saving || isPending}
          aria-busy={saving || isPending}
          onChange={(e) => handleChange(e.target.value as AerialMissionStatus)}
          aria-label="Update mission status"
        >
          {STATUSES.map((s) => (
            <option key={s} value={s}>{formatAerialMissionStatusLabel(s)}</option>
          ))}
        </select>
      </div>
      {error ? <p role="alert" className="text-label text-destructive">{error}</p> : null}
    </div>
  );
}
