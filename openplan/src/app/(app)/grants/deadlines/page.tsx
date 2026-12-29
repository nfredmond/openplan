import Link from "next/link";
import { redirect } from "next/navigation";
import { Download } from "lucide-react";
import { DeadlineSheetTable } from "@/components/grants/deadline-sheet-table";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { PrintButton } from "@/components/ui/print-button";
import { EmptyState, ErrorState } from "@/components/ui/state-block";
import { WorkspaceMembershipRequired } from "@/components/workspaces/workspace-membership-required";
import {
  buildDeadlineSheet,
  DEADLINE_SECTION_TITLES,
  DEADLINE_SHEET_MONTHS,
  deadlineSheetMonths,
} from "@/lib/grants/deadline-sheet";
import { DEADLINE_SHEET_UNREADABLE, loadDeadlineSheetData } from "@/lib/grants/deadline-sheet-data";
import { createClient } from "@/lib/supabase/server";
import { timeZoneInputLabel } from "@/lib/time/workspace-calendar";
import { moduleMetadata } from "@/lib/ui/page-title";
import { formatWorkDeadlineDate } from "@/lib/work/deadlines";
import { loadCurrentWorkspaceMembership } from "@/lib/workspaces/current";

const TITLE = "Award deadline sheet";

export const metadata = moduleMetadata(TITLE);

const DATED_LISTS = [
  { key: "obligate", dateHeading: "Obligate by" },
  { key: "spend", dateHeading: "Spend by" },
] as const;

/** Lists with no dates to sort by, shown only when an award is in them. */
const UNDATED_LISTS = [
  { key: "conditions", dateHeading: null },
  { key: "undated", dateHeading: "Obligated on" },
  { key: "rescinded", dateHeading: null },
] as const;

export default async function AwardDeadlinesPage({
  searchParams,
}: {
  searchParams: Promise<{ months?: string | string[] }>;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/sign-in");

  const { membership, workspace } = await loadCurrentWorkspaceMembership(supabase, user.id);
  if (!membership || !workspace) {
    return (
      <WorkspaceMembershipRequired
        moduleLabel="Grants"
        title="Grant workspace required"
        description="Join or create a workspace to see its awards."
      />
    );
  }

  const data = await loadDeadlineSheetData(supabase, membership.workspace_id);
  const back = <Link href="/grants?tab=awards" className="text-sm underline underline-offset-2">Back to Grants</Link>;

  if (!data.ok) {
    console.error(`[award-deadlines] ${data.message}`);
    return (
      <section className="module-page">
        {back}
        <PageHeader title={TITLE} description={workspace.name} />
        <ErrorState title="No deadline sheet" description={DEADLINE_SHEET_UNREADABLE} />
      </section>
    );
  }

  const { timeZone, source } = data.calendar;
  const months = deadlineSheetMonths((await searchParams).months);
  const sheet = buildDeadlineSheet(data.awards, { now: new Date(), calendar: data.calendar, months });
  const through = formatWorkDeadlineDate(sheet.through);
  const undatedLists = UNDATED_LISTS.filter(({ key }) => sheet[key].rows.length > 0);
  const hasAwards = undatedLists.length > 0
    || DATED_LISTS.some(({ key }) => sheet[key].rows.length + sheet[key].laterCount > 0);
  // A date on UTC can be a day off the workspace's own, so the sheet says so.
  const zoneNote = source === "utc_fallback" ? ` (${timeZoneInputLabel(data.calendar)})` : "";

  return (
    <section className="module-page grid-cols-[minmax(0,1fr)]">
      {back}
      {/* The class prints this sheet and nothing else on the page. */}
      <div className="safety-print-sheet space-y-6">
        <PageHeader
          title={TITLE}
          description={`${workspace.name ?? "Workspace"} · ${formatWorkDeadlineDate(sheet.today)}${zoneNote} · Overdue or due by ${through}`}
          actions={hasAwards ? (
            <>
              <PrintButton />
              <Button asChild variant="outline" className="print:hidden">
                <a href="/api/funding-awards/deadline-sheet" download>
                  <Download className="h-4 w-4" />
                  Download all open awards (CSV)
                </a>
              </Button>
            </>
          ) : undefined}
        >
          {hasAwards ? (
            <nav aria-label="Months ahead" className="flex flex-wrap items-center gap-4 print:hidden">
              {DEADLINE_SHEET_MONTHS.map((choice) => (
                <Link
                  key={choice}
                  href={`/grants/deadlines?months=${choice}`}
                  aria-current={choice === months ? "page" : undefined}
                  className={`min-h-11 ${choice === months ? "openplan-inline-label" : "openplan-inline-label openplan-inline-label-muted"}`}
                >
                  {choice} months
                </Link>
              ))}
            </nav>
          ) : null}
        </PageHeader>
        {hasAwards ? (
          <>
            {DATED_LISTS.map(({ key, dateHeading }) => {
              const section = sheet[key];
              return (
                <article key={key} className="module-section-surface">
                  <h2 className="module-section-title">{DEADLINE_SECTION_TITLES[key]} ({section.rows.length})</h2>
                  {section.rows.length > 0 ? (
                    <DeadlineSheetTable caption={DEADLINE_SECTION_TITLES[key]} dateHeading={dateHeading} section={section} timeZone={timeZone} />
                  ) : (
                    <p className="mt-3 text-sm">None overdue or due by {through}.</p>
                  )}
                  {section.laterCount > 0 ? (
                    <p className="mt-3 text-sm text-muted-foreground">{section.laterCount} more due later.</p>
                  ) : null}
                </article>
              );
            })}
            {undatedLists.map(({ key, dateHeading }) => (
              <article key={key} className="module-section-surface">
                <h2 className="module-section-title">{DEADLINE_SECTION_TITLES[key]} ({sheet[key].rows.length})</h2>
                <DeadlineSheetTable caption={DEADLINE_SECTION_TITLES[key]} dateHeading={dateHeading} section={sheet[key]} timeZone={timeZone} />
              </article>
            ))}
          </>
        ) : (
          <EmptyState
            title="No open awards"
            action={<Link href="/grants?tab=awards" className="underline">Go to awards</Link>}
          />
        )}
      </div>
    </section>
  );
}
