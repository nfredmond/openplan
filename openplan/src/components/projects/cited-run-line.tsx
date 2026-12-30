import Link from "next/link";

import type { CitedRuns } from "@/lib/stage-gates/project-runs";
import type { RunCitation } from "@/lib/stage-gates/summary";

/** The run a gate decision cites. A run this person may not open is not named. */
export function CitedRunLine({ citation, runs }: { citation?: RunCitation | null; runs?: CitedRuns }) {
  if (!citation) return null;
  const run = runs?.[`${citation.kind}:${citation.id}`];
  return (
    <p className="text-sm">
      {run ? <>Cited run: <Link href={run.href} prefetch={false} className="font-semibold underline">{run.title}</Link></> : "Cited run unavailable"}
    </p>
  );
}
