"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FileCog, Loader2 } from "lucide-react";
import { ActionFeedback } from "@/components/ui/action-feedback";
import { Button } from "@/components/ui/button";
import { needsRtpPacketSection } from "@/lib/reports/catalog";
import { createRtpPacketRecord, generateReportArtifact } from "@/lib/reports/client";

function packets(count: number) {
  return `${count} board packet${count === 1 ? "" : "s"}`;
}

/**
 * Makes every missing board packet and remakes every out-of-date one, in one
 * press. One plan's packet has its own button on that plan's row, so this
 * appears for two or more, and stays to say how the last press went.
 */
export function RtpBoardPacketsUpdate({
  missingCycleIds,
  resetCycleIds,
  makeReportIds,
  updateReportIds,
  modelingCountyRunId,
}: {
  /** Plans with no board packet at all. */
  missingCycleIds: string[];
  /** Plans whose out-of-date packet has a changed layout, put back to the standard one. */
  resetCycleIds: string[];
  /** Packets that were started but have no file yet. */
  makeReportIds: string[];
  /** Out-of-date packets, including the ones in `resetCycleIds`. */
  updateReportIds: string[];
  modelingCountyRunId?: string | null;
}) {
  const router = useRouter();
  const [working, setWorking] = useState(false);
  // The button stays off until the refreshed list arrives. A press on the old
  // one could make a second packet for the same plan.
  const [refreshing, startRefresh] = useTransition();
  const busy = working || refreshing;
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const makeCount = missingCycleIds.length + makeReportIds.length;
  const updateCount = updateReportIds.length;
  const workCount = makeCount + updateCount;
  // The button says what the press will do.
  const [action, busyLabel] =
    updateCount === 0 ? ["Make", "Making"] : makeCount === 0 ? ["Update", "Updating"] : ["Make or update", "Working"];

  async function handleUpdate() {
    setWorking(true);
    setMessage(null);
    setError(null);

    let made = 0;
    let updated = 0;
    let warnings = 0;
    let withoutSections = 0;
    // A packet with every section turned off is left for the planner. The rest still get made.
    const generate = async (reportId: string) => {
      try {
        warnings += (await generateReportArtifact(reportId)).warningCount;
        return 1;
      } catch (caught) {
        if (!needsRtpPacketSection(caught)) throw caught;
        withoutSections += 1;
        return 0;
      }
    };

    try {
      const toMake = [...makeReportIds];
      for (const rtpCycleId of missingCycleIds) {
        toMake.push((await createRtpPacketRecord({ rtpCycleId, modelingCountyRunId })).reportId);
      }

      if (resetCycleIds.length > 0) {
        const response = await fetch("/api/rtp-cycles/packet-presets", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ cycleIds: resetCycleIds }),
        });
        if (!response.ok) throw new Error("The standard layout could not be applied.");
      }

      for (const reportId of toMake) {
        made += await generate(reportId);
      }
      for (const reportId of updateReportIds) {
        updated += await generate(reportId);
      }

      setMessage(
        [
          made > 0 ? `Made ${packets(made)}.` : null,
          updated > 0 ? `Updated ${packets(updated)}.` : null,
          warnings > 0 ? `Open them to check ${warnings} warning${warnings === 1 ? "" : "s"}.` : null,
        ]
          .filter(Boolean)
          .join(" ") || null
      );
      if (withoutSections > 0) {
        setError(`${packets(withoutSections)} not made. Open ${withoutSections === 1 ? "it" : "each one"} and turn on at least one section.`);
      }
    } catch {
      setError(`Stopped after ${made + updated} of ${workCount}. Try again to finish the rest.`);
    } finally {
      setWorking(false);
      // Also after a failure, so a second try starts from what was finished.
      startRefresh(() => router.refresh());
    }
  }

  if (workCount < 2 && !busy && !message && !error) return null;

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[0.5rem] border border-border/70 bg-muted/25 px-4 py-3 text-sm">
      {workCount > 0 ? (
        <>
          <p className="min-w-0 flex-1 basis-64">
            {[
              makeCount > 0 ? `${packets(makeCount)} not made yet.` : null,
              updateCount > 0 ? `${packets(updateCount)} out of date.` : null,
              resetCycleIds.length > 0 ? `${resetCycleIds.length} will go back to the standard layout.` : null,
            ]
              .filter(Boolean)
              .join(" ")}
          </p>
          <Button type="button" variant="outline" onClick={handleUpdate} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileCog className="h-4 w-4" />}
            {busy ? busyLabel : `${action} ${packets(workCount)}`}
          </Button>
        </>
      ) : null}
      <ActionFeedback state={{ busy, error, details: error ? message : null, message }} />
    </div>
  );
}
