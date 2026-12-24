"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { FileCog, FilePlus2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getRtpPacketActionButtonLabel, type RtpPacketAttention } from "@/lib/reports/catalog";
import { createRtpPacketRecord, generateReportArtifact } from "@/lib/reports/client";

export function RtpRegistryPacketRowAction({
  cycleId,
  reportId,
  packetAttention,
  modelingCountyRunId,
}: {
  cycleId: string;
  reportId: string | null;
  packetAttention: RtpPacketAttention;
  modelingCountyRunId?: string | null;
}) {
  const router = useRouter();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const outcome = message ? (
    <p role="status" className="text-xs text-emerald-700 dark:text-emerald-300">{message}</p>
  ) : null;

  // Nothing left to do. Keep the answer on screen after the page refreshes.
  if (packetAttention === "current") return outcome;

  async function handleClick() {
    setIsSubmitting(true);
    setMessage(null);
    setError(null);

    try {
      let activeReportId = reportId;
      let warningCount = 0;

      if (packetAttention === "missing") {
        const createResult = await createRtpPacketRecord({
          rtpCycleId: cycleId,
          modelingCountyRunId,
          generateAfterCreate: true,
        });

        activeReportId = createResult.reportId;
        warningCount = createResult.warningCount;
      } else if (packetAttention === "reset") {
        const resetResponse = await fetch("/api/rtp-cycles/packet-presets", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ cycleIds: [cycleId] }),
        });

        const resetPayload = (await resetResponse.json()) as {
          error?: string;
        };

        if (!resetResponse.ok) {
          throw new Error(resetPayload.error || "The standard layout could not be applied. Try again.");
        }

        if (!activeReportId) {
          throw new Error("The board packet was not found. Reload the page.");
        }

        warningCount = (await generateReportArtifact(activeReportId)).warningCount;
      } else {
        if (!activeReportId) {
          throw new Error("The board packet was not found. Reload the page.");
        }

        warningCount = (await generateReportArtifact(activeReportId)).warningCount;
      }

      setMessage(
        `${packetAttention === "missing" || packetAttention === "generate" ? "Board packet made." : "Board packet updated."}${warningCount > 0 ? ` Open it to check ${warningCount} warning${warningCount === 1 ? "" : "s"}.` : ""}`
      );
      router.refresh();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "The board packet was not updated. Try again.");
    } finally {
      setIsSubmitting(false);
    }
  }

  const Icon = packetAttention === "missing" ? FilePlus2 : FileCog;

  return (
    <div className="space-y-2">
      <Button type="button" variant="outline" onClick={handleClick} disabled={isSubmitting}>
        {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Icon className="h-4 w-4" />}
        {getRtpPacketActionButtonLabel(packetAttention)}
      </Button>
      {outcome}
      {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
    </div>
  );
}
