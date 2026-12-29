import Link from "next/link";
import { PrintButton } from "@/components/ui/print-button";
import type { FrozenPlanIdentity } from "@/lib/land-use-plans/frozen-identity";
import type { ImplementationSnapshot as Snapshot } from "@/lib/land-use-plans/implementation-report-snapshot";

type Action = Snapshot["actions"][number];

export function ComparisonUnavailable({ planId, differentVersion = false }: { planId: string; differentVersion?: boolean }) {
  return <div className="mx-auto max-w-3xl space-y-4 p-5">
    <h1 className="text-2xl font-semibold">Comparison unavailable</h1>
    <p role="alert">{differentVersion ? "Review different adopted versions separately." : "OpenPlan could not verify both action lists."} Choose two verified reports for one adopted version.</p>
    <Link className="underline" href={`/land-use-plans/${planId}`}>Open plan workbench</Link>
  </div>;
}

const fields = [
  ["status", "Status"], ["responsible_party", "Responsible party"], ["due_on", "Due date"],
  ["title", "Title"], ["description", "Description"],
] as const;
const links = [["evidence_document_id", "Evidence"], ["project_id", "Project"], ["program_id", "Program"]] as const;

function changes(first?: Action, second?: Action) {
  const lines: string[] = [];
  for (const [key, label] of fields) {
    const before = first?.[key], after = second?.[key];
    if (first && second ? before === after : key === "title") continue;
    const show = (value?: string | null) => value ? (key === "status" ? value.replaceAll("_", " ") : value) : "Not recorded";
    if (first && second) lines.push(`${label} changed from ${show(before)} to ${show(after)}`);
    else if (before || after) lines.push(`${label} · ${show(before ?? after)}`);
  }
  for (const [key, label] of links) {
    const before = first?.[key], after = second?.[key];
    if (!first || !second) {
      if (before || after) lines.push(`${label} linked`);
    } else if (before !== after) {
      lines.push(`${label} link ${before && after ? "replaced" : after ? "added" : "removed"}`);
    }
  }
  return lines;
}

export function ImplementationComparison({ first, second, plan, firstId, secondId }: {
  first: Snapshot; second: Snapshot; plan: FrozenPlanIdentity; firstId: string; secondId: string;
}) {
  if (first.adoptedVersionId !== second.adoptedVersionId || first.adoptedVersionContentHash !== second.adoptedVersionContentHash) {
    return <ComparisonUnavailable planId={plan.id} differentVersion />;
  }
  const before = new Map(first.actions.map(action => [action.id, action]));
  const after = new Map(second.actions.map(action => [action.id, action]));
  if (before.size !== first.actions.length || after.size !== second.actions.length) return <ComparisonUnavailable planId={plan.id} />;

  const rows = [];
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(id), b = after.get(id);
    const lines = changes(a, b);
    if (!lines.length) continue;
    rows.push(<article className="break-inside-avoid border-t py-4" key={id}>
      <h2 className="text-lg font-semibold">{b?.title ?? a?.title}</h2>
      {!a || !b ? <p className="font-medium">{a ? "Only in the first report" : "Only in the second report"}</p> : null}
      <ul className="mt-1 list-disc space-y-1 pl-5">{lines.map(line => <li key={line}>{line}</li>)}</ul>
    </article>);
  }
  return <div className="mx-auto w-full min-w-0 max-w-4xl space-y-4 p-5 [overflow-wrap:anywhere] md:p-10 print:max-w-none print:p-0">
    <header className="space-y-2">
      <h1 className="text-3xl font-semibold">Implementation changes</h1>
      <p className="text-lg">{plan.title}</p>
      <p>{plan.authorityLabel} · {plan.geographyLabel}</p>
      <p>First report · <Link className="underline" href={`/reports/${firstId}`}>{first.reportingPeriodStart} through {first.reportingPeriodEnd}</Link></p>
      <p>Second report · <Link className="underline" href={`/reports/${secondId}`}>{second.reportingPeriodStart} through {second.reportingPeriodEnd}</Link></p>
      <div className="flex flex-wrap items-center gap-4 print:hidden"><PrintButton />
        <Link className="underline" href={`/land-use-plans/${plan.id}`}>Choose other reports</Link>
      </div>
    </header>
    <p className="text-sm text-muted-foreground">An absent action does not establish completion. Evidence may be restricted. The comparison shows changes to links and omits document details.</p>
    {rows.length ? <div>{rows}</div> : <p>No action changes between these reports. Choose other reports to check another period.</p>}
    <footer className="border-t pt-3 text-xs text-muted-foreground">
      <p>First report ID {firstId}</p>
      <p>Second report ID {secondId}</p>
    </footer>
  </div>;
}
