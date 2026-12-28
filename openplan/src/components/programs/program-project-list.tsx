import Link from "next/link";
import { Download, FolderKanban } from "lucide-react";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { EmptyState, ErrorState } from "@/components/ui/state-block";
import {
  programProjectCostText,
  programProjectTotalText,
  type ProgramProjectRow,
} from "@/lib/programs/project-list";

const COLUMNS: DataTableColumn<ProgramProjectRow>[] = [
  {
    id: "project",
    header: "Project",
    width: "32%",
    cell: (row) =>
      row.found ? (
        <Link href={`/projects/${row.id}`} className="font-medium underline-offset-2 hover:underline">
          {row.name}
        </Link>
      ) : (
        row.name
      ),
  },
  { id: "status", header: "Status", cell: (row) => row.status },
  { id: "phase", header: "Phase", cell: (row) => row.phase },
  {
    id: "cost",
    header: "Estimated cost",
    align: "right",
    cell: (row) => (
      <span className="whitespace-nowrap">
        {programProjectCostText(row)}
        {row.cost === null ? null : (
          <span className="block text-xs text-muted-foreground">
            {row.priceYear === null ? "Price year not recorded" : `${row.priceYear} prices`}
          </span>
        )}
      </span>
    ),
  },
  { id: "plan", header: "Regional plan", cell: (row) => row.plans },
];

const ACTION_CLASS = "openplan-inline-label";

/** `rows` is null when the list could not be read. */
export function ProgramProjectList({
  programId,
  rows,
  canEdit,
}: {
  programId: string;
  rows: ProgramProjectRow[] | null;
  canEdit: boolean;
}) {
  const total = rows ? programProjectTotalText(rows) : null;
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <h3 className="mr-auto flex items-center gap-2 text-sm font-semibold text-muted-foreground">
          <FolderKanban className="h-4 w-4" />
          Projects
        </h3>
        {canEdit ? (
          <Link href={`/programs/${programId}?tab=edit#program-projects`} className={ACTION_CLASS}>
            Add or remove projects
          </Link>
        ) : null}
        {rows && rows.length > 0 ? (
          <a href={`/api/programs/${programId}/projects.csv`} download className={ACTION_CLASS}>
            <Download className="h-3.5 w-3.5" />
            Download CSV
          </a>
        ) : null}
      </div>
      {rows === null ? (
        <ErrorState title="Project list unavailable" description="The projects in this program could not be read. Reload the page to try again." compact />
      ) : rows.length === 0 ? (
        <EmptyState
          title="No linked projects"
          description={canEdit ? "Add the projects this program covers." : undefined}
        />
      ) : (
        <>
          <DataTable caption="Projects in this program" columns={COLUMNS} rows={rows} getRowId={(row) => row.id} />
          {total ? <p className="mt-3 text-sm text-foreground">{total}</p> : null}
        </>
      )}
    </div>
  );
}
