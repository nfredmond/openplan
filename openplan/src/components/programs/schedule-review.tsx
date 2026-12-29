"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { downloadText } from "@/lib/export/download";
import { formatMoney } from "@/lib/money/format";
import { dollars, scheduleBalances, scheduleCsv, scheduleLinesCsv, scheduleTitles, type Edition, type Schedule } from "@/lib/programs/schedule";
import { formatWorkspaceRecordTime } from "@/lib/time/workspace-calendar";

const money = (value: bigint | null) => formatMoney(value === null ? null : dollars(value), { precision: "cents", absent: "Unknown" });
const columns = ["Before","Change","After","Limit","Available"];
const date = (day: string) => formatWorkspaceRecordTime(day, null);

export function Balances({ before, after }: { before?: Schedule; after: Schedule }) {
  const rows = scheduleBalances(before, after);
  const comparing = before !== undefined;
  return rows.length ? <section aria-label="Fund balances" className="grid gap-1 text-sm tabular-nums">
    <div className="hidden gap-2 font-medium lg:grid lg:grid-cols-7 print:grid print:grid-cols-7" aria-hidden>
      <span>Fund</span><span>Year</span>{columns.map(label => <span key={label} className="text-right">{label}</span>)}
    </div>
    {rows.map(({ fund, year, before, change, after, limit, available }) =>
      <div key={JSON.stringify([fund, year])} className="grid min-w-0 break-inside-avoid grid-cols-2 gap-2 border-t py-2 [overflow-wrap:anywhere] lg:grid-cols-7 print:grid-cols-7">
        <strong>{fund}</strong><strong>{year}</strong>
        {[before, change, after, limit, available].map((value, i) =>
          <div key={columns[i]} className={`col-span-2 flex justify-between gap-1 lg:col-span-1 lg:block lg:text-right print:col-span-1 print:block print:text-right ${i === 4 && value !== null && value < 0 ? "font-semibold text-destructive" : ""}`}>
            <span className="lg:sr-only print:sr-only">{columns[i]}</span>{!comparing && i < 2 ? "N/A" : money(value)}
          </div>)}
      </div>)}
  </section> : <p>No project lines or fund limits.</p>;
}

export function EditionDetails({ edition, full = false }: { edition: Edition; full?: boolean }) {
  const [shown, setShown] = useState(25);
  const { content_json: schedule } = edition;
  return <section className="min-w-0 space-y-2 text-sm [overflow-wrap:anywhere]">
    <h4 className="font-semibold">{scheduleTitles[edition.kind]} · Edition {edition.revision}</h4>
    {edition.decision_body && edition.decision_day && <p>{edition.decision_body} · {date(edition.decision_day)} · {edition.decision_reference}</p>}
    {edition.source_note && <p>Source · {edition.source_note}</p>}
    {edition.reason && <p>Reason · {edition.reason}</p>}
    {schedule.years.map(y => <p key={y.label}>{y.label} · {date(y.start)} to {date(y.end)}</p>)}
    <h5 className="font-medium">Project lines ({schedule.lines.length})</h5>
    {schedule.lines.slice(0, full ? undefined : shown).map((item, index) =>
      <div key={index} className="grid break-inside-avoid gap-1 border-t py-1 md:grid-cols-[2fr_1fr_1fr_1fr_1fr] print:grid-cols-5">
        <strong>{item.project}</strong>
        <span><span className="md:sr-only print:sr-only">Phase · </span>{item.phase}</span>
        <span><span className="md:sr-only print:sr-only">Fund · </span>{item.fund}</span>
        <span><span className="md:sr-only print:sr-only">Year · </span>{item.year}</span>
        <span className="tabular-nums">{formatMoney(item.amount, { precision: "cents" })}</span>
      </div>)}
    {!full && shown < schedule.lines.length && <Button variant="outline" onClick={() => setShown(shown + 50)}>Show more</Button>}
  </section>;
}

export function EditionActions({ programId, edition, before }: { programId: string; edition: Edition; before?: Schedule }) {
  return <div className="flex flex-wrap gap-2 print:hidden">
    <Button variant="outline" asChild>
      <Link prefetch={false} target="_blank" href={`/programs/${programId}/schedule?revision=${edition.revision}`}>Print view</Link>
    </Button>
    <Button variant="outline" onClick={() => downloadText(scheduleLinesCsv(edition.content_json),
      `schedule-lines-${edition.revision}.csv`, "text/csv;charset=utf-8")}>Download lines</Button>
    <Button variant="outline" onClick={() => downloadText(scheduleCsv(before, edition.content_json),
      `schedule-${edition.revision}.csv`, "text/csv;charset=utf-8")}>Download balances</Button>
  </div>;
}
