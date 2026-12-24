import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { arrangeDecisions } from "@/lib/projects/status-report";
import { titleize } from "@/lib/reports/catalog";
import { formatWorkDeadlineDate } from "@/lib/work/deadlines";

type Decisions = ReturnType<typeof arrangeDecisions>;

function DecisionList({ title, rows, decided }: { title: string; rows: Decisions["decided"]; decided: boolean }) {
  return (
    <div className="mt-5">
      <h3 className="text-sm font-semibold">{title}</h3>
      {rows.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">None</p>
      ) : (
        <ul aria-label={title} className="mt-1 divide-y divide-border/60 text-sm">
          {rows.map((row) => (
            <li key={row.id} className="py-2">
              <p className="font-medium">{row.title}</p>
              <p className="text-xs text-muted-foreground">
                <Link href={`/projects/${row.projectId}`} className="underline-offset-2 hover:underline">{row.projectName}</Link>
                {decided ? ` · ${titleize(row.status)} · ${formatWorkDeadlineDate(row.decidedOn) ?? "Date not recorded"}` : null}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Open and recent project decisions. `decisions` is null when they could not be read. */
export function ProjectStatusDecisions({ since, decisions }: { since: string; decisions: Decisions | null }) {
  return (
    <article className="module-section-surface">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="module-section-title">Decisions</h2>
        {decisions ? (
          <form action="/reports/project-status" method="get" className="flex flex-wrap items-end gap-2 print:hidden">
            <label className="text-sm font-medium">
              Decided since
              <Input key={since} type="date" name="since" defaultValue={since} required className="mt-1" />
            </label>
            <Button type="submit" variant="outline">Show</Button>
          </form>
        ) : null}
      </div>
      {decisions ? (
        <>
          <DecisionList title="Waiting for a decision" rows={decisions.waiting} decided={false} />
          <DecisionList title={`Decided since ${formatWorkDeadlineDate(since)}`} rows={decisions.decided} decided />
        </>
      ) : (
        <p role="alert" className="mt-3 text-sm">Decisions could not be read. Reload the page to try again.</p>
      )}
    </article>
  );
}
