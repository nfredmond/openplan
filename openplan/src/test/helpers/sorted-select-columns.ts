/** Compare flat PostgREST projections without depending on field order. Keep duplicates visible. */
export function sortedSelectColumns(columns: string) {
  return columns.split(",").map((column) => column.trim()).sort();
}
