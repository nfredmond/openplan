import type { ReactNode } from "react";
import { ShowAllRecords } from "@/components/projects/show-all-records";

/** A count read from a lane past its bound is a floor, and says so. An unread lane has no count. */
export function atLeast(count: number, truncated: boolean | undefined, unread = false): string {
  if (unread) return "Unknown";
  return truncated ? `At least ${count}` : String(count);
}

/**
 * One project record list: the first `visible` rows, then every other row
 * behind a single "Show all" control. Callers pass rows with open work first,
 * so what waits behind the control is mostly finished.
 */
export function RecordRows<Row>({
  rows,
  visible,
  truncated = false,
  countsWithheld = false,
  children,
}: {
  rows: Row[];
  visible: number;
  /** True when the lane holds more rows than were read. */
  truncated?: boolean;
  /** True when the caller prints no counts for a lane it could not read in full. */
  countsWithheld?: boolean;
  children: (row: Row) => ReactNode;
}) {
  const rest = rows.slice(visible);

  return (
    <div className="mt-5">
      <div className="module-record-list">{rows.slice(0, visible).map(children)}</div>
      {rest.length > 0 ? (
        <ShowAllRecords label={truncated ? `Show the first ${rows.length}` : `Show all ${rows.length}`}>
          <div className="module-record-list">{rest.map(children)}</div>
        </ShowAllRecords>
      ) : null}
      {truncated ? (
        <p className="mt-3 text-sm text-muted-foreground">Only the first {rows.length} are listed.{countsWithheld ? "" : " Counts cover those."}</p>
      ) : null}
    </div>
  );
}
