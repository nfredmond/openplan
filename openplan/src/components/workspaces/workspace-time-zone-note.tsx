import Link from "next/link";
import { describeTimeZoneGap, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";

/**
 * Says once per page that no workspace time zone is set, so each time on the
 * page can name its zone and nothing more (`formatWorkspaceTime`). Renders
 * nothing when the zone is known.
 */
export function WorkspaceTimeZoneNote({
  calendar,
  canSet,
}: {
  /** Null when the workspace calendar could not be read. */
  calendar: WorkspaceCalendar | null;
  /** Whether this person's role may change workspace settings. */
  canSet: boolean;
}) {
  const gap = describeTimeZoneGap(calendar);
  if (!gap) return null;
  return (
    <p className="text-sm text-muted-foreground">
      {gap}
      {!calendar ? null : canSet ? (
        <>
          {" "}
          <Link href="/workspace#workspace-time-zone" className="module-inline-action print:hidden">
            Set the time zone
          </Link>
        </>
      ) : (
        " An owner or admin can set it."
      )}
    </p>
  );
}
