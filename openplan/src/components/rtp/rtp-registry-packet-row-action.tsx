"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FileCog, FilePlus2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getRtpPacketActionButtonLabel, needsRtpPacketSection, RTP_PACKET_NEEDS_SECTION, type RtpPacketAttention } from "@/lib/reports/catalog";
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
  const [isWorking, setIsWorking] = useState(false);
  // The button stays off until the refreshed row arrives. A press on the old
  // one could make a second packet for this plan.
  const [isRefreshing, startRefresh] = useTransition();
  const isSubmitting = isWorking || isRefreshing;
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const outcome = message ? (
    <p role="status" className="text-xs text-emerald-700 dark:text-emerald-300">{message}</p>
  ) : null;

  // Nothing left to do. Keep the answer on screen after the page refreshes.
  if (packetAttention === "current") return outcome;

  async function handleClick() {
    setIsWorking(true);
    setMessage(null);
    setError(null);

    try {
      let warningCount: number;

      if (packetAttention === "missing") {
        ({ warningCount } = await createRtpPacketRecord({
          rtpCycleId: cycleId,
          modelingCountyRunId,
          generateAfterCreate: true,
        }));
      } else {
        if (!reportId) throw new Error("The board packet was not found.");

        if (packetAttention === "reset") {
          const resetResponse = await fetch("/api/rtp-cycles/packet-presets", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ cycleIds: [cycleId] }),
          });
          if (!resetResponse.ok) throw new Error("The standard layout could not be applied.");
        }

        ({ warningCount } = await generateReportArtifact(reportId));
      }

      setMessage(
        `${packetAttention === "missing" || packetAttention === "generate" ? "Board packet made." : "Board packet updated."}${warningCount > 0 ? ` Open it to check ${warningCount} warning${warningCount === 1 ? "" : "s"}.` : ""}`
      );
    } catch (caught) {
      setError(needsRtpPacketSection(caught) ? RTP_PACKET_NEEDS_SECTION : "The board packet was not finished. Try again.");
    } finally {
      setIsWorking(false);
      // Also after a failure: the packet may have been started, and a second
      // try must finish that one instead of starting another.
      startRefresh(() => router.refresh());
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
