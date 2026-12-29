import Link from "next/link";
import { PrintButton } from "@/components/ui/print-button";
import type { FrozenPlanIdentity } from "@/lib/land-use-plans/frozen-identity";
import type { ImplementationSnapshot as Snapshot } from "@/lib/land-use-plans/implementation-report-snapshot";
import { formatRecordStamp, formatWorkspaceRecordTime, UTC_TIME_ZONE, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";

const REASONS = {
  same: "Choose two different reports.",
  missing: "One report was not found in this plan. Choose two of this plan's reports.",
  read: "OpenPlan could not load the reports. Reload and try again.",
  unverified: "OpenPlan could not verify one report. Reload to try again, or choose another report.",
  version: "These reports are for different adopted versions. Review each version separately.",
  actions: "The action lists in these reports do not match, so one may be incomplete. OpenPlan did not compare them.",
};

/** `reportId` names the report that failed verification, so the planner knows which one to replace. */
export function ComparisonUnavailable({ planId, reason, reportId }: { planId: string; reason: keyof typeof REASONS; reportId?: string }) {
  return <div className="mx-auto max-w-3xl space-y-4 p-5">
    <h1 className="text-2xl font-semibold">Comparison unavailable</h1>
    <p role="alert">{REASONS[reason]}</p>
    <p className="flex flex-wrap gap-4">
      {reportId ? <Link className="underline" href={`/reports/${reportId}`}>Open the report that could not be verified</Link> : null}
      <Link className="underline" href={`/land-use-plans/${planId}`}>Open plan workbench</Link>
    </p>
  </div>;
}

type Side = { id: string; snapshot: Snapshot; generatedAt: string };

/**
 * Compare two saved reports on one adopted version. Adoption freezes an
 * action's title, owner, due date and links to projects and programs, and
 * refuses new or deleted actions, so only status and the evidence link can
 * differ. Lists with different actions mean one list is incomplete.
 */
export function ImplementationComparison({ reports, plan, calendar }: {
  reports: [Side, Side]; plan: FrozenPlanIdentity; calendar: WorkspaceCalendar | null;
}) {
  // A report saves statuses as they stood when it was issued, whatever period
  // it covers, so the issue time decides which statuses came first.
  const [first, second] = Date.parse(reports[0].generatedAt) > Date.parse(reports[1].generatedAt) ? [reports[1], reports[0]] : reports;
  const a = first.snapshot, b = second.snapshot;
  if (a.adoptedVersionId !== b.adoptedVersionId || a.adoptedVersionContentHash !== b.adoptedVersionContentHash) {
    return <ComparisonUnavailable planId={plan.id} reason="version" />;
  }
  const before = new Map(a.actions.map(action => [action.id, action]));
  const ids = new Set(b.actions.map(action => action.id));
  if (before.size !== a.actions.length || ids.size !== b.actions.length || ids.size !== before.size
    || b.actions.some(action => !before.has(action.id))) {
    return <ComparisonUnavailable planId={plan.id} reason="actions" />;
  }

  const words = (status: string) => status.replaceAll("_", " ");
  const rows = b.actions.flatMap(after => {
    const earlier = before.get(after.id)!;
    const lines: string[] = [];
    if (earlier.status !== after.status) lines.push(`Status changed from ${words(earlier.status)} to ${words(after.status)}`);
    if (earlier.evidence_document_id !== after.evidence_document_id) {
      lines.push(`Evidence link ${earlier.evidence_document_id && after.evidence_document_id ? "replaced" : after.evidence_document_id ? "added" : "removed"}`);
    }
    return lines.length ? [<article className="break-inside-avoid border-t py-4" key={after.id}>
      <h2 className="text-lg font-semibold">{after.title}</h2>
      <ul className="mt-1 list-disc space-y-1 pl-5">{lines.map(line => <li key={line}>{line}</li>)}</ul>
    </article>] : [];
  });
  const named = (label: string, side: Side) => <p>{label} · <Link className="underline" href={`/reports/${side.id}`}>
    {formatRecordStamp(side.snapshot.reportingPeriodStart, UTC_TIME_ZONE)} through {formatRecordStamp(side.snapshot.reportingPeriodEnd, UTC_TIME_ZONE)}</Link>, statuses as of {formatWorkspaceRecordTime(side.generatedAt, calendar)}</p>;
  return <div className="mx-auto w-full min-w-0 max-w-4xl space-y-4 p-5 [overflow-wrap:anywhere] md:p-10 print:max-w-none print:p-0">
    <header className="space-y-2">
      <h1 className="text-3xl font-semibold">Implementation changes</h1>
      <p className="text-lg">{plan.title}</p>
      <p>{plan.authorityLabel} · {plan.geographyLabel}</p>
      {named("Earlier report", first)}
      {named("Later report", second)}
      <div className="flex flex-wrap items-center gap-4 print:hidden"><PrintButton />
        <Link className="underline" href={`/land-use-plans/${plan.id}`}>Choose other reports</Link>
      </div>
    </header>
    <p className="text-sm text-muted-foreground">Evidence documents may be restricted, so only link changes are shown.</p>
    {rows.length ? <div>{rows}</div> : <p>No status or evidence link changes between these reports.</p>}
    <footer className="border-t pt-3 text-xs text-muted-foreground">
      <p>Earlier report ID {first.id}</p>
      <p>Later report ID {second.id}</p>
    </footer>
  </div>;
}
