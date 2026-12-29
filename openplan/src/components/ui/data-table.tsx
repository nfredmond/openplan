import * as React from "react";

import { cn } from "@/lib/utils";

export type DataTableColumn<T> = {
  id: string;
  header: React.ReactNode;
  cell: (row: T, index: number) => React.ReactNode;
  align?: "left" | "right" | "center";
  width?: string;
  srOnlyHeader?: boolean;
};

type DataTableProps<T> = {
  columns: ReadonlyArray<DataTableColumn<T>>;
  rows: ReadonlyArray<T>;
  getRowId: (row: T, index: number) => string;
  onRowSelect?: (row: T, index: number) => void;
  selectedRowId?: string | null;
  emptyState?: React.ReactNode;
  caption?: React.ReactNode;
  className?: string;
  density?: "comfortable" | "compact";
};

const alignClass = (align: DataTableColumn<unknown>["align"]) =>
  align === "right" ? "text-right" : align === "center" ? "text-center" : "text-left";

const densityClass = (density: DataTableProps<unknown>["density"]) =>
  density === "compact" ? "py-1.5 text-xs" : "py-2.5 text-sm";

/**
 * For a table that stacks on a narrow screen: under a `@container`, each row
 * becomes a block and each cell a line of column name and value.
 */
export const STACKED_CELL =
  "grid min-w-0 grid-cols-[6rem_minmax(0,1fr)] gap-x-3 text-left @4xl:table-cell @4xl:py-3 @4xl:pr-4";

/** The column's name, repeated in the cell only where the header row is hidden. */
export function StackedCellLabel({ children }: { children: string }) {
  return <span className="text-label font-semibold leading-5 text-muted-foreground @4xl:hidden">{children}</span>;
}

export function DataTable<T>({
  columns,
  rows,
  getRowId,
  onRowSelect,
  selectedRowId,
  emptyState,
  caption,
  className,
  density = "comfortable",
}: DataTableProps<T>) {
  if (rows.length === 0 && emptyState) {
    return <div className={cn("data-table-empty", className)}>{emptyState}</div>;
  }

  return (
    <div
      className={cn("data-table-wrapper overflow-x-auto rounded-[14px] border border-border/60", className)}
      // A scroll container must be reachable by keyboard, or a wide table cannot
      // be read without a pointer.
      role="region"
      aria-label={typeof caption === "string" ? caption : "Table"}
      tabIndex={0}
    >
      <table className="data-table w-full border-collapse">
        {caption ? <caption className="sr-only">{caption}</caption> : null}
        <thead className="data-table-head bg-muted/40">
          <tr>
            {columns.map((column) => (
              <th
                key={column.id}
                scope="col"
                style={column.width ? { width: column.width } : undefined}
                className={cn(
                  "data-table-header border-b border-border/60 px-3 py-2 text-label font-semibold text-muted-foreground",
                  alignClass(column.align)
                )}
              >
                {column.srOnlyHeader ? <span className="sr-only">{column.header}</span> : column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="data-table-body">
          {rows.map((row, index) => {
            const id = getRowId(row, index);
            const isSelected = selectedRowId === id;
            const isInteractive = Boolean(onRowSelect);
            return (
              <tr
                key={id}
                data-row-id={id}
                aria-selected={isInteractive ? isSelected : undefined}
                className={cn(
                  "data-table-row border-b border-border/40 last:border-b-0 transition-colors",
                  isInteractive && "hover:bg-muted/40",
                  isSelected && "bg-sky-500/10"
                )}
              >
                {columns.map((column, columnIndex) => (
                  <td
                    key={column.id}
                    className={cn(
                      "data-table-cell px-3 align-middle text-foreground",
                      densityClass(density),
                      alignClass(column.align)
                    )}
                  >
                    {/* A selectable row is selected from a real button in its
                        first cell. A click handler on the row itself had no
                        keyboard path. */}
                    {isInteractive && columnIndex === 0 ? (
                      <button
                        type="button"
                        className="w-full text-left"
                        aria-pressed={isSelected}
                        onClick={() => onRowSelect?.(row, index)}
                      >
                        {column.cell(row, index)}
                      </button>
                    ) : (
                      column.cell(row, index)
                    )}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
