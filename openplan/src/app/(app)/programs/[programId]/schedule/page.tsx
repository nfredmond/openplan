"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { isUuid } from "@/lib/uuid";
import { Balances, EditionDetails } from "@/components/programs/schedule-review";
import { PrintButton } from "@/components/ui/print-button";
import { scheduleTitles, type ScheduleRead } from "@/lib/programs/schedule";

export default function SchedulePrintPage({ params, searchParams }: {
  params: Promise<{ programId: string }>; searchParams: Promise<{ revision?: string | string[] }>;
}) {
  const { programId } = use(params);
  if (!isUuid(programId)) notFound();
  const { revision } = use(searchParams);
  if (typeof revision !== "string" || !/^[1-9]\d*$/.test(revision) || Number(revision) > 2147483647) notFound();
  return <SchedulePrint key={programId + revision} programId={programId} revision={revision} />;
}

function SchedulePrint({ programId, revision }: { programId: string; revision: string }) {
  const [read, setRead] = useState<(ScheduleRead & { title: string }) | null>();
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`/api/programs/${programId}/schedule?revision=${encodeURIComponent(revision)}`,
          { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error();
        const result = await response.json();
        if (!controller.signal.aborted) setRead(result);
      } catch { if (!controller.signal.aborted) setRead(null); }
    }
    void load();
    return () => controller.abort();
  }, [programId, revision]);
  if (read === undefined) return <p role="status">Loading schedule…</p>;
  if (!read?.selected || String(read.selected.revision) !== revision) return <p role="alert">The schedule could not be loaded. Reload this page.</p>;
  const { current, selected } = read;
  return <article className="module-section-surface space-y-5 print:text-xs">
    <div className="flex flex-wrap items-center gap-4 print:hidden">
      <Link href={`/programs/${programId}?tab=funding#program-schedule`}>Programming schedule</Link><PrintButton />
    </div>
    <h1 className="text-xl font-semibold">{read.title} · {scheduleTitles[selected.kind]} · Edition {selected.revision}</h1>
    {current && <p>Compared with edition {current.revision} in force before this entry.</p>}
    <Balances before={current?.content_json} after={selected.content_json} />
    {current && <div><h2 className="font-semibold">Before</h2><EditionDetails edition={current} full /></div>}
    <div><h2 className="font-semibold">{current ? "After" : "Opening edition"}</h2><EditionDetails edition={selected} full /></div>
  </article>;
}
